'use client';

// Settings → Agent App → "Missing countdown & wallet maintenance".
// Countdown: one select per case type (Missing / Video Case), 30 min – 24 h in
// 30-minute steps; saves at once and applies to NEW cases only.
// Wallet maintenance: one row per wallet (Nagad / bKash / Rocket / Upay) —
// manual switch (saves at once) + an optional one-time window typed in
// Bangladesh time (UTC+6), edited inline. While a wallet is under maintenance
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

export default function MissingTimerSection() {
  const [data, setData] = useState<Resp | null>(null);
  const [error, setError] = useState<ClassifiedError | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [openWallet, setOpenWallet] = useState<MissingWalletType | null>(null);
  const [draft, setDraft] = useState<{ start: string; end: string }>({ start: '', end: '' });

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

  const put = async (key: string, body: Record<string, unknown>): Promise<boolean> => {
    setSaving(key);
    setSaveErr(null);
    try {
      const r = await fetch(API, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not save.');
      setData(d as Resp);
      return true;
    } catch (e) {
      setSaveErr(e instanceof Error ? e.message : 'Could not save.');
      return false;
    } finally {
      setSaving(null);
    }
  };

  if (error) return <ConnectionErrorState error={error} onRetry={load} />;
  if (!data)
    return (
      <div className="flex items-center justify-center py-16 text-[13px] text-muted-foreground">
        <Loader2 size={18} className="mr-2 animate-spin" /> Loading…
      </div>
    );

  const draftErr =
    openWallet === null
      ? null
      : !draft.start && !draft.end
        ? null
        : !draft.start || !draft.end
          ? 'Set both the start and the end, or neither.'
          : draft.end <= draft.start
            ? 'The end must be after the start.'
            : null;

  return (
    <div className="mb-6 rounded-xl border border-border bg-white p-5 dark:bg-[#12151D]">
      <div className="mb-1 text-[15px] font-semibold text-foreground">Missing countdown &amp; wallet maintenance</div>
      <p className="mb-4 text-[12px] text-muted-foreground">
        How long agents have to answer a case, and wallets under maintenance. While a wallet is under maintenance, the countdown of its waiting cases is
        paused; it continues from where it stopped when maintenance ends.
      </p>

      {saveErr && <div className="mb-3 text-[12px] font-medium text-rose-600 dark:text-rose-400">{saveErr}</div>}

      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Countdown (new cases only)</div>
      <div className="mb-5 overflow-hidden rounded-lg border border-border">
        {data.windows.map((w, i) => (
          <div key={w.kind} className={`flex items-center gap-3 px-4 py-3 text-[12.5px] ${i > 0 ? 'border-t border-border' : ''}`}>
            <span className="w-[110px] flex-none font-semibold text-foreground">{KIND_LABEL[w.kind]}</span>
            <select
              aria-label={`${KIND_LABEL[w.kind]} countdown`}
              value={w.minutes}
              disabled={saving === `w-${w.kind}`}
              onChange={(e) => void put(`w-${w.kind}`, { type: 'window', kind: w.kind, minutes: Number(e.target.value) })}
              className="rounded-lg border border-border bg-white px-2 py-1 text-[12.5px] text-foreground disabled:opacity-60 dark:bg-[#12151D]"
            >
              {STEPS.map((n) => (
                <option key={n} value={n}>
                  {fmtMinutes(n)}
                </option>
              ))}
            </select>
            {saving === `w-${w.kind}` && <Loader2 size={13} className="animate-spin text-muted-foreground" />}
            <span className="ml-auto truncate text-[11px] text-muted-foreground">
              {w.updatedAt ? `Updated ${fmtUpdated(w.updatedAt)}${w.updatedByName ? ` by ${w.updatedByName}` : ''}` : 'Default (2 hours)'}
            </span>
          </div>
        ))}
      </div>

      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Wallet maintenance (Bangladesh time, UTC+6)</div>
      <div className="overflow-hidden rounded-lg border border-border">
        {data.wallets.map((w, i) => {
          const isOpen = openWallet === w.walletType;
          const label = MISSING_WALLET_LABEL[w.walletType];
          const sched = w.schedStart && w.schedEnd ? `${fmtBd(w.schedStart)} → ${fmtBd(w.schedEnd)}` : 'No schedule';
          return (
            <div key={w.walletType} className={i > 0 ? 'border-t border-border' : ''}>
              <div
                role="button"
                tabIndex={0}
                aria-expanded={isOpen}
                onClick={() => {
                  setSaveErr(null);
                  if (isOpen) return setOpenWallet(null);
                  setOpenWallet(w.walletType);
                  setDraft({ start: toBdInput(w.schedStart), end: toBdInput(w.schedEnd) });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    (e.currentTarget as HTMLDivElement).click();
                  }
                }}
                className={`grid cursor-pointer grid-cols-[minmax(0,0.8fr)_minmax(0,1.8fr)_minmax(0,1fr)_40px] items-center gap-3 px-4 py-3 text-[12.5px] transition-colors hover:bg-muted/20 ${isOpen ? 'bg-muted/20' : ''}`}
              >
                <span className="truncate font-semibold text-foreground">{label}</span>
                <span className="truncate text-muted-foreground">{sched}</span>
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
                <Switch
                  on={w.manualOn}
                  disabled={saving === `m-${w.walletType}`}
                  label={`${label} maintenance`}
                  onChange={() => void put(`m-${w.walletType}`, { type: 'maintenance', wallet: w.walletType, manualOn: !w.manualOn, schedStart: w.schedStart, schedEnd: w.schedEnd })}
                />
              </div>

              {isOpen && (
                <div className="border-t border-border bg-[#FAFAFB] px-4 py-4 dark:bg-[#0F1218]">
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">One-time maintenance window</div>
                  <div className="mb-1 flex flex-wrap items-center gap-2 text-[12.5px]">
                    <label className="flex items-center gap-2">
                      <span className="text-muted-foreground">Start</span>
                      <input
                        type="datetime-local"
                        value={draft.start}
                        onChange={(e) => setDraft((d) => ({ ...d, start: e.target.value }))}
                        className="rounded-lg border border-border bg-white px-2 py-1 text-[12.5px] text-foreground dark:bg-[#12151D]"
                      />
                    </label>
                    <span className="text-muted-foreground">→</span>
                    <label className="flex items-center gap-2">
                      <span className="text-muted-foreground">End</span>
                      <input
                        type="datetime-local"
                        value={draft.end}
                        onChange={(e) => setDraft((d) => ({ ...d, end: e.target.value }))}
                        className="rounded-lg border border-border bg-white px-2 py-1 text-[12.5px] text-foreground dark:bg-[#12151D]"
                      />
                    </label>
                  </div>
                  <p className="mb-4 text-[11px] text-muted-foreground">
                    Bangladesh time. Timers of {label} cases pause from the start and continue at the end. The switch above pauses them right away,
                    until it is turned off.
                  </p>
                  <p className="mb-4 text-[11px] text-muted-foreground">
                    {w.updatedAt ? `Last updated ${fmtUpdated(w.updatedAt)} (BD)${w.updatedByName ? ` by ${w.updatedByName}` : ''}` : 'Not set yet.'}
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    {draftErr && <span className="mr-auto text-[12px] font-medium text-rose-600 dark:text-rose-400">{draftErr}</span>}
                    {(w.schedStart || w.schedEnd) && (
                      <button
                        type="button"
                        disabled={saving === `m-${w.walletType}`}
                        onClick={() =>
                          void put(`m-${w.walletType}`, { type: 'maintenance', wallet: w.walletType, manualOn: w.manualOn, schedStart: null, schedEnd: null }).then(
                            (ok) => ok && setOpenWallet(null)
                          )
                        }
                        className="rounded-lg border border-border bg-white px-3.5 py-1.5 text-[12px] font-medium text-foreground hover:bg-muted/30 disabled:opacity-50 dark:bg-[#12151D]"
                      >
                        Clear schedule
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setOpenWallet(null)}
                      className="rounded-lg border border-border bg-white px-3.5 py-1.5 text-[12px] font-medium text-foreground hover:bg-muted/30 dark:bg-[#12151D]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!!draftErr || saving === `m-${w.walletType}`}
                      onClick={() =>
                        void put(`m-${w.walletType}`, {
                          type: 'maintenance',
                          wallet: w.walletType,
                          manualOn: w.manualOn,
                          schedStart: fromBdInput(draft.start),
                          schedEnd: fromBdInput(draft.end),
                        }).then((ok) => ok && setOpenWallet(null))
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-[#4338CA] disabled:opacity-50"
                    >
                      {saving === `m-${w.walletType}` && <Loader2 size={13} className="animate-spin" />}
                      Save
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
