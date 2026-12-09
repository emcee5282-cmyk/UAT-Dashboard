import { NextRequest, NextResponse } from 'next/server';
import { and, eq, isNull } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { announcements } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';

// DELETE → soft delete: gone from every leader's bell, kept on record.
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(request, ['announcements.send']);
  if (auth instanceof NextResponse) return auth;
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const [row] = await getDb()
    .update(announcements)
    .set({ deletedAt: new Date(), deletedBy: auth.session.userId })
    .where(and(eq(announcements.id, id), isNull(announcements.deletedAt)))
    .returning({ id: announcements.id });
  if (!row) return NextResponse.json({ error: 'Already deleted.' }, { status: 404 });
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
