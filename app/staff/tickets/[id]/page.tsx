'use client';

// Staff's ticket detail — a Telegram-style chat card (left) and a column of
// info cards (right), in the main-pane area the queue table (page.tsx)
// occupies. Visual reference: the "Ticket detail redesign" mockup.
//
// Left: header (back / leader / search / ⋯ menu), in-chat search, the
// message list (only it scrolls), and the reply bar. Right: status +
// Resolve/Reject (sticky), agents, details, status history, internal notes.
//
// Data: GET /api/tickets/:id (polled) carries messages with attachmentUrl
// only (never bytes), leader-side read receipts (`readers`) and, for
// settlers, internal notes. Images are uploaded first (POST
// .../attachments, with progress) and only then sent as a message.
// Settled / Rejected / Closed – No response are final — enforced here
// (actions disabled) and server-side. Nobody can delete a message.
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatTicketId } from '@/app/lib/ticketId';
import { getListQuery, markLeftThread, setOpenedFromList, setThreadMounted, wasOpenedFromList } from '../queueCache';
import { getCachedThread, setCachedThread } from '../threadCache';
import { prepareImage, postWithTimeout, uploadTicketImage, validateImagePick } from '@/app/lib/ticketImageUpload';
import { sendTicketAcks, type TicketAck } from '@/app/lib/ticketAckClient';
import { presenceLabel } from '@/app/lib/presenceLabel';
import { useParams, useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDown,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Copy,
  Download,
  Link2,
  Loader2,
  Moon,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  SendHorizontal,
  StickyNote,
  Sun,
  UserRound,
  UserRoundCog,
  Users,
  X,
  AlertCircle,
  ZoomIn,
  ZoomOut,
  Reply,
} from 'lucide-react';
import { formatAmount } from '@/app/lib/leaderRequests';
import { clampScale, fitScale, VIEWER_MARGIN, zoomRange } from '@/app/lib/imageFit';
import { albumLayout, CHAT_IMG_MAX_H, CHAT_IMG_MAX_W, groupAlbums, singleImageSize } from '@/app/lib/chatAlbum';
import { useVisibilityPolling } from '@/app/lib/useVisibilityPolling';
import { BACKGROUND_POLL_HEADERS } from '@/app/lib/auth/backgroundPoll';
import { useTheme } from '@/app/components/ThemeProvider';
import AccountMenu from '@/app/components/AccountMenu';
import Toast, { type ToastState } from '@/app/components/Toast';
import { MODAL_OVERLAY_CLASS, MODAL_CARD_CLASS, MODAL_GHOST_BUTTON_CLASS, MODAL_PRIMARY_BUTTON_SHAPE_CLASS, MODAL_ESC_HINT_CLASS, MODAL_ESC_KBD_CLASS } from '@/app/components/modalTheme';

type Status = 'pending' | 'ongoing' | 'waiting_on_leader' | 'settled' | 'rejected' | 'closed_no_response';

type TicketDetail = {
  id: number;
  title: 'agent_concern' | 'shop_replacement' | 'adding_new_account' | 'topup_request' | 'settlement_request';
  issueType: string | null;
  agentCodes: string[];
  shopCodes: string[];
  requestAmount: string | null;
  requestWallet: string | null;
  dailyLimit: string | null;
  limitDuration: 'day_shift' | '24_hours' | null;
  numShops: number | null;
  details: string | null;
  status: Status;
  createdAt: string;
  leaderName: string | null;
  submittedByUsername: string | null;
  assignedTo: number | null;
  assigneeName: string | null;
  canSettle: boolean;
  // Staff-set "Urgent — leader reply needed" (migration 0058).
  replyUrgentAt: string | null;
  // Adding new account 6+ shops template (migration 0059) — meta only.
  shopsFile?: { name: string; rows: number; sizeBytes: number; deleted: boolean } | null;
  staffReadMessageId?: number | null;
  // Submitting leader group's presence (app/lib/presence.ts).
  leaderPresence?: LeaderPresence | null;
};

type LeaderPresence = { lastActiveAt: string | null; online: boolean; via: string | null };

type Message = {
  id: number;
  senderId: number;
  senderRole: 'leader' | 'staff' | 'system';
  senderName: string | null;
  message: string;
  kind: string | null;
  attachmentUrl: string | null;
  // Lazy-loaded in the thread; the full attachmentUrl opens on click.
  thumbUrl: string | null;
  // Original pixel size (newer uploads) — reserves the box, no layout shift.
  imageWidth: number | null;
  imageHeight: number | null;
  attachmentName: string | null;
  // Quoted reply (migration 0057): preview of the message this one answers.
  replyTo?: ReplyPreview | null;
  createdAt: string;
};
type ReplyPreview = { id: number; senderRole: 'leader' | 'staff' | 'system'; senderName?: string | null; text: string; hasImage: boolean };

// System rows for the status history (GET /api/tickets/:id?messages=none
// sends all of them — the thread itself is paged).
type SystemEvent = { id: number; kind: string | null; message: string; createdAt: string };

// Leader-side readers only (the API filters) — ticks / "Seen by" on our
// messages count these.
// Pointers are message ids (migration 0055); *At = when each last advanced.
type Reader = { userId: number; name: string; deliveredId: number; readId: number; deliveredAt: string | null; seenAt: string | null };

// A message this page is still sending (optimistic bubble). Not in
// `messages` until the server has stored it (and its image).
type OutItem = {
  key: string;
  text: string;
  image: { file: File; url: string } | null;
  attachmentId: number | null;
  status: 'sending' | 'failed';
  progress: number | null;
  error: string | null;
  createdAt: string;
  replyTo: ReplyPreview | null;
};

type Note = {
  id: number;
  authorId: number;
  authorName: string | null;
  authorUsername: string | null;
  body: string;
  createdAt: string;
  editedAt: string | null;
};

type Receipt = 'sent' | 'delivered' | 'seen';

const TITLE_LABEL: Record<TicketDetail['title'], string> = {
  agent_concern: 'Agent concern',
  shop_replacement: 'Shop replacement',
  adding_new_account: 'Adding new account',
  topup_request: 'Top-up request',
  settlement_request: 'Settlement request',
};

const DURATION_LABEL: Record<string, string> = { day_shift: 'Day shift', '24_hours': '24 hours' };

