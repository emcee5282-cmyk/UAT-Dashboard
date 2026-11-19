// Run: npx tsx --test app/lib/agentReportMath.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBalances, summarize, grandTotal, combineDays, totalComm, commPct, type DayMovement } from './agentReportMath';
import { RateBook, applyCommissions, type RateRow } from './commissionRates';

const day = (date: string, v: Partial<DayMovement> = {}): DayMovement => ({
  date,
  deposit: 0,
  withdrawal: 0,
  internalIn: 0,
  internalOut: 0,
  settlement: 0,
  specialPayment: 0,
  adjustment: 0,
  sdpRefund: 0,
  dpComm: 0,
  wdComm: 0,
  tlComm: 0,
  dpBase: 0,
  wdBase: 0,
  tlBase: 0,
  ...v,
});

test('Excel case: 119,560.94 + 73,715 − 38,398 − 67,467.50 → both balances 87,410.44', () => {
  const [r] = runBalances(119560.94, [day('2026-10-01', { deposit: 73715, withdrawal: 38398, adjustment: -67467.5 })]);
  assert.equal(r.balanceWithoutComm, 87410.44);
  assert.equal(r.balanceWithComm, 87410.44);
});

test('movement uses every term with its sign (SDP REFUND lowers it); SDP is a total only', () => {
  const [r] = runBalances(1000, [
    day('2026-10-01', { deposit: 500, withdrawal: 200, internalIn: 50, internalOut: 30, settlement: 100, specialPayment: 20, adjustment: -10, sdpRefund: 7 }),
  ]);
  assert.equal(r.balanceWithoutComm, 1000 + 500 - 200 + 50 - 30 - 100 - 7 - 20 - 10);
});

test('balance with COMM adds DP + WD + TL COMM; balances run separately across days', () => {
  const rows = runBalances(100, [day('2026-10-01', { deposit: 10, dpComm: 1, wdComm: 2, tlComm: 3 }), day('2026-10-02', { withdrawal: 5, dpComm: 1 })]);
  assert.deepEqual(rows.map((r) => [r.balanceWithoutComm, r.balanceWithComm, r.totalComm]), [
    [110, 116, 6],
    [105, 112, 1],
  ]);
});

test('totalComm = dp + wd + add', () => {
  assert.equal(totalComm({ dpComm: 1.1, wdComm: 2.2, tlComm: 3.3 }), 6.6);
});

test('summarize: sums of days, balances = last day; no days → opening; nothing → null', () => {
  const t = summarize(100, [day('2026-10-02', { deposit: 5 }), day('2026-10-01', { deposit: 10, dpComm: 1 })]);
  assert.equal(t.deposit, 15);
  assert.equal(t.totalComm, 1);
  assert.equal(t.balanceWithoutComm, 115);
  assert.equal(t.balanceWithComm, 116);
  const opening = summarize(50, []);
  assert.equal(opening.deposit, null);
  assert.equal(opening.balanceWithComm, 50);
  assert.equal(summarize(null, []).balanceWithoutComm, null);
});

test('grandTotal sums rows, null when every row is null', () => {
  const g = grandTotal([summarize(100, [day('2026-10-01', { deposit: 10 })]), summarize(null, []), summarize(20, [])]);
  assert.equal(g.deposit, 10);
  assert.equal(g.balanceWithoutComm, 130);
  assert.equal(g.withdrawal, 0);
  assert.equal(grandTotal([summarize(null, [])]).deposit, null);
});

test('combineDays sums shops by date', () => {
  const c = combineDays([[day('2026-10-01', { deposit: 1 })], [day('2026-10-01', { deposit: 2 }), day('2026-10-02', { withdrawal: 3 })]]);
  assert.deepEqual(c.map((d) => [d.date, d.deposit, d.withdrawal]), [
    ['2026-10-01', 3, 0],
    ['2026-10-02', 0, 3],
  ]);
});

// --- TL COMM + % line ---
let rid = 1;
const rate = (level: RateRow['level'], targetKey: string, dp: number | null, wd: number | null, tl: number | null, effectiveFrom = '2026-01-01', wallet: RateRow['wallet'] = null): RateRow => ({
  id: rid++, level, targetKey, wallet, dpRate: dp, wdRate: wd, tlRate: tl, effectiveFrom, note: null, createdBy: 't', createdAt: `2026-01-01T00:00:${String(rid).padStart(2, '0')}Z`,
});

