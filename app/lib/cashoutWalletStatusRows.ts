// Cashout → Wallet Status: the page's row building, moved VERBATIM from
// app/wallet-status/page.tsx so the server can build the rows
// (GET /api/v2/wallet-status/table) and the page keeps the same types,
// formatters and constants. Client-safe (no server-only imports).
import { resolveBrand, computeWalletStatus, allocateSdpAcrossWallets, type SdpAllocationWallet } from '@/app/lib/balanceEngine';
import type { WsConfig } from '@/app/lib/walletStatusTable';
import type { BalanceLimitWalletRow } from '@/app/lib/db/read/balanceLimit';

// Mirrors app/lib/walletStatus.ts's own types — not imported directly since
// that file pulls in `googleapis` (Node-only, breaks the client bundle);
// every other page that reads a write-capable lib (e.g. Estimated Opening)
// follows this same "fetch via API route, define a matching local type"
// convention instead of importing the server-only module.
export type DepositWithdrawal = 'Yes' | 'No';
export type Priority = 'Low' | 'Normal' | 'High';
// Deposit/Withdrawal/Wallet Status are all derived from the wallet's actual
// operational status (same computeWalletStatus() used by Balance) — never
// manually set, so there's no "never set" blank state to account for here.
// Only Priority is a real staff-entered value read from the "Wallet Status"
// sheet tab.
// Granular — matches the Balance page's own Wallet Status column style
// (app/agentbal/page.tsx's walletStatusBadgeClasses) instead of collapsing
// DP+WD/DP Only/WD Only/Top Up Acc. into a generic "Active", per explicit
// instruction. Login=No still always wins as "Disconnected" (see
// deriveWalletFlags below).
export type WalletStatusValue = 'DP + WD' | 'DP Only' | 'WD Only' | 'Top Up Acc.' | 'Wallet With Issue' | 'Account Problem' | 'Disable' | 'Disconnected';
// Remark fields ride along on the same per-shop API response — independent
// of Priority (a shop can have one without the other) but fetched together
// since both come from the same "Wallet Status" sheet tab / API route.
// Field names here (updatedBy/updatedAt) must match the actual API
// response shape (mergeWalletStatusAndRemarks in app/lib/walletStatus.ts)
// exactly — a prior "remarkUpdatedBy"/"remarkUpdatedAt" mismatch here
// silently produced undefined on every fresh fetch (confirmed live: the
// sheet correctly stored "Operations Admin" + a real timestamp, but a
// reload showed no "Updated by" section at all) while masking itself
// right after a Save, since that path updates row state directly from the
// POST response instead of refetching.
// Main Reason / Closure Type / Affected Services / Minimum Amount Can Take
// / Schedule Override ride along on the same merged API response
// (mergeCashoutWalletStatusRemarksAndOverrides in
// app/lib/walletStatus.ts) — Cashout-only, added for the unified Edit
// Wallet Settings modal. Priority stays exactly as it is today (still read
// from the same status block) — it's just no longer editable through that
// modal, per the real design reference.
export type MainReason = '' | 'Closed by Operations' | 'High Running Balance' | 'Reduce as per Leader' | 'Wallet Issue' | 'Blocked by Wallet Office' | 'Locked Wallet - Reported by Member' | 'Others';
export type ClosureType = '' | 'Temporary Close' | 'Permanent Close';
export type AffectedService = 'Deposit' | 'Withdrawal';
export type PriorityEntry = {
  priority: Priority;
  remark: string;
  updatedBy: string;
  updatedAt: string;
  mainReason: MainReason;
  closureType: ClosureType;
  affectedServices: AffectedService[];
  minimumAmountCanTake: number | null;
};
export const DEFAULT_PRIORITY_ENTRY: PriorityEntry = {
  priority: 'Normal', remark: '', updatedBy: '', updatedAt: '',
  mainReason: '', closureType: '', affectedServices: [], minimumAmountCanTake: null,
};

