// Phase 7 — Today's Opening row Actions (Edit / Bulk Edit / Delete) against
// PostgreSQL. Same product/table split as openingPageService.ts (read side)
// and importService.ts's importOpeningFile() (upload side) — this is the
// third, mutation-focused piece of that same "Today's Opening" surface, and
// deliberately reuses their conventions rather than inventing new ones:
//   - agents.agent_code is the lookup key (never rewritten by Edit — see
//     updateOpeningAgents' own comment on why).
//   - leader is free text, resolved via find-or-create (mirrors
//     scripts/migrate-data.ts's getOrCreateLeader, reimplemented locally
//     since that script also pulls in Google Sheets fetch helpers this
//     table-only code must never depend on).
//   - brand is a closed set per product (find-only, matching the closed-set
//     combobox both pages' Edit form already presents it as — Edit does not
//     invent new brand codes).
//   - amount fields reuse openingValidation.ts's own checkOptionalAmountField
//     (already the real server-side rule for the same two fields on the
//     upload path) rather than a second, possibly-diverging numeric check.
import { eq, and, inArray, sql } from 'drizzle-orm';
import { getDb } from '../db/client';
import * as schema from '../db/schema';
import { checkOptionalAmountField } from '../openingValidation';
import { parseAmount } from '../format';
import { buildGhostAgentMap, reconcileGhostsOntoAgent } from './shopIdentityReconciliation';
import { invalidateBalanceCache } from './balanceService';

export type Product = 'cashout' | 'sendmoney';

export type OpeningFieldUpdates = {
  leader?: string;
  brand?: string;
  openingBalance?: string;
  sdp?: string;
  // Opening's daily-upload Missing Shops review (Phase 3) — the Bulk Import
  // wizard's Mark Inactive/Zero out actions call this same route/function
  // directly (Zero out combines this with openingBalance/sdp = '0').
  isActive?: boolean;
};

export class OpeningActionError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function validateAmountField(label: string, value: string): void {
  const result = checkOptionalAmountField(value);
  if (result) throw new OpeningActionError(`${label}: ${result.message}`, 400);
}

// Find-or-create by trimmed name, with an onConflictDoNothing race guard —
// extracted from updateOpeningAgents/createOpeningAgent below, where this
// exact sequence was duplicated. Also reused by importOpeningFile
// (importService.ts) for the daily-upload wizard's "Yes, new shop" insert
// path, so a shop's Leader resolves the same way everywhere it's set.
// Returns null for blank/'-' (matches both original call sites' "no leader"
// convention) — never call this with an empty name expecting a real id back.
export async function resolveOrCreateLeaderId(
  tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0],
  name: string
): Promise<number | null> {
  // One leader per name regardless of letter case or spaces ("Daraz" =
  // "DARAZ" = "DA RAZ"); new leaders are stored ALL CAPS, single spaces.
  // Same rule as scripts/_merge-duplicate-leaders.ts.
  const display = name.trim().replace(/\s+/g, ' ').toUpperCase();
  if (!display || display === '-') return null;
  const key = display.replace(/ /g, '');
  const find = () =>
    tx
      .select({ id: schema.leaders.id })
      .from(schema.leaders)
      .where(sql`regexp_replace(upper(${schema.leaders.name}), '\\s', '', 'g') = ${key}`)
      .orderBy(schema.leaders.id)
      .limit(1);
  const [existing] = await find();
  if (existing) return existing.id;
  const [inserted] = await tx.insert(schema.leaders).values({ name: display }).onConflictDoNothing({ target: schema.leaders.name }).returning({ id: schema.leaders.id });
  if (inserted) return inserted.id;
  const [raced] = await find();
  return raced?.id ?? null;
}

