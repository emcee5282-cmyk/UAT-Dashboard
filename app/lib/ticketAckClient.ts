'use client';

import { useEffect, useRef } from 'react';
import { BACKGROUND_POLL_HEADERS } from '@/app/lib/auth/backgroundPoll';

// Client side of POST /api/tickets/ack (see app/lib/ticketReadState.ts).
// Receipts come only from the recipient's own client, after it rendered.
// `background`: the agent app (leaders, incl. the Notes app's 10-minute
// idle sessions) sends receipts as background requests — they fire on their
// own whenever polling brings new messages on screen, so they must not keep
// a session alive. Staff pages leave it off: their receipts count as
// activity, as they always have.

export type TicketAck = { ticketId: number; delivered?: number; read?: number; opened?: number };

export function sendTicketAcks(acks: TicketAck[], opts: { background?: boolean } = {}) {
  if (acks.length === 0) return Promise.resolve();
  return fetch('/api/tickets/ack', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(opts.background ? BACKGROUND_POLL_HEADERS : {}) },
    body: JSON.stringify({ acks }),
    keepalive: true,
  })
    .then(() => undefined)
    .catch(() => undefined);
}

// Ticket lists: once rows are on screen (tab visible), ack each row's
// newest message as delivered. Each id is acked once per page life.
export function useListDeliveredAck(rows: { id: number; lastMessageId?: number | null }[] | null) {
  const acked = useRef(new Map<number, number>());
  useEffect(() => {
    if (!rows) return;
    const send = () => {
      if (document.visibilityState !== 'visible') return;
      const acks: TicketAck[] = [];
      for (const r of rows) {
        const id = r.lastMessageId ?? 0;
        if (id > (acked.current.get(r.id) ?? 0)) {
          acked.current.set(r.id, id);
          acks.push({ ticketId: r.id, delivered: id });
        }
      }
      void sendTicketAcks(acks, { background: true }); // agent app only
    };
    // After paint — "rendered", not just fetched.
    const raf = requestAnimationFrame(send);
    document.addEventListener('visibilitychange', send);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', send);
    };
  }, [rows]);
}
