// Run: npx tsx --test app/lib/leaderPerformance.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_COUNTS,
  OVERALL,
  filterRows,
  gradeCounts,
  gradeOf,
  leaderPerformanceExport,
  leaderHistory,
  lastMonths,
  leaderRows,
  periodLabel,
  rankShops,
  scoreOf,
  type CaseCounts,
  type LeaderPerformanceData,
} from './leaderPerformance';

const c = (missing: number, video: number, received: number, notReceived: number, noResponse: number, pendingMissing = 0, pendingVideo = 0): CaseCounts => ({
  missing,
  video,
  received,
  notReceived,
  noResponse,
  pendingMissing,
  pendingVideo,
});

test('score: 100 with no cases, pending never lowers it, 2 decimals', () => {
  assert.equal(scoreOf(EMPTY_COUNTS), 100);
  assert.equal(scoreOf(c(10, 0, 0, 0, 0, 10)), 100);
  assert.equal(scoreOf(c(20, 6, 10, 1, 9, 2, 4)), 65.38); // 100 − 9/26×100 = 65.3846…
  assert.equal(scoreOf(c(3, 0, 0, 0, 3)), 0);
});

test('grade boundaries', () => {
  assert.equal(gradeOf(100), 'Excellent');
  assert.equal(gradeOf(90), 'Excellent');
  assert.equal(gradeOf(89.99), 'Good');
  assert.equal(gradeOf(80), 'Good');
  assert.equal(gradeOf(79.99), 'Fair');
  assert.equal(gradeOf(70), 'Fair');
  assert.equal(gradeOf(69.99), 'Poor');
  assert.equal(gradeOf(60), 'Poor');
  assert.equal(gradeOf(59.99), 'Very Poor');
});

const data: LeaderPerformanceData = {
  currentMonth: '2026-12',
  months: ['2026-12', '2026-11', '2026-10'],
  leaders: [
    { leader: 'TANVIR', months: { '2026-12': c(10, 0, 10, 0, 0), '2026-11': c(10, 0, 5, 0, 5), '2026-10': c(0, 0, 0, 0, 0) } },
    { leader: 'JAVED', months: { '2026-11': c(4, 1, 4, 0, 1) } },
  ],
  topShops: {},
};

test('month view lists only leaders with cases in that month', () => {
  const dec = leaderRows(data, '2026-12');
  assert.deepEqual(dec.map((r) => r.leader), ['TANVIR']);
  assert.equal(dec[0].score, 100);
  assert.deepEqual(leaderRows(data, '2026-10'), []);
});

test('overall: counts summed, score = average of monthly scores (months with cases only)', () => {
  const rows = leaderRows(data, OVERALL);
  const t = rows.find((r) => r.leader === 'TANVIR')!;
  assert.equal(t.counts.missing, 20);
  assert.equal(t.counts.noResponse, 5);
  assert.equal(t.score, 75); // (100 + 50) / 2 — October (0 cases) is not averaged in
  assert.equal(t.grade, 'Fair');
  assert.deepEqual(t.months.map((m) => m.month), ['2026-12', '2026-11']);
  // Worst first.
  assert.deepEqual(rows.map((r) => r.leader), ['TANVIR', 'JAVED']);
  assert.deepEqual(gradeCounts(rows), { Excellent: 0, Good: 1, Fair: 1, Poor: 0, 'Very Poor': 0 });
});

test('filter by grade and search', () => {
  const rows = leaderRows(data, OVERALL);
  assert.deepEqual(filterRows(rows, 'Good', '').map((r) => r.leader), ['JAVED']);
  assert.deepEqual(filterRows(rows, 'All', 'tan').map((r) => r.leader), ['TANVIR']);
});


test('top 10 shops: most cases vs most pending', () => {
  const s = (shop: string, missing: number, pendingMissing: number) => ({ shop, ...c(missing, 0, 0, 0, 0, pendingMissing) });
  const shops = [s('A', 9, 0), s('B', 1, 1), s('C', 1, 0), s('D', 3, 2), s('E', 3, 2)];
  // Most cases: total desc, tie → more pending, then name.
  assert.deepEqual(rankShops(shops, 'total').map((x) => x.shop), ['A', 'D', 'E', 'B', 'C']);
  // Most pending: only shops with pending, pending desc, tie → more cases, then name.
  assert.deepEqual(rankShops(shops, 'pending').map((x) => x.shop), ['D', 'E', 'B']);
  const many = Array.from({ length: 15 }, (_, i) => s(`S${String(i).padStart(2, '0')}`, i + 1, 1));
  assert.equal(rankShops(many, 'total').length, 10);
  assert.equal(rankShops(many, 'pending')[0].shop, 'S14');
});

test('labels', () => {
  assert.equal(periodLabel('2026-12', '2026-12'), 'This month (December 2026)');
  assert.equal(periodLabel('2026-11', '2026-12'), 'November 2026');
  assert.equal(periodLabel(OVERALL, '2026-12'), 'Overall average');
});

test('export: leader row, then its months (overall) or top-10 shops in the chosen ranking (month)', () => {
  const ov = leaderPerformanceExport(data, leaderRows(data, OVERALL), OVERALL, 'total');
  assert.equal(ov.title, 'Overall average');
  assert.equal(ov.childHeader, 'Month');
  assert.deepEqual(ov.sections.map((s) => [s.leader, s.row.score, s.children.map((c) => c.label)]), [
    ['TANVIR', 75, ['December 2026', 'November 2026']],
    ['JAVED', 80, ['November 2026']],
  ]);
  assert.equal(ov.total.missing, 24);

  const shop = (s: string, missing: number, pendingMissing: number) => ({ shop: s, ...c(missing, 0, 0, 0, 0, pendingMissing) });
  const withShops: LeaderPerformanceData = {
    ...data,
    topShops: { TANVIR: { '2026-12': { total: [shop('A', 7, 0), shop('B', 3, 1)], pending: [shop('B', 3, 1)] } } },
  };
  const rows = leaderRows(withShops, '2026-12');
  const byTotal = leaderPerformanceExport(withShops, rows, '2026-12', 'total');
  assert.equal(byTotal.title, 'December 2026');
  assert.equal(byTotal.childHeader, 'Shop Name');
  assert.deepEqual(byTotal.sections[0].children.map((c) => [c.label, c.score, c.grade]), [['A', null, null], ['B', null, null]]);
  assert.deepEqual(leaderPerformanceExport(withShops, rows, '2026-12', 'pending').sections[0].children.map((c) => c.label), ['B']);
});

test('leader history: this month always, past months only with cases, overall = mean of months with cases', () => {
  assert.deepEqual(lastMonths('2026-02', 4), ['2026-02', '2026-01', '2025-12', '2025-11']);
  const months = lastMonths('2026-12', 12);
  const h = leaderHistory({ '2026-11': c(10, 0, 5, 0, 5), '2026-10': c(4, 0, 4, 0, 0) }, months, '2026-12');
  assert.deepEqual(h.months.map((m) => [m.month, m.score]), [['2026-12', 100], ['2026-11', 50], ['2026-10', 100]]);
  assert.deepEqual(h.overall, { score: 75, months: 2 }); // empty December not averaged in
  assert.deepEqual(leaderHistory({}, months, '2026-12').overall, { score: 100, months: 0 });
});
