import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { announcementReads, announcements } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { ANNOUNCEMENT_LIST_LIMIT, type LeaderAnnouncementDto } from '@/app/lib/announcements';

// Agent app bell: staff announcements (the only notifications leaders get).
//   GET → { items: LeaderAnnouncementDto[], unread }  newest first; read = this account opened it
// Who sent it is never returned to leaders.
export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request, ['tickets.raise']);
  if (auth instanceof NextResponse) return auth;
  const uid = auth.session.userId;
  const rows = await getDb()
    .select({
      id: announcements.id,
      title: announcements.title,
      body: announcements.body,
      createdAt: announcements.createdAt,
      read: sql<boolean>`${announcementReads.userId} IS NOT NULL`,
    })
    .from(announcements)
    .leftJoin(announcementReads, and(eq(announcementReads.announcementId, announcements.id), eq(announcementReads.userId, uid)))
    .where(isNull(announcements.deletedAt))
    .orderBy(desc(announcements.id))
    .limit(ANNOUNCEMENT_LIST_LIMIT);
  const items: LeaderAnnouncementDto[] = rows.map((r) => ({ id: r.id, title: r.title, body: r.body, createdAt: r.createdAt.toISOString(), read: !!r.read }));
  return NextResponse.json({ items, unread: items.filter((i) => !i.read).length }, { headers: { 'Cache-Control': 'no-store' } });
}
