import CommissionRatesView from '@/app/reports/commission-rates/CommissionRatesView';

// REPORT → Commission Rates (Send Money). Cashout counterpart:
// app/reports/commission-rates/page.tsx.
export default function SendMoneyCommissionRatesPage() {
  return <CommissionRatesView line="sendmoney" />;
}
