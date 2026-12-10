// Agent app → enter the Missing PIN. POST { pin } (body only).
// 200 = this session unlocked · 401 { error:'wrong_pin', triesLeft }
// · 423 { error:'locked', lockedUntil, lockCount } (checked BEFORE the PIN)
// · 404 { error:'no_pin' } (reset by an admin → create a new one).
import { NextRequest, NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { getAgentScope } from '@/app/lib/auth/agentScope';
import { logAudit, requestMeta } from '@/app/lib/auth/audit';
import { isPinShape } from '@/app/lib/missingPin';
import { verifyPin } from '@/app/lib/services/missingPinService';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function POST(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  const { session } = auth;
  if (!getAgentScope(session)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = (await request.json().catch(() => null)) as { pin?: unknown } | null;
  const pin = body?.pin;
  if (!isPinShape(pin)) return NextResponse.json({ error: 'invalid_pin' }, { status: 400, headers: NO_STORE });

  const meta = requestMeta(request);
  const audit = (event: 'missing_pin_unlocked' | 'missing_pin_wrong' | 'missing_pin_locked', details?: Record<string, unknown>) =>
    logAudit({ event, actorUserId: session.userId, targetUserId: session.userId, meta, details });

  const r = await verifyPin(session, pin);
  if (r.kind === 'ok') {
    await audit('missing_pin_unlocked');
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  }
  if (r.kind === 'no_pin') return NextResponse.json({ error: 'no_pin' }, { status: 404, headers: NO_STORE });
  if (r.kind === 'wrong') {
    await audit('missing_pin_wrong', { triesLeft: r.triesLeft });
    return NextResponse.json({ error: 'wrong_pin', triesLeft: r.triesLeft }, { status: 401, headers: NO_STORE });
  }
  if (r.justLocked) await audit('missing_pin_locked', { lockCount: r.lockCount, lockedUntil: r.lockedUntil.toISOString() });
  return NextResponse.json(
    { error: 'locked', lockedUntil: r.lockedUntil.toISOString(), lockCount: r.lockCount, now: new Date().toISOString() },
    { status: 423, headers: NO_STORE }
  );
}
