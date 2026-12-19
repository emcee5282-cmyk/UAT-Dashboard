'use client';

// Agent app → Performance (opened by tapping Response rate on the account
// card). The leader's Missing response grade per month, newest first, for the
// last 12 months (this month always; earlier months only when they had
// cases), with the overall average on top. Data: GET
// /api/leader/performance?history=1 (getAgentScope: a sub agent sees only its
// own families). Loaded on open + pull-to-refresh only (no polling).
// Month names / numbers are data — never translated (English digits).
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import AgentShell from '@/app/components/agent/AgentShell';
import { useI18n } from '@/app/components/agent/i18n';
import { RateBlock } from '@/app/components/agent/ResponseRate';
import { monthLabel, totalOf, type LeaderGrade, type LeaderHistory } from '@/app/lib/leaderPerformance';

type Data = LeaderGrade & { history: LeaderHistory };

export default function LeaderPerformancePage() {
  const { g, fill } = useI18n();
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/leader/performance?history=1', { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      setData(await r.json());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch('/api/leader/performance?history=1', { cache: 'no-store', signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: Data) => setData(j))
      .catch(() => !ctrl.signal.aborted && setFailed(true));
    return () => ctrl.abort();
  }, []);

  // Came from inside the app → go back there; opened directly → Tickets.
  const back = () => (window.history.length > 1 ? router.back() : router.push('/tickets'));
  const h = data?.history;

  return (
    <AgentShell tab="performance" title={g('performance')} onBack={back} onRefresh={load}>
      <div className="perf">
        {failed && !data ? (
          <p className="perf-fail">{g('perfLoadFail')}</p>
        ) : (
          <>
            <div className="perf-card perf-overall">
              <RateBlock score={h ? h.overall.score : null} label={g('perfOverall')} sub={h && h.overall.months > 0 ? g('perfMonths', h.overall.months) : undefined} />
            </div>
            <div className="perf-list">
              {h
                ? h.months.map((m) => (
                    <div key={m.month} className="perf-card">
                      <RateBlock
                        score={m.score}
                        label={<b className="perf-month">{monthLabel(m.month)}</b>}
                        sub={fill('perfCounts', { cases: totalOf(m.counts), nr: m.counts.noResponse })}
                      />
                    </div>
                  ))
                : [0, 1, 2].map((i) => (
                    <div key={i} className="perf-card" aria-hidden>
                      <RateBlock score={null} label={<span className="perf-sk" />} />
                    </div>
                  ))}
            </div>
            <p className="perf-note">{g('perfNote')}</p>
          </>
        )}
      </div>
    </AgentShell>
  );
}
