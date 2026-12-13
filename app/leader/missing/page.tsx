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
import { MISSING_REASONS, MISSING_TEXT_MAX, MISSING_WALLET_LABEL, type MissingCaseDto, type MissingListResponse, type MissingWalletType } from '@/app/lib/missingCases';
import type { MissingPinStatus } from '@/app/lib/missingPin';
import MissingPin from './MissingPin';
import SlipViewer from './SlipViewer';
import { useMissingT, type MsKey } from './missingI18n';
import { shakeInvalid } from '@/app/components/agent/shakeInvalid';

const MIN = 60000;
const COUNTS_POLL_MS = 3000;

type Kind = 'missing' | 'vdo';
type Method = 'cashout' | 'send';
type Answer = { status: 'received' | 'not'; reason: string; fix: string; remark: string; at: number; by: string };
// Countdown per case: win = its length, pausedMs = time already paused,
// pausedSince = set while its wallet is under maintenance (timer frozen).
type Case = {
  id: number;
  shop: string;
  ref: string;
  amt: number;
  method: Method;
  kind: Kind;
  wallet: MissingWalletType | null;
  created: number;
  win: number;
  pausedMs: number;
  pausedSince: number | null;
  proof: string;
  answer: Answer | null;
};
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
    wallet: c.walletType ?? null,
    created: Date.parse(c.createdAt) - skew,
    win: c.windowMs,
    pausedMs: c.pausedMs,
    pausedSince: c.pausedSince ? Date.parse(c.pausedSince) - skew : null,
    proof: c.proofUrl,
    answer: c.answer
      ? {
          status: c.answer.status === 'received' ? 'received' : 'not',
          reason: c.answer.reason,
          fix: c.answer.correctReference,
          remark: c.answer.remark,
          at: Date.parse(c.answer.answeredAt) - skew,
          by: c.answer.answeredBy,
        }
      : null,
  };
}

// One server page set for the current tab + filter + search (key). count /
// total are the server's totals over EVERY match, not only the loaded pages.
type Load = { key: string; cases: Case[]; next: string | null; count: number; total: number; maxId: number } | null;
type SubmitResult = 'ok' | 'error';

// labels: missingI18n.ts (EN / বাংলা). TAB_NAME stays English — it names the export file.
const TABS: [Tab, MsKey][] = [
  ['all', 'tAll'],
  ['missing', 'tMissing'],
  ['vdo', 'tVdo'],
  ['nr', 'tNr'],
  ['hist', 'tHist'],
];
const TAB_NAME: Record<Tab, string> = { all: 'All', missing: 'Missing', vdo: 'Video Case', nr: 'No Response', hist: 'History' };
const EMPTY: Record<Tab, MsKey> = { all: 'eAll', missing: 'eMissing', vdo: 'eVdo', nr: 'eNr', hist: 'eHist' };
// Same list the server validates against (app/lib/missingCases.ts).
const REASONS: [string, null | 'ref' | 'txt'][] = MISSING_REASONS.map((r) => [r.label, r.need]);

const num = (n: number) => n.toLocaleString('en-US');
const bdt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const fmtT = (t: number) => bdt.format(t).replace(',', ' ·');
// Deadline (not counting a pause in progress) and time left — frozen while paused.
const endOf = (d: Case) => d.created + d.win + d.pausedMs;
const isPaused = (d: Case) => !d.answer && d.pausedSince !== null;
const leftOf = (d: Case, now: number) => endOf(d) - (d.pausedSince ?? now);
const stateOf = (d: Case, now: number) => (d.answer ? 'hist' : isPaused(d) || leftOf(d, now) > 0 ? 'open' : 'nr');
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const tone = (ms: number) => (ms > 60 * MIN ? 'g' : ms > 30 * MIN ? 'y' : 'r');
const inTab = (d: Case, t: Tab, now: number) => {
  const s = stateOf(d, now);
  if (t === 'all') return s === 'open';
  if (t === 'missing') return s === 'open' && d.kind === 'missing';
  if (t === 'vdo') return s === 'open' && d.kind === 'vdo';
  if (t === 'nr') return s === 'nr';
  // History = answered cases + No Response ones (shown highlighted)
  return s === 'hist' || s === 'nr';
};
const methodKey = (m: Method): MsKey => (m === 'cashout' ? 'cashout' : 'send');

