import CommissionRatesView from './CommissionRatesView';

// REPORT → Commission Rates (Cashout). Send Money counterpart:
// app/sendmoney/reports/commission-rates/page.tsx.
export default function CommissionRatesPage() {
  return <CommissionRatesView line="cashout" />;
}
