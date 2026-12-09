'use client';

// Staff Tickets page → "Announcement" (announcements.send; Admin always).
// Title + Message → goes to every leader's bell in the agent app (the only
// thing the bell shows). Below the form: recently sent, with Delete (soft
// delete: it disappears from every leader's bell). Loads on open only — no
// polling.
import { useEffect, useRef, useState } from 'react';
import { Loader2, Megaphone, Trash2, X } from 'lucide-react';
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  type StaffAnnouncementDto,
} from '@/app/lib/announcements';
import {
  MODAL_CARD_CLASS,
  MODAL_GHOST_BUTTON_CLASS,
  MODAL_GLYPH_CLASS,
  MODAL_GLYPH_STYLE,
  MODAL_INPUT_FOCUS_CLASS,
  MODAL_OVERLAY_CLASS,
  MODAL_PRIMARY_BUTTON_SHAPE_CLASS,
  MODAL_DESTRUCTIVE_BUTTON_SHAPE_CLASS,
} from '@/app/components/modalTheme';

const WHEN = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const when = (iso: string) => WHEN.format(new Date(iso)).replace(',', ' ·');

const INPUT =
  'w-full rounded-[10px] border border-border bg-white px-3 py-2 text-[13px] text-foreground outline-none placeholder:text-muted-foreground/70 dark:bg-[#1c1c24] ' +
  MODAL_INPUT_FOCUS_CLASS;

