'use client';

// Missing response rate block, shared by the account card (AccountDropdown)
// and the Performance page (/leader/performance): label + grade pill, the %
// (score rounded DOWN, so it never shows a threshold not reached: 89.99 → 89%,
// Good), a bar with the Good line (80%) marked as the target, optional sub line.
// Grade comes from the score with the shared rule (gradeOf) — never a name
// sent by the server. score = null → loading look ("−", empty bar).
import type { ReactNode } from 'react';
import { gradeOf, type Grade } from '@/app/lib/leaderPerformance';
import { useI18n } from './i18n';

export const RATE_TARGET = 80;

export const GRADE_KEY: Record<Grade, string> = { Excellent: 'gradeExcellent', Good: 'gradeGood', Fair: 'gradeFair', Poor: 'gradePoor', 'Very Poor': 'gradeVeryPoor' };

// Colour slides with the score (not one colour per grade): green at 100 →
// yellow-green in the 80s → amber 70s → orange 60s → red-orange 50 → red ≤30.
// Hue stops, linear in between; lightness from --rc-l (lighter in dark mode,
// agent-design.css) so the % stays readable on both themes.
const HUE_STOPS: [number, number][] = [[100, 142], [90, 118], [80, 82], [70, 42], [60, 26], [50, 14], [30, 2]];
export function rateColor(score: number): string {
  const s = Math.max(0, Math.min(100, score));
  let hue = HUE_STOPS[HUE_STOPS.length - 1][1];
  for (let i = 0; i < HUE_STOPS.length - 1; i++) {
    const [hi, hHi] = HUE_STOPS[i];
    const [lo, hLo] = HUE_STOPS[i + 1];
    if (s >= lo) {
      hue = hLo + ((s - lo) / (hi - lo)) * (hHi - hLo);
      break;
    }
  }
  return `hsl(${Math.round(hue)} 78% var(--rc-l))`;
}

export function RateBlock({ score, label, sub, after }: { score: number | null; label: ReactNode; sub?: ReactNode; after?: ReactNode }) {
  const { g } = useI18n();
  const pct = score == null ? 0 : Math.floor(score);
  const grade = score == null ? null : gradeOf(score);
  const color = score == null ? 'var(--line)' : rateColor(score);
  return (
    <div className="pf-rate">
      <div className="pf-rate-top">
        <span>{label}</span>
        {grade && (
          <em style={{ color, borderColor: `color-mix(in srgb, ${color} 35%, transparent)`, background: `color-mix(in srgb, ${color} 10%, transparent)` }}>
            {g(GRADE_KEY[grade])}
          </em>
        )}
        {after}
      </div>
      <b style={{ color: grade ? color : undefined }}>{score == null ? '−' : `${pct}%`}</b>
      <div className="pf-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={g('respRate')}>
        <i style={{ width: `${pct}%`, background: color }} />
        <s style={{ left: `${RATE_TARGET}%` }} />
      </div>
      <small>
        <span className="pf-target" style={{ left: `${RATE_TARGET}%` }}>
          {g('respTarget', RATE_TARGET)}
        </span>
      </small>
      {sub != null && <p className="pf-sub">{sub}</p>}
    </div>
  );
}
