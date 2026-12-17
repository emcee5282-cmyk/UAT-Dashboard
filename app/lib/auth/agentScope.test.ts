// Run: npx tsx --test app/lib/auth/agentScope.test.ts
// Pure rules of the sub agent scope (no DB). The end-to-end "can't read
// another family through the API" proof is subAgentScope.integration.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterByScope, getAgentScope, shopInScope, subAgentScope } from './agentScope';
import { effectivePermissions, ALL_PERMISSIONS } from './permissions';
import { cleanFamilies, familiesOf, getShopGroup } from '@/app/lib/shopFamily';

// Same examples as the Agent Report's getShopGroup tests.
const GROUPS: [string, string][] = [
  ['BJ001', 'BJ'],
  ['BJ002', 'BJ'],
  ['CALAMARI009', 'CALAMARI'],
  ['N-M1AG-M4-SOUR003-NG', 'SOUR'],
  ['N-M1PS1-DORRY060-BK', 'DORRY'],
  ['AVENT001NG', 'AVENT'],
  ['N-K1PS1-DREAM016E-NG', 'DREAM'],
];
for (const [shop, group] of GROUPS) test(`family(${shop}) = ${group}`, () => assert.equal(getShopGroup(shop).group, group));

test('family is an exact match, not starts-with (BJ ≠ BJX)', () => {
  const scope = { leaderId: 1, families: ['BJ'] };
  assert.equal(shopInScope(scope, 'BJ001'), true);
  assert.equal(shopInScope(scope, 'BJX001'), false);
  assert.equal(shopInScope(scope, 'N-M1PS1-BJ007-NG'), true);
  assert.equal(shopInScope(scope, 'KX001'), false);
});

test('leader account: whole pool; sub agent: own families; others: nothing', () => {
  assert.deepEqual(getAgentScope({ role: 'leader', leaderId: 5 }), { leaderId: 5, families: null });
  assert.equal(getAgentScope({ role: 'ops', leaderId: null }), null);
  const agent = { role: 'agent', leaderId: null, agentScope: subAgentScope(5, ['bj', ' kx ']) };
  assert.deepEqual(getAgentScope(agent), { leaderId: 5, families: ['BJ', 'KX'] });
  // a sub agent is never given the leader pool, even if leaderId were set
  assert.equal(getAgentScope({ role: 'agent', leaderId: 5, agentScope: null }), null);
  // no families or no parent = no access at all
  assert.equal(subAgentScope(5, []), null);
  assert.equal(subAgentScope(null, ['BJ']), null);
});

test('filterByScope keeps only the family shops (totals are summed from these)', () => {
  const rows = [
    { code: 'BJ001', bal: 100 },
    { code: 'BJ002', bal: 50 },
    { code: 'KX001', bal: 999 },
  ];
  const mine = filterByScope({ leaderId: 1, families: ['BJ'] }, rows, (r) => r.code);
  assert.deepEqual(mine.map((r) => r.code), ['BJ001', 'BJ002']);
  assert.equal(mine.reduce((s, r) => s + r.bal, 0), 150);
  assert.equal(filterByScope({ leaderId: 1, families: null }, rows, (r) => r.code).length, 3);
});

test('Agent role is pinned to the agent app (no Settings / admin permission, whatever is stored)', () => {
  assert.deepEqual(effectivePermissions('agent', [...ALL_PERMISSIONS]), ['tickets.raise']);
});

test('family helpers for the Users & Roles picker', () => {
  assert.deepEqual(cleanFamilies([' bj', 'BJ', 'kx', 3, '']), ['BJ', 'KX']);
  assert.deepEqual(familiesOf(['BJ001', 'BJ002', 'N-M1PS1-KX003-NG']), [
    { family: 'BJ', shops: 2 },
    { family: 'KX', shops: 1 },
  ]);
});
