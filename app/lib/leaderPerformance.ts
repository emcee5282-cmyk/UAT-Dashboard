// Leader Performance (Staff → Missing → Leader Performance): grades each
// leader by how many of the Missing / Video cases posted to them ended as
// No Response. Pure rules shared by the page, its Export and the test —
// the API (app/api/missing-cases/leader-performance) only sends counts.
//
// Rules:
// - Period = case Created month in Bangladesh time (GMT+6); every month resets.
// - Total = Missing + Video Case (every status).
// - Score = 100 − (No Response ÷ Total) × 100, rounded to 2 decimals; 100 with
//   0 cases. Pending never lowers it — only No Response does.
// - Grade: Best ≥ 90 · Good 80–89.99 · Bad 60–79.99 · Very Bad < 60 (on the
//   rounded score, so the grade always matches the number shown).
// - Overall average: counts = sum of every month; score = average of that
//   leader's monthly scores, only months where the leader has cases.

export type MonthKey = string; // 'YYYY-MM' (Bangladesh time)
export const OVERALL = 'overall' as const;
export type Period = MonthKey | typeof OVERALL;

export type CaseCounts = {
  missing: number;
  video: number;
  received: number;
  notReceived: number;
  noResponse: number;
  pendingMissing: number;
  pendingVideo: number;
};
export type ShopCounts = CaseCounts & { shop: string };

// What the API returns.
export type LeaderPerformanceData = {
  currentMonth: MonthKey;
  months: MonthKey[]; // newest first, always starts with currentMonth
  leaders: { leader: string; months: Record<MonthKey, CaseCounts> }[];
  // Top 10 shops per leader per month, one list per ranking (rankShops).
  topShops: Record<string, Record<MonthKey, Record<ShopRank, ShopCounts[]>>>;
};

// How the top-10 shop list under a leader is ranked (toolbar "Top 10" select):
// - total:   most cases (Missing + Video), tie → more Pending first.
// - pending: most cases still pending right now; shops with none are left out.
//   Tie → more cases first.
export type ShopRank = 'total' | 'pending';
export const SHOP_RANK_LABEL: Record<ShopRank, string> = { total: 'Top 10: Most cases', pending: 'Top 10: Most pending' };
export const TOP_SHOPS = 10;

export function rankShops(shops: ShopCounts[], rank: ShopRank, n = TOP_SHOPS): ShopCounts[] {
  const byName = (a: ShopCounts, b: ShopCounts) => a.shop.localeCompare(b.shop);
  if (rank === 'pending') {
    return shops
      .filter((s) => pendingOf(s) > 0)
      .sort((a, b) => pendingOf(b) - pendingOf(a) || totalOf(b) - totalOf(a) || byName(a, b))
      .slice(0, n);
  }
  return [...shops].sort((a, b) => totalOf(b) - totalOf(a) || pendingOf(b) - pendingOf(a) || byName(a, b)).slice(0, n);
}

export const GRADES = ['Best', 'Good', 'Bad', 'Very Bad'] as const;
export type Grade = (typeof GRADES)[number];

export const EMPTY_COUNTS: CaseCounts = { missing: 0, video: 0, received: 0, notReceived: 0, noResponse: 0, pendingMissing: 0, pendingVideo: 0 };

export const totalOf = (c: CaseCounts) => c.missing + c.video;
export const pendingOf = (c: CaseCounts) => c.pendingMissing + c.pendingVideo;
const round2 = (n: number) => Math.round(n * 100) / 100;

export function scoreOf(c: CaseCounts): number {
  const t = totalOf(c);
  return t ? round2(100 - (c.noResponse / t) * 100) : 100;
}

export function gradeOf(score: number): Grade {
  if (score >= 90) return 'Best';
  if (score >= 80) return 'Good';
  if (score >= 60) return 'Bad';
  return 'Very Bad';
}

export function sumCounts(list: CaseCounts[]): CaseCounts {
  const s = { ...EMPTY_COUNTS };
  for (const c of list) for (const k of Object.keys(s) as (keyof CaseCounts)[]) s[k] += c[k];
  return s;
}

export type MonthRow = { month: MonthKey; counts: CaseCounts; score: number; grade: Grade };
export type LeaderRow = { leader: string; counts: CaseCounts; score: number; grade: Grade; months: MonthRow[] };

// One row per leader with cases in the period (leaders with none are left out).
// Months inside each row: newest first, only months with cases.
export function leaderRows(data: LeaderPerformanceData, period: Period): LeaderRow[] {
  const out: LeaderRow[] = [];
  for (const l of data.leaders) {
    const months: MonthRow[] = data.months
      .filter((m) => l.months[m] && totalOf(l.months[m]) > 0)
      .map((m) => {
        const counts = l.months[m];
        const score = scoreOf(counts);
        return { month: m, counts, score, grade: gradeOf(score) };
      });
    if (period === OVERALL) {
      if (!months.length) continue;
      const score = round2(months.reduce((a, m) => a + m.score, 0) / months.length);
      out.push({ leader: l.leader, counts: sumCounts(months.map((m) => m.counts)), score, grade: gradeOf(score), months });
    } else {
      const counts = l.months[period];
      if (!counts || totalOf(counts) === 0) continue;
      const score = scoreOf(counts);
      out.push({ leader: l.leader, counts, score, grade: gradeOf(score), months });
    }
  }
  // Worst first so the leaders needing attention are on top; ties by name.
  return out.sort((a, b) => a.score - b.score || totalOf(b.counts) - totalOf(a.counts) || a.leader.localeCompare(b.leader));
}

export function gradeCounts(rows: LeaderRow[]): Record<Grade, number> {
  const c: Record<Grade, number> = { Best: 0, Good: 0, Bad: 0, 'Very Bad': 0 };
  for (const r of rows) c[r.grade]++;
  return c;
}

export function filterRows(rows: LeaderRow[], grade: Grade | 'All', search: string): LeaderRow[] {
  const q = search.trim().toLowerCase();
  return rows.filter((r) => (grade === 'All' || r.grade === grade) && (!q || r.leader.toLowerCase().includes(q)));
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function monthLabel(m: MonthKey): string {
  const [y, mo] = m.split('-').map(Number);
  return `${MONTH_NAMES[mo - 1] ?? m} ${y}`;
}
export function periodLabel(p: Period, currentMonth: MonthKey): string {
  if (p === OVERALL) return 'Overall average';
  return p === currentMonth ? `This month (${monthLabel(p)})` : monthLabel(p);
}

export const fmtScore = (s: number) => s.toFixed(2);

// CSV of the current view. Overall adds each leader's month rows under it.
export function leaderPerformanceCsv(rows: LeaderRow[], period: Period): string {
  const label = period === OVERALL ? 'Overall average' : monthLabel(period);
  const lines: (string | number)[][] = [
    ['Period', 'Leader', 'Month', 'Missing', 'Video Case', 'Received', 'Not Received', 'No Response', 'Total', 'Pending', 'Score', 'Status'],
  ];
  const line = (leader: string, month: string, c: CaseCounts, score: number, grade: Grade) =>
    lines.push([label, leader, month, c.missing, c.video, c.received, c.notReceived, c.noResponse, totalOf(c), pendingOf(c), fmtScore(score), grade]);
  for (const r of rows) {
    line(r.leader, period === OVERALL ? 'All months' : label, r.counts, r.score, r.grade);
    if (period === OVERALL) for (const m of r.months) line(r.leader, monthLabel(m.month), m.counts, m.score, m.grade);
  }
  return lines.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
}
