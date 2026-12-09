'use client';

// Agent app → Missing (missing deposits). UI from the "Missing Deposits Mock":
// tabs All / Missing / Video Case / No Response / History, Method (or Status
// on History) filter, export, a 2-hour answer window per case, and Received /
// Not Received answers in a centred dialog.
//
// Data: cases POSTed by the sender system (/api/integrations/missing-cases),
// read from GET /api/leader/missing on open and on pull-to-refresh only.
// While the page is open, GET /api/leader/missing/counts is polled every 3 s
// (background request, paused while the app is hidden) so a "N new cases"
// banner appears straight away; the list itself waits for the pull/tap.
// Timers run from the server's post time, corrected for the phone's clock.
import './missing.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AgentShell, { useAgent } from '@/app/components/agent/AgentShell';
import { I, Svg } from '@/app/components/agent/icons';
import { useI18n } from '@/app/components/agent/i18n';
import { popLayer, pushLayer } from '@/app/components/agent/backStack';
import { useVisibilityPolling } from '@/app/lib/useVisibilityPolling';
import { BACKGROUND_POLL_HEADERS } from '@/app/lib/auth/backgroundPoll';
import { redirectIfSessionExpired } from '@/app/lib/notesApp';
import { MISSING_ANSWER_WINDOW_MS, MISSING_REASONS, MISSING_TEXT_MAX, type MissingCaseDto } from '@/app/lib/missingCases';
import type { MissingPinStatus } from '@/app/lib/missingPin';
import MissingPin from './MissingPin';
import SlipViewer from './SlipViewer';

const LIMIT = MISSING_ANSWER_WINDOW_MS; // answer window, counted from when the case was posted
const MIN = 60000;
const COUNTS_POLL_MS = 3000;
const PAGE = 30; // cards rendered at first / added per scroll

type Kind = 'missing' | 'vdo';
type Method = 'cashout' | 'send';
type Answer = { status: 'received' | 'not'; reason: string; fix: string; remark: string; at: number };
type Case = { id: number; shop: string; ref: string; amt: number; method: Method; kind: Kind; created: number; proof: string; answer: Answer | null };
type Tab = 'all' | 'missing' | 'vdo' | 'nr' | 'hist';

// API case → page case. `skew` = server clock − phone clock, so every time
// is moved onto the phone's clock and the timers stay right even if the
// phone's time is off.
function toCase(c: MissingCaseDto, skew: number): Case {
  return {
    id: c.id,
    shop: c.shopName,
    ref: c.reference,
    amt: c.amount,
    method: c.method === 'cashout' ? 'cashout' : 'send',
    kind: c.kind === 'video' ? 'vdo' : 'missing',
    created: Date.parse(c.createdAt) - skew,
    proof: c.proofUrl,
    answer: c.answer
      ? {
          status: c.answer.status === 'received' ? 'received' : 'not',
          reason: c.answer.reason,
          fix: c.answer.correctReference,
          remark: c.answer.remark,
          at: Date.parse(c.answer.answeredAt) - skew,
        }
      : null,
  };
}

type Load = { cases: Case[]; maxId: number } | null;
type SubmitResult = 'ok' | 'error';

const TABS: [Tab, string][] = [
  ['all', 'All'],
  ['missing', 'Missing'],
  ['vdo', 'Video Case'],
  ['nr', 'No Response'],
  ['hist', 'History'],
];
const TAB_NAME: Record<Tab, string> = { all: 'All', missing: 'Missing', vdo: 'Video Case', nr: 'No Response', hist: 'History' };
const EMPTY: Record<Tab, string> = { all: 'No open cases', missing: 'No missing cases', vdo: 'No video cases', nr: 'No overdue cases', hist: 'No answered cases yet' };
// Same list the server validates against (app/lib/missingCases.ts).
const REASONS: [string, null | 'ref' | 'txt'][] = MISSING_REASONS.map((r) => [r.label, r.need]);