// Wallet Status priority order, per explicit instruction — evaluated in
// this exact sequence, each one short-circuiting everything below it:
//   1. Login = No -> "Disconnected", unconditionally. Overrides every other
//      signal (Disable, Wallet With Issue, Account Problem, an open Group,
//      all of it) — checked first, as its own isLoggedIn parameter, NOT
//      folded into computedStatus like this used to be (the old
//      `computeWalletStatus([isLoggedIn ? accountStatus : 'Disconnected'])`
//      pattern made "Login=No" indistinguishable from "Login=Yes but
//      unrecognized/blank Group text" — both collapsed to the identical
//      'Disconnected' string, which this rewrite needs to tell apart: only
//      a genuine Login=No case may ever display "Disconnected" now).
//   2. Status = Daily/Monthly Reach Limit -> Send Money only (see that
//      page's own version of this function) — Cashout has no real data
//      using this Status value, per explicit instruction to leave it
//      unscoped here.
//   3. Anything else -> displayed EXACTLY as computeWalletStatus() already
//      resolved it ("DP + WD" / "DP Only" / "WD Only" / "Top Up Acc." /
//      "Wallet With Issue" / "Disable" / "Account Problem"), matching the
//      Balance page's own Wallet Status column style verbatim — per
//      explicit instruction, no longer collapsed into a generic "Active"/
//      "Inactive". Deposit/Withdrawal flags are a pure function of which
//      of those it is (both "No" for every status that isn't itself
//      deposit/withdrawal-capable — Disable/Wallet With Issue/Account
//      Problem/Disconnected all fall out of this correctly with no
//      separate branch needed).
export function deriveWalletFlags(isLoggedIn: boolean, computedStatus: string): { walletStatus: WalletStatusValue; deposit: DepositWithdrawal; withdrawal: DepositWithdrawal } {
  if (!isLoggedIn) {
    return { walletStatus: 'Disconnected', deposit: 'No', withdrawal: 'No' };
  }
  const hasDeposit = computedStatus === 'DP + WD' || computedStatus === 'DP Only' || computedStatus === 'Top Up Acc.';
  const hasWithdrawal = computedStatus === 'DP + WD' || computedStatus === 'WD Only';
  return { walletStatus: computedStatus as WalletStatusValue, deposit: hasDeposit ? 'Yes' : 'No', withdrawal: hasWithdrawal ? 'Yes' : 'No' };
}


// Unlike displayNum, Daily Limit/Available Limit always show a real
// number — 0 is a meaningful, distinct state (limit fully used, or the
// wallet is Inactive) from "no data", so it's never collapsed into the
// dash. Whole numbers only, same as displayNum.
export function displayAvailableLimit(num: number): string {
  const formatted = Math.round(Math.abs(num)).toLocaleString('en-PH');
  return num < 0 ? `-${formatted}` : formatted;
}

// The SDP column's own headline value — this wallet's own allocated share
// (per explicit instruction, not the shop-level total, which stays
// available only via the tooltip's own breakdown). null (shop has no real
// SDP at all) shows as '−'; a real 0 (wallet is inactive) shows as a
// literal "0", same "0 is meaningful, never collapsed to a dash"
// convention displayAvailableLimit already uses for Daily/Available Limit.
export function sdpAllocationDisplay(row: WalletStatusRow): string {
  return row.sdpAllocation === null ? '−' : displayAvailableLimit(row.sdpAllocation);
}

export const BRAND_PRIORITY = ['M1', 'M2', 'B1', 'B2', 'B3', 'B4', 'B5', 'K1', 'J1', 'T1', 'F1'];
export const BRAND_CODES = ['M1', 'M2', 'B1', 'B2', 'B3', 'B4', 'B5', 'K1', 'J1', 'T1', 'F1'];

// Same abbreviations the old raw Account-derived walletCode always ended
// in ("-BK"/"-NG"/"-RK"/"-UP") — used to rebuild an equivalent key
// (agentCode-suffix) from Postgres's own wallet_types.code, matching the
// Phase 9 re-keyed "Wallet Status" sheet tab format exactly.
export const WALLET_TYPE_ABBREVIATIONS: Record<string, string> = { BKASH: 'BK', NAGAD: 'NG', ROCKET: 'RK', UPAY: 'UP' };
// Type column shows the real name (Bkash/Nagad/Rocket/UPay), not the
// abbreviation above — that one's still used for this page's own row
// identity (walletCode, e.g. "JETT003-BK"), untouched.
export const WALLET_TYPE_FULL_NAMES: Record<string, string> = { BKASH: 'Bkash', NAGAD: 'Nagad', ROCKET: 'Rocket', UPAY: 'UPay' };

