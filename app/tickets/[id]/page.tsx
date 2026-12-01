'use client';

// Ticket detail + messenger-style chat thread. Same standalone flow as
// /tickets and /tickets/create (bypasses AppShell/Sidebar — see
// AppShell.tsx's pathname bypass), now on the dashboard's shared design
// tokens (app/globals.css) instead of a hardcoded palette, so dark mode
// and the --product-accent color both apply automatically.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  Check,
  CheckCheck,
  Camera,
  ChevronDown,
  FileText,
  Image as ImageIcon,
  Loader2,
  MoreVertical,
  Paperclip,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { useVisibilityPolling } from '@/app/lib/useVisibilityPolling';
import { BACKGROUND_POLL_HEADERS } from '@/app/lib/auth/backgroundPoll';
import { formatAmount } from '@/app/lib/leaderRequests';
import { prepareImage, postWithTimeout, uploadTicketImage, validateImagePick } from '@/app/lib/ticketImageUpload';
import { sendTicketAcks, type TicketAck } from '@/app/lib/ticketAckClient';

type TicketDetail = {
  id: number;
  title: 'agent_concern' | 'shop_replacement' | 'adding_new_account' | 'topup_request' | 'settlement_request';
  requestAmount: string | null;
  requestWallet: string | null;
  issueType: string | null;
  agentCodes: string[];
  shopCodes: string[];
  dailyLimit: string | null;
  limitDuration: 'day_shift' | '24_hours' | null;
  numShops: number | null;
  details: string | null;
  status: 'pending' | 'ongoing' | 'settled' | 'rejected' | 'closed_no_response';
  createdAt: string;
};

type Message = {
  id: number;
  senderId: number;
  // 'system' is an auto-generated log entry (e.g. a staff status change) —
  // rendered as a centered note, not a chat bubble, and never grouped.
  senderRole: 'leader' | 'staff' | 'system';
  message: string;
  // Image (Photo/Camera) — the thread only carries its URL, never the bytes
  // (GET /api/tickets/attachments/:id, cached by the browser). Null for
  // plain text messages and for Document picks (not persisted).
  attachmentUrl: string | null;
  // Small preview (newer uploads) — the full image opens on tap.
  thumbUrl?: string | null;
  attachmentName: string | null;
  createdAt: string;
};

// The team's read pointers on this ticket (message ids, no names) — the
// ticks on the leader's own messages. Moved only by staff clients' acks.
type TeamReceipt = { deliveredId: number; readId: number };
type Receipt = 'sent' | 'delivered' | 'seen';

// A message still being sent (optimistic bubble) — joins `messages` only
// once the server has stored it, image included.
type OutItem = {
  key: string;
  text: string;
  image: { file: File; url: string } | null;
  attachmentId: number | null;
  status: 'sending' | 'failed';
  progress: number | null;
  error: string | null;
  createdAt: string;
};

// A picked-but-not-yet-sent file — front-end only (see the note above
// handleSend and the backend-gaps list in the redesign's final report):
// there's no attachment column/table or upload endpoint yet, so this can't
// actually be persisted onto the message. The picker/preview interaction
// itself is real (a genuine File from the browser's file input, not a
// placeholder string) — `file` is kept so the composer chip can render an
// actual image thumbnail (via a local object URL), not just the filename.
type PendingAttachment = { name: string; kind: 'photo' | 'camera' | 'document'; file: File };

const TITLE_LABEL: Record<TicketDetail['title'], string> = {
  agent_concern: 'Agent concern',
  shop_replacement: 'Shop replacement',
  adding_new_account: 'Adding new account',
  topup_request: 'Top-up request',
  settlement_request: 'Settlement request',
};

const DURATION_LABEL: Record<string, string> = { day_shift: 'Day shift', '24_hours': '24 hours' };

