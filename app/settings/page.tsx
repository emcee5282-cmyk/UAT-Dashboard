'use client';

import { useCallback, useEffect, useState } from 'react';
import { SlidersHorizontal, Check, Loader2 } from 'lucide-react';
import SettlementHeader from '../components/SettlementHeader';
import ConnectionErrorState from '../components/ConnectionErrorState';
import { classifyFetchError, type ClassifiedError, assertAllOk } from '../lib/errors';
import DiscrepancyTgTab from './DiscrepancyTgTab';
import UnreconciledTgTab from './UnreconciledTgTab';
import AgentAppTab from './AgentAppTab';
import MissingTimerSection from './MissingTimerSection';
import EditBar from './EditBar';
import { useCan } from '../lib/auth/useSession';

// Same pill/badge tab switcher style as Daily Transaction Entry's own
// PAGE_TABS row (app/daily-txn-entry/page.tsx) — duplicated locally per
// explicit instruction to "use that same component and style" (it isn't a
// shared/importable component there either, just an inline pattern).
const SETTINGS_TABS: { key: 'transfer-queue' | 'discrepancy-tg' | 'unreconciled-tg' | 'agent-app'; label: string }[] = [
  { key: 'transfer-queue', label: 'Transfer Queue Settings' },
  { key: 'discrepancy-tg', label: 'Discrepancy TG' },
  { key: 'unreconciled-tg', label: 'Unreconciled TG' },
  // Ticket open hours for the agent app (settings.manage only, like Discrepancy TG).
  { key: 'agent-app', label: 'Agent App' },
];

// Mirrors app/lib/transferQueueSettings.ts's own types — not imported
// directly since that file pulls in `googleapis` (Node-only, breaks the
// client bundle); same "fetch via API route, define a matching local type"
// convention every other write-capable feature in this app follows (e.g.
// app/wallet-status/page.tsx re-declaring app/lib/walletStatus.ts's types).
// Plain-word form, not symbols — per explicit instruction, so staff reading
// either the dropdown or the raw sheet cell understand it immediately.
type Operator = 'Greater Than' | 'Greater Than or Equal' | 'Less Than' | 'Less Than or Equal' | 'Between' | 'Equal';
// cashout_day/cashout_extended/cashout_247 and sendmoney_247/sendmoney_bd
// are the REAL, LIVE sections (app/lib/transferQueueRules.ts reads these
// to assign real shops to real queue groups) — kept in the union for type
// accuracy but deliberately never rendered below anymore (see "Do not
// display them anymore" in the SH-restructure spec). cashout_sh_* and
// sendmoney_sh_* are the new SH-based, schedule-driven admin config —
// draft only, not yet wired to the live Transfer Queue (Send Money's
// Bundle rows additionally need a "linked Cashout account" lookup that
// doesn't exist anywhere yet).
type RuleSection =
  | 'cashout_day' | 'cashout_extended' | 'cashout_247'
  | 'cashout_sh_day' | 'cashout_sh_early_extended' | 'cashout_sh_extended' | 'cashout_sh_247'
  | 'sendmoney_247' | 'sendmoney_bd'
  | 'sendmoney_sh_247' | 'sendmoney_sh_day';

type RuleRow = {
  section: RuleSection;
  metric: string;
  operator: Operator;
  value1: number;
  value2: number | null;
  queueResult: string;
  enabled: boolean;
  updatedBy: string;
  updatedAt: string;
};

type BundleField = {
  field: string;
  value: string;
  updatedBy: string;
  updatedAt: string;
};


const OPERATORS: Operator[] = ['Greater Than', 'Greater Than or Equal', 'Less Than', 'Less Than or Equal', 'Between', 'Equal'];

