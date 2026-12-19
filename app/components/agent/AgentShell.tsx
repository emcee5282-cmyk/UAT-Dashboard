'use client';

// Agent app frame (design/agent-app.html): sticky tk-header (title + bell,
// 2px inset shadow once scrolled), bottom nav with the raised "+", the
// notifications dropdown, and the ticket-detail / New-ticket overlays,
// which every tab can open. Tabs are real routes: /tickets,
// /leader/balance, /leader/reports, /leader/missing. Account lives in the
// header avatar's dropdown (no page of its own).
import './agent-design.css';
import './agent-base.css';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCan } from '@/app/lib/auth/useSession';
import { useVisibilityPolling } from '@/app/lib/useVisibilityPolling';
import { useListDeliveredAck } from '@/app/lib/ticketAckClient';
import { I, Svg } from './icons';
import { useI18n } from './i18n';
import { loadShops, loadTickets, pendingAction, useTickets } from './store';
import { popLayer, pushLayer } from './backStack';
import NotificationDropdown from './NotificationDropdown';
import { loadAnnouncements, useAnnouncements } from './announcements';
import { closeTncSheet, loadTnc, useTncNew, useTncSheetOpen } from './tnc';
import TncSheet from './TncSheet';
import AccountDropdown from './AccountDropdown';
import { useSession } from '@/app/lib/auth/useSession';
import TicketDetail from './TicketDetail';
import NewTicket from './NewTicket';
import { usePullToRefresh } from './usePullToRefresh';
import { useKeyboardOpen } from './useKeyboardOpen';

// 'performance' = page opened from the account dropdown (no tab in the bar is lit).
export type AgentTab = 'tickets' | 'balance' | 'reports' | 'missing' | 'performance';

type Ctx = {
  tab: AgentTab;
  openTicket: (id: number) => void;
  openNew: () => void;
  toast: (msg: string) => void;
  flashId: number | null;
};
const AgentCtx = createContext<Ctx | null>(null);
export function useAgent() {
  const c = useContext(AgentCtx);
  if (!c) throw new Error('useAgent outside AgentShell');
  return c;
}

// Same cadence as the old Tickets page (visibility-paused) — now in the
// shell so the bell badge is current on every tab.
const POLL_INTERVAL_MS = 9000;
// Bell = staff announcements: rarely new, so a slower background poll.
const ANNOUNCE_POLL_MS = 30000;

const TAB_HREF: Record<AgentTab, string> = { tickets: '/tickets', balance: '/leader/balance', reports: '/leader/reports', missing: '/leader/missing', performance: '/leader/performance' };

