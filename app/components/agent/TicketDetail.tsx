'use client';

// Agent app → Ticket detail (design #td, chat). Real data:
// - ticket (info card, badges, status): GET /api/tickets/:id?messages=none
// - messages, paged by id cursor (existing endpoint): latest 30 on open,
//   older 30 via ?before_id when scrolled near the top (prepended with the
//   scroll position kept), new ones via ?after_id polling (appended);
// - send: POST .../attachments then .../messages; the response's rows are
//   merged in by id — the thread is never reloaded;
// - receipts: POST /api/tickets/ack.
// Loaded messages are cached per ticket while the app is open, so
// reopening a ticket is instant. Agreed deviations: no per-shop
// Done/Pending, the amber countdown appears only once the close-warning row
// arrives, quick replies are plain messages (staff still settle), no Reopen.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatTicketId } from '@/app/lib/ticketId';
import { BACKGROUND_POLL_HEADERS } from '@/app/lib/auth/backgroundPoll';
import { useCan } from '@/app/lib/auth/useSession';
import { sendTicketAcks } from '@/app/lib/ticketAckClient';
import { postWithTimeout, prepareImage, uploadTicketImage, validateImagePick, type PreparedImage } from '@/app/lib/ticketImageUpload';
import { I, Svg } from './icons';
import { useI18n } from './i18n';
import { markTicketReadLocal, refreshTicketRow, useShops, type TicketRow, type TicketStatus } from './store';
import { popLayer, pushLayer } from './backStack';
import { useAgent } from './AgentShell';
import { ISSUES, StatusBadge, isClosed, sentAt, timeOf } from './ticketDisplay';
import { ActionSheet, ImageViewer, ReplyQuote, downloadImage, useBubbleGestures, type ReplyPreview } from './ChatExtras';
import type { G } from './i18n';

const POLL_MS = 4500; // same as the old leader thread page
const PAGE = 30;
const CLOSE_WARNING_MINUTES = 20; // CLOSE_WARNING_TEXT: "auto-close in 20 minutes"
const AT_BOTTOM_PX = 40;
const JUMP_ARROW_PX = 240; // show the ↓ arrow after scrolling up this far

type Msg = {
  id: number;
  senderRole: 'leader' | 'staff' | 'system';
  message: string;
  kind: string | null;
  attachmentUrl: string | null;
  thumbUrl: string | null;
  imageWidth: number | null;
  imageHeight: number | null;
  // quoted reply (migration 0057)
  replyTo: ReplyPreview | null;
  createdAt: string;
};
type Ticket = Pick<TicketRow, 'id' | 'title' | 'issueType' | 'requestAmount' | 'requestWallet' | 'priority' | 'createdAt'> & {
  status: TicketStatus;
  details: string | null;
  agentCodes: string[];
  shopCodes: string[];
};
type Thread = { messages: Msg[]; hasMore: boolean };
type Out = { key: number; text?: string; img?: PreparedImage; localUrl?: string; attachmentId?: number; replyTo?: ReplyPreview | null; status: 'sending' | 'failed' };

const previewOf = (m: Msg): ReplyPreview => ({ id: m.id, senderRole: m.senderRole, text: m.message.slice(0, 140), hasImage: !!m.attachmentUrl });

// Per-ticket caches (module-level: live while the app is open).
const ticketCache = new Map<number, Ticket>();
const threadCache = new Map<number, Thread>();

const mergeById = (a: Msg[], b: Msg[]) => {
  const m = new Map(a.map((x) => [x.id, x]));
  for (const x of b) m.set(x.id, x);
  return [...m.values()].sort((x, y) => x.id - y.id);
};

