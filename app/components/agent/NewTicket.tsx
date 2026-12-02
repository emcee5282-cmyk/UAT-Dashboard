'use client';

// Agent app → New ticket (design #nt, opened by the nav "+"): Agent
// concern / Shop replacement / Adding new account, discard warning, and
// the success screen. Submits to the existing POST /api/tickets; the
// ticket ID shown comes from its response.
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatTicketId } from '@/app/lib/ticketId';
import { I, Svg } from './icons';
import { useI18n } from './i18n';
import { loadTickets, useShops } from './store';
import { popLayer, pushLayer } from './backStack';
import { useAgent } from './AgentShell';
import ShopPicker, { type PickItem } from './ShopPicker';
import { ISSUES, REPLACE_REASONS } from './ticketDisplay';

type Type = 'concern' | 'replace' | 'add';
type Done = { id: number; rows: [string, React.ReactNode][] };

export default function NewTicket({ open, onClosed, onViewTicket }: { open: boolean; onClosed: () => void; onViewTicket: (id: number) => void }) {
  const { t } = useI18n();
  const { toast } = useAgent();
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
  const [done, setDone] = useState<Done | null>(null);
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
    setDone(null);
    setDlg(false);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }

  /* has the user entered anything? (just picking a type doesn't count) */
  const dirty =
    !done && (!!issue || !!reason || agentPicks.length > 0 || shopPicks.length > 0 || details.trim() !== '' || limit !== '' || !!duration || count !== 1);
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

  const limitNum = Number(limit.replace(/,/g, ''));
  const valid =
    type === 'concern'
      ? !!issue && agentPicks.length > 0 && (issue !== 'Others' || details.trim() !== '')
      : type === 'replace'
        ? !!reason && shopPicks.length > 0
        : type === 'add'
          ? limitNum > 0 && !!duration && count >= 1
          : false;

  async function submit() {
    if (!valid || submitting || !type) return;
    const body =
      type === 'concern'
        ? { title: 'agent_concern', issueType: issue, agentIds: agentPicks.map((c) => idByCode.get(c)), details: details.trim() || undefined }
        : type === 'replace'
          ? { title: 'shop_replacement', issueType: reason, shopIds: shopPicks.map((c) => idByCode.get(c)) }
          : { title: 'adding_new_account', dailyLimit: String(limitNum), limitDuration: duration === 'day' ? 'day_shift' : '24_hours', numShops: count };
    setSubmitting(true);
    try {
      const res = await fetch('/api/tickets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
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
      if (type === 'add') rows.push([t('sLimit'), 'BDT ' + limit], [t('sDuration'), t(duration === 'day' ? 'dayShift' : 'h24')], [t('sCount'), count]);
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

  const typeCard = (k: Type, icon: string, bg: string, color: string) => (
    <button
      type="button"
      className={`type${type === k ? ' sel' : ''}`}
      onClick={() => {
        if (picked) {
          setPicked(false); // tap selected card = show all types again
          return;
        }
        setType(k);
        setPicked(true);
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

  const othersReq = issue === 'Others';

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
          <div className={`types${picked ? ' picked' : ''}`}>
            {typeCard('concern', I.headset, 'var(--t-purple)', '#8B5CF6')}
            {typeCard('replace', I.shop, 'var(--t-green)', 'var(--tx-green)')}
            {typeCard('add', I.addUser, 'var(--t-blue)', '#3B82F6')}
          </div>

          {type === 'concern' && (
            <section className="form">
              <div className="field">
                <div className="f-lbl">
                  <span>{t('issueType')}</span>
                  <span className="req">*</span>
                </div>
                <div className="opts">
                  {ISSUES.map((i) => (
                    <button key={i.v} type="button" className={`o${issue === i.v ? ' sel' : ''}`} onClick={() => setIssue(i.v)}>
                      {'urgent' in i ? (
                        <>
                          <span>{t(i.formKey)}</span>
                          <span className="u">{t('urgent')}</span>
                        </>
                      ) : (
                        t(i.formKey)
                      )}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <div className="f-lbl">
                  <span>{t('agentIds')}</span>
                  <span className="req">*</span>
                </div>
                <ShopPicker items={items} picked={agentPicks} onChange={setAgentPicks} phKey="searchShop" closerRef={agentCloser} onToast={toast} />
              </div>
              <div className="field">
                <div className="f-lbl">
                  <span>{t('details')}</span>
                  {/* Others: details become required (agreed) */}
                  {othersReq ? <span className="req">*</span> : <span className="opt-tag">{t('optional')}</span>}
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
              <div className="field">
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
              <div className="field">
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
              <div className="field">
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
              <div className="field">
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
                <div className="stepper">
                  <button type="button" aria-label="Less" disabled={count <= 1} onClick={() => setCount((c) => Math.max(1, c - 1))}>
                    −
                  </button>
                  <output>{count}</output>
                  <button type="button" aria-label="More" onClick={() => setCount((c) => Math.min(99, c + 1))}>
                    +
                  </button>
                </div>
              </div>
            </section>
          )}
        </div>

        <footer className="nt-foot">
          <button className="submit" disabled={!valid || submitting} onClick={submit}>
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
