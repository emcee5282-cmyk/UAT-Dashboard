// Run: npx tsx --env-file=.env.local --test app/api/auth/login/audit.test.ts
//
// Real login + failed login through the login route against the LOCAL
// database, checking each writes an auth_audit_log row. Guards against the
// schema drifting from the table (a stray column made every audit insert
// fail silently — logAudit swallows errors so logins keep working).
// Refuses to run against anything but localhost. Creates one throwaway
// user and removes it (and its sessions/audit rows) afterwards.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { eq, inArray, or } from 'drizzle-orm';
import { POST } from './route';
import { closeDb, getDb } from '@/app/lib/db/client';
import { authAuditLog, sessions, users } from '@/app/lib/db/schema';
import { hashPassword } from '@/app/lib/auth/password';

const dbUrl = process.env.DATABASE_URL ?? '';
const isLocal = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(dbUrl);

const username = `audit-test-${randomBytes(4).toString('hex')}`;
const password = `pw-${randomBytes(8).toString('hex')}`;
let userId = 0;
const auditErrors: string[] = [];
const origError = console.error;

function loginRequest(pw: string): NextRequest {
  return new NextRequest('http://localhost:3000/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'audit-test' },
    body: JSON.stringify({ username, password: pw }),
  });
}

async function auditRows(event: string) {
  return getDb()
    .select()
    .from(authAuditLog)
    .where(eq(authAuditLog.event, event))
    .then((rows) => rows.filter((r) => r.targetUserId === userId));
}

before(async () => {
  assert.ok(isLocal, 'DATABASE_URL must point at localhost — this test writes rows.');
  console.error = (...args: unknown[]) => {
    if (String(args[0]).includes('[auth audit]')) auditErrors.push(args.map(String).join(' '));
    origError(...args);
  };
  // A leader: allowed from any IP, so the office-IP rule doesn't interfere.
  const [u] = await getDb()
    .insert(users)
    .values({ username, passwordHash: await hashPassword(password), role: 'leader', name: 'Audit test' })
    .returning({ id: users.id });
  userId = u.id;
});

after(async () => {
  console.error = origError;
  if (userId) {
    const db = getDb();
    await db.delete(authAuditLog).where(or(eq(authAuditLog.targetUserId, userId), eq(authAuditLog.actorUserId, userId)));
    await db.delete(sessions).where(inArray(sessions.userId, [userId]));
    await db.delete(users).where(eq(users.id, userId));
  }
  await closeDb();
});

test('a wrong password writes a login_failed audit row', async () => {
  const res = await POST(loginRequest('definitely-wrong'));
  assert.equal(res.status, 401);
  const rows = await auditRows('login_failed');
  assert.equal(rows.length, 1, 'expected one login_failed row');
  assert.equal(rows[0].usernameAttempted, username);
  assert.deepEqual(rows[0].details, { reason: 'wrong_password', attempt: 1 });
  assert.deepEqual(auditErrors, []);
});

test('a correct password logs in and writes a login_success audit row', async () => {
  const res = await POST(loginRequest(password));
  assert.equal(res.status, 200);
  const rows = await auditRows('login_success');
  assert.equal(rows.length, 1, 'expected one login_success row');
  assert.equal(rows[0].actorUserId, userId);
  assert.equal(rows[0].userAgent, 'audit-test');
  assert.deepEqual(auditErrors, []);
});
