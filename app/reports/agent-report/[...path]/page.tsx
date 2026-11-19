import AgentReportDrill from '../AgentReportDrill';

// REPORT → Agent Report (Cashout) — GROUP / SHOP levels:
// /reports/agent-report/<leader>[/<group>]. Send Money counterpart:
// app/sendmoney/reports/agent-report/[...path]/page.tsx.
export default async function AgentReportDrillPage({ params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  return <AgentReportDrill product="cashout" segments={path} />;
}