// Entry: the Missing PIN comes first. One status call on open; the case list
// is only fetched once this login session is unlocked. Any 403 from a Missing
// route (e.g. an admin reset the PIN) drops back to the PIN screen.
export default function LeaderMissingPage() {
  const { g } = useI18n();
  const { m } = useMissingT();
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

  if (pin && pin !== 'error' && pin.unlocked) return <MissingMain onPinRequired={onPinRequired} notice={justSet ? m('pinSet') : ''} />;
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
const PAUSE_SVG = '<path d="M9 5v14M15 5v14"/>';
const NOTE_SVG = '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/>';

function MissingMain({ onPinRequired, notice }: { onPinRequired: () => void; notice: string }) {
  const { g } = useI18n();
  const { m } = useMissingT();
  const [tab, setTab] = useState<Tab>('all');
  const [f, setF] = useState('all');
  const [q, setQ] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [load, setLoad] = useState<Load>(null);
  const [error, setError] = useState(false);
  const [newCount, setNewCount] = useState(0);
  // Wallets under maintenance now (their timers are paused) — from the list
  // and the 3 s counts poll; a change reloads the cards so frozen timers
  // resume (or freeze) right away.
  const [maint, setMaint] = useState<MissingWalletType[]>([]);
  const maintKey = useRef('');
  // Search goes to the server once typing pauses.
  const [qDeb, setQDeb] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQDeb(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const listKey = `${tab}|${f}|${qDeb}`;
  const listUrl = useCallback(
    (extra: Record<string, string>) => `/api/leader/missing?${new URLSearchParams({ tab, f, ...(qDeb ? { q: qDeb } : {}), ...extra })}`,
    [tab, f, qDeb]
  );
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // List: the first 30 on open, on every tab / filter / search change,
  // pull-to-refresh and the "new cases" banner tap — then 30 more per scroll
  // (loadMore). Never the whole list. A failed refresh keeps the list shown;
  // an answer for an older key is dropped.
  const alive = useRef(true);
  const keyRef = useRef(listKey);
  useEffect(() => {
    keyRef.current = listKey;
  }, [listKey]);
  const [moreFailed, setMoreFailed] = useState(false);
  const getPage = useCallback(
    (cursor: string | null) =>
      fetch(listUrl(cursor ? { cursor } : {}), { cache: 'no-store' })
        .then(redirectIfSessionExpired)
        .then((r) => {
          if (r.status === 403) onPinRequired();
          return r.ok ? (r.json() as Promise<MissingListResponse>) : Promise.reject();
        }),
    [listUrl, onPinRequired]
  );
  const reload = useCallback(() => {
    const key = listKey;
    return getPage(null)
      .then((d) => {
        if (!alive.current || keyRef.current !== key) return;
        const skew = Date.parse(d.now) - Date.now();
        const s = d.summary ?? { count: d.cases.length, total: 0, maxId: 0 };
        setLoad({ key, cases: d.cases.map((c) => toCase(c, skew)), next: d.nextCursor, count: s.count, total: s.total, maxId: s.maxId });
        setMaint(d.maintenance ?? []);
        maintKey.current = (d.maintenance ?? []).join(',');
        setNewCount(0);
        setError(false);
        setMoreFailed(false);
      })
      .catch(() => {
        if (alive.current && keyRef.current === key) setError(true);
      });
  }, [getPage, listKey]);
  const moreBusy = useRef(false);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);
  const loadMore = useCallback(() => {
    const cur = loadRef.current;
    if (!cur?.next || cur.key !== listKey || moreBusy.current) return;
    moreBusy.current = true;
    getPage(cur.next)
      .then((d) => {
        if (!alive.current || keyRef.current !== cur.key) return;
        const skew = Date.parse(d.now) - Date.now();
        setLoad((l) => {
          if (!l || l.key !== cur.key || l.next !== cur.next) return l;
          const have = new Set(l.cases.map((c) => c.id));
          return { ...l, cases: [...l.cases, ...d.cases.filter((c) => !have.has(c.id)).map((c) => toCase(c, skew))], next: d.nextCursor };
        });
        setMoreFailed(false);
      })
      .catch(() => {
        if (alive.current) setMoreFailed(true);
      })
      .finally(() => {
        moreBusy.current = false;
      });
  }, [listKey, getPage]);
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
        return r.ok ? (r.json() as Promise<{ newCount: number; maintenance?: MissingWalletType[] }>) : Promise.reject();
      })
      .then((d) => {
        if (!alive.current) return;
        setNewCount(d.newCount);
        const mk = (d.maintenance ?? []).join(',');
        if (d.maintenance && mk !== maintKey.current) {
          maintKey.current = mk;
          setMaint(d.maintenance);
          void reload();
        }
      })
      .catch(() => {});
  }, [maxId, onPinRequired, reload]);
  useVisibilityPolling(pollCounts, COUNTS_POLL_MS);

  // Answer locally after the server accepted it (no full reload needed).
  const applyAnswer = useCallback((id: number, answer: Answer) => {
    setLoad((l) => (l ? { ...l, cases: l.cases.map((c) => (c.id === id ? { ...c, answer } : c)) } : l));
  }, []);

  const opts: [string, string][] =
    tab === 'hist'
      ? [
          ['all', m('fAll')],
          ['received', m('received')],
          ['not', m('notReceived')],
          ['nr', m('tNr')],
        ]
      : [
          ['all', m('fAll')],
          ['cashout', m('cashout')],
          ['send', m('send')],
        ];

  // Server already filtered + sorted (shop / reference / wallet search,
  // method or status filter). Here only cards that left this tab since they
  // loaded (answered, or their 2 hours ran out) drop out — and the totals
  // drop with them.
  const fresh = load && load.key === listKey ? load : null;
  const { rows, count, total } = useMemo(() => {
    if (!fresh) return { rows: [] as Case[], count: 0, total: 0 };
    const keep: Case[] = [];
    let goneN = 0;
    let goneAmt = 0;
    for (const d of fresh.cases) {
      if (inTab(d, tab, now)) keep.push(d);
      else {
        goneN += 1;
        goneAmt += d.amt;
      }
    }
    return { rows: keep, count: Math.max(0, fresh.count - goneN), total: Math.max(0, fresh.total - goneAmt) };
  }, [fresh, tab, now]);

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
          <input type="search" autoComplete="off" placeholder={g('search')} aria-label={m('searchAria')} value={q} onChange={(e) => setQ(e.target.value)} />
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
            <span>{f === 'all' ? (tab === 'hist' ? m('status') : m('method')) : sel?.[1]}</span>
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
          <ExportBtn url={listUrl({ export: '1' })} tab={tab} f={f} />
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
            {m(l)}
          </button>
        ))}
      </div>
      {maint.length > 0 && (
        <div className="ms-maint" role="status">
          <Svg inner={PAUSE_SVG} size={13} sw={2.6} />
          <span>{m('maintBanner', { x: maint.map((w) => MISSING_WALLET_LABEL[w]).join(', ') })}</span>
        </div>
      )}
      {/* In the sticky header so it's seen wherever the leader has scrolled. */}
      {newCount > 0 && (
        <button type="button" className="ms-new" onClick={() => void reload()}>
          <span className="ms-new-dot" aria-hidden />
          {m(newCount === 1 ? 'newCase1' : 'newCaseN', { n: newCount })}
        </button>
      )}
    </>
  );

  return (
    <AgentShell tab="missing" title={g('missing')} headerExtra={header} onRefresh={reload}>
      {fresh ? (
        <MissingBody
          rows={rows}
          count={count}
          total={total}
          hasMore={!!fresh.next}
          moreFailed={moreFailed}
          onMore={loadMore}
          tab={tab}
          q={qDeb}
          now={now}
          applyAnswer={applyAnswer}
          reload={reload}
          onPinRequired={onPinRequired}
          notice={notice}
        />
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
// sheets, every case matching the tab + filter + search (not only the loaded
// 30s) — fetched from the server only when Export is tapped.
function ExportBtn({ url, tab, f }: { url: string; tab: Tab; f: string }) {
  const { toast } = useAgent();
  const { m } = useMissingT();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(url, { cache: 'no-store' }).then(redirectIfSessionExpired);
      if (!res.ok) throw new Error(String(res.status));
      const d = (await res.json()) as MissingListResponse;
      const skew = Date.parse(d.now) - Date.now();
      const rows = d.cases.map((c) => toCase(c, skew));
      if (!rows.length) return toast(m('nothingExport'));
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
            wallet: d.wallet ? MISSING_WALLET_LABEL[d.wallet] : '',
            status: s === 'hist' ? (a!.status === 'received' ? 'Received' : 'Not Received') : s === 'nr' ? 'No Response' : 'Pending',
            remaining: s === 'open' ? clock(leftOf(d, at)) + (isPaused(d) ? ' (paused)' : '') : '',
            created: fmtT(d.created),
            expired: isPaused(d) ? '' : fmtT(endOf(d)),
            answered: a ? fmtT(a.at) : '',
            answeredBy: a?.by || '',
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
      toast(m('exportFailed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="ms-ex" aria-label={m('exportAria')} title={m('exportAria')} onClick={run} disabled={busy} aria-busy={busy}>
      <Svg inner={I.download} size={16} sw={2.2} />
    </button>
  );
}

// Loads the next 30 when it nears the viewport (same as the Balance tab's sentinel).
function Sentinel({ onReach }: { onReach: () => void }) {
  const { m } = useMissingT();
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
  return <div ref={ref} className="ms-more" aria-label={m('loading')} />;
}

function MissingBody({
  rows,
  count,
  total,
  hasMore,
  moreFailed,
  onMore,
  tab,
  q,
  now,
  applyAnswer,
  reload,
  onPinRequired,
  notice,
}: {
  rows: Case[];
  count: number;
  total: number;
  hasMore: boolean;
  moreFailed: boolean;
  onMore: () => void;
  tab: Tab;
  q: string;
  now: number;
  applyAnswer: (id: number, a: Answer) => void;
  reload: () => Promise<unknown>;
  onPinRequired: () => void;
  notice?: string;
}) {
  const { toast } = useAgent();
  const { m } = useMissingT();
  const { g } = useI18n();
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
      () => toast(m('refCopied')),
      () => toast(m('copyBlocked'))
    );

  // Saves on the server first; the card only moves to History once it's stored.
  // Expired / already answered → close, say so, reload so the card moves tab.
  const submit = async (ans: Omit<Answer, 'at' | 'by'>): Promise<SubmitResult> => {
    if (!dlg) return 'error';
    const d = dlg.d;
    // Window ran out while the popup was open: blocked here, and the server
    // refuses late answers too (410 expired).
    if (leftOf(d, Date.now()) <= 0) {
      closeDlg();
      toast(m('timeUp'));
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
      toast(m('notSentConn'));
      return 'error';
    }
    const j = (await res.json().catch(() => ({}))) as { error?: string; code?: string; answeredBy?: string };
    if (res.ok) {
      closeDlg();
      applyAnswer(d.id, { ...ans, at: Date.now(), by: j.answeredBy ?? '' });
      toast(m('submitted'));
      return 'ok';
    }
    if (res.status === 403) {
      closeDlg();
      onPinRequired();
      return 'error';
    }
    if (j.code === 'expired' || j.code === 'answered' || res.status === 404) {
      closeDlg();
      toast(m(j.code === 'expired' ? 'timeUp' : j.code === 'answered' ? 'alreadyAnswered' : 'caseUpdated'));
      void reload();
      return 'error';
    }
    toast(m('notSentRetry'));
    return 'error';
  };

  // The server sends 30 cases at a time; the next 30 load when the list end
  // nears the screen. Totals (count / total) cover every matching case.
  const guide =
    tab === 'nr' ? (
      m('guideNr')
    ) : tab === 'hist' ? (
      m('guideHist')
    ) : (
      <>
        <b>{m('guideB')}</b> {m('guideR')}
      </>
    );

  return (
    <div className="ms">
      <section className="ms-sum" aria-live="polite">
        <div>
          <small>{m('totalAmount')}</small>
          <strong>{num(total)}</strong>
        </div>
        <div>
          <small>{m('totalCount')}</small>
          <strong>{num(count)}</strong>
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
            {rows.map((d, i) => (
              <CaseCard key={d.id} d={d} i={i} now={now} onCopy={copy} onOpen={openDlg} />
            ))}
            {hasMore &&
              (moreFailed ? (
                <button type="button" className="ms-btn ms-retry" onClick={onMore}>
                  {g('retry')}
                </button>
              ) : (
                <Sentinel onReach={onMore} />
              ))}
          </>
        ) : (
          <div className="ms-empty">
            <strong>{m(EMPTY[tab])}</strong>
            {q ? m('tryAnother') : m('caughtUp')}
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
  const { m } = useMissingT();
  return (
    <button type="button" className="ms-cpy" aria-label={m('copyRef')} onClick={() => onCopy(refNo)}>
      <Svg inner={COPY_SVG} size={14} sw={2} />
    </button>
  );
}

function ProofBtn({ d, onOpen }: { d: Case; onOpen: (d: Case, m: 'proof') => void }) {
  const { m } = useMissingT();
  const v = d.kind === 'vdo';
  return (
    <button type="button" className="ms-vid" onClick={() => onOpen(d, 'proof')}>
      {v ? <Svg inner={PLAY_SVG} size={12} sw={0} fill /> : <Svg inner={PHOTO_SVG} size={13} sw={2.2} />}
      {v ? m('slipVideoProof') : m('slipProof')}
    </button>
  );
}

function CaseCard({ d, i, now, onCopy, onOpen }: { d: Case; i: number; now: number; onCopy: (r: string) => void; onOpen: (d: Case, m: Mode) => void }) {
  const { m, reason } = useMissingT();
  const s = stateOf(d, now);
  const l = leftOf(d, now);
  const paused = isPaused(d);
  const tn = paused ? 'p' : tone(l);
  const hist = s === 'hist';
  // History: tapping the card (anywhere but its buttons) opens the Case details page
  const openDetails = (e: React.MouseEvent) => {
    if (!hist || (e.target as HTMLElement).closest('button, a')) return;
    onOpen(d, 'note');
  };
  return (
    <article className={`ms-card${hist ? ' ms-card-tap' : ''}`} onClick={openDetails}>
      <div className="ms-top">
        <span className="ms-n">{i + 1}</span>
        <span className="ms-shop">{d.shop}</span>
        <span className={`ms-pill ${d.method === 'cashout' ? 'm-cashout' : 'm-send'}`}>{m(methodKey(d.method))}</span>
      </div>
      <div className="ms-grid">
        <div>
          <small>{m('reference')}</small>
          <span className="ms-refv">
            <span className="ms-big">{d.ref}</span>
            <CopyBtn refNo={d.ref} onCopy={onCopy} />
          </span>
        </div>
        <div className="ms-wal">
          <small>{m('wallet')}</small>
          <span className="ms-big">{d.wallet ? MISSING_WALLET_LABEL[d.wallet] : '−'}</span>
        </div>
        <div>
          <small>{m('amount')}</small>
          <span className="ms-big">{num(d.amt)}</span>
        </div>
        {s === 'open' ? (
          <div className="ms-tc">
            <small>{m('timeLeft')}</small>
            <span className={`ms-tm t-${tn}`}>
              {paused && <Svg inner={PAUSE_SVG} size={11} sw={2.6} />}
              {clock(l)}
            </span>
          </div>
        ) : (
          <div />
        )}
      </div>

      {hist ? (
        <>
          <div className="ms-meta">
            {d.answer!.status === 'received' ? (
              <span className="ms-ans a-ok">{m('received')}</span>
            ) : (
              <span className="ms-ans a-no">
                {m('notReceived')}
                {d.answer!.reason ? ` · ${reason(d.answer!.reason)}` : ''}
              </span>
            )}
            {d.answer!.by && <span className="ms-by">{m('by', { u: d.answer!.by })}</span>}
            <button type="button" className="ms-ri" aria-label={m('viewDetails')} title={m('viewDetails')} onClick={() => onOpen(d, 'note')}>
              <Svg inner={NOTE_SVG} size={15} sw={2} join />
            </button>
          </div>
          <div className="ms-meta">
            <span className="ms-dts">
              <span className="ms-ct">{m('createdTime', { t: fmtT(d.created) })}</span>
              <span className="ms-ct">{m('closeTime', { t: fmtT(d.answer!.at) })}</span>
            </span>
            <ProofBtn d={d} onOpen={onOpen} />
          </div>
        </>
      ) : (
        <>
          {paused && d.wallet && (
            <div className="ms-meta">
              <span className="ms-ans a-pz">
                <Svg inner={PAUSE_SVG} size={12} sw={2.6} />
                {m('pausedLine', { x: MISSING_WALLET_LABEL[d.wallet] })}
              </span>
            </div>
          )}
          {s === 'open' && (
            <div className={`ms-bar t-${tn}`}>
              <i style={{ width: `${(Math.min(1, l / d.win) * 100).toFixed(1)}%` }} />
            </div>
          )}
          {s === 'nr' && (
            <div className="ms-meta">
              <span className="ms-ans a-nr">
                {m('tNr')} · {m('nrAuto')}
              </span>
            </div>
          )}
          <div className="ms-meta">
            <span className="ms-dts">
              <span className="ms-ct">{m('created', { t: fmtT(d.created) })}</span>
              {s === 'nr' && <span className="ms-ct">{m('expired', { t: fmtT(endOf(d)) })}</span>}
            </span>
            <ProofBtn d={d} onOpen={onOpen} />
          </div>
          {s === 'open' && (
            <div className="ms-acts">
              <button type="button" className="ms-btn ok" onClick={() => onOpen(d, 'ok')}>
                {m('received')}
              </button>
              <button type="button" className="ms-btn no" onClick={() => onOpen(d, 'no')}>
                {m('notReceived')}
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
  const { m } = useMissingT();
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
            <button type="button" className="ms-pv-pp" aria-label={playing ? m('pause') : m('play')} onClick={togglePlay}>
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
        <img className={`ms-media${st === 'ok' ? ' tap' : ''}`} src={url} alt={m('slipProof')} referrerPolicy="no-referrer" decoding="async" onLoad={() => setSt('ok')} onError={() => setSt('err')} onClick={openFull} />
      )}
      {st === 'loading' && <span className="ms-pv-msg"><span className="ms-spin" aria-hidden />{m('loading')}</span>}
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
      {st === 'err' && <span className="ms-pv-msg err">{m(video ? 'videoErr' : 'slipErr')}</span>}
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
  onSubmit: (a: Omit<Answer, 'at' | 'by'>) => Promise<SubmitResult>;
}) {
  const { m, reason: reasonLabel } = useMissingT();
  const { d, mode } = dlg;
  const [remark, setRemark] = useState('');
  const [reason, setReason] = useState<number | null>(null);
  const [fix, setFix] = useState('');
  // Not Received: red outline + shake on what is still missing, only after a
  // Submit tap (shakeInvalid.ts). Picking another reason clears it.
  const [showErr, setShowErr] = useState(false);
  // Submit waits for the server; a second tap can't send it twice.
  const [busy, setBusy] = useState(false);
  const send = (a: Omit<Answer, 'at' | 'by'>) => {
    if (busy) return;
    setBusy(true);
    void onSubmit(a).then((r) => r !== 'ok' && setBusy(false));
  };

  const hd = (t: string) => (
    <div className="ms-hd">
      <h2>{t}</h2>
      <button type="button" className="ms-xb" aria-label={m('close')} onClick={onClose}>
        <Svg inner={CLOSE_SVG} size={16} sw={2.2} />
      </button>
    </div>
  );
  const tx = (
    <div className="ms-tx">
      <span className="ms-txs">{d.shop}</span>
      <b>{num(d.amt)}</b>
      <span className="ms-refv">
        {m('ref')} <span className="ms-txs">{d.ref}</span>
        <CopyBtn refNo={d.ref} onCopy={onCopy} />
      </span>
      <span>{m(methodKey(d.method))}</span>
      {d.wallet && <span>{MISSING_WALLET_LABEL[d.wallet]}</span>}
    </div>
  );

  if (mode === 'note' && d.answer) {
    const a = d.answer;
    return (
      <div className="ms-sh">
        {hd(m('caseDetails'))}
        {tx}
        <dl className="ms-kv">
          {d.wallet && (
            <>
              <dt>{m('wallet')}</dt>
              <dd>{MISSING_WALLET_LABEL[d.wallet]}</dd>
            </>
          )}
          <dt>{m('status')}</dt>
          <dd className={a.status === 'received' ? 'ok' : 'no'}>{a.status === 'received' ? m('received') : m('notReceived')}</dd>
          {a.reason && (
            <>
              <dt>{m('reason')}</dt>
              <dd>{reasonLabel(a.reason)}</dd>
            </>
          )}
          {a.fix && (
            <>
              <dt>{m('correctRef')}</dt>
              <dd className="ms-refv">
                <span className="ms-txs">{a.fix}</span>
                <CopyBtn refNo={a.fix} onCopy={onCopy} />
              </dd>
            </>
          )}
          {a.remark && (
            <>
              <dt>{m('remark')}</dt>
              <dd className="ms-rmk">{a.remark}</dd>
            </>
          )}
          {a.by && (
            <>
              <dt>{m('answeredBy')}</dt>
              <dd>{a.by}</dd>
            </>
          )}
          <dt>{m('createdTimeL')}</dt>
          <dd>{fmtT(d.created)}</dd>
          <dt>{m('closeTimeL')}</dt>
          <dd>{fmtT(a.at)}</dd>
        </dl>
        <div className="ms-foot one">
          <button type="button" className="ms-btn" onClick={onClose}>
            {m('close')}
          </button>
        </div>
      </div>
    );
  }

  if (mode === 'proof') {
    const v = d.kind === 'vdo';
    return (
      <div className="ms-sh">
        {hd(v ? m('slipVideoProof') : m('slipProof'))}
        {tx}
        <ProofMedia url={d.proof} video={v} />
        <div className="ms-lnk">
          <code>{d.proof}</code>
          <a href={d.proof} target="_blank" rel="noopener noreferrer">
            {m('openLink')}
          </a>
        </div>
        {stateOf(d, now) === 'open' && (
          <div className="ms-acts">
            <button type="button" className="ms-btn ok" onClick={() => onOpen(d, 'ok')}>
              {m('received')}
            </button>
            <button type="button" className="ms-btn no" onClick={() => onOpen(d, 'no')}>
              {m('notReceived')}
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
        {hd(m('received'))}
        {tx}
        <label className="ms-lbl" htmlFor="ms-rm">
          {m('remark')} <em>{m('optional')}</em>
        </label>
        <textarea id="ms-rm" className="ms-in" maxLength={MISSING_TEXT_MAX} placeholder={m('addNote')} value={remark} onChange={(e) => setRemark(e.target.value)} />
        <div className="ms-foot">
          <button type="button" className="ms-btn" onClick={onClose}>
            {m('cancel')}
          </button>
          <button type="submit" className="ms-btn sub" disabled={busy}>
            {m('submit')}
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
        if (busy) return;
        if (reason === null || missingInput) {
          setShowErr(true);
          shakeInvalid(e.currentTarget);
          return;
        }
        send({ status: 'not', reason: REASONS[reason][0], fix: need === 'ref' ? fix.trim() : '', remark: need === 'txt' ? fix.trim() : '' });
      }}
    >
      {hd(m('notReceived'))}
      {tx}
      <span className={`ms-lbl${showErr && reason === null ? ' err-l' : ''}`} id="ms-rs-l">
        {m('selectReason')}
        <span className="req" aria-hidden="true">*</span>
      </span>
      <div className={`ms-opts${showErr && reason === null ? ' err' : ''}`} role="radiogroup" aria-labelledby="ms-rs-l" aria-required="true">
        {REASONS.map(([r], i) => (
          <label key={r} className="ms-opt">
            <input
              type="radio"
              name="ms-rs"
              checked={reason === i}
              onChange={() => {
                setReason(i);
                setFix('');
                setShowErr(false);
              }}
            />
            {reasonLabel(r)}
          </label>
        ))}
      </div>
      {need === 'ref' && (
        <>
          <label className={`ms-lbl${showErr && missingInput ? ' err-l' : ''}`} htmlFor="ms-fx">
            {m('correctRef')}
            <span className="req" aria-hidden="true">*</span>
          </label>
          <input id="ms-fx" aria-required="true" className={`ms-in${showErr && missingInput ? ' err' : ''}`} autoComplete="off" placeholder={m('correctRef')} value={fix} onChange={(e) => setFix(e.target.value)} />
        </>
      )}
      {need === 'txt' && (
        <>
          <label className={`ms-lbl${showErr && missingInput ? ' err-l' : ''}`} htmlFor="ms-fx">
            {m('remark')}
            <span className="req" aria-hidden="true">*</span>
          </label>
          <textarea id="ms-fx" aria-required="true" className={`ms-in${showErr && missingInput ? ' err' : ''}`} maxLength={MISSING_TEXT_MAX} placeholder={m('typeRemark')} value={fix} onChange={(e) => setFix(e.target.value)} />
        </>
      )}
      <div className="ms-foot">
        <button type="button" className="ms-btn" onClick={onClose}>
          {m('cancel')}
        </button>
        <button type="submit" className={`ms-btn sub${reason === null || missingInput ? ' off' : ''}`} aria-disabled={reason === null || missingInput} disabled={busy}>
          {m('submit')}
        </button>
      </div>
    </form>
  );
}