const num = (n: number) => n.toLocaleString('en-US');
const bdt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const fmtT = (t: number) => bdt.format(t).replace(',', ' ·');
const leftOf = (d: Case, now: number) => d.created + LIMIT - now;
const stateOf = (d: Case, now: number) => (d.answer ? 'hist' : leftOf(d, now) <= 0 ? 'nr' : 'open');
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const ago = (ms: number) => {
  const m = Math.floor(ms / MIN);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
};
const tone = (ms: number) => (ms > 60 * MIN ? 'g' : ms > 30 * MIN ? 'y' : 'r');
const inTab = (d: Case, t: Tab, now: number) => {
  const s = stateOf(d, now);
  if (t === 'all') return s === 'open';
  if (t === 'missing') return s === 'open' && d.kind === 'missing';
  if (t === 'vdo') return s === 'open' && d.kind === 'vdo';
  if (t === 'nr') return s === 'nr';
  return s === 'hist';
};
const methodLabel = (m: Method) => (m === 'cashout' ? 'Cashout' : 'Send Money');
const TIME_UP = 'Time is up. Moved to No Response.';

// Entry: the Missing PIN comes first. One status call on open; the case list
// is only fetched once this login session is unlocked. Any 403 from a Missing
// route (e.g. an admin reset the PIN) drops back to the PIN screen.
export default function LeaderMissingPage() {
  const { g } = useI18n();
  const [pin, setPin] = useState<MissingPinStatus | 'error' | null>(null);
  const [justSet, setJustSet] = useState(false);
  const check = useCallback(
    () =>
      fetch('/api/leader/missing-pin/status', { cache: 'no-store' })
        .then(redirectIfSessionExpired)
        .then((r) => (r.ok ? (r.json() as Promise<MissingPinStatus>) : Promise.reject()))
        .then(setPin)
        .catch(() => setPin('error')),
    []
  );
  useEffect(() => {
    void check();
  }, [check]);
  const onPinRequired = useCallback(() => {
    setPin(null);
    void check();
  }, [check]);

  if (pin && pin !== 'error' && pin.unlocked) return <MissingMain onPinRequired={onPinRequired} notice={justSet ? 'PIN set' : ''} />;
  return (
    <AgentShell tab="missing" title={g('missing')} onRefresh={check}>
      {pin === 'error' ? (
        <div className="ms ms-empty">
          <strong>{g('loadFail')}</strong>
          <button type="button" className="ms-btn ms-retry" onClick={() => void check()}>
            {g('retry')}
          </button>
        </div>
      ) : pin ? (
        <MissingPin
          status={pin}
          onUnlocked={(set) => {
            setJustSet(set);
            setPin({ ...pin, unlocked: true });
          }}
        />
      ) : (
        <div className="ms-pin" aria-busy />
      )}
    </AgentShell>
  );
}

const COPY_SVG = '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>';
const PLAY_SVG = '<path d="M7 4v16l13-8z"/>';
const PHOTO_SVG = '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-8 8"/>';
const CLOSE_SVG = '<path d="M6 6l12 12M18 6 6 18"/>';

// note = History card's "view remark" icon: the full answer (reason, correct reference, remark).
type Mode = 'ok' | 'no' | 'proof' | 'note';
type Dlg = { d: Case; mode: Mode } | null;
const NOTE_SVG = '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/>';

