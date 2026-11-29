'use client';

// Send Money Balance page upload — "What is this file?" with 4 choices. Shown
// at the top of both upload wizards (BalanceLimitUploadModal for Balance
// Limit + Manage Accounts, BulkImportModal's balance-totals variant for DP/WD) so switching
// choice swaps the wizard underneath. Same card look as the Estimated
// Balance DP/WD picker (BulkImportModal). Nothing is preselected: a file
// can't be chosen until one is picked.
export type BalanceUploadKind = 'balancelimit' | 'dp' | 'wd' | 'accounts';

const OPTIONS: { kind: BalanceUploadKind; label: string }[] = [
  { kind: 'balancelimit', label: 'Balance Limit' },
  { kind: 'dp', label: 'Deposit (DP)' },
  { kind: 'wd', label: 'Withdrawal (WD)' },
  { kind: 'accounts', label: 'Manage Acc' },
];

export default function BalanceUploadKindPicker({ value, onChange }: { value: BalanceUploadKind | null; onChange: (kind: BalanceUploadKind) => void }) {
  return (
    <div className="mb-3.5">
      <p className="mb-1.5 text-[11px] font-semibold text-muted-foreground">What is this file? <span className="text-rose-600 dark:text-rose-400">*</span></p>
      <div role="radiogroup" aria-label="Upload file type" className="grid grid-cols-4 gap-2">
        {OPTIONS.map(({ kind, label }) => {
          const selected = value === kind;
          return (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(kind)}
              className={`rounded-[12px] border px-2.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-accent)] ${
                selected ? 'border-[color:var(--ui-accent)] bg-[color:var(--ui-accent-soft)]' : 'border-border bg-muted/20 hover:border-muted-foreground/40'
              }`}
            >
              <p className="whitespace-nowrap text-[12px] font-bold text-foreground">{label}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
}
