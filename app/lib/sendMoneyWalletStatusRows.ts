// Send Money → Wallet Status: the page's row building, moved VERBATIM from
// app/sendmoney/wallet-status/page.tsx so the server can build the rows
// (GET /api/v2/wallet-status/table) and the page keeps the same types,
// formatters and constants. Client-safe (no server-only imports).
import { resolveBrand, computeSendMoneyWalletStatus } from '@/app/lib/balanceEngine';
import type { WsConfig } from '@/app/lib/walletStatusTable';
import type { BalanceLimitWalletRow } from '@/app/lib/db/read/balanceLimit';
import { BRAND_CODES as CASHOUT_BRAND_CODES } from '@/app/lib/transferQueueCount';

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
// (app/sendmoney/balances/page.tsx's walletStatusBadgeClasses) instead of
// collapsing DP+WD/DP Only/WD Only/Top Up Acc. into a generic "Active",
// per explicit instruction. Login=No still always wins as "Disconnected"
// (see deriveWalletFlags below).
// 'No Record' is a real, distinct member here (unlike Cashout's own Wallet
// Status page, which has no such branch) — a shop with zero Balance Limit
// data at all, not merely a status value computeSendMoneyWalletStatus()
// could ever produce.
export type WalletStatusValue = 'DP + WD' | 'DP Only' | 'WD Only' | 'Top Up Acc.' | 'Wallet With Issue' | 'Account Problem' | 'Disable' | 'Disconnected' | 'Daily Limit Reach' | 'Monthly Limit Reach' | 'No Record';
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
// / Balance Limit Override / Schedule Override ride along on the same
// merged API response (mergeWalletStatusRemarksAndOverrides in
// app/lib/walletStatus.ts) — added for the unified Edit Wallet Settings
// modal, same as Cashout's own Wallet Status page. Priority stays exactly
// as it is today (still read from the same status block) — it's just no
// longer editable through that modal, per the real design reference.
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
// this exact sequence, each one short-circuiting everything below it. Same
// rules as Cashout's own version of this function (app/wallet-status/
// page.tsx) plus Daily/Monthly Reach Limit, which is Send Money-only (see
// SENDMONEY_REACH_LIMIT_STATUSES in balanceEngine.ts — confirmed 100%
// Send Money / 0% Cashout in real data):
//   1. Login = No -> "Disconnected", unconditionally — overrides every
//      other signal, checked first via its own isLoggedIn parameter (NOT
//      folded into computedStatus the way this page used to do it, which
//      made "Login=No" indistinguishable from "Login=Yes but unrecognized/
//      blank Group text" — both used to collapse to the same string).
//   2. Status = Daily/Monthly Reach Limit -> respective label. This is why
//      the caller below uses computeSendMoneyWalletStatus() instead of the
//      plain computeWalletStatus() this page used until now — the plain
//      version has no case for this Status text at all, so it fell through
//      to Disconnected before even reaching this function.
//   3. Anything else -> displayed EXACTLY as computeSendMoneyWalletStatus()
//      already resolved it ("DP + WD" / "DP Only" / "WD Only" / "Top Up
//      Acc." / "Wallet With Issue" / "Disable" / "Account Problem"),
//      matching the Balance page's own Wallet Status column style
//      verbatim — per explicit instruction, no longer collapsed into a
//      generic "Active"/"Inactive". Deposit/Withdrawal flags are a pure
//      function of which of those it is (both "No" for every status that
//      isn't itself deposit/withdrawal-capable).
export function deriveWalletFlags(isLoggedIn: boolean, computedStatus: string): { walletStatus: WalletStatusValue; deposit: DepositWithdrawal; withdrawal: DepositWithdrawal } {
  if (!isLoggedIn) {
    return { walletStatus: 'Disconnected', deposit: 'No', withdrawal: 'No' };
  }
  if (computedStatus === 'Daily Reach Limit') {
    return { walletStatus: 'Daily Limit Reach', deposit: 'No', withdrawal: 'No' };
  }
  if (computedStatus === 'Monthly Reach Limit') {
    return { walletStatus: 'Monthly Limit Reach', deposit: 'No', withdrawal: 'No' };
  }
  const hasDeposit = computedStatus === 'DP + WD' || computedStatus === 'DP Only' || computedStatus === 'Top Up Acc.';
  const hasWithdrawal = computedStatus === 'DP + WD' || computedStatus === 'WD Only';
  return { walletStatus: computedStatus as WalletStatusValue, deposit: hasDeposit ? 'Yes' : 'No', withdrawal: hasWithdrawal ? 'Yes' : 'No' };
}