const SECTION_META: Record<RuleSection, { emoji: string; title: string; description: string }> = {
  // Real, live sections — no longer rendered (see RuleSectionCard usage
  // below), kept here only so SECTION_META still satisfies
  // Record<RuleSection, ...> for every value in the type.
  cashout_day: { emoji: '☀️', title: 'Day Configuration', description: '' },
  cashout_extended: { emoji: '🌇', title: 'Extended Configuration', description: '' },
  cashout_247: { emoji: '🌙', title: '24/7 Configuration', description: '' },
  cashout_sh_day: {
    emoji: '☀️',
    title: 'Day Configuration',
    description: '',
  },
  cashout_sh_early_extended: {
    emoji: '🌅',
    title: 'Early Extended Configuration',
    description: '',
  },
  cashout_sh_extended: {
    emoji: '🌇',
    title: 'Extended Configuration',
    description: '',
  },
  cashout_sh_247: {
    emoji: '🌙',
    title: '24/7 Configuration',
    description: '',
  },
  // Real, live sections — no longer rendered, kept only for type
  // completeness (same reasoning as the Cashout ones above).
  sendmoney_247: { emoji: '🌙', title: '24/7 Configuration', description: '' },
  sendmoney_bd: { emoji: '🏷️', title: 'BD Limit', description: '' },
  sendmoney_sh_247: {
    emoji: '🌙',
    title: '24/7',
    description: '',
  },
  sendmoney_sh_day: {
    emoji: '☀️',
    title: 'Day',
    description: '',
  },
};

// "July 22, 2026 10:42 AM" — same Manila-anchored format convention as
// app/wallet-status/page.tsx's formatRemarkTimestamp.
function formatTimestamp(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('month')} ${get('day')}, ${get('year')} ${get('hour')}:${get('minute')} ${get('dayPeriod')}`;
}

function rowIsDirty(saved: RuleRow, draft: RuleRow): boolean {
  return saved.operator !== draft.operator || saved.value1 !== draft.value1 || saved.value2 !== draft.value2 || saved.queueResult !== draft.queueResult || saved.enabled !== draft.enabled;
}

const INPUT_CLASS = 'h-8 w-full rounded-md border border-border bg-white px-2 text-[12px] text-foreground outline-none focus:border-[var(--ui-accent)] dark:bg-[#0A0C11]';

// Every card (Day, Early Extended, Extended, 24/7, Bundle DP Only, …) has its
// OWN Edit: its toggles and Cancel/Save only show while that card is being
// edited, and Save stores every change inside that card at once.
type CardKey = RuleSection | 'bundle_dp' | 'bundle_wd' | 'bundle_config';

const BUNDLE_METRIC = 'Cashout Account Balance';
const isSendMoneySection = (s: RuleSection) => s === 'sendmoney_sh_247' || s === 'sendmoney_sh_day';

// Rule rows a card owns — decided from the SAVED rows, so editing a row's
// operator in a draft can never move it to another card mid-edit.
function cardRuleIndices(key: CardKey, rules: RuleRow[]): number[] {
  if (key === 'bundle_config') return [];
  return rules
    .map((_, i) => i)
    .filter((i) => {
      const r = rules[i];
      if (key === 'bundle_dp' || key === 'bundle_wd') {
        return isSendMoneySection(r.section) && r.metric === BUNDLE_METRIC && r.operator === (key === 'bundle_dp' ? 'Less Than' : 'Greater Than');
      }
      if (r.section !== key) return false;
      return !(isSendMoneySection(r.section) && r.metric === BUNDLE_METRIC);
    });
}

// Same checks the update-rule route makes, run before Save so a bad value
// is shown on the card instead of failing on the server. Only changed,
// enabled rows are checked (an Off rule may hold a placeholder).
function cardValidationError(indices: number[], drafts: RuleRow[], rules: RuleRow[]): string | null {
  for (const i of indices) {
    const d = drafts[i];
    if (!d.enabled || !rowIsDirty(rules[i], d)) continue;
    if (!Number.isFinite(d.value1)) return `${d.metric}: enter a number.`;
    if (!d.queueResult.trim()) return `${d.metric}: Queue result is required.`;
    if (d.operator === 'Between' && (d.value2 === null || !Number.isFinite(d.value2) || d.value2 <= d.value1)) {
      return `${d.metric}: the second value must be greater than the first.`;
    }
  }
  return null;
}

type CardEdit = {
  editing: boolean;
  saving: boolean;
  canSave: boolean;
  err: string | null;
  onEdit: () => void;
  onCancel: () => void;
  onSave: () => void;
};

// Rule on/off switch — only rendered while its card is in Edit mode. Sized
// to sit on the same line as the h-8 inputs.
function RuleSwitch({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={on ? 'On — click to turn off' : 'Off — click to turn on'}
      onClick={onToggle}
      className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors duration-200 ease hover:brightness-95 ${on ? 'bg-[#5B5CEB]' : 'bg-[#D1D5DB] dark:bg-[#3a3a3d]'}`}
    >
      <span
        className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.2)] transition-transform duration-200 ease ${on ? 'translate-x-5' : 'translate-x-0'}`}
      />
    </button>
  );
}

function OnOffPill({ on }: { on: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${
        on
          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'
          : 'border-border bg-muted/40 text-muted-foreground'
      }`}
    >
      {on ? 'On' : 'Off'}
    </span>
  );
}