// Single Edit and Bulk Edit are the SAME operation at different scale — one
// agentCode or many, always one transaction, always all-or-nothing. Per
// explicit instruction: prefer one server-side mutation over a sequence of
// independent per-row calls that could leave a selection half-updated.
export async function updateOpeningAgents(product: Product, agentCodes: string[], updates: OpeningFieldUpdates): Promise<{ updatedCount: number }> {
  if (agentCodes.length === 0) throw new OpeningActionError('No agents specified.', 400);

  if (updates.openingBalance !== undefined) validateAmountField('Opening Balance', updates.openingBalance);
  if (updates.sdp !== undefined) validateAmountField('SDP', updates.sdp);

  const db = getDb();
  let updatedCount = 0;

  await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: schema.agents.id, agentCode: schema.agents.agentCode })
      .from(schema.agents)
      .where(and(eq(schema.agents.product, product), inArray(schema.agents.agentCode, agentCodes)));

    const idByCode = new Map(rows.map((r) => [r.agentCode, r.id]));
    const missing = agentCodes.filter((code) => !idByCode.has(code));
    if (missing.length > 0) {
      throw new OpeningActionError(`Agent(s) not found, no changes were made: ${missing.join(', ')}`, 404);
    }

    const leaderId: number | null | undefined = updates.leader !== undefined
      ? await resolveOrCreateLeaderId(tx, updates.leader)
      : undefined;

    // Brand is find-ONLY (no create) — both pages' Edit form presents Brand
    // as a closed-set combobox (allowCustom not set), so a value reaching
    // here that isn't already a real row for this product is a genuine
    // input error, not a new brand to register.
    let brandId: number | null | undefined;
    if (updates.brand !== undefined) {
      const trimmed = updates.brand.trim().toUpperCase();
      if (!trimmed || trimmed === '-') {
        brandId = null;
      } else {
        const [existing] = await tx.select({ id: schema.brands.id }).from(schema.brands).where(and(eq(schema.brands.product, product), eq(schema.brands.code, trimmed)));
        if (!existing) throw new OpeningActionError(`"${updates.brand}" is not a recognized brand for this product.`, 400);
        brandId = existing.id;
      }
    }
    // A blank amount field means "clear it" — writes the column's true
    // nullable state rather than inventing a 0. Cashout's own display layer
    // already coerces null to 0 (see openingPageService.ts), so this is
    // invisible there; Send Money's display keeps the real null, correctly.
    const openingBalance = updates.openingBalance !== undefined
      ? (updates.openingBalance.trim() === '' ? null : parseAmount(updates.openingBalance).toFixed(2))
      : undefined;
    const sdp = updates.sdp !== undefined
      ? (updates.sdp.trim() === '' ? null : parseAmount(updates.sdp).toFixed(2))
      : undefined;

    const setValues: Partial<typeof schema.agents.$inferInsert> = { updatedAt: new Date() };
    if (leaderId !== undefined) setValues.leaderId = leaderId;
    if (brandId !== undefined) setValues.brandId = brandId;
    if (openingBalance !== undefined) setValues.openingBalance = openingBalance;
    if (sdp !== undefined) setValues.sdp = sdp;
    if (updates.isActive !== undefined) setValues.isActive = updates.isActive;

    const ids = agentCodes.map((code) => idByCode.get(code)!);
    await tx.update(schema.agents).set(setValues).where(inArray(schema.agents.id, ids));
    updatedCount = ids.length;
  });

  invalidateBalanceCache();
  return { updatedCount };
}

export type NewOpeningAgent = {
  agentCode: string;
  leader?: string;
  brand?: string;
  openingBalance?: string;
  sdp?: string;
};

