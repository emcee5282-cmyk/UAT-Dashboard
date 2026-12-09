'use client';

// Settings → Agent App → "Ticket open hours" (PH time, Asia/Manila).
// One compact row per agent ticket type — the list comes from the server
// (app/lib/agentTicketTypes.ts), never hardcoded here. Row: icon + name |
// days | hours | now status | enable switch. Click a row → inline editor
// (open days, daily open/close time, live preview, last updated). The
// switch saves at once: OFF = under maintenance now, no reopen time.
// Rules + wording: app/lib/ticketHours.ts (same code the server uses).
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { I, Svg } from '@/app/components/agent/icons';
import ConnectionErrorState from '../components/ConnectionErrorState';
import { classifyFetchError, type ClassifiedError } from '../lib/errors';
import {
  AGENT_TZ_LABEL,
  WEEKDAY_SHORT,
  WEEK_ORDER,
  daysSummary,
  hoursStatus,
  hoursSummary,
  previewLine,
  validateSchedule,
  type HoursSchedule,
  type HoursStatus,
} from '../lib/ticketHours';

type TypeRow = {
  code: string;
  name: string;
  icon: keyof typeof I;
  schedule: HoursSchedule;
  isNew: boolean;
  status: HoursStatus;
  updatedAt: string | null;
  updatedByName: string | null;
};
type Resp = { serverTime: string; types: TypeRow[] };

const API = '/api/configurations/agent-app/ticket-hours';

