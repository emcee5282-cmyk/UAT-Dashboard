// Run: npx tsx --env-file=.env.local --test app/lib/tnc.integration.test.ts
//
// Terms & conditions through the REAL route handlers, against the LOCAL
// database: publish makes a new version and deactivates the old one; accept
// is idempotent; the Balance API is blocked (403 tnc_required) until the
// account accepts the active version; the NEW badge state follows the server.
// Refuses to run against anything but localhost. Creates its own leader +
// accounts; afterwards removes exactly those rows and the versions it
// published, and puts the previous active version / draft back as they were.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { eq, inArray, notInArray } from 'drizzle-orm';
import { closeDb, getDb } from '@/app/lib/db/client';
import { authAuditLog, leaders, sessions, tncAcceptances, tncVersions, users } from '@/app/lib/db/schema';
import { GET as adminGet, PUT as adminSaveDraft } from '@/app/api/admin/tnc/route';
import { POST as adminPublish } from '@/app/api/admin/tnc/publish/route';
import { GET as leaderTnc } from '@/app/api/leader/tnc/route';
import { POST as leaderAccept } from '@/app/api/leader/tnc/accept/route';
import { GET as leaderBalances } from '@/app/api/leader/balances/route';
import { TNC_REQUIRED } from '@/app/lib/tnc';

const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(process.env.DATABASE_URL ?? '');
const tag = randomBytes(3).toString('hex');

const ids = { leader: 0, admin: 0, agent: 0 };
const tokens = { admin: '', agent: '' };
let snapshot: (typeof tncVersions.$inferSelect)[] = [];

const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const req = (path: string, token: string, init?: { method?: string; body?: unknown }) =>
  new NextRequest(`http://localhost:3000${path}`, {
    method: init?.method ?? 'GET',
    headers: { cookie: `dashboard_session=${token}`, 'content-type': 'application/json' },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });

async function loginAs(userId: number): Promise<string> {
  const token = randomBytes(24).toString('hex');
  await getDb()
    .insert(sessions)
    .values({ userId, tokenHash: hash(token), lastActiveAt: new Date(), expiresAt: new Date(Date.now() + 3600_000), userAgent: 'tnc-test' });
  return token;
}

before(async () => {
  assert.ok(isLocal, 'DATABASE_URL must point at localhost — this test writes rows.');
  const db = getDb();
  snapshot = await db.select().from(tncVersions);
  const [l] = await db.insert(leaders).values({ name: `TNC TEST ${tag}` }).returning({ id: leaders.id });
  ids.leader = l.id;
  const pw = 'x'.repeat(60); // never used: sessions are inserted directly
  const [a] = await db.insert(users).values({ username: `tnc-admin-${tag}`, passwordHash: pw, role: 'admin', name: 'TNC admin test' }).returning({ id: users.id });
  const [g] = await db.insert(users).values({ username: `tnc-agent-${tag}`, passwordHash: pw, role: 'leader', name: 'TNC agent test', leaderId: l.id }).returning({ id: users.id });
  ids.admin = a.id;
  ids.agent = g.id;
  tokens.admin = await loginAs(ids.admin);
  tokens.agent = await loginAs(ids.agent);
});

after(async () => {
  const db = getDb();
  const keep = snapshot.map((r) => r.id);
  const userIds = [ids.admin, ids.agent].filter(Boolean);
  // Versions this test published (+ its draft), then the previous state back.
  await db.delete(tncVersions).where(keep.length ? notInArray(tncVersions.id, keep) : undefined);
  for (const r of snapshot) {
    const [still] = await db.select({ id: tncVersions.id }).from(tncVersions).where(eq(tncVersions.id, r.id));
    if (still) await db.update(tncVersions).set({ content: r.content, active: r.active, createdBy: r.createdBy, createdAt: r.createdAt }).where(eq(tncVersions.id, r.id));
    else await db.insert(tncVersions).values(r); // the draft, removed by publish
  }
  if (userIds.length) {
    await db.delete(tncAcceptances).where(inArray(tncAcceptances.userId, userIds));
    await db.delete(authAuditLog).where(inArray(authAuditLog.actorUserId, userIds)); // tnc_published / tnc_accepted rows of the test accounts
    await db.delete(sessions).where(inArray(sessions.userId, userIds));
    await db.delete(users).where(inArray(users.id, userIds));
  }
  if (ids.leader) await db.delete(leaders).where(eq(leaders.id, ids.leader));
  await closeDb();
});

