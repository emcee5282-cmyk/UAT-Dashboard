// Leader portal → Balance. Every shop under the signed-in leader (both
// products), with the same figures the Balance page computes
// (getAgentBalances), plus a total row. Scoped ONLY by getAgentScope (the
// leader's shops; a sub agent: only its families, so the total too) —
// no leader/shop id is ever read from the request, so a leader can never
// see another leader's shops. SDP, frozen amount and the other internal
// columns are deliberately never sent.
// Terms & conditions: 403 tnc_required until the active version is accepted.
import { NextRequest, NextResponse } from 'next/server';
import { and, eq, inArray, max } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { agents, importBatches, openingWalletLines, stagnantBalanceTracking } from '@/app/lib/db/schema';
import { deriveLastActiveDate } from '@/app/lib/lastActiveLabel';
import { toAgentShopStatus, type AgentShopStatus } from '@/app/lib/agentShopStatus';
import { authorizeApi } from '@/app/lib/auth/guard';
import { filterByScope, getAgentScope } from '@/app/lib/auth/agentScope';
import { getAgentBalances, type Product } from '@/app/lib/services/balanceService';
import { MISSING_WALLET_TYPES } from '@/app/lib/missingCases';
import { requireTncAccepted } from '@/app/lib/services/tncService';

type LeaderBalanceRow = {
  agentId: number;
  agentCode: string;
  product: Product;
  companyBalance: number;
  openingBalance: number;
  totalDp: number;
  totalWd: number;
  totalTopUp: number;
  totalSettlement: number;
  // Additive (agent app Balance): Balance Inside, Agent Withdrawal, and the
  // 3-state status mapped from Wallet Status (app/lib/agentShopStatus.ts).
  inside: number;
  agentWd: number;
  status: AgentShopStatus;
  // Disconnected shops only: last day with a WD ('YYYY-MM-DD'), from the
  // Stagnant tracking (latest Estimated Balance upload − no-WD streak).
  // null = no record. Same source as the Discrepancy TG image's "Last active".
  lastActive?: string | null;
  // Additive: the shop's wallet types (nagad / bkash / rocket / upay), every
  // wallet logged in or not — the agent app's Wallet filter.
  wallets: string[];
};

// Wallet from a name's suffix: "N-M1PS1-CASIO012-RK", "DIAMOND006RK" → rocket.
// The suffix must follow a hyphen or a digit, so a name that merely ends in
// those letters doesn't count.
const SUFFIX_WALLET: Record<string, string> = { NG: 'nagad', BK: 'bkash', RK: 'rocket', UP: 'upay' };
function walletFromName(name: string): string | null {
  const m = /(?:-|\d)(NG|BK|RK|UP)$/i.exec(name.trim());
  return m ? SUFFIX_WALLET[m[1].toUpperCase()] : null;
}

const FIELDS = ['companyBalance', 'openingBalance', 'totalDp', 'totalWd', 'totalTopUp', 'totalSettlement'] as const;

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  const scope = getAgentScope(session);
  if (!scope) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  // Terms & conditions gate (server side): 403 {"error":"tnc_required"} until this
  // account accepted the active version; the page then shows the blocking modal.
  const tncGate = await requireTncAccepted(session.userId);
  if (tncGate) return tncGate;

  const roster = await getDb().select({ id: agents.id, code: agents.agentCode }).from(agents).where(eq(agents.leaderId, scope.leaderId));
  const own = filterByScope(scope, roster, (a) => a.code);
  const ownIds = new Set(own.map((a) => a.id));

  const products: Product[] = ['cashout', 'sendmoney'];
  const perProduct = await Promise.all(products.map((p) => getAgentBalances(p)));

  // A shop's wallets (agent app Wallet filter) = its Balance Limit wallets
  // (logged in or not) + the wallet in its name: Send Money = the shop
  // code's suffix; Cashout = the wallet names on its Opening lines. A shop
  // with none anywhere ("No Record", not in either upload) shows under All
  // Wallet only.
  const lineNames = new Map<number, string[]>();
  if (ownIds.size > 0) {
    const lines = await getDb()
      .select({ agentId: openingWalletLines.agentId, name: openingWalletLines.rawAgentName })
      .from(openingWalletLines)
      .where(inArray(openingWalletLines.agentId, [...ownIds]));
    for (const l of lines) lineNames.set(l.agentId, [...(lineNames.get(l.agentId) ?? []), l.name]);
  }
  const walletsOf = (a: { agentId: number; agentCode: string; walletType: string[]; walletTypeAll?: string[] }) => {
    const set = new Set((a.walletTypeAll ?? a.walletType).map((t) => t.toLowerCase()));
    for (const n of [a.agentCode, ...(lineNames.get(a.agentId) ?? [])]) {
      const w = walletFromName(n);
      if (w) set.add(w);
    }
    return [...set].filter((t) => (MISSING_WALLET_TYPES as readonly string[]).includes(t));
  };

  const rows: LeaderBalanceRow[] = [];
  perProduct.forEach((list, i) => {
    for (const a of list) {
      if (!ownIds.has(a.agentId)) continue;
      rows.push({
        agentId: a.agentId,
        agentCode: a.agentCode,
        product: products[i],
        companyBalance: a.companyBalance,
        openingBalance: a.openingBalance,
        totalDp: a.totalDp,
        totalWd: a.totalWd,
        totalTopUp: a.totalTopUp,
        totalSettlement: a.totalSettlement,
        inside: a.balanceInside,
        agentWd: a.agentWithdrawal,
        status: toAgentShopStatus(a.walletStatus),
        wallets: walletsOf(a),
      });
    }
  });
  const disc = rows.filter((r) => r.status === 'disconnected');
  if (disc.length > 0) {
    const tracked = await getDb()
      .select({
        agentId: stagnantBalanceTracking.agentId,
        streak: stagnantBalanceTracking.noDataStreakDays,
        cutoff: stagnantBalanceTracking.lastCheckedCutoffDate,
      })
      .from(stagnantBalanceTracking)
      .where(inArray(stagnantBalanceTracking.agentId, [...new Set(disc.map((r) => r.agentId))]));
    const byId = new Map(tracked.map((t) => [t.agentId, deriveLastActiveDate(t.cutoff, t.streak)]));
    for (const r of disc) r.lastActive = byId.get(r.agentId) ?? null;
  }
  rows.sort((a, b) => b.companyBalance - a.companyBalance || a.agentCode.localeCompare(b.agentCode));

  const total = Object.fromEntries(FIELDS.map((f) => [f, rows.reduce((s, r) => s + (r[f] || 0), 0)])) as Record<(typeof FIELDS)[number], number>;

  // Additive: latest completed Balance Limit upload (either product) — the
  // agent app's "Last update".
  const [last] = await getDb()
    .select({ at: max(importBatches.uploadedAt) })
    .from(importBatches)
    .where(and(eq(importBatches.importType, 'balancelimit'), eq(importBatches.status, 'completed')));
  return NextResponse.json({ rows, total, shopCount: rows.length, lastUpdate: last?.at ?? null }, { headers: { 'Cache-Control': 'no-store' } });
}