const STATUS_META: Record<Status, { label: string; pill: string; dot: string }> = {
  pending: { label: 'Pending', pill: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300', dot: 'bg-amber-500' },
  ongoing: { label: 'Ongoing', pill: 'bg-[#F0F4FF] text-[#1E40D8] dark:bg-[#2B59FF]/15 dark:text-[#8FA8FF]', dot: 'bg-[#2B59FF]' },
  waiting_on_leader: { label: 'Waiting on leader', pill: 'bg-purple-50 text-purple-700 dark:bg-purple-500/10 dark:text-purple-300', dot: 'bg-purple-500' },
  settled: { label: 'Settled', pill: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300', dot: 'bg-emerald-500' },
  rejected: { label: 'Rejected', pill: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300', dot: 'bg-rose-500' },
  closed_no_response: { label: 'Closed – No response', pill: 'bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300', dot: 'bg-slate-400' },
};

const FINAL_STATUSES: Status[] = ['settled', 'rejected', 'closed_no_response'];
const POLL_INTERVAL_MS = 4000;
const NEAR_BOTTOM_THRESHOLD_PX = 150;
const PAGE_SIZE = 30;
// IntersectionObserver prefetch distance above the oldest loaded message.
const PREFETCH_MARGIN_PX = 300;
const AGENT_COMPACT_OVER = 5;

function teamLabel(t: TicketDetail): string {
  return t.title === 'agent_concern' ? 'Operations Team' : 'Account Team';
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  if (dayKey(iso) === dayKey(today.toISOString())) return 'Today';
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (dayKey(iso) === dayKey(yesterday.toISOString())) return 'Yesterday';
  return d.toLocaleDateString('en-US', d.getFullYear() === today.getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// ✓ sent = stored on the server (it's in `messages`); ✓✓ delivered = a
// leader's client rendered it and acked; blue ✓✓ = their read pointer
// passed it. Only the leader's own client moves these (POST /api/tickets/ack).
function receiptOf(m: Message, readers: Reader[]): Receipt {
  if (readers.some((r) => r.readId >= m.id)) return 'seen';
  if (readers.some((r) => r.deliveredId >= m.id)) return 'delivered';
  return 'sent';
}

const RECEIPT_LABEL: Record<Receipt, string> = { sent: 'Sent', delivered: 'Delivered', seen: 'Seen' };

function Ticks({ receipt, onImage }: { receipt: Receipt; onImage?: boolean }) {
  const tone = receipt === 'seen' ? 'text-[#3390EC]' : onImage ? 'text-white' : 'text-[#6B8F63] dark:text-[#9FC6A8]';
  return receipt === 'sent' ? <Check size={14} strokeWidth={2} className={tone} aria-hidden /> : <CheckCheck size={14} strokeWidth={2} className={tone} aria-hidden />;
}

// Search highlight — splits on the (case-insensitive) query.
function Highlighted({ text, query, active }: { text: string; query: string; active: boolean }) {
  if (!query) return <>{text}</>;
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  const out: React.ReactNode[] = [];
  let i = 0;
  let n = 0;
  while (i < text.length) {
    const hit = lower.indexOf(q, i);
    if (hit === -1) {
      out.push(text.slice(i));
      break;
    }
    if (hit > i) out.push(text.slice(i, hit));
    out.push(
      <mark key={n++} className={`rounded-[3px] px-0.5 text-inherit ${active ? 'bg-amber-300 dark:bg-amber-500/60' : 'bg-amber-100 dark:bg-amber-500/25'}`}>
        {text.slice(hit, hit + q.length)}
      </mark>
    );
    i = hit + q.length;
  }
  return <>{out}</>;
}

type HistoryEntry = { label: string; detail?: string; timestamp: string; actor: string; isStatus: boolean };

// Status changes are 'system' ticket_messages rows (see the status, claim,
// reassign, reopen routes and the auto-status sweep), parsed back here.
// The source strings are fully controlled server-side.
function deriveStatusHistory(ticket: TicketDetail, events: SystemEvent[]): HistoryEntry[] {
  const leader = ticket.leaderName ?? 'Leader';
  const entries: HistoryEntry[] = [{ label: 'Submitted', timestamp: ticket.createdAt, actor: leader, isStatus: true }];
  for (const m of events) {
    switch (m.kind) {
      case 'assigned': {
        const actor = m.message.match(/assigned to (.+)\.$/)?.[1] ?? 'Staff';
        entries.push({ label: 'Ongoing', timestamp: m.createdAt, actor, isStatus: true });
        continue;
      }
      case 'leader_replied':
        entries.push({ label: 'Ongoing', detail: 'Leader replied', timestamp: m.createdAt, actor: leader, isStatus: true });
        continue;
      case 'auto_waiting':
        entries.push({ label: 'Waiting on leader', detail: 'auto (no reply in 5 min)', timestamp: m.createdAt, actor: 'system', isStatus: true });
        continue;
      case 'auto_closed':
        entries.push({ label: 'Closed – No response', detail: 'auto (no reply in 30 min)', timestamp: m.createdAt, actor: 'system', isStatus: true });
        continue;
      case 'reopened':
        entries.push({ label: 'Ongoing', detail: 'Reopened', timestamp: m.createdAt, actor: leader, isStatus: true });
        continue;
      case 'reassigned': {
        const r = m.message.match(/^Reassigned from (.+) to (.+) by (.+)\.$/);
        entries.push({ label: 'Reassigned', detail: r ? `${r[1]} → ${r[2]}` : undefined, timestamp: m.createdAt, actor: r ? r[3] : 'Staff', isStatus: false });
        continue;
      }
      case 'close_warning':
        continue;
    }
    const match = m.message.match(/^Status changed to (.+) by (.+)\.$/);
    if (match) entries.push({ label: match[1], timestamp: m.createdAt, actor: match[2], isStatus: true });
  }
  return entries;
}

// Hover / press / focus motion (~150ms), Telegram bubble tails. Scoped to
// .tkd so nothing leaks to other pages.
const TKD_CSS = `
.tkd .tkd-b{transition:transform .15s ease,box-shadow .15s ease,background-color .15s ease,border-color .15s ease,color .15s ease,filter .15s ease}
.tkd .tkd-b:not(:disabled):hover{transform:translateY(-1px)}
.tkd .tkd-b:not(:disabled):active{transform:scale(.97)}
.tkd .tkd-pri:not(:disabled):hover{filter:brightness(1.08);box-shadow:0 12px 24px -10px rgba(43,89,255,.95),inset 0 1px 0 rgba(255,255,255,.2)}
.tkd .tkd-rej:not(:disabled):hover{background:#FEF3F2;border-color:#FDA29B}
.dark .tkd .tkd-rej:not(:disabled):hover{background:rgba(244,63,94,.12);border-color:rgba(244,63,94,.5)}
.tkd .tkd-icon:not(:disabled):hover{background:#F4F5F7;color:#0B1220}
.dark .tkd .tkd-icon:not(:disabled):hover{background:#1A1E29;color:#fff}
.tkd .tkd-agrow{transition:background-color .15s ease}
.tkd .tkd-agrow:hover{background:#fff}
.dark .tkd .tkd-agrow:hover{background:#12151D}
.tkd .tkd-agrow:hover .tkd-cp{color:#2B59FF;border-color:#C7D4FF}
.tkd .tkd-mi{transition:background-color .15s ease,transform .15s ease}
.tkd .tkd-mi:hover{background:#F4F5F7;transform:translateX(2px)}
.dark .tkd .tkd-mi:hover{background:#1A1E29}
.tkd .tkd-note{transition:border-color .15s ease,box-shadow .15s ease}
.tkd .tkd-note:hover{border-color:#F0C96B;box-shadow:0 4px 12px -8px rgba(146,64,14,.35)}
.tkd .tkd-img{transition:transform .15s ease,box-shadow .15s ease}
.tkd .tkd-img:hover{transform:translateY(-2px);box-shadow:0 10px 20px -12px rgba(11,18,32,.35)}
.tkd button:focus-visible,.tkd a:focus-visible{outline:2px solid #2B59FF;outline-offset:2px}
.tkd .tkd-tin,.tkd .tkd-tout{position:relative}
.tkd .tkd-tin::before,.tkd .tkd-tout::before{content:"";position:absolute;bottom:0;width:8px;height:13px}
.tkd .tkd-tin::before{left:-7px;background:#F1F3F5;clip-path:polygon(100% 0,100% 100%,0 100%)}
.tkd .tkd-tout::before{right:-7px;background:#E2F7CF;clip-path:polygon(0 0,100% 100%,0 100%)}
.dark .tkd .tkd-tin::before{background:#1E2330}
.dark .tkd .tkd-tout::before{background:#24402E}
.tkd-viewer .tkd-v{transition:background-color .15s ease,color .15s ease}
.tkd-viewer .tkd-v:hover{background:rgba(255,255,255,.1);color:#fff}
.tkd-viewer :focus-visible{outline:2px solid #fff;outline-offset:2px}
/* jump to a quoted message */
.tkd-jump{animation:tkdJump 1.4s ease}
@keyframes tkdJump{0%,45%{background:rgba(51,144,236,.16);border-radius:16px}100%{background:transparent}}
/* image viewer: native modal <dialog>, full screen, nothing behind it scrolls */
dialog.tkd-viewer{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;color:#E5E7EB;background:rgba(8,10,14,.96);overflow:hidden;overscroll-behavior:contain}
dialog.tkd-viewer[open]{display:flex;flex-direction:column}
dialog.tkd-viewer::backdrop{background:transparent;overflow:hidden;overscroll-behavior:contain}
dialog.tkd-viewer .tkd-stage{overscroll-behavior:contain}
/* reduced motion: no transitions and no hover lift. Transforms that place things
   (centring, rotation) stay — switching them off moved the viewer image off-centre. */
@media (prefers-reduced-motion: reduce){.tkd *,.tkd-viewer *{transition:none!important}.tkd .tkd-img:hover{transform:none}.tkd-jump{animation:none}}
`;

const CARD = 'rounded-2xl border border-[#E7E9EE] bg-white shadow-[0_1px_2px_rgba(11,18,32,0.04)] dark:border-[#262B38] dark:bg-[#12151D] dark:shadow-none';
const LABEL = 'text-[11px] font-semibold uppercase tracking-[0.07em] text-[#6B7280] dark:text-[#9AA3B2]';
const ICON_BTN = 'tkd-b tkd-icon grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[9px] border border-[#E7E9EE] bg-white text-[#4B5563] dark:border-[#262B38] dark:bg-[#12151D] dark:text-[#C3C9D4]';
const PILL = 'self-center rounded-full bg-[#F1F3F5] px-[11px] py-1 text-center text-[12px] font-medium text-[#6B7280] dark:bg-[#1E2330] dark:text-[#9AA3B2]';

type PendingImage = { file: File; url: string };

// Dedupe by id and keep oldest→newest — every merge (pages, polls, our own
// sends) goes through this, so a message can never appear twice. Unchanged
// rows keep their object identity, so memoized rows don't re-render.
const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';

// Every request of this view gives up after this long. A request that never
// settles (a tab throttled/asleep while idle, a dropped connection) would
// otherwise hold its in-flight lock forever and silently stop new messages.
const FETCH_TIMEOUT_MS = 10_000;
const META_FAILS_BEFORE_ERROR = 3;
// focus / visible / online can fire together — one fresh sync covers them.
const WAKE_SYNC_MIN_GAP_MS = 2_000;

function mergeMessages(prev: Message[], incoming: Message[]): Message[] {
  if (incoming.length === 0) return prev;
  const byId = new Map(prev.map((m) => [m.id, m]));
  let changed = false;
  for (const m of incoming) {
    const old = byId.get(m.id);
    if (!old || JSON.stringify(old) !== JSON.stringify(m)) {
      byId.set(m.id, m);
      changed = true;
    }
  }
  if (!changed) return prev;
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

type ViewerState = { url: string; caption: string; who: string; when: string; isStaff: boolean };

// Keyed by ticket id: switching tickets remounts the view, so nothing (state,
// polling, in-flight requests — aborted on unmount) carries over and stale
// messages can never land in the wrong ticket.
export default function StaffTicketDetailPage() {
  const params = useParams<{ id: string }>();
  return <TicketDetailView key={params.id} ticketId={params.id} />;
}

function TicketDetailView({ ticketId }: { ticketId: string }) {
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  // Coming back to the list from here (back button, browser back) — the
  // list swaps in without its open transition (see queueCache.ts).
  useEffect(() => {
    setThreadMounted(true);
    return () => setThreadMounted(false);
  }, []);
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  // Seeded from the per-ticket cache → instant render on reopen.
  const [messages, setMessages] = useState<Message[]>(() => getCachedThread<Message>(ticketId)?.messages ?? []);
  const [hasMore, setHasMore] = useState<boolean>(() => getCachedThread<Message>(ticketId)?.hasMore ?? true);
  const [threadLoaded, setThreadLoaded] = useState<boolean>(() => getCachedThread<Message>(ticketId) != null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [events, setEvents] = useState<SystemEvent[]>([]);
  const [newPill, setNewPill] = useState(false);
  const [readers, setReaders] = useState<Reader[]>([]);
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [meId, setMeId] = useState<number | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const metaFailsRef = useRef(0); // ticket-meta loads failed in a row
  // Set when a request comes back 401 (2h idle / 12h session ended) — shown
  // as a banner instead of failing silently; polling stops.
  const [sessionExpired, setSessionExpired] = useState(false);
  const sessionExpiredRef = useRef(false);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<PendingImage | null>(null);
  const [outbox, setOutbox] = useState<OutItem[]>([]);
  const [sendError, setSendError] = useState<string | null>(null);
  // "Unread messages" divider: my own read pointer as it was when I opened
  // the ticket (frozen while open), and the divider computed from it once
  // the needed history is loaded.
  const [readSnap, setReadSnap] = useState<number | null>(null);
  const [divider, setDivider] = useState<{ id: number; count: number } | null | undefined>(undefined);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [urgentSaving, setUrgentSaving] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [confirmSettleOpen, setConfirmSettleOpen] = useState(false);
  const [confirmRejectOpen, setConfirmRejectOpen] = useState(false);
  const [reassignOpen, setReassignOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [searchIdx, setSearchIdx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [viewer, setViewer] = useState<ViewerState | null>(null);
  const [seenOpen, setSeenOpen] = useState(false);
  const [toast, setToast] = useState<ToastState>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const seenRef = useRef<HTMLDivElement>(null);
  const messageEls = useRef(new Map<number, HTMLElement>());
  const wasNearBottomRef = useRef(true);
  const initialScrollDone = useRef(false);
  const topSentinelRef = useRef<HTMLDivElement>(null);
  // One controller for every request this view makes — aborted on unmount.
  const abortRef = useRef<AbortController>(new AbortController());
  const olderInFlight = useRef(false);
  // The current newer/latest request (null = none). A token rather than a
  // boolean so a superseded request's late finish can't clear a newer one's lock.
  const newerInFlight = useRef<object | null>(null);
  const lastWakeSync = useRef(0);
  // Set right before prepending older messages; the layout effect restores
  // the reader's position from it (no jump).
  const restoreScroll = useRef<{ height: number; top: number } | null>(null);
  // Set when appended messages should pull the view to the bottom.
  const stickToBottom = useRef(false);
  const ticketFinalRef = useRef(false);
  const messagesRef = useRef(messages);
  const hasMoreRef = useRef(hasMore);
  const dragDepth = useRef(0);
  const dividerElRef = useRef<HTMLDivElement>(null);
  const outboxRef = useRef(outbox);
  useEffect(() => {
    outboxRef.current = outbox;
  }, [outbox]);
  // Sends go out one at a time, in order.
  const sendChain = useRef<Promise<void>>(Promise.resolve());
  // Our own just-sent images: shown from the local file (no blank box while
  // the server copy loads). Freed on unmount.
  const [localImages, setLocalImages] = useState<ReadonlyMap<number, string>>(() => new Map());
  const localUrls = useRef<string[]>([]);
  useEffect(() => {
    const urls = localUrls.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  // What this client has already acked (POST /api/tickets/ack).
  const acked = useRef({ delivered: 0, opened: 0, read: 0 });
  const readTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Final tickets get no new messages — polling only watches their status.
  useEffect(() => {
    ticketFinalRef.current = !!ticket && FINAL_STATUSES.includes(ticket.status);
  }, [ticket]);

  useEffect(() => {
    messagesRef.current = messages;
    hasMoreRef.current = hasMore;
    if (threadLoaded) setCachedThread<Message>(ticketId, { messages, hasMore });
  }, [messages, hasMore, threadLoaded, ticketId]);

  // Every request of this view is aborted when it unmounts (ticket switch).
  // A fresh controller per mount (dev Strict Mode mounts twice — reusing an
  // aborted one would kill every later request).
  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;
    return () => {
      controller.abort();
      // Locks don't outlive the mount (dev Strict Mode remounts with the
      // same refs — a held lock would make the second mount skip its fetch).
      newerInFlight.current = null;
      olderInFlight.current = false;
    };
  }, []);

  // Aborted on unmount OR after FETCH_TIMEOUT_MS (body read included).
  const getJson = useCallback(async (url: string) => {
    const parent = abortRef.current.signal;
    const ctrl = new AbortController();
    const onParentAbort = () => ctrl.abort();
    if (parent.aborted) ctrl.abort();
    else parent.addEventListener('abort', onParentAbort, { once: true });
    const timer = setTimeout(() => ctrl.abort(new DOMException('Request timed out', 'TimeoutError')), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, { headers: BACKGROUND_POLL_HEADERS, signal: ctrl.signal, cache: 'no-store' });
      if (res.status === 401) {
        sessionExpiredRef.current = true;
        setSessionExpired(true);
        throw new Error('Session expired');
      }
      if (res.status === 404) {
        setNotFound(true);
        return null;
      }
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      return await res.json();
    } finally {
      clearTimeout(timer);
      parent.removeEventListener('abort', onParentAbort);
    }
  }, []);

  // Ticket, readers, notes, status-history events — everything but the
  // thread itself (?messages=none).
  const loadMeta = useCallback(() => {
    return getJson(`/api/tickets/${ticketId}?messages=none`)
      .then((data) => {
        if (!data) return;
        metaFailsRef.current = 0;
        setLoadError(null);
        const same = <T,>(prev: T, next: T) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
        setTicket((prev) => same(prev, data.ticket as TicketDetail));
        setReaders((prev) => same(prev, (data.readers ?? []) as Reader[]));
        setNotes((prev) => (data.notes ? same(prev, data.notes as Note[]) : null));
        setEvents((prev) => same(prev, (data.events ?? []) as SystemEvent[]));
        setMeId(typeof data.meId === 'number' ? data.meId : null);
        // Snapshot once per open. Someone who never opened this ticket
        // falls back to the team's pointer (no divider over old history).
        setReadSnap((prev) => prev ?? (Number(data.myReadId) || Number(data.ticket?.staffReadMessageId) || 0));
      })
      .catch((err) => {
        if (isAbort(err)) return;
        // One failed poll (a network blip, a request stuck behind other tabs)
        // fixes itself on the next one 4s later: only say so after
        // META_FAILS_BEFORE_ERROR failures in a row.
        metaFailsRef.current += 1;
        if (metaFailsRef.current >= META_FAILS_BEFORE_ERROR) setLoadError('Could not load this ticket. Try refreshing the page.');
      });
  }, [getJson, ticketId]);

  // Polling: only messages newer than the newest we hold.
  // { latest: true }: the fresh latest page instead, merged by id — used on
  // open and on wake, so nothing depends on the cached thread's cursor (a
  // stale cache or a message saved out of id order still shows up).
  // { force: true }: take over from a request that may be stuck.
  const loadNewer = useCallback(
    (opts: { latest?: boolean; force?: boolean } = {}) => {
      if (newerInFlight.current && !opts.force) return Promise.resolve();
      const token = {};
      newerInFlight.current = token;
      const newest = messagesRef.current.at(-1)?.id;
      // An empty thread (fresh ticket — the leader's details live on the
      // ticket, not as a message) has no id to page after: ask for the first
      // page, so the leader's first reply shows here without a reload.
      const latest = opts.latest || newest == null;
      const url = latest ? `/api/tickets/${ticketId}/messages?limit=${PAGE_SIZE}` : `/api/tickets/${ticketId}/messages?after_id=${newest}`;
      return getJson(url)
        .then((data) => {
          if (!data) return;
          const incoming = (data.messages ?? []) as Message[];
          const known = new Set(messagesRef.current.map((m) => m.id));
          const hasNew = incoming.some((m) => !known.has(m.id));
          if (hasNew) {
            if (wasNearBottomRef.current) stickToBottom.current = true;
            else setNewPill(true);
          }
          if (latest) {
            const more = Boolean(data.has_more);
            // More than a page arrived since what we hold: there may be a
            // hole between the two, so start over from the latest page
            // (older ones load on scroll-up as usual).
            const gap = newest != null && more && incoming.length > 0 && incoming[0].id > newest;
            if (newest == null || gap) {
              hasMoreRef.current = more;
              setHasMore(more);
            }
            if (gap) {
              setMessages(incoming);
              return;
            }
          }
          if (incoming.length > 0) setMessages((prev) => mergeMessages(prev, incoming));
        })
        .catch(() => {})
        .finally(() => {
          if (newerInFlight.current === token) newerInFlight.current = null;
        });
    },
    [getJson, ticketId]
  );

  // First open: the latest page — or the cache instantly, then the fresh
  // latest page merged over it.
  useEffect(() => {
    loadMeta();
    if (getCachedThread<Message>(ticketId)) {
      loadNewer({ latest: true, force: true });
      return;
    }
    getJson(`/api/tickets/${ticketId}/messages?limit=${PAGE_SIZE}`)
      .then((data) => {
        if (!data) return;
        setMessages((prev) => mergeMessages(prev, data.messages as Message[]));
        setHasMore(Boolean(data.has_more));
        setThreadLoaded(true);
      })
      .catch((err) => {
        if (!isAbort(err)) setLoadError('Could not load this conversation. Try refreshing the page.');
      });
  }, [getJson, loadMeta, loadNewer, ticketId]);

  // One older page, prepended without moving what the reader is looking at.
  // Resolves to "there is still more".
  const loadOlder = useCallback(
    (limit = PAGE_SIZE): Promise<boolean> => {
      const oldest = messagesRef.current[0]?.id;
      if (oldest == null || !hasMoreRef.current || olderInFlight.current) return Promise.resolve(false);
      olderInFlight.current = true;
      setLoadingOlder(true);
      return getJson(`/api/tickets/${ticketId}/messages?before_id=${oldest}&limit=${limit}`)
        .then((data) => {
          if (!data) return false;
          const el = threadRef.current;
          if (el) restoreScroll.current = { height: el.scrollHeight, top: el.scrollTop };
          const more = Boolean(data.has_more);
          hasMoreRef.current = more;
          setMessages((prev) => mergeMessages(prev, data.messages as Message[]));
          setHasMore(more);
          return more;
        })
        .catch(() => false)
        .finally(() => {
          olderInFlight.current = false;
          setLoadingOlder(false);
        });
    },
    [getJson, ticketId]
  );

  // In-chat search covers the whole thread: pull in the rest of the history
  // (big pages) the first time someone searches.
  const loadAllOlder = useCallback(async () => {
    while (hasMoreRef.current && !olderInFlight.current) {
      const more = await loadOlder(200);
      if (!more) break;
    }
  }, [loadOlder]);

  // Poll every 4s while the tab is visible (useVisibilityPolling pauses on a
  // hidden tab): meta always (status, ticks), new messages unless the ticket
  // is final — a leader Reopen flips the status back and it resumes.
  useVisibilityPolling(() => {
    if (sessionExpiredRef.current) return;
    loadMeta();
    if (!ticketFinalRef.current) loadNewer();
  }, POLL_INTERVAL_MS);

  // Coming back (tab visible again, window focus, network back online):
  // drop whatever lock an idle/sleeping tab may have left behind and pull
  // the fresh latest page.
  useEffect(() => {
    const wake = () => {
      if (document.visibilityState !== 'visible' || sessionExpiredRef.current) return;
      const now = Date.now();
      if (now - lastWakeSync.current < WAKE_SYNC_MIN_GAP_MS) return;
      lastWakeSync.current = now;
      loadMeta();
      loadNewer({ latest: true, force: true });
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('online', wake);
    };
  }, [loadMeta, loadNewer]);

  const refreshAll = useCallback(() => {
    loadMeta();
    loadNewer();
  }, [loadMeta, loadNewer]);

  // The chat card (and so threadRef) mounts only once the ticket loads.
  const chatReady = ticket != null;

  // Infinite scroll up: a sentinel above the oldest message, observed with
  // a 300px margin so the next page arrives before the reader hits the top.
  useEffect(() => {
    const root = threadRef.current;
    const sentinel = topSentinelRef.current;
    if (!root || !sentinel || !threadLoaded || !hasMore) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && initialScrollDone.current) loadOlder();
      },
      { root, rootMargin: `${PREFETCH_MARGIN_PX}px 0px 0px 0px` }
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [threadLoaded, hasMore, loadOlder, chatReady]);

  // Divider: once my read snapshot is known, make sure the first unread
  // leader message is loaded (pull older pages if it's further back — up to
  // 1,000 messages), then fix the divider for the rest of this open.
  useEffect(() => {
    if (readSnap == null || !threadLoaded || divider !== undefined) return;
    let cancelled = false;
    (async () => {
      for (let i = 0; i < 5; i++) {
        const first = messagesRef.current[0];
        if (!first || first.id <= readSnap || !hasMoreRef.current) break;
        await loadOlder(200);
      }
      if (cancelled) return;
      const unread = messagesRef.current.filter((m) => m.senderRole === 'leader' && m.id > readSnap);
      setDivider(unread.length > 0 ? { id: unread[0].id, count: unread.length } : null);
    })();
    return () => {
      cancelled = true;
    };
  }, [readSnap, threadLoaded, divider, loadOlder]);

  const nearBottom = useCallback(() => {
    const el = threadRef.current;
    return !!el && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_THRESHOLD_PX;
  }, []);

  // Read receipt: the newest message has been on screen (scrolled to the
  // bottom, tab visible) for ~1s → advance my read pointer.
  const scheduleRead = useCallback(() => {
    if (readTimer.current) return;
    readTimer.current = setTimeout(() => {
      readTimer.current = null;
      const newest = messagesRef.current.at(-1)?.id ?? 0;
      if (!initialScrollDone.current || document.visibilityState !== 'visible' || !nearBottom() || newest <= acked.current.read) return;
      acked.current.read = newest;
      void sendTicketAcks([{ ticketId: Number(ticketId), read: newest }]);
    }, 1000);
  }, [nearBottom, ticketId]);
  useEffect(() => () => {
    if (readTimer.current) clearTimeout(readTimer.current);
  }, []);

  // Delivered (rendered here) + opened (clears the team's unread dot) —
  // after paint, tab visible, whenever newer messages are on the page.
  useEffect(() => {
    if (!threadLoaded || !chatReady) return;
    const send = () => {
      if (document.visibilityState !== 'visible') return;
      const newest = messagesRef.current.at(-1)?.id ?? 0;
      const ack: TicketAck = { ticketId: Number(ticketId) };
      if (newest > acked.current.delivered) ack.delivered = acked.current.delivered = newest;
      if (newest > acked.current.opened) ack.opened = acked.current.opened = newest;
      if (ack.delivered || ack.opened) void sendTicketAcks([ack]);
      scheduleRead();
    };
    const raf = requestAnimationFrame(send);
    document.addEventListener('visibilitychange', send);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', send);
    };
  }, [messages, threadLoaded, chatReady, ticketId, scheduleRead]);

  // Scroll bookkeeping after each list change, before paint: first render →
  // the "Unread messages" divider if there is one, else the bottom (no
  // animation); prepend → restore the reader's position
  // (newHeight − oldHeight + oldTop); append while at the bottom → follow.
  useLayoutEffect(() => {
    const el = threadRef.current;
    if (!el || messages.length === 0) return;
    if (!initialScrollDone.current) {
      if (divider === undefined) return;
      restoreScroll.current = null;
      const d = dividerElRef.current;
      if (d) {
        el.scrollTop += d.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
      } else {
        el.scrollTop = el.scrollHeight;
      }
      initialScrollDone.current = true;
      wasNearBottomRef.current = nearBottom();
      return;
    }
    if (restoreScroll.current) {
      const { height, top } = restoreScroll.current;
      restoreScroll.current = null;
      el.scrollTop = el.scrollHeight - height + top;
      return;
    }
    if (stickToBottom.current) {
      stickToBottom.current = false;
      el.scrollTop = el.scrollHeight;
    }
    // chatReady: the chat card (and so threadRef) only mounts once the
    // ticket itself has loaded — messages can arrive first.
  }, [messages, outbox, chatReady, divider, nearBottom]);

  function handleThreadScroll() {
    const near = nearBottom();
    wasNearBottomRef.current = near;
    if (near) {
      setNewPill(false);
      scheduleRead();
    }
  }

  function scrollToBottom() {
    const el = threadRef.current;
    if (!el) return;
    wasNearBottomRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setNewPill(false);
  }

  // Stable callbacks for the memoized rows.
  const leaderNameRef = useRef('Leader');
  useEffect(() => {
    leaderNameRef.current = ticket?.leaderName ?? ticket?.submittedByUsername ?? 'Leader';
  }, [ticket]);
  const openImage = useCallback((m: Message) => {
    if (!m.attachmentUrl) return;
    const isStaffMsg = m.senderRole === 'staff';
    setViewer({ url: m.attachmentUrl, caption: m.message, who: isStaffMsg ? (m.senderName ?? 'Staff') : leaderNameRef.current, when: formatDateTime(m.createdAt), isStaff: isStaffMsg });
  }, []);
  const registerMessage = useCallback((id: number, el: HTMLElement | null) => {
    if (el) messageEls.current.set(id, el);
    else messageEls.current.delete(id);
  }, []);
  // Quoted reply: the message being answered (composer bar) + jump to a
  // quoted original when it's loaded in the thread.
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const startReply = useCallback((m: Message) => {
    setReplyingTo(m);
    inputRef.current?.focus();
  }, []);
  const jumpTo = useCallback((id: number) => {
    const el = messageEls.current.get(id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('tkd-jump');
    setTimeout(() => el.classList.remove('tkd-jump'), 1400);
  }, []);

  // Menus / popovers close on outside click.
  useEffect(() => {
    if (!menuOpen && !seenOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuOpen && menuRef.current && !menuRef.current.contains(target)) setMenuOpen(false);
      if (seenOpen && seenRef.current && !seenRef.current.contains(target)) setSeenOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen, seenOpen]);

  // Pending image preview URL is ours to free.
  useEffect(() => {
    return () => {
      if (pending) URL.revokeObjectURL(pending.url);
    };
  }, [pending]);

  function attachFile(file: File | null | undefined) {
    if (!file) return;
    const problem = validateImagePick(file);
    if (problem) {
      setSendError(problem);
      return;
    }
    setSendError(null);
    setPending({ file, url: URL.createObjectURL(file) });
    inputRef.current?.focus();
  }

  function clearPending() {
    setPending(null);
  }

  const patchOut = useCallback((key: string, patch: Partial<OutItem>) => {
    setOutbox((prev) => prev.map((o) => (o.key === key ? { ...o, ...patch } : o)));
  }, []);

  // One outbox item: compress + upload the image (watchdogs: 30s without
  // progress / 3 min total), then post the message (30s). It only leaves the
  // outbox — and becomes a real ✓ message — once the server has stored it.
  const runSend = useCallback(
    async (key: string) => {
      const item = outboxRef.current.find((o) => o.key === key);
      if (!item) return;
      patchOut(key, { status: 'sending', error: null, progress: item.image && !item.attachmentId ? 0 : null });
      try {
        let attachmentId = item.attachmentId;
        if (item.image && !attachmentId) {
          const prepared = await prepareImage(item.image.file);
          attachmentId = await uploadTicketImage(ticketId, prepared, (pct) => patchOut(key, { progress: pct }), abortRef.current.signal);
          // Kept, so Retry after a failed post doesn't upload again.
          patchOut(key, { attachmentId, progress: 100 });
        }
        const res = await postWithTimeout(
          `/api/tickets/${ticketId}/messages`,
          { message: item.text, ...(attachmentId ? { attachmentId } : {}), ...(item.replyTo ? { replyToId: item.replyTo.id } : {}) },
          abortRef.current.signal
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not send your message.');
        const created = data.message as Message | undefined;
        if (item.image && created?.id) {
          const { id } = created;
          const url = item.image.url;
          localUrls.current.push(url);
          setLocalImages((prev) => new Map(prev).set(id, url));
        }
        if (wasNearBottomRef.current) stickToBottom.current = true;
        setMessages((prev) => mergeMessages(prev, (data.messages ?? []) as Message[]));
        setOutbox((prev) => prev.filter((o) => o.key !== key));
        if (data.autoStatus) setTicket((prev) => (prev ? { ...prev, status: data.autoStatus } : prev));
        loadMeta();
      } catch (err) {
        if (isAbort(err)) return;
        patchOut(key, { status: 'failed', progress: null, error: err instanceof Error ? err.message : 'Could not send your message.' });
      }
    },
    [loadMeta, patchOut, ticketId]
  );

  const enqueueSend = useCallback(
    (key: string) => {
      sendChain.current = sendChain.current.then(() => runSend(key));
    },
    [runSend]
  );

  function handleSend() {
    const text = draft.trim();
    if (!text && !pending) return;
    setSendError(null);
    const item: OutItem = {
      key: `out-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      text,
      // Its own object URL — the composer's preview is freed when cleared.
      image: pending ? { file: pending.file, url: URL.createObjectURL(pending.file) } : null,
      attachmentId: null,
      status: 'sending',
      progress: pending ? 0 : null,
      error: null,
      createdAt: new Date().toISOString(),
      replyTo: replyingTo ? previewOf(replyingTo) : null,
    };
    outboxRef.current = [...outboxRef.current, item];
    setOutbox(outboxRef.current);
    wasNearBottomRef.current = true;
    stickToBottom.current = true;
    setNewPill(false);
    setDraft('');
    setReplyingTo(null);
    clearPending();
    enqueueSend(item.key);
  }

  function discardOut(key: string) {
    const item = outboxRef.current.find((o) => o.key === key);
    if (item?.image) URL.revokeObjectURL(item.image.url);
    setOutbox((prev) => prev.filter((o) => o.key !== key));
  }

  async function handleStatusChange(status: Status) {
    if (!ticket || status === ticket.status || statusUpdating) return;
    setStatusUpdating(true);
    setStatusError(null);
    try {
      const res = await fetch(`/api/tickets/${ticketId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update status.');
      setTicket((prev) => (prev ? { ...prev, status } : prev));
      stickToBottom.current = wasNearBottomRef.current;
      refreshAll();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not update status.';
      setStatusError(message);
      throw err instanceof Error ? err : new Error(message);
    } finally {
      setStatusUpdating(false);
    }
  }

  // Staff "Urgent" (Details card): tells the LEADER a quick reply is needed —
  // shown on the agent app. Optimistic; reverted on failure.
  async function toggleReplyUrgent() {
    if (!ticket || urgentSaving) return;
    const prev = ticket.replyUrgentAt;
    const urgent = !prev;
    setUrgentSaving(true);
    setTicket((t) => (t ? { ...t, replyUrgentAt: urgent ? new Date().toISOString() : null } : t));
    try {
      const res = await fetch(`/api/tickets/${ticketId}/reply-urgent`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urgent }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update Urgent.');
      setTicket((t) => (t ? { ...t, replyUrgentAt: data.replyUrgentAt ?? null } : t));
    } catch (err) {
      setTicket((t) => (t ? { ...t, replyUrgentAt: prev } : t));
      setToast({ type: 'error', message: err instanceof Error ? err.message : 'Could not update Urgent.' });
    } finally {
      setUrgentSaving(false);
    }
  }

  // Rejecting sends the leader a real explanatory message and closes the
  // ticket — its own POST .../reject endpoint (see that route).
  async function handleReject() {
    if (!ticket || statusUpdating) return;
    setStatusUpdating(true);
    setStatusError(null);
    try {
      const res = await fetch(`/api/tickets/${ticketId}/reject`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not reject this ticket.');
      setTicket((prev) => (prev ? { ...prev, status: 'rejected' } : prev));
      stickToBottom.current = wasNearBottomRef.current;
      refreshAll();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not reject this ticket.';
      setStatusError(message);
      throw err instanceof Error ? err : new Error(message);
    } finally {
      setStatusUpdating(false);
    }
  }

  async function copyText(text: string, label = 'Copied') {
    try {
      await navigator.clipboard.writeText(text);
      setToast({ type: 'success', message: label });
    } catch {
      setToast({ type: 'error', message: 'Could not copy — your browser blocked clipboard access.' });
    }
  }

  // Back to the list as it was left: through history when this ticket was
  // opened from a list row (that entry's URL carries the filters + search,
  // and its scroll is restored), else to the last list query remembered
  // (e.g. a reload here, or arriving from a notification).
  // `query` = an explicit new search ("Leader's other tickets").
  function goToQueue(query?: string) {
    markLeftThread();
    if (query) {
      router.push(`/staff/tickets?q=${encodeURIComponent(query)}`);
      return;
    }
    if (wasOpenedFromList(Number(ticketId)) && window.history.length > 1) {
      setOpenedFromList(null);
      router.back();
      return;
    }
    router.push(`/staff/tickets${getListQuery()}`);
  }
  // Latest goToQueue for the Esc listener below (no re-subscribe per render).
  const goToQueueRef = useRef(goToQueue);
  useEffect(() => {
    goToQueueRef.current = goToQueue;
  });

  // Esc = back to the queue. Anything open closes first instead (image
  // viewer / confirm / reassign dialogs handle their own Esc; menus, the
  // Seen-by popover and search close here), and Esc while typing in a box
  // just leaves the box — so a draft is never lost to a stray Esc.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (viewer || confirmSettleOpen || confirmRejectOpen || reassignOpen) return;
      if (menuOpen || seenOpen || searchOpen) {
        setMenuOpen(false);
        setSeenOpen(false);
        setSearchOpen(false);
        return;
      }
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) {
        el.blur();
        return;
      }
      goToQueueRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [viewer, confirmSettleOpen, confirmRejectOpen, reassignOpen, menuOpen, seenOpen, searchOpen]);

  // In-chat search: one result per message containing the query; arrows
  // step through them (newest = start), scrolling each into view.
  const searchQuery = searchOpen ? searchQ.trim() : '';
  const searchHits = useMemo(() => {
    if (!searchQuery) return [] as number[];
    const q = searchQuery.toLowerCase();
    return messages.filter((m) => m.senderRole !== 'system' && m.message.toLowerCase().includes(q)).map((m) => m.id);
  }, [messages, searchQuery]);
  const activeHit = searchHits.length > 0 ? searchHits[Math.min(searchIdx, searchHits.length - 1)] : null;

  function stepSearch(dir: -1 | 1) {
    if (searchHits.length === 0) return;
    const next = (Math.min(searchIdx, searchHits.length - 1) + dir + searchHits.length) % searchHits.length;
    setSearchIdx(next);
    messageEls.current.get(searchHits[next])?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function onSearchChange(value: string) {
    setSearchQ(value);
    if (value.trim() && hasMoreRef.current) loadAllOlder();
    const q = value.trim().toLowerCase();
    const hits = q ? messages.filter((m) => m.senderRole !== 'system' && m.message.toLowerCase().includes(q)).map((m) => m.id) : [];
    setSearchIdx(Math.max(0, hits.length - 1));
    if (hits.length > 0) requestAnimationFrame(() => messageEls.current.get(hits[hits.length - 1])?.scrollIntoView({ block: 'center' }));
  }

  if (notFound) {
    return (
      <div className="flex h-full w-full items-center justify-center px-6">
        <div className="flex w-full max-w-[420px] flex-col items-center rounded-xl border border-border bg-white p-8 text-center dark:bg-[#12151D]">
          <p className="text-sm font-bold text-foreground">Ticket not found</p>
          <button type="button" onClick={() => goToQueue()} className="mt-6 rounded-lg bg-foreground px-4 py-2.5 text-xs font-bold text-background">
            Back to tickets
          </button>
        </div>
      </div>
    );
  }

  const isFinal = !!ticket && FINAL_STATUSES.includes(ticket.status);
  const canSettle = !!ticket?.canSettle;
  const leaderName = ticket?.leaderName ?? ticket?.submittedByUsername ?? 'Leader';
  const statusMeta = ticket ? STATUS_META[ticket.status] : null;
  const hasDraft = draft.trim().length > 0 || !!pending;

  // Latest of our messages that a leader-side reader has seen → "Seen by".
  let lastSeenStaffMsg: Message | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.senderRole === 'staff' && receiptOf(m, readers) === 'seen') {
      lastSeenStaffMsg = m;
      break;
    }
  }
  const seenBy = lastSeenStaffMsg
    ? readers
        .filter((r) => r.readId >= lastSeenStaffMsg!.id)
        .sort((a, b) => new Date(a.seenAt!).getTime() - new Date(b.seenAt!).getTime())
    : [];
  // Image-only messages sent close together → one album (never across the
  // unread divider or the "Seen by" line).
  const albums = groupAlbums(
    messages,
    (id) => divider?.id === id,
    (id) => lastSeenStaffMsg?.id === id
  );

  return (
    <div className="tkd flex h-full min-w-0 flex-col overflow-hidden px-4 pb-6 md:px-[28px] md:pb-8">
      <style>{TKD_CSS}</style>
      <div className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col overflow-hidden">
        {/* Top bar — unchanged: breadcrumb + refresh / theme / account. */}
        <div className="mb-[18px] flex shrink-0 items-center justify-between gap-3 border-b border-border pb-[14px] pt-14 md:pt-[14px]">
          <div className="min-w-0">
            <h1 className="truncate text-[14px] font-bold leading-tight">
              <span className="font-medium text-muted-foreground">Tickets</span>
              <span className="font-medium text-muted-foreground"> / </span>
              <span className="text-foreground">{ticket ? formatTicketId(ticket.id) : ''}</span>
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <button
              type="button"
              onClick={() => refreshAll()}
              aria-label="Refresh"
              title="Refresh"
              className="flex h-[22px] w-[22px] items-center justify-center rounded-md border border-[#DEE1E8] dark:border-[#262B38] bg-[#F1F2F5] dark:bg-[#1A1E29] text-foreground hover:text-[var(--ui-accent)] hover:border-[var(--ui-accent)]"
            >
              <RefreshCw size={11} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle light and dark mode"
              title="Toggle light and dark mode"
              className="flex h-[22px] w-[22px] items-center justify-center rounded-md border border-[#DEE1E8] dark:border-[#262B38] bg-[#F1F2F5] dark:bg-[#1A1E29] text-foreground hover:text-[var(--ui-accent)] hover:border-[var(--ui-accent)]"
            >
              {theme === 'dark' ? <Sun size={11} strokeWidth={1.75} /> : <Moon size={11} strokeWidth={1.75} />}
            </button>
            <AccountMenu compact />
          </div>
        </div>

        {sessionExpired ? (
          <div className="mb-4 shrink-0 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
            Your session has expired, so new messages can&apos;t load.{' '}
            <a href="/login" className="font-semibold underline">
              Sign in again
            </a>
          </div>
        ) : (
          loadError && <div className="mb-4 shrink-0 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">{loadError}</div>
        )}

        {!ticket && !loadError && !sessionExpired && (
          <div className="flex flex-1 items-center justify-center text-muted-foreground">
            <Loader2 size={20} className="animate-spin" strokeWidth={1.75} />
          </div>
        )}

        {ticket && statusMeta && (
          // Desktop: two columns, the page itself never scrolls (chat and
          // right column scroll inside). Narrow: the right column stacks
          // under the chat and this wrapper scrolls.
          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto md:flex-row md:overflow-hidden">
            {/* ───────────── Left: chat card ───────────── */}
            <main className="flex h-[78vh] min-w-0 shrink-0 flex-col overflow-hidden rounded-[18px] border border-[#E7E9EE] bg-white shadow-[0_1px_2px_rgba(11,18,32,0.04),0_12px_32px_-20px_rgba(11,18,32,0.15)] dark:border-[#262B38] dark:bg-[#12151D] dark:shadow-none md:h-auto md:flex-1">
              <header className="flex h-16 shrink-0 items-center gap-3 border-b border-[#E7E9EE] px-5 dark:border-[#262B38]">
                <button type="button" onClick={() => goToQueue()} aria-label="Back to tickets" aria-keyshortcuts="Escape" title="Back to tickets (Esc)" className={ICON_BTN}>
                  <ChevronLeft size={18} strokeWidth={2} />
                </button>
                <div className="relative grid h-[38px] w-[38px] shrink-0 place-items-center rounded-full bg-[#E8EDFF] text-[13px] font-bold text-[#2B59FF] dark:bg-[#2B59FF]/20 dark:text-[#8FA8FF]" aria-hidden>
                  {initials(leaderName)}
                  <span
                    className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-white dark:border-[#12151D] ${ticket.leaderPresence?.online ? 'bg-[#12B76A]' : 'bg-[#C4C9D4] dark:bg-[#4B5263]'}`}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-[15px] font-semibold text-[#0B1220] dark:text-white">{leaderName}</h2>
                  <PresenceLine presence={ticket.leaderPresence ?? null} />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSearchOpen((v) => !v);
                    setSearchQ('');
                  }}
                  aria-label="Search in chat"
                  aria-pressed={searchOpen}
                  title="Search in chat"
                  className={`${ICON_BTN} ${searchOpen ? '!bg-[#F4F5F7] dark:!bg-[#1A1E29]' : ''}`}
                >
                  <Search size={16} strokeWidth={2} />
                </button>
                <div ref={menuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setMenuOpen((v) => !v)}
                    aria-label="More actions"
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    title="More"
                    className={`${ICON_BTN} ${menuOpen ? '!bg-[#F4F5F7] dark:!bg-[#1A1E29]' : ''}`}
                  >
                    <MoreHorizontal size={16} strokeWidth={2} />
                  </button>
                  {menuOpen && (
                    <div role="menu" className="absolute right-0 top-[42px] z-30 w-[250px] rounded-xl border border-[#E7E9EE] bg-white p-1.5 shadow-[0_20px_40px_-16px_rgba(11,18,32,0.3),0_2px_6px_rgba(11,18,32,0.06)] dark:border-[#262B38] dark:bg-[#12151D]">
                      <MenuItem
                        icon={<Link2 size={16} />}
                        label="Copy ticket link"
                        hint="Share this conversation"
                        onClick={() => {
                          setMenuOpen(false);
                          copyText(`${window.location.origin}/staff/tickets/${ticket.id}`);
                        }}
                      />
                      {canSettle && (
                        <MenuItem
                          icon={<UserRoundCog size={16} />}
                          label="Reassign"
                          hint={isFinal ? 'Not available on a closed ticket' : `Now: ${ticket.assigneeName ?? 'Unassigned'}`}
                          disabled={isFinal}
                          onClick={() => {
                            setMenuOpen(false);
                            setReassignOpen(true);
                          }}
                        />
                      )}
                      <div className="mx-1.5 my-1 h-px bg-[#EEF0F3] dark:bg-[#262B38]" />
                      <MenuItem
                        icon={<Users size={16} />}
                        label="Leader's other tickets"
                        hint={`Queue filtered to ${leaderName}`}
                        onClick={() => {
                          setMenuOpen(false);
                          goToQueue(leaderName);
                        }}
                      />
                    </div>
                  )}
                </div>
              </header>

              {searchOpen && (
                <div className="flex shrink-0 items-center gap-2 border-b border-[#E7E9EE] px-5 py-2 dark:border-[#262B38]">
                  <div className="flex h-9 flex-1 items-center gap-2 rounded-[10px] bg-[#F4F5F7] px-3 text-[#6B7280] shadow-[inset_0_0_0_1px_#E7E9EE] dark:bg-[#1A1E29] dark:shadow-[inset_0_0_0_1px_#262B38]">
                    <Search size={15} aria-hidden />
                    <label htmlFor="tkd-chat-q" className="sr-only">
                      Search in this conversation
                    </label>
                    <input
                      id="tkd-chat-q"
                      autoFocus
                      value={searchQ}
                      onChange={(e) => onSearchChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') stepSearch(e.shiftKey ? 1 : -1);
                        if (e.key === 'Escape') setSearchOpen(false);
                      }}
                      placeholder="Search in this conversation"
                      className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-[#8A9099]"
                    />
                  </div>
                  <span className="min-w-[72px] text-right text-[12px] text-[#6B7280] dark:text-[#9AA3B2]" aria-live="polite">
                    {searchQuery ? (searchHits.length === 0 ? 'No results' : `${Math.min(searchIdx, searchHits.length - 1) + 1} of ${searchHits.length}`) : ''}
                  </span>
                  <button type="button" onClick={() => stepSearch(-1)} disabled={searchHits.length === 0} aria-label="Previous result" className="tkd-b tkd-icon grid h-[30px] w-[30px] place-items-center rounded-lg text-[#4B5563] disabled:opacity-40 dark:text-[#C3C9D4]">
                    <ChevronUp size={16} />
                  </button>
                  <button type="button" onClick={() => stepSearch(1)} disabled={searchHits.length === 0} aria-label="Next result" className="tkd-b tkd-icon grid h-[30px] w-[30px] place-items-center rounded-lg text-[#4B5563] disabled:opacity-40 dark:text-[#C3C9D4]">
                    <ChevronDown size={16} />
                  </button>
                  <button type="button" onClick={() => setSearchOpen(false)} aria-label="Close search" className="tkd-b tkd-icon grid h-[30px] w-[30px] place-items-center rounded-lg text-[#4B5563] dark:text-[#C3C9D4]">
                    <X size={16} />
                  </button>
                </div>
              )}

              {/* Messages (the only scrolling part) + drop zone */}
              <div
                className="relative flex min-h-0 flex-1 flex-col"
                onDragEnter={(e) => {
                  if (!canSettle || isFinal || !e.dataTransfer.types.includes('Files')) return;
                  e.preventDefault();
                  dragDepth.current += 1;
                  setDragging(true);
                }}
                onDragOver={(e) => {
                  if (dragging) e.preventDefault();
                }}
                onDragLeave={() => {
                  dragDepth.current = Math.max(0, dragDepth.current - 1);
                  if (dragDepth.current === 0) setDragging(false);
                }}
                onDrop={(e) => {
                  if (!dragging) return;
                  e.preventDefault();
                  dragDepth.current = 0;
                  setDragging(false);
                  attachFile(Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/')) ?? e.dataTransfer.files[0]);
                }}
              >
                {dragging && (
                  <div className="pointer-events-none absolute inset-2.5 z-10 grid place-items-center rounded-[14px] border-2 border-dashed border-[#3390EC] bg-[#3390EC]/[0.08] text-[14px] font-semibold text-[#1E6FC4] dark:text-[#7DB8F2]">
                    Drop image to send
                  </div>
                )}
                {/* Floats over the list (takes no space), so showing/hiding it
                    never moves the messages while a page is prepended. */}
                {loadingOlder && (
                  <div className="pointer-events-none absolute left-1/2 top-2 z-10 -translate-x-1/2 rounded-full bg-white/90 p-1.5 text-[#8A9099] shadow-sm dark:bg-[#1A1E29]/90" role="status" aria-label="Loading older messages">
                    <Loader2 size={16} className="animate-spin" />
                  </div>
                )}
                <div
                  ref={threadRef}
                  onScroll={handleThreadScroll}
                  className={`flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 pb-2 pt-5 [overflow-anchor:none] md:px-7 ${
                    threadLoaded && messages.length > 0 && divider === undefined ? 'invisible' : ''
                  }`}
                >
                  {/* Infinite scroll up: observed with a 300px margin (see the
                      IntersectionObserver effect). overflow-anchor is off so
                      only our own scroll restore moves the view on prepend. */}
                  {threadLoaded && hasMore && <div ref={topSentinelRef} aria-hidden className="h-px w-full shrink-0" />}
                  {threadLoaded && !hasMore && messages.length > 0 && (
                    <div className="shrink-0 self-center py-1 text-[11px] font-medium text-[#8A9099] dark:text-[#6B7280]">Start of conversation</div>
                  )}
                  {!threadLoaded && <ThreadSkeleton />}
                  {threadLoaded && messages.length === 0 && <p className="py-6 text-center text-[13px] text-muted-foreground">No messages yet. Send one below.</p>}
                  {messages.map((m, i) => {
                    const album = albums.get(m.id);
                    if (album === null) return null; // drawn by its album's first message
                    const last = album ? album[album.length - 1] : m;
                    const prev = messages[i - 1];
                    const next = messages[i + (album ? album.length : 1)];
                    const showDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
                    const sameAsNext = !!next && next.senderRole === m.senderRole && next.senderId === m.senderId && dayKey(next.createdAt) === dayKey(last.createdAt);
                    const sameAsPrev = !showDay && !!prev && prev.senderRole === m.senderRole && prev.senderId === m.senderId;
                    if (album)
                      return (
                        <Fragment key={m.id}>
                          {divider?.id === m.id && (
                            <div ref={dividerElRef} className="my-1.5 flex shrink-0 items-center gap-3" role="separator">
                              <span className="h-px flex-1 bg-[#3390EC]/30" />
                              <span className="rounded-full bg-[#3390EC]/10 px-3 py-1 text-[12px] font-semibold text-[#1E6FC4] dark:text-[#7DB8F2]">
                                {divider.count === 1 ? '1 unread message' : `${divider.count} unread messages`}
                              </span>
                              <span className="h-px flex-1 bg-[#3390EC]/30" />
                            </div>
                          )}
                          <AlbumRow
                            members={album}
                            localImages={localImages}
                            showDay={showDay}
                            firstRow={i === 0}
                            sameAsPrev={sameAsPrev}
                            groupEnd={!sameAsNext}
                            receipt={last.senderRole === 'staff' ? receiptOf(last, readers) : null}
                            leaderName={leaderName}
                            onOpenImage={openImage}
                            register={registerMessage}
                            onReply={canSettle && !isFinal ? startReply : undefined}
                          />
                          {lastSeenStaffMsg?.id === last.id && seenBy.length > 0 && (
                            <SeenByLine seenBy={seenBy} seenRef={seenRef} open={seenOpen} onToggle={() => setSeenOpen((v) => !v)} />
                          )}
                        </Fragment>
                      );
                    return (
                      <Fragment key={m.id}>
                        {divider?.id === m.id && (
                          <div ref={dividerElRef} className="my-1.5 flex shrink-0 items-center gap-3" role="separator">
                            <span className="h-px flex-1 bg-[#3390EC]/30" />
                            <span className="rounded-full bg-[#3390EC]/10 px-3 py-1 text-[12px] font-semibold text-[#1E6FC4] dark:text-[#7DB8F2]">
                              {divider.count === 1 ? '1 unread message' : `${divider.count} unread messages`}
                            </span>
                            <span className="h-px flex-1 bg-[#3390EC]/30" />
                          </div>
                        )}
                        <MessageRow
                          localSrc={localImages.get(m.id) ?? null}
                          m={m}
                          showDay={showDay}
                          firstRow={i === 0}
                          sameAsPrev={sameAsPrev}
                          groupEnd={!sameAsNext}
                          receipt={m.senderRole === 'staff' ? receiptOf(m, readers) : null}
                          isHit={activeHit === m.id}
                          query={searchQuery}
                          leaderName={leaderName}
                          onOpenImage={openImage}
                          register={registerMessage}
                          onReply={canSettle && !isFinal ? startReply : undefined}
                          onJump={jumpTo}
                        />
                        {lastSeenStaffMsg?.id === m.id && seenBy.length > 0 && (
                          <SeenByLine seenBy={seenBy} seenRef={seenRef} open={seenOpen} onToggle={() => setSeenOpen((v) => !v)} />
                        )}
                      </Fragment>
                    );
                  })}
                  {outbox.map((o) => (
                    <OutboxRow key={o.key} item={o} onRetry={() => enqueueSend(o.key)} onDiscard={() => discardOut(o.key)} />
                  ))}
                </div>
                {newPill && (
                  <button
                    type="button"
                    onClick={scrollToBottom}
                    className="tkd-b absolute bottom-3 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-[#2B59FF] px-3 py-1.5 text-[12px] font-semibold text-white shadow-[0_8px_20px_-8px_rgba(43,89,255,0.8)]"
                  >
                    <ArrowDown size={14} /> New message
                  </button>
                )}
              </div>

              {/* Reply bar — fixed at the bottom of the card. */}
              <div className="shrink-0 px-4 pb-4 pt-2 md:px-5">
                {sendError && <p className="mx-1.5 mb-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">{sendError}</p>}
                {!canSettle && !isFinal ? (
                  <p className="py-2 text-center text-[12px] font-medium text-muted-foreground">View only — your role can&apos;t reply to this ticket.</p>
                ) : isFinal ? (
                  <p className="py-2 text-center text-[12px] font-medium text-muted-foreground">
                    {ticket.status === 'rejected'
                      ? 'This ticket was rejected — conversation is closed.'
                      : ticket.status === 'closed_no_response'
                        ? 'This ticket was closed due to no response — conversation is closed.'
                        : 'This ticket is settled — conversation is closed.'}
                  </p>
                ) : (
                  <>
                    {replyingTo && (
                      <div className="mx-1.5 mb-2 flex items-center gap-2.5 rounded-[12px] border border-[#E7E9EE] bg-white py-1.5 pl-3 pr-1.5 dark:border-[#262B38] dark:bg-[#1A1E29]">
                        <Reply size={16} className="shrink-0 text-[#3390EC]" />
                        <div className="min-w-0 flex-1 border-l-[3px] border-[#3390EC] pl-2">
                          <span className="block truncate text-[12px] font-semibold text-[#3390EC]">Replying to {replyWho(previewOf(replyingTo), leaderName)}</span>
                          <span className="block truncate text-[12.5px] text-[#6B7280] dark:text-[#9AA3B2]">{replyingTo.message || (replyingTo.attachmentUrl ? '📷 Photo' : '')}</span>
                        </div>
                        <button type="button" onClick={() => setReplyingTo(null)} aria-label="Cancel reply" className="tkd-b tkd-icon grid h-[30px] w-[30px] shrink-0 place-items-center rounded-lg text-[#6B7280]">
                          <X size={16} />
                        </button>
                      </div>
                    )}
                    {pending && (
                      <div className="mx-1.5 mb-2 flex w-max max-w-full items-center gap-2.5 rounded-[14px] border border-[#E7E9EE] bg-white p-2 dark:border-[#262B38] dark:bg-[#1A1E29]">
                        {/* eslint-disable-next-line @next/next/no-img-element -- local blob: preview of the picked file */}
                        <img src={pending.url} alt="Image to send" className="block h-16 w-16 rounded-[10px] object-cover" />
                        <div className="text-[12px] leading-[1.4] text-[#6B7280] dark:text-[#9AA3B2]">
                          Image ready
                          <br />
                          Add a caption or press send
                        </div>
                        <button type="button" onClick={clearPending} aria-label="Remove image" className="tkd-b tkd-icon grid h-[30px] w-[30px] place-items-center rounded-lg text-[#6B7280] disabled:opacity-40">
                          <X size={16} />
                        </button>
                      </div>
                    )}
                    <div
                      className={`flex items-center gap-1.5 rounded-full border bg-white py-1 pl-1 pr-1 transition-[box-shadow,border-color] duration-150 focus-within:border-[#3390EC]/60 focus-within:shadow-[0_0_0_3px_rgba(51,144,236,0.18),0_8px_24px_-12px_rgba(11,18,32,0.25)] dark:bg-[#1A1E29] ${
                        hasDraft
                          ? 'border-[#3390EC]/60 shadow-[0_0_0_3px_rgba(51,144,236,0.18),0_8px_24px_-12px_rgba(11,18,32,0.25)]'
                          : 'border-[#E7E9EE] shadow-[0_1px_2px_rgba(11,18,32,0.05)] dark:border-[#262B38]'
                      }`}
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          attachFile(e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                      <button type="button" onClick={() => fileInputRef.current?.click()} aria-label="Attach image" title="Attach image" className="tkd-b tkd-icon grid h-[38px] w-[38px] shrink-0 place-items-center rounded-full text-[#8A9099]">
                        <Paperclip size={19} strokeWidth={1.9} />
                      </button>
                      <label htmlFor="tkd-reply" className="sr-only">
                        Message
                      </label>
                      <input
                        id="tkd-reply"
                        ref={inputRef}
                        value={draft}
                        autoComplete="off"
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            handleSend();
                          }
                        }}
                        onPaste={(e) => {
                          const file = Array.from(e.clipboardData.items)
                            .find((it) => it.kind === 'file' && it.type.startsWith('image/'))
                            ?.getAsFile();
                          if (file) {
                            e.preventDefault();
                            attachFile(file);
                          }
                        }}
                        placeholder="Message"
                        className="h-[38px] min-w-0 flex-1 bg-transparent text-[14px] text-[#0B1220] outline-none placeholder:text-[#8A9099] dark:text-[#E8EAEE]"
                      />
                      <button
                        type="button"
                        onClick={handleSend}
                        disabled={!hasDraft}
                        aria-label="Send message"
                        title="Send"
                        className={`tkd-b grid h-10 w-10 shrink-0 place-items-center rounded-full text-white ${
                          hasDraft ? 'bg-[#3390EC] shadow-[0_6px_14px_-6px_rgba(51,144,236,0.9)]' : 'cursor-not-allowed bg-[#3390EC]/35 dark:bg-[#3390EC]/25'
                        }`}
                      >
                        <SendHorizontal size={17} strokeWidth={2} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            </main>

            {/* ───────────── Right: info cards ───────────── */}
            <aside aria-label="Ticket info" className="flex w-full shrink-0 flex-col gap-3 md:w-[340px] md:overflow-y-auto">
              {/* 1. Status + actions — pinned while the cards below scroll */}
              <div className={`${CARD} z-10 shrink-0 px-5 py-4 md:sticky md:top-0 md:shadow-[0_-12px_0_#F7F8FA,0_10px_20px_-14px_rgba(11,18,32,0.3)] md:dark:shadow-[0_-12px_0_#0A0D12]`}>
                <div className={`flex items-center justify-between ${canSettle ? 'mb-3' : ''}`}>
                  <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold ${statusMeta.pill}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`} aria-hidden />
                    {statusMeta.label}
                  </span>
                  <span className="text-[12px] font-medium tabular-nums text-[#6B7280] dark:text-[#9AA3B2]">{formatTicketId(ticket.id)}</span>
                </div>
                {canSettle && (
                  <>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={statusUpdating || isFinal}
                        onClick={() => setConfirmSettleOpen(true)}
                        className="tkd-b tkd-pri flex h-[42px] flex-1 items-center justify-center gap-2 rounded-[11px] bg-[linear-gradient(180deg,#3A66FF,#2B59FF)] text-[14px] font-semibold text-white shadow-[0_8px_20px_-10px_rgba(43,89,255,0.9),inset_0_1px_0_rgba(255,255,255,0.18)] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Check size={17} strokeWidth={2.4} /> Resolve
                      </button>
                      <button
                        type="button"
                        disabled={statusUpdating || isFinal}
                        onClick={() => setConfirmRejectOpen(true)}
                        className="tkd-b tkd-rej h-[42px] rounded-[11px] border border-[#FECDCA] bg-white px-4 text-[13px] font-semibold text-[#B42318] disabled:cursor-not-allowed disabled:opacity-40 dark:border-rose-500/40 dark:bg-transparent dark:text-rose-300"
                      >
                        Reject
                      </button>
                    </div>
                    {statusError && <p className="mt-2 text-[12px] font-medium text-rose-600 dark:text-rose-400">{statusError}</p>}
                  </>
                )}
              </div>

              <AgentsCard ticket={ticket} onCopy={copyText} />

              {/* 3. Details */}
              <div className={`${CARD} shrink-0 p-5`}>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div className={LABEL}>Details</div>
                  {/* Urgent for the LEADER (agent app shows it); gone once the ticket is done */}
                  {!isFinal &&
                    (canSettle ? (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={!!ticket.replyUrgentAt}
                        aria-label="Urgent — leader needs to reply quickly"
                        title={ticket.replyUrgentAt ? 'Urgent: shown to the leader. Click to turn off.' : 'Mark urgent: tells the leader to reply quickly.'}
                        onClick={toggleReplyUrgent}
                        disabled={urgentSaving}
                        className={`inline-flex items-center gap-2 rounded-full border py-1 pl-2.5 pr-1 text-[12px] font-semibold transition-colors disabled:opacity-70 ${
                          ticket.replyUrgentAt
                            ? 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300'
                            : 'border-[#E7E9EE] bg-white text-[#6B7280] hover:bg-[#F7F8FA] dark:border-[#262B38] dark:bg-[#12151D] dark:text-[#9AA3B2] dark:hover:bg-[#1A1E29]'
                        }`}
                      >
                        Urgent
                        <span className={`relative h-[18px] w-[30px] rounded-full transition-colors ${ticket.replyUrgentAt ? 'bg-rose-500' : 'bg-[#D1D5DB] dark:bg-[#3A4150]'}`}>
                          <span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow-sm transition-[left] ${ticket.replyUrgentAt ? 'left-[14px]' : 'left-[2px]'}`} />
                        </span>
                      </button>
                    ) : (
                      ticket.replyUrgentAt && (
                        <span className="inline-flex items-center rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">Urgent</span>
                      )
                    ))}
                </div>
                <dl className="grid grid-cols-[96px_1fr] items-center gap-y-3 text-[13px]">
                  <DetailRow label="Team" value={teamLabel(ticket)} />
                  <DetailRow label="Type" value={TITLE_LABEL[ticket.title]} />
                  {ticket.title === 'agent_concern' && <DetailRow label="Issue" value={ticket.issueType ?? '−'} />}
                  {/* Shop replacement reason (agent app form; older tickets have none) */}
                  {ticket.title === 'shop_replacement' && ticket.issueType && <DetailRow label="Reason" value={ticket.issueType} />}
                  {(ticket.title === 'topup_request' || ticket.title === 'settlement_request') && (
                    <>
                      <DetailRow label="Wallet" value={ticket.requestWallet ?? '−'} />
                      <DetailRow label="Amount" value={formatAmount(ticket.requestAmount)} />
                    </>
                  )}
                  {ticket.title === 'adding_new_account' && (
                    <>
                      <DetailRow label="Daily limit" value={ticket.dailyLimit ? formatAmount(ticket.dailyLimit) : '−'} />
                      <DetailRow label="Limit duration" value={ticket.limitDuration ? DURATION_LABEL[ticket.limitDuration] : '−'} />
                      <DetailRow label="No. of shops" value={ticket.numShops != null ? String(ticket.numShops) : '−'} />
                      {/* 6+ shops template (migration 0059): settlers download it; wiped once the ticket closes (holds PINs). */}
                      {ticket.shopsFile && (
                        <>
                          <dt className="text-[#6B7280] dark:text-[#9AA3B2]">Shops file</dt>
                          <dd className="m-0 flex min-w-0 items-center gap-2 font-medium text-[#0B1220] dark:text-[#E8EAEE]">
                            {ticket.shopsFile.deleted ? (
                              <span className="text-[12px] font-normal text-[#6B7280] dark:text-[#9AA3B2]">Removed when the ticket closed</span>
                            ) : canSettle ? (
                              <a
                                href={`/api/tickets/${ticket.id}/shops-file`}
                                className="inline-flex min-w-0 items-center gap-1.5 rounded-lg border border-[#E7E9EE] px-2.5 py-1 text-[12px] font-semibold hover:bg-[#F7F8FA] dark:border-[#262B38] dark:hover:bg-[#1A1E29]"
                                title={`Download ${ticket.shopsFile.name}`}
                              >
                                <Download size={13} className="shrink-0" />
                                <span className="truncate">{ticket.shopsFile.name}</span>
                              </a>
                            ) : (
                              <span className="truncate">{ticket.shopsFile.name}</span>
                            )}
                          </dd>
                        </>
                      )}
                    </>
                  )}
                </dl>
                {ticket.details && ticket.details.trim() && (
                  <div className="mt-3.5">
                    <div className="mb-1.5 text-[13px] text-[#6B7280] dark:text-[#9AA3B2]">Additional details</div>
                    <div className="whitespace-pre-wrap break-words rounded-[10px] border border-[#EEF0F3] bg-[#F7F8FA] px-3 py-2.5 text-[13px] leading-normal text-[#0B1220] dark:border-[#262B38] dark:bg-[#1A1E29] dark:text-[#E8EAEE]">{ticket.details}</div>
                  </div>
                )}
              </div>

              {/* 4. Status history */}
              <HistoryCard entries={deriveStatusHistory(ticket, events)} />

              {/* 5. Internal notes — settlers only (API returns none otherwise) */}
              {notes && <NotesCard ticketId={ticket.id} notes={notes} meId={meId} onNotes={setNotes} />}
            </aside>
          </div>
        )}
      </div>

      <ConfirmSettleModal isOpen={confirmSettleOpen} onClose={() => setConfirmSettleOpen(false)} onConfirm={() => handleStatusChange('settled')} />
      <ConfirmRejectModal isOpen={confirmRejectOpen} onClose={() => setConfirmRejectOpen(false)} onConfirm={handleReject} />
      {ticket && (
        <ReassignModal
          ticketId={ticket.id}
          isOpen={reassignOpen}
          onClose={() => setReassignOpen(false)}
          onDone={(message, assigneeName, assignedTo, status) => {
            setTicket((prev) => (prev ? { ...prev, assigneeName, assignedTo, status } : prev));
            void message;
            refreshAll();
            setToast({ type: 'success', message: `Assigned to ${assigneeName}` });
          }}
        />
      )}
      {viewer && <ImageViewer key={viewer.url} viewer={viewer} onClose={() => setViewer(null)} onToast={setToast} />}
      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

// Image box sizes. With the original's pixel size known (newer uploads) the
// box is reserved up front via aspect-ratio, so nothing shifts as the lazy
// thumbnail arrives; older images get a fixed box (object-cover).
// Telegram style: the whole image inside a 260 × 320 box (app/lib/chatAlbum.ts).
function imageOnlyStyle(m: Message): React.CSSProperties {
  const { w, h } = singleImageSize(m.imageWidth, m.imageHeight);
  if (m.imageWidth && m.imageHeight) return { width: w, aspectRatio: `${m.imageWidth} / ${m.imageHeight}`, maxWidth: '60vw' };
  return { width: w, height: h, maxWidth: '60vw' };
}

function captionImageStyle(m: Message): React.CSSProperties {
  if (m.imageWidth && m.imageHeight) return { aspectRatio: `${m.imageWidth} / ${m.imageHeight}`, maxHeight: CHAT_IMG_MAX_H };
  return { height: 180 };
}

// "Seen by <name> +n" under our latest seen message, with the reader list.
function SeenByLine({ seenBy, seenRef, open, onToggle }: { seenBy: Reader[]; seenRef: React.RefObject<HTMLDivElement | null>; open: boolean; onToggle: () => void }) {
  return (
    <div ref={seenRef} className="relative mr-1.5 self-end">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="tkd-b tkd-icon flex items-center gap-1.5 rounded-full px-1.5 py-[3px] text-[11px] text-[#6B7280] dark:text-[#9AA3B2]"
      >
        Seen by {seenBy[0].name}
        {seenBy.length > 1 ? ` +${seenBy.length - 1}` : ''}
        <span className="flex">
          {seenBy.slice(0, 3).map((r, k) => (
            <span
              key={r.userId}
              className={`grid h-4 w-4 place-items-center rounded-full border border-white bg-[#FFB86B] text-[7px] font-bold text-white dark:border-[#12151D] ${k ? '-ml-1' : ''}`}
              aria-hidden
            >
              {initials(r.name)}
            </span>
          ))}
        </span>
      </button>
      {open && (
        <div className="absolute bottom-[30px] right-0 z-20 w-[230px] rounded-xl border border-[#E7E9EE] bg-white p-1.5 shadow-[0_20px_40px_-16px_rgba(11,18,32,0.3)] dark:border-[#262B38] dark:bg-[#12151D]">
          <div className={`${LABEL} px-2 py-1.5`}>Seen by {seenBy.length}</div>
          {seenBy.map((r) => (
            <div key={r.userId} className="flex items-center gap-2.5 rounded-lg px-2 py-[7px]">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-[#FFB86B] text-[11px] font-bold text-white" aria-hidden>
                {initials(r.name)}
              </span>
              <span className="flex-1 truncate text-[13px] font-medium text-foreground">{r.name}</span>
              <span className="text-[11px] text-[#6B7280] dark:text-[#9AA3B2]">{r.seenAt ? formatDateTime(r.seenAt) : ''}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Several image-only messages sent together: one Telegram-style album
// (justified rows, 2px gaps, 12px outer corners), the last one's time and
// ticks on the bottom-right image. Each image is still its own message
// (registered for read receipts / jump-to), and opens the viewer.
function AlbumRow({
  members,
  localImages,
  showDay,
  firstRow,
  sameAsPrev,
  groupEnd,
  receipt,
  leaderName,
  onOpenImage,
  register,
  onReply,
}: {
  members: Message[];
  localImages: ReadonlyMap<number, string>;
  showDay: boolean;
  firstRow: boolean;
  sameAsPrev: boolean;
  groupEnd: boolean;
  receipt: Receipt | null;
  leaderName: string;
  onOpenImage: (m: Message) => void;
  register: (id: number, el: HTMLElement | null) => void;
  onReply?: (m: Message) => void;
}) {
  const first = members[0];
  const last = members[members.length - 1];
  const isStaffMsg = first.senderRole === 'staff';
  const rows = albumLayout(members.map((m) => ({ w: m.imageWidth, h: m.imageHeight })));
  const [loaded, setLoaded] = useState<Set<number>>(() => new Set(members.filter((m) => localImages.has(m.id)).map((m) => m.id)));
  const timeTitle = receipt ? `${RECEIPT_LABEL[receipt]} · ${formatDateTime(last.createdAt)}` : formatDateTime(last.createdAt);
  const replyBtn = onReply ? (
    <button
      type="button"
      onClick={() => onReply(last)}
      aria-label="Reply"
      title="Reply"
      className="tkd-b grid h-7 w-7 shrink-0 place-items-center self-center rounded-full text-[#8A9099] opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
    >
      <Reply size={15} />
    </button>
  ) : null;
  let k = 0;
  return (
    <>
      {showDay && <div className={`${PILL} ${firstRow ? '' : 'mt-2'}`}>{dayLabel(first.createdAt)}</div>}
      <div className={`group flex items-end gap-2 ${isStaffMsg ? 'self-end' : 'self-start'} ${sameAsPrev ? '' : 'mt-1'}`}>
        {isStaffMsg && replyBtn}
        {!isStaffMsg && <LeaderAvatar name={leaderName} show={groupEnd} />}
        <div className="relative flex max-w-[60vw] flex-col gap-[2px] overflow-hidden rounded-[12px]" style={{ width: CHAT_IMG_MAX_W }} role="group" aria-label={`${members.length} images`}>
          {rows.map((row, r) => (
            <div key={r} className="flex gap-[2px]" style={{ height: row.h }}>
              {row.cells.map((cell) => {
                const m = members[k++];
                const src = localImages.get(m.id) ?? m.thumbUrl ?? m.attachmentUrl ?? undefined;
                const ok = loaded.has(m.id);
                return (
                  <button
                    key={m.id}
                    ref={(el) => register(m.id, el)}
                    type="button"
                    onClick={() => onOpenImage(m)}
                    aria-label="Open image"
                    title={formatDateTime(m.createdAt)}
                    className={`block h-full min-w-0 cursor-zoom-in overflow-hidden bg-[#E7E9EE] dark:bg-[#1E2330] ${ok ? '' : 'animate-pulse'}`}
                    style={{ flex: `${cell.w} 1 0` }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- auth-gated API image, not optimizable by next/image */}
                    <img
                      src={src}
                      alt={m.attachmentName ?? 'Image'}
                      loading="lazy"
                      decoding="async"
                      onLoad={() => setLoaded((s) => new Set(s).add(m.id))}
                      className={`block h-full w-full object-cover transition-opacity duration-200 ${ok ? 'opacity-100' : 'opacity-0'}`}
                    />
                  </button>
                );
              })}
            </div>
          ))}
          <span className="pointer-events-none absolute bottom-2 right-2 inline-flex items-center gap-[3px] rounded-full bg-black/50 px-[7px] py-0.5 text-[11px] text-white" title={timeTitle}>
            {formatTime(last.createdAt)}
            {receipt && <Ticks receipt={receipt} onImage />}
          </span>
        </div>
        {!isStaffMsg && replyBtn}
      </div>
    </>
  );
}

// One chat row. Memoized: props are the message object (identity kept by
// mergeMessages when unchanged), primitives, and stable callbacks — so a new
// message or a page of older ones only renders the rows that changed.
const MessageRow = memo(function MessageRow({
  m,
  localSrc,
  showDay,
  firstRow,
  sameAsPrev,
  groupEnd,
  receipt,
  isHit,
  query,
  leaderName,
  onOpenImage,
  register,
  onReply,
  onJump,
}: {
  m: Message;
  // Our own just-sent image, from the local file (no reload, no blank box).
  localSrc: string | null;
  showDay: boolean;
  firstRow: boolean;
  sameAsPrev: boolean;
  groupEnd: boolean;
  receipt: Receipt | null;
  isHit: boolean;
  query: string;
  leaderName: string;
  onOpenImage: (m: Message) => void;
  register: (id: number, el: HTMLElement | null) => void;
  // Quoted reply: start one (hover button; omitted when the chat is closed /
  // view-only) and jump to a quoted original.
  onReply?: (m: Message) => void;
  onJump: (id: number) => void;
}) {
  // Soft shimmer until the image has loaded (older images have no
  // thumbnail and can take a moment).
  const [imgLoaded, setImgLoaded] = useState(!!localSrc);
  const shimmer = imgLoaded ? '' : 'animate-pulse';
  const day = showDay ? <div className={`${PILL} ${firstRow ? '' : 'mt-2'}`}>{dayLabel(m.createdAt)}</div> : null;
  const ref = (el: HTMLElement | null) => register(m.id, el);
  // What the leader submitted (Adding new account file rows / replacement
  // shops), no PIN — a multi-line record, kept after the file is wiped.
  if (m.senderRole === 'system' && m.kind === 'submitted_data') {
    return (
      <>
        {day}
        <div
          ref={ref}
          title={formatDateTime(m.createdAt)}
          className="mx-auto my-1 w-full max-w-[560px] whitespace-pre-wrap break-words rounded-xl border border-[#E7E9EE] bg-[#F7F8FA] px-3.5 py-2.5 text-[12px] leading-[1.6] text-[#374151] first-line:font-semibold first-line:text-[#0B1220] dark:border-[#262B38] dark:bg-[#1A1E29] dark:text-[#C3C9D4] dark:first-line:text-[#E8EAEE]"
        >
          {m.message}
        </div>
      </>
    );
  }
  if (m.senderRole === 'system') {
    return (
      <>
        {day}
        <div ref={ref} className={PILL} title={formatDateTime(m.createdAt)}>
          {m.message}
        </div>
      </>
    );
  }
  const isStaffMsg = m.senderRole === 'staff';
  const timeTitle = receipt ? `${RECEIPT_LABEL[receipt]} · ${formatDateTime(m.createdAt)}` : formatDateTime(m.createdAt);
  const imgSrc = localSrc ?? m.thumbUrl ?? m.attachmentUrl;
  const replyBtn = onReply ? (
    <button
      type="button"
      onClick={() => onReply(m)}
      aria-label="Reply"
      title="Reply"
      className="tkd-b grid h-7 w-7 shrink-0 place-items-center self-center rounded-full text-[#8A9099] opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
    >
      <Reply size={15} />
    </button>
  ) : null;

  // Image with no caption (and not a reply): no bubble, time pill on the image.
  if (m.attachmentUrl && !m.message && !m.replyTo) {
    return (
      <>
        {day}
        <div ref={ref} className={`group flex items-end gap-2 ${isStaffMsg ? 'self-end' : 'self-start'} ${sameAsPrev ? '' : 'mt-1'}`}>
          {isStaffMsg && replyBtn}
          {!isStaffMsg && <LeaderAvatar name={leaderName} show={groupEnd} />}
          <div className="relative">
            <button type="button" onClick={() => onOpenImage(m)} aria-label="Open image" className={`tkd-img block cursor-zoom-in overflow-hidden rounded-[12px] bg-[#E7E9EE] dark:bg-[#1E2330] ${shimmer}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- auth-gated API image, not optimizable by next/image */}
              <img src={imgSrc ?? undefined} alt={m.attachmentName ?? 'Image'} loading="lazy" decoding="async" onLoad={() => setImgLoaded(true)} style={imageOnlyStyle(m)} className={`block rounded-[12px] object-cover transition-opacity duration-200 ${imgLoaded ? 'opacity-100' : 'opacity-0'}`} />
            </button>
            <span className="pointer-events-none absolute bottom-2 right-2 inline-flex items-center gap-[3px] rounded-full bg-black/50 px-[7px] py-0.5 text-[11px] text-white" title={timeTitle}>
              {formatTime(m.createdAt)}
              {receipt && <Ticks receipt={receipt} onImage />}
            </span>
          </div>
          {!isStaffMsg && replyBtn}
        </div>
      </>
    );
  }

  const bubbleTail = groupEnd ? (isStaffMsg ? 'tkd-tout rounded-[14px_14px_4px_14px]' : 'tkd-tin rounded-[14px_14px_14px_4px]') : 'rounded-[14px]';
  return (
    <>
      {day}
      <div ref={ref} className={`group flex max-w-[78%] items-end gap-2 md:max-w-[62%] ${isStaffMsg ? 'mr-[7px] self-end' : 'self-start'} ${sameAsPrev ? '' : 'mt-1'}`}>
        {isStaffMsg && replyBtn}
        {!isStaffMsg && <LeaderAvatar name={leaderName} show={groupEnd} />}
        <div
          className={`${bubbleTail} min-w-0 text-[14px] leading-[1.45] text-[#0B1220] dark:text-[#E8EAEE] ${
            isStaffMsg ? 'bg-[#E2F7CF] dark:bg-[#24402E]' : 'bg-[#F1F3F5] dark:bg-[#1E2330]'
          } ${m.attachmentUrl ? 'w-[268px] max-w-full p-1' : 'px-3 pb-1.5 pt-[7px]'} ${isHit ? 'ring-2 ring-amber-300 dark:ring-amber-500/60' : ''}`}
        >
          {m.replyTo && (
            <div className={m.attachmentUrl ? 'px-1 pt-1' : ''}>
              <ReplyQuote r={m.replyTo} leaderName={leaderName} onJump={onJump} />
            </div>
          )}
          {m.attachmentUrl && (
            <button type="button" onClick={() => onOpenImage(m)} aria-label="Open image" className={`tkd-img block w-full cursor-zoom-in overflow-hidden rounded-[11px_11px_6px_6px] bg-black/5 ${shimmer}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- auth-gated API image, not optimizable by next/image */}
              <img src={imgSrc ?? undefined} alt={m.attachmentName ?? 'Image'} loading="lazy" decoding="async" onLoad={() => setImgLoaded(true)} style={captionImageStyle(m)} className={`block w-full object-cover transition-opacity duration-200 ${imgLoaded ? 'opacity-100' : 'opacity-0'}`} />
            </button>
          )}
          <div className={m.attachmentUrl ? 'px-2 pb-[3px] pt-[5px]' : ''}>
            {!isStaffMsg && !sameAsPrev && <div className="mb-0.5 text-[13px] font-semibold text-[#E07A2E] dark:text-[#F0A060]">{m.senderName ?? leaderName}</div>}
            <span className="whitespace-pre-wrap break-words">{m.message ? <Highlighted text={m.message} query={query} active={isHit} /> : null}</span>
            <span
              className={`float-right -mb-0.5 ml-3 mt-1.5 inline-flex items-center gap-[3px] text-[11px] ${isStaffMsg ? 'text-[#6B8F63] dark:text-[#9FC6A8]' : 'text-[#8A9099]'}`}
              title={timeTitle}
            >
              {formatTime(m.createdAt)}
              {receipt && <Ticks receipt={receipt} />}
            </span>
          </div>
        </div>
        {!isStaffMsg && replyBtn}
      </div>
    </>
  );
});

// A message still being sent: right-aligned like ours, the local image with
// its upload progress, a clock-spinner instead of ticks; failed → red icon,
// the reason and Retry (re-uses an already finished upload).
function OutboxRow({ item, onRetry, onDiscard }: { item: OutItem; onRetry: () => void; onDiscard: () => void }) {
  const failed = item.status === 'failed';
  const uploading = item.status === 'sending' && item.progress != null && item.progress < 100;
  return (
    <div className="mr-[7px] mt-1 flex max-w-[78%] flex-col items-end gap-1 self-end md:max-w-[62%]">
      <div className={`tkd-tout min-w-0 rounded-[14px_14px_4px_14px] bg-[#E2F7CF] text-[14px] leading-[1.45] text-[#0B1220] dark:bg-[#24402E] dark:text-[#E8EAEE] ${item.image ? 'w-[268px] max-w-full p-1' : 'px-3 pb-1.5 pt-[7px]'} ${failed ? 'opacity-80' : ''}`}>
        {item.image && (
          <div className="relative overflow-hidden rounded-[11px_11px_6px_6px] bg-black/5">
            {/* eslint-disable-next-line @next/next/no-img-element -- local blob: preview of the file being sent */}
            <img src={item.image.url} alt="Image being sent" className="block max-h-[320px] w-full object-cover" />
            {uploading && (
              <div className="absolute inset-0 grid place-items-center bg-black/35">
                <div className="flex flex-col items-center gap-1.5 text-white">
                  <Loader2 size={22} className="animate-spin" />
                  <span className="text-[12px] font-semibold tabular-nums">{item.progress}%</span>
                </div>
              </div>
            )}
          </div>
        )}
        <div className={item.image ? 'px-2 pb-[3px] pt-[5px]' : ''}>
          {item.text && <span className="whitespace-pre-wrap break-words">{item.text}</span>}
          <span className="float-right -mb-0.5 ml-3 mt-1.5 inline-flex items-center gap-[3px] text-[11px] text-[#6B8F63] dark:text-[#9FC6A8]">
            {formatTime(item.createdAt)}
            {failed ? (
              <AlertCircle size={14} className="text-rose-600 dark:text-rose-400" aria-label="Not sent" />
            ) : (
              <Loader2 size={12} className="animate-spin" aria-label="Sending" />
            )}
          </span>
        </div>
      </div>
      {failed && (
        <div className="flex items-center gap-2 text-[12px]">
          <span className="text-rose-600 dark:text-rose-400">{item.error ?? 'Not sent.'}</span>
          <button type="button" onClick={onRetry} className="tkd-b rounded-full border border-rose-200 bg-white px-2.5 py-0.5 font-semibold text-rose-700 dark:border-rose-500/40 dark:bg-transparent dark:text-rose-300">
            Retry
          </button>
          <button type="button" onClick={onDiscard} aria-label="Discard message" className="tkd-b tkd-icon grid h-6 w-6 place-items-center rounded-full text-[#8A9099]">
            <X size={13} />
          </button>
        </div>
      )}
    </div>
  );
}

// First-open placeholder (no cache yet) — bubble shapes, both sides.
// Quoted reply helpers (migration 0057).
function previewOf(m: Message): ReplyPreview {
  return { id: m.id, senderRole: m.senderRole, senderName: m.senderName, text: m.message.slice(0, 140), hasImage: !!m.attachmentUrl };
}
function replyWho(r: ReplyPreview, leaderName: string): string {
  return r.senderRole === 'staff' ? (r.senderName ?? 'Staff') : leaderName;
}
// The quoted original inside a bubble; click jumps to it when it's loaded.
function ReplyQuote({ r, leaderName, onJump }: { r: ReplyPreview; leaderName: string; onJump?: (id: number) => void }) {
  return (
    <button
      type="button"
      onClick={() => onJump?.(r.id)}
      className="mb-1 block w-full min-w-0 rounded-[8px] border-l-[3px] border-[#3390EC] bg-black/[0.05] px-2 py-1 text-left dark:bg-white/[0.06]"
    >
      <span className="block truncate text-[12px] font-semibold text-[#3390EC]">{replyWho(r, leaderName)}</span>
      <span className="block truncate text-[12.5px] text-[#4B5563] dark:text-[#AEB5C2]">{r.text || (r.hasImage ? '📷 Photo' : '')}</span>
    </button>
  );
}

function ThreadSkeleton() {
  const rows: [boolean, number][] = [
    [false, 220],
    [true, 160],
    [true, 260],
    [false, 300],
    [true, 190],
    [false, 140],
  ];
  return (
    <div className="mt-auto flex flex-col gap-3" role="status" aria-label="Loading conversation">
      {rows.map(([mine, w], i) => (
        <div key={i} className={`flex items-end gap-2 ${mine ? 'self-end' : 'self-start'}`}>
          {!mine && <span className="h-[34px] w-[34px] shrink-0 animate-pulse rounded-full bg-[#EEF0F3] dark:bg-[#1E2330]" />}
          <span className="h-[38px] animate-pulse rounded-[14px] bg-[#EEF0F3] dark:bg-[#1E2330]" style={{ width: w }} />
        </div>
      ))}
    </div>
  );
}

function LeaderAvatar({ name, show }: { name: string; show: boolean }) {
  return show ? (
    <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,#FFB86B,#F0883E)] text-[12px] font-bold text-white" aria-hidden>
      {initials(name)}
    </span>
  ) : (
    <span className="w-[34px] shrink-0" aria-hidden />
  );
}

function MenuItem({ icon, label, hint, onClick, disabled }: { icon: React.ReactNode; label: string; hint: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      disabled={disabled}
      className="tkd-mi flex w-full items-center gap-2.5 rounded-lg px-2.5 py-[9px] text-left text-[13px] text-[#0B1220] disabled:cursor-not-allowed disabled:opacity-45 dark:text-[#E8EAEE]"
    >
      <span className="shrink-0 text-[#6B7280] dark:text-[#9AA3B2]">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{label}</span>
        <span className="mt-px block truncate text-[11px] text-[#6B7280] dark:text-[#9AA3B2]">{hint}</span>
      </span>
    </button>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-[#6B7280] dark:text-[#9AA3B2]">{label}</dt>
      <dd className="m-0 min-w-0 break-words font-medium text-[#0B1220] dark:text-[#E8EAEE]">{value}</dd>
    </>
  );
}

// 2. Agents (or shops, for shop-based tickets). Over 5: compact rows, first
// 4 + "Show all", a find box, and a capped scrolling list when expanded.
function AgentsCard({ ticket, onCopy }: { ticket: TicketDetail; onCopy: (text: string, label?: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const isAgents = ticket.agentCodes.length > 0;
  const ids = isAgents ? ticket.agentCodes : ticket.shopCodes;
  if (ids.length === 0) return null;
  const many = ids.length > AGENT_COMPACT_OVER;
  const q = query.trim().toLowerCase();
  const filtered = q ? ids.filter((id) => id.toLowerCase().includes(q)) : ids;
  const visible = many && !expanded && !q ? filtered.slice(0, 4) : filtered;
  const noun = isAgents ? 'agent' : 'shop';
  return (
    <div className={`${CARD} shrink-0 p-5`}>
      <div className="mb-3 flex items-center justify-between">
        <div className={`${LABEL} flex items-center gap-2`}>
          {isAgents ? 'Agents' : 'Shops'}
          <span className="rounded-full bg-[#F0F4FF] px-[7px] py-px text-[11px] font-semibold tracking-normal text-[#1E40D8] dark:bg-[#2B59FF]/15 dark:text-[#8FA8FF]">{ids.length}</span>
        </div>
        <button type="button" onClick={() => onCopy(ids.join('\n'), `Copied ${ids.length} ${noun} ID${ids.length === 1 ? '' : 's'}`)} className="tkd-b flex items-center gap-1.5 rounded-md p-1 text-[12px] font-semibold text-[#2B59FF] dark:text-[#8FA8FF]">
          <Copy size={13} /> Copy all
        </button>
      </div>
      {many && (
        <div className="mb-2 flex h-8 items-center gap-1.5 rounded-lg border border-[#E7E9EE] px-2.5 text-[#6B7280] dark:border-[#262B38]">
          <Search size={14} aria-hidden />
          <label htmlFor="tkd-agent-q" className="sr-only">
            Find {noun} ID
          </label>
          <input
            id="tkd-agent-q"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Find ${noun} ID`}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-[#8A9099]"
          />
        </div>
      )}
      <div className={`overflow-hidden rounded-xl border border-[#E7E9EE] bg-[#FAFBFC] dark:border-[#262B38] dark:bg-[#1A1E29] ${many && (expanded || q) ? 'max-h-[260px] overflow-y-auto' : ''}`}>
        {visible.length === 0 && <p className="px-3 py-3 text-[12px] text-muted-foreground">No {noun} ID matches.</p>}
        {visible.map((id, i) => (
          <div key={`${id}-${i}`} className={`tkd-agrow flex items-center gap-2.5 ${many ? 'px-2.5 py-[7px]' : 'px-3 py-2.5'} ${i ? 'border-t border-[#EEF0F3] dark:border-[#262B38]' : ''}`}>
            <span className={`grid shrink-0 place-items-center rounded-[7px] bg-[#F0F4FF] text-[#2B59FF] dark:bg-[#2B59FF]/15 dark:text-[#8FA8FF] ${many ? 'h-[26px] w-[26px]' : 'h-8 w-8'}`} aria-hidden>
              <UserRound size={many ? 14 : 16} />
            </span>
            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold tabular-nums text-[#0B1220] dark:text-[#E8EAEE]">{id}</span>
            <button
              type="button"
              onClick={() => onCopy(id, `Copied ${id}`)}
              aria-label={`Copy ${id}`}
              className="tkd-b tkd-cp grid h-7 w-7 shrink-0 place-items-center rounded-[7px] border border-[#E7E9EE] bg-white text-[#6B7280] dark:border-[#262B38] dark:bg-[#12151D]"
            >
              <Copy size={13} />
            </button>
          </div>
        ))}
      </div>
      {many && !q && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="tkd-b mt-1.5 h-8 w-full rounded-lg border border-dashed border-[#D0D5DD] bg-white text-[12px] font-semibold text-[#2B59FF] dark:border-[#262B38] dark:bg-transparent dark:text-[#8FA8FF]"
        >
          {expanded ? 'Show less' : `Show all ${ids.length} ${noun}s (+${ids.length - 4})`}
        </button>
      )}
    </div>
  );
}

// 4. Status history — vertical timeline; the latest status is "Current".
function HistoryCard({ entries }: { entries: HistoryEntry[] }) {
  let currentIdx = -1;
  entries.forEach((e, i) => {
    if (e.isStatus) currentIdx = i;
  });
  return (
    <div className={`${CARD} shrink-0 p-5`}>
      <div className={`${LABEL} mb-3.5`}>Status history</div>
      <ol className="m-0 list-none p-0">
        {entries.map((h, i) => {
          const current = i === currentIdx;
          const last = i === entries.length - 1;
          return (
            <li key={i} className={`relative flex gap-3 ${last ? '' : 'pb-4'}`}>
              {!last && <span className="absolute bottom-0 left-[7px] top-[18px] w-0.5 bg-[#E7E9EE] dark:bg-[#262B38]" aria-hidden />}
              <span
                className={`mt-px box-border h-4 w-4 shrink-0 rounded-full bg-white dark:bg-[#12151D] ${
                  current ? 'border-[5px] border-[#2B59FF] shadow-[0_0_0_4px_#E8EDFF] dark:shadow-[0_0_0_4px_rgba(43,89,255,0.2)]' : 'border-2 border-[#D0D5DD] dark:border-[#3A4152]'
                }`}
                aria-hidden
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[#0B1220] dark:text-[#E8EAEE]">
                  {h.label}
                  {current && <span className="rounded-full bg-[#F0F4FF] px-1.5 py-px text-[10px] font-semibold text-[#1E40D8] dark:bg-[#2B59FF]/15 dark:text-[#8FA8FF]">Current</span>}
                </div>
                {h.detail && <div className="mt-0.5 text-[12px] text-[#4B5563] dark:text-[#C3C9D4]">{h.detail}</div>}
                <div className="mt-0.5 text-[12px] text-[#6B7280] dark:text-[#9AA3B2]">
                  {formatDateTime(h.timestamp)} · {h.actor}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// 5. Internal notes — amber cards; add box hidden until "+"; only a note's
// author sees Edit (the API enforces the same).
function NotesCard({ ticketId, notes, meId, onNotes }: { ticketId: number; notes: Note[]; meId: number | null; onNotes: (n: Note[]) => void }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(url: string, method: 'POST' | 'PATCH', body: string, done: () => void) {
    if (!body.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save the note.');
      onNotes(data.notes as Note[]);
      done();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the note.');
    } finally {
      setSaving(false);
    }
  }

  const ghostBtn = 'tkd-b h-[30px] rounded-lg border border-[#E7E9EE] bg-white px-3 text-[12px] font-semibold text-[#4B5563] dark:border-[#262B38] dark:bg-transparent dark:text-[#C3C9D4]';
  const saveBtn = 'tkd-b h-[30px] rounded-lg bg-[#0B1220] px-3 text-[12px] font-semibold text-white disabled:opacity-40 dark:bg-white dark:text-[#0B1220]';
  const area = 'w-full resize-none rounded-lg border border-[#F0C96B] bg-white px-2.5 py-2 text-[13px] text-[#0B1220] shadow-[0_0_0_3px_#FEF3C7] outline-none dark:bg-[#1A1E29] dark:text-[#E8EAEE] dark:shadow-[0_0_0_3px_rgba(240,201,107,0.15)]';

  return (
    <div className={`${CARD} shrink-0 p-5`}>
      <div className="mb-1 flex items-center justify-between">
        <div className={`${LABEL} flex items-center gap-1.5`}>
          <StickyNote size={13} aria-hidden /> Internal notes
          <span className="rounded-full bg-[#FEF3C7] px-[7px] py-px text-[11px] tracking-normal text-[#92400E] dark:bg-amber-500/15 dark:text-amber-300">{notes.length}</span>
        </div>
        <button
          type="button"
          onClick={() => {
            setAdding(true);
            setError(null);
          }}
          aria-label="Add note"
          title="Add note"
          className="tkd-b tkd-icon grid h-7 w-7 place-items-center rounded-lg border border-[#E7E9EE] bg-white text-[#0B1220] dark:border-[#262B38] dark:bg-transparent dark:text-[#E8EAEE]"
        >
          <Plus size={15} />
        </button>
      </div>
      <div className="mb-3 text-[12px] text-[#6B7280] dark:text-[#9AA3B2]">Only settlers can see these</div>
      {error && <p className="mb-2 text-[12px] font-medium text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="flex flex-col gap-2">
        {notes.map((n) => {
          const author = n.authorName || n.authorUsername || 'Staff';
          const editing = editingId === n.id;
          return (
            <div key={n.id} className="tkd-note rounded-[10px] border border-[#F5E1A4] bg-[#FFFCF0] px-3 py-2.5 dark:border-amber-500/25 dark:bg-amber-500/[0.06]">
              <div className="flex items-center gap-2 text-[12px]">
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#0B1220] text-[9px] font-semibold text-white dark:bg-white dark:text-[#0B1220]" aria-hidden>
                  {initials(author)}
                </span>
                <span className="min-w-0 flex-1 truncate" title={`${author} · ${formatDateTime(n.createdAt)}${n.editedAt ? ' · Edited' : ''}`}>
                  <b className="font-semibold text-[#0B1220] dark:text-[#E8EAEE]">{author}</b>{' '}
                  <span className="text-[#6B7280] dark:text-[#9AA3B2]">
                    {formatDateTime(n.createdAt)}
                    {n.editedAt ? ' · Edited' : ''}
                  </span>
                </span>
                {n.authorId === meId && !editing && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(n.id);
                      setEditDraft(n.body);
                      setError(null);
                    }}
                    className="tkd-b flex items-center gap-1 rounded-md px-1.5 py-1 text-[12px] font-semibold text-[#92400E] dark:text-amber-300"
                  >
                    <Pencil size={12} /> Edit
                  </button>
                )}
              </div>
              {editing ? (
                <>
                  <label htmlFor={`tkd-note-${n.id}`} className="sr-only">
                    Edit note
                  </label>
                  <textarea id={`tkd-note-${n.id}`} rows={3} autoFocus value={editDraft} onChange={(e) => setEditDraft(e.target.value)} className={`${area} mt-2`} />
                  <div className="mt-2 flex justify-end gap-1.5">
                    <button type="button" onClick={() => setEditingId(null)} className={ghostBtn}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={saving || !editDraft.trim()}
                      onClick={() => save(`/api/tickets/${ticketId}/notes/${n.id}`, 'PATCH', editDraft, () => setEditingId(null))}
                      className={saveBtn}
                    >
                      Save
                    </button>
                  </div>
                </>
              ) : (
                <div className="mt-1.5 whitespace-pre-wrap break-words text-[13px] leading-normal text-[#3F2A05] dark:text-amber-100/90">{n.body}</div>
              )}
            </div>
          );
        })}
      </div>
      {adding && (
        <div className="mt-2.5 rounded-[10px] border border-[#F0C96B] bg-white shadow-[0_0_0_3px_#FEF3C7] dark:bg-[#1A1E29] dark:shadow-[0_0_0_3px_rgba(240,201,107,0.15)]">
          <label htmlFor="tkd-note-new" className="sr-only">
            Add internal note
          </label>
          <textarea
            id="tkd-note-new"
            rows={3}
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Add context for the next person…"
            className="block w-full resize-none bg-transparent px-3 pb-0.5 pt-2.5 text-[13px] text-[#0B1220] outline-none placeholder:text-[#8A9099] dark:text-[#E8EAEE]"
          />
          <div className="flex justify-end gap-1.5 px-2 pb-2 pt-1.5">
            <button
              type="button"
              onClick={() => {
                setAdding(false);
                setDraft('');
              }}
              className={ghostBtn}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || !draft.trim()}
              onClick={() =>
                save(`/api/tickets/${ticketId}/notes`, 'POST', draft, () => {
                  setAdding(false);
                  setDraft('');
                })
              }
              className={saveBtn}
            >
              Save
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// Full-screen image viewer. No delete anywhere — messages are a permanent
// record (the API rejects deletes too).
// Opens at "fit": the whole image visible, centred, never above 100% (small
// images stay actual size). Zoom goes from fit to 300% (buttons, slider,
// Ctrl/⌘ + wheel or trackpad pinch, anchored at the pointer); when the image
// is bigger than the screen it scrolls / drags to pan. "Fit" button or a
// double-click goes back to fit (double-click at fit → 100%).
function ImageViewer({ viewer, onClose, onToast }: { viewer: ViewerState; onClose: () => void; onToast: (t: ToastState) => void }) {
  const [rotation, setRotation] = useState(0);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const [scale, setScale] = useState<number | null>(null); // null = fit (follows window size / rotation)
  const stageRef = useRef<HTMLDivElement>(null);
  // Where to keep still while zooming: a point of the content (as a fraction of
  // its size) that should stay under the same spot of the stage.
  const anchorRef = useRef<{ fx: number; fy: number; sx: number; sy: number } | null>(null);
  const dragRef = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  // Native modal <dialog>: top layer, the page behind is inert, Esc / back
  // gesture close it (the 'close' event), focus returns to the opener.
  useLayoutEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
  }, []);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const turned = rotation % 180 !== 0;
  const fit = natural && box ? fitScale(natural, box, turned) : 1;
  const { min: minScale, max: maxScale } = zoomRange(fit);
  const s = scale == null ? fit : clampScale(scale, fit);
  const atFit = Math.abs(s - fit) < 0.0005;

  // On-screen sizes: the image itself, its rotated bounding box, and the
  // scrollable content (at least the stage, plus a margin around the image).
  const dw = natural ? natural.w * s : 0;
  const dh = natural ? natural.h * s : 0;
  const bw = turned ? dh : dw;
  const bh = turned ? dw : dh;
  const cw = Math.max(bw + VIEWER_MARGIN * 2, box?.w ?? 0);
  const ch = Math.max(bh + VIEWER_MARGIN * 2, box?.h ?? 0);

  function zoomTo(next: number | null, at?: { x: number; y: number }) {
    const el = stageRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      const sx = at ? at.x - r.left : el.clientWidth / 2;
      const sy = at ? at.y - r.top : el.clientHeight / 2;
      anchorRef.current = { fx: (el.scrollLeft + sx) / el.scrollWidth, fy: (el.scrollTop + sy) / el.scrollHeight, sx, sy };
    }
    if (next != null && next <= fit * 1.001) next = null; // reaching fit = back to following fit
    setScale(next == null ? null : Math.min(maxScale, next));
  }

  useLayoutEffect(() => {
    const el = stageRef.current;
    const a = anchorRef.current;
    if (!el || !a) return;
    anchorRef.current = null;
    el.scrollLeft = a.fx * el.scrollWidth - a.sx;
    el.scrollTop = a.fy * el.scrollHeight - a.sy;
  }, [s]);

  // Ctrl/⌘ + wheel (and trackpad pinch, which arrives as one) zooms; a plain
  // wheel scrolls. Non-passive so the page itself doesn't zoom.
  const zoomRef = useRef(zoomTo);
  const sRef = useRef(s);
  useLayoutEffect(() => {
    zoomRef.current = zoomTo;
    sRef.current = s;
  });
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomRef.current(sRef.current * Math.exp(-e.deltaY * 0.0025), { x: e.clientX, y: e.clientY });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  async function copyImage() {
    try {
      const blob = await (await fetch(viewer.url)).blob();
      // Clipboard only takes PNG reliably — convert anything else.
      let png = blob;
      if (blob.type !== 'image/png') {
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
        png = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('convert'))), 'image/png'));
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      onToast({ type: 'success', message: 'Image copied' });
    } catch {
      onToast({ type: 'error', message: 'Could not copy the image in this browser.' });
    }
  }

  // Scroll / drag only once zoomed past fit; at fit nothing can scroll.
  const canPan = !atFit && (cw > (box?.w ?? 0) + 0.5 || ch > (box?.h ?? 0) + 0.5);
  const btn = 'tkd-v grid h-10 w-10 place-items-center rounded-[10px] text-[#E5E7EB] disabled:opacity-40';
  const pct = (v: number) => Math.round(v * 100);
  if (typeof document === 'undefined') return null;
  // Centred with plain pixel offsets (no translate): exact both ways, and
  // unaffected by reduced-motion rules that switch transforms off.
  const left = (cw - dw) / 2;
  const top = (ch - dh) / 2;
  // Close through the dialog itself (its close event calls onClose), so the
  // browser hands focus back to the image that opened it.
  const close = () => {
    const d = dialogRef.current;
    if (d?.open) d.close();
    else onClose();
  };
  // A click on the dark area (not the image, bars or buttons) closes it.
  const closeOnBackdrop = (e: React.MouseEvent) => {
    if (dragRef.current?.moved) return;
    if (e.target === e.currentTarget) close();
  };
  return createPortal(
    <dialog
      ref={dialogRef}
      aria-label="Image viewer"
      // closedby="any": light dismiss where supported; Esc everywhere.
      {...{ closedby: 'any' }}
      onClose={onClose}
      className="tkd-viewer"
    >
      <div className="flex shrink-0 items-center gap-3 px-4 py-3">
        <span
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-[12px] font-bold text-white ${viewer.isStaff ? 'bg-[#3390EC]' : 'bg-[linear-gradient(135deg,#FFB86B,#F0883E)]'}`}
          aria-hidden
        >
          {initials(viewer.who)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-semibold text-white">{viewer.who}</div>
          <div className="mt-0.5 text-[12px] text-[#9CA3AF]">{viewer.when}</div>
        </div>
        <button type="button" onClick={copyImage} aria-label="Copy image" title="Copy image" className={btn}>
          <Copy size={18} />
        </button>
        <a href={viewer.url} download aria-label="Download" title="Download" className={btn}>
          <Download size={18} />
        </a>
        <button
          type="button"
          onClick={() => {
            setRotation((r) => (r + 90) % 360);
            setScale(null); // a turned image gets its own fit
          }}
          aria-label="Rotate"
          title="Rotate"
          className={btn}
        >
          <RotateCw size={18} />
        </button>
        <button type="button" onClick={close} aria-label="Close" title="Close (Esc)" className={btn} autoFocus>
          <X size={20} />
        </button>
      </div>
      <div
        ref={stageRef}
        className="tkd-stage relative min-h-0 flex-1"
        style={{ overflow: canPan ? 'auto' : 'hidden' }}
        onClick={closeOnBackdrop}
      >
        <div className="relative" style={{ width: cw, height: ch }} onClick={closeOnBackdrop}>
          {/* eslint-disable-next-line @next/next/no-img-element -- auth-gated API image */}
          <img
            src={viewer.url}
            alt={viewer.caption || 'Image'}
            draggable={false}
            onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            onDoubleClick={(e) => (atFit ? zoomTo(Math.max(1, fit * 1.0001), { x: e.clientX, y: e.clientY }) : zoomTo(null))}
            onPointerDown={(e) => {
              const el = stageRef.current;
              if (!el || !canPan || e.button !== 0) return;
              dragRef.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const d = dragRef.current;
              const el = stageRef.current;
              if (!d || !el) return;
              if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3) d.moved = true;
              el.scrollLeft = d.left - (e.clientX - d.x);
              el.scrollTop = d.top - (e.clientY - d.y);
            }}
            onPointerUp={() => setTimeout(() => (dragRef.current = null))}
            onPointerCancel={() => (dragRef.current = null)}
            className={`absolute max-w-none select-none ${natural ? '' : 'invisible'} ${canPan ? 'cursor-grab active:cursor-grabbing' : ''}`}
            style={natural ? { left, top, width: dw, height: dh, transform: rotation ? `rotate(${rotation}deg)` : undefined } : undefined}
          />
        </div>
      </div>
      <div className="flex shrink-0 flex-col items-center gap-3 px-4 pb-[22px] pt-2">
        {viewer.caption && <div className="max-w-[640px] whitespace-pre-wrap text-center text-[14px] text-[#E5E7EB]">{viewer.caption}</div>}
        <div className="flex items-center gap-1.5 rounded-[14px] bg-[rgba(55,60,70,0.85)] px-2 py-1.5 text-[#E5E7EB]">
          <button type="button" onClick={() => zoomTo(s / 1.25)} disabled={atFit} aria-label="Zoom out" title="Zoom out" className={`${btn} h-8 w-8`}>
            <ZoomOut size={16} />
          </button>
          <label htmlFor="tkd-zoom" className="sr-only">
            Zoom
          </label>
          <input
            id="tkd-zoom"
            type="range"
            min={pct(minScale)}
            max={pct(maxScale)}
            step={1}
            value={pct(s)}
            onChange={(e) => zoomTo(Number(e.target.value) / 100)}
            className="w-40 accent-white"
          />
          <button type="button" onClick={() => zoomTo(s * 1.25)} disabled={s >= maxScale - 0.0005} aria-label="Zoom in" title="Zoom in" className={`${btn} h-8 w-8`}>
            <ZoomIn size={16} />
          </button>
          <span className="min-w-[38px] text-right text-[12px] tabular-nums">{pct(s)}%</span>
          <button type="button" onClick={() => zoomTo(null)} disabled={atFit} title="Fit to screen (or double-click the image)" className="rounded-[8px] px-2 py-1 text-[12px] font-semibold text-[#E5E7EB] hover:bg-white/10 disabled:opacity-40">
            Fit
          </button>
        </div>
      </div>
    </dialog>,
    document.body
  );
}

// Reassign: any active staff who can settle this ticket type; "Claim
// (assign to me)" first. Logged in the thread + status history.
function ReassignModal({
  ticketId,
  isOpen,
  onClose,
  onDone,
}: {
  ticketId: number;
  isOpen: boolean;
  onClose: () => void;
  onDone: (message: Message, assigneeName: string, assignedTo: number, status: Status) => void;
}) {
  const [data, setData] = useState<{ assignees: { id: number; name: string }[]; assignedTo: number | null; meId: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    fetch(`/api/tickets/${ticketId}/assignee`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || 'Could not load staff.');
        if (!cancelled) {
          setData(body);
          setError(null);
        }
      })
      .catch((err) => !cancelled && setError(err instanceof Error ? err.message : 'Could not load staff.'));
    return () => {
      cancelled = true;
    };
  }, [isOpen, ticketId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  async function assign(userId: number) {
    if (savingId != null) return;
    setSavingId(userId);
    setError(null);
    try {
      const res = await fetch(`/api/tickets/${ticketId}/assignee`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not reassign.');
      onDone(body.message, body.ticket.assigneeName, body.ticket.assignedTo, body.ticket.status);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reassign.');
    } finally {
      setSavingId(null);
    }
  }

  if (!isOpen || typeof document === 'undefined') return null;
  const me = data?.assignees.find((a) => a.id === data.meId);
  const others = data?.assignees.filter((a) => a.id !== data.meId) ?? [];
  const row = (id: number, label: string, sub?: string) => {
    const current = data?.assignedTo === id;
    return (
      <button
        key={id}
        type="button"
        disabled={current || savingId != null}
        onClick={() => assign(id)}
        className="tkd-mi flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-foreground disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#0B1220] text-[10px] font-semibold text-white dark:bg-white dark:text-[#0B1220]" aria-hidden>
          {initials(label)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{label}</span>
          {sub && <span className="block text-[11px] text-muted-foreground">{sub}</span>}
        </span>
        {current ? <span className="text-[11px] text-muted-foreground">Current</span> : savingId === id ? <Loader2 size={14} className="animate-spin" /> : null}
      </button>
    );
  };
  return createPortal(
    <div className={`${MODAL_OVERLAY_CLASS(false)} tkd`} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Reassign ticket" onClick={(e) => e.stopPropagation()} className={MODAL_CARD_CLASS(false)}>
        <h2 className="text-[15px] font-bold text-foreground">Reassign ticket</h2>
        <p className="mt-1 text-[12px] text-muted-foreground">Staff who can settle this ticket type. The change is logged in the thread.</p>
        {error && (
          <p className="mt-3 flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-600 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-400">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </p>
        )}
        <div className="mt-3 max-h-[320px] overflow-y-auto">
          {!data && !error && (
            <div className="flex justify-center py-6 text-muted-foreground">
              <Loader2 size={18} className="animate-spin" />
            </div>
          )}
          {me && row(me.id, 'Claim (assign to me)', me.name)}
          {me && others.length > 0 && <div className="mx-2 my-1 h-px bg-border" />}
          {others.map((a) => row(a.id, a.name))}
          {data && data.assignees.length === 0 && <p className="py-4 text-center text-[12px] text-muted-foreground">No eligible staff.</p>}
        </div>
        <div className="mt-4 flex items-center justify-between border-t border-border pt-4">
          <span className={MODAL_ESC_HINT_CLASS}>
            <kbd className={MODAL_ESC_KBD_CLASS}>Esc</kbd> to cancel
          </span>
          <button type="button" onClick={onClose} className={MODAL_GHOST_BUTTON_CLASS}>
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// The required 2nd-confirmation step before Settled actually applies (per
// explicit instruction — settling is terminal, see the file-level comment).
// Same overlay/card/esc lifecycle as ConfirmDeleteModal (modalTheme.ts) so
// it reads as the same design system, kept as a local, non-destructive
// variant (emerald glyph, not rose) rather than generalizing that shared
// component — this is the only non-destructive confirm dialog in the app
// so far, not worth an abstraction until a second caller needs one.
function ConfirmSettleModal({ isOpen, onClose, onConfirm }: { isOpen: boolean; onClose: () => void; onConfirm: () => void | Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rendered, setRendered] = useState(isOpen);
  const [closing, setClosing] = useState(false);

  // Open → fresh state; close → play the 120ms exit, then unmount. The
  // open/close switch is handled while rendering (React's "adjust state
  // when a prop changes" pattern) instead of setState inside an effect.
  const [prevOpen, setPrevOpen] = useState(isOpen);
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) {
      setConfirming(false);
      setError(null);
      setRendered(true);
      setClosing(false);
    } else if (rendered) {
      setClosing(true);
    }
  }
  useEffect(() => {
    if (!closing || !rendered) return;
    const timer = setTimeout(() => setRendered(false), 120);
    return () => clearTimeout(timer);
  }, [closing, rendered]);

  useEffect(() => {
    if (!rendered || closing) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [rendered, closing, onClose]);

  if (!rendered || typeof document === 'undefined') return null;

  const handleConfirmClick = async () => {
    try {
      setConfirming(true);
      setError(null);
      await onConfirm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status. Please try again.');
    } finally {
      setConfirming(false);
    }
  };

  return createPortal(
    <div className={MODAL_OVERLAY_CLASS(closing)} onClick={onClose}>
      <div role="alertdialog" aria-modal="true" aria-label="Mark ticket as settled" onClick={(event) => event.stopPropagation()} className={MODAL_CARD_CLASS(closing)}>
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400">
            <AlertTriangle size={17} strokeWidth={1.75} />
          </span>
          <div>
            <h2 className="text-[15px] font-bold text-foreground">Mark this ticket as Settled?</h2>
            <p className="mt-1.5 text-[12px] text-muted-foreground">This closes the conversation and can&apos;t be undone — the ticket can&apos;t be reopened afterward.</p>
          </div>
        </div>

        {error && (
          <p className="mt-4 flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-600 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-400">
            <AlertTriangle size={13} strokeWidth={1.75} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </p>
        )}

        <div className="mt-6 flex items-center justify-between border-t border-border pt-4">
          <span className={MODAL_ESC_HINT_CLASS}>
            <kbd className={MODAL_ESC_KBD_CLASS}>Esc</kbd> to cancel
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className={MODAL_GHOST_BUTTON_CLASS}>
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmClick}
              disabled={confirming}
              className={`${MODAL_PRIMARY_BUTTON_SHAPE_CLASS} bg-blue-600 shadow-[0_6px_16px_-4px_rgba(37,99,235,0.55)] hover:bg-blue-700`}
            >
              {confirming ? 'Resolving...' : 'Resolve'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

// Twin of ConfirmSettleModal (same overlay/card/esc lifecycle), rose-tinted
// instead of blue since Reject is the app's one reserved use of red/rose —
// see STATUS_META's own comment. Confirming actually sends the leader a
// real message (POST .../reject), not just a status flip, so this step
// matters more here than a typical "are you sure."
function ConfirmRejectModal({ isOpen, onClose, onConfirm }: { isOpen: boolean; onClose: () => void; onConfirm: () => void | Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rendered, setRendered] = useState(isOpen);
  const [closing, setClosing] = useState(false);

  // Open → fresh state; close → play the 120ms exit, then unmount. The
  // open/close switch is handled while rendering (React's "adjust state
  // when a prop changes" pattern) instead of setState inside an effect.
  const [prevOpen, setPrevOpen] = useState(isOpen);
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    if (isOpen) {
      setConfirming(false);
      setError(null);
      setRendered(true);
      setClosing(false);
    } else if (rendered) {
      setClosing(true);
    }
  }
  useEffect(() => {
    if (!closing || !rendered) return;
    const timer = setTimeout(() => setRendered(false), 120);
    return () => clearTimeout(timer);
  }, [closing, rendered]);

  useEffect(() => {
    if (!rendered || closing) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [rendered, closing, onClose]);

  if (!rendered || typeof document === 'undefined') return null;

  const handleConfirmClick = async () => {
    try {
      setConfirming(true);
      setError(null);
      await onConfirm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reject this ticket. Please try again.');
    } finally {
      setConfirming(false);
    }
  };

  return createPortal(
    <div className={MODAL_OVERLAY_CLASS(closing)} onClick={onClose}>
      <div role="alertdialog" aria-modal="true" aria-label="Reject ticket" onClick={(event) => event.stopPropagation()} className={MODAL_CARD_CLASS(closing)}>
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">
            <AlertTriangle size={17} strokeWidth={1.75} />
          </span>
          <div>
            <h2 className="text-[15px] font-bold text-foreground">Reject this ticket?</h2>
            <p className="mt-1.5 text-[12px] text-muted-foreground">
              This sends the leader a message explaining the request is outside this system&apos;s scope, and closes the conversation. This can&apos;t be undone.
            </p>
          </div>
        </div>

        {error && (
          <p className="mt-4 flex items-start gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-600 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-400">
            <AlertTriangle size={13} strokeWidth={1.75} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </p>
        )}

        <div className="mt-6 flex items-center justify-between border-t border-border pt-4">
          <span className={MODAL_ESC_HINT_CLASS}>
            <kbd className={MODAL_ESC_KBD_CLASS}>Esc</kbd> to cancel
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className={MODAL_GHOST_BUTTON_CLASS}>
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmClick}
              disabled={confirming}
              className={`${MODAL_PRIMARY_BUTTON_SHAPE_CLASS} bg-rose-600 shadow-[0_6px_16px_-4px_rgba(225,29,72,0.55)] hover:bg-rose-700`}
            >
              {confirming ? 'Rejecting...' : 'Reject'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

// "Active now" / "Active 5m ago" / … under the leader's name. Re-renders
// every 60s so the relative time stays current (a clock, no fetch — the
// presence itself rides on the chat's existing 4s poll).
function PresenceLine({ presence }: { presence: LeaderPresence | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return (
    <p
      className="mt-0.5 truncate text-[12px] text-[#6B7280] dark:text-[#9AA3B2]"
      title={presence?.via && presence.lastActiveAt ? `Active via @${presence.via}` : undefined}
    >
      {presenceLabel(presence, now)}
    </p>
  );
}
