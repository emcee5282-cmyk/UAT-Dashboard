'use client';

// Users & Roles → Add / Edit user → role Agent (sub agent): pick one or more
// families of the chosen Parent leader. Options come from
// GET /api/admin/users/families?leaderId= (the leader's active shops grouped
// by app/lib/shopFamily.ts). The server re-checks every family on save.
import { useEffect, useMemo, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { inputClass } from './dialogs';

type Family = { family: string; shops: number };

export default function FamilyPicker({
  leaderId,
  value,
  onChange,
  error,
}: {
  leaderId: number | null;
  value: string[];
  onChange: (v: string[]) => void;
  error?: boolean;
}) {
  const [data, setData] = useState<{ leaderId: number; items: Family[] } | { leaderId: number; failed: true } | null>(null);
  const [q, setQ] = useState('');

  useEffect(() => {
    if (!leaderId) return;
    const ctrl = new AbortController();
    fetch(`/api/admin/users/families?leaderId=${leaderId}`, { cache: 'no-store', signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j: { families: Family[] }) => setData({ leaderId, items: j.families }))
      .catch(() => {
        if (!ctrl.signal.aborted) setData({ leaderId, failed: true });
      });
    return () => ctrl.abort();
  }, [leaderId]);

  const current = data && data.leaderId === leaderId ? data : null;
  const items = current && 'items' in current ? current.items : null;
  const shown = useMemo(() => {
    const qq = q.trim().toUpperCase();
    return (items ?? []).filter((f) => !qq || f.family.includes(qq));
  }, [items, q]);
  const picked = new Set(value);
  const toggle = (f: string) => onChange(picked.has(f) ? value.filter((v) => v !== f) : [...value, f].sort());

  if (!leaderId) return <p className="text-[12px] text-muted-foreground">Pick the parent leader first.</p>;

  return (
    <div className={`rounded-[10px] border ${error ? 'border-rose-400' : 'border-border'} bg-white p-2 dark:bg-[#1c1c22]`}>
      {value.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {value.map((f) => (
            <span key={f} className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11.5px] font-medium text-foreground">
              {f}
              <button type="button" aria-label={`Remove ${f}`} onClick={() => toggle(f)} className="rounded text-muted-foreground hover:text-foreground">
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search family" aria-label="Search family" className={inputClass} />
      <div className="mt-1.5 max-h-44 overflow-y-auto" role="group" aria-label="Families">
        {current && 'failed' in current ? (
          <p className="px-1 py-2 text-[12px] text-rose-600">Could not load this leader&apos;s families.</p>
        ) : !items ? (
          <p className="flex items-center gap-1.5 px-1 py-2 text-[12px] text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading families…
          </p>
        ) : shown.length === 0 ? (
          <p className="px-1 py-2 text-[12px] text-muted-foreground">{items.length ? 'No family matches.' : 'This leader has no shops yet.'}</p>
        ) : (
          shown.map((f) => (
            <label key={f.family} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1.5 text-[12.5px] text-foreground hover:bg-muted/40">
              <input type="checkbox" checked={picked.has(f.family)} onChange={() => toggle(f.family)} className="h-3.5 w-3.5 accent-[var(--product-accent)]" />
              <span className="flex-1 font-medium">{f.family}</span>
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {f.shops} shop{f.shops === 1 ? '' : 's'}
              </span>
            </label>
          ))
        )}
      </div>
    </div>
  );
}
