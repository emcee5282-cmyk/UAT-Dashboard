// Deep link to one ticket (push notifications, old links): the Tickets tab
// with that ticket's chat open. Back closes the chat onto the list.
import TicketsView from '@/app/components/agent/TicketsView';

export default async function TicketDeepLinkPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  return <TicketsView initialTicketId={Number.isInteger(id) && id > 0 ? id : undefined} />;
}
