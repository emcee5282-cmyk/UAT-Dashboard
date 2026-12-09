// Why a login ended, shown on /login as one short line. Client-safe.
//
// Stored on the session row when it ends (sessions.revoked_reason, migration
// 0064). The proxy turns it into a short code in the URL —
// /login?expired=<code> — and API 401s carry the same code in the
// x-session-ended header so agent-app polls can send it on. The code, not
// the stored text, decides the message, so nothing from the URL is ever
// shown as typed.
//
// Codes: idle5m / idle2h · limit1h / limit12h · away (Notes app back after
// >5 min, set by the Android app itself) · pw · admin · off · device (same
// account logged in elsewhere — one device per account) · 1 (unknown:
// old sessions, or a reason we don't name).

export type EndReason = 'idle' | 'limit' | 'logout' | 'password' | 'admin_reset' | 'deactivated' | 'ip' | 'other_device';

export const SESSION_ENDED_HEADER = 'x-session-ended';
export const SESSION_EXPIRED_MESSAGE = 'Session expired. Please log in again.';

// 5 min → "5m", 2 hrs → "2h". Whole hours use h, anything else minutes.
function dur(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60000));
  return min % 60 === 0 ? `${min / 60}h` : `${min}m`;
}

export function logoutCode(reason: string | null | undefined, idleMs: number, sessionMs: number): string {
  switch (reason) {
    case 'idle':
      return `idle${dur(idleMs)}`;
    case 'limit':
      return `limit${dur(sessionMs)}`;
    case 'password':
      return 'pw';
    case 'admin_reset':
      return 'admin';
    case 'deactivated':
      return 'off';
    case 'other_device':
      return 'device';
    default:
      return '1';
  }
}

// null = not a "you were logged out" visit (no ?expired at all).
export function logoutMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  const m = /^(idle|limit)(\d{1,4})(m|h)$/.exec(code);
  if (m) {
    const n = Number(m[2]);
    if (m[1] === 'idle') return `Logged out: inactive ${n} ${m[3] === 'm' ? 'min' : n === 1 ? 'hr' : 'hrs'}.`;
    return `Logged out: ${n}-${m[3] === 'm' ? 'min' : 'hr'} limit reached.`;
  }
  switch (code) {
    case 'away':
      return 'Logged out: app left over 5 min.';
    case 'pw':
      return 'Logged out: password changed.';
    case 'admin':
      return 'Logged out: reset by admin.';
    case 'off':
      return 'Logged out: account deactivated.';
    case 'device':
      return 'Logged out: signed in on another device.';
    default:
      return SESSION_EXPIRED_MESSAGE;
  }
}
