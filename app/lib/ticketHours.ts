// Ticket open hours (Settings → Agent App), PH time (Asia/Manila, UTC+8).
// Pure + client-safe: the server computes every status with this (never the
// phone's clock); Settings uses it for the row summaries and preview.
//
// A schedule = open days (0 Sun … 6 Sat) + one daily window + enabled.
//   open == close (e.g. 00:00–00:00) → open the whole day on selected days
//   open <  close (10:00–19:00)      → that window on selected days
//   open >  close (22:00–06:00)      → overnight: starts on a selected day,
//                                       runs into the next morning
//   enabled false                    → under maintenance now, no reopen time
// No saved schedule → DEFAULT_HOURS (every day, 24 hours).

export type HoursSchedule = { days: number[]; open: string; close: string; enabled: boolean };
export const DEFAULT_HOURS: HoursSchedule = { days: [0, 1, 2, 3, 4, 5, 6], open: '00:00', close: '00:00', enabled: true };
export const HOURS_TZ = 'Asia/Manila';

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// Display order: Mon first.
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const isHHMM = (s: string) => HHMM.test(s);
const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
const fromMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

// "19:00" → "7:00 PM"
export function time12(hhmm: string): string {
  const m = toMin(hhmm);
  const h = Math.floor(m / 60);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

// Weekday + minutes past midnight, in Manila.
export function manilaClock(now: Date): { dow: number; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: HOURS_TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return { dow: WEEKDAY_SHORT.indexOf(get('weekday')), minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

// Agents (Bangladesh) see every time in GMT+6 — the schedule itself is set
// in PH time; only what's shown to them is converted. Both zones are fixed
// offsets (no DST): Manila UTC+8, Dhaka UTC+6.
export const AGENT_TZ = 'Asia/Dhaka';
export const AGENT_TZ_LABEL = 'GMT+6';
const MANILA_OFFSET_MIN = 8 * 60;

// The real instant of Manila day (today + offset) at "HH:MM".
function manilaInstant(now: Date, dayOffset: number, hhmm: string): Date {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: HOURS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + dayOffset) + (toMin(hhmm) - MANILA_OFFSET_MIN) * 60_000);
}

// offset: 0 today, 1 tomorrow, … (Manila days); dow of that day; time
// "HH:MM" Manila; at = the real instant (ISO) — what agents get, shown in GMT+6.
export type NextOpen = { offset: number; dow: number; time: string; at: string };
export type HoursStatus =
  | { state: 'open'; closes: string | null; closesAt: string | null } // closes null = open the whole day ("24 hours")
  | { state: 'closed'; next: NextOpen | null }
  | { state: 'maintenance' }; // switched off — no reopen time

export function hoursStatus(s: HoursSchedule, now: Date): HoursStatus {
  if (!s.enabled) return { state: 'maintenance' };
  const days = new Set(s.days);
  const { dow, minutes: t } = manilaClock(now);
  const o = toMin(s.open);
  const c = toMin(s.close);
  const prev = (dow + 6) % 7;

  let open: boolean;
  let closes: string | null = null;
  if (o === c) {
    open = days.has(dow);
  } else if (o < c) {
    open = days.has(dow) && t >= o && t < c;
    closes = s.close;
  } else {
    open = (days.has(dow) && t >= o) || (days.has(prev) && t < c);
    closes = s.close;
  }
  if (open) {
    // Closing instant: today's close, or tomorrow's when that's already past
    // (overnight window opened yesterday evening closes this morning).
    let closesAt: string | null = null;
    if (closes) {
      const today = manilaInstant(now, 0, closes);
      closesAt = (today.getTime() > now.getTime() ? today : manilaInstant(now, 1, closes)).toISOString();
    }
    return { state: 'open', closes, closesAt };
  }

  // Next window start: the next selected day at the open time (today if
  // today's hasn't started yet). A whole-day schedule starts at 00:00.
  const start = o === c ? 0 : o;
  for (let k = 0; k <= 7; k++) {
    const d = (dow + k) % 7;
    if (!days.has(d)) continue;
    if (k === 0 && start <= t) continue;
    const time = fromMin(start);
    return { state: 'closed', next: { offset: k, dow: d, time, at: manilaInstant(now, k, time).toISOString() } };
  }
  return { state: 'closed', next: null };
}

/* ------------------------------------------------ agent-facing (GMT+6) */

// An instant as agents see it: day relative to their "now" (today /
// tomorrow / weekday, by Dhaka date), weekday (0 Sun … 6 Sat) and "8:00 AM".
export type AgentWhen = { rel: 'today' | 'tomorrow' | 'weekday'; dow: number; time: string };

export function agentWhen(atIso: string, now: Date): AgentWhen {
  const at = new Date(atIso);
  const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: AGENT_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const dayNum = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))) / 86_400_000;
  const diff = dayNum(ymd(at)) - dayNum(ymd(now));
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: AGENT_TZ, weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return {
    rel: diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : 'weekday',
    dow: WEEKDAY_SHORT.indexOf(get('weekday')),
    time: `${get('hour')}:${get('minute')} ${get('dayPeriod').toUpperCase()}`,
  };
}

// "Will open today, 8:00 AM" / "tomorrow" / "on Monday" — GMT+6.
export function reopenLabel(next: NextOpen, now: Date): string {
  const w = agentWhen(next.at, now);
  const when = w.rel === 'today' ? 'today' : w.rel === 'tomorrow' ? 'tomorrow' : `on ${WEEKDAY_LONG[w.dow]}`;
  return `Will open ${when}, ${w.time}`;
}

// What the API answers when a closed type is submitted (agent-facing, GMT+6).
export function closedMessage(st: Exclude<HoursStatus, { state: 'open' }>, now: Date): string {
  return st.state === 'closed' && st.next ? `Under maintenance · ${reopenLabel(st.next, now)}` : 'Under maintenance';
}

// Settings preview = exactly what agents see (GMT+6): "Open · closes 5:00 PM"
// / "Open · 24 hours" / the closed message.
export function previewLine(st: HoursStatus, now: Date): string {
  if (st.state === 'open') return st.closesAt ? `Open · closes ${agentWhen(st.closesAt, now).time}` : 'Open · 24 hours';
  return closedMessage(st, now);
}

// "Every day" / "Mon–Fri" / "Mon–Sat" / "Mon, Wed, Fri"
export function daysSummary(days: number[]): string {
  const set = new Set(days);
  if (set.size === 7) return 'Every day';
  const ordered = WEEK_ORDER.filter((d) => set.has(d));
  const key = ordered.join(',');
  if (key === '1,2,3,4,5') return 'Mon–Fri';
  if (key === '1,2,3,4,5,6') return 'Mon–Sat';
  return ordered.map((d) => WEEKDAY_SHORT[d]).join(', ') || 'No days';
}

// "24 hours" / "10:00 AM – 7:00 PM"
export function hoursSummary(s: Pick<HoursSchedule, 'open' | 'close'>): string {
  return s.open === s.close ? '24 hours' : `${time12(s.open)} – ${time12(s.close)}`;
}

// Save-time validation (same rule in Settings and the API).
export function validateSchedule(s: Partial<HoursSchedule>): string | null {
  if (!Array.isArray(s.days) || s.days.length === 0) return 'Select at least one day';
  if (s.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return 'Invalid day';
  if (!s.open || !isHHMM(s.open) || !s.close || !isHHMM(s.close)) return 'Enter open and close times';
  if (typeof s.enabled !== 'boolean') return 'Invalid enable value';
  return null;
}
