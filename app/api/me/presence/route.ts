import { NextRequest, NextResponse } from 'next/server';
import { getRequestSession } from '@/app/lib/auth/guard';
import { touchPresence } from '@/app/lib/presence';

// Presence heartbeat for the signed-in user (app/components/PresenceHeartbeat.tsx).
// Open to every role (only ever touches session.userId), listed in
// SELF_API_PATHS. The client sends it as a background request, so it does
// NOT count toward the session's idle timeout — an untouched open tab still
// logs out after 2 hours, and the heartbeat stops at the first 401.
export async function POST(request: NextRequest) {
  const session = await getRequestSession(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  await touchPresence(session.userId);
  return new NextResponse(null, { status: 204 });
}
