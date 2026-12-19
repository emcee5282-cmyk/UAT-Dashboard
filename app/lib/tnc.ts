// Terms & conditions — rules shared by server and pages (no DB here).
// Agents (every agent-app account: leaders and sub agents) must accept the
// ACTIVE version: until then the account dropdown shows NEW, and the Balance
// data API answers 403 {"error":"tnc_required"} so the Balance page shows the
// blocking sheet. No version published yet = nothing to accept.
// The admin writes the text in English AND Bangla, plus a short "What's new"
// note (EN + BN) from version 2 on; agents see the language of their app.
import { TNC_MAX_LENGTH } from './tncFormat';

export const TNC_REQUIRED = 'tnc_required';
export const TNC_SUMMARY_MAX = 2000;

// The four texts the admin writes (draft + publish body).
export type TncFields = { content: string; contentBn: string; summary: string; summaryBn: string };
export const EMPTY_TNC_FIELDS: TncFields = { content: '', contentBn: '', summary: '', summaryBn: '' };

// What GET /api/leader/tnc returns.
export type AgentTnc = {
  version: number | null; // active version, null = none published
  content: string;
  contentBn: string | null; // null = only English (shown for both languages)
  summary: string | null; // "What's new" (EN); null = none
  summaryBn: string | null;
  publishedAt: string | null;
  accepted: boolean; // this account accepted the active version
};

// Text for the app language; Bangla falls back to English when missing.
export function tncTextFor(t: Pick<AgentTnc, 'content' | 'contentBn' | 'summary' | 'summaryBn'>, lang: 'en' | 'bn') {
  const bn = lang === 'bn';
  return {
    content: (bn && t.contentBn?.trim() ? t.contentBn : t.content) ?? '',
    summary: (bn && t.summaryBn?.trim() ? t.summaryBn : t.summary)?.trim() || null,
  };
}

// Reads the admin body; anything not a string becomes ''.
export function readTncFields(body: unknown): TncFields {
  const b = (body ?? {}) as Record<string, unknown>;
  const s = (k: string) => (typeof b[k] === 'string' ? (b[k] as string) : '');
  return { content: s('content'), contentBn: s('contentBn'), summary: s('summary'), summaryBn: s('summaryBn') };
}

// Save draft: only length limits (a draft may be half done).
export function draftError(f: TncFields): string | null {
  if (f.content.length > TNC_MAX_LENGTH || f.contentBn.length > TNC_MAX_LENGTH) return `Terms text: at most ${TNC_MAX_LENGTH} characters.`;
  if (f.summary.length > TNC_SUMMARY_MAX || f.summaryBn.length > TNC_SUMMARY_MAX) return `What's new: at most ${TNC_SUMMARY_MAX} characters.`;
  return null;
}

// Publish: English + Bangla text required; "What's new" EN + BN required when
// a version is already published (agents need to know what changed).
export function publishError(f: TncFields, hasActive: boolean): string | null {
  if (!f.content.trim()) return 'English terms text is required.';
  if (!f.contentBn.trim()) return 'Bangla terms text is required.';
  if (hasActive && !f.summary.trim()) return "What's new (English) is required.";
  if (hasActive && !f.summaryBn.trim()) return "What's new (Bangla) is required.";
  return draftError(f);
}

// NEW badge + Balance gate: only when there is an active version this account hasn't accepted.
export function needsTncAccept(activeVersion: number | null, acceptedVersions: readonly number[]): boolean {
  return activeVersion != null && !acceptedVersions.includes(activeVersion);
}

// "I Agree" unlocks once the text is scrolled to (within a few px of) the
// bottom — or right away when it all fits without scrolling.
export function scrolledToBottom(el: { scrollTop: number; clientHeight: number; scrollHeight: number }, slack = 8): boolean {
  return el.scrollTop + el.clientHeight >= el.scrollHeight - slack;
}
