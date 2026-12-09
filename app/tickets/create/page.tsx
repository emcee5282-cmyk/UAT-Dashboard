// Old "Create ticket" URL: the Tickets tab with the New ticket form open
// (it now opens from the nav's center "+").
import TicketsView from '@/app/components/agent/TicketsView';

export default function CreateTicketPage() {
  return <TicketsView initialNew />;
}