// Same split Transfer Queue's own stripPhonePrefix() (transferQueueService.ts)
// uses — the Balance Limit upload's raw "Account" cell keeps its phone
// number in the DB, but this page's Shop Name column only wants the part
// after it.
export function stripPhonePrefix(raw: string): string {
  const idx = raw.indexOf(' - ');
  return idx === -1 ? raw : raw.slice(idx + 3).trim();
}


// Display-only formatting — the sheet stores Leader in raw ALL CAPS
// ("ONEMEN", "MRLEE"); matching/search stay on that raw value (see
// searchedRows), only the rendered text gets Title Cased so it reads as a
// proper name instead of shouting.
export function toProperCase(text: string): string {
  return text
    .toLowerCase()
    .split(' ')
    .map((word) => (word ? word.charAt(0).toUpperCase() + word.slice(1) : word))
    .join(' ');
}

// Schedule is never staff-entered — derived purely from the Balance Limit
// upload's own real per-wallet Group text (the Balance tab, same source
// Wallet Status itself already reads), not from a Leader lookup table
// (the old approach, replaced per explicit instruction). '' means no
// recognized keyword (renders as a blank cell, never "Unknown"/"N/A"/a
// default).
export type Schedule = 'Early Ext.' | 'Extended' | 'Day' | '24/7' | '';

// Checked in this exact order — "Extended"/"Early" always co-occur with
// "Day" in the real Group text (e.g. "SH- Extended Day WD Only"), never
// with "24/7", confirmed against every real distinct Group value on file
// for both products — so checking the more specific keywords first is
// safe and unambiguous.
export function deriveScheduleFromGroup(group: string): Schedule {
  const text = group.toUpperCase();
  if (text.includes('EXTENDED')) return 'Extended';
  if (text.includes('EARLY')) return 'Early Ext.';
  if (text.includes('24/7')) return '24/7';
  if (text.includes('DAY')) return 'Day';
  return '';
}

// Sort order per spec: 24/7, Day, Early Ext., Extended, then blank last —
// rank-based lookup, reversible by sort direction.
export const SCHEDULE_SORT_ORDER: Schedule[] = ['24/7', 'Day', 'Early Ext.', 'Extended', ''];

// Display-only override — a Wallet With Issue/Disconnected wallet's real
// derived schedule (row.schedule, still used for filtering/sorting/
// search/export) shows as "None", muted, per explicit instruction —
// scheduling a wallet that isn't even open doesn't mean anything.
export function scheduleDisplay(row: WalletStatusRow): { text: string; muted: boolean } {
  if (row.walletStatus === 'Wallet With Issue' || row.walletStatus === 'Disconnected') {
    return { text: 'None', muted: true };
  }
  return { text: row.schedule, muted: false };
}
export const SCHEDULE_RANK: Record<Schedule, number> = Object.fromEntries(
  SCHEDULE_SORT_ORDER.map((s, i) => [s, i])
) as Record<Schedule, number>;

