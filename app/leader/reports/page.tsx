'use client';

// Agent app → Reports (design #view-reports): "Coming soon" card only.
import AgentShell from '@/app/components/agent/AgentShell';
import { useI18n } from '@/app/components/agent/i18n';

export default function LeaderReportsPage() {
  const { g } = useI18n();
  return (
    <AgentShell tab="reports" title={g('reports')}>
      <div className="soon">
        <div className="soon-card">
          <span className="soon-pill">{g('comingSoon')}</span>
          <h3>{g('dailyReports')}</h3>
          <p>{g('dailyReportsD')}</p>
        </div>
      </div>
    </AgentShell>
  );
}
