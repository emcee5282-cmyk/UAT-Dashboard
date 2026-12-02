'use client';

// Agent app → Missing (missing deposits): "Coming soon" card only, same
// layout as Reports.
import AgentShell from '@/app/components/agent/AgentShell';
import { useI18n } from '@/app/components/agent/i18n';

export default function LeaderMissingPage() {
  const { g } = useI18n();
  return (
    <AgentShell tab="missing" title={g('missing')}>
      <div className="soon">
        <div className="soon-card">
          <span className="soon-pill">{g('comingSoon')}</span>
          <h3>{g('missingTitle')}</h3>
          <p>{g('missingD')}</p>
        </div>
      </div>
    </AgentShell>
  );
}
