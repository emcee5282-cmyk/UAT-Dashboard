// Agent app → "I Agree". POST (no body needed) accepts the version that is
// active ON THE SERVER right now — a version number sent by the client is
// ignored. Idempotent (ON CONFLICT DO NOTHING). → { version } (null when
// nothing is published).
import { NextRequest, NextResponse } from 'next/server';
import { authorizeApi } from '@/app/lib/auth/guard';
import { logAudit, requestMeta } from '@/app/lib/auth/audit';
import { acceptActive } from '@/app/lib/services/tncService';

export async function POST(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  const { version, inserted } = await acceptActive(auth.session.userId);
  if (inserted) {
    await logAudit({ event: 'tnc_accepted', actorUserId: auth.session.userId, targetUserId: auth.session.userId, meta: requestMeta(request), details: { version } });
  }
  return NextResponse.json({ version });
}
