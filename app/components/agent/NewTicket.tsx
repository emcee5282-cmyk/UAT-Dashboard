'use client';

// Agent app → New ticket (design #nt, opened by the nav "+"): Agent
// concern / Shop replacement / Adding new account, discard warning, and
// the success screen. Submits to the existing POST /api/tickets; the
// ticket ID shown comes from its response.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatTicketId } from '@/app/lib/ticketId';
import { I, Svg } from './icons';
import { useI18n } from './i18n';
import { loadTickets, useShops } from './store';
import { popLayer, pushLayer } from './backStack';
import { useAgent } from './AgentShell';
import { useSession } from '@/app/lib/auth/useSession';
import { AGENT_TICKET_TYPES, type AgentTicketCode } from '@/app/lib/agentTicketTypes';
import { agentWhen, type HoursStatus } from '@/app/lib/ticketHours';
import ShopPicker, { type PickItem } from './ShopPicker';
import { ISSUES, REPLACE_REASONS } from './ticketDisplay';
import { concernNeedsDetails } from '@/app/lib/ticketPriorityClassifier';
import { shakeInvalid } from './shakeInvalid';

type Type = 'concern' | 'replace' | 'add';
type Done = { id: number; rows: [string, React.ReactNode][] };
// Adding new account, 6+ shops: the filled-in template, already checked here
// (the server checks it again). b64 = the file's bytes for the POST.
type ShopsFile = { name: string; rows: number; b64: string };

// Template required from this many shops (same constant as the server's,
// kept here so the form doesn't pull exceljs in until it's needed).
const TEMPLATE_FROM = 6;

// Each agent ticket type's form + card colors (design). A type added to
// AGENT_TICKET_TYPES needs an entry here for its form.
const TYPE_LOOK: Record<AgentTicketCode, { type: Type; bg: string; color: string }> = {
  agent_concern: { type: 'concern', bg: 'var(--t-purple)', color: '#8B5CF6' },
  shop_replacement: { type: 'replace', bg: 'var(--t-green)', color: 'var(--tx-green)' },
  adding_new_account: { type: 'add', bg: 'var(--t-blue)', color: '#3B82F6' },
};

