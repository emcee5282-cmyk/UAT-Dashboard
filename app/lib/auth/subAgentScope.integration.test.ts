// Run: npx tsx --env-file=.env.local --test app/lib/auth/subAgentScope.integration.test.ts
//
// Proves through the REAL route handlers, against the LOCAL database, that a
// sub agent (role 'agent', families ['BJ']) cannot read or use a shop of
// another family of the same parent leader — even when it calls the API
// directly with that shop's known id. Refuses to run against anything but
// localhost. Creates its own leader / shops / accounts / cases and removes
// exactly those rows afterwards.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { eq, inArray } from 'drizzle-orm';
import { closeDb, getDb } from '@/app/lib/db/client';
import { agents, leaders, missingCases, missingPins, sessions, ticketMessages, ticketReads, tickets, users } from '@/app/lib/db/schema';
import { GET as searchAgents } from '@/app/api/agents/search/route';
import { GET as leaderBalances } from '@/app/api/leader/balances/route';
import { GET as missingList } from '@/app/api/leader/missing/route';
import { GET as missingCounts } from '@/app/api/leader/missing/counts/route';
import { POST as answerMissing } from '@/app/api/leader/missing/[id]/answer/route';
import { POST as createTicket } from '@/app/api/tickets/route';
import { GET as adminUsers } from '@/app/api/admin/users/route';

const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(process.env.DATABASE_URL ?? '');
const tag = randomBytes(3).toString('hex').toUpperCase();
// Family names are letters only: make them unique per run.
const famOwn = `SAT${tag.replace(/\d/g, 'Q')}`;
const famOther = `SAO${tag.replace(/\d/g, 'Q')}`;

const ids = { leader: 0, ownShops: [] as number[], otherShop: 0, subUser: 0, leaderUser: 0, ownCase: 0, otherCase: 0, tickets: [] as number[], extraUsers: [] as number[] };
const tokens = { sub: '', leader: '' };

const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const req = (path: string, token: string, init?: { method?: string; body?: unknown }) =>
  new NextRequest(`http://localhost:3000${path}`, {
    method: init?.method ?? 'GET',
    headers: { cookie: `dashboard_session=${token}`, 'content-type': 'application/json' },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
const params = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });

async function loginAs(userId: number): Promise<string> {
  const token = randomBytes(24).toString('hex');
  await getDb()
    .insert(sessions)
    .values({ userId, tokenHash: hash(token), lastActiveAt: new Date(), expiresAt: new Date(Date.now() + 3600_000), userAgent: 'subagent-scope-test', missingUnlockedAt: new Date() });
  return token;
}

before(async () => {
  assert.ok(isLocal, 'DATABASE_URL must point at localhost — this test writes rows.');
  const db = getDb();
  const [l] = await db.insert(leaders).values({ name: `SUBAGENT TEST ${tag}` }).returning({ id: leaders.id });
  ids.leader = l.id;
  const shops = await db
    .insert(agents)
    .values([
      { product: 'cashout', agentCode: `${famOwn}001`, leaderId: l.id },
      { product: 'sendmoney', agentCode: `N-M1PS1-${famOwn}002-NG`, leaderId: l.id },
      { product: 'cashout', agentCode: `${famOther}001`, leaderId: l.id },
    ])
    .returning({ id: agents.id, code: agents.agentCode });
  ids.ownShops = shops.filter((s) => s.code.includes(famOwn)).map((s) => s.id);
  ids.otherShop = shops.find((s) => s.code.startsWith(famOther))!.id;

  const pw = 'x'.repeat(60); // never used: sessions are inserted directly
  const [sub] = await db
    .insert(users)
    .values({ username: `subagent-test-${tag.toLowerCase()}`, passwordHash: pw, role: 'agent', name: 'Sub agent test', leaderId: l.id, agentFamilies: [famOwn] })
    .returning({ id: users.id });
  const [lead] = await db
    .insert(users)
    .values({ username: `subagent-lead-${tag.toLowerCase()}`, passwordHash: pw, role: 'leader', name: 'Leader test', leaderId: l.id })
    .returning({ id: users.id });
  ids.subUser = sub.id;
  ids.leaderUser = lead.id;

  const cases = await db
    .insert(missingCases)
    .values([
      { leaderId: l.id, shopName: `${famOwn}001`, reference: `SAT-OWN-${tag}`, amount: '100', method: 'cashout', kind: 'missing', proofUrl: 'https://example.com/a.jpg' },
      { leaderId: l.id, shopName: `${famOther}001`, reference: `SAT-OTH-${tag}`, amount: '200', method: 'cashout', kind: 'missing', proofUrl: 'https://example.com/b.jpg' },
    ])
    .returning({ id: missingCases.id, ref: missingCases.reference });
  ids.ownCase = cases.find((c) => c.ref.startsWith('SAT-OWN'))!.id;
  ids.otherCase = cases.find((c) => c.ref.startsWith('SAT-OTH'))!.id;

  // Missing needs a PIN on the account + an unlocked session (loginAs stamps that).
  await db.insert(missingPins).values([{ userId: ids.subUser, pinHash: pw }, { userId: ids.leaderUser, pinHash: pw }]);
  tokens.sub = await loginAs(ids.subUser);
  tokens.leader = await loginAs(ids.leaderUser);
});

