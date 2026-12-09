'use client';

// Agent app → notifications dropdown under the bell (design #np).
// Shows staff ANNOUNCEMENTS only (migration 0065, sent from the staff Tickets
// page) — ticket replies / settled / auto-closed no longer appear here, they
// live on the Tickets tab. A row shows the title only; tapping it marks it
// read and opens the full message in a pop-up (AnnouncementView).
import { Fragment, useEffect, useRef, useState } from 'react';
import type { LeaderAnnouncementDto } from '@/app/lib/announcements';
import { popLayer, pushLayer } from './backStack';
import { I, Svg } from './icons';
import { useI18n } from './i18n';
import { loadAnnouncements, markAnnouncementsRead, useAnnouncements } from './announcements';
import { highlightLine } from '@/app/lib/announcementHighlight';


export default function NotificationDropdown({ open, onClose }: { open: boolean; onClose: (then?: () => void) => void }) {
  const { g } = useI18n();
  // now = when the list was last fetched (every bell open refetches), for "x min ago"
  const { items, loadedAt: now } = useAnnouncements();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [viewing, setViewing] = useState<LeaderAnnouncementDto | null>(null);

  useEffect(() => {
    if (!open) return;
    void loadAnnouncements(); // fresh list every time the bell opens
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [open, onClose]);

  const all = items ?? [];
  const list = all.filter((n) => filter === 'all' || !n.read);
  const minsOf = (n: LeaderAnnouncementDto) => Math.max(0, Math.floor((now - new Date(n.createdAt).getTime()) / 60000));
  const fresh = list.filter((n) => minsOf(n) < 720);
  const old = list.filter((n) => minsOf(n) >= 720);
  const ago = (m: number) => (m < 1 ? g('agoMin', 1) : m < 60 ? g('agoMin', m) : m < 1440 ? g('agoHr', Math.floor(m / 60)) : g('agoDay', Math.floor(m / 1440)));

  const row = (n: LeaderAnnouncementDto) => (
    <button
      key={n.id}
      className={`ni${n.read ? '' : ' unread'}`}
      onClick={() => {
        markAnnouncementsRead([n.id]);
        onClose(() => setViewing(n));
      }}
    >
      <span className="ni-ic megaphone">
        <Svg inner={I.nAnn} size={19} join />
      </span>
      <span className="ni-tx">
        <b className="ni-title">{n.title}</b>
        <span className="ni-tm">{ago(minsOf(n))}</span>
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
          <button onClick={() => markAnnouncementsRead('all')}>{g('markRead')}</button>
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
            <div className="np-empty ann-empty">
              <span className="ni-ic megaphone">
                <Svg inner={I.nAnn} size={20} join />
              </span>
              <b>{filter === 'unread' && all.length ? g('noNotif') : g('annEmpty')}</b>
              {!(filter === 'unread' && all.length) && <span>{g('annEmptySub')}</span>}
            </div>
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
      {viewing && <AnnouncementView a={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}

// Full announcement — ANNOUNCEMENT_POPUP_SPEC ("6 Dark header, light body"):
// glass dialog, indigo 72px header with the centred title + round X (the only
// control), left-aligned body. Dates / times are bolded automatically
// (app/lib/announcementHighlight.ts); no other emphasis. X / scrim tap / Esc / Android
// back close it; focus moves in, stays on the X, returns on close; the page
// behind can't scroll. lang="bn" when the text is Bengali.
const BENGALI = /[\u0980-\u09FF]/;

function richBody(body: string) {
  return body.split(/\n{2,}/).map((para, pi) => (
    <p key={pi}>
      {para.split('\n').map((line, li) => (
        <Fragment key={li}>
          {li > 0 && <br />}
          {highlightLine(line).map((p, k) => (p.bold ? <b key={k}>{p.text}</b> : <Fragment key={k}>{p.text}</Fragment>))}
        </Fragment>
      ))}
    </p>
  ));
}

function AnnouncementView({ a, onClose }: { a: LeaderAnnouncementDto; onClose: () => void }) {
  const dlg = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const close = () => popLayer('ann', onClose);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    pushLayer('ann', () => {
      onClose();
      return true;
    });
    // focus the dialog itself (no focus ring flashing on the X for a tap); Tab goes to the X
    dlg.current?.focus({ preventScroll: true });
    // lock the agent app's scroll container behind the dialog
    const scroller = closeBtn.current?.closest('.agent-app') as HTMLElement | null;
    const prevOverflow = scroller?.style.overflow ?? '';
    if (scroller) scroller.style.overflow = 'hidden';
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      // the X is the only focusable element: Tab stays on it
      else if (e.key === 'Tab') {
        e.preventDefault();
        closeBtn.current?.focus();
      }
    };
    document.addEventListener('keydown', k);
    return () => {
      document.removeEventListener('keydown', k);
      if (scroller) scroller.style.overflow = prevOverflow;
      before?.focus?.({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per open
  }, []);
  const lang = BENGALI.test(a.title + a.body) ? 'bn' : 'en';
  return (
    <div className="ann-bg" onClick={close}>
      <div ref={dlg} tabIndex={-1} className="ann" role="dialog" aria-modal="true" aria-labelledby="ann-title" lang={lang} onClick={(e) => e.stopPropagation()}>
        <div className="ann-hd">
          <h3 id="ann-title">{a.title}</h3>
          <button ref={closeBtn} type="button" className="ann-x" aria-label="Close" onClick={close}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="ann-body">{richBody(a.body)}</div>
      </div>
    </div>
  );
}