// Whole numbers only (no decimals) — per explicit instruction, SDP/Daily
// Limit/Available Limit show "200,000" not "200,000.00".
export function displayNum(num: number): string {
  if (Math.abs(num) < 0.5) return '−';
  const formatted = Math.round(Math.abs(num)).toLocaleString('en-PH');
  return num < 0 ? `-${formatted}` : formatted;
}

// Unlike displayNum, Daily Limit/Available Limit always show a real
// number — 0 is a meaningful, distinct state (limit fully used, or the
// wallet is Disconnected) from "no data", so it's never collapsed into the
// dash. Whole numbers only, same as displayNum.
export function displayAvailableLimit(num: number): string {
  const formatted = Math.round(Math.abs(num)).toLocaleString('en-PH');
  return num < 0 ? `-${formatted}` : formatted;
}

export function parseNumber(val: string): number {
  const cleaned = (val ?? '').replace(/"/g, '').replace(/,/g, '').trim();
  if (cleaned === '-' || cleaned === '') return 0;
  const num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
}

export const BRAND_PRIORITY = ['M1', 'M2', 'B1', 'B2', 'B3', 'B4', 'B5', 'K1', 'J1', 'T1', 'F1', 'SH'];
export const BRAND_CODES = [...CASHOUT_BRAND_CODES, 'SH'];

// Every wallet's own default receiving ceiling before a staff-set Balance
// Limit override (Edit Wallet Settings) replaces it — flat per wallet, not
// scaled by the shop's SDP. Each wallet carries its own independent limit
// (never pooled with the shop's other wallets), per explicit instruction —
// Company Balance/SDP no longer factor into Available Limit at all.
//
// Display-only formatting — the sheet stores Leader in raw ALL CAPS;
// matching/search/schedule-lookup all stay on that raw value, only the
// rendered text gets Title Cased. Same helper as Cashout's own Wallet
// Status page (app/wallet-status/page.tsx).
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
// recognized keyword (renders as a blank cell). Same convention as
// Cashout's own Wallet Status page — kept in sync, not re-derived
// independently.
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

export const SCHEDULE_SORT_ORDER: Schedule[] = ['24/7', 'Day', 'Early Ext.', 'Extended', ''];
export const SCHEDULE_RANK: Record<Schedule, number> = Object.fromEntries(
  SCHEDULE_SORT_ORDER.map((s, i) => [s, i])
) as Record<Schedule, number>;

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

// Type column shows the real name (Bkash/Nagad/Rocket/UPay) — matches the
// Balance page's own Type column style (app/sendmoney/balances/page.tsx).
export const WALLET_TYPE_FULL_NAMES: Record<string, string> = { BKASH: 'Bkash', NAGAD: 'Nagad', ROCKET: 'Rocket', UPAY: 'UPay' };

export const DEPOSIT_WITHDRAWAL_OPTIONS: DepositWithdrawal[] = ['Yes', 'No'];
// Filter dropdown list order AND the Wallet Status column's own sort
// priority (see WALLET_STATUS_RANK below) — per explicit instruction: the
// active/open statuses always come first, this exact fixed sequence
// always comes last (Disable, Daily Limit Reach, Monthly Limit Reach,
// Disconnected, No Record). Account Problem isn't part of the given
// order, so it's slotted in right before No Record rather than dropped,
// keeping it a real, findable option while No Record stays the definitive
// last entry (a shop with zero Balance Limit data at all).
export const WALLET_STATUS_FILTER_OPTIONS: WalletStatusValue[] = ['DP + WD', 'DP Only', 'WD Only', 'Top Up Acc.', 'Wallet With Issue', 'Disable', 'Daily Limit Reach', 'Monthly Limit Reach', 'Disconnected', 'Account Problem', 'No Record'];
export const WALLET_STATUS_RANK: Record<WalletStatusValue, number> = Object.fromEntries(
  WALLET_STATUS_FILTER_OPTIONS.map((s, i) => [s, i])
) as Record<WalletStatusValue, number>;
// Default (initial-load) arrangement's "problem" group — everything else
// counts as "active" for this purpose. Per explicit instruction, distinct
// from WALLET_STATUS_RANK's own full priority order above (which only
// governs an explicit column-header sort click, not the untouched
// default view).
export const WALLET_STATUS_DEFAULT_PROBLEM_GROUP = new Set<WalletStatusValue>(['Wallet With Issue', 'Disable', 'Daily Limit Reach', 'Monthly Limit Reach', 'Disconnected', 'Account Problem', 'No Record']);
export const SCHEDULE_FILTER_LABEL: Record<Schedule, string> = {
  '24/7': '24/7',
  'Day': 'Day',
  'Early Ext.': 'Early Ext.',
  'Extended': 'Extended',
  '': 'No Schedule',
};

export type WalletStatusRow = {
  _id: number;
  key: string;
  shopName: string;
  brand: string;
  // Abbreviation (BK/NG/RK/UP) — same convention as the Balance page's own
  // Type column (app/sendmoney/balances/page.tsx). '−' when unresolved.
  walletType: string;
  leader: string;
  // Always a real number — the Balance Limit upload's own real per-wallet
  // "DP Limit" cell, or 0 when the wallet is Disconnected. Not editable —
  // no staff override exists anymore.
  dailyLimit: number;
  availableLimit: number;
  sdpDisplay: string;
  deposit: DepositWithdrawal;
  withdrawal: DepositWithdrawal;
  schedule: Schedule;
  walletStatus: WalletStatusValue;
  remark: string;
  remarkUpdatedBy: string;
  remarkUpdatedAt: string;
  // Not visible table columns — only surfaced via the Remarks tooltip /
  // Excel export / the unified Edit Wallet Settings modal itself.
  mainReason: MainReason;
  closureType: ClosureType;
  affectedServices: AffectedService[];
  minimumAmountCanTake: number | null;
};

export const COLUMN_IDS = {
  LEADER: 'leader',
  SHOP_NAME: 'shopName',
  WALLET_TYPE: 'walletType',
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
    case 'sdp': return row.sdpDisplay;
    case 'deposit': return row.deposit;
    case 'withdrawal': return row.withdrawal;
    case 'schedule': return row.schedule;
    case 'walletStatus': return row.walletStatus;
    case 'remarks': return row.remark;
    default: return '';
  }
}