after(async () => {
  const db = getDb();
  if (ids.tickets.length) {
    await db.delete(ticketReads).where(inArray(ticketReads.ticketId, ids.tickets));
    await db.delete(ticketMessages).where(inArray(ticketMessages.ticketId, ids.tickets));
    await db.delete(tickets).where(inArray(tickets.id, ids.tickets));
  }
  if (ids.ownCase || ids.otherCase) await db.delete(missingCases).where(inArray(missingCases.id, [ids.ownCase, ids.otherCase].filter(Boolean)));
  const userIds = [ids.subUser, ids.leaderUser, ...ids.extraUsers].filter(Boolean);
  if (userIds.length) {
    await db.delete(missingPins).where(inArray(missingPins.userId, userIds));
    await db.delete(sessions).where(inArray(sessions.userId, userIds));
    await db.delete(users).where(inArray(users.id, userIds));
  }
  const shopIds = [...ids.ownShops, ids.otherShop].filter(Boolean);
  if (shopIds.length) await db.delete(agents).where(inArray(agents.id, shopIds));
  if (ids.leader) await db.delete(leaders).where(eq(leaders.id, ids.leader));
  await closeDb();
});

test('shop / Agent ID picker: sub agent gets only its family; the parent leader gets all', async () => {
  const sub = await (await searchAgents(req('/api/agents/search', tokens.sub))).json();
  assert.deepEqual(sub.agents.map((a: { id: number }) => a.id).sort(), [...ids.ownShops].sort());
  const lead = await (await searchAgents(req('/api/agents/search', tokens.leader))).json();
  assert.equal(lead.agents.length, 3);
  // even searching for the other family by name returns nothing
  const q = await (await searchAgents(req(`/api/agents/search?q=${famOther}`, tokens.sub))).json();
  assert.deepEqual(q.agents, []);
});

test('ticket create: a known other-family shop id is refused (403); own family is allowed', async () => {
  const refused = await createTicket(req('/api/tickets', tokens.sub, { method: 'POST', body: { title: 'shop_replacement', shopIds: [ids.otherShop] } }));
  assert.equal(refused.status, 403);
  const mixed = await createTicket(req('/api/tickets', tokens.sub, { method: 'POST', body: { title: 'shop_replacement', shopIds: [ids.ownShops[0], ids.otherShop] } }));
  assert.equal(mixed.status, 403);
  const concern = await createTicket(req('/api/tickets', tokens.sub, { method: 'POST', body: { title: 'agent_concern', issueType: 'Others', agentIds: [ids.otherShop] } }));
  assert.equal(concern.status, 403);
  const ok = await createTicket(req('/api/tickets', tokens.sub, { method: 'POST', body: { title: 'shop_replacement', shopIds: [ids.ownShops[0]] } }));
  assert.equal(ok.status, 200);
  ids.tickets.push((await ok.json()).ticket.id);
});

test('balance: no other-family shop in the rows or the total', async () => {
  const res = await leaderBalances(req('/api/leader/balances', tokens.sub));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.rows.every((r: { agentId: number }) => ids.ownShops.includes(r.agentId)), 'only own-family shops');
  assert.ok(!body.rows.some((r: { agentId: number }) => r.agentId === ids.otherShop));
});

