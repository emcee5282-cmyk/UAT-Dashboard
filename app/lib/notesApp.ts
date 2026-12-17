// The "Notes" Android app (android/) is a WebView that appends
// "NotesApp/<version>" to its User-Agent. The site uses it for two things:
// the Notes-branded login page, and the app's shorter session limits
// (APP_SESSION_* in app/lib/auth/session.ts, chosen at login only).
// Client-safe (no server imports).
import { SESSION_ENDED_HEADER } from './auth/logoutReason';

export function isNotesAppUserAgent(userAgent: string | null | undefined): boolean {
  return !!userAgent && /\bNotesApp\/\d/.test(userAgent);
}

// Where a page sends the user when the server says their session is gone
// (an API call answered 401 mid-use). The proxy's x-session-ended header
// says why (app/lib/auth/logoutReason.ts); '1' = generic message.
export const SESSION_EXPIRED_LOGIN_URL = '/login?expired=1';

export function redirectIfSessionExpired(res: Response): Response {
  if (res.status === 401 && typeof window !== 'undefined') {
    const code = res.headers.get(SESSION_ENDED_HEADER);
    window.location.replace(code && /^[a-z0-9]{1,12}$/.test(code) ? `/login?expired=${code}` : SESSION_EXPIRED_LOGIN_URL);
  }
  return res;
}
