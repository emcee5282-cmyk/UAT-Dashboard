'use client';

import { Loader2, Pencil } from 'lucide-react';

// Shared Edit → Cancel / Save bar for Settings containers. A container is
// read-only until Edit; its toggles and Save only appear while editing.
const btn =
  'inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-3.5 py-1.5 text-[12px] font-medium text-foreground hover:bg-muted/30 disabled:opacity-50 dark:bg-[#12151D]';
const btnPrimary =
  'inline-flex items-center gap-1.5 rounded-lg bg-[#4F46E5] px-3.5 py-1.5 text-[12px] font-semibold text-white hover:bg-[#4338CA] disabled:cursor-not-allowed disabled:opacity-50';

export default function EditBar({
  editing,
  saving,
  canSave,
  err,
  onEdit,
  onCancel,
  onSave,
}: {
  editing: boolean;
  saving: boolean;
  canSave: boolean;
  err?: string | null;
  onEdit: () => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  if (!editing)
    return (
      <button type="button" onClick={onEdit} className={btn}>
        <Pencil size={12} strokeWidth={2.25} />
        Edit
      </button>
    );
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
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