// Fixed small domains — unlike Leader (open-ended, derived from the roster
// below), Deposit/Withdrawal/Wallet Status only ever take these values.
export const DEPOSIT_WITHDRAWAL_OPTIONS: DepositWithdrawal[] = ['Yes', 'No'];
// Filter dropdown list order AND the Wallet Status column's own sort
// priority (see WALLET_STATUS_RANK below) — per explicit instruction.
// Account Problem isn't part of the given order (no real data currently
// uses it — see balanceLimitParser.ts's own header comment) so it's
// appended last rather than dropped, keeping it a real, findable option.
export const WALLET_STATUS_FILTER_OPTIONS: WalletStatusValue[] = ['DP + WD', 'DP Only', 'WD Only', 'Top Up Acc.', 'Wallet With Issue', 'Disable', 'Disconnected', 'Account Problem'];
export const WALLET_STATUS_RANK: Record<WalletStatusValue, number> = Object.fromEntries(
  WALLET_STATUS_FILTER_OPTIONS.map((s, i) => [s, i])
) as Record<WalletStatusValue, number>;
// Default (initial-load) arrangement's "problem" group — everything else
// counts as "active" for this purpose. Per explicit instruction, distinct
// from WALLET_STATUS_RANK's own full priority order above (which only
// governs an explicit column-header sort click, not the untouched
// default view).
export const WALLET_STATUS_DEFAULT_PROBLEM_GROUP = new Set<WalletStatusValue>(['Wallet With Issue', 'Disable', 'Disconnected', 'Account Problem']);
export const SCHEDULE_FILTER_LABEL: Record<Schedule, string> = {
  '24/7': '24/7',
  'Day': 'Day',
  'Early Ext.': 'Early Ext.',
  'Extended': 'Extended',
  '': 'No Schedule',
};

export type WalletStatusRow = {
  // Sequential index assigned once at fetch time — the row-selection
  // checkbox system's only stable identity (shopName/`key` also works, but
  // matches the numeric-id convention Top Up/Settlement's own bulk
  // selection already uses).
  _id: number;
  key: string;
  shopName: string;
  brand: string;
  // Abbreviation (BK/NG/RK/UP) — same convention as the Balance page's own
  // Type column (app/agentbal/page.tsx). '−' when unresolved.
  walletType: string;
  leader: string;
  // Always a real number — the Balance Limit upload's own real per-wallet
  // "DP Limit" cell, or 0 when the wallet is Disconnected (see the Daily
  // Limit column rules). Not editable — no staff override exists anymore.
  dailyLimit: number;
  availableLimit: number;
  // This wallet's own share of the shop's total SDP — live-computed via
  // allocateSdpAcrossWallets() (balanceEngine.ts), never persisted; this is
  // the SDP column's own headline value now (see sdpAllocationDisplay,
  // COLUMN_INFO_TEXT.sdp for the rule explanation). null when the shop has
  // no real SDP at all.
  sdpAllocation: number | null;
  deposit: DepositWithdrawal;
  withdrawal: DepositWithdrawal;
  // The wallet's own raw Login flag — distinct from walletStatus, since
  // "Disconnected" can also result from a logged-in wallet with
  // unrecognized/blank Group text (computeWalletStatus's own default
  // fallback), not only Login=No. The Limit Used panel's "Login = Yes
  // only" base filter needs the real flag, not an inference from the
  // displayed status.
  isLoggedIn: boolean;
  schedule: Schedule;
  walletStatus: WalletStatusValue;
  remark: string;
  remarkUpdatedBy: string;
  remarkUpdatedAt: string;
  // Cashout-only Wallet Settings overrides — not visible table columns,
  // only surfaced via the Remarks tooltip / Excel export / the unified
  // Edit Wallet Settings modal itself.
  mainReason: MainReason;
  closureType: ClosureType;
  affectedServices: AffectedService[];
  minimumAmountCanTake: number | null;
};

export const COLUMN_IDS = {
  SHOP_NAME: 'shopName',
  WALLET_TYPE: 'walletType',
  LEADER: 'leader',
  BALANCE_LIMIT: 'balanceLimit',
  AVAILABLE_LIMIT: 'availableLimit',
  SDP: 'sdp',
  DEPOSIT: 'deposit',
  WITHDRAWAL: 'withdrawal',
  SCHEDULE: 'schedule',
  WALLET_STATUS: 'walletStatus',
  REMARKS: 'remarks',
  WALLET_STATUS_ACTION: 'walletStatusAction',
} as const;

export type ColumnKey = typeof COLUMN_IDS[keyof typeof COLUMN_IDS];