// "New Account" — the create side of the same Today's Opening surface.
// Deliberately a real INSERT, never an upsert: creating an agentCode that
// already exists for this product is a genuine input error (the roster
// already has that shop), not a silent overwrite of its Edit history —
// caught inside the same transaction as the insert to avoid a race between
// the pre-check and the write.
export async function createOpeningAgent(product: Product, input: NewOpeningAgent): Promise<{ agentCode: string }> {
  const agentCode = input.agentCode.trim();
  if (!agentCode) throw new OpeningActionError('Agent Name is required.', 400);

  if (input.openingBalance !== undefined) validateAmountField('Opening Balance', input.openingBalance);
  if (input.sdp !== undefined) validateAmountField('SDP', input.sdp);

  const db = getDb();

  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(and(eq(schema.agents.product, product), eq(schema.agents.agentCode, agentCode)));
    if (existing) throw new OpeningActionError(`"${agentCode}" already exists for this product.`, 409);

    const leaderId = await resolveOrCreateLeaderId(tx, input.leader ?? '');

    let brandId: number | null = null;
    const brandCode = (input.brand ?? '').trim().toUpperCase();
    if (brandCode && brandCode !== '-') {
      const [existingBrand] = await tx.select({ id: schema.brands.id }).from(schema.brands).where(and(eq(schema.brands.product, product), eq(schema.brands.code, brandCode)));
      if (!existingBrand) throw new OpeningActionError(`"${input.brand}" is not a recognized brand for this product.`, 400);
      brandId = existingBrand.id;
    }

    const openingBalance = input.openingBalance !== undefined && input.openingBalance.trim() !== '' ? parseAmount(input.openingBalance).toFixed(2) : null;
    const sdp = input.sdp !== undefined && input.sdp.trim() !== '' ? parseAmount(input.sdp).toFixed(2) : null;

    // Ghost map built inside this same transaction — see
    // shopIdentityReconciliation.ts's own header comment. Opening's manual
    // "Add Shop" action gets the exact same identity rule as the bulk
    // import path: a lower-volume, but still real, second way Opening can
    // define a shop.
    const ghostAgentMap = await buildGhostAgentMap(tx, product);

    const [inserted] = await tx.insert(schema.agents).values({
      product,
      agentCode,
      leaderId,
      brandId,
      openingBalance,
      sdp,
      updatedAt: new Date(),
    }).returning({ id: schema.agents.id });

    const ghosts = ghostAgentMap.get(agentCode.trim().toUpperCase()) ?? [];
    if (ghosts.length > 0) await reconcileGhostsOntoAgent(tx, ghosts, inserted.id);
  });

  invalidateBalanceCache();
  return { agentCode };
}

export type DeleteBlockedReason = { table: string; count: number };

// Hard-delete only when nothing references this agent. No cascade is ever
// invented here — agents.id is a real FK target for agent_wallets,
// wallet_transactions (the historical ledger), wallet_status_overrides,
// estimated_balance_entries, and transfer_queue_linked_accounts, none of
// which have an ON DELETE rule in the schema, so an unchecked DELETE would
// either fail on a raw FK-violation (opaque to the caller) or, if a cascade
// were added, silently destroy transaction history — neither acceptable
// without an explicit product decision. Checking first turns that into a
// clear, safe, listed reason instead.
export async function deleteOpeningAgent(product: Product, agentCode: string): Promise<{ deleted: true }> {
  const db = getDb();

  await db.transaction(async (tx) => {
    const [agent] = await tx
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(and(eq(schema.agents.product, product), eq(schema.agents.agentCode, agentCode)));
    if (!agent) throw new OpeningActionError(`Agent "${agentCode}" not found.`, 404);

    const [wallets] = await tx.select({ c: sql<number>`count(*)::int` }).from(schema.agentWallets).where(eq(schema.agentWallets.agentId, agent.id));
    const [txns] = await tx.select({ c: sql<number>`count(*)::int` }).from(schema.walletTransactions).where(eq(schema.walletTransactions.agentId, agent.id));
    const [statusOverride] = await tx.select({ c: sql<number>`count(*)::int` }).from(schema.walletStatusOverrides).where(eq(schema.walletStatusOverrides.agentId, agent.id));
    const [estEntries] = await tx.select({ c: sql<number>`count(*)::int` }).from(schema.estimatedBalanceEntries).where(eq(schema.estimatedBalanceEntries.agentId, agent.id));
    const [linkedAccounts] = await tx.select({ c: sql<number>`count(*)::int` }).from(schema.transferQueueLinkedAccounts).where(eq(schema.transferQueueLinkedAccounts.cashoutAgentId, agent.id));

    const blocked: DeleteBlockedReason[] = [
      { table: 'wallet record(s)', count: wallets.c },
      { table: 'transaction record(s)', count: txns.c },
      { table: 'wallet status override(s)', count: statusOverride.c },
      { table: 'estimated opening entrie(s)', count: estEntries.c },
      { table: 'transfer queue linked account(s)', count: linkedAccounts.c },
    ].filter((r) => r.count > 0);

    if (blocked.length > 0) {
      const detail = blocked.map((r) => `${r.count} ${r.table}`).join(', ');
      throw new OpeningActionError(`Cannot delete "${agentCode}": referenced by ${detail}. Remove or reassign these first.`, 409);
    }

    await tx.delete(schema.agents).where(eq(schema.agents.id, agent.id));
  });

  invalidateBalanceCache();
  return { deleted: true };
}

