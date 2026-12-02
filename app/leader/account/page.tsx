// Agent app → Account. App version comes from package.json.
import pkg from '@/package.json';
import AccountView from '@/app/components/agent/AccountView';

export default function LeaderAccountPage() {
  return <AccountView version={pkg.version} />;
}
