'use client';

// Agent app → notifications dropdown under the bell (design #np).
// No notifications API: the feed is derived from the tickets already
// loaded (GET /api/tickets) — one item per ticket, from its newest
// message: an Admin reply, the close warning, settled, or auto-closed.
// Unread = the ticket's existing hasUnread; marking read sends the
// existing read ack (POST /api/tickets/ack).
import { useEffect, useState } from 'react';
import { formatTicketId } from '@/app/lib/ticketId';
import { sendTicketAcks } from '@/app/lib/ticketAckClient';
import { CLOSE_WARNING_TEXT } from '@/app/lib/ticketKinds';
import { I, Svg } from './icons';
import { useI18n } from './i18n';
import { markTicketReadLocal, useTickets, type TicketRow } from './store';
import { useAgent } from './AgentShell';

type Item = { ticket: TicketRow; kind: string; ic: 'reply' | 'warn' | 'ok' | 'bad'; mins: number; unread: boolean; vars: Record<string, string | number> };

const ICON = { reply: I.nReply, warn: I.nWarn, ok: I.nOk, bad: I.nBad, info: I.nInfo };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function buildFeed(rows: TicketRow[] | null, now = Date.now()): Item[] {
  const out: Item[] = [];
  for (const t of rows ?? []) {
    if (!t.lastMessageAt || !t.lastMessageSenderRole || t.lastMessageSenderRole === 'leader') continue;
    const mins = Math.max(0, Math.floor((now - new Date(t.lastMessageAt).getTime()) / 60000));
    const id = formatTicketId(t.id);
    const base = { ticket: t, mins, unread: t.hasUnread };
    if (t.lastMessageSenderRole === 'staff') out.push({ ...base, kind: 'nReply', ic: 'reply', vars: { id, t: esc(t.lastMessageText || '📷') } });
    else if (t.lastMessageText === CLOSE_WARNING_TEXT) out.push({ ...base, kind: 'nRemind', ic: 'warn', vars: { id, m: Math.max(0, 20 - mins) } });
    else if (t.status === 'settled') out.push({ ...base, kind: 'nSettled', ic: 'ok', vars: { id } });
    else if (t.status === 'closed_no_response') out.push({ ...base, kind: 'nAuto', ic: 'bad', vars: { id } });
  }
  return out.sort((a, b) => a.mins - b.mins);
}


function markRead(items: Item[]) {
  const unread = items.filter((n) => n.unread && n.ticket.lastMessageId);
  if (!unread.length) return;
  void sendTicketAcks(unread.map((n) => ({ ticketId: n.ticket.id, delivered: n.ticket.lastMessageId!, read: n.ticket.lastMessageId! })), { background: true });
  markTicketReadLocal(unread.map((n) => n.ticket.id));
}

export default function NotificationDropdown({ open, onClose }: { open: boolean; onClose: (then?: () => void) => void }) {
  const { g, fill } = useI18n();
  const { openTicket } = useAgent();
  const { rows } = useTickets();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [open, onClose]);

  const feed = buildFeed(rows);
  const list = feed.filter((n) => filter === 'all' || n.unread);
  const fresh = list.filter((n) => n.mins < 720);
  const old = list.filter((n) => n.mins >= 720);
  const ago = (m: number) => (m < 60 ? g('agoMin', m) : m < 1440 ? g('agoHr', Math.floor(m / 60)) : g('agoDay', Math.floor(m / 1440)));

  const row = (n: Item) => (
    <button
      key={n.ticket.id}
      className={`ni${n.unread ? ' unread' : ''}`}
      onClick={() => {
        markRead([n]);
        onClose(() => openTicket(n.ticket.id));
      }}
    >
      <span className={`ni-ic ${n.ic}`}>
        <Svg inner={ICON[n.ic]} size={19} join />
      </span>
      <span className="ni-tx">
        <span dangerouslySetInnerHTML={{ __html: fill(n.kind, n.vars) }} />
        <span className="ni-tm">{ago(n.mins)}</span>
      </span>
      <span className="ni-dot" />
    </button>
  );

  return (
    <>
      <div className={`np-bg${open ? ' open' : ''}`} onClick={() => onClose()} />
      <div className={`np${open ? ' open' : ''}`} role="dialog" aria-label="Notifications">
        <div className="np-head">
          <b>{g('notifications')}</b>
          <button onClick={() => markRead(feed)}>{g('markRead')}</button>
        </div>
        <div className="np-tabs">
          <button className={filter === 'all' ? 'on' : undefined} onClick={() => setFilter('all')}>
            {g('all')}
          </button>
          <button className={filter === 'unread' ? 'on' : undefined} onClick={() => setFilter('unread')}>
            {g('unread')}
          </button>
        </div>
        <div className="np-list">
          {!list.length ? (
            <div className="np-empty">{g('noNotif')}</div>
          ) : (
            <>
              {fresh.length > 0 && <div className="np-sec">{g('newS')}</div>}
              {fresh.map(row)}
              {old.length > 0 && <div className="np-sec">{g('earlier')}</div>}
              {old.map(row)}
            </>
          )}
        </div>
      </div>
    </>
  );
}