// The page's old fetchData merge, unchanged: one row per shop (Opening roster).
export function buildSmWalletStatusRows(openingJson: { agentCode: string; leader: string; securityDeposit: number | null }[], balJson: { rows: BalanceLimitWalletRow[] }, statusData: Record<string, PriorityEntry>): WalletStatusRow[] {

  const openingRows = openingJson.map((row) => ({
    agentName: row.agentCode,
    leader: row.leader,
    securityDeposit: row.securityDeposit,
  }));

  // Already clean, typed JSON objects (one row per agent/wallet-type) —
  // no CSV header row to skip, no blank-row filtering needed.
  const balRows = balJson.rows.filter((row) => row.agentCode && row.agentCode !== '-');

  const balWalletNames = new Set(balRows.map((bal) => bal.agentCode));
  const dpTotals = new Map<string, number>();
  // Not additive like dpTotals — a limit is a ceiling, not a flow — but
  // in practice every shop has exactly one row ("every shop solo"), so
  // last-write-wins is the semantically correct choice here.
  const dpLimits = new Map<string, number>();
  const brandGroups = new Map<string, string[]>();
  const walletStatusValues = new Map<string, string[]>();
  // Shop-level Login flag — AND'd across every physical wallet under
  // the shop (in practice always exactly one, per "every shop solo"),
  // so a single logged-out wallet is enough to make the shop read as
  // Disconnected. Kept separate from walletStatusValues (raw Group
  // text only, no Login baked in) so deriveWalletFlags can apply the
  // Login override itself instead of it being indistinguishable from
  // an unrecognized/blank Group already resolving to "Disconnected".
  const walletLoggedIn = new Map<string, boolean>();
  // Last-write-wins is fine here — "every shop solo" means there's
  // essentially always exactly one wallet per shop.
  const walletTypesByShop = new Map<string, string>();
  balRows.forEach((bal) => {
    dpTotals.set(bal.agentCode, (dpTotals.get(bal.agentCode) ?? 0) + bal.totalDP);
    dpLimits.set(bal.agentCode, bal.dpLimit);
    walletTypesByShop.set(bal.agentCode, WALLET_TYPE_FULL_NAMES[bal.walletType] ?? '−');

    if (bal.group && bal.group !== '-') {
      const groups = brandGroups.get(bal.agentCode) ?? [];
      groups.push(bal.group);
      brandGroups.set(bal.agentCode, groups);
    }

    walletLoggedIn.set(bal.agentCode, (walletLoggedIn.get(bal.agentCode) ?? true) && bal.isLoggedIn);

    if (bal.accountStatus && bal.accountStatus !== '-') {
      const statuses = walletStatusValues.get(bal.agentCode) ?? [];
      statuses.push(bal.accountStatus);
      walletStatusValues.set(bal.agentCode, statuses);
    }
  });

  const merged: WalletStatusRow[] = openingRows.map((opening, index) => {
    const totalDP = dpTotals.get(opening.agentName) ?? 0;
    const sdpDisplay = opening.securityDeposit === null ? '−' : displayNum(opening.securityDeposit);
    const computedStatus = balWalletNames.has(opening.agentName)
      ? computeSendMoneyWalletStatus(walletStatusValues.get(opening.agentName) ?? [])
      : 'No Record';
    const isLoggedIn = walletLoggedIn.get(opening.agentName) ?? true;
    const flags = deriveWalletFlags(isLoggedIn, computedStatus);
    const priorityEntry = statusData[opening.agentName.toUpperCase()] ?? DEFAULT_PRIORITY_ENTRY;
    // Every wallet carries its own limit, never pooled with the shop's
    // other wallets — Company Balance/SDP no longer factor in at all.
    // Daily Limit is the Balance Limit upload's own real per-wallet "DP
    // Limit" cell — no staff override, not editable, per explicit
    // instruction it must always be exactly what the file says. Only
    // Disconnected forces 0 — Disable, DP + WD/DP Only/WD Only/Top Up
    // Acc., Wallet With Issue, Account Problem, Daily/Monthly Limit
    // Reach all keep showing their real DP Limit.
    const dailyLimit = flags.walletStatus === 'Disconnected' ? 0 : (dpLimits.get(opening.agentName) ?? 0);
    const availableLimit = Math.max(dailyLimit - totalDP, 0);
    return {
      _id: index,
      key: opening.agentName,
      shopName: opening.agentName,
      brand: resolveBrand(brandGroups.get(opening.agentName) ?? [], opening.agentName, { brandPriority: BRAND_PRIORITY, brandCodes: BRAND_CODES, validateComputedBrand: true }),
      walletType: walletTypesByShop.get(opening.agentName) ?? '−',
      leader: opening.leader,
      dailyLimit,
      availableLimit,
      sdpDisplay,
      deposit: flags.deposit,
      withdrawal: flags.withdrawal,
      schedule: deriveScheduleFromGroup(brandGroups.get(opening.agentName)?.[0] ?? ''),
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
export const SM_WS_SORT_KEYS: readonly string[] = Object.values(COLUMN_IDS);
export const SM_WS_CONFIG: WsConfig<WalletStatusRow> = {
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
      case 'sdp': return row.sdpDisplay === '−' ? -Infinity : parseNumber(row.sdpDisplay);
      case 'deposit': return row.deposit;
      case 'withdrawal': return row.withdrawal;
      case 'schedule': return SCHEDULE_RANK[row.schedule];
      case 'walletStatus': return WALLET_STATUS_RANK[row.walletStatus] ?? Infinity;
      default: return row.availableLimit;
    }
  },
  displayText: (row, column) => getColumnDisplayText(row, column as ColumnKey),
  widthColumns: Object.values(COLUMN_IDS).filter((key) => key !== 'remarks' && key !== 'walletStatusAction'),
};
