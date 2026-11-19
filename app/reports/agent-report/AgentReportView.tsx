'use client';

// REPORT → Agent Report — LEADER level, shared by both lines (Cashout at
// /reports/agent-report, Send Money at /sendmoney/reports/agent-report;
// paired in productRoutes.ts so the existing ProductSwitchTabs pills switch
// between them unchanged). Page chrome (header, path bar, shortcuts) is
// ReportShell; the KPIs + table are ReportBody, the same body the GROUP and
// SHOP levels (AgentReportDrill) use.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ConnectionErrorState from '@/app/components/ConnectionErrorState';
import { classifyFetchError, assertAllOk, type ClassifiedError } from '@/app/lib/errors';
import type { AgentReportResponse } from '@/app/lib/agentReport';
import ReportShell from './ReportShell';
import ReportBody from './ReportBody';
import { cacheReport, cachedReport, leaderUrl, lineLabel, placeKey, resetPlace, type Product } from './agentReportNav';

export default function AgentReportView({ product }: { product: Product }) {
  const [data, setData] = useState<AgentReportResponse | null>(() => cachedReport(product));
  const [loading, setLoading] = useState(() => !cachedReport(product));
  const [spinning, setSpinning] = useState(false);
  const [error, setError] = useState<ClassifiedError | null>(null);
  const [generation, setGeneration] = useState(0); // remounts the body on Refresh
  const mainRef = useRef<HTMLElement>(null);
  const place = placeKey(product);

  // First open + manual Refresh only (no auto-refresh); a copy loaded
  // earlier in this session is reused when coming back. Same 600ms
  // min-spin as Pending Balance's Refresh button.
  const fetchData = useCallback(async () => {
    setLoading(true);
    setSpinning(true);
    setError(null);
    resetPlace(place);
    setGeneration((g) => g + 1);
    const started = Date.now();
    try {
      const res = await fetch(`/api/v2/agent-report?product=${product}&t=${Date.now()}`);
      await assertAllOk([res]);
      const json: AgentReportResponse = await res.json();
      cacheReport(product, json);
      setData(json);
    } catch (err) {
      setError(classifyFetchError(err instanceof Error ? err.message : String(err)));
    } finally {
      const wait = Math.max(0, 600 - (Date.now() - started));
      setTimeout(() => {
        setLoading(false);
        setSpinning(false);
      }, wait);
    }
  }, [product, place]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on open (skipped when this session already has a copy)
    if (!cachedReport(product)) fetchData();
  }, [product, fetchData]);

  const rows = useMemo(() => (data?.leaders ?? []).map((l) => ({ name: l.leader, opening: l.opening, sdp: l.sdp, days: l.days })), [data]);

  return (
    <ReportShell product={product} path={{}} title="Agent Report" onRefresh={fetchData} spinning={spinning} mainRef={mainRef} lastUpdate={data?.lastImport?.completedAt}>
      {error ? (
        <ConnectionErrorState error={error} onRetry={fetchData} />
      ) : (
        <ReportBody
          key={generation}
          rows={rows}
          loading={loading}
          place={place}
          mainRef={mainRef}
          unit="leader"
          firstHeader="LEADERS / DATE"
          cardTitle={`Agent Commission Report · ${lineLabel(product)}`}
          nameHref={(name) => leaderUrl(product, name)}
        />
      )}
    </ReportShell>
  );
}
