// Agent app → Missing: rules shared by the API routes and the page
// (client-safe, no imports). Server is the authority on every rule; the page
// uses the same constants only to render.

// Answer window, counted from the moment the sender posted the case.
export const MISSING_ANSWER_WINDOW_MS = 2 * 60 * 60 * 1000;

// No Response / History are kept on the leader's list for this long
// (open cases are always listed — they are at most 2 hours old).
export const MISSING_HISTORY_DAYS = 30;

// Not Received reasons and what each one needs from the leader.
// 'ref' = Correct Reference box (required), 'txt' = Remark box (required).
export const MISSING_REASONS = [
  { label: 'No Statement / No SMS', need: null },
  { label: 'Incorrect Reference', need: 'ref' },
  { label: 'Others', need: 'txt' },
] as const;

export const MISSING_TEXT_MAX = 300;

export type MissingMethod = 'cashout' | 'sendmoney';
export type MissingKind = 'missing' | 'video';
export type MissingAnswerStatus = 'received' | 'not_received';

// One case as the leader API sends it.
export type MissingCaseDto = {
  id: number;
  shopName: string;
  reference: string;
  amount: number;
  method: MissingMethod;
  kind: MissingKind;
  proofUrl: string;
  createdAt: string; // ISO
  answer: {
    status: MissingAnswerStatus;
    reason: string;
    correctReference: string;
    remark: string;
    answeredAt: string; // ISO
    answeredBy: string; // username of the account that answered ('' if unknown)
  } | null;
};
