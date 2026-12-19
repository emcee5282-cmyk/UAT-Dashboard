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
// - Grade: Excellent ≥ 90 · Good 80–89.99 · Fair 70–79.99 · Poor 60–69.99 ·
//   Very Poor < 60 (on the rounded score, so the grade always matches the
//   number shown).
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

export const GRADES = ['Excellent', 'Good', 'Fair', 'Poor', 'Very Poor'] as const;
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
  if (score >= 90) return 'Excellent';
  if (score >= 80) return 'Good';
  if (score >= 70) return 'Fair';
  if (score >= 60) return 'Poor';
  return 'Very Poor';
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
  const c: Record<Grade, number> = { Excellent: 0, Good: 0, Fair: 0, Poor: 0, 'Very Poor': 0 };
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

// Export = the current view, leader by leader like the Stagnant Balances
// export: a leader row, then what opens under it on screen — its top 10 shops
// in the selected Top 10 ranking (month), or one row per month (Overall) —
// then one TOTAL over every exported leader. Styled by leaderPerformanceExport.ts.
export type ExportLine = { label: string; counts: CaseCounts; score: number | null; grade: Grade | null };
export type ExportSection = { leader: string; row: ExportLine; children: ExportLine[] };
export type LeaderPerformanceExport = { title: string; childHeader: 'Shop Name' | 'Month'; sections: ExportSection[]; total: CaseCounts };

export function leaderPerformanceExport(data: LeaderPerformanceData, rows: LeaderRow[], period: Period, shopRank: ShopRank): LeaderPerformanceExport {
  const overall = period === OVERALL;
  const sections = rows.map((r): ExportSection => ({
    leader: r.leader,
    row: { label: '', counts: r.counts, score: r.score, grade: r.grade },
    children: overall
      ? r.months.map((m) => ({ label: monthLabel(m.month), counts: m.counts, score: m.score, grade: m.grade }))
      : (data.topShops[r.leader]?.[period]?.[shopRank] ?? []).map((s) => ({ label: s.shop, counts: s, score: null, grade: null })),
  }));
  return {
    title: overall ? 'Overall average' : monthLabel(period),
    childHeader: overall ? 'Month' : 'Shop Name',
    sections,
    total: sumCounts(rows.map((r) => r.counts)),
  };
}

// Agent app grade card (GET /api/leader/performance): this month, own scope.
export type LeaderGrade = { month: MonthKey; score: number; grade: Grade; total: number };

// Agent app → Performance page (GET /api/leader/performance?history=1): one
// row per month, newest first — this month always (0 cases = 100), earlier
// months only when they had cases — plus the overall average = mean of the
// listed months' scores, counting this month only if it has cases (same rule
// as the staff page's Overall average). No months with cases at all = 100.
export type MonthGrade = { month: MonthKey; counts: CaseCounts; score: number };
export type LeaderHistory = { months: MonthGrade[]; overall: { score: number; months: number } };

export function leaderHistory(byMonth: Record<MonthKey, CaseCounts>, months: MonthKey[], currentMonth: MonthKey): LeaderHistory {
  const list: MonthGrade[] = [];
  for (const m of months) {
    const counts = byMonth[m] ?? { ...EMPTY_COUNTS };
    if (m !== currentMonth && totalOf(counts) === 0) continue;
    list.push({ month: m, counts, score: scoreOf(counts) });
  }
  const scored = list.filter((m) => totalOf(m.counts) > 0);
  const score = scored.length ? round2(scored.reduce((a, m) => a + m.score, 0) / scored.length) : 100;
  return { months: list, overall: { score, months: scored.length } };
}

// The `n` month keys ending at `month`, newest first ('2026-12', 3 → 12, 11, 10).
export function lastMonths(month: MonthKey, n: number): MonthKey[] {
  const [y, m] = month.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}
