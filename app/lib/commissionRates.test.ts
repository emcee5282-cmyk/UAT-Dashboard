// Run: npx tsx --test app/lib/commissionRates.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RateBook, groupCodeOf, parseRate, resolveAgentRate, resolveTlRate, shopCodeOf, walletOf, type RateLevel, type RateRow, type WalletCode } from './commissionRates';

let nextId = 1;
function row(level: RateLevel, key: string, eff: string, dp: number | null, wd: number | null, extra: Partial<RateRow> = {}): RateRow {
  const id = nextId++;
  return {
    id,
    level,
    targetKey: key,
    wallet: null,
    dpRate: dp,
    wdRate: wd,
    tlRate: null,
    effectiveFrom: eff,
    note: null,
    createdBy: 'tester',
    createdAt: new Date(Date.UTC(2026, 10, 1, 0, 0, id)).toISOString(), // later id = later save
    ...extra,
  };
}
const w = (wallet: WalletCode) => ({ wallet });

const GENTEL007 = { shop: 'GENTEL007', group: 'GENTEL', leader: 'ONEMEN' };
const GENTEL001 = { shop: 'GENTEL001', group: 'GENTEL', leader: 'ONEMEN' };
const T = '2026-11-11';

test('inheritance order: shop → group → leader', () => {
  const leader = [row('leader', 'ONEMEN', '2026-10-01', 0.38, 0.28)];
  assert.equal(resolveAgentRate(new RateBook(leader), GENTEL007, T)?.level, 'leader');

  const withGroup = [...leader, row('group', 'GENTEL', '2026-10-01', 0.42, 0.32)];
  assert.equal(resolveAgentRate(new RateBook(withGroup), GENTEL007, T)?.dp, 0.42);

  const withShop = [...withGroup, row('shop', 'GENTEL007', '2026-10-01', 0.45, 0.3)];
  const book = new RateBook(withShop);
  assert.deepEqual(resolveAgentRate(book, GENTEL007, T), { dp: 0.45, wd: 0.3, level: 'shop', key: 'GENTEL007', wallet: null });
  // a sibling shop without its own rate follows the group
  assert.equal(resolveAgentRate(book, GENTEL001, T)?.dp, 0.42);
  // keys are case-insensitive
  assert.equal(resolveAgentRate(book, { shop: 'gentel007', group: 'gentel', leader: 'onemen' }, T)?.dp, 0.45);
});

test('no line default: nothing set → null', () => {
  assert.equal(resolveAgentRate(new RateBook([]), GENTEL007, T), null);
  assert.equal(resolveAgentRate(new RateBook([row('leader', 'TEAMB', '2026-10-01', 0.4, 0.3)]), GENTEL007, T), null);
});

test('null row = follow the level above (from its effective date on)', () => {
  const rows = [row('leader', 'ONEMEN', '2026-08-01', 0.4, 0.3), row('shop', 'GENTEL007', '2026-10-01', 0.45, 0.3), row('shop', 'GENTEL007', '2026-11-05', null, null)];
  const book = new RateBook(rows);
  assert.equal(resolveAgentRate(book, GENTEL007, '2026-11-04')?.dp, 0.45);
  assert.equal(resolveAgentRate(book, GENTEL007, '2026-11-05')?.level, 'leader');
});

test('wallet rates: each level checks its wallet rate before its all-wallet rate', () => {
  const rows = [
    row('leader', 'ONEMEN', '2026-10-01', 0.4, 0.3),
    row('leader', 'ONEMEN', '2026-10-01', 0.5, 0.35, w('NG')),
    row('group', 'GENTEL', '2026-10-01', 0.42, 0.32),
    row('shop', 'GENTEL007', '2026-10-01', 0.47, 0.33, w('BK')),
  ];
  const book = new RateBook(rows);
  // BK: the shop's own BK rate
  assert.deepEqual(resolveAgentRate(book, GENTEL007, T, 'BK'), { dp: 0.47, wd: 0.33, level: 'shop', key: 'GENTEL007', wallet: 'BK' });
  // NG: shop has no NG / all-wallet rate → group's all-wallet rate wins over the leader's NG rate
  assert.equal(resolveAgentRate(book, GENTEL007, T, 'NG')?.dp, 0.42);
  // no wallet given → all-wallet chain only
  assert.equal(resolveAgentRate(book, GENTEL007, T)?.dp, 0.42);
  // GENTEL001 RK → group 0.42; a shop under a leader-only chain gets the leader's NG rate
  assert.equal(resolveAgentRate(book, GENTEL001, T, 'RK')?.dp, 0.42);
  assert.deepEqual(resolveAgentRate(book, { shop: 'OMX001', group: 'OMX', leader: 'ONEMEN' }, T, 'NG'), { dp: 0.5, wd: 0.35, level: 'leader', key: 'ONEMEN', wallet: 'NG' });
  assert.equal(resolveAgentRate(book, { shop: 'OMX001', group: 'OMX', leader: 'ONEMEN' }, T, 'UP')?.dp, 0.4);
  assert.deepEqual(book.ownWallets('leader', 'ONEMEN', T).map((x) => x.wallet), ['NG']);
});

