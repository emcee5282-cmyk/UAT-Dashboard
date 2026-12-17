'use client';

// Agent app → Tickets (design #view-tickets). Real data: GET /api/tickets
// paging mode — 30 per page (latest activity first), more on scroll via an
// IntersectionObserver sentinel; chip counts are server totals; search is
// server-side (250 ms debounce, previous request aborted); the shell's poll
// updates changed rows in place / moves them to the top.
import { useEffect, useRef, useState } from 'react';
import { formatTicketId } from '@/app/lib/ticketId';
import AgentShell, { useAgent } from './AgentShell';
import { I, Svg } from './icons';
import { useI18n } from './i18n';
import { loadFirstPage, loadNextPage, loadShops, useTicketList, useTicketMeta, type ListStatus } from './store';
import { LastLine, StatusBadge, TicketIcon, listTime, ticketTitle } from './ticketDisplay';

const SEARCH_DEBOUNCE_MS = 250;
// Design order + Rejected (agreed); Settled stays last.
const CHIPS: { k: ListStatus; key: string }[] = [
  { k: 'all', key: 'all' },
  { k: 'pending', key: 'pending' },
  { k: 'ongoing', key: 'ongoing' },
  { k: 'closed_no_response', key: 'noResponse' },
  { k: 'rejected', key: 'rejected' },
  { k: 'settled', key: 'settled' },
];

export default function TicketsView({ initialTicketId, initialNew }: { initialTicketId?: number; initialNew?: boolean }) {
  const { g } = useI18n();
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<ListStatus>('all');

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [qInput]);

  // First 30 of this filter/search; a newer keystroke/chip aborts the old request.
  useEffect(() => {
    const ctrl = new AbortController();
    void loadFirstPage(filter, q, ctrl.signal);
    return () => ctrl.abort();
  }, [filter, q]);

  const header = (
    <>
      <label className="tk-search">
        <Svg inner={I.search} sw={2.2} />
        <input type="search" autoComplete="off" placeholder={g('search')} value={qInput} onChange={(e) => setQInput(e.target.value)} />
      </label>
      <Chips filter={filter} setFilter={setFilter} />
    </>
  );

  return (
    <AgentShell
      tab="tickets"
      title={g('tickets')}
      headerExtra={header}
      initialTicketId={initialTicketId}
      initialNew={initialNew}
      // Pull-to-refresh: this filter/search's first page again + the shop list
      onRefresh={() => Promise.all([loadFirstPage(filter, q), loadShops(true)])}
    >
      <List filter={filter} q={q} />
    </AgentShell>
  );
}

function Chips({ filter, setFilter }: { filter: ListStatus; setFilter: (f: ListStatus) => void }) {
  const { g } = useI18n();
  const { counts } = useTicketMeta();
  return (
    <div className="chips">
      {CHIPS.map((c) => (
        <button
          key={c.k}
          className={`chip${filter === c.k ? ' active' : ''}`}
          onClick={(e) => {
            setFilter(c.k);
            e.currentTarget.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
          }}
        >
          <span>{g(c.key)}</span> <span className="count">{counts ? counts[c.k] : ''}</span>
        </button>
      ))}
    </div>
  );
}

function List({ filter, q }: { filter: ListStatus; q: string }) {
  const { g } = useI18n();
  const { openTicket, flashId } = useAgent();
  const { rows, next, loadingMore, error } = useTicketList(filter, q);

  if (error && !rows) return <div className="ag-error">{g('loadFail')}</div>;
  if (!rows) return <div className="ag-loading">…</div>;
  if (rows.length === 0) return <div className="empty">{g('noTickets')}</div>;

  return (
    <div className="list">
      {rows.map((t) => (
        <article key={t.id} className={`tk${t.hasUnread ? ' new' : ''}${flashId === t.id ? ' flash' : ''}`} onClick={() => openTicket(t.id)}>
          <TicketIcon t={t} />
          <div className="body">
            <div className="row1">
              <div className="title">
                <span className="tid">{formatTicketId(t.id)}</span> - {ticketTitle(t, g)}
              </div>
              <div className="time">{listTime(t.lastMessageAt ?? t.createdAt)}</div>
              {t.hasUnread && <span className="new-dot" />}
            </div>
            <div className="row3">
              <LastLine t={t} g={g} />
              <div className="tags">
                {t.replyUrgentAt && <span className="badge b-urgent">{g('urgent')}</span>}
                <StatusBadge status={t.status} g={g} list />
              </div>
            </div>
          </div>
        </article>
      ))}
      {next && <MoreSentinel loading={loadingMore} onReach={() => loadNextPage(filter, q)} />}
    </div>
  );
}

// Loading row after the last ticket; reaching it fetches the next 30.
function MoreSentinel({ loading, onReach }: { loading: boolean; onReach: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onReach);
  useEffect(() => {
    cb.current = onReach;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el || loading) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && cb.current(), { rootMargin: '0px 0px 300px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [loading]);
  return (
    <div ref={ref} className="ag-more" aria-label="Loading more">
      <span className="td-spin" />
    </div>
  );
}
