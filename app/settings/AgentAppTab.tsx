'use client';

// Settings → Agent App → "Ticket open hours" (PH time, Asia/Manila).
// One compact row per agent ticket type — the list comes from the server
// (app/lib/agentTicketTypes.ts), never hardcoded here. Row: icon + name |
// days | hours | now status | enable switch. In Edit, click a row → inline editor
// (open days, daily open/close time, live preview, last updated). One Edit
// for the whole list: switches and row editors only show while editing and
// nothing is saved until Save. Switch OFF = under maintenance, no reopen time.
// Rules + wording: app/lib/ticketHours.ts (same code the server uses).
import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { I, Svg } from '@/app/components/agent/icons';
import ConnectionErrorState from '../components/ConnectionErrorState';
import EditBar from './EditBar';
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

const sameSchedule = (a: HoursSchedule, b: HoursSchedule) =>
  a.enabled === b.enabled && a.open === b.open && a.close === b.close && [...a.days].sort().join() === [...b.days].sort().join();

export default function AgentAppTab() {
  const [data, setData] = useState<TypeRow[] | null>(null);
  const [error, setError] = useState<ClassifiedError | null>(null);
  // Server clock offset, so previews use server (Manila) time, not this PC's.
  const [skewMs, setSkewMs] = useState(0);
  // null = view mode. In Edit mode: one draft per ticket type; switches and
  // the row editors only exist while editing, and nothing is saved until Save.
  const [drafts, setDrafts] = useState<Record<string, HoursSchedule> | null>(null);
  const [openCode, setOpenCode] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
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

  const editing = drafts !== null;
  const changed = editing ? data.filter((row) => drafts[row.code] && !sameSchedule(drafts[row.code], row.schedule)) : [];
  const firstInvalid = changed.map((row) => ({ row, err: validateSchedule(drafts![row.code]) })).find((x) => x.err);
  const validation = firstInvalid ? `${firstInvalid.row.name}: ${firstInvalid.err}` : null;

  const setDraft = (code: string, patch: Partial<HoursSchedule>) =>
    setDrafts((dr) => (dr && dr[code] ? { ...dr, [code]: { ...dr[code], ...patch } } : dr));

  const startEdit = () => {
    setSaveErr(null);
    setOpenCode(null);
    setDrafts(Object.fromEntries(data.map((row) => [row.code, { ...row.schedule, days: [...row.schedule.days] }])));
  };
  const cancelEdit = () => {
    setDrafts(null);
    setOpenCode(null);
    setSaveErr(null);
  };

  // Saves only the changed ticket types, one PUT each. On a failure the
  // container stays in Edit with the error; what already saved is reloaded.
  const saveAll = async () => {
    if (!drafts || validation) return;
    setSaving(true);
    setSaveErr(null);
    try {
      for (const row of changed) {
        const r = await fetch(API, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: row.code, ...drafts[row.code] }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(`${row.name}: ${d.error || 'Could not save.'}`);
        apply(d as Resp);
      }
      setDrafts(null);
      setOpenCode(null);
    } catch (e) {
      setSaveErr(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mb-6 rounded-xl border border-border bg-white p-5 dark:bg-[#12151D]">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
        <div className="text-[15px] font-semibold text-foreground">Ticket open hours</div>
        <EditBar
          editing={editing}
          saving={saving}
          canSave={!validation && changed.length > 0}
          err={validation ?? saveErr}
          onEdit={startEdit}
          onCancel={cancelEdit}
          onSave={() => void saveAll()}
        />
      </div>
      <p className="mb-4 text-[12px] text-muted-foreground">
        PH time (Asia/Manila, UTC+8). Agents can only submit a ticket type while it&apos;s open; outside its hours the agent app shows it locked with
        when it reopens. New ticket types start open 24/7.{editing && ' Click a ticket type to change its days and hours.'}
      </p>

      <div className="overflow-hidden rounded-lg border border-border">
        {data.map((row, i) => {
          const draft = drafts?.[row.code];
          const d = draft ?? row.schedule;
          const isOpen = editing && openCode === row.code;
          const err = draft ? validateSchedule(draft) : null;
          const toggleOpen = () => setOpenCode(isOpen ? null : row.code);
          return (
            <div key={row.code} className={i > 0 ? 'border-t border-border' : ''}>
              <div
                role={editing ? 'button' : undefined}
                tabIndex={editing ? 0 : undefined}
                aria-expanded={editing ? isOpen : undefined}
                onClick={editing ? toggleOpen : undefined}
                onKeyDown={
                  editing
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          toggleOpen();
                        }
                      }
                    : undefined
                }
                className={`grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.3fr)_64px_40px] items-center gap-3 px-4 py-3 text-[12.5px] transition-colors ${
                  editing ? 'cursor-pointer hover:bg-muted/20' : ''
                } ${isOpen ? 'bg-muted/20' : ''}`}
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
                <span className="truncate text-muted-foreground">{daysSummary(d.days)}</span>
                <span className="truncate text-muted-foreground">{hoursSummary(d)}</span>
                <span>
                  <StatusPill st={row.status} />
                </span>
                {draft ? (
                  <Switch on={draft.enabled} disabled={saving} label={`${row.name} enabled`} onChange={() => setDraft(row.code, { enabled: !draft.enabled })} />
                ) : (
                  <span />
                )}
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
                          onClick={() => setDraft(row.code, { days: on ? d.days.filter((x) => x !== dow) : [...d.days, dow] })}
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
                        onChange={(e) => setDraft(row.code, { open: e.target.value })}
                        className="rounded-lg border border-border bg-white px-2 py-1 text-[12.5px] text-foreground dark:bg-[#12151D]"
                      />
                    </label>
                    <span className="text-muted-foreground">–</span>
                    <label className="flex items-center gap-2">
                      <span className="text-muted-foreground">Close</span>
                      <input
                        type="time"
                        value={d.close}
                        onChange={(e) => setDraft(row.code, { close: e.target.value })}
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
                  {err && <p className="mb-1 text-[12px] font-medium text-rose-600 dark:text-rose-400">{err}</p>}
                  <p className="text-[11px] text-muted-foreground">
                    {row.updatedAt ? `Last updated ${fmtUpdated(row.updatedAt)}${row.updatedByName ? ` by ${row.updatedByName}` : ''}` : 'Not saved yet — open every day, 24 hours by default.'}
                  </p>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