// Exact display string per column — mirrors renderCell's own per-column
// JSX content, kept as plain strings here purely for width measurement.
export function getColumnDisplayText(row: WalletStatusRow, key: ColumnKey): string {
  switch (key) {
    case 'shopName': return row.shopName;
    case 'walletType': return row.walletType;
    case 'leader': return toProperCase(row.leader);
    case 'balanceLimit': return displayAvailableLimit(row.dailyLimit);
    case 'availableLimit': return displayAvailableLimit(row.availableLimit);
    case 'sdp': return sdpAllocationDisplay(row);
    case 'deposit': return row.deposit;
    case 'withdrawal': return row.withdrawal;
    case 'schedule': return row.schedule;
    case 'walletStatus': return row.walletStatus;
    case 'remarks': return row.remark;
    default: return '';
  }
}

// The page's old fetchData merge, unchanged: one row per wallet (Balance Limit upload).
export function buildCoWalletStatusRows(openingRows: { agentCode: string; leader: string; sdp: number }[], balJson: { rows: BalanceLimitWalletRow[] }, statusData: Record<string, PriorityEntry>): WalletStatusRow[] {

  // Leader/SDP are shop-level (one row per shop) — looked up per wallet
  // below by the shop's own bare code, same value repeated across
  // however many wallets that shop has.
  const leaderByShop = new Map<string, string>();
  const sdpByShop = new Map<string, number>();
  openingRows.forEach((row) => {
    leaderByShop.set(row.agentCode, row.leader);
    sdpByShop.set(row.agentCode, row.sdp);
  });

  // agent_wallets already has one row per WALLET (Bkash/Nagad/Rocket/
  // UPay), not per shop — same granularity the raw "Account" column
  // used to provide. walletCode ("JETT003-BK") is this page's own row
  // IDENTITY (React key + the key Priority/Remarks/Wallet Settings save
  // under) — stays exactly this stable, always-available format, never
  // the raw account text (which can be blank for older rows). displayName
  // is DISPLAY-only — the real Balance Limit account text with its phone
  // number stripped (e.g. "N-M1AG-M1-JETT003-BK", matching Transfer
  // Queue's own Shop Name format), falling back to walletCode for a
  // wallet row written before raw_account existed.
  const balRows = balJson.rows
    .filter((row) => row.agentCode && row.agentCode !== '-')
    .map((row) => {
      const suffix = WALLET_TYPE_ABBREVIATIONS[row.walletType] ?? '';
      const walletCode = suffix ? `${row.agentCode}-${suffix}` : row.agentCode;
      return {
        bareShopName: row.agentCode,
        walletCode,
        displayName: row.rawAccount ? stripPhonePrefix(row.rawAccount) : walletCode,
        walletType: row.walletType,
        totalDP: row.totalDP,
        group: row.group,
        accountStatus: row.accountStatus,
        isLoggedIn: row.isLoggedIn,
        dpLimit: row.dpLimit,
      };
    });

  // Every wallet of a shop needs to be seen together to compute SDP
  // allocation (allocateSdpAcrossWallets needs the shop's FULL active
  // set, not just one row) — built once here, keyed by bareShopName,
  // before the per-row merge below looks up each row's own share.
  const walletsForSdpByShop = new Map<string, SdpAllocationWallet[]>();
  balRows.forEach((bal, index) => {
    const computedStatus = computeWalletStatus([bal.accountStatus]);
    // "Active" for SDP purposes means deposit-or-withdrawal-capable —
    // no longer a single walletStatus value to compare against now
    // that the granular label displays directly (DP+WD/DP Only/etc.),
    // so this checks the flags Deposit/Withdrawal derives from, which
    // are exactly "No"/"No" for every non-capable status (Disable,
    // Wallet With Issue, Account Problem, Disconnected) — same real
    // semantics as before, just no longer keyed off the word "Active".
    const sdpFlags = deriveWalletFlags(bal.isLoggedIn, computedStatus);
    const isActive = sdpFlags.deposit === 'Yes' || sdpFlags.withdrawal === 'Yes';
    const list = walletsForSdpByShop.get(bal.bareShopName) ?? [];
    list.push({ id: index, walletType: bal.walletType, isActive });
    walletsForSdpByShop.set(bal.bareShopName, list);
  });

  const merged: WalletStatusRow[] = balRows.map((bal, index) => {
    const totalDP = bal.totalDP;
    const sdpNum = sdpByShop.get(bal.bareShopName) ?? 0;
    const sdpAllocation = sdpNum === 0 ? null
      : (allocateSdpAcrossWallets(sdpNum, walletsForSdpByShop.get(bal.bareShopName) ?? []).perWallet.find((r) => r.id === index)?.allocation ?? 0);
    // Login is passed separately, not folded into this computeWalletStatus
    // call — see deriveWalletFlags' own comment for why.
    const computedStatus = computeWalletStatus([bal.accountStatus]);
    const flags = deriveWalletFlags(bal.isLoggedIn, computedStatus);
    const priorityEntry = statusData[bal.walletCode.toUpperCase()] ?? DEFAULT_PRIORITY_ENTRY;
    // Every wallet carries its own limit, never pooled with the shop's
    // other wallets — Company Balance/SDP no longer factor in at all.
    // Daily Limit is the Balance Limit upload's own real per-wallet "DP
    // Limit" cell (bal.dpLimit) — no staff override, not editable, per
    // explicit instruction it must always be exactly what the file
    // says. Only a genuinely Disconnected wallet (Login=No)
    // unconditionally shows 0 — every other status (Disable/DP + WD/
    // DP Only/WD Only/Top Up Acc./Wallet With Issue/Account Problem)
    // keeps showing its real DP Limit.
    const dailyLimit = flags.walletStatus === 'Disconnected' ? 0 : bal.dpLimit;
    const availableLimit = Math.max(dailyLimit - totalDP, 0);
    return {
      _id: index,
      key: bal.walletCode,
      shopName: bal.displayName,
      brand: resolveBrand([bal.group], bal.walletCode, { brandPriority: BRAND_PRIORITY, brandCodes: BRAND_CODES }),
      walletType: WALLET_TYPE_FULL_NAMES[bal.walletType] ?? '−',
      leader: leaderByShop.get(bal.bareShopName) ?? '−',
      dailyLimit,
      availableLimit,
      sdpAllocation,
      deposit: flags.deposit,
      withdrawal: flags.withdrawal,
      isLoggedIn: bal.isLoggedIn,
      schedule: deriveScheduleFromGroup(bal.group),
      walletStatus: flags.walletStatus,
      remark: priorityEntry.remark,
      remarkUpdatedBy: priorityEntry.updatedBy,
      remarkUpdatedAt: priorityEntry.updatedAt,
      mainReason: priorityEntry.mainReason,
      closureType: priorityEntry.closureType,
      affectedServices: priorityEntry.affectedServices,
      minimumAmountCanTake: priorityEntry.minimumAmountCanTake,
    };
  });

  return merged;
}

