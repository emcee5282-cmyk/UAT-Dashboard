// Agent app → Missing PIN status for the logged-in leader account:
// { hasPin, unlocked, triesLeft, lockCount, lockedUntil, now }. Never the hash.
import { NextRequest, NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { getAgentScope } from '@/app/lib/auth/agentScope';
import { getPinStatus } from '@/app/lib/services/missingPinService';

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  if (!getAgentScope(auth.session)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return NextResponse.json(await getPinStatus(auth.session), { headers: { 'Cache-Control': 'no-store' } });
}