// Right-end slot of a rule line: the switch while editing, otherwise an
// "Off" tag for a rule that's off. Fixed width so every line's fields stay
// aligned whether or not it shows anything.
function ToggleSlot({ editing, on, onToggle, label }: { editing: boolean; on: boolean; onToggle: () => void; label: string }) {
  return (
    <div className="flex w-11 shrink-0 justify-end">
      {editing ? <RuleSwitch on={on} onToggle={onToggle} label={label} /> : !on && <OnOffPill on={false} />}
    </div>
  );
}

function CardShell({ emoji, title, description, edit, children }: { emoji: string; title: string; description?: string; edit: CardEdit; children: React.ReactNode }) {
  return (
    <div
      className={`mb-6 rounded-xl border bg-white p-5 transition-colors dark:bg-[#12151D] ${
        edit.editing ? 'border-[#C7D2FE] ring-1 ring-[#C7D2FE] dark:border-[#3A3F6B] dark:ring-[#3A3F6B]' : 'border-border'
      }`}
    >
      <div className={`${description ? 'mb-1' : 'mb-4'} flex flex-wrap items-center justify-between gap-3`}>
        <div className="flex items-center gap-2 text-[15px] font-semibold text-foreground">
          <span>{emoji}</span> {title}
        </div>
        <EditBar {...edit} />
      </div>
      {description && <p className="mb-4 text-[12px] text-muted-foreground">{description}</p>}
      {children}
    </div>
  );
}

// One rule line: metric | operator | value (| and | value2) | queue result | toggle.
function RuleLine({ index, d, saved, editing, metricSpan, onChangeRow }: {
  index: number;
  d: RuleRow;
  saved: RuleRow;
  editing: boolean;
  metricSpan: 'col-span-2' | 'col-span-3';
  onChangeRow: (index: number, patch: Partial<RuleRow>) => void;
}) {
  const isBetween = d.operator === 'Between';
  const locked = !editing || !d.enabled;
  const lockClass = editing ? 'disabled:cursor-not-allowed' : 'disabled:cursor-default';
  const restSpan = metricSpan === 'col-span-3' ? (isBetween ? 'col-span-1' : 'col-span-4') : isBetween ? 'col-span-2' : 'col-span-5';
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex items-center gap-3">
        <div className={`grid min-w-0 flex-1 grid-cols-12 items-center gap-2 transition-opacity duration-150 ease-out ${d.enabled ? '' : 'opacity-50'}`}>
          <div className={`${metricSpan} text-[12px] font-medium text-foreground`}>{d.metric}</div>
          <select
            value={d.operator}
            onChange={(e) => onChangeRow(index, { operator: e.target.value as Operator })}
            disabled={locked}
            className={`${INPUT_CLASS} col-span-3 ${lockClass}`}
          >
            {OPERATORS.map((op) => <option key={op} value={op}>{op}</option>)}
          </select>
          <input
            type="number"
            value={d.value1}
            onChange={(e) => onChangeRow(index, { value1: Number(e.target.value) })}
            disabled={locked}
            className={`${INPUT_CLASS} col-span-2 tabular-nums ${lockClass}`}
          />
          {isBetween && (
            <>
              <span className="col-span-1 text-center text-[11px] text-muted-foreground">and</span>
              <input
                type="number"
                value={d.value2 ?? 0}
                onChange={(e) => onChangeRow(index, { value2: Number(e.target.value) })}
                disabled={locked}
                className={`${INPUT_CLASS} col-span-2 tabular-nums ${lockClass}`}
              />
            </>
          )}
          <input
            type="text"
            value={d.queueResult}
            onChange={(e) => onChangeRow(index, { queueResult: e.target.value })}
            placeholder="Queue result…"
            title={d.queueResult}
            disabled={locked}
            className={`${INPUT_CLASS} ${restSpan} ${lockClass}`}
          />
        </div>
        <ToggleSlot editing={editing} on={d.enabled} onToggle={() => onChangeRow(index, { enabled: !d.enabled })} label={`${d.metric} on/off`} />
      </div>
      {/* Per-row so it's clear exactly which rule was last touched. */}
      <p className="mt-2 text-[10px] text-muted-foreground">
        {saved.updatedAt ? `Last updated ${formatTimestamp(saved.updatedAt)} by ${saved.updatedBy}` : 'Never updated'}
      </p>
    </div>
  );
}