test('AIMAN-style: all rates 5%, TL 10% → 5.00% / 5.00% / 10.00%, TL = (DP+WD) × 10%', () => {
  const book = new RateBook([rate('leader', 'AIMAN', 5, 5, 10)]);
  const days = applyCommissions(book, 'N-M1AG-A1-CASIO001-BK', 'Aiman', [day('2026-11-01', { deposit: 1000, withdrawal: 400 }), day('2026-11-02', { deposit: 300 })]);
  const t = summarize(0, days);
  assert.equal(t.dpComm, 65);
  assert.equal(t.wdComm, 20);
  assert.equal(t.tlComm, 8.5);
  assert.equal(t.totalComm, 93.5);
  assert.equal(commPct(t, 'dpComm')!.toFixed(2), '5.00');
  assert.equal(commPct(t, 'wdComm')!.toFixed(2), '5.00');
  assert.equal(commPct(t, 'tlComm')!.toFixed(2), '10.00');
  assert.equal(t.balanceWithComm! - t.balanceWithoutComm!, 93.5);
});

test('AFF JAR-style: DP 1%, WD 2%, no TL → TL COMM 0 and TL % is −', () => {
  const book = new RateBook([rate('leader', 'AFF JAR', 1, 2, null)]);
  const t = summarize(0, applyCommissions(book, 'CASIO001', 'AFF JAR', [day('2026-11-01', { deposit: 1000, withdrawal: 500 })]));
  assert.equal(commPct(t, 'dpComm')!.toFixed(2), '1.00');
  assert.equal(commPct(t, 'wdComm')!.toFixed(2), '2.00');
  assert.equal(t.tlComm, 0);
  assert.equal(commPct(t, 'tlComm'), null);
});

test('No rates set → all three % are −', () => {
  const t = summarize(0, applyCommissions(new RateBook([]), 'CASIO001', 'X', [day('2026-11-01', { deposit: 1000, withdrawal: 500 })]));
  assert.equal(t.dpComm, 0);
  assert.equal(commPct(t, 'dpComm'), null);
  assert.equal(commPct(t, 'wdComm'), null);
  assert.equal(commPct(t, 'tlComm'), null);
});

test('TL rate change mid-period applies to the right days', () => {
  const book = new RateBook([rate('leader', 'L', 10, 10, 10), rate('leader', 'L', 10, 10, 20, '2026-11-02')]);
  const days = applyCommissions(book, 'CASIO001', 'L', [day('2026-11-01', { deposit: 100 }), day('2026-11-02', { deposit: 100 })]);
  assert.deepEqual(days.map((d) => d.tlComm), [1, 2]);
});

test('Grand total sums rows and keeps the blended %', () => {
  const book = new RateBook([rate('leader', 'A', 5, 5, 10), rate('leader', 'B', 1, 2, null)]);
  const a = summarize(0, applyCommissions(book, 'CASIO001', 'A', [day('2026-11-01', { deposit: 1000 })]));
  const b = summarize(0, applyCommissions(book, 'CASIO002', 'B', [day('2026-11-01', { deposit: 1000 })]));
  const g = grandTotal([a, b]);
  assert.equal(g.totalComm, a.totalComm! + b.totalComm!);
  assert.equal(commPct(g, 'dpComm')!.toFixed(2), '3.00');
});

test('Days before a rate takes effect do not dilute the % (rate from Nov 11 → still 5.00%)', () => {
  const book = new RateBook([rate('leader', 'AIMAN', 5, 5, 10, '2026-11-11')]);
  const t = summarize(0, applyCommissions(book, 'CASIO001', 'AIMAN', [day('2026-11-01', { deposit: 9000 }), day('2026-11-11', { deposit: 1000 })]));
  assert.equal(t.dpComm, 50);
  assert.equal(commPct(t, 'dpComm')!.toFixed(2), '5.00');
  assert.equal(commPct(t, 'tlComm')!.toFixed(2), '10.00');
});

test('SDP column = the Opening SDP given to summarize, not part of either balance', () => {
  const t = summarize(100, [day('2026-11-01', { deposit: 50 })], 12345);
  assert.equal(t.securityDeposit, 12345);
  assert.equal(t.balanceWithoutComm, 150);
  assert.equal(grandTotal([t, summarize(0, [], 5)]).securityDeposit, 12350);
});