export default function TicketDetail({ id, open, onBack, onCreateNew }: { id: number | null; open: boolean; onBack: () => void; onCreateNew: () => void }) {
  const { g } = useI18n();
  const { toast } = useAgent();
  const canRaise = useCan('tickets.raise');
  const shops = useShops();
  const [ticket, setTicketState] = useState<Ticket | null>(null);
  const [thread, setThreadState] = useState<Thread | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const [newPill, setNewPill] = useState(false);
  // ↓ arrow once the user has scrolled up a bit (Telegram-style)
  const [farFromBottom, setFarFromBottom] = useState(false);
  const [input, setInput] = useState('');
  const [outbox, setOutbox] = useState<Out[]>([]);
  const [sheet, setSheet] = useState(false);
  // Messenger-style: quoted reply, long-press menu, full-screen photo
  const [replyingTo, setReplyingTo] = useState<Msg | null>(null);
  const [menuFor, setMenuFor] = useState<Msg | null>(null);
  const [viewer, setViewer] = useState<Msg | null>(null);
  const msgEls = useRef(new Map<number, HTMLElement>());
  // "Unread messages" line: my read pointer as it was when this chat opened
  // (frozen while it stays open). undefined = not known yet → the read ack
  // waits for it, so opening the chat can't erase the line before it shows.
  const [readSnap, setReadSnap] = useState<number | undefined>(undefined);
  const dividerRef = useRef<HTMLDivElement>(null);
  const dividerScrolled = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const bodyRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const keyRef = useRef(0);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const acked = useRef(0);
  const atBottom = useRef(true);
  const prepend = useRef<{ h: number; top: number } | null>(null);
  const lastNewest = useRef(0);
  const scrollOnNext = useRef(false); // own send / first paint → jump to bottom
  const threadRef = useRef<Thread | null>(null);
  const idRef = useRef(id);

  // another ticket opened: show its cache (instant) or nothing yet
  const [prevId, setPrevId] = useState(id);
  const [prevSnapId, setPrevSnapId] = useState(id);
  if (id !== prevId) {
    setPrevId(id);
    setTicketState(id != null ? (ticketCache.get(id) ?? null) : null);
    setThreadState(id != null ? (threadCache.get(id) ?? null) : null);
    setInput('');
    setOutbox([]);
    setSheet(false);
    setNewPill(false);
    setLoadErr(false);
    setReplyingTo(null);
    setMenuFor(null);
    setViewer(null);
  }
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) setReadSnap(undefined);
  }
  if (id !== prevSnapId) {
    setPrevSnapId(id);
    setReadSnap(undefined);
  }
  // design: closing the chat closes its sheet (and the menu / photo viewer)
  if (!open && (sheet || menuFor || viewer)) {
    setSheet(false);
    setMenuFor(null);
    setViewer(null);
  }

  useEffect(() => {
    idRef.current = id;
    threadRef.current = thread;
  });

  const setTicket = useCallback((tid: number, t: Ticket) => {
    ticketCache.set(tid, t);
    if (idRef.current === tid) setTicketState((p) => (p && JSON.stringify(p) === JSON.stringify(t) ? p : t));
  }, []);
  const setThread = useCallback((tid: number, f: (t: Thread | null) => Thread) => {
    const next = f(threadCache.get(tid) ?? null);
    threadCache.set(tid, next);
    if (idRef.current === tid) setThreadState(next);
  }, []);

  const loadTicket = useCallback(
    (tid: number, signal?: AbortSignal) =>
      fetch(`/api/tickets/${tid}?messages=none`, { headers: BACKGROUND_POLL_HEADERS, cache: 'no-store', signal })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d) => {
          setTicket(tid, d.ticket as Ticket);
          if (idRef.current === tid) setReadSnap((s) => (s === undefined ? Number(d.myReadId ?? 0) : s));
        }),
    [setTicket]
  );
  // newest page (first open) or everything after what we have (catch-up / poll)
  const loadNewer = useCallback(
    (tid: number, signal?: AbortSignal) => {
      const have = threadCache.get(tid);
      const newest = have?.messages.length ? have.messages[have.messages.length - 1].id : null;
      const url = newest != null ? `/api/tickets/${tid}/messages?after_id=${newest}` : `/api/tickets/${tid}/messages?limit=${PAGE}`;
      return fetch(url, { headers: BACKGROUND_POLL_HEADERS, cache: 'no-store', signal })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d: { messages: Msg[]; has_more: boolean }) => {
          if (newest == null) setThread(tid, () => ({ messages: d.messages, hasMore: d.has_more }));
          else if (d.messages.length) setThread(tid, (t) => ({ messages: mergeById(t?.messages ?? [], d.messages), hasMore: t?.hasMore ?? false }));
        });
    },
    [setThread]
  );

  // on open: ticket + messages (cached ones show instantly, then catch up)
  useEffect(() => {
    if (id == null || !open) return;
    const ctrl = new AbortController();
    acked.current = 0;
    scrollOnNext.current = true;
    Promise.all([loadTicket(id, ctrl.signal), loadNewer(id, ctrl.signal)]).catch((e) => {
      if ((e as Error)?.name !== 'AbortError') setLoadErr(true);
    });
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      loadTicket(id).catch(() => {});
      loadNewer(id).catch(() => {});
    }, POLL_MS);
    const c = setInterval(() => setNow(Date.now()), 30000);
    return () => {
      ctrl.abort();
      clearInterval(t);
      clearInterval(c);
    };
  }, [id, open, loadTicket, loadNewer]);

  const messages = useMemo(() => thread?.messages ?? [], [thread]);
  const newestId = messages.length ? messages[messages.length - 1].id : 0;

  /* ---------- scrolling ---------- */
  const toBottom = () => {
    const b = bodyRef.current;
    if (b) b.scrollTop = b.scrollHeight;
    atBottom.current = true;
    setNewPill(false);
    setFarFromBottom(false);
  };
  const jumpToBottom = () => {
    const b = bodyRef.current;
    if (b) b.scrollTo({ top: b.scrollHeight, behavior: 'smooth' });
    atBottom.current = true;
    setNewPill(false);
    setFarFromBottom(false);
  };
  useLayoutEffect(() => {
    const b = bodyRef.current;
    // messages render only once the ticket is in (they sit under the info card)
    if (!b || !ticket) return;
    if (prepend.current) {
      // older page prepended: keep the same content under the user's eyes
      b.scrollTop = prepend.current.top + (b.scrollHeight - prepend.current.h);
      prepend.current = null;
      return;
    }
    const grew = newestId > lastNewest.current;
    const first = lastNewest.current === 0;
    lastNewest.current = newestId;
    if (scrollOnNext.current || first) {
      b.scrollTop = b.scrollHeight;
      atBottom.current = true;
      if (messages.length) scrollOnNext.current = false;
      return;
    }
    if (grew) {
      if (atBottom.current) b.scrollTop = b.scrollHeight;
      else setNewPill(true);
    }
  }, [messages, newestId, ticket]);
  useLayoutEffect(() => {
    if (outbox.length && bodyRef.current) toBottom();
  }, [outbox.length]);
  // (re)opened — e.g. from the per-ticket cache: start at the newest message
  useLayoutEffect(() => {
    const b = bodyRef.current;
    if (!open || !b) return;
    b.scrollTop = b.scrollHeight;
    atBottom.current = true;
  }, [open, id]);
  // The chat area shrinks when the quick-reply row appears or the Android
  // keyboard opens — stay pinned to the newest message if we were there.
  useEffect(() => {
    const b = bodyRef.current;
    if (!open || !b) return;
    const ro = new ResizeObserver(() => {
      if (atBottom.current) b.scrollTop = b.scrollHeight;
    });
    ro.observe(b);
    return () => ro.disconnect();
  }, [open]);
  useEffect(() => {
    if (!open) lastNewest.current = 0;
  }, [open]);

  const hasTicket = !!ticket;
  // older messages: top sentinel (IntersectionObserver in the chat body)
  const loadOlder = useCallback(() => {
    const tid = idRef.current;
    const t = threadRef.current;
    if (tid == null || !t?.hasMore || !t.messages.length || olderLoading) return;
    setOlderLoading(true);
    fetch(`/api/tickets/${tid}/messages?before_id=${t.messages[0].id}&limit=${PAGE}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: { messages: Msg[]; has_more: boolean }) => {
        const b = bodyRef.current;
        if (b && idRef.current === tid) prepend.current = { h: b.scrollHeight, top: b.scrollTop };
        setThread(tid, (cur) => ({ messages: mergeById(d.messages, cur?.messages ?? []), hasMore: d.has_more }));
      })
      .catch(() => {})
      .finally(() => setOlderLoading(false));
  }, [olderLoading, setThread]);
  useEffect(() => {
    const el = topRef.current;
    const root = bodyRef.current;
    if (!open || !el || !root || !thread?.hasMore) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && loadOlder(), { root, rootMargin: '200px 0px 0px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [open, thread?.hasMore, loadOlder, messages.length, hasTicket]);

  // read receipt: newest message on screen ~1s, tab visible
  useEffect(() => {
    if (!open || id == null || !newestId || newestId <= acked.current || readSnap === undefined) return;
    const t = setTimeout(() => {
      if (document.visibilityState !== 'visible') return;
      acked.current = newestId;
      void sendTicketAcks([{ ticketId: id, delivered: newestId, read: newestId }]);
      markTicketReadLocal([id]);
    }, 1000);
    return () => clearTimeout(t);
  }, [open, id, newestId, readSnap]);

  // First Admin/system message after the snapshot = where the line goes.
  const unread = useMemo(() => {
    if (readSnap === undefined) return { firstId: null as number | null, count: 0 };
    const after = messages.filter((m) => m.id > readSnap && m.senderRole !== 'leader');
    return { firstId: after.length ? after[0].id : null, count: after.filter((m) => m.senderRole === 'staff').length || after.length };
  }, [messages, readSnap]);
  // Open at the line (once per opening) instead of the very bottom.
  useEffect(() => {
    if (!open) {
      dividerScrolled.current = false;
      return;
    }
    if (dividerScrolled.current || !unread.firstId) return;
    const b = bodyRef.current;
    const d = dividerRef.current;
    if (!b || !d) return;
    dividerScrolled.current = true;
    b.scrollTop = Math.max(0, b.scrollTop + d.getBoundingClientRect().top - b.getBoundingClientRect().top - 12);
    atBottom.current = b.scrollHeight - b.scrollTop - b.clientHeight < AT_BOTTOM_PX;
  }, [open, unread.firstId]);

  /* ---------- sending (sequential, optimistic) ---------- */
  const run = useCallback(
    (item: Out) => {
      if (id == null) return;
      const ticketId = id;
      queue.current = queue.current.then(async () => {
        try {
          let attachmentId = item.attachmentId;
          if (item.img && !attachmentId) {
            attachmentId = await uploadTicketImage(ticketId, item.img, () => {});
            item.attachmentId = attachmentId; // a retry reuses the finished upload
          }
          const res = await postWithTimeout(`/api/tickets/${ticketId}/messages`, {
            ...(item.img ? { attachmentId } : { message: item.text }),
            ...(item.replyTo ? { replyToId: item.replyTo.id } : {}),
          });
          if (!res.ok) throw new Error();
          const d = (await res.json()) as { messages?: Msg[] };
          scrollOnNext.current = true;
          setThread(ticketId, (t) => ({ messages: mergeById(t?.messages ?? [], d.messages ?? []), hasMore: t?.hasMore ?? false }));
          setOutbox((o) => o.filter((x) => x.key !== item.key));
          if (item.localUrl) setTimeout(() => URL.revokeObjectURL(item.localUrl!), 5000);
          refreshTicketRow(ticketId);
          loadTicket(ticketId).catch(() => {}); // a reply can move Pending → Ongoing
        } catch {
          setOutbox((o) => o.map((x) => (x.key === item.key ? { ...x, status: 'failed' } : x)));
        }
      });
    },
    [id, setThread, loadTicket]
  );
  const enqueue = (item: Omit<Out, 'key' | 'status'>) => {
    const full: Out = { ...item, key: ++keyRef.current, status: 'sending' };
    setOutbox((o) => [...o, full]);
    run(full);
  };
  const retry = (item: Out) => {
    setOutbox((o) => o.map((x) => (x.key === item.key ? { ...x, status: 'sending' } : x)));
    run(item);
  };

  function send() {
    const v = input.trim();
    if (!v) return;
    setInput('');
    enqueue({ text: v, replyTo: replyingTo ? previewOf(replyingTo) : null });
    setReplyingTo(null);
  }

  /* ---------- reply / long-press menu / photo viewer ---------- */
  const startReply = useCallback((m: Msg) => {
    setReplyingTo(m);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);
  const jumpTo = useCallback((mid: number) => {
    const el = msgEls.current.get(mid);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('jump');
    void el.offsetWidth;
    el.classList.add('jump');
  }, []);
  const register = useCallback((mid: number, el: HTMLElement | null) => {
    if (el) msgEls.current.set(mid, el);
    else msgEls.current.delete(mid);
  }, []);
  const closeMenu = useCallback(() => {
    setMenuFor(null);
    popLayer('ma');
  }, []);
  const openMenu = useCallback((m: Msg) => {
    setMenuFor(m);
    pushLayer('ma', () => {
      setMenuFor(null);
      return true;
    });
  }, []);
  const closeViewer = useCallback(() => {
    setViewer(null);
    popLayer('iv');
  }, []);
  const openViewer = useCallback((m: Msg) => {
    setViewer(m);
    pushLayer('iv', () => {
      setViewer(null);
      return true;
    });
  }, []);
  const download = (m: Msg) => {
    if (!m.attachmentUrl || id == null) return;
    downloadImage(m.attachmentUrl, `ticket-${formatTicketId(id).slice(1)}-photo-${m.id}`).catch(() => toast(g('downloadFail')));
  };
  async function pickImage(f: File | undefined) {
    if (!f) return;
    const err = validateImagePick(f);
    if (err) {
      toast(err);
      return;
    }
    const img = await prepareImage(f);
    enqueue({ img, localUrl: URL.createObjectURL(f), replyTo: replyingTo ? previewOf(replyingTo) : null });
    setReplyingTo(null);
  }

  /* ---------- derived (ticket object; quick replies / countdown use the newest loaded messages, always present) ---------- */
  const shopInfo = useMemo(() => {
    const codes = ticket ? (ticket.title === 'agent_concern' ? ticket.agentCodes : ticket.shopCodes) : [];
    const by = new Map((shops ?? []).map((s) => [s.agentCode, s]));
    return codes.map((code) => {
      const s = by.get(code);
      const wallet = ticket?.requestWallet || s?.wallet || '';
      return { id: code, wallet, line: s ? (s.product === 'cashout' ? 'cashout' : 'sendMoney') : null };
    });
  }, [ticket, shops]);

  const closed = ticket ? isClosed(ticket.status) : false;
  // replies only while the leader can still write in this chat
  const canReplyHere = !!ticket && canRaise && !closed;
  const lastChat = [...messages].reverse().find((m) => m.senderRole !== 'system');
  const warn = (() => {
    if (!ticket || ticket.status !== 'ongoing') return null;
    const w = [...messages].reverse().find((m) => m.kind === 'close_warning');
    if (!w || messages.some((m) => m.senderRole === 'leader' && m.id > w.id)) return null;
    return Math.max(0, Math.ceil((new Date(w.createdAt).getTime() + CLOSE_WARNING_MINUTES * 60000 - now) / 60000));
  })();
  const showQuick = !!ticket && canRaise && ticket.status === 'ongoing' && lastChat?.senderRole === 'staff' && outbox.length === 0;
  const multi = shopInfo.length > 1;

  const titleKey = !ticket
    ? ''
    : ticket.title === 'agent_concern'
      ? (() => {
          const m = ISSUES.find((i) => i.v === ticket.issueType);
          return m ? g(m.key) : ticket.issueType || g('tOthers');
        })()
      : g({ shop_replacement: 'tReplace', adding_new_account: 'tAdd', settlement_request: 'tSettlement', topup_request: 'tTopup' }[ticket.title]);

  // one thread row: system pill or a chat bubble
  const renderRow = (m: Msg) => {
    if (m.senderRole === 'system') {
      if (m.kind === 'close_warning') return null; // shown as the amber pill below while it applies
      const text = m.kind === 'auto_closed' ? g('sysAuto') : m.message;
      return (
        <div key={m.id} className="sys">
          {text} · {timeOf(m.createdAt)}
        </div>
      );
    }
    return (
      <ChatBubble
        key={m.id}
        m={m}
        g={g}
        canReply={canReplyHere}
        onReply={startReply}
        onMenu={openMenu}
        onOpenImage={openViewer}
        onJump={jumpTo}
        register={register}
        onImgLoad={() => {
          // older images have no stored size: stay pinned to the bottom when one loads
          const b = bodyRef.current;
          if (b && atBottom.current && !m.imageWidth) b.scrollTop = b.scrollHeight;
        }}
      />
    );
  };

  function openSheet() {
    setSheet(true);
    pushLayer('bs', () => {
      setSheet(false);
      return true;
    });
  }
  function closeSheet() {
    setSheet(false);
    popLayer('bs');
  }

  // Quick replies go to staff in English (they read the thread); the
  // button labels follow the app language.
  const quick = (en: string) => enqueue({ text: en });


  return (
    <>
      <div className={`td${open ? ' open' : ''}`} role="dialog" aria-modal="true" aria-labelledby="tdTitle">
        <header className="td-top">
          <button className="td-back" aria-label="Back" onClick={onBack}>
            <Svg inner={I.back} size={20} sw={2.3} join />
          </button>
          <div className="td-h">
            <b id="tdTitle">{titleKey}</b>
            <span>{id != null ? formatTicketId(id) : ''}</span>
          </div>
          <div className="td-tags">
            {ticket && ticket.priority === 'urgent' && !closed && <span className="badge b-urgent">{g('urgent')}</span>}
            {ticket && <StatusBadge status={ticket.status} g={g} />}
          </div>
        </header>

        {/* Pinned: what this ticket is about stays visible while scrolling */}
        {ticket && (
          <div className="td-pin">
          <div className="td-info">
            {!multi ? (
              <>
                <div className="ti-row">
                  <span>{g('shop')}</span>
                  <b className="mono">{shopInfo[0]?.id || '—'}</b>
                </div>
                <div className="ti-row">
                  <span>{g('wallet')}</span>
                  <b>
                    {shopInfo[0]?.wallet || '—'}
                    {shopInfo[0]?.line ? ' · ' + g(shopInfo[0].line) : ''}
                  </b>
                </div>
                <div className="ti-row">
                  <span>{g('sent')}</span>
                  <b>{sentAt(ticket.createdAt)}</b>
                </div>
              </>
            ) : (
              <div className="ti-multi">
                <div className="ti-hd">
                  <span>{g('nShops', shopInfo.length)}</span>
                  <button className="ti-all" onClick={openSheet}>
                    {g('viewAll')}
                    <Svg inner={I.chevRight} size={13} sw={2.6} />
                  </button>
                </div>
                <div className="ti-chips">
                  {shopInfo.slice(0, 3).map((s) => (
                    <span key={s.id}>{s.id}</span>
                  ))}
                  {shopInfo.length > 3 && (
                    <span className="more" onClick={openSheet}>
                      {g('moreN', shopInfo.length - 3)}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
          </div>
        )}

        <div
          className="td-body"
          ref={bodyRef}
          onScroll={(e) => {
            const b = e.currentTarget;
            const dist = b.scrollHeight - b.scrollTop - b.clientHeight;
            atBottom.current = dist < AT_BOTTOM_PX;
            if (atBottom.current && newPill) setNewPill(false);
            const far = dist > JUMP_ARROW_PX;
            if (far !== farFromBottom) setFarFromBottom(far);
          }}
        >
          {/* zero-height sticky host: the spinner never shifts the content */}
          <div className="td-older">{olderLoading && <span className="td-spin" aria-label="Loading older messages" />}</div>
          {!ticket && <div className={loadErr ? 'ag-error' : 'ag-loading'}>{loadErr ? g('loadFail') : '…'}</div>}
          {ticket && (
            <>
              <div className="td-msgs">
                <div ref={topRef} aria-hidden="true" />
                {/* the leader's own details = first message; shown once the start is reached */}
                {thread && !thread.hasMore && ticket.details && (
                  <div className="m me">
                    {ticket.details}
                    <span className="mt">{timeOf(ticket.createdAt)}</span>
                  </div>
                )}
                {messages.map((m) => {
                  const line =
                    m.id === unread.firstId ? (
                      <div key={`u${m.id}`} ref={dividerRef} className="td-unread">
                        <span>{g('unreadMsgs', unread.count)}</span>
                      </div>
                    ) : null;
                  const row = renderRow(m);
                  return line ? [line, row] : row;
                })}
                {outbox.map((o) => (
                  <div key={o.key} className={`m me${o.localUrl ? ' img' : ''} ${o.status === 'failed' ? 'failed' : 'sending'}`}>
                    {o.replyTo && <ReplyQuote r={o.replyTo} g={g} onJump={jumpTo} />}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {o.localUrl && <img src={o.localUrl} alt="" width={o.img?.width ?? undefined} height={o.img?.height ?? undefined} style={o.img?.width && o.img.height ? { aspectRatio: `${o.img.width} / ${o.img.height}`, height: 'auto' } : undefined} />}
                    {o.text}
                    <span className="mt">
                      {o.status === 'failed' ? (
                        <>
                          {g('sendFail')}
                          <button onClick={() => retry(o)}>{g('retry')}</button>
                        </>
                      ) : (
                        '…'
                      )}
                    </span>
                  </div>
                ))}
                {warn !== null && (
                  <div className="sys warn">
                    <Svg inner={I.clock} size={12} sw={2.4} />
                    {g('replyWithin', warn)}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* zero-height anchor just above the quick replies / composer */}
        <div className="td-pill-host">
          {farFromBottom && !newPill && (
            <button type="button" className="td-jumpdown" aria-label="Jump to latest message" onClick={jumpToBottom}>
              <Svg inner={I.chevDown} size={22} sw={2.4} />
            </button>
          )}
          {newPill && (
            <button className="td-newpill" onClick={toBottom}>
              {g('newMsg')} ↓
            </button>
          )}
        </div>

        <div className="td-quick">
          {showQuick &&
            (multi ? (
              <>
                <button className="qr ok" onClick={() => quick('All done')}>
                  {g('qAllDone')}
                </button>
                <button className="qr" onClick={() => quick('Some still not working')}>
                  {g('qSome')}
                </button>
              </>
            ) : (
              <>
                <button className="qr ok" onClick={() => quick('Confirmed, done')}>
                  ✓ {g('qConfirm')}
                </button>
                <button className="qr" onClick={() => quick('Still not working')}>
                  {g('qStill')}
                </button>
              </>
            ))}
        </div>

        {replyingTo && ticket && canRaise && !closed && (
          <div className="td-reply">
            <Svg inner={I.reply} size={18} join />
            <div>
              <b>{g('replyingTo', replyingTo.senderRole === 'leader' ? g('you') : 'Admin')}</b>
              <span>{replyingTo.message || (replyingTo.attachmentUrl ? '📷 ' + g('photo') : '')}</span>
            </div>
            <button type="button" aria-label="Cancel reply" onClick={() => setReplyingTo(null)}>
              <Svg inner={I.x} size={14} sw={2.6} />
            </button>
          </div>
        )}
        {ticket && canRaise && !closed && (
          <footer className="td-comp">
            <label className="td-att" aria-label="Attach image">
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  void pickImage(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <Svg inner={I.image} size={22} sw={1.9} join />
            </label>
            <input
              ref={inputRef}
              autoComplete="off"
              placeholder={g('writeMsg')}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <button className="td-send" aria-label="Send" disabled={!input.trim()} onClick={send}>
              <Svg inner={I.send} fill />
            </button>
          </footer>
        )}
        {ticket && closed && (
          <footer className="td-closed">
            <p>{g('closedNote')}</p>
            {canRaise && <button onClick={onCreateNew}>{g('createNew')}</button>}
          </footer>
        )}
      </div>

      <div className={`bs-bg${sheet ? ' open' : ''}`} onClick={closeSheet} />
      <div className={`bs${sheet ? ' open' : ''}`} role="dialog" aria-modal="true" aria-labelledby="bsT">
        <div className="bs-grab" />
        <div className="bs-head">
          <b id="bsT">{g('shopsInTicket')}</b>
          <span>{g('nShops', shopInfo.length)}</span>
        </div>
        <div className="bs-list">
          {shopInfo.map((s) => (
            <div key={s.id} className="bs-row">
              <b>{s.id}</b>
              <span className="w">
                {s.wallet && <i className={`w-${s.wallet.split(',')[0].trim().toLowerCase()}`} />}
                {s.wallet || '—'}
              </span>
            </div>
          ))}
        </div>
      </div>

      <ActionSheet
        open={!!menuFor}
        onClose={closeMenu}
        items={
          menuFor
            ? [
                ...(canReplyHere ? [{ key: 'reply', label: g('reply'), icon: I.reply, onClick: () => { const m = menuFor; closeMenu(); startReply(m); } }] : []),
                ...(menuFor.message ? [{ key: 'copy', label: g('copy'), icon: I.copy, onClick: () => { void navigator.clipboard?.writeText(menuFor.message).then(() => toast(g('copied'))); closeMenu(); } }] : []),
                ...(menuFor.attachmentUrl ? [{ key: 'dl', label: g('download'), icon: I.download, onClick: () => { download(menuFor); closeMenu(); } }] : []),
              ]
            : []
        }
      />
      <ImageViewer
        open={!!viewer}
        thumb={viewer?.thumbUrl ?? null}
        full={viewer?.attachmentUrl ?? null}
        who={viewer ? (viewer.senderRole === 'leader' ? g('you') : 'Admin') : ''}
        when={viewer ? sentAt(viewer.createdAt) : ''}
        onClose={closeViewer}
        onDownload={() => viewer && download(viewer)}
        g={g}
      />
    </>
  );
}

// One chat bubble: swipe right to reply, long-press for the menu, tap a
// photo to open it full screen inside the app (never a new page).
const imgStyle = (m: Msg) => (m.imageWidth && m.imageHeight ? { aspectRatio: `${m.imageWidth} / ${m.imageHeight}`, height: 'auto' } : undefined);

function ChatBubble({
  m,
  g,
  canReply,
  onReply,
  onMenu,
  onOpenImage,
  onJump,
  register,
  onImgLoad,
}: {
  m: Msg;
  g: G;
  canReply: boolean;
  onReply: (m: Msg) => void;
  onMenu: (m: Msg) => void;
  onOpenImage: (m: Msg) => void;
  onJump: (id: number) => void;
  register: (id: number, el: HTMLElement | null) => void;
  onImgLoad: () => void;
}) {
  const me = m.senderRole === 'leader';
  const img = m.attachmentUrl;
  const { dx, handlers, consumeClick } = useBubbleGestures({
    onReply: canReply ? () => onReply(m) : undefined,
    onLongPress: () => onMenu(m),
  });
  return (
    <div
      ref={(el) => register(m.id, el)}
      className={`m ${me ? 'me' : 'ad'}${img ? ' img' : ''}${dx ? ' dragging' : ''}`}
      style={dx ? { transform: `translateX(${dx}px)` } : undefined}
      {...handlers}
    >
      {canReply && (
        <span className="swipe-ic" aria-hidden="true" style={{ opacity: Math.min(1, dx / 56) }}>
          <Svg inner={I.reply} size={14} join />
        </span>
      )}
      {!me && <span className="who">Admin</span>}
      {m.replyTo && <ReplyQuote r={m.replyTo} g={g} onJump={onJump} />}
      {img && (
        <button
          type="button"
          className="img-btn"
          aria-label={g('photo')}
          onClick={() => {
            if (consumeClick()) return;
            onOpenImage(m);
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={m.thumbUrl ?? img}
            alt=""
            loading="lazy"
            draggable={false}
            width={m.imageWidth ?? undefined}
            height={m.imageHeight ?? undefined}
            style={imgStyle(m)}
            onLoad={onImgLoad}
          />
        </button>
      )}
      {m.message}
      <span className="mt">{timeOf(m.createdAt)}</span>
    </div>
  );
}
