import { NextRequest, NextResponse } from 'next/server';
import { verifyCredentials } from '@/app/lib/auth/credentials';
import {
  APP_SESSION_ABSOLUTE_MS,
  APP_SESSION_IDLE_MS,
  createSession,
  isNotesAppUserAgent,
  revokeSessionToken,
  revokeUserSessions,
  sessionCookieOptions,
  verifySessionToken,
  SESSION_COOKIE_NAME,
} from '@/app/lib/auth/session';
import { IP_BLOCKED_MESSAGE, ipExempt, staffIpAllowed, visitorIp } from '@/app/lib/auth/ipAccess';
import { logAudit, requestMeta } from '@/app/lib/auth/audit';
import { homePathFor } from '@/app/lib/auth/permissions';

const GENERIC_ERROR = 'Invalid username or password.';

export async function POST(request: NextRequest) {
  let body: { username?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!username || !password) {
    return NextResponse.json({ error: 'Username and password are required.' }, { status: 400 });
  }
  if (username.length > 100 || password.length > 200) {
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 401 });
  }

  const meta = requestMeta(request);
  // The real visitor IP for the audit trail (nginx sets X-Real-IP).
  meta.ip = visitorIp(request) ?? meta.ip;
  const user = await verifyCredentials(username, password, meta);
  if (!user) {
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 401 });
  }

  // Logins from the Notes Android app get its shorter limits (1h hard,
  // 5 min idle); everyone else the site defaults (12h / 2h).
  const fromApp = isNotesAppUserAgent(request.headers.get('user-agent'));
  const { token, maxAge } = await createSession(
    user.id,
    meta,
    fromApp ? { absoluteMs: APP_SESSION_ABSOLUTE_MS, idleMs: APP_SESSION_IDLE_MS } : {}
  );
  // Landing page = first page this role can view (role permissions live in the DB).
  const fresh = await verifySessionToken(token);

  // Office-IP rule (app/lib/auth/ipAccess.ts): staff/admin only from the
  // office IPs; leaders (agent app) from anywhere. Checked with the role's
  // live permissions, so the just-made session is revoked if refused.
  if (!ipExempt(fresh?.permissions) && !staffIpAllowed(request)) {
    await revokeSessionToken(token, 'ip');
    return NextResponse.json({ error: IP_BLOCKED_MESSAGE, code: 'ip_blocked' }, { status: 403 });
  }
  // One device per account: this login ends every other live session of
  // the user (after the IP check, so a refused login never kicks anyone).
  // Those devices land on "Logged out: signed in on another device."
  if (fresh) await revokeUserSessions(user.id, 'other_device', fresh.sessionId);
  await logAudit({ event: 'login_success', actorUserId: user.id, targetUserId: user.id, meta });

  const redirectTo = user.mustChangePassword ? '/change-password' : homePathFor(fresh?.permissions);
  const response = NextResponse.json({ ok: true, role: user.role, mustChangePassword: user.mustChangePassword, redirectTo });
  response.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions(maxAge));
  return response;
}
