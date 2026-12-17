import { NextRequest, NextResponse } from 'next/server';
import { desc, eq, isNull } from 'drizzle-orm';
import { getDb } from '@/app/lib/db/client';
import { announcements, users } from '@/app/lib/db/schema';
import { authorizeApi } from '@/app/lib/auth/guard';
import { ANNOUNCEMENT_LIST_LIMIT, cleanAnnouncement, type StaffAnnouncementDto } from '@/app/lib/announcements';

// Staff → leader announcements (announcements.send; Admin always). The agent
// app bell shows these only.
//   GET  → { items: StaffAnnouncementDto[] }   newest first, deleted ones left out
//   POST { title, message } → { item }          goes to every leader account
const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(request: NextRequest) {
  const auth = await authorizeApi(request, ['announcements.send']);
  if (auth instanceof NextResponse) return auth;
  const rows = await getDb()
    .select({ id: announcements.id, title: announcements.title, body: announcements.body, createdAt: announcements.createdAt, name: users.name, username: users.username })
    .from(announcements)
    .innerJoin(users, eq(users.id, announcements.createdBy))
    .where(isNull(announcements.deletedAt))
    .orderBy(desc(announcements.id))
    .limit(ANNOUNCEMENT_LIST_LIMIT);
  const items: StaffAnnouncementDto[] = rows.map((r) => ({ id: r.id, title: r.title, body: r.body, createdAt: r.createdAt.toISOString(), createdByName: r.name || r.username }));
  return NextResponse.json({ items }, { headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  const auth = await authorizeApi(request, ['announcements.send']);
  if (auth instanceof NextResponse) return auth;
  let body: { title?: unknown; message?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  const clean = cleanAnnouncement(body.title, body.message);
  if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 });
  const db = getDb();
  const [row] = await db.insert(announcements).values({ title: clean.title, body: clean.body, createdBy: auth.session.userId }).returning();
  const [me] = await db.select({ name: users.name, username: users.username }).from(users).where(eq(users.id, auth.session.userId));
  const item: StaffAnnouncementDto = { id: row.id, title: row.title, body: row.body, createdAt: row.createdAt.toISOString(), createdByName: me?.name || me?.username || '' };
  return NextResponse.json({ item }, { status: 201, headers: NO_STORE });
}
