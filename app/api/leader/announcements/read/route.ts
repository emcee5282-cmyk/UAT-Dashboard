import { NextRequest, NextResponse } from 'next/server';
import { and, inArray, isNull } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { announcementReads, announcements } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';

// POST { ids: number[] } or { all: true } → marks them read for THIS account.
// Re-marking is a no-op (ON CONFLICT DO NOTHING).
export async function POST(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  let body: { ids?: unknown; all?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  const db = getDb();
  let ids: number[];
  if (body.all === true) {
    ids = (await db.select({ id: announcements.id }).from(announcements).where(isNull(announcements.deletedAt))).map((r) => r.id);
  } else if (Array.isArray(body.ids) && body.ids.length <= 200 && body.ids.every((x) => Number.isInteger(x) && x > 0)) {
    ids = body.ids as number[];
    if (ids.length) ids = (await db.select({ id: announcements.id }).from(announcements).where(and(inArray(announcements.id, ids), isNull(announcements.deletedAt)))).map((r) => r.id);
  } else {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  if (ids.length) {
    await db
      .insert(announcementReads)
      .values(ids.map((id) => ({ announcementId: id, userId: auth.session.userId })))
      .onConflictDoNothing();
  }
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