function RuleSectionCard({ section, rules, drafts, edit, onChangeRow }: {
  section: RuleSection;
  rules: RuleRow[];
  drafts: RuleRow[];
  edit: CardEdit;
  onChangeRow: (index: number, patch: Partial<RuleRow>) => void;
}) {
  const meta = SECTION_META[section];
  return (
    <CardShell emoji={meta.emoji} title={meta.title} description={meta.description || undefined} edit={edit}>
      <div className="space-y-2.5">
        {cardRuleIndices(section, rules).map((i) => (
          <RuleLine key={i} index={i} d={drafts[i]} saved={rules[i]} editing={edit.editing} metricSpan="col-span-2" onChangeRow={onChangeRow} />
        ))}
      </div>
    </CardShell>
  );
}

// Bundle DP Only / WD Only: one line per schedule (24/7 + Day), each with a
// schedule badge so it's identifiable outside its schedule's own card.
function BundleTypeCard({ cardKey, title, rules, drafts, edit, onChangeRow }: {
  cardKey: 'bundle_dp' | 'bundle_wd';
  title: string;
  rules: RuleRow[];
  drafts: RuleRow[];
  edit: CardEdit;
  onChangeRow: (index: number, patch: Partial<RuleRow>) => void;
}) {
  const order: RuleSection[] = ['sendmoney_sh_247', 'sendmoney_sh_day'];
  const indices = cardRuleIndices(cardKey, rules).sort((a, b) => order.indexOf(rules[a].section) - order.indexOf(rules[b].section));
  return (
    <CardShell
      emoji="📦"
      title={title}
      description="SH Send Money — determined by the linked Cashout account's balance, not this account's own SDP/Discrepancy/Company Balance."
      edit={edit}
    >
      <div className="space-y-2.5">
        {indices.map((i) => {
          const label = rules[i].section === 'sendmoney_sh_247' ? '24/7' : 'Day';
          return (
            <div key={i}>
              <span className="mb-1.5 inline-flex items-center rounded-full border border-[#5B5CEB]/30 bg-[#5B5CEB]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#5B5CEB] dark:border-[#5B5CEB]/40 dark:bg-[#5B5CEB]/15">
                {label === '24/7' ? '🌙' : '☀️'} {label}
              </span>
              <RuleLine index={i} d={drafts[i]} saved={rules[i]} editing={edit.editing} metricSpan="col-span-3" onChangeRow={onChangeRow} />
            </div>
          );
        })}
      </div>
    </CardShell>
  );
}

function BundleSectionCard({ saved, drafts, edit, onChangeField }: {
  saved: BundleField[];
  drafts: BundleField[];
  edit: CardEdit;
  onChangeField: (index: number, value: string) => void;
}) {
  return (
    <CardShell emoji="📦" title="Bundle Configuration" description="Future configurable values may be added here." edit={edit}>
      <div className="space-y-2.5">
        {drafts.map((f, i) => {
          const isToggle = f.field === 'Bundle Enabled' || f.field === 'Auto Grouping';
          const savedField = saved[i];
          const on = f.value === 'true';
          return (
            <div key={i} className="rounded-lg border border-border p-3">
              <div className="flex min-h-[32px] items-center justify-between gap-3">
                <span className="text-[12px] font-medium text-foreground">{f.field}</span>
                {isToggle ? (
                  edit.editing ? <RuleSwitch on={on} onToggle={() => onChangeField(i, on ? 'false' : 'true')} label={`${f.field} on/off`} /> : <OnOffPill on={on} />
                ) : (
                  <input
                    type="text"
                    value={f.value}
                    onChange={(e) => onChangeField(i, e.target.value)}
                    disabled={!edit.editing}
                    className={`${INPUT_CLASS} max-w-[220px] disabled:cursor-default`}
                  />
                )}
              </div>
              <p className="mt-2 text-[10px] text-muted-foreground">
                {savedField?.updatedAt ? `Last updated ${formatTimestamp(savedField.updatedAt)} by ${savedField.updatedBy}` : 'Never updated'}
              </p>
            </div>
          );
        })}
      </div>
    </CardShell>
  );
}