// Open-hours status refresh while the form is open (server-computed).
const STATUS_POLL_MS = 60_000;

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export default function NewTicket({ open, onClosed, onViewTicket }: { open: boolean; onClosed: () => void; onViewTicket: (id: number) => void }) {
  const { t } = useI18n();
  const { toast } = useAgent();
  const session = useSession(); // leader group name → the template's file name
  const shops = useShops();
  const [type, setType] = useState<Type | null>(null);
  const [picked, setPicked] = useState(false); // types collapsed to the selected card
  const [issue, setIssue] = useState<string | null>(null);
  const [reason, setReason] = useState<string | null>(null); // shop replacement
  const [agentPicks, setAgentPicks] = useState<string[]>([]);
  const [shopPicks, setShopPicks] = useState<string[]>([]);
  const [details, setDetails] = useState('');
  const [limit, setLimit] = useState('');
  const [duration, setDuration] = useState<'day' | '24h' | null>(null);
  const [count, setCount] = useState(1);
  const [shopsFile, setShopsFile] = useState<ShopsFile | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [fileBusy, setFileBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [done, setDone] = useState<Done | null>(null);
  // Open hours per type code, from the server (never the phone's clock).
  // Unknown / failed → treated as open; the server still checks on submit.
  const [statuses, setStatuses] = useState<Record<string, HoursStatus>>({});
  const [serverNow, setServerNow] = useState<Date | null>(null);
  const loadStatuses = useCallback(
    () =>
      fetch('/api/tickets/type-status', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d: { serverTime: string; types: { code: string; status: HoursStatus }[] }) => {
          setStatuses(Object.fromEntries(d.types.map((x) => [x.code, x.status])));
          setServerNow(new Date(d.serverTime));
        })
        .catch(() => {}),
    []
  );
  useEffect(() => {
    if (!open) return;
    void loadStatuses();
    const id = setInterval(() => void loadStatuses(), STATUS_POLL_MS);
    const onVisible = () => document.visibilityState === 'visible' && void loadStatuses();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [open, loadStatuses]);
  const [dlg, setDlg] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [checkKey, setCheckKey] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const agentCloser = useRef<(() => boolean) | null>(null);
  const shopCloser = useRef<(() => boolean) | null>(null);

  const items: PickItem[] = useMemo(
    () =>
      (shops ?? []).map((s) => ({
        id: s.agentCode,
        wallets: s.wallet ? s.wallet.split(', ') : [],
        line: s.product === 'cashout' ? 'cashout' : 'send',
        status: s.status,
      })),
    [shops]
  );
  const idByCode = useMemo(() => new Map((shops ?? []).map((s) => [s.agentCode, s.id])), [shops]);

  function reset() {
    setShowErr(false);
    setType(null);
    setPicked(false);
    setIssue(null);
    setReason(null);
    setAgentPicks([]);
    setShopPicks([]);
    setDetails('');
    setLimit('');
    setDuration(null);
    setCount(1);
    setShopsFile(null);
    setFileErr(null);
    setDone(null);
    setDlg(false);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }

  /* has the user entered anything? (just picking a type doesn't count) */
  const dirty =
    !done && (!!issue || !!reason || agentPicks.length > 0 || shopPicks.length > 0 || details.trim() !== '' || limit !== '' || !!duration || count !== 1 || !!shopsFile);
  const dirtyRef = useRef(dirty);
  const dlgRef = useRef(dlg);
  useEffect(() => {
    dirtyRef.current = dirty;
    dlgRef.current = dlg;
  });

  // open: history entry (Android back = close / discard check). The shell
  // remounts this form after each close, so every open starts empty.
  useEffect(() => {
    if (!open) return;
    pushLayer('nt', () => {
      if (agentCloser.current?.() || shopCloser.current?.()) return false; // close an open dropdown first
      if (dirtyRef.current) {
        setDlg(true);
        return false;
      }
      onClosed();
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const close = (then?: () => void) => {
    setDlg(false);
    onClosed();
    popLayer('nt', then);
  };
  const requestClose = () => (dirty ? setDlg(true) : close());

  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (dlgRef.current) setDlg(false);
      else if (dirtyRef.current) setDlg(true);
      else close();
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Red outline + shake on the required fields still empty — only after a
  // Submit tap (app/components/agent/shakeInvalid.ts), cleared per field as
  // soon as it is filled.
  const [showErr, setShowErr] = useState(false);
  const limitNum = Number(limit.replace(/,/g, ''));
  const valid =
    type === 'concern'
      ? !!issue && agentPicks.length > 0 && (!concernNeedsDetails(issue) || details.trim() !== '')
      : type === 'replace'
        ? !!reason && shopPicks.length > 0
        : type === 'add'
          ? limitNum > 0 && !!duration && count >= 1 && (count < TEMPLATE_FROM || !!shopsFile)
          : false;
  const needsTemplate = type === 'add' && (count >= TEMPLATE_FROM || !!shopsFile);
  const missing: Record<string, boolean> = {
    type: !type,
    issue: type === 'concern' && !issue,
    agents: type === 'concern' && agentPicks.length === 0,
    details: type === 'concern' && concernNeedsDetails(issue) && details.trim() === '',
    reason: type === 'replace' && !reason,
    shops: type === 'replace' && shopPicks.length === 0,
    limit: type === 'add' && !(limitNum > 0),
    duration: type === 'add' && !duration,
    file: type === 'add' && count >= TEMPLATE_FROM && !shopsFile,
  };
  const errCls = (k: string) => (showErr && missing[k] ? ' err' : '');

  // Template: filled in with this form's daily limit + duration.
  async function downloadTemplate() {
    try {
      const { downloadNewAccountTemplate } = await import('@/app/lib/newAccountTemplate');
      await downloadNewAccountTemplate(
        {
          dailyLimit: limit ? `BDT ${limit}` : '—',
          duration: duration === 'day' ? 'Day shift' : duration === '24h' ? '24 hours' : '—',
        },
        session?.leaderName
      );
    } catch {
      toast(t('tplErrRead'));
    }
  }

  // Upload: only the header must be intact (same check as the server); the
  // shop count becomes the file's row count.
  async function pickFile(f: File | undefined) {
    if (!f) return;
    setFileBusy(true);
    setFileErr(null);
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const { checkNewAccountFile } = await import('@/app/lib/newAccountTemplate');
      const c = await checkNewAccountFile(f.name, bytes);
      if (!c.ok) {
        setFileErr(t({ type: 'tplErrType', size: 'tplErrSize', unreadable: 'tplErrRead', header: 'tplErrHeader', empty: 'tplErrEmpty' }[c.reason]));
        return;
      }
      setShopsFile({ name: f.name, rows: c.rows, b64: toBase64(bytes) });
      setCount(c.rows);
    } catch {
      setFileErr(t('tplErrRead'));
    } finally {
      setFileBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function submit() {
    if (submitting) return;
    if (!valid || !type) {
      setShowErr(true);
      shakeInvalid(bodyRef.current);
      return;
    }
    const body =
      type === 'concern'
        ? { title: 'agent_concern', issueType: issue, agentIds: agentPicks.map((c) => idByCode.get(c)), details: details.trim() || undefined }
        : type === 'replace'
          ? { title: 'shop_replacement', issueType: reason, shopIds: shopPicks.map((c) => idByCode.get(c)) }
          : {
              title: 'adding_new_account',
              dailyLimit: String(limitNum),
              limitDuration: duration === 'day' ? 'day_shift' : '24_hours',
              numShops: count,
              ...(shopsFile ? { shopsFile: { name: shopsFile.name, data: shopsFile.b64 } } : {}),
            };
    setSubmitting(true);
    try {
      const res = await fetch('/api/tickets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (res.status === 409 && d.code === 'ticket_type_closed') {
        // Closed since the form opened: show the list again with its status.
        void loadStatuses();
        setPicked(false);
        setType(null);
      }
      if (!res.ok || !d.ticket?.id) throw new Error(d.error || 'Could not submit the ticket.');

      // ---- summary rows (design) ----
      const shopsList = (ids: string[]) => (
        <span className="mono">
          {ids.slice(0, 4).join(', ')}
          {ids.length > 4 ? ` +${ids.length - 4}` : ''}
        </span>
      );
      const rows: Done['rows'] = [[t('sType'), t(type)]];
      if (type === 'concern') {
        rows.push([t('sIssue'), t(ISSUES.find((i) => i.v === issue)!.formKey)], [t('sShops'), shopsList(agentPicks)]);
        if (details.trim()) rows.push([t('sDetails'), details.trim()]);
      }
      if (type === 'replace') rows.push([t('sReason'), t(REPLACE_REASONS.find((r) => r.v === reason)!.key)], [t('sShops'), shopsList(shopPicks)]);
      if (type === 'add') {
        rows.push([t('sLimit'), 'BDT ' + limit], [t('sDuration'), t(duration === 'day' ? 'dayShift' : 'h24')], [t('sCount'), d.ticket.numShops ?? count]);
        if (shopsFile) rows.push([t('sFile'), shopsFile.name]);
      }
      rows.push(
        [
          t('sStatus'),
          <span key="p" className="pend">
            <i />
            {t('pending')}
          </span>,
        ],
        [t('sTime'), new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).replace(',', ' ·')]
      );
      setDone({ id: d.ticket.id, rows });
      setCheckKey((k) => k + 1); // restart the check animation
      loadTickets();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not submit the ticket.');
    } finally {
      setSubmitting(false);
    }
  }

  // "Will open today, 10:00 AM" / "tomorrow" / "on Monday" — from the
  // server's next-open (Manila time), only formatted here.
  // "Will open today, 8:00 AM" / "tomorrow" / "on Monday" — agents' time
  // (GMT+6), from the server's reopen instant and the server's clock (the
  // phone's clock is never used).
  const reopenText = (st: HoursStatus): string | null => {
    if (st.state !== 'closed' || !st.next || !serverNow) return null;
    const w = agentWhen(st.next.at, serverNow);
    if (w.rel === 'today') return t('openToday').replace('{t}', w.time);
    if (w.rel === 'tomorrow') return t('openTomorrow').replace('{t}', w.time);
    return t('openOn').replace('{d}', t('wd' + w.dow)).replace('{t}', w.time);
  };

  const typeCard = (k: Type, code: string, icon: string, bg: string, color: string) => {
    const st = statuses[code];
    // Closed (outside hours or switched off): greyed, lock, not selectable —
    // unless it's the type already picked (the submit is then refused by
    // the server with the reopen message).
    const closed = !!st && st.state !== 'open' && type !== k;
    if (closed) {
      const when = reopenText(st);
      return (
        <div key={code} className="type closed" aria-disabled="true">
          <span className="ti" style={{ background: bg, color }}>
            <Svg inner={icon} size={20} />
          </span>
          <span>
            <b>{t(k)}</b>
            <small className="maint">
              <Svg inner={I.wrench} size={12} sw={2.2} />
              {t('maint')}
            </small>
            {when && <small>{when}</small>}
          </span>
          <span className="lock" aria-hidden>
            <Svg inner={I.lock} size={16} sw={2.2} />
          </span>
        </div>
      );
    }
    return (
      <button
        key={code}
        type="button"
        className={`type${type === k ? ' sel' : ''}`}
        onClick={() => {
          if (picked) {
            setPicked(false); // tap selected card = show all types again
            return;
          }
          setType(k);
          setPicked(true);
          setShowErr(false);
        }}
      >
        <span className="ti" style={{ background: bg, color }}>
          <Svg inner={icon} size={20} />
        </span>
        <span>
          <b>{t(k)}</b>
          <small>{t(k + 'D')}</small>
        </span>
        <span className="radio" />
        <span className="chg">
          <span>{t('change')}</span>
          <Svg inner={I.chevDown} size={12} sw={2.6} />
        </span>
      </button>
    );
  };

  const detailsReq = concernNeedsDetails(issue);

  return (
    <>
      <div className={`nt${open ? ' open' : ''}`} role="dialog" aria-modal="true" aria-labelledby="ntTitle">
        <header className="nt-top">
          <button className="nt-x" aria-label="Cancel" onClick={requestClose}>
            <Svg inner={I.x} sw={2.4} />
          </button>
          <h2 id="ntTitle">{t('newTicket')}</h2>
          {/* Language lives in the account dropdown; spacer keeps the title centered */}
          <span style={{ width: 38 }} aria-hidden="true" />
        </header>

        <div className="nt-body" ref={bodyRef}>
          <div className="f-lbl">
            <span>{t('whatType')}</span>
            <span className="req">*</span>
          </div>
          <div className={`types${picked ? ' picked' : ''}${errCls('type')}`}>
            {/* One list (app/lib/agentTicketTypes.ts) — a type added there appears here. */}
            {AGENT_TICKET_TYPES.map((tt) => {
              const look = TYPE_LOOK[tt.code];
              return typeCard(look.type, tt.code, I[tt.icon], look.bg, look.color);
            })}
          </div>

          {type === 'concern' && (
            <section className="form">
              <div className={`field${errCls('issue')}`}>
                <div className="f-lbl">
                  <span>{t('issueType')}</span>
                  <span className="req">*</span>
                </div>
                <div className="opts">
                  {ISSUES.map((i) => (
                    <button key={i.v} type="button" className={`o${issue === i.v ? ' sel' : ''}`} onClick={() => setIssue(i.v)}>
                      {t(i.formKey)}
                    </button>
                  ))}
                </div>
              </div>
              <div className={`field${errCls('agents')}`}>
                <div className="f-lbl">
                  <span>{t('agentIds')}</span>
                  <span className="req">*</span>
                </div>
                <ShopPicker items={items} picked={agentPicks} onChange={setAgentPicks} phKey="searchShop" closerRef={agentCloser} onToast={toast} />
              </div>
              <div className={`field${errCls('details')}`}>
                <div className="f-lbl">
                  <span>{t('details')}</span>
                  {/* Others, Close Wallet, Clear Balance, Reduce Balance: details required */}
                  {detailsReq ? <span className="req">*</span> : <span className="opt-tag">{t('optional')}</span>}
                </div>
                <textarea className="ta" autoComplete="off" maxLength={500} placeholder={t('detailsPh')} value={details} onChange={(e) => setDetails(e.target.value)} />
                <div className="ta-count">
                  <span>{details.length}</span>/500
                </div>
              </div>
            </section>
          )}

          {type === 'replace' && (
            <section className="form">
              <div className={`field${errCls('reason')}`}>
                <div className="f-lbl">
                  <span>{t('reason')}</span>
                  <span className="req">*</span>
                </div>
                <div className="opts">
                  {REPLACE_REASONS.map((r) => (
                    <button key={r.v} type="button" className={`o${reason === r.v ? ' sel' : ''}`} onClick={() => setReason(r.v)}>
                      {t(r.key)}
                    </button>
                  ))}
                </div>
              </div>
              <div className={`field${errCls('shops')}`}>
                <div className="f-lbl">
                  <span>{t('shopsReplace')}</span>
                  <span className="req">*</span>
                </div>
                <ShopPicker items={items} picked={shopPicks} onChange={setShopPicks} phKey="searchShop" closerRef={shopCloser} onToast={toast} />
              </div>
            </section>
          )}

          {type === 'add' && (
            <section className="form">
              <div className="note top">
                <Svg inner={I.info} size={15} />
                <span>{t('addNote')}</span>
              </div>
              <div className={`field${errCls('limit')}`}>
                <div className="f-lbl">
                  <span>{t('dailyLimit')}</span>
                  <span className="req">*</span>
                </div>
                <label className="inp">
                  <span className="pre">BDT</span>
                  <input
                    autoComplete="off"
                    inputMode="numeric"
                    placeholder="0"
                    value={limit}
                    onChange={(e) => {
                      const n = e.target.value.replace(/\D/g, '').replace(/^0+/, '');
                      setLimit(n ? Number(n).toLocaleString('en-US') : '');
                    }}
                  />
                </label>
              </div>
              <div className={`field${errCls('duration')}`}>
                <div className="f-lbl">
                  <span>{t('duration')}</span>
                  <span className="req">*</span>
                </div>
                <div className="seg" style={{ margin: 0 }}>
                  <button type="button" className={duration === 'day' ? 'on' : undefined} onClick={() => setDuration('day')}>
                    {t('dayShift')}
                  </button>
                  <button type="button" className={duration === '24h' ? 'on' : undefined} onClick={() => setDuration('24h')}>
                    {t('h24')}
                  </button>
                </div>
              </div>
              <div className="field">
                <div className="f-lbl">
                  <span>{t('howMany')}</span>
                  <span className="req">*</span>
                </div>
                {/* With a file, the count is the file's (remove the file to change it). */}
                <div className={`stepper${needsTemplate ? ' on' : ''}`}>
                  <button type="button" aria-label="Less" disabled={count <= 1 || !!shopsFile} onClick={() => setCount((c) => Math.max(1, c - 1))}>
                    −
                  </button>
                  <output>{count}</output>
                  <button type="button" aria-label="More" disabled={!!shopsFile} onClick={() => setCount((c) => Math.min(99, c + 1))}>
                    +
                  </button>
                </div>
                {!needsTemplate && <div className="hint">{t('tplHint')}</div>}
              </div>

              {needsTemplate && (
                <div className={`tpl${errCls('file')}`}>
                  <div className="tpl-head">
                    <Svg inner={I.doc} size={18} />
                    <div>
                      <b>{t('tplTitle')}</b>
                      <p>{t('tplDesc')}</p>
                    </div>
                  </div>
                  {shopsFile && (
                    <div className="tpl-file">
                      <Svg inner={I.doc} size={16} />
                      <div>
                        <b>{shopsFile.name}</b>
                        <span>{t('tplRows').replace('{n}', String(shopsFile.rows))}</span>
                      </div>
                      <button type="button" aria-label={t('tplRemove')} title={t('tplRemove')} onClick={() => setShopsFile(null)}>
                        <Svg inner={I.x} size={14} sw={2.4} />
                      </button>
                    </div>
                  )}
                  <div className="tpl-btns">
                    <button type="button" className="tpl-dl" onClick={downloadTemplate}>
                      <Svg inner={I.download} size={15} sw={2.2} />
                      {t('tplDownload')}
                    </button>
                    <button type="button" className="tpl-up" disabled={fileBusy} onClick={() => fileInputRef.current?.click()}>
                      <Svg inner={I.upload} size={15} sw={2.2} />
                      {shopsFile ? t('tplReplace') : t('tplUpload')}
                    </button>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    hidden
                    accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                    onChange={(e) => pickFile(e.target.files?.[0])}
                  />
                  {fileErr ? <div className="tpl-err">{fileErr}</div> : <div className="tpl-sub">{t('tplSub')}</div>}
                </div>
              )}
            </section>
          )}
        </div>

        <footer className="nt-foot">
          {needsTemplate && !shopsFile && <div className="nt-need">{t('tplNeed')}</div>}
          <button className={`submit${valid ? '' : ' off'}`} aria-disabled={!valid} disabled={submitting} onClick={submit}>
            {t('submit')}
          </button>
        </footer>

        {/* success screen */}
        <div className="done" hidden={!done}>
          <div className="done-body">
            <div className="done-check" key={checkKey}>
              <svg viewBox="0 0 52 52">
                <circle cx="26" cy="26" r="24" />
                <path d="M15 27l7 7 15-16" />
              </svg>
            </div>
            <h3>{t('doneT')}</h3>
            <div className="done-id">{done ? formatTicketId(done.id) : ''}</div>
            <p>{t('doneB')}</p>
            <div className="sum">
              {done?.rows.map(([k, v], i) => (
                <div key={i} className="sum-row">
                  <span>{k}</span>
                  <b>{v}</b>
                </div>
              ))}
            </div>
          </div>
          <div className="done-foot">
            <button className="submit" onClick={() => done && close(() => onViewTicket(done.id))}>
              {t('viewTicket')}
            </button>
            <button className="ghost" onClick={reset}>
              {t('another')}
            </button>
          </div>
        </div>
      </div>

      {/* discard confirm */}
      <div
        className={`dlg-bg${dlg ? ' open' : ''}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="dlgT"
        aria-describedby="dlgB"
        onClick={(e) => e.target === e.currentTarget && setDlg(false)}
      >
        <div className="dlg">
          <div className="dlg-ic">
            <Svg inner={I.warn} size={22} sw={2.2} />
          </div>
          <h3 id="dlgT">{t('discardT')}</h3>
          <p id="dlgB">{t('discardB')}</p>
          <div className="dlg-btns">
            <button className="keep" onClick={() => setDlg(false)}>
              {t('keep')}
            </button>
            <button className="discard" onClick={() => close()}>
              {t('discard')}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
