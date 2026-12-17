'use client';

// Settings → Agent App → "Missing countdown & wallet maintenance".
// Countdown and Wallet maintenance each have their own Edit / Save / Cancel;
// read-only until Edit, nothing takes effect until Save.
// Countdown: one select per case type (Missing / Video Case), 30 min – 24 h in
// 30-minute steps; applies to NEW cases only.
// Wallet maintenance: one row per wallet (Nagad / bKash / Rocket / Upay) —
// manual switch + an optional one-time window typed in Bangladesh time (UTC+6). While a wallet is under maintenance
// its waiting cases' timers are paused (app/lib/services/missingTimerService.ts).
import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import ConnectionErrorState from '../components/ConnectionErrorState';
import { classifyFetchError, type ClassifiedError } from '../lib/errors';
import {
  MISSING_WALLET_LABEL,
  MISSING_WINDOW_MAX_MINUTES,
  MISSING_WINDOW_MIN_MINUTES,
  MISSING_WINDOW_STEP_MINUTES,
  type MissingKind,
  type MissingWalletType,
} from '../lib/missingCases';

type WindowRow = { kind: MissingKind; minutes: number; updatedAt: string | null; updatedByName: string | null };
type WalletRow = {
  walletType: MissingWalletType;
  manualOn: boolean;
  schedStart: string | null;
  schedEnd: string | null;
  active: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
};
type Resp = { serverTime: string; windows: WindowRow[]; wallets: WalletRow[] };

const API = '/api/configurations/agent-app/missing-timer';
const KIND_LABEL: Record<MissingKind, string> = { missing: 'Missing', video: 'Video Case' };

