'use client';

// Agent app frame (design/agent-app.html): sticky tk-header (title + bell,
// 2px inset shadow once scrolled), bottom nav with the raised "+", the
// notifications dropdown, and the ticket-detail / New-ticket overlays,
// which every tab can open. Tabs are real routes: /tickets,
// /leader/balance, /leader/reports, /leader/account.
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
import { loadShops, loadTickets, pendingAction, useTicketMeta, useTickets } from './store';
import { popLayer, pushLayer } from './backStack';
import NotificationDropdown from './NotificationDropdown';
import TicketDetail from './TicketDetail';
import NewTicket from './NewTicket';

export type AgentTab = 'tickets' | 'balance' | 'reports' | 'account';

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

const TAB_HREF: Record<AgentTab, string> = { tickets: '/tickets', balance: '/leader/balance', reports: '/leader/reports', account: '/leader/account' };

export default function AgentShell({
  tab,
  title,
  headerExtra,
  children,
  initialTicketId,
  initialNew,
}: {
  tab: AgentTab;
  title: string;
  headerExtra?: React.ReactNode;
  children: React.ReactNode;
  initialTicketId?: number;
  initialNew?: boolean;
}) {
  const router = useRouter();
  const { g } = useI18n();
  const canRaise = useCan('tickets.raise');
  const { rows } = useTickets();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [tdId, setTdId] = useState<number | null>(null);
  const [tdOpen, setTdOpen] = useState(false);
  const [ntOpen, setNtOpen] = useState(false);
  const [npOpen, setNpOpen] = useState(false);
  const [flashId, setFlashId] = useState<number | null>(null);
  const [toastMsg, setToastMsg] = useState<{ text: string; n: number } | null>(null);

  useEffect(() => {
    loadTickets();
    loadShops();
    // PWA service worker (public/sw.js) — registered here for every agent screen
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  }, []);
  useVisibilityPolling(loadTickets, POLL_INTERVAL_MS);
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

  const ctx = useMemo<Ctx>(() => ({ tab, openTicket, openNew, toast, flashId }), [tab, openTicket, openNew, toast, flashId]);
  // Server total of tickets with an unread reply (paged list: not all rows are loaded).
  const badge = useTicketMeta().unread;

  return (
    <AgentCtx.Provider value={ctx}>
      <div ref={scrollRef} className={`agent-app${tdOpen || ntOpen ? ' locked' : ''}`}>
        <div className="agent-page">
          <header className={`tk-header${scrolled ? ' scrolled' : ''}`}>
            <div className="tk-top">
              <div>
                <h1 className="tk-title">{title}</h1>
              </div>
              <div className="tk-actions">
                <button
                  className="icon-btn"
                  aria-label="Notifications"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (npOpen) {
                      setNpOpen(false);
                      popLayer('np');
                      return;
                    }
                    setNpOpen(true);
                    pushLayer('np', () => {
                      setNpOpen(false);
                      return true;
                    });
                  }}
                >
                  <Svg inner={I.bell} />
                  <span className="dot" />
                  <span className="nb">{badge ? (badge > 9 ? '9+' : badge) : ''}</span>
                </button>
              </div>
            </div>
            {headerExtra}
          </header>
          {children}
        </div>

        {canRaise && (
          <nav className="nav">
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
            <NavLink href={TAB_HREF.account} active={tab === 'account'} icon={I.navAccount} label={g('account')} />
          </nav>
        )}

        <NotificationDropdown
          open={npOpen}
          onClose={(then) => {
            setNpOpen(false);
            popLayer('np', then);
          }}
        />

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
