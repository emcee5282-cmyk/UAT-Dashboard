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
import { redirectIfSessionExpired } from '@/app/lib/notesApp';
import { useCan } from '@/app/lib/auth/useSession';
import { sendTicketAcks } from '@/app/lib/ticketAckClient';
import { postWithTimeout, prepareImage, uploadTicketImage, validateImagePick, type PreparedImage } from '@/app/lib/ticketImageUpload';
import { I, Svg } from './icons';
import { useI18n } from './i18n';
import { markTicketReadLocal, refreshTicketRow, useListLastMessageId, useShops, type TicketRow, type TicketStatus } from './store';
import { useVisibilityPolling } from '@/app/lib/useVisibilityPolling';
import { popLayer, pushLayer } from './backStack';
import { useAgent } from './AgentShell';
import { ISSUES, REPLACE_REASONS, StatusBadge, isClosed, sentAt, ticketIconOf, timeOf } from './ticketDisplay';
import { formatAmount } from '@/app/lib/leaderRequests';
import { albumLayout, CHAT_IMG_MAX_W, groupAlbums, singleImageSize } from '@/app/lib/chatAlbum';
import { ActionSheet, ImageViewer, OverlayScrollbar, ReplyQuote, downloadImage, useBubbleGestures, type ReplyPreview } from './ChatExtras';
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
type Ticket = Pick<TicketRow, 'id' | 'title' | 'issueType' | 'requestAmount' | 'requestWallet' | 'priority' | 'replyUrgentAt' | 'createdAt'> & {
  status: TicketStatus;
  details: string | null;
  agentCodes: string[];
  dailyLimit: string | null;
  limitDuration: 'day_shift' | '24_hours' | null;
  numShops: number | null;
  // 6+ shops template the leader uploaded (migration 0059) — name only here.
  shopsFile?: { name: string; rows: number; deleted: boolean } | null;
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
  const { g, t } = useI18n();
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
  const [shopQ, setShopQ] = useState('');
  const [showAllShops, setShowAllShops] = useState(false);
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

  // `userAction`: opening the ticket is a real action and counts toward the
  // session's idle timer; every poll / catch-up is sent as background.
  const loadTicket = useCallback(
    (tid: number, signal?: AbortSignal, userAction = false) =>
      fetch(`/api/tickets/${tid}?messages=none`, { headers: userAction ? undefined : BACKGROUND_POLL_HEADERS, cache: 'no-store', signal })
        .then(redirectIfSessionExpired)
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
        .then(redirectIfSessionExpired)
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
    Promise.all([loadTicket(id, ctrl.signal, true), loadNewer(id, ctrl.signal)]).catch((e) => {
      if ((e as Error)?.name !== 'AbortError') setLoadErr(true);
    });
    const c = setInterval(() => setNow(Date.now()), 30000);
    return () => {
      ctrl.abort();
      clearInterval(c);
    };
  }, [id, open, loadTicket, loadNewer]);

  const messages = useMemo(() => thread?.messages ?? [], [thread]);
  const newestId = messages.length ? messages[messages.length - 1].id : 0;

  // Keep the open chat in step with the badges/dots:
  // - same visibility-aware polling as the list (runs at once when the app
  //   returns to the foreground — after a long idle the chat no longer waits
  //   up to a full interval while the badge already shows);
  // - and fetch immediately whenever the list knows a newer message for this
  //   ticket than the chat holds.
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  });
  useVisibilityPolling(() => {
    const tid = idRef.current;
    if (!openRef.current || tid == null) return;
    loadTicket(tid).catch(() => {});
    loadNewer(tid).catch(() => {});
  }, POLL_MS);
  const listLastId = useListLastMessageId(open ? id : null);
  useEffect(() => {
    if (!open || id == null || !thread || listLastId <= newestId) return;
    loadNewer(id).catch(() => {});
    loadTicket(id).catch(() => {});
  }, [open, id, thread, listLastId, newestId, loadNewer, loadTicket]);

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
      void sendTicketAcks([{ ticketId: id, delivered: newestId, read: newestId }], { background: true });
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
      return { id: code, line: s ? (s.product === 'cashout' ? 'cashout' : 'sendMoney') : null };
    });
  }, [ticket, shops]);

  const closed = ticket ? isClosed(ticket.status) : false;
  // replies only while the leader can still write in this chat
  const canReplyHere = !!ticket && canRaise && !closed;
  const warn = (() => {
    if (!ticket || ticket.status !== 'ongoing') return null;
    const w = [...messages].reverse().find((m) => m.kind === 'close_warning');
    if (!w || messages.some((m) => m.senderRole === 'leader' && m.id > w.id)) return null;
    return Math.max(0, Math.ceil((new Date(w.createdAt).getTime() + CLOSE_WARNING_MINUTES * 60000 - now) / 60000));
  })();

  const titleKey = !ticket
    ? ''
    : ticket.title === 'agent_concern'
      ? (() => {
          const m = ISSUES.find((i) => i.v === ticket.issueType);
          return m ? g(m.key) : ticket.issueType || g('tOthers');
        })()
      : g({ shop_replacement: 'tReplace', adding_new_account: 'tAdd', settlement_request: 'tSettlement', topup_request: 'tTopup' }[ticket.title]);

  // Header strip + "Ticket info" sheet (Shops / Details; no status history)
  const team = ticket ? (ticket.title === 'agent_concern' ? 'Operations Team' : 'Account Team') : '';
  const lineText = [...new Set(shopInfo.map((s) => s.line).filter((l): l is string => !!l))].map((l) => g(l)).join(', ');
  const shopsLabel = !ticket
    ? ''
    : ticket.title === 'adding_new_account'
      ? g('nShops', ticket.numShops ?? 0)
      : shopInfo.length === 1
        ? shopInfo[0].id
        : shopInfo.length > 1
          ? g('nShops', shopInfo.length)
          : '';
  const typeName = !ticket
    ? ''
    : { agent_concern: t('concern'), shop_replacement: t('replace'), adding_new_account: t('add'), settlement_request: g('tSettlement'), topup_request: g('tTopup') }[ticket.title];
  const replaceReason = ticket?.title === 'shop_replacement' && ticket.issueType ? (REPLACE_REASONS.find((r) => r.v === ticket.issueType)?.key ?? null) : null;
  const detailRows: [string, string][] = !ticket
    ? []
    : [
        [g('team'), team],
        [g('typeL'), typeName],
        ...(ticket.title === 'agent_concern' ? ([[g('issueL'), titleKey]] as [string, string][]) : []),
        ...(ticket.title === 'shop_replacement' && ticket.issueType ? ([[g('reasonL'), replaceReason ? t(replaceReason) : ticket.issueType]] as [string, string][]) : []),
        ...(ticket.title === 'adding_new_account'
          ? ([
              [g('dailyLimitL'), 'BDT ' + formatAmount(ticket.dailyLimit)],
              [g('durationL'), ticket.limitDuration === 'day_shift' ? t('dayShift') : ticket.limitDuration === '24_hours' ? t('h24') : '—'],
              [g('numShopsL'), String(ticket.numShops ?? '—')],
              ...(ticket.shopsFile ? ([[g('fileL'), ticket.shopsFile.name]] as [string, string][]) : []),
            ] as [string, string][])
          : []),
        ...(ticket.requestAmount
          ? ([
              [g('wallet'), ticket.requestWallet || '—'],
              [g('amountL'), 'BDT ' + formatAmount(ticket.requestAmount)],
            ] as [string, string][])
          : []),
        ...(lineText ? ([[g('lineL'), lineText]] as [string, string][]) : []),
        [g('sent'), sentAt(ticket.createdAt)],
      ];
  const SHOPS_PREVIEW = 3;
  const shopMatches = shopQ.trim() ? shopInfo.filter((s) => s.id.toLowerCase().includes(shopQ.trim().toLowerCase())) : shopInfo;
  const shopsShown = shopQ.trim() || showAllShops ? shopMatches : shopMatches.slice(0, SHOPS_PREVIEW);
  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => toast(g('copied')),
      () => {}
    );
  };

  // Image-only messages sent close together → one album (never across the
  // unread divider).
  const albums = groupAlbums(
    messages.filter((m) => m.senderRole !== 'system' || m.kind !== 'close_warning'),
    (mid) => mid === unread.firstId
  );

  // one thread row: system pill or a chat bubble
  const renderRow = (m: Msg) => {
    if (m.senderRole === 'system') {
      if (m.kind === 'close_warning') return null; // shown as the amber pill below while it applies
      // What the leader submitted (file rows / replacement shops, no PIN).
      if (m.kind === 'submitted_data')
        return (
          <div key={m.id} className="sys-rec">
            {m.message}
            <time>{timeOf(m.createdAt)}</time>
          </div>
        );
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
    setShopQ('');
    setShowAllShops(false);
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



  return (
    <>
      <div className={`td${open ? ' open' : ''}`} role="dialog" aria-modal="true" aria-labelledby="tdTitle">
        <header className="td-top">
          <button className="td-back" aria-label="Back" onClick={onBack}>
            <Svg inner={I.back} size={20} sw={2.3} join />
          </button>
          <div className="td-h">
            <b id="tdTitle">{id != null ? formatTicketId(id) : ''}</b>
            <span className="td-sub">
              {ticket && <Svg inner={ticketIconOf(ticket).icon} size={13} />}
              {titleKey}
            </span>
          </div>
          <div className="td-tags">
            {/* Staff-set: the team needs a quick reply (not the leader's own priority) */}
            {ticket && ticket.replyUrgentAt && !closed && <span className="badge b-urgent">{g('urgent')}</span>}
            {ticket && <StatusBadge status={ticket.status} g={g} />}
          </div>
        </header>

        {/* Pinned strip: just the shop(s); line, team etc. live in the Ticket info sheet (Details) */}
        {ticket && (
          <button type="button" className="td-strip" onClick={openSheet}>
            <Svg inner={I.info} size={16} />
            <span className="td-strip-t">
              {shopsLabel ? <b className={shopInfo.length === 1 && ticket.title !== 'adding_new_account' ? 'mono' : undefined}>{shopsLabel}</b> : typeName}
            </span>
            <span className="td-strip-more">
              {g('tDetails')}
              <Svg inner={I.chevRight} size={13} sw={2.6} />
            </span>
          </button>
        )}

        {/* scroll area + Messenger-style overlay scrollbar */}
        <div className="td-scroll">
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
                  const album = albums.get(m.id);
                  if (album === null) return null; // drawn by its album's first image
                  const line =
                    m.id === unread.firstId ? (
                      <div key={`u${m.id}`} ref={dividerRef} className="td-unread">
                        <span>{g('unreadMsgs', unread.count)}</span>
                      </div>
                    ) : null;
                  const row = album ? (
                    <AgentAlbum key={`a${m.id}`} members={album} g={g} onMenu={openMenu} onOpenImage={openViewer} register={register} onImgLoad={() => {
                      const b = bodyRef.current;
                      if (b && atBottom.current && album.some((x) => !x.imageWidth)) b.scrollTop = b.scrollHeight;
                    }} />
                  ) : (
                    renderRow(m)
                  );
                  return line ? [line, row] : row;
                })}
                {outbox.map((o) => (
                  <div key={o.key} className={`m me${o.localUrl ? ' img' : ''}${o.localUrl && !o.text && !o.replyTo ? ' bare' : ''} ${o.status === 'failed' ? 'failed' : 'sending'}`}>
                    {o.replyTo && <ReplyQuote r={o.replyTo} g={g} onJump={jumpTo} />}
                    {o.localUrl && (
                      // eslint-disable-next-line @next/next/no-img-element -- local blob: preview
                      <img
                        src={o.localUrl}
                        alt=""
                        width={o.img?.width ?? undefined}
                        height={o.img?.height ?? undefined}
                        style={!o.text && !o.replyTo ? bareStyle(o.img?.width, o.img?.height) : o.img?.width && o.img.height ? { aspectRatio: `${o.img.width} / ${o.img.height}`, height: 'auto' } : undefined}
                      />
                    )}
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
          <OverlayScrollbar target={bodyRef} />
        </div>

        {/* zero-height anchor just above the composer */}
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
      <div className={`bs ix${sheet ? ' open' : ''}`} role="dialog" aria-modal="true" aria-labelledby="bsT">
        <div className="bs-grab" />
        <div className="ix-head">
          <b id="bsT">{g('ticketInfo')}</b>
          <button type="button" aria-label="Close" onClick={closeSheet}>
            <Svg inner={I.x} size={16} sw={2.4} />
          </button>
        </div>
        <div className="bs-list">
          {shopInfo.length > 0 && (
            <section className="ix-sec">
              <div className="ix-lbl">
                <span>{g('shopsN', shopInfo.length)}</span>
                <button type="button" onClick={() => copy(shopInfo.map((s) => s.id).join('\n'))}>
                  <Svg inner={I.copy} size={13} join />
                  {g('copyAll')}
                </button>
              </div>
              {shopInfo.length > SHOPS_PREVIEW && (
                <label className="ix-find">
                  <Svg inner={I.search} size={14} sw={2.2} />
                  <input autoComplete="off" placeholder={g('findShop')} value={shopQ} onChange={(e) => setShopQ(e.target.value)} />
                </label>
              )}
              <div className="ix-shops">
                {shopsShown.map((s) => (
                  <div key={s.id} className="ix-shop">
                    <b>{s.id}</b>
                    <button type="button" className="ix-copy" aria-label={`${g('copy')} ${s.id}`} onClick={() => copy(s.id)}>
                      <Svg inner={I.copy} size={14} join />
                    </button>
                  </div>
                ))}
                {shopsShown.length === 0 && <div className="ix-none">{g('noShops')}</div>}
              </div>
              {!shopQ.trim() && !showAllShops && shopInfo.length > SHOPS_PREVIEW && (
                <button type="button" className="ix-more" onClick={() => setShowAllShops(true)}>
                  {g('showAllShops', shopInfo.length)} (+{shopInfo.length - SHOPS_PREVIEW})
                </button>
              )}
            </section>
          )}
          <section className="ix-sec">
            <div className="ix-lbl">
              <span>{g('tDetails')}</span>
            </div>
            <dl className="ix-dl">
              {detailRows.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </section>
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
// Image-only message: no bubble frame, the whole image in a 260 × 320 box
// (Telegram style, app/lib/chatAlbum.ts), time on a pill over the corner.
const isBareImage = (m: { attachmentUrl?: string | null; message?: string; replyTo?: unknown }) => !!m.attachmentUrl && !m.message && !m.replyTo;
const bareStyle = (w: number | null | undefined, h: number | null | undefined) => {
  const s = singleImageSize(w, h);
  return { width: s.w, height: s.h, maxWidth: '70vw', ...(w && h ? { aspectRatio: `${w} / ${h}` } : {}) };
};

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
  const bare = isBareImage(m);
  const { dx, handlers, consumeClick } = useBubbleGestures({
    onReply: canReply ? () => onReply(m) : undefined,
    onLongPress: () => onMenu(m),
  });
  return (
    <div
      ref={(el) => register(m.id, el)}
      className={`m ${me ? 'me' : 'ad'}${img ? ' img' : ''}${bare ? ' bare' : ''}${dx ? ' dragging' : ''}`}
      style={dx ? { transform: `translateX(${dx}px)` } : undefined}
      {...handlers}
    >
      {canReply && (
        <span className="swipe-ic" aria-hidden="true" style={{ opacity: Math.min(1, dx / 56) }}>
          <Svg inner={I.reply} size={14} join />
        </span>
      )}
      {!me && !bare && <span className="who">Admin</span>}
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
            style={bare ? bareStyle(m.imageWidth, m.imageHeight) : imgStyle(m)}
            onLoad={onImgLoad}
          />
        </button>
      )}
      {m.message}
      <span className="mt">{timeOf(m.createdAt)}</span>
    </div>
  );
}

// Several image-only messages sent together: one Telegram-style album —
// justified rows, 2px gaps, 12px outer corners, no bubble frame, the last
// image's time on a pill. Each image is still its own message: registered
// for receipts / jump-to, tap opens the viewer, long-press opens its menu.
function AgentAlbum({
  members,
  g,
  onMenu,
  onOpenImage,
  register,
  onImgLoad,
}: {
  members: Msg[];
  g: G;
  onMenu: (m: Msg) => void;
  onOpenImage: (m: Msg) => void;
  register: (id: number, el: HTMLElement | null) => void;
  onImgLoad: () => void;
}) {
  const me = members[0].senderRole === 'leader';
  const rows = albumLayout(members.map((m) => ({ w: m.imageWidth, h: m.imageHeight })));
  let k = 0;
  return (
    <div className={`m ${me ? 'me' : 'ad'} img bare album`} style={{ width: CHAT_IMG_MAX_W }} role="group" aria-label={`${members.length} ${g('photo')}`}>
      {rows.map((row, r) => (
        <div key={r} className="al-row" style={{ height: row.h }}>
          {row.cells.map((cell) => {
            const m = members[k++];
            return <AlbumCell key={m.id} m={m} flex={cell.w} g={g} onMenu={onMenu} onOpenImage={onOpenImage} register={register} onImgLoad={onImgLoad} />;
          })}
        </div>
      ))}
      <span className="mt">{timeOf(members[members.length - 1].createdAt)}</span>
    </div>
  );
}

function AlbumCell({
  m,
  flex,
  g,
  onMenu,
  onOpenImage,
  register,
  onImgLoad,
}: {
  m: Msg;
  flex: number;
  g: G;
  onMenu: (m: Msg) => void;
  onOpenImage: (m: Msg) => void;
  register: (id: number, el: HTMLElement | null) => void;
  onImgLoad: () => void;
}) {
  // Long-press only: a sideways swipe would move one tile out of the grid.
  const { handlers, consumeClick } = useBubbleGestures({ onLongPress: () => onMenu(m) });
  return (
    <button
      ref={(el) => register(m.id, el)}
      type="button"
      className="img-btn al-cell"
      style={{ flex: `${flex} 1 0` }}
      aria-label={g('photo')}
      {...handlers}
      onClick={() => {
        if (consumeClick()) return;
        onOpenImage(m);
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={m.thumbUrl ?? m.attachmentUrl ?? undefined} alt="" loading="lazy" draggable={false} onLoad={onImgLoad} />
    </button>
  );
}