function StatusPill({ st }: { st: HoursStatus }) {
  const open = st.state === 'open';
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${
        open
          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'
          : 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300'
      }`}
    >
      {open ? 'Open' : st.state === 'maintenance' ? 'Maint.' : 'Closed'}
    </span>
  );
}

function Switch({ on, disabled, onChange, label }: { on: boolean; disabled?: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={on ? 'Enabled — follows the schedule' : 'Off — under maintenance now'}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onChange();
      }}
      className={`relative h-[20px] w-[34px] flex-none rounded-full transition-colors disabled:opacity-60 ${on ? 'bg-emerald-500' : 'bg-[#D1D5DB] dark:bg-[#3A4150]'}`}
    >
      <span className={`absolute top-[2px] h-4 w-4 rounded-full bg-white shadow-sm transition-[left] ${on ? 'left-[16px]' : 'left-[2px]'}`} />
    </button>
  );
}

const fmtUpdated = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function AgentAppTab() {
  const [data, setData] = useState<TypeRow[] | null>(null);
  const [error, setError] = useState<ClassifiedError | null>(null);
  // Server clock offset, so previews use server (Manila) time, not this PC's.
  const [skewMs, setSkewMs] = useState(0);
  const [openCode, setOpenCode] = useState<string | null>(null);
  const openRef = useRef<string | null>(null);
  useEffect(() => {
    openRef.current = openCode;
  }, [openCode]);
  const [draft, setDraft] = useState<HoursSchedule | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);

  const apply = (d: Resp) => {
    setSkewMs(new Date(d.serverTime).getTime() - Date.now());
    setData(d.types);
    setError(null);
  };

  const load = useCallback(() => {
    return fetch(API, { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw new Error(`Failed to load (${r.status})`);
        apply((await r.json()) as Resp);
      })
      .catch((e) => setError(classifyFetchError(e instanceof Error ? e.message : String(e))));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (code: string, s: HoursSchedule): Promise<boolean> => {
    setSaving(code);
    setSaveErr(null);
    try {
      const r = await fetch(API, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, ...s }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not save.');
      apply(d as Resp);
      return true;
    } catch (e) {
      setSaveErr(e instanceof Error ? e.message : 'Could not save.');
      return false;
    } finally {
      setSaving(null);
    }
  };

  // Preview clock: server time, re-read every 30 s (no Date.now() in render).
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const now = () => new Date(tick + skewMs);

  if (error) return <ConnectionErrorState error={error} onRetry={load} />;
  if (!data)
    return (
      <div className="flex items-center justify-center py-16 text-[13px] text-muted-foreground">
        <Loader2 size={18} className="mr-2 animate-spin" /> Loading…
      </div>
    );

  return (
    <div className="mb-6 rounded-xl border border-border bg-white p-5 dark:bg-[#12151D]">
      <div className="mb-1 text-[15px] font-semibold text-foreground">Ticket open hours</div>
      <p className="mb-4 text-[12px] text-muted-foreground">
        PH time (Asia/Manila, UTC+8). Agents can only submit a ticket type while it&apos;s open; outside its hours the agent app shows it locked with
        when it reopens. New ticket types start open 24/7.
      </p>

      <div className="overflow-hidden rounded-lg border border-border">
        {data.map((row, i) => {
          const isOpen = openCode === row.code;
          const d = isOpen && draft ? draft : row.schedule;
          const err = isOpen && draft ? validateSchedule(draft) : null;
          return (
            <div key={row.code} className={i > 0 ? 'border-t border-border' : ''}>
              <div
                role="button"
                tabIndex={0}
                aria-expanded={isOpen}
                onClick={() => {
                  setSaveErr(null);
                  if (isOpen) {
                    setOpenCode(null);
                    setDraft(null);
                  } else {
                    setOpenCode(row.code);
                    setDraft({ ...row.schedule, days: [...row.schedule.days] });
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    (e.currentTarget as HTMLDivElement).click();
                  }
                }}
                className={`grid cursor-pointer grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.3fr)_64px_40px] items-center gap-3 px-4 py-3 text-[12.5px] transition-colors hover:bg-muted/20 ${isOpen ? 'bg-muted/20' : ''}`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-7 w-7 flex-none place-items-center rounded-lg bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#1E2140] dark:text-[#A5B4FC]">
                    <Svg inner={I[row.icon]} size={15} />
                  </span>
                  <span className="truncate font-semibold text-foreground">{row.name}</span>
                  {row.isNew && (
                    <span className="flex-none rounded-md border border-[#C7D2FE] bg-[#EEF2FF] px-1.5 py-px text-[10px] font-semibold text-[#4F46E5] dark:border-[#3A3F6B] dark:bg-[#1E2140] dark:text-[#A5B4FC]">
                      New
                    </span>
                  )}
                </span>
                <span className="truncate text-muted-foreground">{daysSummary(row.schedule.days)}</span>
                <span className="truncate text-muted-foreground">{hoursSummary(row.schedule)}</span>
                <span>
                  <StatusPill st={row.status} />
                </span>
                <Switch
                  on={row.schedule.enabled}
                  disabled={saving === row.code}
                  label={`${row.name} enabled`}
                  onChange={() => {
                    const next = { ...row.schedule, enabled: !row.schedule.enabled };
                    void save(row.code, next).then((ok) => ok && isOpen && setDraft((dr) => (dr ? { ...dr, enabled: next.enabled } : dr)));
                  }}
                />
              </div>

              {isOpen && draft && (
                <div className="border-t border-border bg-[#FAFAFB] px-4 py-4 dark:bg-[#0F1218]">
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Open days</div>
                  <div className="mb-4 flex flex-wrap gap-1.5">
                    {WEEK_ORDER.map((dow) => {
                      const on = d.days.includes(dow);
                      return (
                        <button
                          key={dow}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setDraft((dr) => (dr ? { ...dr, days: on ? dr.days.filter((x) => x !== dow) : [...dr.days, dow] } : dr))}
                          className={`rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
                            on
                              ? 'border-[#C7D2FE] bg-[#EEF2FF] text-[#4F46E5] dark:border-[#3A3F6B] dark:bg-[#1E2140] dark:text-[#A5B4FC]'
                              : 'border-border bg-white text-muted-foreground hover:bg-muted/30 dark:bg-[#12151D]'
                          }`}
                        >
                          {WEEKDAY_SHORT[dow]}
                        </button>
                      );
                    })}
                  </div>

                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Daily time (same every open day)</div>
                  <div className="mb-1 flex flex-wrap items-center gap-2 text-[12.5px]">
                    <label className="flex items-center gap-2">
                      <span className="text-muted-foreground">Open</span>
                      <input
                        type="time"
                        value={d.open}
                        onChange={(e) => setDraft((dr) => (dr ? { ...dr, open: e.target.value } : dr))}
                        className="rounded-lg border border-border bg-white px-2 py-1 text-[12.5px] text-foreground dark:bg-[#12151D]"
                      />
                    </label>
                    <span className="text-muted-foreground">–</span>
                    <label className="flex items-center gap-2">
                      <span className="text-muted-foreground">Close</span>
                      <input
                        type="time"
                        value={d.close}
                        onChange={(e) => setDraft((dr) => (dr ? { ...dr, close: e.target.value } : dr))}
                        className="rounded-lg border border-border bg-white px-2 py-1 text-[12.5px] text-foreground dark:bg-[#12151D]"
                      />
                    </label>
                    <span className="text-[11.5px] text-muted-foreground">({hoursSummary(d)})</span>
                  </div>
                  <p className="mb-4 text-[11px] text-muted-foreground">Same open and close time = open 24 hours. Close earlier than open = overnight (e.g. 10:00 PM – 6:00 AM).</p>

                  <div className="mb-1 rounded-lg border border-border bg-white px-3 py-2 text-[12.5px] dark:bg-[#12151D]">
                    <span className="text-muted-foreground">Agents now see: </span>
                    <span className="font-semibold text-foreground">{err ? '—' : previewLine(hoursStatus(d, now()), now())}</span>
                    <span className="ml-1.5 text-[11px] text-muted-foreground">(agent app time, {AGENT_TZ_LABEL})</span>
                  </div>
                  <p className="mb-4 text-[11px] text-muted-foreground">
                    {row.updatedAt ? `Last updated ${fmtUpdated(row.updatedAt)}${row.updatedByName ? ` by ${row.updatedByName}` : ''}` : 'Not saved yet — open every day, 24 hours by default.'}
                  </p>

                  <div className="flex items-center justify-end gap-2">
                    {(err || saveErr) && <span className="mr-auto text-[12px] font-medium text-rose-600 dark:text-rose-400">{err ?? saveErr}</span>}
                    <button
                      type="button"
                      onClick={() => {
                        setOpenCode(null);
                        setDraft(null);
                        setSaveErr(null);
                      }}
                      className="rounded-lg border border-border bg-white px-3.5 py-1.5 text-[12px] font-medium text-foreground hover:bg-muted/30 dark:bg-[#12151D]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!!err || saving === row.code}
                      onClick={() =>
                        void save(row.code, draft).then((ok) => {
                          // Close only this row's editor — another may have been opened meanwhile.
                          if (!ok) return;
                          if (openRef.current !== row.code) return;
                          setOpenCode(null);
                          setDraft(null);
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-[#4338CA] disabled:opacity-50"
                    >
                      {saving === row.code && <Loader2 size={13} className="animate-spin" />}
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