function MissingMain({ onPinRequired, notice }: { onPinRequired: () => void; notice: string }) {
  const { g } = useI18n();
  const [tab, setTab] = useState<Tab>('all');
  const [f, setF] = useState('all');
  const [q, setQ] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [load, setLoad] = useState<Load>(null);
  const [error, setError] = useState(false);
  const [newCount, setNewCount] = useState(0);
  const data = useMemo(() => load?.cases ?? [], [load]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // List: on open + pull-to-refresh (+ the "new cases" banner tap). A failed
  // refresh keeps the list already shown.
  const alive = useRef(true);
  const reload = useCallback(
    () =>
      fetch('/api/leader/missing', { cache: 'no-store' })
        .then(redirectIfSessionExpired)
        .then((r) => {
          if (r.status === 403) onPinRequired();
          return r.ok ? (r.json() as Promise<{ now: string; cases: MissingCaseDto[] }>) : Promise.reject();
        })
        .then((d) => {
          if (!alive.current) return;
          const skew = Date.parse(d.now) - Date.now();
          setLoad({ cases: d.cases.map((c) => toCase(c, skew)), maxId: d.cases.reduce((m, c) => Math.max(m, c.id), 0) });
          setNewCount(0);
          setError(false);
        })
        .catch(() => {
          if (alive.current) setError(true);
        }),
    [onPinRequired]
  );
  useEffect(() => {
    alive.current = true;
    void reload();
    return () => {
      alive.current = false;
    };
  }, [reload]);

  // Live count of cases posted since the list loaded (every 3 s while visible).
  const maxId = load?.maxId;
  const pollCounts = useCallback(() => {
    if (maxId === undefined) return;
    fetch(`/api/leader/missing/counts?since=${maxId}`, { cache: 'no-store', headers: BACKGROUND_POLL_HEADERS })
      .then(redirectIfSessionExpired)
      .then((r) => {
        if (r.status === 403) onPinRequired();
        return r.ok ? (r.json() as Promise<{ newCount: number }>) : Promise.reject();
      })
      .then((d) => {
        if (alive.current) setNewCount(d.newCount);
      })
      .catch(() => {});
  }, [maxId, onPinRequired]);
  useVisibilityPolling(pollCounts, COUNTS_POLL_MS);

  // Answer locally after the server accepted it (no full reload needed).
  const applyAnswer = useCallback((id: number, answer: Answer) => {
    setLoad((l) => (l ? { ...l, cases: l.cases.map((c) => (c.id === id ? { ...c, answer } : c)) } : l));
  }, []);

  const opts: [string, string][] =
    tab === 'hist'
      ? [
          ['all', 'All'],
          ['received', 'Received'],
          ['not', 'Not Received'],
        ]
      : [
          ['all', 'All'],
          ['cashout', 'Cashout'],
          ['send', 'Send Money'],
        ];

  const rows = useMemo(() => {
    const qq = q.trim().toLowerCase();
    let r = data.filter((d) => inTab(d, tab, now));
    if (tab === 'hist') {
      if (f !== 'all') r = r.filter((d) => d.answer!.status === f);
    } else if (f !== 'all') r = r.filter((d) => d.method === f);
    if (qq) r = r.filter((d) => d.shop.toLowerCase().includes(qq) || d.ref.includes(qq));
    return tab === 'hist' ? r.sort((a, b) => b.answer!.at - a.answer!.at) : r.sort((a, b) => a.created - b.created);
  }, [data, tab, f, q, now]);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    popLayer('ms-dd');
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = () => closeMenu();
    document.addEventListener('click', onDoc);
    return () => document.removeEventListener('click', onDoc);
  }, [menuOpen, closeMenu]);

  const sel = opts.find((o) => o[0] === f);
  const header = (
    <>
      <div className="ms-sr">
        <label className="tk-search ms-search">
          <Svg inner={I.search} sw={2.2} />
          <input type="search" autoComplete="off" placeholder={g('search')} aria-label="Search shop or reference" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="ms-tools">
          <button
            type="button"
            className={`ms-dd${f !== 'all' ? ' on' : ''}`}
            aria-haspopup="true"
            aria-expanded={menuOpen}
            onClick={(e) => {
              e.stopPropagation();
              if (menuOpen) return closeMenu();
              setMenuOpen(true);
              pushLayer('ms-dd', () => {
                setMenuOpen(false);
                return true;
              });
            }}
          >
            <span>{f === 'all' ? (tab === 'hist' ? 'Status' : 'Method') : sel?.[1]}</span>
            <Svg inner={I.chevDown} size={14} sw={2.4} />
          </button>
          {menuOpen && (
            <ul className="ms-menu" role="menu">
              {opts.map(([k, l]) => (
                <li key={k}>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={f === k}
                    onClick={(e) => {
                      e.stopPropagation();
                      setF(k);
                      closeMenu();
                    }}
                  >
                    {l}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <ExportBtn rows={rows} tab={tab} f={f} />
        </div>
      </div>
      <div className="ms-tabs" role="tablist">
        {TABS.map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="tab"
            className="ms-tab"
            aria-selected={tab === k}
            onClick={(e) => {
              setTab(k);
              setF('all');
              // tabs scroll sideways when they don't fit: keep the chosen one fully in view
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }}
          >
            {l}
          </button>
        ))}
      </div>
      {/* In the sticky header so it's seen wherever the leader has scrolled. */}
      {newCount > 0 && (
        <button type="button" className="ms-new" onClick={() => void reload()}>
          <span className="ms-new-dot" aria-hidden />
          {newCount} new {newCount === 1 ? 'case' : 'cases'} · Pull down or tap to refresh
        </button>
      )}
    </>
  );

  return (
    <AgentShell tab="missing" title={g('missing')} headerExtra={header} onRefresh={reload}>
      {load ? (
        <MissingBody rows={rows} tab={tab} filterKey={f} q={q} now={now} applyAnswer={applyAnswer} reload={reload} onPinRequired={onPinRequired} notice={notice} />
      ) : (
        <div className="ms">
          {error ? (
            <div className="ms-empty">
              <strong>{g('loadFail')}</strong>
              <button type="button" className="ms-btn ms-retry" onClick={() => void reload()}>
                {g('retry')}
              </button>
            </div>
          ) : (
            <div className="ms-list" aria-busy>
              {[0, 1, 2].map((i) => (
                <div key={i} className="ms-card ms-sk" />
              ))}
            </div>
          )}
        </div>
      )}
    </AgentShell>
  );
}

// Balance-tab export template (app/lib/missingExport.ts): Cashout / Send Money
// sheets, every case matching the tab + filter + search (not only the loaded 30s).
function ExportBtn({ rows, tab, f }: { rows: Case[]; tab: Tab; f: string }) {
  const { toast } = useAgent();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy) return;
    if (!rows.length) return toast('Nothing to export');
    setBusy(true);
    try {
      const at = Date.now();
      const { downloadMissingExport } = await import('@/app/lib/missingExport');
      const lines: ('cashout' | 'sendmoney')[] = tab !== 'hist' && f === 'cashout' ? ['cashout'] : tab !== 'hist' && f === 'send' ? ['sendmoney'] : ['cashout', 'sendmoney'];
      await downloadMissingExport(
        rows.map((d) => {
          const s = stateOf(d, at);
          const a = d.answer;
          return {
            shop: d.shop,
            reference: d.ref,
            amount: d.amt,
            product: d.method === 'cashout' ? 'cashout' : 'sendmoney',
            type: d.kind === 'vdo' ? 'Video Case' : 'Missing',
            status: s === 'hist' ? (a!.status === 'received' ? 'Received' : 'Not Received') : s === 'nr' ? 'No Response' : 'Pending',
            remaining: s === 'open' ? clock(leftOf(d, at)) : '',
            created: fmtT(d.created),
            expired: fmtT(d.created + LIMIT),
            answered: a ? fmtT(a.at) : '',
            reason: a?.reason || '',
            correctReference: a?.fix || '',
            remark: a?.remark || '',
            proofLink: d.proof,
          };
        }),
        lines,
        TAB_NAME[tab]
      );
    } catch {
      toast('Export failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="ms-ex" aria-label="Export" title="Export" onClick={run} disabled={busy} aria-busy={busy}>
      <Svg inner={I.download} size={16} sw={2.2} />
    </button>
  );
}

// Loads the next 30 when it nears the viewport (same as the Balance tab's sentinel).
function Sentinel({ onReach }: { onReach: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onReach);
  useEffect(() => {
    cb.current = onReach;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && cb.current(), { rootMargin: '0px 0px 400px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <div ref={ref} className="ms-more" aria-label="Loading more" />;
}

function MissingBody({
  rows,
  tab,
  filterKey,
  q,
  now,
  applyAnswer,
  reload,
  onPinRequired,
  notice,
}: {
  rows: Case[];
  tab: Tab;
  filterKey: string;
  q: string;
  now: number;
  applyAnswer: (id: number, a: Answer) => void;
  reload: () => Promise<unknown>;
  onPinRequired: () => void;
  notice?: string;
}) {
  const { toast } = useAgent();
  // One-off notice handed over by the PIN screen ("PIN set").
  const shownNotice = useRef(false);
  useEffect(() => {
    if (notice && !shownNotice.current) {
      shownNotice.current = true;
      toast(notice);
    }
  }, [notice, toast]);
  const [dlg, setDlg] = useState<Dlg>(null);
  const dlgRef = useRef<HTMLDialogElement>(null);

  const closeDlg = useCallback(() => {
    dlgRef.current?.close();
  }, []);
  const openDlg = useCallback((d: Case, mode: Mode) => {
    setDlg({ d, mode });
    const el = dlgRef.current;
    if (el && !el.open) {
      el.showModal();
      pushLayer('ms-dlg', () => {
        el.close();
        return true;
      });
    }
  }, []);
  // Every close path (X, Cancel, Esc, backdrop, submit) ends here.
  useEffect(() => {
    const el = dlgRef.current;
    if (!el) return;
    const onClose = () => {
      setDlg(null);
      popLayer('ms-dlg');
    };
    el.addEventListener('close', onClose);
    return () => el.removeEventListener('close', onClose);
  }, []);

  const copy = (ref: string) =>
    navigator.clipboard.writeText(ref).then(
      () => toast('Reference copied'),
      () => toast('Copy blocked')
    );

  // Saves on the server first; the card only moves to History once it's stored.
  // Expired / already answered → close, say so, reload so the card moves tab.
  const submit = async (ans: Omit<Answer, 'at'>): Promise<SubmitResult> => {
    if (!dlg) return 'error';
    const d = dlg.d;
    // Window ran out while the popup was open: blocked here, and the server
    // refuses late answers too (410 expired).
    if (leftOf(d, Date.now()) <= 0) {
      closeDlg();
      toast(TIME_UP);
      return 'error';
    }
    const body =
      ans.status === 'received'
        ? { status: 'received', remark: ans.remark }
        : { status: 'not_received', reason: ans.reason, correctReference: ans.fix, remark: ans.remark };
    let res: Response;
    try {
      res = redirectIfSessionExpired(
        await fetch(`/api/leader/missing/${d.id}/answer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      );
    } catch {
      toast('Not sent. Check your connection.');
      return 'error';
    }
    const j = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    if (res.ok) {
      closeDlg();
      applyAnswer(d.id, { ...ans, at: Date.now() });
      toast('Submitted · moved to History');
      return 'ok';
    }
    if (res.status === 403) {
      closeDlg();
      onPinRequired();
      return 'error';
    }
    if (j.code === 'expired' || j.code === 'answered' || res.status === 404) {
      closeDlg();
      toast(j.code === 'expired' ? TIME_UP : j.error || 'This case was updated.');
      void reload();
      return 'error';
    }
    toast(j.error || 'Not sent. Try again.');
    return 'error';
  };

  // Only 30 cards render at first; 30 more each time the list end nears the
  // screen. Totals and export still cover every matching case. Resets to 30
  // when the tab / filter / search changes.
  const listKey = `${tab}|${filterKey}|${q}`;
  const [shown, setShown] = useState({ key: listKey, n: PAGE });
  if (shown.key !== listKey) setShown({ key: listKey, n: PAGE });
  const n = shown.key === listKey ? shown.n : PAGE;
  const visible = rows.slice(0, n);

  const total = rows.reduce((a, d) => a + d.amt, 0);
  const guide =
    tab === 'nr' ? (
      'Not answered within 2 hrs. View only.'
    ) : tab === 'hist' ? (
      'Cases already answered.'
    ) : (
      <>
        <b>Answer before timer expires.</b> Unanswered transaction will be added to your report.
      </>
    );

  return (
    <div className="ms">
      <section className="ms-sum" aria-live="polite">
        <div>
          <small>Total amount</small>
          <strong>{num(total)}</strong>
        </div>
        <div>
          <small>Total count</small>
          <strong>{num(rows.length)}</strong>
        </div>
      </section>
      {tab === 'nr' || tab === 'hist' ? (
        <p className="ms-guide">{guide}</p>
      ) : (
        <p className="ms-guide ms-guide-warn">
          <i />
          <span>{guide}</span>
        </p>
      )}

      <div className="ms-list">
        {rows.length ? (
          <>
            {visible.map((d, i) => (
              <CaseCard key={d.id} d={d} i={i} now={now} onCopy={copy} onOpen={openDlg} />
            ))}
            {rows.length > n && <Sentinel onReach={() => setShown({ key: listKey, n: n + PAGE })} />}
          </>
        ) : (
          <div className="ms-empty">
            <strong>{EMPTY[tab]}</strong>
            {q ? 'Try another search.' : 'You are all caught up.'}
          </div>
        )}
      </div>

      <dialog
        ref={dlgRef}
        className="ms-dlg"
        onClick={(e) => {
          if (e.target === e.currentTarget) closeDlg();
        }}
      >
        {dlg && <DialogBody key={`${dlg.d.id}-${dlg.mode}`} dlg={dlg} now={now} onClose={closeDlg} onCopy={copy} onOpen={openDlg} onSubmit={submit} />}
      </dialog>
    </div>
  );
}

function CopyBtn({ refNo, onCopy }: { refNo: string; onCopy: (r: string) => void }) {
  return (
    <button type="button" className="ms-cpy" aria-label="Copy reference" onClick={() => onCopy(refNo)}>
      <Svg inner={COPY_SVG} size={14} sw={2} />
    </button>
  );
}

function ProofBtn({ d, onOpen }: { d: Case; onOpen: (d: Case, m: 'proof') => void }) {
  const v = d.kind === 'vdo';
  return (
    <button type="button" className="ms-vid" onClick={() => onOpen(d, 'proof')}>
      {v ? <Svg inner={PLAY_SVG} size={12} sw={0} fill /> : <Svg inner={PHOTO_SVG} size={13} sw={2.2} />}
      {v ? 'Slip Video Proof' : 'Slip Proof'}
    </button>
  );
}

function CaseCard({ d, i, now, onCopy, onOpen }: { d: Case; i: number; now: number; onCopy: (r: string) => void; onOpen: (d: Case, m: Mode) => void }) {
  const s = stateOf(d, now);
  const l = leftOf(d, now);
  const tn = tone(l);
  return (
    <article className="ms-card">
      <div className="ms-top">
        <span className="ms-n">{i + 1}</span>
        <span className="ms-shop">{d.shop}</span>
        <span className={`ms-pill ${d.method === 'cashout' ? 'm-cashout' : 'm-send'}`}>{methodLabel(d.method)}</span>
      </div>
      <div className="ms-grid">
        <div>
          <small>Reference</small>
          <span className="ms-refv">
            <span className="ms-big">{d.ref}</span>
            <CopyBtn refNo={d.ref} onCopy={onCopy} />
          </span>
        </div>
        <div>
          <small>Amount</small>
          <span className="ms-big">{num(d.amt)}</span>
        </div>
        {s === 'open' ? (
          <div className="ms-tc">
            <small>Time left</small>
            <span className={`ms-tm t-${tn}`}>{clock(l)}</span>
          </div>
        ) : s === 'nr' ? (
          <div className="ms-tc">
            <small>Overdue</small>
            <span className="ms-tm t-x">{ago(-l)}</span>
          </div>
        ) : (
          <div />
        )}
      </div>

      {s === 'hist' ? (
        <>
          <div className="ms-meta">
            {d.answer!.status === 'received' ? (
              <span className="ms-ans a-ok">Received</span>
            ) : (
              <span className="ms-ans a-no">
                Not Received{d.answer!.reason ? ` · ${d.answer!.reason}` : ''}
              </span>
            )}
            {(d.answer!.remark || d.answer!.fix) && (
              <button type="button" className="ms-ri" aria-label="View remark" title="View remark" onClick={() => onOpen(d, 'note')}>
                <Svg inner={NOTE_SVG} size={15} sw={2} join />
              </button>
            )}
          </div>
          <div className="ms-meta">
            <span className="ms-dts">
              <span className="ms-ct">Created {fmtT(d.created)}</span>
              <span className="ms-ct">Answered {fmtT(d.answer!.at)}</span>
            </span>
            <ProofBtn d={d} onOpen={onOpen} />
          </div>
        </>
      ) : (
        <>
          {s === 'open' && (
            <div className={`ms-bar t-${tn}`}>
              <i style={{ width: `${((l / LIMIT) * 100).toFixed(1)}%` }} />
            </div>
          )}
          <div className="ms-meta">
            <span className="ms-dts">
              <span className="ms-ct">Created {fmtT(d.created)}</span>
              {s === 'nr' && <span className="ms-ct">Expired {fmtT(d.created + LIMIT)}</span>}
            </span>
            <ProofBtn d={d} onOpen={onOpen} />
          </div>
          {s === 'open' && (
            <div className="ms-acts">
              <button type="button" className="ms-btn ok" onClick={() => onOpen(d, 'ok')}>
                Received
              </button>
              <button type="button" className="ms-btn no" onClick={() => onOpen(d, 'no')}>
                Not Received
              </button>
            </div>
          )}
        </>
      )}
    </article>
  );
}

// Slip preview. Only mounted when the leader taps Slip Proof / Slip Video
// Proof, so nothing is downloaded before that tap. The browser loads the file
// straight from the link (S3) — it never passes through or is saved by our
// server or database; we only keep the link. Closing the dialog unmounts it.
function ProofMedia({ url, video }: { url: string; video: boolean }) {
  const [st, setSt] = useState<'loading' | 'ok' | 'err'>('loading');
  // tap the slip → full-screen viewer (SlipViewer); a video carries on from where the preview was
  const [full, setFull] = useState<{ t: number; muted: boolean } | null>(null);
  const [playing, setPlaying] = useState(false);
  const vid = useRef<HTMLVideoElement>(null);
  const autoPlayed = useRef(false);
  // Video plays by itself ONCE: as soon as it can play on this first open of the
  // preview. After that only when the leader starts it. Sound first (the tap that
  // opened the dialog allows it), muted if the browser refuses.
  const autoPlay = () => {
    const v = vid.current;
    if (!v || autoPlayed.current) return;
    autoPlayed.current = true;
    void v.play().catch(() => {
      v.muted = true;
      void v.play().catch(() => {});
    });
  };
  const togglePlay = () => {
    const v = vid.current;
    if (!v) return;
    autoPlayed.current = true; // the leader took over: no late autoplay
    if (v.paused) void v.play().catch(() => {});
    else v.pause();
  };
  const openFull = () => {
    if (st !== 'ok') return;
    const v = vid.current;
    autoPlayed.current = true;
    v?.pause();
    setFull({ t: v?.currentTime ?? 0, muted: v?.muted ?? false });
  };
  return (
    <div className={`ms-pv${video ? '' : ' ph'}`} aria-busy={st === 'loading'}>
      {video ? (
        <>
          {/* tap the video = full-screen player; the small corner button = play / pause right here */}
          <video
            ref={vid}
            className={`ms-media${st === 'ok' ? ' tap' : ''}`}
            src={url}
            playsInline
            preload="auto"
            onLoadedMetadata={() => setSt('ok')}
            onCanPlay={autoPlay}
            onError={() => setSt('err')}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onClick={openFull}
          />
          {st === 'ok' && !playing && (
            <span className="ms-play ms-pv-play" aria-hidden>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" /></svg>
            </span>
          )}
          {st === 'ok' && (
            <button type="button" className="ms-pv-pp" aria-label={playing ? 'Pause' : 'Play'} onClick={togglePlay}>
              {playing ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" /></svg>
              )}
            </button>
          )}
        </>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- external slip link, shown as-is (no Next image optimiser / no copy on our server)
        <img className={`ms-media${st === 'ok' ? ' tap' : ''}`} src={url} alt="Slip proof" referrerPolicy="no-referrer" decoding="async" onLoad={() => setSt('ok')} onError={() => setSt('err')} onClick={openFull} />
      )}
      {st === 'loading' && <span className="ms-pv-msg"><span className="ms-spin" aria-hidden />Loading…</span>}
      {full && (
        <SlipViewer
          url={url}
          video={video}
          startAt={full.t}
          muted={full.muted}
          onClose={(t) => {
            setFull(null);
            // back on the preview: same spot, paused (it never starts by itself again)
            if (vid.current && t !== undefined) vid.current.currentTime = t;
          }}
        />
      )}
      {st === 'err' && <span className="ms-pv-msg err">Could not load the {video ? 'video' : 'slip'}. Try “Open link”.</span>}
    </div>
  );
}

function DialogBody({
  dlg,
  now,
  onClose,
  onCopy,
  onOpen,
  onSubmit,
}: {
  dlg: NonNullable<Dlg>;
  now: number;
  onClose: () => void;
  onCopy: (r: string) => void;
  onOpen: (d: Case, m: Mode) => void;
  onSubmit: (a: Omit<Answer, 'at'>) => Promise<SubmitResult>;
}) {
  const { d, mode } = dlg;
  const [remark, setRemark] = useState('');
  const [reason, setReason] = useState<number | null>(null);
  const [fix, setFix] = useState('');
  // Submit waits for the server; a second tap can't send it twice.
  const [busy, setBusy] = useState(false);
  const send = (a: Omit<Answer, 'at'>) => {
    if (busy) return;
    setBusy(true);
    void onSubmit(a).then((r) => r !== 'ok' && setBusy(false));
  };

  const hd = (t: string) => (
    <div className="ms-hd">
      <h2>{t}</h2>
      <button type="button" className="ms-xb" aria-label="Close" onClick={onClose}>
        <Svg inner={CLOSE_SVG} size={16} sw={2.2} />
      </button>
    </div>
  );
  const tx = (
    <div className="ms-tx">
      <span className="ms-txs">{d.shop}</span>
      <b>{num(d.amt)}</b>
      <span className="ms-refv">
        Ref <span className="ms-txs">{d.ref}</span>
        <CopyBtn refNo={d.ref} onCopy={onCopy} />
      </span>
      <span>{methodLabel(d.method)}</span>
    </div>
  );

  if (mode === 'note' && d.answer) {
    const a = d.answer;
    return (
      <div className="ms-sh">
        {hd('Answer details')}
        {tx}
        <dl className="ms-kv">
          <dt>Status</dt>
          <dd className={a.status === 'received' ? 'ok' : 'no'}>{a.status === 'received' ? 'Received' : 'Not Received'}</dd>
          {a.reason && (
            <>
              <dt>Reason</dt>
              <dd>{a.reason}</dd>
            </>
          )}
          {a.fix && (
            <>
              <dt>Correct reference</dt>
              <dd className="ms-refv">
                <span className="ms-txs">{a.fix}</span>
                <CopyBtn refNo={a.fix} onCopy={onCopy} />
              </dd>
            </>
          )}
          {a.remark && (
            <>
              <dt>Remark</dt>
              <dd className="ms-rmk">{a.remark}</dd>
            </>
          )}
          <dt>Answered</dt>
          <dd>{fmtT(a.at)}</dd>
        </dl>
        <div className="ms-foot one">
          <button type="button" className="ms-btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    );
  }

  if (mode === 'proof') {
    const v = d.kind === 'vdo';
    return (
      <div className="ms-sh">
        {hd(v ? 'Slip Video Proof' : 'Slip Proof')}
        {tx}
        <ProofMedia url={d.proof} video={v} />
        <div className="ms-lnk">
          <code>{d.proof}</code>
          <a href={d.proof} target="_blank" rel="noopener noreferrer">
            Open link
          </a>
        </div>
        {stateOf(d, now) === 'open' && (
          <div className="ms-acts">
            <button type="button" className="ms-btn ok" onClick={() => onOpen(d, 'ok')}>
              Received
            </button>
            <button type="button" className="ms-btn no" onClick={() => onOpen(d, 'no')}>
              Not Received
            </button>
          </div>
        )}
      </div>
    );
  }

  if (mode === 'ok') {
    return (
      <form
        className="ms-sh"
        onSubmit={(e) => {
          e.preventDefault();
          send({ status: 'received', reason: '', fix: '', remark: remark.trim() });
        }}
      >
        {hd('Received')}
        {tx}
        <label className="ms-lbl" htmlFor="ms-rm">
          Remark <em>(optional)</em>
        </label>
        <textarea id="ms-rm" className="ms-in" maxLength={MISSING_TEXT_MAX} placeholder="Add a note" value={remark} onChange={(e) => setRemark(e.target.value)} />
        <p className="ms-note">
          Tap Submit to confirm <b>Received</b>.
        </p>
        <div className="ms-foot">
          <button type="button" className="ms-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="ms-btn sub" disabled={busy}>
            Submit
          </button>
        </div>
      </form>
    );
  }

  const need = reason === null ? null : REASONS[reason][1];
  const missingInput = !!need && !fix.trim();
  return (
    <form
      className="ms-sh"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason === null || missingInput) return;
        send({ status: 'not', reason: REASONS[reason][0], fix: need === 'ref' ? fix.trim() : '', remark: need === 'txt' ? fix.trim() : '' });
      }}
    >
      {hd('Not Received')}
      {tx}
      <span className="ms-lbl">Select reason</span>
      <div className="ms-opts">
        {REASONS.map(([r], i) => (
          <label key={r} className="ms-opt">
            <input
              type="radio"
              name="ms-rs"
              checked={reason === i}
              onChange={() => {
                setReason(i);
                setFix('');
              }}
            />
            {r}
          </label>
        ))}
      </div>
      {need === 'ref' && (
        <>
          <label className="ms-lbl" htmlFor="ms-fx">
            Correct reference
          </label>
          <input id="ms-fx" className="ms-in" autoComplete="off" placeholder="Correct reference" value={fix} onChange={(e) => setFix(e.target.value)} />
        </>
      )}
      {need === 'txt' && (
        <>
          <label className="ms-lbl" htmlFor="ms-fx">
            Remark
          </label>
          <textarea id="ms-fx" className="ms-in" maxLength={MISSING_TEXT_MAX} placeholder="Type remark" value={fix} onChange={(e) => setFix(e.target.value)} />
        </>
      )}
      <p className="ms-note">
        {reason === null ? (
          'Select a reason.'
        ) : missingInput ? (
          need === 'ref' ? 'Enter correct reference to proceed.' : 'Enter remark to proceed.'
        ) : (
          <>
            Tap Submit to confirm <b>Not Received · {REASONS[reason][0]}</b>.
          </>
        )}
      </p>
      <div className="ms-foot">
        <button type="button" className="ms-btn" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="ms-btn sub" disabled={busy || reason === null || missingInput}>
          Submit
        </button>
      </div>
    </form>
  );
}
