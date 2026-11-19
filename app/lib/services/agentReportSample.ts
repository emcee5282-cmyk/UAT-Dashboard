// TEMPORARY SAMPLE DATA for REPORT → Agent Report — exists only so the
// report's figures and both BALANCE columns can be checked before the real
// DP / WD upload (daily, per shop) exists. Delete this file and point
// agentReportService at the real source when that lands; nothing else
// changes (the page and pop-up only read `opening` + `sdp` + `days`).
//
// Per shop, current business month, day 1 → today:
//   TODAY        real Balance tab figures — DEPOSIT = Total DP, WITHDRAWAL =
//                Total WD; the Top Up / Settlement totals are split into
//                columns by today's own records (see addToBucket).
//   EARLIER DAYS INTERNAL IN / INTERNAL OUT / SETTLEMENT / SDP REFUND /
//                SPECIAL PAYMENT / ADJUSTMENT = the real dated Top Up /
//                Settlement records (wallet_transactions), split by Type /
//                Remarks; DEPOSIT, WITHDRAWAL = generated.
//   SDP          the shop's real Opening SDP (a total, not a daily figure).
//   COMMISSIONS  not generated here — agentReportService fills DP / WD / TL
//                COMM from the real Commission Rates (rate in force each day).
//   OPENING BAL  worked backwards from today's real Opening: month opening =
//                today's Opening − every earlier day's movement. So the
//                balance at the end of yesterday = today's real Opening, and
//                BALANCE w/o COMM on today's row = the Balance tab's Company
//                Balance — a built-in check that the formula is right.
// Generated numbers are deterministic (seeded by shop + date), so a refresh
// shows the same figures.
import { and, eq, gte, lte } from 'drizzle-orm';
import { getDb } from '../db/client';
import * as schema from '../db/schema';
import { getAgentBalancesForBalancePage, type AgentBalanceSplitRow } from './balanceService';
import { getBusinessToday, manilaFields } from '../businessDate';
import { extractOpeningWalletTypeSuffix } from '../realShopName';
import { OPENING_SUFFIX_TO_WALLET_TYPE } from '../shopDisplayName';
import { combineDays, combineOpening, movement, type DayMovement } from '../agentReportMath';

type Product = 'cashout' | 'sendmoney';

