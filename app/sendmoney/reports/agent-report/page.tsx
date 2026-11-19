import AgentReportView from '@/app/reports/agent-report/AgentReportView';

// REPORT → Agent Report (Send Money). Cashout counterpart:
// app/reports/agent-report/page.tsx.
export default function SendMoneyAgentReportPage() {
  return <AgentReportView product="sendmoney" />;
}
