'use client';

// Send Money Balance page upload — "What is this file?" with 3 choices. Shown
// at the top of both upload wizards (BalanceLimitUploadModal for Balance
// Limit, BulkImportModal's balance-totals variant for DP/WD) so switching
// choice swaps the wizard underneath. Same card look as the Estimated
// Balance DP/WD picker (BulkImportModal). Nothing is preselected: a file
// can't be chosen until one is picked.
export type BalanceUploadKind = 'balancelimit' | 'dp' | 'wd';

const OPTIONS: { kind: BalanceUploadKind; label: string; hint: string }[] = [
  { kind: 'balancelimit', label: 'Balance Limit', hint: 'Balance, Login, Status' },
  { kind: 'dp', label: 'Deposit (DP)', hint: 'Export Deposit → Total DP' },
  { kind: 'wd', label: 'Withdrawal (WD)', hint: 'Export Payout → Total WD' },
];

export default function BalanceUploadKindPicker({ value, onChange }: { value: BalanceUploadKind | null; onChange: (kind: BalanceUploadKind) => void }) {
  return (
    <div className="mb-3.5">
      <p className="mb-1.5 text-[11px] font-semibold text-muted-foreground">What is this file? <span className="text-rose-600 dark:text-rose-400">*</span></p>
      <div role="radiogroup" aria-label="Upload file type" className="grid grid-cols-3 gap-2">
        {OPTIONS.map(({ kind, label, hint }) => {
          const selected = value === kind;
          return (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(kind)}
              className={`rounded-[12px] border px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-accent)] ${
                selected ? 'border-[color:var(--ui-accent)] bg-[color:var(--ui-accent-soft)]' : 'border-border bg-muted/20 hover:border-muted-foreground/40'
              }`}
            >
              <p className="text-[12.5px] font-bold text-foreground">{label}</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
}
