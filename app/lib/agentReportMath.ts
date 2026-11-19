// REPORT → Agent Report — the one place the report's formulas live. Pure
// (no DB/Node/React), shared by the API service, the main table and the
// Leader Ledger pop-up, so filling real data later needs no UI change.
//
//   totalComm          = dpComm + wdComm + tlComm
//   movement           = deposit − withdrawal + internalIn − internalOut
//                        − settlement − sdpRefund − specialPayment + adjustment
//   balanceWithoutComm = previous + movement
//   balanceWithComm    = previous + movement + dpComm + wdComm + tlComm
// Both balances start from the same OPENING BAL and run separately.
// adjustment is signed (a negative one lowers both balances). sdpRefund =
// Settlement SDP Refund − Top Up SDP Refund. SDP (key securityDeposit) is the
// Opening SDP total — not a daily movement, display only, never in a balance;
// passed to summarize() and shown on total rows only.
//
// TL COMM (replaced ADD COMM) = (dpComm + wdComm) × the leader's TL rate on
// that day — computed per day, so a mid-period rate change hits the right days.
//
// dpBase / wdBase / tlBase = the deposit / withdrawal / (DP + WD COMM) that
// had a rate in force that day (summed like the money columns). Never shown —
// they are the % line's denominator, so days before a rate's effective date
// (or shops with no rate) don't dilute it.

export type DayMovement = {
  date: string; // ISO yyyy-mm-dd
  deposit: number;
  withdrawal: number;
  internalIn: number;
  internalOut: number;
  settlement: number;
  sdpRefund: number;
  specialPayment: number;
  adjustment: number;
  dpComm: number;
  wdComm: number;
  tlComm: number;
  dpBase: number;
  wdBase: number;
  tlBase: number;
};

export type MovementKey = Exclude<keyof DayMovement, 'date'>;

export const MOVEMENT_KEYS: MovementKey[] = [
  'deposit',
  'withdrawal',
  'internalIn',
  'internalOut',
  'settlement',
  'sdpRefund',
  'specialPayment',
  'adjustment',
  'dpComm',
  'wdComm',
  'tlComm',
  'dpBase',
  'wdBase',
  'tlBase',
];

export type ReportKey = MovementKey | 'securityDeposit' | 'totalComm' | 'balanceWithoutComm' | 'balanceWithComm';

// Column order for the main table, its daily rows, GRAND TOTAL and every
// pop-up ledger (after the first LEADERS / DATE column).
export const REPORT_COLUMNS: { key: ReportKey; label: string; balance?: boolean }[] = [
  { key: 'deposit', label: 'DEPOSIT' },
  { key: 'withdrawal', label: 'WITHDRAWAL' },
  { key: 'internalIn', label: 'INTERNAL IN' },
  { key: 'internalOut', label: 'INTERNAL OUT' },
  { key: 'settlement', label: 'SETTLEMENT' },
  { key: 'sdpRefund', label: 'SDP REFUND' },
  { key: 'specialPayment', label: 'SPECIAL PAYMENT' },
  { key: 'adjustment', label: 'ADJUSTMENT' },
  { key: 'securityDeposit', label: 'SDP' },
  { key: 'dpComm', label: 'DP COMM' },
  { key: 'wdComm', label: 'WD COMM' },
  { key: 'tlComm', label: 'TL COMM' },
  { key: 'totalComm', label: 'TOTAL COMM' },
  { key: 'balanceWithoutComm', label: 'BALANCE w/o COMM', balance: true },
  { key: 'balanceWithComm', label: 'BALANCE with COMM', balance: true },
];

const ALL_KEYS: ReportKey[] = [...MOVEMENT_KEYS, 'securityDeposit', 'totalComm', 'balanceWithoutComm', 'balanceWithComm'];

export type DayRow = DayMovement & { totalComm: number; balanceWithoutComm: number; balanceWithComm: number };

// A row's figures; null = no data yet (renders "–").
export type ReportTotals = Record<ReportKey, number | null>;

const round2 = (n: number) => Math.round(n * 100) / 100;

