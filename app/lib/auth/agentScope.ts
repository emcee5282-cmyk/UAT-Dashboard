// Which shops an agent-app account may see — the ONE check every leader /
// sub-agent data route uses (balances, Missing, ticket create, shop and
// Agent ID pickers; exports are built from those same responses).
//
// - Leader account: every shop of its leaders row (families = null).
// - Agent (sub agent) account: shops of its PARENT leader whose family is in
//   users.agent_families. session.leaderId is deliberately NULL for them
//   (session.ts), so any leader route that doesn't go through this helper
//   refuses them (403) instead of showing the parent's whole pool.
// - Anyone else: null → the route refuses.
// Pure: no DB imports, so tests and the page can use it.
import { shopFamily } from '@/app/lib/shopFamily';
import { AGENT_ROLE_KEY } from './permissions';

export { AGENT_ROLE_KEY as AGENT_ROLE } from './permissions';

export type AgentScope = {
  leaderId: number;
  /** null = the leader's whole pool; otherwise only these families */
  families: string[] | null;
};

type ScopeSource = { role: string; leaderId: number | null; agentScope?: AgentScope | null };

export function getAgentScope(session: ScopeSource): AgentScope | null {
  if (session.role === AGENT_ROLE_KEY) return session.agentScope ?? null;
  return session.leaderId ? { leaderId: session.leaderId, families: null } : null;
}

/** Session-side: build a sub agent's scope from the user row (null = no access). */
export function subAgentScope(leaderId: number | null, families: readonly string[] | null): AgentScope | null {
  const f = (families ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean);
  return leaderId && f.length ? { leaderId, families: f } : null;
}

/** Is this shop (by its code / name) inside the scope? Leader check is the caller's (by leaderId). */
export function shopInScope(scope: AgentScope, shopCode: string): boolean {
  return scope.families === null || scope.families.includes(shopFamily(shopCode));
}

export function filterByScope<T>(scope: AgentScope, rows: T[], code: (r: T) => string): T[] {
  return scope.families === null ? rows : rows.filter((r) => shopInScope(scope, code(r)));
}