export default function AnnouncementsDialog({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentNote, setSentNote] = useState<string | null>(null);
  const [tried, setTried] = useState(false); // after a Send attempt, empty fields show "required"
  const [items, setItems] = useState<StaffAnnouncementDto[] | null>(null);
  const [listError, setListError] = useState(false);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // once per open: focus, Esc, load the sent list
  useEffect(() => {
    titleRef.current?.focus();
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onCloseRef.current();
    document.addEventListener('keydown', k);
    const ctrl = new AbortController();
    fetch('/api/admin/announcements', { cache: 'no-store', signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((j: { items: StaffAnnouncementDto[] }) => setItems(j.items))
      .catch(() => {
        if (!ctrl.signal.aborted) setListError(true);
      });
    return () => {
      document.removeEventListener('keydown', k);
      ctrl.abort();
    };
  }, []);

  const t = title.trim();
  const m = message.trim();
  const titleErr = tried && !t ? 'Title is required.' : null;
  const messageErr = tried && !m ? 'Message is required.' : null;
  const tooLong = t.length > ANNOUNCEMENT_TITLE_MAX || m.length > ANNOUNCEMENT_BODY_MAX;

  const send = async () => {
    if (sending || tooLong) return;
    if (!t || !m) {
      setTried(true);
      setSentNote(null);
      (!t ? titleRef.current : messageRef.current)?.focus();
      return;
    }
    setSending(true);
    setError(null);
    setSentNote(null);
    try {
      const r = await fetch('/api/admin/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: t, message: m }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(j.error || 'Could not send. Try again.');
        return;
      }
      setItems((cur) => [j.item as StaffAnnouncementDto, ...(cur ?? [])]);
      setTitle('');
      setMessage('');
      setTried(false);
      setSentNote('Sent to all leaders.');
      titleRef.current?.focus();
    } catch {
      setError('Could not send — check your connection and try again.');
    } finally {
      setSending(false);
    }
  };

  const remove = async (id: number) => {
    setDeleting(id);
    try {
      const r = await fetch(`/api/admin/announcements/${id}`, { method: 'DELETE' });
      if (r.ok || r.status === 404) setItems((cur) => (cur ?? []).filter((a) => a.id !== id));
    } finally {
      setDeleting(null);
      setConfirmId(null);
    }
  };

  return (
    <div className={MODAL_OVERLAY_CLASS(false)} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`${MODAL_CARD_CLASS(false, 'max-w-[520px]')} flex max-h-[min(88vh,760px)] flex-col`} role="dialog" aria-modal="true" aria-labelledby="ann-dlg-title">
        <div className="flex items-start gap-3">
          <span className={MODAL_GLYPH_CLASS} style={MODAL_GLYPH_STYLE}>
            <Megaphone className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="ann-dlg-title" className="text-[15px] font-bold text-foreground">
              New announcement
            </h2>
            <p className="mt-0.5 text-[12px] text-muted-foreground">Goes to every leader’s notifications in the agent app.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 -mt-1 rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          noValidate
          className="mt-5 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-foreground">
              <span>
                Title<span className="text-rose-600" aria-hidden="true"> *</span>
              </span>
              <span className={`text-[11px] font-normal tabular-nums ${title.trim().length > ANNOUNCEMENT_TITLE_MAX ? 'text-rose-600' : 'text-muted-foreground'}`}>
                {title.trim().length}/{ANNOUNCEMENT_TITLE_MAX}
              </span>
            </span>
            <input ref={titleRef} required aria-required="true" aria-invalid={!!titleErr} aria-describedby={titleErr ? 'ann-title-err' : undefined} className={`${INPUT} ${titleErr ? '!border-rose-500' : ''}`} value={title} maxLength={ANNOUNCEMENT_TITLE_MAX + 20} placeholder="e.g. System maintenance tonight" onChange={(e) => setTitle(e.target.value)} />
            {titleErr && (
              <span id="ann-title-err" className="mt-1 block text-[11px] font-medium text-rose-600 dark:text-rose-400">
                {titleErr}
              </span>
            )}
          </label>
          <label className="block">
            <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-foreground">
              <span>
                Message<span className="text-rose-600" aria-hidden="true"> *</span>
              </span>
              <span className={`text-[11px] font-normal tabular-nums ${message.trim().length > ANNOUNCEMENT_BODY_MAX ? 'text-rose-600' : 'text-muted-foreground'}`}>
                {message.trim().length}/{ANNOUNCEMENT_BODY_MAX}
              </span>
            </span>
            <textarea ref={messageRef} required aria-required="true" aria-invalid={!!messageErr} aria-describedby={messageErr ? 'ann-msg-err' : 'ann-msg-hint'} className={`${INPUT} min-h-[130px] resize-y leading-relaxed ${messageErr ? '!border-rose-500' : ''}`} value={message} placeholder="Write the announcement for leaders…" onChange={(e) => setMessage(e.target.value)} />
            {messageErr && (
              <span id="ann-msg-err" className="mt-1 block text-[11px] font-medium text-rose-600 dark:text-rose-400">
                {messageErr}
              </span>
            )}
            {!messageErr && (
              <span id="ann-msg-hint" className="mt-1 block text-[11px] text-muted-foreground">
                Dates and times are shown in bold for leaders automatically.
              </span>
            )}
          </label>
          {error && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">{error}</p>}
          <div className="flex items-center justify-end gap-2 pt-1">
            {sentNote && <span className="mr-auto text-[12px] font-medium text-emerald-600 dark:text-emerald-400">{sentNote}</span>}
            <button type="button" onClick={onClose} className={MODAL_GHOST_BUTTON_CLASS}>
              Cancel
            </button>
            <button type="submit" disabled={sending || tooLong} className={MODAL_PRIMARY_BUTTON_SHAPE_CLASS} style={{ background: 'var(--product-accent)' }}>
              {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Megaphone className="h-3.5 w-3.5" />}
              Send announcement
            </button>
          </div>
        </form>

        <div className="mt-6 flex min-h-0 flex-1 flex-col border-t border-border pt-4">
          <h3 className="text-[12px] font-semibold text-muted-foreground">Recently sent</h3>
          <div className="-mx-2 mt-2 min-h-0 flex-1 overflow-y-auto">
            {items === null ? (
              <p className="px-2 py-3 text-[12px] text-muted-foreground">{listError ? 'Could not load the list.' : 'Loading…'}</p>
            ) : items.length === 0 ? (
              <p className="px-2 py-3 text-[12px] text-muted-foreground">Nothing sent yet.</p>
            ) : (
              <ul>
                {items.map((a) => (
                  <li key={a.id} className="rounded-lg px-2 py-2.5 hover:bg-muted/40">
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold text-foreground" title={a.title}>
                          {a.title}
                        </p>
                        <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-[12px] text-muted-foreground">{a.body}</p>
                        <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                          {a.createdByName} · {when(a.createdAt)}
                        </p>
                      </div>
                      {confirmId === a.id ? (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button type="button" onClick={() => setConfirmId(null)} className="rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted">
                            Keep
                          </button>
                          <button
                            type="button"
                            disabled={deleting === a.id}
                            onClick={() => void remove(a.id)}
                            className={`${MODAL_DESTRUCTIVE_BUTTON_SHAPE_CLASS} bg-rose-600 !px-2.5 !py-1 !text-[11px]`}
                          >
                            {deleting === a.id && <Loader2 className="h-3 w-3 animate-spin" />}
                            Delete
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmId(a.id)}
                          aria-label={`Delete “${a.title}”`}
                          title="Delete — leaders will no longer see it"
                          className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