export function totalComm(d: Pick<DayMovement, 'dpComm' | 'wdComm' | 'tlComm'>): number {
  return round2(d.dpComm + d.wdComm + d.tlComm);
}

export function movement(d: DayMovement): number {
  return d.deposit - d.withdrawal + d.internalIn - d.internalOut - d.settlement - d.sdpRefund - d.specialPayment + d.adjustment;
}

// Effective (blended) rate shown under DP / WD / TL COMM, as a percent:
//   DP COMM ÷ Deposit, WD COMM ÷ Withdrawal, TL COMM ÷ (DP COMM + WD COMM),
// each over the part a rate applied to (*Base). Equals the configured rate
// when every shop-day uses the same one. Null (shows −) when that base is 0.
export const PCT_KEYS = ['dpComm', 'wdComm', 'tlComm'] as const;
export type PctKey = (typeof PCT_KEYS)[number];

export function commPct(v: Partial<Record<ReportKey, number | null>>, key: PctKey): number | null {
  const n = (k: ReportKey) => v[k] ?? 0;
  const [comm, base] = key === 'dpComm' ? [n('dpComm'), n('dpBase')] : key === 'wdComm' ? [n('wdComm'), n('wdBase')] : [n('tlComm'), n('tlBase')];
  if (Math.abs(base) < 0.005) return null;
  return (comm / base) * 100;
}

// Days in date order → each day with its TOTAL COMM and both running balances.
export function runBalances(opening: number, days: DayMovement[]): DayRow[] {
  let without = opening;
  let withComm = opening;
  return [...days]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => {
      const mv = movement(d);
      without = round2(without + mv);
      withComm = round2(withComm + mv + d.dpComm + d.wdComm + d.tlComm);
      return { ...d, totalComm: totalComm(d), balanceWithoutComm: without, balanceWithComm: withComm };
    });
}

// A leader's (or group's) total row: every column = sum of its days; the two
// BALANCE columns = the last day's balance (OPENING BAL if no days). With no
// opening and no days, everything is null. `sdp` = the Opening SDP total
// (SDP column), null when unknown.
export function summarize(opening: number | null, days: DayMovement[], sdp: number | null = null): ReportTotals {
  const rows = runBalances(opening ?? 0, days);
  const totals = {} as ReportTotals;
  for (const k of MOVEMENT_KEYS) totals[k] = rows.length ? round2(rows.reduce((s, r) => s + r[k], 0)) : null;
  totals.securityDeposit = sdp;
  totals.totalComm = rows.length ? round2(rows.reduce((s, r) => s + r.totalComm, 0)) : null;
  const last = rows[rows.length - 1];
  totals.balanceWithoutComm = last ? last.balanceWithoutComm : opening;
  totals.balanceWithComm = last ? last.balanceWithComm : opening;
  return totals;
}

// GRAND TOTAL: each column = sum of the rows (balances = sum of each row's
// ending balance). Null when every row is null for that column.
export function grandTotal(rows: ReportTotals[]): ReportTotals {
  const out = {} as ReportTotals;
  for (const key of ALL_KEYS) {
    let sum: number | null = null;
    for (const r of rows) if (r[key] !== null) sum = round2((sum ?? 0) + (r[key] as number));
    out[key] = sum;
  }
  return out;
}

// Per-shop (or per-group) days → one combined day list (summed by date).
// Leader daily = sum of its shops; Leader Summary day = sum of its groups.
export function combineDays(lists: DayMovement[][]): DayMovement[] {
  const byDate = new Map<string, DayMovement>();
  for (const list of lists) {
    for (const d of list) {
      const cur = byDate.get(d.date);
      if (!cur) {
        byDate.set(d.date, { ...d });
        continue;
      }
      for (const k of MOVEMENT_KEYS) cur[k] = round2(cur[k] + d[k]);
    }
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// Combined opening: null only when every part is null.
export function combineOpening(values: (number | null)[]): number | null {
  let sum: number | null = null;
  for (const v of values) if (v !== null) sum = round2((sum ?? 0) + v);
  return sum;
}
