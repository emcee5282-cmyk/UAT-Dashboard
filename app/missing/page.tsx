'use client';

import { useState } from 'react';
import StaffPageShell from '@/app/components/StaffPageShell';
import MissingCasesView from './MissingCasesView';

// Staff → Missing (page.missing.view; the proxy and /api/missing-cases enforce it).
// Every case received from the sender system, all leaders, read-only.
export default function MissingPage() {
  const [refreshKey, setRefreshKey] = useState(0);
  return (
    <StaffPageShell title="Missing" onRefresh={() => setRefreshKey((k) => k + 1)}>
      <MissingCasesView refreshKey={refreshKey} />
    </StaffPageShell>
  );
}