// Same amber/blue/emerald convention the staff queue and the leader list
// page already use — reused, not reinvented.
const STATUS_STYLE: Record<TicketDetail['status'], { label: string; className: string }> = {
  pending: { label: 'Pending', className: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400' },
  ongoing: { label: 'Ongoing', className: 'bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-400' },
  settled: { label: 'Settled', className: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400' },
  rejected: { label: 'Rejected', className: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400' },
  closed_no_response: { label: 'Closed – No response', className: 'bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300' },
};

const POLL_INTERVAL_MS = 4500;
// How close to the bottom (px) still counts as "was reading the latest" —
// a new message auto-scrolls only if the reader was already about there,
// so someone scrolled up into history never gets yanked back down.
const NEAR_BOTTOM_THRESHOLD_PX = 120;

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

// "Today" / "Yesterday" / "Sep 4" — the date-divider label between groups
// of messages sent on different calendar days.
function formatDayLabel(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// Collapsed-state one-liner — the key fields for this ticket type plus
// when it was submitted, joined into a single row.
function condensedSummary(t: TicketDetail): string {
  const parts: string[] = [];
  if (t.title === 'agent_concern') {
    parts.push(t.issueType ?? 'Issue');
    if (t.agentCodes.length) parts.push(t.agentCodes.join(', '));
  } else if (t.title === 'shop_replacement') {
    if (t.shopCodes.length) parts.push(t.shopCodes.join(', '));
  } else if (t.title === 'topup_request' || t.title === 'settlement_request') {
    if (t.shopCodes.length) parts.push(t.shopCodes.join(', '));
    parts.push(`${t.requestWallet ?? ''} ${formatAmount(t.requestAmount)}`.trim());
  } else {
    parts.push(`${t.numShops ?? '?'} shop${t.numShops === 1 ? '' : 's'}`);
    if (t.dailyLimit) parts.push(`Limit ${t.dailyLimit}`);
  }
  parts.push(`Submitted ${formatDateTime(t.createdAt)}`);
  return parts.join(' · ');
}

// ✓ sent = stored; ✓✓ delivered = a team member's page rendered it; Seen =
// a team member had it on screen (POST /api/tickets/ack, their client only).
function receiptOf(m: Message, team: TeamReceipt | null): Receipt {
  if (team && team.readId >= m.id) return 'seen';
  if (team && team.deliveredId >= m.id) return 'delivered';
  return 'sent';
}

// First message from the team newer than my read pointer (+ how many).
function firstUnread(messages: Message[], readId: number): { id: number; count: number } | null {
  const list = messages.filter((m) => m.senderRole !== 'leader' && m.id > readId);
  return list.length > 0 ? { id: list[0].id, count: list.length } : null;
}

type ThreadItem =
  | { kind: 'divider'; id: string; label: string }
  | { kind: 'unread'; id: string; count: number }
  | { kind: 'system'; id: string; message: Message }
  | { kind: 'group'; id: string; senderRole: 'leader' | 'staff'; messages: Message[] };

// Groups consecutive same-sender messages (messenger-style: one timestamp
// per group instead of per bubble) and inserts a date divider whenever the
// calendar day changes. A day change or a system message always breaks the
// current group — the next real message starts a fresh one.
function buildThreadItems(messages: Message[], unread: { id: number; count: number } | null | undefined): ThreadItem[] {
  const items: ThreadItem[] = [];
  let lastDateKey: string | null = null;
  let currentGroup: Message[] | null = null;
  let currentGroupRole: 'leader' | 'staff' | null = null;

  for (const m of messages) {
    const dateKey = new Date(m.createdAt).toDateString();
    if (dateKey !== lastDateKey) {
      currentGroup = null;
      currentGroupRole = null;
      items.push({ kind: 'divider', id: `divider-${dateKey}`, label: formatDayLabel(m.createdAt) });
      lastDateKey = dateKey;
    }
    if (unread && m.id === unread.id) {
      currentGroup = null;
      currentGroupRole = null;
      items.push({ kind: 'unread', id: 'unread-divider', count: unread.count });
    }
    if (m.senderRole === 'system') {
      currentGroup = null;
      currentGroupRole = null;
      items.push({ kind: 'system', id: `sys-${m.id}`, message: m });
      continue;
    }
    if (currentGroupRole === m.senderRole && currentGroup) {
      currentGroup.push(m);
    } else {
      currentGroup = [m];
      currentGroupRole = m.senderRole;
      items.push({ kind: 'group', id: `group-${m.id}`, senderRole: m.senderRole, messages: currentGroup });
    }
  }
  return items;
}

export default function TicketDetailPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [outbox, setOutbox] = useState<OutItem[]>([]);
  const [sendError, setSendError] = useState<string | null>(null);
  const [teamReceipt, setTeamReceipt] = useState<TeamReceipt | null>(null);
  // "Unread messages" divider, from my read pointer at first load
  // (undefined = not loaded yet, null = nothing unread).
  const [unread, setUnread] = useState<{ id: number; count: number } | null | undefined>(undefined);
  const [newPill, setNewPill] = useState(false);
  // Our own just-sent images, shown from the local file.
  const [localImages, setLocalImages] = useState<ReadonlyMap<number, string>>(() => new Map());
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [attachment, setAttachment] = useState<PendingAttachment | null>(null);
  const threadContainerRef = useRef<HTMLDivElement>(null);
  const overflowWrapRef = useRef<HTMLDivElement>(null);
  const attachWrapRef = useRef<HTMLDivElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const documentInputRef = useRef<HTMLInputElement>(null);
  // Updated on every scroll (not measured post-render), so the effect
  // below knows whether the reader was already near the bottom BEFORE a
  // poll appended anything — measuring after the fact would always read
  // "near bottom" once new content has already grown scrollHeight.
  const wasNearBottomRef = useRef(true);
  const initialScrollDone = useRef(false);
  const unreadElRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<Message[]>([]);
  const outboxRef = useRef<OutItem[]>([]);
  const sendChain = useRef<Promise<void>>(Promise.resolve());
  const localUrls = useRef<string[]>([]);
  const acked = useRef({ delivered: 0, read: 0 });
  const readTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevCount = useRef(0);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    outboxRef.current = outbox;
  }, [outbox]);
  useEffect(() => {
    const urls = localUrls.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      if (readTimer.current) clearTimeout(readTimer.current);
    };
  }, []);

  const loadTicket = useCallback(() => {
    return fetch(`/api/tickets/${params.id}`, { headers: BACKGROUND_POLL_HEADERS })
      .then(async (res) => {
        if (res.status === 404) {
          setNotFound(true);
          return null;
        }
        if (!res.ok) throw new Error('Failed to load ticket');
        return res.json();
      })
      .then((data) => {
        if (!data) return;
        setTicket((prev) => {
          const next = data.ticket as TicketDetail;
          // Bail out to the same reference when nothing changed, so
          // dependents (none currently, but keeps this cheap either way)
          // don't re-run needlessly on identical poll responses.
          if (prev && JSON.stringify(prev) === JSON.stringify(next)) return prev;
          return next;
        });
        setTeamReceipt((prev) => {
          const next = (data.teamReceipt ?? null) as TeamReceipt | null;
          return prev && next && prev.deliveredId === next.deliveredId && prev.readId === next.readId ? prev : next;
        });
        // Fixed on the first load only: the divider stays put while open.
        setUnread((prev) => (prev !== undefined ? prev : firstUnread((data.messages ?? []) as Message[], Number(data.myReadId) || 0)));
        const known = new Set(messagesRef.current.map((m) => m.id));
        if (initialScrollDone.current && !wasNearBottomRef.current && ((data.messages ?? []) as Message[]).some((m) => !known.has(m.id))) setNewPill(true);
        setMessages((prev) => {
          const next = (data.messages ?? []) as Message[];
          if (prev.length === next.length && prev.every((m, i) => m.id === next[i]?.id)) return prev;
          return next;
        });
      })
      .catch(() => {
        setLoadError('Could not load this ticket. Try refreshing the page.');
      });
  }, [params.id]);

  useEffect(() => {
    loadTicket();
  }, [loadTicket]);

  useVisibilityPolling(loadTicket, POLL_INTERVAL_MS);

  const nearBottom = useCallback(() => {
    const el = threadContainerRef.current;
    return !!el && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_THRESHOLD_PX;
  }, []);

  // Read receipt: newest message on screen ~1s (bottom, tab visible).
  const scheduleRead = useCallback(() => {
    if (readTimer.current) return;
    readTimer.current = setTimeout(() => {
      readTimer.current = null;
      const newest = messagesRef.current.at(-1)?.id ?? 0;
      if (!initialScrollDone.current || document.visibilityState !== 'visible' || !nearBottom() || newest <= acked.current.read) return;
      acked.current.read = newest;
      void sendTicketAcks([{ ticketId: Number(params.id), read: newest }]);
    }, 1000);
  }, [nearBottom, params.id]);

  // Delivered: the thread rendered here (after paint, tab visible).
  useEffect(() => {
    if (messages.length === 0) return;
    const send = () => {
      if (document.visibilityState !== 'visible') return;
      const newest = messagesRef.current.at(-1)?.id ?? 0;
      if (newest > acked.current.delivered) {
        acked.current.delivered = newest;
        const ack: TicketAck = { ticketId: Number(params.id), delivered: newest };
        void sendTicketAcks([ack]);
      }
      scheduleRead();
    };
    const raf = requestAnimationFrame(send);
    document.addEventListener('visibilitychange', send);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', send);
    };
  }, [messages, params.id, scheduleRead]);

  // First load → the "Unread messages" divider if any, else the bottom.
  // Later: follow new messages only when already at the bottom (otherwise
  // loadTicket shows the "↓ New message" pill).
  useLayoutEffect(() => {
    const el = threadContainerRef.current;
    if (!el || messages.length === 0 || unread === undefined) return;
    const count = messages.length + outbox.length;
    if (!initialScrollDone.current) {
      const d = unreadElRef.current;
      if (d) el.scrollTop += d.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
      else el.scrollTop = el.scrollHeight;
      initialScrollDone.current = true;
      wasNearBottomRef.current = nearBottom();
      prevCount.current = count;
      return;
    }
    if (count > prevCount.current) {
      if (wasNearBottomRef.current) el.scrollTop = el.scrollHeight;
    }
    prevCount.current = count;
  }, [messages, outbox, unread, nearBottom]);

  // Closes the overflow menu / attach picker on an outside click — each
  // wraps its own toggle button + panel, so a click on the toggle itself
  // still reaches the button's own onClick right after this closes it.
  useEffect(() => {
    if (!menuOpen && !attachMenuOpen) return;
    function handlePointerDown(e: MouseEvent) {
      if (menuOpen && overflowWrapRef.current && !overflowWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      if (attachMenuOpen && attachWrapRef.current && !attachWrapRef.current.contains(e.target as Node)) {
        setAttachMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [menuOpen, attachMenuOpen]);

  function handleThreadScroll() {
    const el = threadContainerRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_THRESHOLD_PX;
    wasNearBottomRef.current = near;
    if (near) {
      setNewPill(false);
      scheduleRead();
    }
  }

  function scrollToBottom() {
    const el = threadContainerRef.current;
    if (!el) return;
    wasNearBottomRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setNewPill(false);
  }


  // Closed – No response (auto-closed, see ticketAutoStatusService.ts) →
  // the leader can reopen it; the team gets it back as Ongoing, logged.
  const [reopening, setReopening] = useState(false);
  async function handleReopen() {
    if (reopening) return;
    setReopening(true);
    setSendError(null);
    try {
      const res = await fetch(`/api/tickets/${params.id}/reopen`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not reopen this ticket.');
      setTicket((prev) => (prev ? { ...prev, status: 'ongoing' } : prev));
      if (data.message) setMessages((prev) => [...prev, data.message]);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Could not reopen this ticket.');
    } finally {
      setReopening(false);
    }
  }

  function handleFileChosen(e: React.ChangeEvent<HTMLInputElement>, kind: PendingAttachment['kind']) {
    const file = e.target.files?.[0];
    if (file) setAttachment({ name: file.name, kind, file });
    e.target.value = '';
    setAttachMenuOpen(false);
  }

  // Real thumbnail for the composer chip — a local object URL pointing at
  // the actual picked file's bytes, not a placeholder icon. Only makes
  // sense for photo/camera; documents keep the file icon.
  const attachmentPreviewUrl = useMemo(() => {
    if (!attachment || attachment.kind === 'document' || !attachment.file.type.startsWith('image/')) return null;
    return URL.createObjectURL(attachment.file);
  }, [attachment]);

  // Revokes the previous object URL whenever it changes or the composer
  // unmounts, so picking several images in a row doesn't leak them.
  useEffect(() => {
    return () => {
      if (attachmentPreviewUrl) URL.revokeObjectURL(attachmentPreviewUrl);
    };
  }, [attachmentPreviewUrl]);

  const patchOut = useCallback((key: string, patch: Partial<OutItem>) => {
    setOutbox((prev) => prev.map((o) => (o.key === key ? { ...o, ...patch } : o)));
  }, []);

  // One outbox item: compress + upload the image first (30s without
  // progress / 3 min total), then post the message (30s). Only once the
  // server has stored both does it become a real (✓) message.
  const runSend = useCallback(
    async (key: string) => {
      const item = outboxRef.current.find((o) => o.key === key);
      if (!item) return;
      patchOut(key, { status: 'sending', error: null, progress: item.image && !item.attachmentId ? 0 : null });
      try {
        let attachmentId = item.attachmentId;
        if (item.image && !attachmentId) {
          const prepared = await prepareImage(item.image.file);
          attachmentId = await uploadTicketImage(params.id, prepared, (pct) => patchOut(key, { progress: pct }));
          patchOut(key, { attachmentId, progress: 100 });
        }
        const res = await postWithTimeout(`/api/tickets/${params.id}/messages`, { message: item.text, ...(attachmentId ? { attachmentId } : {}) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not send your message.');
        const posted = ((data.messages ?? (data.message ? [data.message] : [])) as Message[]).filter(Boolean);
        const created = data.message as Message | undefined;
        if (item.image && created?.id) {
          const { id } = created;
          const url = item.image.url;
          localUrls.current.push(url);
          setLocalImages((prev) => new Map(prev).set(id, url));
        }
        setMessages((prev) => {
          const known = new Set(prev.map((m) => m.id));
          return [...prev, ...posted.filter((m) => !known.has(m.id))].sort((a, b) => a.id - b.id);
        });
        setOutbox((prev) => prev.filter((o) => o.key !== key));
      } catch (err) {
        patchOut(key, { status: 'failed', progress: null, error: err instanceof Error ? err.message : 'Could not send your message.' });
      }
    },
    [params.id, patchOut]
  );

  const enqueueSend = useCallback(
    (key: string) => {
      sendChain.current = sendChain.current.then(() => runSend(key));
    },
    [runSend]
  );

  function handleSend() {
    const text = draft.trim();
    const image = attachment && attachment.kind !== 'document' ? attachment.file : null;
    if (!text && !image) return;
    if (image) {
      const problem = validateImagePick(image);
      if (problem) {
        setSendError(problem);
        return;
      }
    }
    setSendError(null);
    const item: OutItem = {
      key: `out-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      text,
      image: image ? { file: image, url: URL.createObjectURL(image) } : null,
      attachmentId: null,
      status: 'sending',
      progress: image ? 0 : null,
      error: null,
      createdAt: new Date().toISOString(),
    };
    outboxRef.current = [...outboxRef.current, item];
    setOutbox(outboxRef.current);
    wasNearBottomRef.current = true;
    setNewPill(false);
    setDraft('');
    // Documents still can't be sent (no viewer) — cleared, not kept.
    setAttachment(null);
    enqueueSend(item.key);
  }

  function discardOut(key: string) {
    const item = outboxRef.current.find((o) => o.key === key);
    if (item?.image) URL.revokeObjectURL(item.image.url);
    setOutbox((prev) => prev.filter((o) => o.key !== key));
  }

  if (notFound) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-background px-6 font-[Inter,sans-serif]">
        <div className="flex w-full max-w-[420px] flex-col items-center rounded-2xl border border-border bg-card p-8 text-center">
          <p className="text-[15px] font-bold text-foreground">Ticket not found</p>
          <p className="mt-1.5 text-[13px] text-muted-foreground">This ticket doesn&apos;t exist or isn&apos;t yours to view.</p>
          <button
            type="button"
            onClick={() => router.push('/tickets')}
            className="mt-6 rounded-[10px] bg-[color:var(--ui-accent)] px-4 py-2.5 text-[13px] font-bold text-white"
          >
            Back to tickets
          </button>
        </div>
      </div>
    );
  }

  const threadItems = buildThreadItems(messages, unread);

  return (
    // h-screen + overflow-hidden (not min-h-screen): the thread below is
    // the only region that scrolls, so a short thread never leaves a gray
    // gap between the last message and the reply bar — the reply bar sits
    // at the true bottom of a fixed-height column instead of relying on
    // `sticky` inside a shorter-than-viewport page.
    <div className="flex h-screen w-full justify-center overflow-hidden bg-background font-[Inter,sans-serif] text-foreground">
      <div className="flex w-full max-w-2xl flex-1 flex-col overflow-hidden bg-background">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <button type="button" onClick={() => router.push('/tickets')} aria-label="Back to tickets" className="shrink-0 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ui-accent)]">
              <ArrowLeft size={18} />
            </button>
            <span className="truncate text-[15px] font-bold">{ticket ? TITLE_LABEL[ticket.title] : 'Ticket'}</span>
            {ticket && (
              <span className={`inline-flex shrink-0 items-center rounded-[6px] px-2 py-0.5 text-[10.5px] font-bold ${STATUS_STYLE[ticket.status].className}`}>
                {STATUS_STYLE[ticket.status].label}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <div ref={overflowWrapRef} className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="More options"
                aria-expanded={menuOpen}
                className="flex h-[30px] w-[30px] items-center justify-center rounded-[8px] border border-border text-muted-foreground transition-colors hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ui-accent)]"
              >
                <MoreVertical size={16} />
              </button>
              {menuOpen && (
                <div className="absolute right-0 top-full z-10 mt-1.5 w-40 rounded-xl border border-border bg-card p-1.5 shadow-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      loadTicket();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium text-foreground hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:var(--ui-accent)]"
                  >
                    <RefreshCw size={14} />
                    Refresh
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {loadError && (
          <div className="m-4 shrink-0 rounded-[9px] border border-rose-200 bg-rose-50 px-3 py-2.5 text-[12px] font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-400">
            {loadError}
          </div>
        )}

        {!ticket && !loadError && (
          <div className="flex flex-1 items-center justify-center text-muted-foreground">
            <Loader2 size={20} className="animate-spin" />
          </div>
        )}

        {ticket && (
          <>
            <div className="shrink-0 px-4 pt-3">
              <button
                type="button"
                onClick={() => setSummaryExpanded((v) => !v)}
                aria-expanded={summaryExpanded}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ui-accent)]"
              >
                <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">{condensedSummary(ticket)}</span>
                <ChevronDown size={16} className={`shrink-0 text-muted-foreground transition-transform ${summaryExpanded ? 'rotate-180' : ''}`} />
              </button>
              {summaryExpanded && (
                <div className="mt-2 rounded-xl border border-border bg-card px-3.5 py-1 text-[12.5px]">
                  {ticket.title === 'agent_concern' && (
                    <>
                      <DetailRow label="Issue type" value={ticket.issueType ?? '—'} />
                      <DetailRow label="Agent ID(s)" value={ticket.agentCodes.join(', ') || '—'} />
                    </>
                  )}
                  {ticket.title === 'shop_replacement' && <DetailRow label="Shop(s)" value={ticket.shopCodes.join(', ') || '—'} />}
                  {(ticket.title === 'topup_request' || ticket.title === 'settlement_request') && (
                    <>
                      <DetailRow label="Shop" value={ticket.shopCodes.join(', ') || '—'} />
                      <DetailRow label="Wallet" value={ticket.requestWallet ?? '—'} />
                      <DetailRow label="Amount" value={formatAmount(ticket.requestAmount)} />
                    </>
                  )}
                  {ticket.title === 'adding_new_account' && (
                    <>
                      <DetailRow label="Daily limit" value={ticket.dailyLimit ?? '—'} />
                      <DetailRow label="Limit duration" value={ticket.limitDuration ? DURATION_LABEL[ticket.limitDuration] : '—'} />
                      <DetailRow label="Number of shops" value={ticket.numShops != null ? String(ticket.numShops) : '—'} />
                    </>
                  )}
                  {ticket.details && <DetailRow label="Details" value={ticket.details} />}
                  <DetailRow label="Submitted" value={formatDateTime(ticket.createdAt)} last />
                </div>
              )}
            </div>

            <div className="relative flex min-h-0 flex-1 flex-col">
            <div
              ref={threadContainerRef}
              onScroll={handleThreadScroll}
              className={`flex-1 space-y-3 overflow-y-auto px-4 py-4 ${messages.length > 0 && unread === undefined ? 'invisible' : ''}`}
            >
              {messages.length === 0 && <p className="py-6 text-center text-[12px] text-muted-foreground">No messages yet. Send one below.</p>}
              {threadItems.map((item) => {
                if (item.kind === 'divider') {
                  return (
                    <div key={item.id} className="flex items-center justify-center py-1">
                      <span className="rounded-full bg-muted px-2.5 py-1 text-[10.5px] font-medium text-muted-foreground">{item.label}</span>
                    </div>
                  );
                }
                if (item.kind === 'unread') {
                  return (
                    <div key={item.id} ref={unreadElRef} className="flex items-center gap-3 py-1" role="separator">
                      <span className="h-px flex-1 bg-[color:var(--ui-accent)]/30" />
                      <span className="rounded-full bg-[color:var(--ui-accent)]/10 px-3 py-1 text-[11px] font-semibold text-[color:var(--ui-accent)]">
                        {item.count === 1 ? '1 unread message' : `${item.count} unread messages`}
                      </span>
                      <span className="h-px flex-1 bg-[color:var(--ui-accent)]/30" />
                    </div>
                  );
                }
                if (item.kind === 'system') {
                  return (
                    <p key={item.id} className="py-1 text-center text-[11px] text-muted-foreground">
                      {item.message.message} · {formatTime(item.message.createdAt)}
                    </p>
                  );
                }
                const isLeader = item.senderRole === 'leader';
                const lastInGroup = item.messages[item.messages.length - 1];
                // Ticks only on my own messages (the team's are theirs).
                const receipt = isLeader ? receiptOf(lastInGroup, teamReceipt) : null;
                return (
                  <div key={item.id} className={`flex flex-col ${isLeader ? 'items-end' : 'items-start'}`}>
                    {!isLeader && (
                      <div className="mb-1 flex items-center gap-1.5 pl-0.5">
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-muted text-[9px] font-bold text-muted-foreground">OP</span>
                        <span className="text-[11px] font-semibold text-muted-foreground">Ops</span>
                      </div>
                    )}
                    <div className="flex max-w-[75%] flex-col gap-0.5">
                      {item.messages.map((m) => (
                        <div
                          key={m.id}
                          className={`overflow-hidden rounded-xl text-[13px] ${m.message ? 'px-3 py-2' : 'p-1'} ${
                            isLeader ? 'bg-[color:var(--ui-accent)] text-white' : 'border border-border bg-card text-foreground'
                          }`}
                        >
                          {m.attachmentUrl && (
                            // Real sent image, by URL (login-gated, private
                            // browser cache) — not next/image, whose
                            // optimizer can't fetch behind the login. Fixed
                            // box (not w-full) — the bubble has no defined
                            // width of its own for an image-only message, so
                            // a purely intrinsic-sized img would collapse
                            // toward whatever the original image's actual
                            // pixel dimensions happen to be (confirmed live:
                            // shrank to near-invisible for a small source
                            // image) instead of a sane, consistent thumbnail.
                            <ChatImage
                              src={localImages.get(m.id) ?? m.thumbUrl ?? m.attachmentUrl}
                              local={localImages.has(m.id)}
                              fullUrl={m.attachmentUrl}
                              alt={m.attachmentName ?? 'Attached image'}
                              withCaption={!!m.message}
                            />
                          )}
                          {m.message && <p className="whitespace-pre-wrap break-words">{m.message}</p>}
                        </div>
                      ))}
                    </div>
                    <p className={`mt-1 text-[10.5px] ${isLeader ? 'text-muted-foreground' : 'text-muted-foreground'}`}>{formatTime(lastInGroup.createdAt)}</p>
                    {receipt && (
                      <span className={`inline-flex items-center gap-1 px-1 text-[10px] ${receipt === 'seen' ? 'text-[color:var(--ui-accent)]' : 'text-muted-foreground'}`}>
                        {receipt === 'sent' ? <Check size={12} aria-hidden /> : <CheckCheck size={12} aria-hidden />}
                        {receipt === 'seen' ? 'Seen' : receipt === 'delivered' ? 'Delivered' : 'Sent'}
                      </span>
                    )}
                  </div>
                );
              })}
              {outbox.map((o) => (
                <OutboxBubble key={o.key} item={o} onRetry={() => enqueueSend(o.key)} onDiscard={() => discardOut(o.key)} />
              ))}
            </div>
            {newPill && (
              <button
                type="button"
                onClick={scrollToBottom}
                className="absolute bottom-3 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-[color:var(--ui-accent)] px-3 py-1.5 text-[12px] font-semibold text-white shadow-lg"
              >
                <ArrowDown size={14} /> New message
              </button>
            )}
            </div>

            {sendError && (
              <div className="mx-4 mb-2 shrink-0 rounded-[9px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-400">
                {sendError}
              </div>
            )}

            {ticket.status === 'closed_no_response' ? (
              <div className="shrink-0 border-t border-border bg-card px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-border bg-muted/50 px-3 py-2.5">
                  <p className="text-[12.5px] font-medium text-foreground">This ticket was closed due to no response</p>
                  <button
                    type="button"
                    onClick={handleReopen}
                    disabled={reopening}
                    className="rounded-[9px] bg-[color:var(--ui-accent)] px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ui-accent)] focus-visible:ring-offset-2"
                  >
                    {reopening ? 'Reopening…' : 'Reopen'}
                  </button>
                </div>
              </div>
            ) : (
            <div className="shrink-0 border-t border-border bg-card px-4 py-3">
              {attachment && (
                <div className="mb-2 flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-2.5 py-1.5 text-[12px] text-foreground">
                  {attachmentPreviewUrl ? (
                    // Plain <img>, not next/image — it's a local blob: object
                    // URL (the picked file's own bytes), which next/image's
                    // remote-optimizer pipeline can't handle.
                    <img src={attachmentPreviewUrl} alt="" className="h-8 w-8 shrink-0 rounded object-cover" />
                  ) : attachment.kind === 'document' ? (
                    <FileText size={14} className="shrink-0" />
                  ) : (
                    <ImageIcon size={14} className="shrink-0" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{attachment.name}</span>
                  <button
                    type="button"
                    onClick={() => setAttachment(null)}
                    aria-label="Remove attachment"
                    className="shrink-0 rounded text-muted-foreground hover:text-rose-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ui-accent)] dark:hover:text-rose-400"
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
              <div className="flex items-end gap-2">
                <div ref={attachWrapRef} className="relative shrink-0">
                  <input ref={photoInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => handleFileChosen(e, 'photo')} />
                  <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => handleFileChosen(e, 'camera')} />
                  <input
                    ref={documentInputRef}
                    type="file"
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"
                    className="hidden"
                    onChange={(e) => handleFileChosen(e, 'document')}
                  />
                  <button
                    type="button"
                    onClick={() => setAttachMenuOpen((v) => !v)}
                    aria-label="Attach file"
                    aria-expanded={attachMenuOpen}
                    className="flex h-[42px] w-[42px] items-center justify-center rounded-[10px] border border-border text-muted-foreground transition-colors hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ui-accent)]"
                  >
                    <Paperclip size={18} />
                  </button>
                  {attachMenuOpen && (
                    <div className="absolute bottom-full left-0 mb-2 w-44 rounded-xl border border-border bg-card p-1.5 shadow-lg">
                      <button
                        type="button"
                        onClick={() => photoInputRef.current?.click()}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium text-foreground hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:var(--ui-accent)]"
                      >
                        <ImageIcon size={15} />
                        Photo
                      </button>
                      <button
                        type="button"
                        onClick={() => cameraInputRef.current?.click()}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium text-foreground hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:var(--ui-accent)]"
                      >
                        <Camera size={15} />
                        Camera
                      </button>
                      <button
                        type="button"
                        onClick={() => documentInputRef.current?.click()}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium text-foreground hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:var(--ui-accent)]"
                      >
                        <FileText size={15} />
                        Document
                      </button>
                    </div>
                  )}
                </div>
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  placeholder="Write a message"
                  rows={1}
                  className="min-h-[42px] flex-1 resize-none rounded-[10px] border border-border bg-background px-3 py-2.5 text-[13.5px] text-foreground focus:border-[color:var(--ui-accent)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={!draft.trim() && !attachment}
                  aria-label="Send message"
                  className={`flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[10px] text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ui-accent)] focus-visible:ring-offset-2 ${
                    draft.trim() || attachment ? 'bg-[color:var(--ui-accent)]' : 'cursor-not-allowed bg-muted-foreground/40'
                  }`}
                >
                  <Send size={16} />
                </button>
              </div>
            </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function DetailRow({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 py-1.5 ${last ? '' : 'border-b border-border/60'}`}>
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="text-right font-medium text-foreground">{value}</span>
    </div>
  );
}

// Sent image: a fixed box (consistent thumbnail size) with a soft shimmer
// until it has loaded; our own just-sent image comes from the local file.
// Tap opens the full image.
function ChatImage({ src, local, fullUrl, alt, withCaption }: { src: string | null; local: boolean; fullUrl: string | null; alt: string; withCaption: boolean }) {
  const [loaded, setLoaded] = useState(local);
  return (
    <a
      href={fullUrl ?? undefined}
      target="_blank"
      rel="noreferrer"
      className={`block h-40 w-56 max-w-full overflow-hidden rounded-lg bg-muted ${loaded ? '' : 'animate-pulse'} ${withCaption ? 'mb-1.5' : ''}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- login-gated API image / local blob, not optimizable by next/image */}
      <img
        src={src ?? undefined}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        className={`h-full w-full object-cover transition-opacity duration-200 ${loaded ? 'opacity-100' : 'opacity-0'}`}
      />
    </a>
  );
}

// A message still being sent: the local image with upload %, a spinner
// instead of a tick; failed → red icon, the reason and Retry.
function OutboxBubble({ item, onRetry, onDiscard }: { item: OutItem; onRetry: () => void; onDiscard: () => void }) {
  const failed = item.status === 'failed';
  const uploading = item.status === 'sending' && item.progress != null && item.progress < 100;
  return (
    <div className="flex flex-col items-end">
      <div className={`max-w-[75%] overflow-hidden rounded-xl bg-[color:var(--ui-accent)] text-[13px] text-white ${item.text ? 'px-3 py-2' : 'p-1'} ${failed ? 'opacity-70' : ''}`}>
        {item.image && (
          <div className={`relative h-40 w-56 max-w-full overflow-hidden rounded-lg ${item.text ? 'mb-1.5' : ''}`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- local blob: preview of the file being sent */}
            <img src={item.image.url} alt="Image being sent" className="h-full w-full object-cover" />
            {uploading && (
              <div className="absolute inset-0 grid place-items-center bg-black/35">
                <div className="flex flex-col items-center gap-1 text-white">
                  <Loader2 size={20} className="animate-spin" />
                  <span className="text-[11px] font-semibold tabular-nums">{item.progress}%</span>
                </div>
              </div>
            )}
          </div>
        )}
        {item.text && <p className="whitespace-pre-wrap break-words">{item.text}</p>}
      </div>
      <p className="mt-1 inline-flex items-center gap-1 text-[10.5px] text-muted-foreground">
        {formatTime(item.createdAt)}
        {failed ? <AlertCircle size={12} className="text-rose-600 dark:text-rose-400" aria-label="Not sent" /> : <Loader2 size={11} className="animate-spin" aria-label="Sending" />}
      </p>
      {failed && (
        <div className="mt-0.5 flex items-center gap-2 text-[11.5px]">
          <span className="text-rose-600 dark:text-rose-400">{item.error ?? 'Not sent.'}</span>
          <button type="button" onClick={onRetry} className="rounded-full border border-rose-200 px-2.5 py-0.5 font-semibold text-rose-700 dark:border-rose-500/40 dark:text-rose-300">
            Retry
          </button>
          <button type="button" onClick={onDiscard} aria-label="Discard message" className="grid h-6 w-6 place-items-center rounded-full text-muted-foreground">
            <X size={13} />
          </button>
        </div>
      )}
    </div>
  );
}
