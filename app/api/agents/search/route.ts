// Leader-scoped agent lookup for the Create Ticket flow (app/tickets/create).
// Serves BOTH the Agent concern "Agent ID" search and the Shop replacement
// "Shop" search — in this app's data model a shop IS an agent (see
// schema.ts), so there's one real dataset behind both UI labels.
import { NextRequest, NextResponse } from 'next/server';
import { and, eq, ilike, inArray } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { agents, agentWallets, walletTypes } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { getAgentBalances } from '@/app/lib/services/balanceService';
import { toAgentShopStatus, walletName } from '@/app/lib/agentShopStatus';
import { filterByScope, getAgentScope } from '@/app/lib/auth/agentScope';

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  // Leader = whole roster; sub agent = parent leader's roster, own families only.
  const scope = getAgentScope(session);
  if (!scope) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const q = (request.nextUrl.searchParams.get('q') ?? '').trim();
  // No `q` is the common case here: the create-ticket form fetches a
  // leader's whole roster once and filters it client-side (matching the
  // mockup's own in-memory substring filter exactly, keystroke by
  // keystroke, no per-keystroke round trip). Deliberately no LIMIT — this
  // is always scoped to one leader's own roster (agents.leaderId is
  // indexed), and real rosters run up to ~4,900 today; a hardcoded cap
  // here previously truncated a large leader's roster silently (some of
  // their real agents would just never appear in search).
  const db = getDb();
  const all = await db
    .select({ id: agents.id, agentCode: agents.agentCode, product: agents.product })
    .from(agents)
    .where(
      and(
        eq(agents.leaderId, scope.leaderId),
        eq(agents.isActive, true),
        q ? ilike(agents.agentCode, `%${q}%`) : undefined
      )
    )
    .orderBy(agents.agentCode);
  const rows = filterByScope(scope, all, (r) => r.agentCode);

  // Additive (agent app shop picker): `wallet` = the shop's wallet names
  // ("Bkash" or "Bkash, Nagad"; every wallet row, logged in or not, '' if
  // none) and `status` = active | disconnected | disabled from the Balance
  // page's Wallet Status (app/lib/agentShopStatus.ts). Existing fields
  // unchanged.
  const ids = rows.map((r) => r.id);
  const [walletRows, ...perProduct] = await Promise.all([
    ids.length
      ? db
          .selectDistinct({ agentId: agentWallets.agentId, code: walletTypes.code })
          .from(agentWallets)
          .innerJoin(walletTypes, eq(walletTypes.id, agentWallets.walletTypeId))
          .where(inArray(agentWallets.agentId, ids))
      : Promise.resolve([] as { agentId: number; code: string }[]),
    ...(['cashout', 'sendmoney'] as const).map((p) => getAgentBalances(p)),
  ]);
  const walletsBy = new Map<number, string[]>();
  for (const w of walletRows) {
    const list = walletsBy.get(w.agentId) ?? [];
    list.push(walletName(w.code));
    walletsBy.set(w.agentId, list);
  }
  const statusBy = new Map<number, string>();
  for (const list of perProduct) for (const a of list) statusBy.set(a.agentId, a.walletStatus);

  return NextResponse.json({
    agents: rows.map((r) => ({
      ...r,
      wallet: (walletsBy.get(r.id) ?? []).sort().join(', '),
      status: toAgentShopStatus(statusBy.get(r.id)),
    })),
  });
}