// Static — no threshold editing, no backend row, no Save/Cancel. Per
// explicit instruction: these just exist as a fixed reference list
// alongside the real schedule configs (Cashout's own Wallet With Issue,
// and Send Money's DC Account / Wallet with Issue "Special Groups").
function StaticGroupsCard({ emoji, title, rows }: { emoji: string; title: string; rows: string[] }) {
  return (
    <div className="mb-6 rounded-xl border border-border bg-white p-5 dark:bg-[#12151D]">
      <div className="mb-1 flex items-center gap-2 text-[15px] font-semibold text-foreground">
        <span>{emoji}</span> {title}
      </div>
      <p className="mb-4 text-[12px] text-muted-foreground">Static reference — no threshold editing required.</p>
      <div className="space-y-2.5">
        {rows.map((label) => (
          <div key={label} className="rounded-lg border border-border p-3 text-[12px] font-medium text-foreground">
            {label}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const [tab, setTab] = useState<'transfer-queue' | 'discrepancy-tg' | 'unreconciled-tg' | 'agent-app'>('transfer-queue');
  // The Discrepancy TG tab needs settings.manage, both here (visibility) and
  // server-side (the route itself 403s without it regardless of this).
  const canManageSettings = useCan('settings.manage');

  const [rules, setRules] = useState<RuleRow[]>([]);
  const [drafts, setDrafts] = useState<RuleRow[]>([]);
  const [bundle, setBundle] = useState<BundleField[]>([]);
  const [bundleDraft, setBundleDraft] = useState<BundleField[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ClassifiedError | null>(null);
  // One Edit per card (keyed by CardKey); several cards may be open at once.
  const [editing, setEditing] = useState<Partial<Record<CardKey, boolean>>>({});
  const [savingCard, setSavingCard] = useState<CardKey | null>(null);
  const [saveErr, setSaveErr] = useState<Partial<Record<CardKey, string | null>>>({});
  const [toast, setToast] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch(`/api/configurations/transfer-queue-settings?t=${Date.now()}`);
      await assertAllOk([res]);
      const data: { rules: RuleRow[]; bundle: BundleField[] } = await res.json();
      setRules(data.rules);
      setDrafts(data.rules);
      setBundle(data.bundle);
      setBundleDraft(data.bundle);
      // A reload replaces every draft, so no card is left in Edit mode.
      setEditing({});
      setSaveErr({});
    } catch (err) {
      setError(classifyFetchError(err instanceof Error ? err.message : String(err)));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(timer);
  }, [toast]);

  const updateDraftRow = useCallback((index: number, patch: Partial<RuleRow>) => {
    setDrafts((current) => current.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }, []);

  const updateBundleField = useCallback((index: number, value: string) => {
    setBundleDraft((current) => current.map((f, i) => (i === index ? { ...f, value } : f)));
  }, []);

  const dirtyRuleIndices = (key: CardKey) => cardRuleIndices(key, rules).filter((i) => rowIsDirty(rules[i], drafts[i]));
  const dirtyBundleIndices = (key: CardKey) =>
    key === 'bundle_config' ? bundleDraft.map((_, i) => i).filter((i) => bundleDraft[i].value !== bundle[i]?.value) : [];

  const setCardErr = (key: CardKey, msg: string | null) => setSaveErr((e) => ({ ...e, [key]: msg }));
  const setCardEditing = (key: CardKey, on: boolean) => setEditing((e) => ({ ...e, [key]: on }));

  // Cancel drops every unsaved change inside that card only.
  const cancelEdit = (key: CardKey) => {
    const owned = new Set(cardRuleIndices(key, rules));
    setDrafts((current) => current.map((r, i) => (owned.has(i) ? rules[i] : r)));
    if (key === 'bundle_config') setBundleDraft(bundle);
    setCardErr(key, null);
    setCardEditing(key, false);
  };

  // Save sends only what changed in the card. Whatever the server accepted
  // is kept; on any failure the card stays in Edit with the error shown.
  const saveCard = async (key: CardKey) => {
    const ruleIdx = dirtyRuleIndices(key);
    const bundleIdx = dirtyBundleIndices(key);
    if (ruleIdx.length === 0 && bundleIdx.length === 0) {
      setCardEditing(key, false);
      return;
    }

    const post = async (url: string, body: unknown) => {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Save failed');
      return data as { updatedBy: string; updatedAt: string };
    };

    setSavingCard(key);
    setCardErr(key, null);
    try {
      const [ruleResults, bundleResults] = await Promise.all([
        Promise.allSettled(ruleIdx.map((i) => {
          const d = drafts[i];
          return post('/api/configurations/transfer-queue-settings/update-rule', { index: i, operator: d.operator, value1: d.value1, value2: d.value2, queueResult: d.queueResult, enabled: d.enabled });
        })),
        Promise.allSettled(bundleIdx.map((i) => post('/api/configurations/transfer-queue-settings/update-bundle', { index: i, value: bundleDraft[i].value }))),
      ]);

      const savedRules = new Map<number, { updatedBy: string; updatedAt: string }>();
      ruleResults.forEach((r, k) => { if (r.status === 'fulfilled') savedRules.set(ruleIdx[k], r.value); });
      const savedBundle = new Map<number, { updatedBy: string; updatedAt: string }>();
      bundleResults.forEach((r, k) => { if (r.status === 'fulfilled') savedBundle.set(bundleIdx[k], r.value); });

      setRules((current) => current.map((r, i) => { const m = savedRules.get(i); return m ? { ...drafts[i], ...m } : r; }));
      setDrafts((current) => current.map((r, i) => { const m = savedRules.get(i); return m ? { ...r, ...m } : r; }));
      setBundle((current) => current.map((f, i) => { const m = savedBundle.get(i); return m ? { ...bundleDraft[i], ...m } : f; }));
      setBundleDraft((current) => current.map((f, i) => { const m = savedBundle.get(i); return m ? { ...f, ...m } : f; }));

      const failed = [...ruleResults, ...bundleResults].find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (failed) {
        const msg = failed.reason instanceof Error ? failed.reason.message : 'Save failed';
        setCardErr(key, savedRules.size + savedBundle.size > 0 ? `Some changes were not saved: ${msg}` : msg);
        return;
      }
      setCardEditing(key, false);
      setToast('Configuration saved successfully.');
    } finally {
      setSavingCard(null);
    }
  };

  const cardEdit = (key: CardKey): CardEdit => {
    const validation = cardValidationError(cardRuleIndices(key, rules), drafts, rules);
    return {
      editing: !!editing[key],
      saving: savingCard === key,
      canSave: !validation && (dirtyRuleIndices(key).length > 0 || dirtyBundleIndices(key).length > 0),
      err: validation ?? saveErr[key] ?? null,
      onEdit: () => {
        setCardErr(key, null);
        setCardEditing(key, true);
      },
      onCancel: () => cancelEdit(key),
      onSave: () => void saveCard(key),
    };
  };

  return (
    <div className="min-h-screen w-full bg-background font-[Inter,sans-serif] text-foreground transition-colors duration-300 dark:bg-[#0A0C11]">
      {toast && (
        <div className="fixed right-5 top-5 z-[100] flex items-center gap-2 rounded-lg border border-emerald-200 bg-white px-3.5 py-2.5 text-[12px] font-medium text-foreground shadow-lg dark:border-emerald-900/50 dark:bg-[#12151D]">
          <Check size={15} className="shrink-0 text-emerald-500" />
          {toast}
        </div>
      )}

      {/* Switched from PageHeader (floating pill) to SettlementHeader (flush
          bar, Daily Txn Entry's own header style/placement/dark palette),
          per explicit instruction — this page has no Cashout/Send Money
          counterpart route, so SettlementHeader's switcher row simply never
          renders (same as any other non-switch page using it). The
          description text PageHeader used to show has no equivalent slot
          on SettlementHeader; it's dropped rather than force-fit somewhere
          that would look bolted-on — the page's own copy below the header
          already explains each section. */}
      <SettlementHeader
        icon={SlidersHorizontal}
        title="SETTINGS"
        isRefreshing={tab === 'transfer-queue' && loading}
        onRefresh={fetchData}
      />

      {/* pt-24 was specifically to clear PageHeader's floating pill — no
          longer needed now that SettlementHeader is a flush, non-floating
          bar (own border-b, own spacing) sitting directly above this. */}
      <main className="mx-auto max-w-4xl px-4 pb-10 pt-6 md:px-8">
        {/* Left-aligned pill tabs, same component/style as Daily Transaction
            Entry's own tab row. Discrepancy TG is admin-only — the tab
            button itself is hidden from non-admins (the route 403s them
            too, so this is a visibility convenience, not the real gate). */}
        <div className="mb-5 flex items-center gap-2">
          {SETTINGS_TABS.filter((t) => (t.key !== 'discrepancy-tg' && t.key !== 'agent-app') || canManageSettings).map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`rounded-[8px] border px-3.5 py-1.5 text-[12px] transition-colors ${
                tab === t.key
                  ? 'border-[#C7D2FE] bg-[#EEF2FF] font-medium text-[#4F46E5] dark:border-[#3A3F6B] dark:bg-[#1E2140] dark:text-[#A5B4FC]'
                  : 'border-[#DEE1E8] bg-white font-normal text-muted-foreground hover:bg-[#F1F2F5] dark:border-[#262B38] dark:bg-[#12151D] dark:hover:bg-[#1A1E29]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'transfer-queue' ? (
          <>

            {error && <ConnectionErrorState error={error} onRetry={fetchData} />}

            {!error && loading && (
              <div className="flex items-center justify-center py-16 text-[13px] text-muted-foreground">
                <Loader2 size={18} className="mr-2 animate-spin" /> Loading configuration…
              </div>
            )}

            {!error && !loading && (
              <>
                <p className="mb-3 text-[13px] font-bold text-foreground">🟣 CASHOUT — SSP Transfer Queue Configuration (SH)</p>
                <RuleSectionCard section="cashout_sh_day" rules={rules} drafts={drafts} edit={cardEdit('cashout_sh_day')} onChangeRow={updateDraftRow} />
                <RuleSectionCard section="cashout_sh_early_extended" rules={rules} drafts={drafts} edit={cardEdit('cashout_sh_early_extended')} onChangeRow={updateDraftRow} />
                <RuleSectionCard section="cashout_sh_extended" rules={rules} drafts={drafts} edit={cardEdit('cashout_sh_extended')} onChangeRow={updateDraftRow} />
                <RuleSectionCard section="cashout_sh_247" rules={rules} drafts={drafts} edit={cardEdit('cashout_sh_247')} onChangeRow={updateDraftRow} />
                <StaticGroupsCard emoji="⚠️" title="Wallet With Issue" rows={['SH Wallet with Issue', 'SH DC Account']} />

                <p className="mb-3 mt-8 text-[13px] font-bold text-foreground">🟢 SEND MONEY — SSP Transfer Queue Configuration (SH)</p>
                <RuleSectionCard section="sendmoney_sh_247" rules={rules} drafts={drafts} edit={cardEdit('sendmoney_sh_247')} onChangeRow={updateDraftRow} />
                <RuleSectionCard section="sendmoney_sh_day" rules={rules} drafts={drafts} edit={cardEdit('sendmoney_sh_day')} onChangeRow={updateDraftRow} />
                <BundleTypeCard cardKey="bundle_dp" title="Bundle DP Only" rules={rules} drafts={drafts} edit={cardEdit('bundle_dp')} onChangeRow={updateDraftRow} />
                <BundleTypeCard cardKey="bundle_wd" title="Bundle WD Only" rules={rules} drafts={drafts} edit={cardEdit('bundle_wd')} onChangeRow={updateDraftRow} />
                <StaticGroupsCard emoji="⚠️" title="Special Groups" rows={['SH - DC Account', 'SH - Wallet with Issue']} />
                <BundleSectionCard saved={bundle} drafts={bundleDraft} edit={cardEdit('bundle_config')} onChangeField={updateBundleField} />
              </>
            )}
          </>
        ) : tab === 'discrepancy-tg' ? (
          <DiscrepancyTgTab />
        ) : tab === 'unreconciled-tg' ? (
          <UnreconciledTgTab />
        ) : (
          <>
            <AgentAppTab />
            <MissingTimerSection />
          </>
        )}
      </main>
    </div>
  );
}
