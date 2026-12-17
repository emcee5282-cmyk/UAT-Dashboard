// Agent app → first-time Missing PIN. POST { pin } (body only, never a URL).
// 200 + session unlocked · 400 weak_pin / invalid_pin · 409 pin_exists.
// The confirm step is checked on the phone; the weak rule is re-checked here.
import { NextRequest, NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { getAgentScope } from '@/app/lib/auth/agentScope';
import { logAudit, requestMeta } from '@/app/lib/auth/audit';
import { isPinShape, isWeakPin } from '@/app/lib/missingPin';
import { setPin } from '@/app/lib/services/missingPinService';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function POST(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  if (!getAgentScope(session)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = (await request.json().catch(() => null)) as { pin?: unknown } | null;
  const pin = body?.pin;
  if (!isPinShape(pin)) return NextResponse.json({ error: 'invalid_pin' }, { status: 400, headers: NO_STORE });
  if (isWeakPin(pin)) return NextResponse.json({ error: 'weak_pin' }, { status: 400, headers: NO_STORE });

  if (!(await setPin(session, pin))) return NextResponse.json({ error: 'pin_exists' }, { status: 409, headers: NO_STORE });
  await logAudit({ event: 'missing_pin_set', actorUserId: session.userId, targetUserId: session.userId, meta: requestMeta(request) });
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
