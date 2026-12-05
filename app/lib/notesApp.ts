// The "Notes" Android app (android/) is a WebView that appends
// "NotesApp/<version>" to its User-Agent. The site uses it for two things:
// the Notes-branded login page, and the app's shorter session limits
// (APP_SESSION_* in app/lib/auth/session.ts, chosen at login only).
// Client-safe (no imports).
export function isNotesAppUserAgent(userAgent: string | null | undefined): boolean {
  return !!userAgent && /\bNotesApp\/\d/.test(userAgent);
}

// Where a page sends the user when the server says their session is gone
// (an API call answered 401 mid-use).
export const SESSION_EXPIRED_LOGIN_URL = '/login?expired=1';

export function redirectIfSessionExpired(res: Response): Response {
  if (res.status === 401 && typeof window !== 'undefined') window.location.replace(SESSION_EXPIRED_LOGIN_URL);
  return res;
}
