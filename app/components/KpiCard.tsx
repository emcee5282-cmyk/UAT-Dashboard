'use client';

// Shared KPI card row — same card as Agent Balance / Daily Entry's
// GridStatCard (10px uppercase label, semibold tabular value), plus an
// optional sub-line and a red "danger" tone. While loading it shows the
// app's own KPI shimmer (.kpi-skeleton-bar, app/globals.css); real values
// fade in with .kpi-value-fade-in. KpiRow keeps every card on ONE row
// (equal columns, never wraps).
import type { ReactNode } from 'react';

export function KpiRow({ children }: { children: ReactNode }) {
  return <div className="grid shrink-0 auto-cols-[minmax(0,1fr)] grid-flow-col gap-3">{children}</div>;
}

export default function KpiCard({
  label,
  value,
  sub,
  tone = 'plain',
  loading = false,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: 'plain' | 'danger';
  loading?: boolean;
}) {
  const danger = tone === 'danger';
  const frame = danger
    ? 'border-rose-200 bg-rose-50 dark:border-rose-900/60 dark:bg-rose-950/30'
    : 'border-border bg-white dark:bg-[#12151D]';
  if (loading) {
    return (
      <div className={`flex min-h-[76px] min-w-0 flex-col rounded-lg border px-3 py-2.5 ${frame}`} aria-hidden>
        <div className="kpi-skeleton-bar kpi-skeleton-label" />
        <div className="kpi-skeleton-bar kpi-skeleton-value" />
      </div>
    );
  }
  return (
    <div className={`kpi-value-fade-in flex min-h-[76px] min-w-0 flex-col gap-0.5 rounded-lg border px-3 py-2.5 ${frame}`}>
      <p className={`truncate text-[10px] font-semibold uppercase tracking-[0.06em] ${danger ? 'text-rose-700 dark:text-rose-300' : 'text-muted-foreground'}`}>{label}</p>
      <p className={`truncate text-[19px] font-semibold tabular-nums ${danger ? 'text-rose-700 dark:text-rose-300' : 'text-foreground'}`}>{value}</p>
      {sub != null && <p className="truncate text-[10.5px] tabular-nums text-muted-foreground">{sub}</p>}
    </div>
  );
}