const STEPS: number[] = [];
for (let n = MISSING_WINDOW_MIN_MINUTES; n <= MISSING_WINDOW_MAX_MINUTES; n += MISSING_WINDOW_STEP_MINUTES) STEPS.push(n);
const fmtMinutes = (n: number) => {
  const h = Math.floor(n / 60);
  const m = n % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} hour${h === 1 ? '' : 's'}` : `${h} h ${m} min`;
};

// Bangladesh time has no DST: UTC+6 always.
const BD = '+06:00';
const toBdInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(new Date(iso).getTime() + 6 * 3600_000);
  return d.toISOString().slice(0, 16); // YYYY-MM-DDTHH:mm in BD time
};
const fromBdInput = (v: string) => (v ? new Date(`${v}:00${BD}`).toISOString() : null);
const bdFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const fmtBd = (iso: string) => bdFmt.format(new Date(iso)).replace(',', ' ·');
const fmtUpdated = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { timeZone: 'Asia/Dhaka', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

function Switch({ on, disabled, onChange, label }: { on: boolean; disabled?: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={on ? 'Maintenance ON — timers paused' : 'Maintenance off'}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onChange();
      }}
      className={`relative h-[20px] w-[34px] flex-none rounded-full transition-colors disabled:opacity-60 ${on ? 'bg-amber-500' : 'bg-[#D1D5DB] dark:bg-[#3A4150]'}`}
    >
      <span className={`absolute top-[2px] h-4 w-4 rounded-full bg-white shadow-sm transition-[left] ${on ? 'left-[16px]' : 'left-[2px]'}`} />
    </button>
  );
}

type WinDraft = Record<MissingKind, number>;
type WalDraft = Record<MissingWalletType, { manualOn: boolean; start: string; end: string }>; // start / end = BD datetime-local text

const toWinDraft = (d: Resp): WinDraft => Object.fromEntries(d.windows.map((w) => [w.kind, w.minutes])) as WinDraft;
const toWalDraft = (d: Resp): WalDraft =>
  Object.fromEntries(d.wallets.map((w) => [w.walletType, { manualOn: w.manualOn, start: toBdInput(w.schedStart), end: toBdInput(w.schedEnd) }])) as WalDraft;

const scheduleError = (start: string, end: string) =>
  !start && !end ? null : !start || !end ? 'Set both the start and the end, or neither.' : end <= start ? 'The end must be after the start.' : null;

const btn = 'rounded-lg border border-border bg-white px-3.5 py-1.5 text-[12px] font-medium text-foreground hover:bg-muted/30 disabled:opacity-50 dark:bg-[#12151D]';
const btnPrimary = 'inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-[#4338CA] disabled:opacity-50';
const ctl = 'rounded-lg border border-border bg-white px-2 py-1 text-[12.5px] text-foreground disabled:opacity-60 dark:bg-[#12151D]';
const heading = 'text-[11px] font-semibold uppercase tracking-wide text-muted-foreground';

function EditBar({ editing, saving, err, canSave, onEdit, onCancel, onSave }: {
  editing: boolean;
  saving: boolean;
  err: string | null;
  canSave: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  if (!editing)
    return (
      <button type="button" onClick={onEdit} className={btn}>
        Edit
      </button>
    );
  return (
    <div className="flex items-center gap-2">
      {err && <span className="text-[12px] font-medium text-rose-600 dark:text-rose-400">{err}</span>}
      <button type="button" disabled={saving} onClick={onCancel} className={btn}>
        Cancel
      </button>
      <button type="button" disabled={!canSave || saving} onClick={onSave} className={btnPrimary}>
        {saving && <Loader2 size={13} className="animate-spin" />}
        Save
      </button>
    </div>
  );
}

// Two parts, each read-only until its own "Edit"; nothing takes effect until
// that part's "Save" (Cancel drops the draft). Save sends only what changed.
export default function MissingTimerSection() {
  const [data, setData] = useState<Resp | null>(null);
  const [error, setError] = useState<ClassifiedError | null>(null);
  const [winDraft, setWinDraft] = useState<WinDraft | null>(null); // null = view mode
  const [walDraft, setWalDraft] = useState<WalDraft | null>(null);
  const [saving, setSaving] = useState<'win' | 'wal' | null>(null);
  const [winErr, setWinErr] = useState<string | null>(null);
  const [walErr, setWalErr] = useState<string | null>(null);

  const load = useCallback(() => {
    return fetch(API, { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw new Error(`Failed to load (${r.status})`);
        setData((await r.json()) as Resp);
        setError(null);
      })
      .catch((e) => setError(classifyFetchError(e instanceof Error ? e.message : String(e))));
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <ConnectionErrorState error={error} onRetry={load} />;
  if (!data)
    return (
      <div className="flex items-center justify-center py-16 text-[13px] text-muted-foreground">
        <Loader2 size={18} className="mr-2 animate-spin" /> Loading…
      </div>
    );

  // Sends the PUTs in order; on a failure shows the error and reloads (to show what did save).
  const send = async (part: 'win' | 'wal', bodies: Record<string, unknown>[], setErr: (e: string | null) => void): Promise<boolean> => {
    setSaving(part);
    setErr(null);
    try {
      let last: Resp | null = null;
      for (const body of bodies) {
        const r = await fetch(API, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Could not save.');
        last = j as Resp;
      }
      if (last) setData(last);
      return true;
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save.');
      void load();
      return false;
    } finally {
      setSaving(null);
    }
  };

  const saveWindows = async () => {
    if (!winDraft) return;
    const bodies = data.windows.filter((w) => winDraft[w.kind] !== w.minutes).map((w) => ({ type: 'window', kind: w.kind, minutes: winDraft[w.kind] }));
    if (await send('win', bodies, setWinErr)) setWinDraft(null);
  };

  const walErrs = walDraft ? data.wallets.map((w) => scheduleError(walDraft[w.walletType].start, walDraft[w.walletType].end)) : [];
  const walFirstErr = walErrs.find(Boolean) ?? null;
  const saveWallets = async () => {
    if (!walDraft || walFirstErr) return;
    const bodies: Record<string, unknown>[] = [];
    for (const w of data.wallets) {
      const d = walDraft[w.walletType];
      const schedStart = fromBdInput(d.start);
      const schedEnd = fromBdInput(d.end);
      if (d.manualOn !== w.manualOn || schedStart !== w.schedStart || schedEnd !== w.schedEnd) {
        bodies.push({ type: 'maintenance', wallet: w.walletType, manualOn: d.manualOn, schedStart, schedEnd });
      }
    }
    if (await send('wal', bodies, setWalErr)) setWalDraft(null);
  };

  return (
    <div className="mb-6 rounded-xl border border-border bg-white p-5 dark:bg-[#12151D]">
      <div className="mb-4 text-[15px] font-semibold text-foreground">Missing countdown &amp; wallet maintenance</div>

      <div className="mb-1.5 flex min-h-[30px] items-center justify-between gap-3">
        <span className={heading}>Countdown</span>
        <EditBar
          editing={winDraft !== null}
          saving={saving === 'win'}
          err={winErr}
          canSave
          onEdit={() => {
            setWinErr(null);
            setWinDraft(toWinDraft(data));
          }}
          onCancel={() => {
            setWinDraft(null);
            setWinErr(null);
          }}
          onSave={() => void saveWindows()}
        />
      </div>
      <div className="mb-5 overflow-hidden rounded-lg border border-border">
        {data.windows.map((w, i) => (
          <div key={w.kind} className={`flex items-center gap-3 px-4 py-3 text-[12.5px] ${i > 0 ? 'border-t border-border' : ''}`}>
            <span className="w-[110px] flex-none font-semibold text-foreground">{KIND_LABEL[w.kind]}</span>
            {winDraft ? (
              <select
                aria-label={`${KIND_LABEL[w.kind]} countdown`}
                value={winDraft[w.kind]}
                disabled={saving === 'win'}
                onChange={(e) => setWinDraft((d) => (d ? { ...d, [w.kind]: Number(e.target.value) } : d))}
                className={ctl}
              >
                {STEPS.map((n) => (
                  <option key={n} value={n}>
                    {fmtMinutes(n)}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-foreground">{fmtMinutes(w.minutes)}</span>
            )}
            <span className="ml-auto truncate text-[11px] text-muted-foreground">
              {w.updatedAt ? `Updated ${fmtUpdated(w.updatedAt)}${w.updatedByName ? ` by ${w.updatedByName}` : ''}` : 'Default (2 hours)'}
            </span>
          </div>
        ))}
      </div>

      <div className="mb-1.5 flex min-h-[30px] items-center justify-between gap-3">
        <span className={heading}>Wallet maintenance</span>
        <EditBar
          editing={walDraft !== null}
          saving={saving === 'wal'}
          err={walErr}
          canSave={!walFirstErr}
          onEdit={() => {
            setWalErr(null);
            setWalDraft(toWalDraft(data));
          }}
          onCancel={() => {
            setWalDraft(null);
            setWalErr(null);
          }}
          onSave={() => void saveWallets()}
        />
      </div>
      <div className="overflow-hidden rounded-lg border border-border">
        {data.wallets.map((w, i) => {
          const label = MISSING_WALLET_LABEL[w.walletType];
          const d = walDraft?.[w.walletType];
          const sched = w.schedStart && w.schedEnd ? `${fmtBd(w.schedStart)} → ${fmtBd(w.schedEnd)}` : 'No schedule';
          const setW = (patch: Partial<WalDraft[MissingWalletType]>) =>
            setWalDraft((dr) => (dr ? { ...dr, [w.walletType]: { ...dr[w.walletType], ...patch } } : dr));
          const busy = saving === 'wal';
          return (
            <div key={w.walletType} className={`px-4 py-3 text-[12.5px] ${i > 0 ? 'border-t border-border' : ''}`}>
              <div className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.8fr)_minmax(0,1fr)_40px] items-center gap-3">
                <span className="truncate font-semibold text-foreground">{label}</span>
                <span className="truncate text-muted-foreground">{d ? '' : sched}</span>
                <span>
                  <span
                    className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                      w.active
                        ? 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'
                    }`}
                  >
                    {w.active ? 'Maintenance · paused' : 'Normal'}
                  </span>
                </span>
                <Switch on={d ? d.manualOn : w.manualOn} disabled={!d || busy} label={`${label} maintenance`} onChange={() => d && setW({ manualOn: !d.manualOn })} />
              </div>
              {d && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-medium text-muted-foreground">Schedule</span>
                  <input type="datetime-local" aria-label={`${label} start`} value={d.start} disabled={busy} onChange={(e) => setW({ start: e.target.value })} className={ctl} />
                  <span className="text-muted-foreground">→</span>
                  <input type="datetime-local" aria-label={`${label} end`} value={d.end} disabled={busy} onChange={(e) => setW({ end: e.target.value })} className={ctl} />
                  {(d.start || d.end) && (
                    <button type="button" disabled={busy} onClick={() => setW({ start: '', end: '' })} className="text-[11.5px] font-medium text-muted-foreground hover:text-foreground">
                      Clear
                    </button>
                  )}
                  {walErrs[i] && <span className="text-[11.5px] font-medium text-rose-600 dark:text-rose-400">{walErrs[i]}</span>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
