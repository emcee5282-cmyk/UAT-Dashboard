import {
  pgTable,
  pgEnum,
  serial,
  bigserial,
  bigint,
  integer,
  text,
  numeric,
  boolean,
  timestamp,
  date,
  uniqueIndex,
  index,
  jsonb,
  primaryKey,
  customType,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';

// ---------------------------------------------------------------------------
// Schema for the centralized operations database — see
// docs/DATABASE_MIGRATION_PLAN.md for the full analysis/reasoning behind
// each table. This file is the design only: no migration has been generated
// or applied yet.
//
// `product` shows up on most tables because Cashout and Send Money are
// currently two fully parallel Google Sheets structures; here they share
// one set of tables discriminated by this column instead of being
// duplicated schemas (see migration plan, "duplicate data" section).
//
// Ticketing tables are intentionally NOT included yet, per explicit
// instruction — `agents` and `users` below are shaped so ticketing tables
// can reference them later without any change to what's here.
// ---------------------------------------------------------------------------

export const productEnum = pgEnum('product', ['cashout', 'sendmoney']);
export const transactionTypeEnum = pgEnum('transaction_type', ['topup', 'settlement']);
export const priorityEnum = pgEnum('priority', ['Low', 'Normal', 'High']);
export const walletStatusEnum = pgEnum('wallet_status_value', ['Active', 'Inactive', 'Suspended']);

// ---------------------------------------------------------------------------
// Reference / lookup tables
// ---------------------------------------------------------------------------

export const brands = pgTable(
  'brands',
  {
    id: serial('id').primaryKey(),
    product: productEnum('product').notNull(),
    code: text('code').notNull(), // 'M1','K1','SH', etc.
    displayName: text('display_name'),
  },
  (t) => [uniqueIndex('brands_product_code_uq').on(t.product, t.code)]
);

export const leaders = pgTable('leaders', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  // Replaces the hardcoded EXCLUDED_SDP_LEADERS array in app code — moving
  // this from code to data was flagged as a real behavior change in the
  // migration plan (worth confirming with the business), not a neutral
  // refactor.
  excludedFromSdp: boolean('excluded_from_sdp').notNull().default(false),
});

export const walletTypes = pgTable('wallet_types', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(), // 'BKASH','NAGAD','ROCKET','UPAY'
});

// ---------------------------------------------------------------------------
// Auth (foundational — not sheet-derived, needed regardless of ticketing)
// ---------------------------------------------------------------------------

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name'),
  role: text('role').notNull().default('admin'),
  // Nullable — only role:'leader' accounts have one. Links a login account
  // to the leaders row it represents, so ticket creation can scope
  // "shop replacement" search to that leader's own agents (agents.leaderId)
  // without any string-matching between users.name and leaders.name.
  leaderId: integer('leader_id').references(() => leaders.id),
  // Role 'agent' (sub agent) only: the families of the parent leader's shops
  // this account may see (app/lib/shopFamily.ts). Null for every other role.
  agentFamilies: text('agent_families').array(),
  // 'active' | 'deactivated' — users are never hard-deleted (audit history
  // references them). "Locked" is not a status value; it's derived from
  // lockedUntil being in the future.
  status: text('status').notNull().default('active'),
  // Free-text team label shown on User Management (no team table exists).
  team: text('team'),
  // Set on create and on admin reset — the user is held on /change-password
  // until they pick a new one (see proxy.ts).
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  failedLoginCount: integer('failed_login_count').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  passwordChangedAt: timestamp('password_changed_at', { withTimezone: true }),
  // Profile photo as a data:image/(webp|jpeg|png);base64 URL (640x640,
  // under 1MB — enforced by PATCH /api/me/avatar). Null = initials.
  avatar: text('avatar'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  // Online presence (migration 0056) — NOT account status and NOT the
  // session idle clock. See app/lib/presence.ts.
  lastActiveAt: timestamp('last_active_at', { withTimezone: true }),
});

