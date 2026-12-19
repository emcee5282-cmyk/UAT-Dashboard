'use client';

import { useState } from 'react';
import StaffPageShell from '@/app/components/StaffPageShell';
import LeaderPerformanceView from './LeaderPerformanceView';

// Staff → Missing → Leader Performance (page.missing.view, same as /missing:
// the proxy and /api/missing-cases/* enforce it). Read-only.
export default function LeaderPerformancePage() {
  const [refreshKey, setRefreshKey] = useState(0);
  return (
    <StaffPageShell title="Leader Performance" onRefresh={() => setRefreshKey((k) => k + 1)}>
      <LeaderPerformanceView refreshKey={refreshKey} />
    </StaffPageShell>
  );
}