export type SampleShop = {
  shop: string; // Balance tab Shop Name, uppercased
  leader: string; // Balance tab Leader, as stored
  opening: number;
  sdp: number; // Opening SDP
  days: DayMovement[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// Deterministic per (shop, date) — FNV-1a hash → mulberry32.
function seededRandom(key: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function emptyDay(date: string): DayMovement {
  return {
    date,
    deposit: 0,
    withdrawal: 0,
    internalIn: 0,
    internalOut: 0,
    settlement: 0,
    sdpRefund: 0,
    specialPayment: 0,
    adjustment: 0,
    dpComm: 0,
    wdComm: 0,
    tlComm: 0,
    dpBase: 0,
    wdBase: 0,
    tlBase: 0,
  };
}

// Real Top Up / Settlement records → report columns, by Top Up Type /
// Settlement Remarks (per explicit instruction):
//   Top Up      Adjustment → ADJUSTMENT (+), SDP Refund → SDP REFUND (−),
//               everything else (Internal / Bundle Transfer In, Topup) → INTERNAL IN
//   Settlement  Internal Transfer Out → INTERNAL OUT, SPC… → SPECIAL PAYMENT,
//               Adjustment → ADJUSTMENT (−), SDP Refund → SDP REFUND (+),
//               everything else → SETTLEMENT
export type TxBucket = Pick<DayMovement, 'internalIn' | 'internalOut' | 'settlement' | 'sdpRefund' | 'specialPayment' | 'adjustment'>;
export const emptyBucket = (): TxBucket => ({ internalIn: 0, internalOut: 0, settlement: 0, sdpRefund: 0, specialPayment: 0, adjustment: 0 });

export function addToBucket(b: TxBucket, type: string, remarks: string | null, amount: number): void {
  const r = (remarks ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (type === 'topup') {
    if (r === 'ADJUSTMENT') b.adjustment += amount;
    else if (r === 'SDP REFUND') b.sdpRefund -= amount;
    else b.internalIn += amount;
    return;
  }
  if (r === 'INTERNAL TRANSFER OUT' || r === 'INTERNAL TRANSFER') b.internalOut += amount;
  else if (r === 'SPC' || r.startsWith('SPC ')) b.specialPayment += amount;
  else if (r === 'ADJUSTMENT') b.adjustment -= amount;
  else if (r === 'SDP REFUND') b.sdpRefund += amount;
  else b.settlement += amount;
}

type DatedTx = Map<string, TxBucket>; // date → split amounts

// Real Top Up / Settlement records from the 1st of the month through today,
// keyed the same way balanceService attributes them: per agent, and per
// `${agentId}:${WALLET}` for split (per-wallet) shops.
async function loadMonthTransactions(product: Product, monthStart: string, today: string) {
  const rows = await getDb()
    .select({
      agentId: schema.walletTransactions.agentId,
      transactionType: schema.walletTransactions.transactionType,
      amount: schema.walletTransactions.amount,
      remarks: schema.walletTransactions.remarks,
      wallet: schema.walletTransactions.wallet,
      occurredOn: schema.walletTransactions.occurredOn,
    })
    .from(schema.walletTransactions)
    .where(
      and(
        eq(schema.walletTransactions.product, product),
        gte(schema.walletTransactions.occurredOn, monthStart),
        lte(schema.walletTransactions.occurredOn, today)
      )
    );

  const byAgent = new Map<string, DatedTx>();
  const add = (key: string, date: string, type: string, remarks: string | null, amount: number) => {
    if (!byAgent.has(key)) byAgent.set(key, new Map());
    const perDate = byAgent.get(key)!;
    const bucket = perDate.get(date) ?? emptyBucket();
    addToBucket(bucket, type, remarks, amount);
    perDate.set(date, bucket);
  };
  for (const t of rows) {
    const date = String(t.occurredOn).slice(0, 10);
    add(String(t.agentId), date, t.transactionType, t.remarks, num(t.amount));
    if (t.wallet) add(`${t.agentId}:${t.wallet.trim().toUpperCase()}`, date, t.transactionType, t.remarks, num(t.amount));
  }
  return byAgent;
}

function txKey(row: AgentBalanceSplitRow): string {
  if (row.lineId === null) return String(row.agentId);
  const suffix = extractOpeningWalletTypeSuffix(row.displayName);
  const walletType = suffix ? OPENING_SUFFIX_TO_WALLET_TYPE[suffix] : undefined;
  return walletType ? `${row.agentId}:${walletType}` : String(row.agentId);
}

function buildShop(row: AgentBalanceSplitRow, dates: string[], todayIso: string, tx: DatedTx | undefined): SampleShop {
  const shop = row.displayName.trim().toUpperCase();
  const dp = num(row.totalDp);
  const base = dp > 0 ? dp : 8000 + (seededRandom(shop)() * 30000);
  const days: DayMovement[] = [];

  for (const date of dates) {
    const d = emptyDay(date);
    const r = seededRandom(`${shop}|${date}`);
    const real = tx?.get(date) ?? emptyBucket();
    if (date === todayIso) {
      d.deposit = round2(dp);
      d.withdrawal = round2(num(row.totalWd));
      // Today keeps the Balance tab's own Top Up / Settlement totals (so the
      // ending balance still equals Company Balance); today's records only
      // decide which column each part goes to — the rest stays in
      // INTERNAL IN / SETTLEMENT.
      const topUpAdj = Math.max(real.adjustment, 0);
      const stlmAdj = Math.max(-real.adjustment, 0);
      const topUpSdp = Math.max(-real.sdpRefund, 0);
      const stlmSdp = Math.max(real.sdpRefund, 0);
      d.internalIn = round2(num(row.totalTopUp) - topUpAdj - topUpSdp);
      d.internalOut = round2(real.internalOut);
      d.specialPayment = round2(real.specialPayment);
      d.adjustment = round2(real.adjustment);
      d.sdpRefund = round2(real.sdpRefund);
      d.settlement = round2(num(row.totalSettlement) - real.internalOut - real.specialPayment - stlmAdj - stlmSdp);
    } else {
      const idle = r() < 0.08;
      d.deposit = idle ? 0 : Math.round((base * (0.6 + r() * 0.8)) / 10) * 10;
      d.withdrawal = idle ? 0 : round2(d.deposit * (0.5 + r() * 0.8));
      d.internalIn = round2(real.internalIn);
      d.internalOut = round2(real.internalOut);
      d.settlement = round2(real.settlement);
      d.sdpRefund = round2(real.sdpRefund);
      d.specialPayment = round2(real.specialPayment);
      d.adjustment = round2(real.adjustment);
    }
    days.push(d);
  }

  const earlierMovement = days.filter((d) => d.date !== todayIso).reduce((s, d) => s + movement(d), 0);
  return { shop, leader: row.leader ?? '', opening: round2(num(row.openingBalance) - earlierMovement), sdp: round2(num(row.sdp)), days };
}

// Every shop on the line's Balance tab, with its sample month.
export async function getSampleShops(product: Product): Promise<SampleShop[]> {
  const { year, month, day } = manilaFields(getBusinessToday());
  const m = month + 1;
  const todayIso = iso(year, m, day);
  const dates = Array.from({ length: day }, (_, i) => iso(year, m, i + 1));

  const [balanceRows, txByAgent] = await Promise.all([
    getAgentBalancesForBalancePage(product),
    loadMonthTransactions(product, iso(year, m, 1), todayIso),
  ]);

  // A shop name can repeat across Balance rows — merge them into one shop.
  const byShop = new Map<string, SampleShop>();
  for (const row of balanceRows) {
    const s = buildShop(row, dates, todayIso, txByAgent.get(txKey(row)));
    const cur = byShop.get(s.shop);
    if (!cur) byShop.set(s.shop, s);
    else byShop.set(s.shop, { ...cur, opening: round2(cur.opening + s.opening), sdp: round2(cur.sdp + s.sdp), days: combineDays([cur.days, s.days]) });
  }
  return [...byShop.values()];
}

// Several shops → one opening + SDP + one day list (summed by date).
export function combineShops(shops: SampleShop[]): { opening: number | null; sdp: number | null; days: DayMovement[] } {
  return {
    opening: combineOpening(shops.map((s) => s.opening)),
    sdp: combineOpening(shops.map((s) => s.sdp)),
    days: combineDays(shops.map((s) => s.days)),
  };
}