test('Missing: list, counts and answer never reach the other family', async () => {
  const list = await (await missingList(req('/api/leader/missing', tokens.sub))).json();
  const refs = list.cases.map((c: { reference: string }) => c.reference);
  assert.ok(refs.includes(`SAT-OWN-${tag}`));
  assert.ok(!refs.includes(`SAT-OTH-${tag}`));

  const counts = await (await missingCounts(req(`/api/leader/missing/counts?since=${Math.min(ids.ownCase, ids.otherCase) - 1}`, tokens.sub))).json();
  assert.equal(counts.newCount, 1);

  // answering the other family's case by its known id: "not found", and it stays unanswered
  const res = await answerMissing(req(`/api/leader/missing/${ids.otherCase}/answer`, tokens.sub, { method: 'POST', body: { status: 'received' } }), params(ids.otherCase));
  assert.equal(res.status, 404);
  const [row] = await getDb().select({ s: missingCases.answerStatus }).from(missingCases).where(eq(missingCases.id, ids.otherCase));
  assert.equal(row.s, null);

  // the parent leader still sees both
  const lead = await (await missingList(req('/api/leader/missing', tokens.leader))).json();
  assert.equal(lead.cases.filter((c: { reference: string }) => c.reference.endsWith(tag)).length, 2);
});

test('staff / settings endpoints refuse a sub agent', async () => {
  const res = await adminUsers(req('/api/admin/users', tokens.sub));
  assert.equal(res.status, 403);
});

test('a sub agent with no families sees nothing (fails closed)', async () => {
  await getDb().update(users).set({ agentFamilies: [] }).where(eq(users.id, ids.subUser));
  const res = await searchAgents(req('/api/agents/search', tokens.sub));
  assert.equal(res.status, 403);
  await getDb().update(users).set({ agentFamilies: [famOwn] }).where(eq(users.id, ids.subUser));
});

// With REAL local balance figures: a temporary sub agent on an existing
// leader that has several families sees exactly that family's rows, and its
// total is their sum — nothing from the leader's other families.
test('balance with real figures: rows and total = one family only', async () => {
  const db = getDb();
  const [busy] = await db.execute<{ leader_id: number }>(
    // a leader with shops in the Balance data (agent_wallets) — the busiest one
    (await import('drizzle-orm')).sql`SELECT a.leader_id FROM agents a JOIN agent_wallets w ON w.agent_id = a.id WHERE a.leader_id IS NOT NULL GROUP BY a.leader_id ORDER BY count(*) DESC LIMIT 1`
  ).then((r) => r.rows);
  if (!busy) return; // empty local DB: nothing to compare
  const pw = 'x'.repeat(60);
  const [lead] = await db.insert(users).values({ username: `subagent-rl-${tag.toLowerCase()}`, passwordHash: pw, role: 'leader', leaderId: busy.leader_id }).returning({ id: users.id });
  ids.extraUsers.push(lead.id);
  const all = await (await leaderBalances(req('/api/leader/balances', await loginAs(lead.id)))).json();
  const { shopFamily } = await import('@/app/lib/shopFamily');
  const fams = [...new Set(all.rows.map((r: { agentCode: string }) => shopFamily(r.agentCode)))] as string[];
  assert.ok(fams.length >= 2, 'need a leader with 2+ families in the balance data');
  const fam = fams[0];

  const [sub] = await db.insert(users).values({ username: `subagent-rs-${tag.toLowerCase()}`, passwordHash: pw, role: 'agent', leaderId: busy.leader_id, agentFamilies: [fam] }).returning({ id: users.id });
  ids.extraUsers.push(sub.id);
  const mine = await (await leaderBalances(req('/api/leader/balances', await loginAs(sub.id)))).json();

  const expected = all.rows.filter((r: { agentCode: string }) => shopFamily(r.agentCode) === fam);
  assert.ok(mine.rows.length > 0 && mine.rows.length < all.rows.length);
  assert.deepEqual(mine.rows.map((r: { agentId: number }) => r.agentId).sort(), expected.map((r: { agentId: number }) => r.agentId).sort());
  const sum = expected.reduce((s: number, r: { companyBalance: number }) => s + r.companyBalance, 0);
  assert.ok(Math.abs(mine.total.companyBalance - sum) < 0.005, 'total = sum of the family shops only');
  assert.equal(mine.shopCount, expected.length);
});