// Every publish sends Bangla + What's new too (required from version 2 on).
async function publish(content: string): Promise<number> {
  const body = { content, contentBn: `বাংলা ${content}`, summary: `New: ${content}`, summaryBn: `নতুন: ${content}` };
  const res = await adminPublish(req('/api/admin/tnc/publish', tokens.admin, { method: 'POST', body }));
  assert.equal(res.status, 200);
  return ((await res.json()) as { version: number }).version;
}
const agentTnc = async () =>
  (await (await leaderTnc(req('/api/leader/tnc', tokens.agent))).json()) as { version: number | null; accepted: boolean; contentBn: string | null; summary: string | null; summaryBn: string | null };

test('agents cannot use the admin API', async () => {
  const res = await adminGet(req('/api/admin/tnc', tokens.agent));
  assert.equal(res.status, 403);
});

test('save draft keeps the active version; publish creates N+1 and deactivates the old one', async () => {
  const before = (await (await adminGet(req('/api/admin/tnc', tokens.admin))).json()) as { active: { version: number } | null };
  const saved = await adminSaveDraft(req('/api/admin/tnc', tokens.admin, { method: 'PUT', body: { content: `draft ${tag}` } }));
  assert.equal(saved.status, 200);
  const afterDraft = (await (await adminGet(req('/api/admin/tnc', tokens.admin))).json()) as { active: { version: number } | null; draft: { content: string } | null };
  assert.equal(afterDraft.active?.version ?? null, before.active?.version ?? null, 'a draft never changes the active version');
  assert.equal(afterDraft.draft?.content, `draft ${tag}`);

  const v1 = await publish(`Terms ${tag} **one**`);
  const v2 = await publish(`Terms ${tag} ==two==`);
  assert.equal(v2, v1 + 1);
  const rows = await getDb().select().from(tncVersions).where(inArray(tncVersions.version, [v1, v2]));
  assert.equal(rows.find((r) => r.version === v1)?.active, false, 'old version deactivated');
  assert.equal(rows.find((r) => r.version === v2)?.active, true, 'new version active');
  assert.equal(rows.find((r) => r.version === v1)?.content, `Terms ${tag} **one**`, 'published text unchanged');
  const active = await getDb().select({ id: tncVersions.id }).from(tncVersions).where(eq(tncVersions.active, true));
  assert.equal(active.length, 1, 'exactly one active version');
  const after = (await (await adminGet(req('/api/admin/tnc', tokens.admin))).json()) as { draft: unknown };
  assert.equal(after.draft, null, 'publish removes the draft');
});

test('publish refuses missing English, Bangla or (from version 2) What\'s new', async () => {
  const send = async (body: object) => (await adminPublish(req('/api/admin/tnc/publish', tokens.admin, { method: 'POST', body }))).status;
  assert.equal(await send({ content: '  \n ', contentBn: 'x', summary: 'x', summaryBn: 'x' }), 400);
  assert.equal(await send({ content: 'x', contentBn: '', summary: 'x', summaryBn: 'x' }), 400);
  assert.equal(await send({ content: 'x', contentBn: 'x', summary: '', summaryBn: 'x' }), 400); // a version is active by now
  assert.equal(await send({ content: 'x', contentBn: 'x', summary: 'x', summaryBn: ' ' }), 400);
});

test('Balance is blocked until accepted; accept is idempotent; badge follows the server', async () => {
  const blocked = await leaderBalances(req('/api/leader/balances', tokens.agent));
  assert.equal(blocked.status, 403);
  assert.equal(((await blocked.json()) as { error: string }).error, TNC_REQUIRED);
  assert.equal((await agentTnc()).accepted, false, 'NEW badge shown');

  const a1 = await leaderAccept(req('/api/leader/tnc/accept', tokens.agent, { method: 'POST' }));
  const a2 = await leaderAccept(req('/api/leader/tnc/accept', tokens.agent, { method: 'POST' }));
  assert.equal(a1.status, 200);
  assert.equal(a2.status, 200);
  const rows = await getDb().select().from(tncAcceptances).where(eq(tncAcceptances.userId, ids.agent));
  assert.equal(rows.length, 1, 'one acceptance row however many times it is sent');

  assert.equal((await agentTnc()).accepted, true, 'NEW badge gone');
  const open = await leaderBalances(req('/api/leader/balances', tokens.agent));
  assert.equal(open.status, 200);

  // A new version asks again.
  const v3 = await publish(`Terms ${tag} three`);
  const again = await agentTnc();
  assert.equal(again.version, v3);
  assert.equal(again.contentBn, `বাংলা Terms ${tag} three`);
  assert.equal(again.summary, `New: Terms ${tag} three`);
  assert.equal(again.summaryBn, `নতুন: Terms ${tag} three`);
  assert.equal(again.accepted, false);
  assert.equal((await leaderBalances(req('/api/leader/balances', tokens.agent))).status, 403);
});