// Table rules for app/lib/walletStatusTable.ts — this page's own pieces.
export const CO_WS_SORT_KEYS: readonly string[] = Object.values(COLUMN_IDS);
export const CO_WS_CONFIG: WsConfig<WalletStatusRow> = {
  statusOptions: WALLET_STATUS_FILTER_OPTIONS,
  problemGroup: WALLET_STATUS_DEFAULT_PROBLEM_GROUP,
  scheduleOptions: SCHEDULE_SORT_ORDER,
  scheduleLabel: SCHEDULE_FILTER_LABEL,
  depositOptions: DEPOSIT_WITHDRAWAL_OPTIONS,
  toProperCase,
  // The page's old sort getValue, unchanged.
  sortValue: (row, column) => {
    switch (column) {
      case 'shopName': return row.shopName.toLowerCase();
      case 'walletType': return row.walletType.toLowerCase();
      case 'leader': return row.leader.toLowerCase();
      case 'balanceLimit': return row.dailyLimit;
      case 'availableLimit': return row.availableLimit;
      case 'sdp': return row.sdpAllocation ?? -Infinity;
      case 'deposit': return row.deposit;
      case 'withdrawal': return row.withdrawal;
      case 'schedule': return SCHEDULE_RANK[row.schedule];
      case 'walletStatus': return WALLET_STATUS_RANK[row.walletStatus];
      default: return row.availableLimit;
    }
  },
  displayText: (row, column) => getColumnDisplayText(row, column as ColumnKey),
  widthColumns: Object.values(COLUMN_IDS).filter((key) => key !== 'remarks' && key !== 'walletStatusAction'),
};