// Recomputes a shop's agents.opening_balance AND agents.sdp as the sum of
// its own opening_wallet_lines — the exact same aggregation
// importOpeningFile() already does at upload time for both fields — so
// editing or deleting one wallet's line here keeps the shop-level totals
// (what Company Balance / the Opening page's own KPI bar read) correct
// without a separate reconciliation step.
async function recomputeAgentOpeningFromLines(tx: Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0], agentId: number): Promise<void> {
  const [{ openingTotal, sdpTotal }] = await tx
    .select({
      openingTotal: sql<string>`coalesce(sum(${schema.openingWalletLines.openingBalance}), 0)::text`,
      sdpTotal: sql<string>`coalesce(sum(${schema.openingWalletLines.sdp}), 0)::text`,
    })
    .from(schema.openingWalletLines)
    .where(eq(schema.openingWalletLines.agentId, agentId));
  await tx.update(schema.agents).set({ openingBalance: openingTotal, sdp: sdpTotal, updatedAt: new Date() }).where(eq(schema.agents.id, agentId));
}

// Editing a per-wallet Opening Balance/SDP line — each opening_wallet_lines
// row is its own real entry (one per file row that carried a wallet
// suffix), so this is a real, single-row edit, not routed through the
// shop-level agentCode update path at all. Either field is optional —
// Single Edit sends both, Bulk Edit may send just one.
export async function updateOpeningWalletLine(lineId: number, updates: { openingBalance?: string; sdp?: string }): Promise<{ agentId: number }> {
  if (updates.openingBalance !== undefined) validateAmountField('Opening Balance', updates.openingBalance);
  if (updates.sdp !== undefined) validateAmountField('SDP', updates.sdp);
  const db = getDb();
  let agentId = 0;

  await db.transaction(async (tx) => {
    const [line] = await tx.select({ agentId: schema.openingWalletLines.agentId }).from(schema.openingWalletLines).where(eq(schema.openingWalletLines.id, lineId));
    if (!line) throw new OpeningActionError('Wallet line not found.', 404);
    agentId = line.agentId;

    const setValues: Partial<typeof schema.openingWalletLines.$inferInsert> = { updatedAt: new Date() };
    if (updates.openingBalance !== undefined) {
      setValues.openingBalance = updates.openingBalance.trim() === '' ? '0.00' : parseAmount(updates.openingBalance).toFixed(2);
    }
    if (updates.sdp !== undefined) {
      setValues.sdp = updates.sdp.trim() === '' ? '0.00' : parseAmount(updates.sdp).toFixed(2);
    }
    await tx.update(schema.openingWalletLines).set(setValues).where(eq(schema.openingWalletLines.id, lineId));
    await recomputeAgentOpeningFromLines(tx, agentId);
  });

  invalidateBalanceCache();
  return { agentId };
}

export async function deleteOpeningWalletLine(lineId: number): Promise<{ agentId: number }> {
  const db = getDb();
  let agentId = 0;

  await db.transaction(async (tx) => {
    const [line] = await tx.select({ agentId: schema.openingWalletLines.agentId }).from(schema.openingWalletLines).where(eq(schema.openingWalletLines.id, lineId));
    if (!line) throw new OpeningActionError('Wallet line not found.', 404);
    agentId = line.agentId;

    await tx.delete(schema.openingWalletLines).where(eq(schema.openingWalletLines.id, lineId));
    await recomputeAgentOpeningFromLines(tx, agentId);
  });

  invalidateBalanceCache();
  return { agentId };
}