export default function AgentShell({
  tab,
  title,
  headerExtra,
  children,
  initialTicketId,
  initialNew,
  onRefresh,
  onBack,
}: {
  tab: AgentTab;
  title: string;
  headerExtra?: React.ReactNode;
  children: React.ReactNode;
  initialTicketId?: number;
  initialNew?: boolean;
  // Pull-to-refresh: what this tab reloads (the bell badge is always refreshed too).
  onRefresh?: () => Promise<unknown>;
  // Shows a back arrow before the title (pages opened from elsewhere, e.g. Performance).
  onBack?: () => void;
}) {
  const router = useRouter();
  const { g } = useI18n();
  const canRaise = useCan('tickets.raise');
  const tncNew = useTncNew();
  const tncSheetOpen = useTncSheetOpen();
  const { rows } = useTickets();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const keyboardOpen = useKeyboardOpen();
  const [tdId, setTdId] = useState<number | null>(null);
  const [tdOpen, setTdOpen] = useState(false);
  const [ntOpen, setNtOpen] = useState(false);
  // Header dropdowns (bell / avatar): one open at a time; each is a back-stack
  // layer so Android back closes it first.
  const [dd, setDd] = useState<'np' | 'acc' | null>(null);
  const closeDd = useCallback((which: 'np' | 'acc', then?: () => void) => {
    setDd((cur) => (cur === which ? null : cur));
    popLayer(which, then);
  }, []);
  const toggleDd = (which: 'np' | 'acc', e: React.MouseEvent) => {
    e.stopPropagation();
    if (dd === which) return closeDd(which);
    const open = () => {
      setDd(which);
      pushLayer(which, () => {
        setDd((cur) => (cur === which ? null : cur));
        return true;
      });
    };
    if (dd) closeDd(dd, open);
    else open();
  };
  const session = useSession();
  const display = session?.name || session?.username || '';
  const initials = display.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase();
  const [flashId, setFlashId] = useState<number | null>(null);
  const [toastMsg, setToastMsg] = useState<{ text: string; n: number } | null>(null);

  useEffect(() => {
    loadTickets();
    loadShops();
    void loadAnnouncements();
    void loadTnc(); // Terms & conditions NEW badge (server state, once per page open)
    // PWA service worker (public/sw.js) — registered here for every agent screen
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  }, []);
  useVisibilityPolling(loadTickets, POLL_INTERVAL_MS);
  useVisibilityPolling(() => void loadAnnouncements(), ANNOUNCE_POLL_MS);
  // Rows reaching this leader = the team's newest messages delivered (✓✓).
  useListDeliveredAck(rows);

  // Design's showToast: text stays while it fades out.
  const [toastShow, setToastShow] = useState(false);
  const toast = useCallback((text: string) => {
    setToastMsg((p) => ({ text, n: (p?.n ?? 0) + 1 }));
    setToastShow(true);
  }, []);
  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastShow(false), 2600);
    return () => clearTimeout(t);
  }, [toastMsg]);

  /* ---- ticket detail ---- */
  const closeTd = useCallback(() => {
    setTdOpen(false);
    return true;
  }, []);
  const openTicketHere = useCallback(
    (id: number) => {
      setTdId(id);
      setTdOpen(true);
      pushLayer('td', closeTd);
    },
    [closeTd]
  );
  const openTicket = useCallback(
    (id: number) => {
      if (tab !== 'tickets') {
        pendingAction.openTicket = id;
        router.push('/tickets');
        return;
      }
      openTicketHere(id);
    },
    [tab, router, openTicketHere]
  );

  /* ---- new ticket ---- */
  const openNew = useCallback(() => setNtOpen(true), []);

  /* ---- deep links + actions carried over from another tab ---- */
  useEffect(() => {
    if (tab !== 'tickets') return;
    const id = initialTicketId ?? pendingAction.openTicket;
    const wantNew = initialNew || pendingAction.openNew;
    const flash = pendingAction.flash;
    pendingAction.openTicket = null;
    pendingAction.openNew = false;
    pendingAction.flash = null;
    if (initialTicketId || initialNew) history.replaceState(null, '', '/tickets');
    const t = setTimeout(
      () => {
        if (flash) setFlashId(flash);
        if (id) setTimeout(() => openTicketHere(id), flash ? 350 : 0);
        else if (wantNew) setNtOpen(true);
      },
      0
    );
    return () => clearTimeout(t);
    // mount only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // New ticket form: remounted after each close (fresh state next open)
  const [ntKey, setNtKey] = useState(0);
  const wasNtOpen = useRef(false);
  useEffect(() => {
    if (ntOpen) {
      wasNtOpen.current = true;
      return;
    }
    if (!wasNtOpen.current) return;
    wasNtOpen.current = false;
    const t = setTimeout(() => setNtKey((k) => k + 1), 300); // after the slide-out
    return () => clearTimeout(t);
  }, [ntOpen]);

  /* ---- header shadow on scroll ---- */
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const upd = () => setScrolled(el.scrollTop > 2);
    el.addEventListener('scroll', upd, { passive: true });
    upd();
    return () => el.removeEventListener('scroll', upd);
  }, []);

  /* ---- pull to refresh (off while a chat / new ticket / dropdown is open) ---- */
  const { indicatorRef: ptrIndicatorRef, bodyRef: ptrBodyRef } = usePullToRefresh(scrollRef, () => Promise.all([onRefresh?.(), loadTickets(), loadAnnouncements()]), tdOpen || ntOpen || dd !== null);

  const ctx = useMemo<Ctx>(() => ({ tab, openTicket, openNew, toast, flashId }), [tab, openTicket, openNew, toast, flashId]);
  // Server total of tickets with an unread reply (paged list: not all rows are loaded).
  // bell badge = unread staff announcements (ticket replies show on the Tickets tab, not the bell)
  const badge = useAnnouncements().unread;

  return (
    <AgentCtx.Provider value={ctx}>
      <div ref={scrollRef} className={`agent-app${tdOpen || ntOpen ? ' locked' : ''}`}>
        <div className="agent-page">
          <header className={`tk-header${scrolled ? ' scrolled' : ''}`}>
            <div className="tk-top">
              <div className="tk-title-row">
                {onBack && (
                  <button className="icon-btn tk-back" aria-label={g('back')} onClick={onBack}>
                    <Svg inner={I.back} />
                  </button>
                )}
                <h1 className="tk-title">{title}</h1>
              </div>
              <div className="tk-actions">
                <button className="icon-btn" aria-label="Notifications" aria-expanded={dd === 'np'} onClick={(e) => toggleDd('np', e)}>
                  <Svg inner={I.bell} />
                  <span className="dot" />
                  <span className="nb">{badge ? (badge > 9 ? '9+' : badge) : ''}</span>
                </button>
                {/* Account: avatar in the top-right corner opens the account dropdown (replaces the Account tab) */}
                <button className="icon-btn av" aria-label="Account" aria-expanded={dd === 'acc'} onClick={(e) => toggleDd('acc', e)}>
                  {initials}
                  {tncNew && <span className="av-new">{g('tncNew')}</span>}
                </button>
              </div>
            </div>
            {headerExtra}
          </header>
          {/* Pull-to-refresh, Messenger style: the content below the header
              slides down and the icon shows in the gap (usePullToRefresh). */}
          <div className="ptr-zone" aria-hidden>
            <div ref={ptrIndicatorRef} className="ptr">
              <Svg inner={I.refresh} size={20} sw={2.4} />
            </div>
          </div>
          <div ref={ptrBodyRef} className="ptr-body">
            {children}
          </div>
        </div>

        {canRaise && (
          <nav className={keyboardOpen ? 'nav nav-kb' : 'nav'}>
            <NavLink href={TAB_HREF.tickets} active={tab === 'tickets'} icon={I.navTickets} label={g('tickets')} />
            <NavLink href={TAB_HREF.balance} active={tab === 'balance'} icon={I.navBalance} label={g('balance')} />
            <a
              href="#"
              className="req"
              aria-label="New request"
              onClick={(e) => {
                e.preventDefault();
                openNew();
              }}
            >
              <span className="req-btn">
                <Svg inner={I.plus} sw={2.6} noSize />
              </span>
              <span className="req-gap" />
            </a>
            <NavLink href={TAB_HREF.reports} active={tab === 'reports'} icon={I.navReports} label={g('reports')} />
            <NavLink href={TAB_HREF.missing} active={tab === 'missing'} icon={I.navMissing} label={g('missing')} />
          </nav>
        )}

        <NotificationDropdown open={dd === 'np'} onClose={(then) => closeDd('np', then)} />
        <AccountDropdown open={dd === 'acc'} onClose={(then) => closeDd('acc', then)} />
        {tncSheetOpen && <TncSheet mode="view" onClose={closeTncSheet} />}

        <TicketDetail
          id={tdId}
          open={tdOpen}
          onBack={() => {
            setTdOpen(false);
            popLayer('td');
          }}
          onCreateNew={() => {
            setTdOpen(false);
            popLayer('td', () => setTimeout(() => setNtOpen(true), 250));
          }}
        />

        {canRaise && (
          <NewTicket
            key={ntKey}
            open={ntOpen}
            onClosed={() => setNtOpen(false)}
            onViewTicket={(id) => {
              setNtOpen(false);
              if (tab !== 'tickets') {
                pendingAction.openTicket = id;
                pendingAction.flash = id;
                router.push('/tickets');
                return;
              }
              setFlashId(null);
              requestAnimationFrame(() => setFlashId(id));
              setTimeout(() => openTicketHere(id), 350);
            }}
          />
        )}

        <div className={`toast${toastShow ? ' show' : ''}`}>{toastMsg?.text}</div>
      </div>
    </AgentCtx.Provider>
  );
}

function NavLink({ href, active, icon, label }: { href: string; active: boolean; icon: string; label: string }) {
  return (
    <Link href={href} className={active ? 'active' : undefined} aria-current={active ? 'page' : undefined} scroll={false}>
      <Svg inner={icon} sw={1.9} join noSize />
      <span>{label}</span>
    </Link>
  );
}
