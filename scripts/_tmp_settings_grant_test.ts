import { eq, inArray, or } from 'drizzle-orm';
import { getDb } from '../app/lib/db/client';
import { users, roles, sessions, authAuditLog } from '../app/lib/db/schema';
import { createSession } from '../app/lib/auth/session';

const B = 'http://localhost:3000';
const UA = 'settings-grant-test';
const H = (t: string, json = false) => ({ Cookie: `dashboard_session=${t}`, Origin: B, ...(json ? { 'Content-Type': 'application/json' } : {}) });
const SETTINGS = ['settings.manage', 'users.manage', 'roles.manage', 'tickets.leaderView', 'sandbox.view'];
let fails = 0;
const check = (label: string, ok: boolean, info: unknown = '') => {
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${info !== '' ? `  [${info}]` : ''}`);
};

async function main() {
  const db = getDb();
  const admin = (await createSession(1, { ip: null, userAgent: UA })).token;
  const roleIds: number[] = [];
  const userIds: number[] = [];
  try {
    // 1. Roles API accepts the 5 Settings permissions now
    let r = await fetch(`${B}/api/admin/roles`, { method: 'POST', headers: H(admin, true), body: JSON.stringify({ name: 'ZZ Settings Test', description: '', permissions: SETTINGS }) });
    let j = await r.json();
    check('Admin creates a role with all 5 Settings permissions', r.ok, `${r.status} ${j.error ?? ''}`);
    const [role] = await db.select().from(roles).where(eq(roles.name, 'ZZ Settings Test'));
    roleIds.push(role.id);
    await fetch(`${B}/api/admin/roles`, { method: 'POST', headers: H(admin, true), body: JSON.stringify({ name: 'ZZ Nothing Test', description: '', permissions: [] }) });
    const [none] = await db.select().from(roles).where(eq(roles.name, 'ZZ Nothing Test'));
    roleIds.push(none.id);
    j = await (await fetch(`${B}/api/admin/roles`, { headers: H(admin) })).json();
    const saved = j.roles.find((x: { id: number }) => x.id === role.id);
    check('role reloads with exactly those 5', JSON.stringify([...saved.permissions].sort()) === JSON.stringify([...SETTINGS].sort()), saved.permissions.join(','));
    r = await fetch(`${B}/api/admin/roles`, { method: 'POST', headers: H(admin, true), body: JSON.stringify({ name: 'ZZ Bad', permissions: ['admin.unlisted'] }) });
    check('internal admin.unlisted key still rejected', r.status === 400, r.status);

    // 2. One user on each role
    for (const [username, key] of [['zz.settings', role.key], ['zz.nothing', none.key]] as const) {
      r = await fetch(`${B}/api/admin/users`, { method: 'POST', headers: H(admin, true), body: JSON.stringify({ username, name: username, role: key }) });
      j = await r.json();
      userIds.push(j.userId);
    }
    await db.update(users).set({ mustChangePassword: false }).where(inArray(users.id, userIds));
    const s = (await createSession(userIds[0], { ip: null, userAgent: UA })).token;
    const n = (await createSession(userIds[1], { ip: null, userAgent: UA })).token;

    // 3. Pages
    for (const [path, label] of [['/settings', 'Settings'], ['/admin/users', 'Users'], ['/tickets', 'Leader ticket view'], ['/mockup', 'Demo page']]) {
      const a = await fetch(`${B}${path}`, { headers: H(s), redirect: 'manual' });
      const b = await fetch(`${B}${path}`, { headers: H(n), redirect: 'manual' });
      check(`${label} ${path}: granted=200, not granted=redirect`, a.status === 200 && b.status === 307, `${a.status}/${b.status}`);
    }
    const un = await fetch(`${B}/zz-unlisted-page`, { headers: H(s), redirect: 'manual' });
    const unA = await fetch(`${B}/zz-unlisted-page`, { headers: H(admin), redirect: 'manual' });
    check('unlisted page: granted role still redirected, Admin gets through (404)', un.status === 307 && unA.status === 404, `${un.status}/${unA.status}`);

    // 4. APIs
    for (const path of ['/api/configurations/transfer-queue-settings', '/api/admin/users', '/api/admin/roles']) {
      const a = await fetch(`${B}${path}`, { headers: H(s) });
      const b = await fetch(`${B}${path}`, { headers: H(n) });
      check(`GET ${path}: granted=200, not granted=403`, a.status === 200 && b.status === 403, `${a.status}/${b.status}`);
    }

    // 5. Admin-account protection for a non-Admin holding users.manage
    j = await (await fetch(`${B}/api/admin/users`, { headers: H(s) })).json();
    check('role dropdown hides Admin from a non-Admin', !j.roles.some((x: { key: string }) => x.key === 'admin'), j.roles.map((x: { key: string }) => x.key).join(','));
    j = await (await fetch(`${B}/api/admin/users`, { headers: H(admin) })).json();
    check('role dropdown still shows Admin to an Admin', j.roles.some((x: { key: string }) => x.key === 'admin'));
    r = await fetch(`${B}/api/admin/users`, { method: 'POST', headers: H(s, true), body: JSON.stringify({ username: 'zz.sneaky', name: 'x', role: 'admin' }) });
    check('non-Admin cannot create an Admin', r.status === 403, `${r.status} ${(await r.json()).error}`);
    for (const action of ['reset_password', 'deactivate', 'unlock']) {
      r = await fetch(`${B}/api/admin/users/1`, { method: 'PATCH', headers: H(s, true), body: JSON.stringify({ action }) });
      check(`non-Admin cannot ${action} the Admin account`, r.status === 403, r.status);
    }
    r = await fetch(`${B}/api/admin/users/${userIds[1]}`, { method: 'PATCH', headers: H(s, true), body: JSON.stringify({ action: 'update', name: 'zz.nothing', role: 'admin' }) });
    check('non-Admin cannot promote someone to Admin', r.status === 403, r.status);
    r = await fetch(`${B}/api/admin/users/${userIds[1]}`, { method: 'PATCH', headers: H(s, true), body: JSON.stringify({ action: 'update', name: 'zz.nothing renamed', role: none.key }) });
    check('non-Admin can still edit a non-Admin user', r.ok, r.status);
    const [adminRole] = await db.select().from(roles).where(eq(roles.key, 'admin'));
    r = await fetch(`${B}/api/admin/roles/${adminRole.id}`, { method: 'PATCH', headers: H(s, true), body: JSON.stringify({ name: 'Admin', permissions: [] }) });
    check('roles.manage holder still cannot edit the locked Admin role', r.status === 403, r.status);
    const [adminRow] = await db.select().from(users).where(eq(users.id, 1));
    check('Admin account untouched', adminRow.status === 'active' && adminRow.role === 'admin', `${adminRow.status}/${adminRow.role}`);
  } finally {
    // Remove exactly what this run created, by id.
    if (roleIds.length) await db.delete(roles).where(inArray(roles.id, roleIds));
    if (userIds.length) {
      await db.delete(sessions).where(inArray(sessions.userId, userIds));
      await db.delete(authAuditLog).where(or(inArray(authAuditLog.targetUserId, userIds), inArray(authAuditLog.actorUserId, userIds)));
      await db.delete(users).where(inArray(users.id, userIds));
    }
    await db.delete(sessions).where(eq(sessions.userAgent, UA));
    const left = await db.select({ id: roles.id }).from(roles).where(inArray(roles.name, ['ZZ Settings Test', 'ZZ Nothing Test', 'ZZ Bad']));
    console.log(`cleanup: removed ${userIds.length} users, ${roleIds.length} roles; leftover test roles: ${left.length}`);
    console.log(fails ? `${fails} FAILED` : 'ALL PASS');
    process.exit(0);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
