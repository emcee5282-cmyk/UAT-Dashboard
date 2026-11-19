// Run: npx tsx --test app/lib/agentReport.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareShopNames, getShopGroup, groupShops, dedupeLeaders, shopBaseName } from './agentReport';

const EXAMPLES: [string, string][] = [
  ['BJ001', 'BJ'],
  ['BJ002', 'BJ'],
  ['LOKO002', 'LOKO'],
  ['LOKO003', 'LOKO'],
  ['YUJI020', 'YUJI'],
  ['CALAMARI009', 'CALAMARI'],
  ['N-M1AG-M4-SOUR003-NG', 'SOUR'],
  ['U-B2AG-M4-PRUNE003-BK', 'PRUNE'],
  ['U-M1AG-T2-SHANKS025-NG', 'SHANKS'],
  ['N-B5AG-D2-KAIDO006-BK', 'KAIDO'],
  ['N-M1AG-R6-KOGORO001-BK', 'KOGORO'],
  ['N-M1AG-R6-KOGORO001-NG', 'KOGORO'],
  // glued wallet code / sub-shop letter join their family
  ['AVENT001NG', 'AVENT'],
  ['DIAMOND013BK', 'DIAMOND'],
  ['TARRASQUE020BK', 'TARRASQUE'],
  ['EGYPT012NG', 'EGYPT'],
  ['N-K1PS1-DREAM016E-NG', 'DREAM'],
  ['D-M1BD-DELTA001A-NG', 'DELTA'],
];

for (const [shop, group] of EXAMPLES) {
  test(`getShopGroup(${shop}) = ${group}`, () => {
    assert.deepEqual(getShopGroup(shop), { group, matched: true });
  });
}

test('getShopGroup trims and uppercases', () => {
  assert.deepEqual(getShopGroup('  bj001 '), { group: 'BJ', matched: true });
});

test('getShopGroup with no letters+digits segment → its own group (the whole name)', () => {
  assert.deepEqual(getShopGroup('NOSHOPCODE'), { group: 'NOSHOPCODE', matched: false });
});

test('groupShops sorts groups and shops A–Z', () => {
  assert.deepEqual(groupShops(['LOKO003', 'BJ002', 'LOKO002', 'BJ001']), [
    { group: 'BJ', shops: ['BJ001', 'BJ002'] },
    { group: 'LOKO', shops: ['LOKO002', 'LOKO003'] },
  ]);
});

test('dedupeLeaders merges case variants under the most-used spelling', () => {
  const r = dedupeLeaders(['MR LEE', 'Mr Lee', 'MR LEE', ' ', 'ARIF']);
  assert.deepEqual(r.leaders.sort(), ['ARIF', 'MR LEE']);
  assert.equal(r.skippedEmpty, 1);
  assert.deepEqual(r.mergedSets, [['MR LEE', 'Mr Lee']]);
});

test('shopBaseName drops the wallet, keeps the shop code', () => {
  const cases: [string, string][] = [
    ['N-M2AG-J3-AGATE001-BK', 'AGATE001'],
    ['N-M2AG-J3-AGATE001-NG', 'AGATE001'],
    ['N-M2AG-J3-AGATE003-BK', 'AGATE003'],
    ['AVENT001NG', 'AVENT001'],
    ['BJ001', 'BJ001'],
    ['N-K1PS1-DREAM016E-NG', 'DREAM016E'],
    ['SOMESHOP', 'SOMESHOP'],
  ];
  for (const [shop, base] of cases) assert.equal(shopBaseName(shop), base, shop);
});

test('compareShopNames sorts by shop code, then full name', () => {
  const shops = ['N-B1PS2-AIK012-UP', 'N-B1PS2-AIK013-RK', 'N-M2PS1-AIK001-UP', 'N-M2PS1-AIK001-BK', 'N-M2PS1-AIK002-NG'];
  assert.deepEqual([...shops].sort(compareShopNames), [
    'N-M2PS1-AIK001-BK',
    'N-M2PS1-AIK001-UP',
    'N-M2PS1-AIK002-NG',
    'N-B1PS2-AIK012-UP',
    'N-B1PS2-AIK013-RK',
  ]);
  assert.ok(compareShopNames('Aff Jar', 'mr lee') < 0); // plain names: A–Z, case-insensitive
});