test('a cleared wallet rate falls back to the same level\'s all-wallet rate', () => {
  const rows = [
    row('shop', 'GENTEL007', '2026-10-01', 0.45, 0.3),
    row('shop', 'GENTEL007', '2026-10-01', 0.5, 0.3, w('NG')),
    row('shop', 'GENTEL007', '2026-11-01', null, null, w('NG')),
  ];
  const book = new RateBook(rows);
  assert.equal(resolveAgentRate(book, GENTEL007, '2026-10-15', 'NG')?.dp, 0.5);
  assert.equal(resolveAgentRate(book, GENTEL007, T, 'NG')?.dp, 0.45);
});

test('scheduled rows: old rate before the effective date, new rate on/after', () => {
  const rows = [row('leader', 'ONEMEN', '2026-10-01', 0.4, 0.3), row('leader', 'ONEMEN', '2026-11-15', 0.45, 0.3)];
  const book = new RateBook(rows);
  assert.equal(resolveAgentRate(book, GENTEL007, T)?.dp, 0.4);
  assert.equal(resolveAgentRate(book, GENTEL007, '2026-11-14')?.dp, 0.4);
  assert.equal(resolveAgentRate(book, GENTEL007, '2026-11-15')?.dp, 0.45);
  assert.deepEqual(book.scheduled('leader', 'ONEMEN', T).map((r) => r.effectiveFrom), ['2026-11-15']);
});

test('backdated rows: a later save dated earlier changes the past days', () => {
  const rows = [row('leader', 'ONEMEN', '2026-08-01', 0.4, 0.3), row('leader', 'ONEMEN', '2026-11-01', 0.35, 0.25)];
  const book = new RateBook(rows);
  assert.equal(resolveAgentRate(book, GENTEL007, '2026-10-31')?.dp, 0.4);
  assert.equal(resolveAgentRate(book, GENTEL007, '2026-11-01')?.dp, 0.35);
});

test('same effective date: the newest save wins (created_at tie-break)', () => {
  const first = row('shop', 'GENTEL007', '2026-11-01', 0.45, 0.3);
  const second = row('shop', 'GENTEL007', '2026-11-01', null, null);
  const book = new RateBook([row('leader', 'ONEMEN', '2026-08-01', 0.4, 0.3), second, first]); // input order doesn't matter
  assert.equal(resolveAgentRate(book, GENTEL007, T)?.level, 'leader');
});

test('getTlRate: leader all-wallet rows only, never inherited, null when not set', () => {
  const rows = [
    row('leader', 'ONEMEN', '2026-10-01', 0.4, 0.3, { tlRate: 0.1 }),
    row('leader', 'ONEMEN', '2026-10-05', 0.5, 0.3, { wallet: 'NG', tlRate: 0.9 }), // wallet row: TL ignored
    row('leader', 'TEAMB', '2026-10-01', 0.35, 0.25),
  ];
  const book = new RateBook(rows);
  assert.equal(resolveTlRate(book, 'ONEMEN', T), 0.1);
  assert.equal(resolveTlRate(book, 'ONEMEN', '2026-09-30'), null);
  assert.equal(resolveTlRate(book, 'TEAMB', T), null);
  assert.equal(resolveTlRate(book, 'NOBODY', T), null);
});

test('TL survives an agent-rate removal on the same leader row', () => {
  const rows = [
    row('leader', 'ONEMEN', '2026-10-01', 0.38, 0.28, { tlRate: 0.1 }),
    row('leader', 'ONEMEN', T, null, null, { tlRate: 0.1 }),
  ];
  const book = new RateBook(rows);
  assert.equal(resolveAgentRate(book, GENTEL007, T), null);
  assert.equal(resolveTlRate(book, 'ONEMEN', T), 0.1);
});

test('shop / group / wallet codes from Balance shop names', () => {
  assert.equal(shopCodeOf('N-M2AG-J3-AGATE001-BK'), 'AGATE001');
  assert.equal(shopCodeOf('n-m2ag-j3-agate001-ng'), 'AGATE001');
  assert.equal(groupCodeOf('AGATE001'), 'AGATE');
  assert.equal(walletOf('N-M2AG-J3-AGATE001-BK'), 'BK');
  assert.equal(walletOf('N-B1PS2-AIK013-Rk'), 'RK');
  assert.equal(walletOf('AVENT001NG'), 'NG');
  assert.equal(walletOf('GENTEL007'), null);
});

test('parseRate', () => {
  assert.equal(parseRate('', 'DP'), null);
  assert.equal(parseRate('0.45', 'DP'), 0.45);
  assert.equal(parseRate(0, 'DP'), 0);
  assert.throws(() => parseRate('-1', 'DP'));
  assert.throws(() => parseRate('abc', 'DP'));
  assert.throws(() => parseRate('0.12345', 'DP'));
  assert.throws(() => parseRate('101', 'DP'));
});
