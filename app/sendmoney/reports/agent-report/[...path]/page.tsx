import AgentReportDrill from '@/app/reports/agent-report/AgentReportDrill';

// REPORT → Agent Report (Send Money) — GROUP / SHOP levels:
// /sendmoney/reports/agent-report/<leader>[/<group>]. Cashout
// counterpart: app/reports/agent-report/[...path]/page.tsx.
export default async function SendMoneyAgentReportDrillPage({ params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  return <AgentReportDrill product="sendmoney" segments={path} />;
}