// One row per login. The cookie carries a random token; only its SHA-256
// is stored here, so a DB leak can't be replayed as a session.
export const sessions = pgTable(
  'sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id),
    tokenHash: text('token_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    // Why it ended (EndReason in app/lib/auth/logoutReason.ts; migration
    // 0064). null = still live, or ended before 0064.
    revokedReason: text('revoked_reason'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    // Idle timeout for this session; null = SESSION_IDLE_MS (migration 0061).
    idleMs: integer('idle_ms'),
    // Missing PIN entered on this session (migration 0063); null = locked.
    missingUnlockedAt: timestamp('missing_unlocked_at', { withTimezone: true }),
  },
  (t) => [index('sessions_user_id_idx').on(t.userId), uniqueIndex('sessions_token_hash_uq').on(t.tokenHash)]
);

// Roles and what each may do. users.role holds roles.key (stable slug;
// renaming a role only changes `name`). The permission strings are the
// catalog in app/lib/auth/permissions.ts. 'admin' is locked (always full
// access, enforced in code); 'system' is hidden (scheduler account).
export const roles = pgTable(
  'roles',
  {
    id: serial('id').primaryKey(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    locked: boolean('locked').notNull().default(false),
    hidden: boolean('hidden').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: integer('updated_by').references(() => users.id),
  },
  (t) => [uniqueIndex('roles_key_uq').on(t.key), uniqueIndex('roles_name_uq').on(sql`lower(${t.name})`)]
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: integer('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permission: text('permission').notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permission] })]
);

// Append-only security log. actorUserId is who did it (null for a failed
// login against an unknown username); targetUserId is whose account it
// touched. usernameAttempted keeps the typed username for failed logins.
export const authAuditLog = pgTable(
  'auth_audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    event: text('event').notNull(),
    actorUserId: integer('actor_user_id').references(() => users.id),
    targetUserId: integer('target_user_id').references(() => users.id),
    usernameAttempted: text('username_attempted'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    details: jsonb('details'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('auth_audit_log_created_at_idx').on(t.createdAt),
    index('auth_audit_log_target_user_idx').on(t.targetUserId),
  ]
);

// ---------------------------------------------------------------------------
// Core roster (current-state)
// ---------------------------------------------------------------------------

export const agents = pgTable(
  'agents',
  {
    id: serial('id').primaryKey(),
    product: productEnum('product').notNull(),
    // The canonical bare code, post stripBrandSuffix normalization — see
    // migration plan risk #1. This is the single join key every other
    // table below hangs off, replacing today's string-matching-across-
    // sheets convention.
    agentCode: text('agent_code').notNull(),
    leaderId: integer('leader_id').references(() => leaders.id),
    brandId: integer('brand_id').references(() => brands.id),
    openingBalance: numeric('opening_balance', { precision: 18, scale: 2 }),
    // Whatever openingBalance held immediately BEFORE the most recent
    // Opening upload overwrote it — carried forward by importOpeningFile()
    // on every import, one snapshot deep (not a full history). Estimated
    // Opening's own shopRows/walletRows (readEstimatedOpeningDisplayPg) use
    // this as their baseline instead of the live column, specifically so a
    // fresh Opening upload doesn't instantly become its own estimate's
    // baseline — the whole point of the Estimate is to project today's
    // figure from the LAST CONFIRMED day's Opening plus today's live
    // Deposit/Withdrawal, so ops can validate the next real upload against
    // it. Every other reader of openingBalance (the /summary roster table,
    // Agent Balance, Settlement, Dashboard, etc.) is intentionally
    // untouched — this column exists only for that one validation purpose.
    previousOpeningBalance: numeric('previous_opening_balance', { precision: 18, scale: 2 }),
    sdp: numeric('sdp', { precision: 18, scale: 2 }),
    // Opening Balance's daily-upload feature (see importOpeningFile in
    // importService.ts): isActive backs the "Mark Inactive" action on a shop
    // missing from a day's file (store + badge only this pass — no other
    // page's calculations read this yet). lastImportMatchedAt is set
    // whenever a row in an uploaded file resolves to this agent (matched or
    // freshly inserted) — deliberately separate from updatedAt, which also
    // moves on a plain manual Edit; "last successful match" needs to mean
    // specifically "last time an upload confirmed this shop," not any edit.
    isActive: boolean('is_active').notNull().default(true),
    lastImportMatchedAt: timestamp('last_import_matched_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('agents_product_code_uq').on(t.product, t.agentCode),
    index('agents_leader_id_idx').on(t.leaderId),
    index('agents_brand_id_idx').on(t.brandId),
  ]
);

export const agentWallets = pgTable(
  'agent_wallets',
  {
    id: serial('id').primaryKey(),
    agentId: integer('agent_id').notNull().references(() => agents.id),
    walletTypeId: integer('wallet_type_id').references(() => walletTypes.id),
    accountStatus: text('account_status'), // populated from the raw "Group" cell (no real "Account Status" input column exists — see balanceLimitParser.ts), feeds live wallet-status derivation
    groupCode: text('group_code'), // raw "Group" column (feeds brand resolution today)
    // The Balance Limit upload's own raw "Account" cell verbatim (e.g.
    // "01402636932 - N-M1AG-M1-JETT013-NG") — previously parsed only to
    // extract shopCode/walletType (see balanceLimitParser.ts) and then
    // discarded; now persisted so Transfer Queue can display the real
    // per-wallet identifier instead of falling back to the bare agent code.
    // Only populated by uploads from this point forward — rows written by
    // an earlier upload stay null until their next re-upload.
    rawAccount: text('raw_account'),
    balance: numeric('balance', { precision: 18, scale: 2 }),
    totalDp: numeric('total_dp', { precision: 18, scale: 2 }),
    totalWd: numeric('total_wd', { precision: 18, scale: 2 }),
    // Send Money only: how many Successful transactions make up totalDp /
    // totalWd. Send Money's Total DP/WD come from the Deposit/Payout
    // transaction uploads (balanceTxnService.ts), never the Balance Limit
    // file. null = not set by a transaction upload yet.
    totalDpCount: integer('total_dp_count'),
    totalWdCount: integer('total_wd_count'),
    // The Balance Limit upload's own "DP Limit" cell — the real per-wallet
    // Daily Limit, replacing the old staff-editable balanceLimitOverride/
    // flat-default fallback on the Wallet Status pages (Daily Limit is no
    // longer editable at all, per explicit instruction — it's always
    // exactly what the file says).
    dpLimit: numeric('dp_limit', { precision: 18, scale: 2 }),
    isLoggedIn: boolean('is_logged_in').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('agent_wallets_agent_id_idx').on(t.agentId)]
);

// Opening upload's own per-row ledger — one row per FILE ROW that carried a
// wallet-type suffix (e.g. "N-K1AG-T1-SANGE002-BK"), independent of
// agent_wallets entirely. Deliberately NOT stored on agent_wallets: Balance
// Limit's own import does a full delete-then-reinsert of every agent_wallets
// row per agent on each upload (see balanceLimitService.ts) — attaching
// Opening's own data there would get silently wiped by the next unrelated
// Balance Limit upload, confirmed as the actual cause of shops with no
// existing Balance Limit wallet link (e.g. "AVENT001RK") never showing a
// row at all. Fully replaced (delete-then-insert) per shop on each Opening
// upload, same replace pattern, just scoped to Opening's own table so the
// two upload flows can never step on each other.
export const openingWalletLines = pgTable(
  'opening_wallet_lines',
  {
    id: serial('id').primaryKey(),
    agentId: integer('agent_id').notNull().references(() => agents.id),
    // Raw Agent Name cell, whitespace-cleaned only — never brand/suffix-
    // stripped. What the Opening page actually displays, per explicit
    // instruction ("i display mo din yung name na nakalagay sa file").
    rawAgentName: text('raw_agent_name').notNull(),
    openingBalance: numeric('opening_balance', { precision: 18, scale: 2 }).notNull(),
    // Same purpose as agents.previousOpeningBalance (see its own comment) —
    // one snapshot deep, carried forward per line by importOpeningFile()
    // matching lines across uploads by wallet-type suffix (opening_wallet_lines
    // itself is delete-then-insert per shop on every upload, so a line has no
    // persistent row identity across uploads to hang this off directly).
    previousOpeningBalance: numeric('previous_opening_balance', { precision: 18, scale: 2 }),
    // This row's own SDP cell, exactly as the file has it — summed into
    // agents.sdp at the shop level (same treatment as opening_balance),
    // never resolved/deduped away. Per explicit instruction: every row's
    // own figure counts, on its own line.
    sdp: numeric('sdp', { precision: 18, scale: 2 }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('opening_wallet_lines_agent_id_idx').on(t.agentId)]
);

// ---------------------------------------------------------------------------
// Transaction ledger (historical, append-only)
// ---------------------------------------------------------------------------

export const walletTransactions = pgTable(
  'wallet_transactions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    product: productEnum('product').notNull(),
    agentId: integer('agent_id').notNull().references(() => agents.id),
    // Normalized 'topup' | 'settlement' — NOT the raw sheet Type label.
    // Cashout and Send Money use opposite label conventions for the same
    // concepts (migration plan risk #3); this column must always mean the
    // same thing regardless of product.
    transactionType: transactionTypeEnum('transaction_type').notNull(),
    amount: numeric('amount', { precision: 18, scale: 2 }).notNull(), // always positive; sign implied by transactionType
    // Settlement only, optional (migration 0067). NULL = no fee (all rows
    // before the column existed). Shown apart from amount on the Settlement
    // tab; every balance sum uses txEffectiveAmount (amount + fee).
    fee: numeric('fee', { precision: 18, scale: 2 }),
    wallet: text('wallet'), // Bkash/Nagad/Rocket/Upay
    occurredOn: date('occurred_on').notNull(),
    // Originally Settlement-only (Cashout's own free-text Remarks column
    // from the old, now-disabled Sheets-sync pipeline). Since the real
    // upload/edit pipeline (importService.ts, transactionActionsService.ts)
    // became the only way new rows get written, this is a generic "6th
    // descriptive field" slot for BOTH transaction types: Settlement's
    // free-text Remarks, or Top Up's closed-set Type (see
    // topupOptions.ts's TOPUP_TYPE_OPTIONS) — which one it holds is implied
    // by this row's own transactionType. Historical rows from before that
    // fix are NULL here regardless of type; transactionPageService.ts's
    // getTopUpRows falls back to a fixed per-product label for those.
    remarks: text('remarks'),
    // Phase 10 — transaction-level Brand. Nullable: shops are shared across
    // brands now, so agents.brand_id can no longer stand in for "which
    // brand does this transaction belong to" (see balanceEngine.ts's own
    // resolveBrand — that's a per-agent, current-state resolution, not a
    // per-transaction fact). Every historical row imported before this
    // column existed (Sheets sync + the handful of early manual uploads)
    // has no authoritative Brand and is deliberately left NULL forever —
    // never backfilled from agent name parsing or agents.brand_id, per
    // explicit instruction. Only rows uploaded through the Brand-required
    // flow (importSettlementFile/importTopUpFile, post this column) ever
    // populate it. SSP Line 1's new calculation filters on
    // `brand_id IS NOT NULL`, which is what actually implements the
    // "fresh start" boundary — no separate cutoff-date field needed.
    brandId: integer('brand_id').references(() => brands.id),
    sourceRowRef: text('source_row_ref'), // traceability back to the originating sheet row during migration
    // --- Added for the local Postgres-import foundation (server-side XLSX
    // import pipeline) — nullable so every row migrated from Sheets before
    // this addition stays valid with no backfill required. Only rows
    // inserted via the new import service populate these.
    importBatchId: integer('import_batch_id').references(() => importBatches.id),
    // Deterministic dedup key — SHA-256 of (product, transactionType,
    // agentId, wallet, amount, occurredOn), see importService.ts. Indexed,
    // NOT unique: per explicit instruction, a matching fingerprint must
    // flag a row for review, never silently reject or merge it — a real
    // unique constraint would make that impossible (the second insert
    // would fail outright instead of being preserved-and-flagged).
    sourceFingerprint: text('source_fingerprint'),
    // Set when this row's fingerprint matched an already-existing row at
    // import time. Points at the EARLIER row (never the other direction),
    // so "flagged, unresolved duplicates" is a simple `WHERE
    // flagged_duplicate_of_id IS NOT NULL` query. Both rows are always
    // preserved — this column marks a review need, it never causes a
    // delete/merge.
    flaggedDuplicateOfId: bigint('flagged_duplicate_of_id', { mode: 'number' }).references((): AnyPgColumn => walletTransactions.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('wallet_tx_agent_id_idx').on(t.agentId),
    index('wallet_tx_occurred_on_idx').on(t.occurredOn),
    index('wallet_tx_agent_date_idx').on(t.agentId, t.occurredOn),
    index('wallet_tx_import_batch_idx').on(t.importBatchId),
    index('wallet_tx_fingerprint_idx').on(t.sourceFingerprint),
    index('wallet_tx_brand_id_idx').on(t.brandId),
  ]
);

// ---------------------------------------------------------------------------
// Import batch tracking (local Postgres-import foundation) — one row per
// XLSX upload processed by the new server-side import service
// (app/lib/services/importService.ts). Every wallet_transactions row
// inserted by that service links back here via import_batch_id, so a whole
// upload's effect can always be traced, audited, or reported on — history
// is never destroyed (rows are never deleted when a batch is superseded).
// ---------------------------------------------------------------------------

// Phase 8b — 'balancelimit' added for the new Balance Limit upload
// (app/lib/services/balanceLimitService.ts). Reuses this same import_batches
// history/timestamp infrastructure rather than inventing a parallel one, per
// explicit instruction — additive enum value only, the 3 existing values are
// untouched.
export const importTypeEnum = pgEnum('import_type', ['settlement', 'topup', 'opening', 'balancelimit']);
export const importStatusEnum = pgEnum('import_status', ['pending', 'processing', 'completed', 'failed']);

export const importBatches = pgTable('import_batches', {
  id: serial('id').primaryKey(),
  product: productEnum('product').notNull(),
  importType: importTypeEnum('import_type').notNull(),
  fileName: text('file_name'),
  uploadedBy: text('uploaded_by'),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow(),
  rowCount: integer('row_count'),
  validCount: integer('valid_count'),
  duplicateCount: integer('duplicate_count'),
  errorCount: integer('error_count'),
  status: importStatusEnum('status').notNull().default('pending'),
  startedAt: timestamp('started_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  // JSON-stringified array of { row, field, issue } — same shape as the
  // existing client-side ValidationEntry[] (settlementValidation.ts), kept
  // as text rather than a new jsonb column type to match this schema's
  // existing convention of storing structured-but-secondary data as text
  // (see MigrationLogger's own rejection logging pattern).
  errorSummary: text('error_summary'),
});

// ---------------------------------------------------------------------------
// Wallet Status (current-state + audit history)
// ---------------------------------------------------------------------------

// wallet_id is nullable and product-dependent: Cashout's real row identity
// is per-WALLET (a shop's Bkash/Nagad/Rocket/UPay wallets can carry
// different remarks — confirmed via real data: of the 2,251 real,
// agent_wallets-linked Cashout agents, 1,210 (54%) have 2+ wallets), while
// Send Money's is per-SHOP (its own Balance Limit model is "every shop
// solo" — 27 of 11,273 Send Money agents have more than one wallet, the
// rare exception not the rule). A single blanket `unique(agent_id)` can
// only ever represent one of these two shapes correctly; forcing Cashout's
// per-wallet remarks through it is exactly what produced the real bug this
// migration fixes (see the two partial indexes below, and
// walletStatusConfigService.ts's own resolveTarget()).
export const walletStatusOverrides = pgTable(
  'wallet_status_overrides',
  {
    id: serial('id').primaryKey(),
    agentId: integer('agent_id').notNull().references(() => agents.id),
    walletId: integer('wallet_id').references(() => agentWallets.id),
    depositEnabled: boolean('deposit_enabled').notNull().default(false),
    withdrawalEnabled: boolean('withdrawal_enabled').notNull().default(false),
    priority: priorityEnum('priority').notNull().default('Normal'),
    status: walletStatusEnum('status'), // null = unset, a real displayable "—" state (not a default to fall back through)
    remark: text('remark'),
    remarkUpdatedBy: text('remark_updated_by'),
    remarkUpdatedAt: timestamp('remark_updated_at', { withTimezone: true }),
    mainReason: text('main_reason'),
    closureType: text('closure_type'),
    affectedServices: text('affected_services').array(),
    minimumAmountCanTake: numeric('minimum_amount_can_take', { precision: 18, scale: 2 }),
    balanceLimitOverride: numeric('balance_limit_override', { precision: 18, scale: 2 }),
    scheduleOverride: text('schedule_override'),
  },
  (t) => [
    // Cashout: at most one row per real wallet.
    uniqueIndex('wallet_status_overrides_wallet_uq').on(t.walletId).where(sql`${t.walletId} IS NOT NULL`),
    // Send Money (and any future no-wallet-granularity product): at most
    // one row per agent, only enforced when this row isn't already
    // wallet-scoped above.
    uniqueIndex('wallet_status_overrides_agent_only_uq').on(t.agentId).where(sql`${t.walletId} IS NULL`),
    index('wallet_status_overrides_agent_id_idx').on(t.agentId),
  ]
);

export const walletStatusHistory = pgTable(
  'wallet_status_history',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    agentId: integer('agent_id').notNull().references(() => agents.id),
    // Same nullable, product-dependent meaning as walletStatusOverrides.walletId
    // above — set for Cashout (per-wallet history), null for Send Money
    // (per-shop history).
    walletId: integer('wallet_id').references(() => agentWallets.id),
    fieldName: text('field_name').notNull(),
    oldValue: text('old_value'),
    newValue: text('new_value'),
    changedBy: text('changed_by').notNull(),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('wallet_status_history_agent_id_idx').on(t.agentId),
    index('wallet_status_history_wallet_id_idx').on(t.walletId),
  ]
);

// ---------------------------------------------------------------------------
// Transfer Queue Settings
//
// is_live seed values, confirmed against app/lib/transferQueueSettings.ts's
// own RuleSection comment (which sections resolveCashoutCorrectGroup/
// resolveSendMoneyCorrectGroup/shouldExcludeBdWallet actually read):
//   true  (live, real production code depends on these):
//     cashout_day, cashout_extended, cashout_247, sendmoney_247, sendmoney_bd
//   false (admin-only draft — nothing reads these yet):
//     cashout_sh_day, cashout_sh_early_extended, cashout_sh_extended,
//     cashout_sh_247, sendmoney_sh_247, sendmoney_sh_day
// Default stays `false` below so a migration script must explicitly flip
// the 5 live sections on rather than accidentally trusting a draft one.
// ---------------------------------------------------------------------------

export const transferQueueRules = pgTable(
  'transfer_queue_rules',
  {
    id: serial('id').primaryKey(),
    section: text('section').notNull(),
    rowOrder: integer('row_order').notNull(),
    metric: text('metric').notNull(),
    operator: text('operator').notNull(),
    value1: numeric('value1', { precision: 18, scale: 2 }),
    value2: numeric('value2', { precision: 18, scale: 2 }),
    queueResult: text('queue_result'),
    enabled: boolean('enabled').notNull().default(true),
    // Explicit: is this section wired into real Transfer Queue code, or
    // still an admin-only draft? The current sheet mixes both in one table
    // with no such flag — migration plan risk #9.
    isLive: boolean('is_live').notNull().default(false),
    updatedBy: text('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('transfer_queue_rules_section_row_uq').on(t.section, t.rowOrder)]
);

export const transferQueueRuleHistory = pgTable(
  'transfer_queue_rule_history',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    ruleId: integer('rule_id').references(() => transferQueueRules.id),
    changedField: text('changed_field'),
    oldValue: text('old_value'),
    newValue: text('new_value'),
    changedBy: text('changed_by'),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('transfer_queue_rule_history_rule_id_idx').on(t.ruleId)]
);

export const transferQueueBundleSettings = pgTable('transfer_queue_bundle_settings', {
  id: serial('id').primaryKey(),
  fieldName: text('field_name').notNull().unique(), // 'Excluded Brands' | 'Bundle Enabled' | 'Auto Grouping'
  fieldValue: text('field_value'),
});

export const transferQueueLinkedAccounts = pgTable('transfer_queue_linked_accounts', {
  id: serial('id').primaryKey(),
  sendmoneyWalletName: text('sendmoney_wallet_name').notNull().unique(),
  cashoutAgentId: integer('cashout_agent_id').references(() => agents.id),
});

// Minimal, dedicated table for readMetaConfig()'s real shape (a singleton
// {mode, version}, not a growing key-value list like bundle settings above)
// — "Transfer Queue Configurations!P2:S3" in the sheet. `mode` is the
// production/configuration kill-switch: 'production' means Transfer Queue
// code ignores the sheet entirely and always evaluates against
// DEFAULT_RULES; ticketing/future consumers must respect that same
// meaning, not just read `mode` as a label.
export const transferQueueMetaConfig = pgTable('transfer_queue_meta_config', {
  id: serial('id').primaryKey(),
  mode: text('mode').notNull().default('configuration'), // 'production' | 'configuration'
  version: integer('version').notNull().default(1),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
});

// ---------------------------------------------------------------------------
// Settings > Discrepancy TG — admin-only table of Telegram group IDs per
// leader, feeding a later (not-yet-built) phase that sends each leader
// their Discrepancy Summary image. Sending itself isn't built yet; this is
// settings storage only.
// ---------------------------------------------------------------------------

export const discrepancyTgGroups = pgTable('discrepancy_tg_groups', {
  id: serial('id').primaryKey(),
  // Always stored UPPERCASE (enforced app-side) — not necessarily a real
  // `leaders.name` match; "Leader not found" is a warning, not a constraint,
  // so this can't be a foreign key.
  groupName: text('group_name').notNull().unique(),
  // TEXT, never numeric — a numeric column risks losing the leading minus
  // or truncating a long Telegram group id (e.g. -1001234567890).
  tgIdCashout: text('tg_id_cashout'),
  tgIdSendmoney: text('tg_id_sendmoney'),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
});

// Singleton-row table (same convention as transferQueueMetaConfig above) —
// holds just the one bot token shared by every group row.
export const discrepancyTgConfig = pgTable('discrepancy_tg_config', {
  id: serial('id').primaryKey(),
  botToken: text('bot_token'),
  // Send to TG v2 — Agent Withdrawal thresholds deciding which shops go
  // into the Telegram photos (the Full Shop List PDF always has every
  // shop, threshold or not). Defaults match the plan's own: 20,000 for
  // Cashout, 10,000 for Send Money.
  cashoutThreshold: integer('cashout_threshold').notNull().default(20000),
  sendmoneyThreshold: integer('sendmoney_threshold').notNull().default(10000),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
  // Server-side "Send to TG" lock — set (via an atomic conditional UPDATE,
  // not just an application-level flag) when a run starts, cleared when it
  // finishes. A stale lock (a previous run that crashed mid-send) is
  // reclaimed after 10 minutes — see acquireDiscrepancyTgSendLock. Separate
  // from the admin-visible token/groups fields on purpose: this is
  // operational state, not a setting.
  sendLockedAt: timestamp('send_locked_at', { withTimezone: true }),
});

// One row per actual Telegram message attempted by a "Send to TG" run
// (Settings > Discrepancy TG's data, sent from the Discrepancy Summary
// tab) — never the images or the token, per explicit instruction. `runAt`
// is shared by every row of the same run (one send click). Send to TG v2:
// one leader+line can now send up to two messages (a photo album/albums,
// then a Full Shop List PDF), so this is per-MESSAGE, not per-line —
// `photosCount`/`albumsCount`/`pdfSent`/`shopsTotal`/`shopsInPhotos`/
// `thresholdUsed` describe that LINE's whole outcome and are repeated on
// every one of its rows, so any single row is self-describing without a
// join back to its sibling rows.
export const discrepancyTgSendLog = pgTable(
  'discrepancy_tg_send_log',
  {
    id: serial('id').primaryKey(),
    runAt: timestamp('run_at', { withTimezone: true }).notNull(),
    triggeredBy: text('triggered_by').notNull(),
    leader: text('leader').notNull(),
    line: text('line').notNull(), // 'cashout' | 'sendmoney'
    chatId: text('chat_id'),
    imageCount: integer('image_count').notNull().default(0),
    // Kept for historical continuity with pre-v2 rows — 'photos' | 'pdf',
    // and the page count of THIS row's own message (an album's own image
    // count, or the PDF's own page count).
    format: text('format').notNull().default('photos'),
    pages: integer('pages').notNull().default(0),
    status: text('status').notNull(), // 'sent' | 'failed' | 'skipped'
    reason: text('reason'),
    // Send to TG v2 columns — the line's whole outcome, not just this row.
    photosCount: integer('photos_count').notNull().default(0),
    albumsCount: integer('albums_count').notNull().default(0),
    pdfSent: boolean('pdf_sent').notNull().default(false),
    shopsTotal: integer('shops_total').notNull().default(0),
    shopsInPhotos: integer('shops_in_photos').notNull().default(0),
    thresholdUsed: integer('threshold_used').notNull().default(0),
  },
  (t) => [index('discrepancy_tg_send_log_run_at_idx').on(t.runAt)]
);

// ---------------------------------------------------------------------------
// Unreconciled Balance TG — a separate feature from Discrepancy TG above
// (own token, own groups, own send log), per explicit instruction. A group
// here is free text (no leader search/dropdown/forced uppercase, unlike
// discrepancy_tg_groups), and every configured group gets the SAME
// broadcast (Cashout + Send Money + Group Total images), not a per-leader
// routed send — so there's no tg_id_cashout/tg_id_sendmoney split, just
// one tg_id per group.
export const unreconciledTgGroups = pgTable('unreconciled_tg_groups', {
  id: serial('id').primaryKey(),
  groupName: text('group_name').notNull().unique(),
  tgId: text('tg_id').notNull(),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
});

// Singleton-row table, same convention as discrepancyTgConfig — its own
// token (a user may paste the same bot token into both, but the two are
// stored and read independently) and its own send lock, so an
// in-progress Discrepancy send and an in-progress Unreconciled send never
// block each other.
export const unreconciledTgConfig = pgTable('unreconciled_tg_config', {
  id: serial('id').primaryKey(),
  botToken: text('bot_token'),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
  sendLockedAt: timestamp('send_locked_at', { withTimezone: true }),
});

// One row per actual Telegram message (one album) attempted by a send run
// — `runAt` shared by every row of the same run. No per-leader/line
// concept here (unlike discrepancy_tg_send_log): every row is just
// "this group, this album".
export const unreconciledTgSendLog = pgTable(
  'unreconciled_tg_send_log',
  {
    id: serial('id').primaryKey(),
    runAt: timestamp('run_at', { withTimezone: true }).notNull(),
    triggeredBy: text('triggered_by').notNull(),
    groupName: text('group_name').notNull(),
    chatId: text('chat_id'),
    albumIndex: integer('album_index').notNull().default(1),
    albumsTotal: integer('albums_total').notNull().default(1),
    imageCount: integer('image_count').notNull().default(0),
    status: text('status').notNull(), // 'sent' | 'failed'
    reason: text('reason'),
  },
  (t) => [index('unreconciled_tg_send_log_run_at_idx').on(t.runAt)]
);

// ---------------------------------------------------------------------------
// Sync monitoring — one row per scheduled/manual sync invocation (see
// scripts/migrate-data.ts's runFastSync()/runSlowSync(), triggered by
// app/api/admin/sync-postgres/route.ts). A 'running' row also doubles as
// the per-group overlap guard: a new run of the same group checks for an
// existing 'running' row before starting, rather than relying on an
// in-memory flag that wouldn't survive a process restart or (if this ever
// runs under PM2 cluster mode) a different worker.
// ---------------------------------------------------------------------------

export const syncRunStatusEnum = pgEnum('sync_run_status', ['running', 'success', 'failure']);

export const syncRuns = pgTable(
  'sync_runs',
  {
    id: serial('id').primaryKey(),
    syncGroup: text('sync_group').notNull(), // 'fast' | 'slow'
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    status: syncRunStatusEnum('status').notNull().default('running'),
    insertedTotal: integer('inserted_total'),
    updatedTotal: integer('updated_total'),
    skippedTotal: integer('skipped_total'),
    rejectedTotal: integer('rejected_total'),
    errorMessage: text('error_message'),
  },
  (t) => [
    index('sync_runs_group_started_idx').on(t.syncGroup, t.startedAt),
    // Makes the overlap guard atomic at the database level: at most one
    // 'running' row can exist per sync_group at a time, enforced by
    // Postgres itself. A plain "SELECT for running rows, then INSERT if
    // none found" (the first version of this) has a race window between
    // the two statements — two concurrent requests can both pass the
    // SELECT before either INSERTs, and both proceed (confirmed live: two
    // concurrent FAST requests both returned 200 and both wrote data).
    // With this index, the second concurrent INSERT fails with a real
    // unique-violation error instead, which runGroupSync() catches.
    uniqueIndex('sync_runs_one_running_per_group_uq')
      .on(t.syncGroup)
      .where(sql`${t.status} = 'running'`),
  ]
);

// ---------------------------------------------------------------------------
// Dashboard / SSP Overview manual snapshots
// ---------------------------------------------------------------------------

// Verified against app/page.tsx's parseSheetBlock(): "Dashboard Overview" is
// 8 columns, ONE ROW PER WALLET (TOTAL/BKASH/NAGAD/ROCKET/UPAY), not one row
// per product as originally assumed. Only 6 of those 8 columns are stored
// here — the sheet's own "BD-Transfer IN"/"STLM & BD Transfer Out" columns
// are confirmed (by comment in parseSheetBlock/buildCardData) to always be
// seeded at 0 and never trusted by the app; Top Up/Settlement are always
// live-computed from wallet_transactions instead. Migrating those 2 columns
// would just copy meaningless zeros, so they're intentionally omitted here.
export const dashboardManualBalances = pgTable(
  'dashboard_manual_balances',
  {
    id: serial('id').primaryKey(),
    product: productEnum('product').notNull(),
    wallet: text('wallet').notNull(), // 'TOTAL' | 'BKASH' | 'NAGAD' | 'ROCKET' | 'UPAY'
    totalDp: numeric('total_dp', { precision: 18, scale: 2 }),
    totalWd: numeric('total_wd', { precision: 18, scale: 2 }),
    actualBalance: numeric('actual_balance', { precision: 18, scale: 2 }), // sheet's "Balance Inside Wallet"
    runningBalance: numeric('running_balance', { precision: 18, scale: 2 }),
    openingBalance: numeric('opening_balance', { precision: 18, scale: 2 }),
    // Added even though today's sheet only ever holds a "current" value —
    // retrofitting history later is expensive, this column is cheap now.
    // Still an open question (migration plan risk #10) whether historical
    // rows should ever accumulate here, or this stays latest-value-only.
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: text('updated_by'),
  },
  (t) => [uniqueIndex('dashboard_manual_balances_uq').on(t.product, t.wallet)]
);

export const brandCashInhand = pgTable('brand_cash_inhand', {
  id: serial('id').primaryKey(),
  brandId: integer('brand_id').references(() => brands.id),
  sspAg: numeric('ssp_ag', { precision: 18, scale: 2 }),
  sspPs: numeric('ssp_ps', { precision: 18, scale: 2 }),
  ess: numeric('ess', { precision: 18, scale: 2 }),
  autopay: numeric('autopay', { precision: 18, scale: 2 }),
  expay: numeric('expay', { precision: 18, scale: 2 }),
  totalCih: numeric('total_cih', { precision: 18, scale: 2 }),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
});

export const brandSspLine1 = pgTable('brand_ssp_line1', {
  id: serial('id').primaryKey(),
  product: productEnum('product').notNull(),
  brandId: integer('brand_id').references(() => brands.id),
  openingBalance: numeric('opening_balance', { precision: 18, scale: 2 }),
  deposit: numeric('deposit', { precision: 18, scale: 2 }),
  withdrawal: numeric('withdrawal', { precision: 18, scale: 2 }),
  adjustment: numeric('adjustment', { precision: 18, scale: 2 }),
  total: numeric('total', { precision: 18, scale: 2 }),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
});

// Verified against app/page.tsx's parseTodayCashGo(): the "CashGo" sheet is
// one row per DAY with 5 meaningful columns — Date, Bkash Quota, Nagad
// Quota, Bkash Processed, Nagad Processed. That's TWO metrics per wallet
// per day (quota and processed), not one generic amount as first assumed —
// corrected below. Also confirmed: Send Money has NO equivalent sheet: its
// Bundle Transfer Trend is computed live from wallet_transactions, so this
// table is Cashout-only in practice (product kept for schema uniformity,
// not because Send Money populates it).
export const cashgoDaily = pgTable(
  'cashgo_daily',
  {
    id: serial('id').primaryKey(),
    product: productEnum('product').notNull(),
    trendDate: date('trend_date').notNull(),
    walletType: text('wallet_type').notNull(), // 'BKASH' | 'NAGAD' — the only two CashGo tracks
    quota: numeric('quota', { precision: 18, scale: 2 }),
    processed: numeric('processed', { precision: 18, scale: 2 }),
  },
  (t) => [uniqueIndex('cashgo_daily_uq').on(t.product, t.trendDate, t.walletType)]
);

// Running Balance card's own trend sparkline — one row per product per
// business day, upserted by importService.ts's importOpeningFile() right
// after a completed Opening upload with that moment's total Opening Balance
// across every agent. Starts accumulating from whenever this column first
// shipped; there is no historical backfill (Opening Balance itself has
// never been snapshotted day-to-day before this — each upload always just
// overwrote agents.opening_balance in place, see that column's own comment).
export const openingBalanceDaily = pgTable(
  'opening_balance_daily',
  {
    id: serial('id').primaryKey(),
    product: productEnum('product').notNull(),
    trendDate: date('trend_date').notNull(),
    totalAmount: numeric('total_amount', { precision: 18, scale: 2 }).notNull(),
  },
  (t) => [uniqueIndex('opening_balance_daily_uq').on(t.product, t.trendDate)]
);

// ---------------------------------------------------------------------------
// Estimated Balance uploads (current-state, with upload history)
// ---------------------------------------------------------------------------

export const estimatedBalanceUploads = pgTable('estimated_balance_uploads', {
  id: serial('id').primaryKey(),
  product: productEnum('product').notNull(),
  uploadedBy: text('uploaded_by').notNull(),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow(),
  cutoffDate: date('cutoff_date').notNull(),
  fileName: text('file_name'),
  // Confirmed real (writeCashoutEstimatedOpening/writeSendMoneyEstimatedOpening
  // both return + persist this to the sheet's own Import Log block).
  shopCount: integer('shop_count'),
  // Soft-exclude, never hard-delete (per explicit instruction) — NULL means
  // valid/in-use. A non-null reason (e.g. "Wrong product file (Send Money
  // data uploaded to Cashout)") means every read path (readEstimatedOpeningPg,
  // readEstimatedOpeningDisplayPg, readEstimatedOpeningWalletTotalsForCutoff/
  // Range) must filter this upload out of "latest for product" and cutoff
  // lookups entirely, as if it were never uploaded, while the row itself and
  // its wallet_totals/entries stay on disk for audit history.
  excludedReason: text('excluded_reason'),
});

// assumedBalance already has that upload's Top Up/Settlement baked in at
// write time (see app/lib/estimatedOpening.ts's own extensive comment on
// why that's safe) — it is NOT a raw balance that needs further adjustment
// at read time.
export const estimatedBalanceEntries = pgTable(
  'estimated_balance_entries',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    uploadId: integer('upload_id').notNull().references(() => estimatedBalanceUploads.id),
    agentId: integer('agent_id').notNull().references(() => agents.id),
    // deposit/withdrawal added so the Estimated Opening (Each Shop) display
    // can show its own components (Opening Balance/Total Deposit/Total
    // Withdrawal), not just the final assumedBalance — both already fold in
    // this cutoff day's Top Up/Settlement alongside the upload's own DP/WD
    // (deposit = uploaded Total DP + Top Up, withdrawal = uploaded Total WD
    // + Settlement), per explicit instruction that Top Up/Settlement stays
    // part of this calculation. assumedBalance is kept in sync as
    // opening + deposit − withdrawal (openingBalance itself lives on
    // agents.opening_balance, not duplicated here) — existing consumers
    // that only need the one number never have to change.
    deposit: numeric('deposit', { precision: 18, scale: 2 }).notNull(),
    withdrawal: numeric('withdrawal', { precision: 18, scale: 2 }).notNull(),
    assumedBalance: numeric('assumed_balance', { precision: 18, scale: 2 }).notNull(),
    // The Opening baseline actually used to compute assumedBalance above,
    // frozen at upload time — NOT re-derivable later from
    // agents.previous_opening_balance/opening_balance, since those are
    // shared, mutable fields the SEPARATE roster Opening upload
    // (importOpeningFile) also writes to. Before this column existed, the
    // Estimated Opening (Each Shop) display re-read the roster's live
    // previousOpeningBalance as its "Opening" baseline every time — a later
    // Opening (roster) upload shifted that field regardless of whether a new
    // Estimated (BalanceLimit) upload had happened, silently corrupting the
    // display (confirmed live: a shop's baseline became its OWN prior
    // estimate's output after two roster uploads, double-applying that
    // upload's deposit/withdrawal on read). Nullable, no default — NULL on
    // rows written before this column existed; readers fall back to the old
    // roster-derived value only for those.
    opening: numeric('opening', { precision: 18, scale: 2 }),
  },
  (t) => [index('estimated_balance_entries_upload_id_idx').on(t.uploadId)]
);

// NEW — was entirely missing from the first draft. Confirmed via
// aggregateByWalletType() in app/lib/estimatedOpening.ts: every upload also
// produces a per-wallet-type (Bkash/Nagad/Rocket/Upay) Total DP/Total WD
// breakdown, feeding the Wallet Breakdown's Assumed Running Balance on the
// Dashboard — a completely separate figure from assumedBalance above, not
// derivable from it.
export const estimatedBalanceWalletTotals = pgTable(
  'estimated_balance_wallet_totals',
  {
    id: serial('id').primaryKey(),
    uploadId: integer('upload_id').notNull().references(() => estimatedBalanceUploads.id),
    // 'BKASH' | 'NAGAD' | 'ROCKET' | 'UPAY', or 'UNMAPPED' — settlement/topup
    // wallet_transactions rows for this upload's cutoffDate whose own `wallet`
    // text didn't normalize (trim+uppercase) to one of the 4 known types
    // (typos like 'ROCJET'/'NAGA' seen live) land here instead of being
    // silently dropped, so Settlement/Topup totals still reconcile against
    // the true wallet_transactions sum for that date. totalDp/totalWd stay 0
    // for this row — Deposit/Withdrawal come from the upload FILE, which is
    // already constrained to known wallet suffixes, not free-text.
    walletType: text('wallet_type').notNull(),
    totalDp: numeric('total_dp', { precision: 18, scale: 2 }).notNull(),
    totalWd: numeric('total_wd', { precision: 18, scale: 2 }).notNull(),
    // Snapshot of that cutoffDate's wallet_transactions settlement/topup,
    // captured once at upload time — per explicit instruction, a transaction
    // entered later for the same date must NOT retroactively change this row.
    // Sign convention: stored as positive magnitudes, same as
    // wallet_transactions.amount itself; the + Topup / − Settlement
    // direction is applied where this is READ (estimated/route.ts), not here
    // — see computeCompanyBalance() (balanceEngine.ts) for the same
    // convention already established elsewhere in this app.
    // Nullable, no default — NULL means "not captured" (every upload row
    // written before this column existed), distinct from a real 0.00 of
    // captured-but-no-activity. The UI shows NULL as "—", not "0.00" (per
    // explicit instruction), and the Estimated formula treats NULL as 0 for
    // the arithmetic only (old rows must still compute Opening + DP − WD
    // unchanged).
    settlement: numeric('settlement', { precision: 18, scale: 2 }),
    topup: numeric('topup', { precision: 18, scale: 2 }),
  },
  (t) => [uniqueIndex('estimated_balance_wallet_totals_uq').on(t.uploadId, t.walletType)]
);

// Per-wallet Estimated Opening breakdown — one row per WALLET a shop's
// upload rows actually covered (mirrors opening_wallet_lines' own per-wallet
// split, same reasoning: aggregateByShop() sums every wallet's own row into
// one shop-level total for estimatedBalanceEntries.assumedBalance, correct
// for that figure's own purpose but throwing away which wallet each portion
// belongs to). Deliberately does NOT store Opening's raw display name (e.g.
// "N-M2AG-J3-AGATE001-BK") — an earlier version did, and it went stale the
// moment Opening's own data changed after this upload (a later Opening
// re-upload fully replaces that agent's opening_wallet_lines rows), showing
// a name Opening no longer actually has. Opening is the single source of
// truth for shop/wallet names (see shopIdentityReconciliation.ts's own
// header comment) — every reader must look that name up LIVE from
// opening_wallet_lines at display time, keyed by walletType here, never
// keep its own copy. Scoped per upload (not per agent) since a later
// upload fully supersedes the prior one's breakdown, same as
// estimatedBalanceEntries already does.
export const estimatedBalanceWalletLines = pgTable(
  'estimated_balance_wallet_lines',
  {
    id: serial('id').primaryKey(),
    uploadId: integer('upload_id').notNull().references(() => estimatedBalanceUploads.id),
    agentId: integer('agent_id').notNull().references(() => agents.id),
    walletType: text('wallet_type').notNull(), // 'BKASH' | 'NAGAD' | 'ROCKET' | 'UPAY' — matched live against opening_wallet_lines at read time, never a frozen name copy
    // Same deposit/withdrawal split as estimatedBalanceEntries above, at
    // this wallet's own scope (that wallet's own matched Deposit/Withdrawal
    // rows + that wallet's own Top Up/Settlement) — required so a shop's
    // own deposit/withdrawal always equals the sum of its wallets' deposit/
    // withdrawal (both are built the same way: sum-of-wallets-up, per
    // explicit "sum of wallets = shop total" requirement).
    deposit: numeric('deposit', { precision: 18, scale: 2 }).notNull(),
    withdrawal: numeric('withdrawal', { precision: 18, scale: 2 }).notNull(),
    assumedBalance: numeric('assumed_balance', { precision: 18, scale: 2 }).notNull(),
    // Same frozen-baseline reasoning as estimatedBalanceEntries.opening
    // above, at this wallet-line's own scope.
    opening: numeric('opening', { precision: 18, scale: 2 }),
  },
  (t) => [index('estimated_balance_wallet_lines_upload_id_idx').on(t.uploadId), index('estimated_balance_wallet_lines_agent_id_idx').on(t.agentId)]
);

// Estimated Balance transaction uploads (2026-11-16) — the Estimated upload
// now takes the raw Deposit export (DP, shop in "To Account") and the raw
// Payout export (WD, shop in "From Account") as two SEPARATE uploads, and
// the dashboard adds the transactions up itself. Each upload's per-wallet
// sums (raw Account text + Bank, transactions dated activityDate by their
// own Updated Time) are kept here so the OTHER side's latest upload for the
// same activity day can be merged in: a DP upload replaces only the DP
// rows, a WD upload only the WD rows, and every upload re-builds the full
// DP+WD estimate from both. Kept per raw Account (= per wallet) since
// commission is computed per wallet.
export const estimatedTxnWalletSums = pgTable(
  'estimated_txn_wallet_sums',
  {
    id: serial('id').primaryKey(),
    product: productEnum('product').notNull(),
    activityDate: date('activity_date').notNull(),
    kind: text('kind').notNull(), // 'dp' | 'wd'
    rawAccount: text('raw_account').notNull(),
    bank: text('bank').notNull(),
    amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
    txnCount: integer('txn_count').notNull(),
    fileName: text('file_name'),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('estimated_txn_wallet_sums_day_idx').on(t.product, t.activityDate, t.kind)]
);

// Balance page Total DP / Total WD (Send Money) — the latest Deposit (DP)
// or Payout (WD) transaction upload, per raw Account (= per wallet), for
// the business day it was uploaded. Only the latest upload of each kind is
// kept: a new DP upload replaces every DP row, WD likewise. Applied onto
// agent_wallets.total_dp/total_wd (+ counts) by balanceTxnService.ts, and
// re-applied after every Balance Limit upload (which no longer supplies
// Send Money's Total DP/WD itself).
export const balanceTxnWalletSums = pgTable(
  'balance_txn_wallet_sums',
  {
    id: serial('id').primaryKey(),
    product: productEnum('product').notNull(),
    kind: text('kind').notNull(), // 'dp' | 'wd'
    businessDate: date('business_date').notNull(),
    rawAccount: text('raw_account').notNull(),
    bank: text('bank').notNull(),
    amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
    txnCount: integer('txn_count').notNull(),
    fileName: text('file_name'),
    uploadedBy: text('uploaded_by'),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('balance_txn_wallet_sums_kind_idx').on(t.product, t.kind)]
);

// Balance tab > Upload > "Manage Accounts" (Send Money) — each account's
// Min DP Amount Limit from the Account-Ebanking export, keyed by the file's
// own "Account Name" (= the Balance tab's Shop Name / agents.agent_code).
// Blank / "N/A" in the file is stored as 300 (per instruction). The whole
// product's set is replaced on every upload.
export const accountMinDp = pgTable(
  'account_min_dp',
  {
    id: serial('id').primaryKey(),
    product: productEnum('product').notNull(),
    accountName: text('account_name').notNull(),
    minDp: numeric('min_dp', { precision: 18, scale: 2 }).notNull(),
    fileName: text('file_name'),
    uploadedBy: text('uploaded_by'),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('account_min_dp_product_account_uq').on(t.product, t.accountName)]
);

// Pending Balance > Stagnant Balances — one row per agent, a running streak
// of consecutive Estimated Balance uploads where THIS agent's own upload
// row had Withdrawal at 0 (or no row at all that upload). Deposit plays no
// part in this at all (per explicit instruction — Withdrawal only).
// Incremented/reset by importEstimatedOpeningFromUpload() itself (see that
// file's own comment) every time an Estimated Balance upload completes, for
// either product — NOT computed on read, since a "WD was 0 on day X" fact
// about a day that's since scrolled out of estimated_balance_entries' own
// retention can't be recovered after the fact otherwise.
export const stagnantBalanceTracking = pgTable('stagnant_balance_tracking', {
  id: serial('id').primaryKey(),
  agentId: integer('agent_id').notNull().unique().references(() => agents.id),
  noDataStreakDays: integer('no_data_streak_days').notNull().default(0),
  // The Manila business-date (see businessDate.ts) this streak was last
  // evaluated for — a second Estimated Balance upload for the SAME date
  // (a same-day correction re-upload) must not advance the streak twice, so
  // the update only applies when this is strictly before the new upload's
  // own cutoffDate.
  lastCheckedCutoffDate: date('last_checked_cutoff_date'),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
});

// Cashout-only sibling of stagnant_balance_tracking, per-WALLET rather than
// per-shop — per explicit instruction (2026-10-16): the real uploaded data
// behind stagnant_balance_tracking only ever tracks ONE combined WD figure
// per bare shop code, so a shop with one active wallet (e.g. "-RK" still
// moving money) and one genuinely idle wallet (e.g. "-BK" untouched for
// weeks) gets its live streak reset low for BOTH, masking the idle one. The
// reference file tracks WD per wallet suffix instead, so for Cashout this
// table — seeded ONLY from that file, NEVER touched by the live upload hook
// — is now the sole source of Stagnant Balances' displayed streak. Re-
// running the seed script overwrites old rows outright (walletSuffix '' is
// the bare-shop fallback for a file row with no detectable wallet suffix).
// Send Money is unaffected (no wallet split there) and keeps reading
// stagnant_balance_tracking live, unchanged.
export const stagnantBalanceWalletStreak = pgTable(
  'stagnant_balance_wallet_streak',
  {
    id: serial('id').primaryKey(),
    agentId: integer('agent_id').notNull().references(() => agents.id),
    walletSuffix: text('wallet_suffix').notNull().default(''),
    noDataStreakDays: integer('no_data_streak_days').notNull().default(0),
    // The file's own run date — shown on the page as "days as of" so it's
    // never mistaken for a live, continuously-updating figure.
    fileAsOfDate: date('file_as_of_date'),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('stagnant_balance_wallet_streak_agent_suffix_uq').on(t.agentId, t.walletSuffix)]
);

// Stagnant Balances' "Recovered" figure — when each shop (per wallet line
// for Cashout, walletSuffix '' otherwise) was first posted on the page this
// month. Neither streak table keeps that history (only the current streak
// count), and a shop usually DROPS OFF the page once settled (Company
// Balance <= 0), so it has to be remembered here for its settlement to
// still count. Upserted on every Stagnant Balances read
// (stagnantBalanceService.ts): firstPostedOn is estimated from the streak
// (asOf - (streak - threshold) days), kept at its earliest value within a
// month and reset once lastSeenOn falls before the current month.
export const stagnantBalancePostings = pgTable(
  'stagnant_balance_postings',
  {
    id: serial('id').primaryKey(),
    product: productEnum('product').notNull(),
    agentId: integer('agent_id').notNull().references(() => agents.id),
    walletSuffix: text('wallet_suffix').notNull().default(''),
    // Last displayed name — a shop that has left the page has no other
    // source for it.
    shopName: text('shop_name').notNull(),
    firstPostedOn: date('first_posted_on').notNull(),
    lastSeenOn: date('last_seen_on').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('stagnant_balance_postings_agent_suffix_uq').on(t.agentId, t.walletSuffix)]
);

// NEW — was entirely missing. Replaces the "Opening AG" col G/I 'REPORT LAST
// UPDATE' text card. That card is a single roster-wide timestamp (when the
// whole Opening roster was last refreshed), read today in at least 3 places
// (Settlement/Top Up cutoff filtering, both Estimated Opening formulas) —
// once Opening AG becomes a real table, this needs its own real source
// rather than being re-derived from agents.updated_at, which can be bumped
// by unrelated per-agent operations and wouldn't reliably represent "the
// whole roster's last refresh." See migration plan item 5 for the
// recommendation this table implements.
export const rosterSyncLog = pgTable('roster_sync_log', {
  id: serial('id').primaryKey(),
  product: productEnum('product').notNull(),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
});

// ---------------------------------------------------------------------------
// Daily Transaction Entry (app/daily-txn-entry) — persistence for a page that
// previously lived entirely in React state (every edit lost on refresh).
// Three tabs, three data surfaces below, plus a rollover-idempotency guard.
// All four data tables are written to live during the day (Operations tab
// edits / Report tab's own Edit-Save) and additionally rolled over once a
// business day ends — see dailyTxnRolloverService.ts for that job. Retention
// differs per table (Report tab: 1 week; CashGo: 2 months; ledger entries:
// 30 days, added so the carry-forward source row never grows unbounded even
// though the Operations tab itself has no stated retention) and is enforced
// as an actual hard DELETE inside the same rollover job, not a filtered read.
// ---------------------------------------------------------------------------

// Operations tab's 6 LedgerCards (ssp1/ssp2/ess/atp/expay/hkpay), one row per
// (ledger, brand, row) per business day. `rowKey` is 'opening' | 'deposit' |
// 'withdrawal' | 'adjustment' for a 'standard' ledger, or 'opening' |
// 'dpBkash' | 'dpNagad' | 'wdBkash' | 'wdNagad' | 'adjustment' for the one
// 'ess' ledger — which rowKeys are valid for a given ledgerId is an app-level
// rule (see LEDGERS/EDITABLE_ROWS in the page), not a DB constraint, same as
// cashgoDaily.walletType below being a plain unconstrained text column.
// `opening` carries forward from the PRIOR day's computed closing total
// (opening+deposit-withdrawal+adjustment, or the ess split) — a true
// accounting invariant, unlike the two Report-tab tables further down.
export const dailyTxnLedgerEntry = pgTable(
  'daily_txn_ledger_entry',
  {
    id: serial('id').primaryKey(),
    ledgerId: text('ledger_id').notNull(),
    brand: text('brand').notNull(),
    rowKey: text('row_key').notNull(),
    businessDate: date('business_date').notNull(),
    amount: numeric('amount', { precision: 18, scale: 2 }).notNull().default('0'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('daily_txn_ledger_entry_uq').on(t.ledgerId, t.brand, t.rowKey, t.businessDate)]
);

// Serves BOTH the Operations tab's CashGoHourlyCard ("today" — its newest
// row) AND the CashGo tab's CashGoDailyTargetCard history — one table, since
// "today" is nothing more than the latest business date in it. `target` is
// text (not numeric) because it accepts freeform shorthand like "5M", same
// as CashGoDailyRecord.bkashTarget/nagadTarget in the page. Both channel
// rows are written every day for simplicity, but the history READ must
// filter to `target IS NOT NULL OR process IS NOT NULL` before grouping into
// a day's wallets[] — the existing seed only shows a channel on days it
// actually had activity (e.g. no Nagad row at all on a Nagad-quiet day);
// skipping that filter would regress every historical day to always showing
// both channels.
export const dailyTxnCashgoEntry = pgTable(
  'daily_txn_cashgo_entry',
  {
    id: serial('id').primaryKey(),
    businessDate: date('business_date').notNull(),
    channel: text('channel').notNull(), // 'bkash' | 'nagad'
    target: numeric('target', { precision: 18, scale: 2 }),
    process: numeric('process', { precision: 18, scale: 2 }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('daily_txn_cashgo_entry_uq').on(t.businessDate, t.channel)]
);

// Report tab's "Wallet Breakdown Opening" card (YesterdayClosingCard,
// rendered once each for ssp1 and ssp2), per PG_WALLET. `amount` is
// deliberately nullable with no default — this card is a manually-observed
// snapshot ("Yesterday Closing"), not a computed ledger, so each new
// business day starts BLANK rather than carrying forward the prior value.
// Carrying forward would make "staff forgot to re-enter today's real
// number" indistinguishable from "verified unchanged," which is worse for a
// reporting card than an honest blank/'–'.
export const dailyTxnWalletClosingEntry = pgTable(
  'daily_txn_wallet_closing_entry',
  {
    id: serial('id').primaryKey(),
    ledgerId: text('ledger_id').notNull(), // 'ssp1' | 'ssp2' only
    wallet: text('wallet').notNull(), // 'Bkash' | 'Nagad' | 'Rocket' | 'UPay'
    businessDate: date('business_date').notNull(),
    amount: numeric('amount', { precision: 18, scale: 2 }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('daily_txn_wallet_closing_entry_uq').on(t.ledgerId, t.wallet, t.businessDate)]
);

// Report tab's "PG Closing Balances" card (PgClosingBalancesCard), per PG
// key × brand. Same blank-start reasoning as dailyTxnWalletClosingEntry
// above — this is its own manually-entered snapshot, not derived from the
// Operations tab's per-brand ledgers (confirmed explicitly — those are a
// different, unrelated data-entry surface despite today's hardcoded seed
// happening to reference LEDGERS at module load, which was only ever a
// convenient placeholder value, not a required live coupling).
export const dailyTxnPgBalanceEntry = pgTable(
  'daily_txn_pg_balance_entry',
  {
    id: serial('id').primaryKey(),
    pgKey: text('pg_key').notNull(), // 'autopay' | 'expay' | 'ssp1' | 'ssp2' | 'essPg' | 'hkpay'
    brand: text('brand').notNull(),
    businessDate: date('business_date').notNull(),
    amount: numeric('amount', { precision: 18, scale: 2 }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('daily_txn_pg_balance_entry_uq').on(t.pgKey, t.brand, t.businessDate)]
);

// Idempotency guard for the nightly rollover job (app/api/admin/daily-txn-
// rollover), modeled on sync_runs' atomic-claim-via-unique-index pattern but
// keyed by business date rather than a concurrency group, and blocking on
// 'running' OR 'success' (not just 'running') — a plain mutex/advisory lock
// only stops a CONCURRENT second run; it does nothing to stop a legitimate
// SEQUENTIAL re-trigger (cron double-fire, or a manual re-curl) for a date
// that already succeeded, which would silently double-apply the ledger
// carry-forward math. A 'failure' row is deliberately left retryable.
export const dailyTxnRolloverStatusEnum = pgEnum('daily_txn_rollover_status', ['running', 'success', 'failure']);

export const dailyTxnRolloverRuns = pgTable(
  'daily_txn_rollover_runs',
  {
    id: serial('id').primaryKey(),
    businessDate: date('business_date').notNull(),
    status: dailyTxnRolloverStatusEnum('status').notNull().default('running'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    errorMessage: text('error_message'),
  },
  (t) => [
    uniqueIndex('daily_txn_rollover_runs_business_date_uq')
      .on(t.businessDate)
      .where(sql`${t.status} in ('running', 'success')`),
  ]
);

// ---------------------------------------------------------------------------
// Ticketing (creation + leader-facing history/chat — status changes and the
// staff/admin side are a later phase; leaders only ever read status here)
// ---------------------------------------------------------------------------

// topup_request / settlement_request: a leader asking ops to top up or
// settle ONE of their own shops (Tracker / leader portal). Approving one
// (status 'settled') is a status change only — the real transaction is
// still recorded by staff on the Top Up / Settlement pages.
export const ticketTitleEnum = pgEnum('ticket_title', ['agent_concern', 'shop_replacement', 'adding_new_account', 'topup_request', 'settlement_request']);
// 'day_shift' | '24_hours' — Adding new account's Limit Duration field only.
export const ticketLimitDurationEnum = pgEnum('ticket_limit_duration', ['day_shift', '24_hours']);
// 'pending' (default on create) -> 'ongoing' -> 'settled' | 'rejected'.
// 'rejected' is terminal, same as 'settled' — used when the request is
// outside this system's scope (see POST .../reject) and the agent needs to
// be redirected to their Team Leader via Telegram instead. Only the future
// staff/admin phase ever writes this; leaders are read-only on status.
// 'waiting_on_leader': staff asked the leader for something (set from the
// ticket detail page); a leader reply auto-returns it to 'ongoing'.
// 'closed_no_response': final, set only by the auto-status sweep
// (app/lib/services/ticketAutoStatusService.ts) after 30 min in Waiting on
// leader with no leader reply. The leader can reopen it (POST .../reopen).
export const ticketStatusEnum = pgEnum('ticket_status', ['pending', 'ongoing', 'settled', 'rejected', 'waiting_on_leader', 'closed_no_response']);
// 'system' is an auto-generated log entry (e.g. a status change) — never
// typed by a person, shown in the thread without a chat bubble.
export const ticketMessageSenderRoleEnum = pgEnum('ticket_message_sender_role', ['leader', 'staff', 'system']);
export const ticketPriorityEnum = pgEnum('ticket_priority', ['urgent', 'moderate', 'normal']);

export const tickets = pgTable(
  'tickets',
  {
    id: serial('id').primaryKey(),
    title: ticketTitleEnum('title').notNull(),
    // Agent concern only. Plain text, not an enum — the dropdown's "Others"
    // option reveals free text, which an enum couldn't hold.
    issueType: text('issue_type'),
    // Agent concern only. References agents.id (this app's existing roster
    // table doubles as the agent directory — see shopIds below for why the
    // same table is also "shops"). Postgres can't put a real FK constraint
    // on an array column; referential integrity here is enforced by the
    // create-ticket API validating every id against agents before insert.
    agentIds: integer('agent_ids').array(),
    // Shop replacement only. "Shop" in this app's existing domain language
    // is an agents row (e.g. Opening Balance's own roster) — there is no
    // separate shops table, so this also references agents.id.
    shopIds: integer('shop_ids').array(),
    // Adding new account only, all three below.
    dailyLimit: numeric('daily_limit', { precision: 18, scale: 2 }),
    limitDuration: ticketLimitDurationEnum('limit_duration'),
    numShops: integer('num_shops'),
    // Top-up / settlement requests only, both below (the shop itself is the
    // single id in shopIds). Amount is always positive. Wallet is one of
    // Bkash / Nagad / Rocket / Upay.
    requestAmount: numeric('request_amount', { precision: 18, scale: 2 }),
    requestWallet: text('request_wallet'),
    // Optional, all title types.
    details: text('details'),
    status: ticketStatusEnum('status').notNull().default('pending'),
    // Set once, server-side, at creation (app/lib/ticketPriorityClassifier.ts)
    // — never blank, always has a value even when no keyword matched
    // ('normal' is the fallback). prioritySource is 'rule' for every ticket
    // today; left nullable so a future non-rule classifier (or a manual
    // override) has somewhere to record a different provenance without a
    // schema change.
    priority: ticketPriorityEnum('priority').notNull().default('normal'),
    prioritySource: text('priority_source'),
    // Staff-set "Urgent" (migration 0058): the team needs the LEADER to reply
    // quickly — shown on the agent app. Not tickets.priority (that's the
    // leader's urgency for staff). Set/cleared by PATCH .../reply-urgent;
    // cleared for good whenever the ticket becomes settled / rejected /
    // closed_no_response. replyUrgentBy is never sent to leaders.
    replyUrgentAt: timestamp('reply_urgent_at', { withTimezone: true }),
    replyUrgentBy: integer('reply_urgent_by').references(() => users.id, { onDelete: 'set null' }),
    createdBy: integer('created_by').notNull().references(() => users.id),
    // Staff member handling the ticket. Set when a ticket moves to 'ongoing'
    // (PATCH .../status, the list's Claim button, or a staff reply's
    // auto-claim) — the 'assigned' ticket_messages row is still logged
    // alongside it for the thread/history. Never shown to leaders.
    assignedTo: integer('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    // Bumped whenever the owning leader opens this ticket's detail page (or
    // posts a message there themselves). Compared against the newest
    // ticket_messages row (excluding the leader's own messages) to compute
    // the list page's unread indicator — deliberately not a stored/denormalized
    // "has unread" flag, so it can never drift out of sync with the thread.
    lastViewedAt: timestamp('last_viewed_at', { withTimezone: true }),
    // Same idea as lastViewedAt above, but for the staff side — bumped
    // whenever ANY staff member opens this ticket or posts on it. There's
    // no per-staff-member read tracking in this phase (matching the same
    // single-pointer simplicity as the leader side), so this answers "has
    // *a* staff member looked at this since the leader last spoke," which
    // is what the staff queue's unread-from-leader sort needs.
    staffLastViewedAt: timestamp('staff_last_viewed_at', { withTimezone: true }),
    // Team read pointer (migration 0055): newest message id a settling staff
    // member had on screen when they opened the ticket. The queue's unread
    // dot = a leader message with a higher id. staffReadBy/At = "Seen by".
    staffReadMessageId: integer('staff_read_message_id'),
    staffReadBy: integer('staff_read_by').references(() => users.id, { onDelete: 'set null' }),
    staffReadAt: timestamp('staff_read_at', { withTimezone: true }),
    // Auto Waiting on leader / auto-close timers (migration 0053, see
    // app/lib/services/ticketAutoStatusService.ts). waitingSince = start of
    // the current Waiting on leader spell (NULL otherwise); closeWarningSentAt
    // = the one-time 10-minute warning of that spell; waitingAccumSeconds =
    // time in finished spells, subtracted from the queue's Overdue age.
    waitingSince: timestamp('waiting_since', { withTimezone: true }),
    closeWarningSentAt: timestamp('close_warning_sent_at', { withTimezone: true }),
    waitingAccumSeconds: integer('waiting_accum_seconds').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('tickets_created_by_idx').on(t.createdBy),
    index('tickets_status_idx').on(t.status),
    index('tickets_status_assigned_to_idx').on(t.status, t.assignedTo),
    index('tickets_status_waiting_since_idx').on(t.status, t.waitingSince),
  ]
);

export const ticketMessages = pgTable(
  'ticket_messages',
  {
    id: serial('id').primaryKey(),
    ticketId: integer('ticket_id').notNull().references(() => tickets.id),
    senderId: integer('sender_id').notNull().references(() => users.id),
    senderRole: ticketMessageSenderRoleEnum('sender_role').notNull(),
    message: text('message').notNull(),
    // Nullable marker distinguishing special auto-generated rows from plain
    // chat/status-log text — currently only 'assigned' (set when a ticket
    // moves to 'ongoing'). senderId already identifies who was assigned; no
    // separate tickets.assignedTo column — GET /api/tickets/:id resolves
    // this row's display text server-side per viewer role (see that route:
    // leaders never receive the assignee's name, even in the raw response).
    kind: text('kind'),
    // Image-only attachment support (Photo/Camera picker in the chat
    // composer) — no object storage configured for this project, so the
    // image is stored inline as base64 rather than pulling in a new
    // storage SDK/dependency. Nullable: plain text messages leave these
    // unset. Documents from the same picker are NOT persisted here (no
    // viewer built for them yet) — still front-end-preview-only.
    attachmentData: text('attachment_data'),
    attachmentMimeType: text('attachment_mime_type'),
    attachmentName: text('attachment_name'),
    // New images (migration 0053): uploaded first to ticket_attachments,
    // then linked here. The inline attachment* columns above remain only for
    // older messages. FK added in SQL (ticket_attachments references this
    // table too, so it's declared without .references() to avoid a cycle).
    attachmentId: integer('attachment_id'),
    // Reply to an earlier chat message in the same ticket (migration 0057;
    // Messenger-style quoted reply). Null for normal messages.
    replyToId: integer('reply_to_id').references((): AnyPgColumn => ticketMessages.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('ticket_messages_ticket_id_idx').on(t.ticketId),
    // Cursor pagination (latest N / before_id / after_id), migration 0054.
    index('ticket_messages_ticket_id_id_idx').on(t.ticketId, t.id),
  ]
);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

// Ticket chat images (migration 0053). Uploaded before the message is sent
// (POST /api/tickets/:id/attachments); messageId is set once a message uses
// it. Served by GET /api/tickets/attachments/:id — the thread payload only
// ever carries that URL, never the bytes.
export const ticketAttachments = pgTable(
  'ticket_attachments',
  {
    id: serial('id').primaryKey(),
    ticketId: integer('ticket_id').notNull().references(() => tickets.id),
    uploadedBy: integer('uploaded_by').notNull().references(() => users.id),
    messageId: integer('message_id').references(() => ticketMessages.id),
    mimeType: text('mime_type').notNull(),
    fileName: text('file_name'),
    sizeBytes: integer('size_bytes').notNull(),
    data: bytea('data').notNull(),
    // Browser-made thumbnail + original pixel size (migration 0054); null
    // for older uploads — the chat then shows the full image in a fixed box.
    thumbData: bytea('thumb_data'),
    thumbMimeType: text('thumb_mime_type'),
    width: integer('width'),
    height: integer('height'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('ticket_attachments_ticket_id_idx').on(t.ticketId)]
);

// Settings → Agent App → "Ticket open hours" (migration 0060): one schedule
// per agent ticket type code (app/lib/agentTicketTypes.ts). No row = open
// 24/7 ("New"). days: 0 Sun … 6 Sat; times "HH:MM" Manila. Rules:
// app/lib/ticketHours.ts; service: ticketHoursService.ts.
export const ticketTypeHours = pgTable('ticket_type_hours', {
  ticketType: text('ticket_type').primaryKey(),
  days: integer('days').array().notNull(),
  openTime: text('open_time').notNull(),
  closeTime: text('close_time').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
});

// "Adding new account" 6+ shops template the leader uploaded (migration
// 0059), one per ticket (kind). Holds ACCOUNT NUMBER + PIN: settlers only,
// and `data` is wiped (deletedAt set) once the ticket is settled / rejected
// / closed — see app/lib/newAccountTemplate.ts and ticketFilesService.ts.
export const ticketFiles = pgTable(
  'ticket_files',
  {
    id: serial('id').primaryKey(),
    ticketId: integer('ticket_id').notNull().references(() => tickets.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull().default('new_accounts'),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    rowCount: integer('row_count').notNull(),
    data: bytea('data'),
    uploadedBy: integer('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('ticket_files_ticket_kind_uq').on(t.ticketId, t.kind)]
);

// Per-person read receipts (migration 0053). A message is delivered/seen for
// a reader when that timestamp >= the message's createdAt. side = the
// reader's side of the conversation ('leader' | 'staff').
export const ticketReads = pgTable(
  'ticket_reads',
  {
    ticketId: integer('ticket_id').notNull().references(() => tickets.id),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    side: text('side').notNull(),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    seenAt: timestamp('seen_at', { withTimezone: true }),
    // Migration 0055 — per-person pointers by message id, forward-only.
    // deliveredAt / seenAt above = when each last advanced.
    lastDeliveredMessageId: integer('last_delivered_message_id'),
    lastReadMessageId: integer('last_read_message_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.ticketId, t.userId], name: 'ticket_reads_ticket_id_user_id_pk' })]
);

// Staff-only internal notes (migration 0053). Never returned to leaders;
// editable by the author only; no delete.
export const ticketNotes = pgTable(
  'ticket_notes',
  {
    id: serial('id').primaryKey(),
    ticketId: integer('ticket_id').notNull().references(() => tickets.id),
    authorId: integer('author_id').notNull().references(() => users.id),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
  },
  (t) => [index('ticket_notes_ticket_id_idx').on(t.ticketId)]
);

// ---------------------------------------------------------------------------
// Relations (query ergonomics only — no schema effect)
// ---------------------------------------------------------------------------

export const leadersRelations = relations(leaders, ({ many }) => ({
  agents: many(agents),
  users: many(users),
}));

export const agentsRelations = relations(agents, ({ one, many }) => ({
  leader: one(leaders, { fields: [agents.leaderId], references: [leaders.id] }),
  brand: one(brands, { fields: [agents.brandId], references: [brands.id] }),
  wallets: many(agentWallets),
  transactions: many(walletTransactions),
  statusOverride: one(walletStatusOverrides, { fields: [agents.id], references: [walletStatusOverrides.agentId] }),
}));

export const agentWalletsRelations = relations(agentWallets, ({ one }) => ({
  agent: one(agents, { fields: [agentWallets.agentId], references: [agents.id] }),
  walletType: one(walletTypes, { fields: [agentWallets.walletTypeId], references: [walletTypes.id] }),
}));

export const walletTransactionsRelations = relations(walletTransactions, ({ one }) => ({
  agent: one(agents, { fields: [walletTransactions.agentId], references: [agents.id] }),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  sessions: many(sessions),
  leader: one(leaders, { fields: [users.leaderId], references: [leaders.id] }),
  tickets: many(tickets),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

export const ticketsRelations = relations(tickets, ({ one, many }) => ({
  createdByUser: one(users, { fields: [tickets.createdBy], references: [users.id] }),
  messages: many(ticketMessages),
}));

export const ticketMessagesRelations = relations(ticketMessages, ({ one }) => ({
  ticket: one(tickets, { fields: [ticketMessages.ticketId], references: [tickets.id] }),
  sender: one(users, { fields: [ticketMessages.senderId], references: [users.id] }),
}));

export const estimatedBalanceUploadsRelations = relations(estimatedBalanceUploads, ({ many }) => ({
  entries: many(estimatedBalanceEntries),
  walletTotals: many(estimatedBalanceWalletTotals),
  walletLines: many(estimatedBalanceWalletLines),
}));

export const estimatedBalanceEntriesRelations = relations(estimatedBalanceEntries, ({ one }) => ({
  upload: one(estimatedBalanceUploads, { fields: [estimatedBalanceEntries.uploadId], references: [estimatedBalanceUploads.id] }),
  agent: one(agents, { fields: [estimatedBalanceEntries.agentId], references: [agents.id] }),
}));

export const estimatedBalanceWalletLinesRelations = relations(estimatedBalanceWalletLines, ({ one }) => ({
  upload: one(estimatedBalanceUploads, { fields: [estimatedBalanceWalletLines.uploadId], references: [estimatedBalanceUploads.id] }),
  agent: one(agents, { fields: [estimatedBalanceWalletLines.agentId], references: [agents.id] }),
}));

// Agent app → Missing (migration 0062). Posted by the sender system via
// /api/integrations/missing-cases; answered by the leader in the agent app.
// Only the slip link is stored, never the file.
export const missingCases = pgTable(
  'missing_cases',
  {
    id: serial('id').primaryKey(),
    leaderId: integer('leader_id')
      .notNull()
      .references(() => leaders.id),
    shopName: text('shop_name').notNull(),
    reference: text('reference').notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    method: text('method').notNull(), // 'cashout' | 'sendmoney'
    kind: text('kind').notNull(), // 'missing' | 'video'
    walletType: text('wallet_type'), // 'nagad' | 'bkash' | 'rocket' | 'upay'; NULL only on cases from before migration 0068
    proofUrl: text('proof_url').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    answerStatus: text('answer_status'), // null | 'received' | 'not_received'
    answerReason: text('answer_reason'),
    correctReference: text('correct_reference'),
    remark: text('remark'),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    answeredBy: integer('answered_by').references(() => users.id),
    // Migration 0070 — countdown (app/lib/services/missingTimerService.ts).
    windowMs: integer('window_ms'), // NULL = old case, 2 h
    pausedMs: bigint('paused_ms', { mode: 'number' }).notNull().default(0),
    pausedSince: timestamp('paused_since', { withTimezone: true }), // set while its wallet is under maintenance
    // Migration 0071 — brand from the sender API (echoed in the webhook,
    // never shown in the app; NULL on older cases) + response webhook
    // delivery state (app/lib/services/missingWebhookService.ts).
    brand: text('brand'),
    webhookSentAt: timestamp('webhook_sent_at', { withTimezone: true }),
    webhookAttempts: integer('webhook_attempts').notNull().default(0),
    webhookClaimedAt: timestamp('webhook_claimed_at', { withTimezone: true }),
    webhookLastError: text('webhook_last_error'),
  },
  (t) => [uniqueIndex('missing_cases_reference_kind_uq').on(t.reference, t.kind), index('missing_cases_leader_id_idx').on(t.leaderId, t.id)]
);

// Settings → Agent App → Missing (migration 0070): countdown per case type
// ('missing' | 'video'; no row = 2 h) and wallet maintenance per wallet type.
export const missingWindowSettings = pgTable('missing_window_settings', {
  kind: text('kind').primaryKey(),
  windowMinutes: integer('window_minutes').notNull(),
  updatedBy: integer('updated_by').references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const missingWalletMaintenance = pgTable('missing_wallet_maintenance', {
  walletType: text('wallet_type').primaryKey(),
  manualOn: boolean('manual_on').notNull().default(false),
  schedStart: timestamp('sched_start', { withTimezone: true }),
  schedEnd: timestamp('sched_end', { withTimezone: true }),
  activeSince: timestamp('active_since', { withTimezone: true }),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: integer('updated_by').references(() => users.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Agent app → Missing PIN, one row per user account (migration 0063).
// argon2id hash only; tries / lock are the Missing-page-only lockout.
export const missingPins = pgTable('missing_pins', {
  userId: integer('user_id').primaryKey().references(() => users.id),
  pinHash: text('pin_hash').notNull(),
  failedTries: integer('failed_tries').notNull().default(0),
  lockCount: integer('lock_count').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Agent app → bell = staff announcements (migration 0065). Soft delete only.
export const announcements = pgTable('announcements', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  createdBy: integer('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  deletedBy: integer('deleted_by').references(() => users.id),
});

// One row per (announcement, user account) once read; no row = unread.
export const announcementReads = pgTable(
  'announcement_reads',
  {
    announcementId: integer('announcement_id')
      .notNull()
      .references(() => announcements.id),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.announcementId, t.userId] })]
);

// Agent app → Terms & conditions (migration 0072). Published rows (version set)
// are never edited; the single draft has version NULL. One active row at most.
export const tncVersions = pgTable('tnc_versions', {
  id: serial('id').primaryKey(),
  version: integer('version'),
  content: text('content').notNull(),
  contentBn: text('content_bn'), // Bangla text; NULL = English shown
  summary: text('summary'), // "What's new" note (EN)
  summaryBn: text('summary_bn'), // "What's new" note (BN)
  active: boolean('active').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: integer('created_by')
    .notNull()
    .references(() => users.id),
  publishedAt: timestamp('published_at', { withTimezone: true }),
});

// One row per (account, version) once accepted; no row for the active version = must accept.
export const tncAcceptances = pgTable(
  'tnc_acceptances',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
    version: integer('version').notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.version] })]
);
