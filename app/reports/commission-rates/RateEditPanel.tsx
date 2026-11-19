'use client';

// REPORT → Commission Rates — the Edit modal (compact layout). Every action
// posts to /api/v2/commission-rates, which only ever inserts rows
// (append-only). Agent rate inputs start with the row's OWN rate, or blank
// when it follows the level above (what would apply shows as the
// placeholder), so saving only a TL rate never pins a leader's agent rate.
// A blank wallet uses this row's all-wallet rate.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { MODAL_OVERLAY_CLASS } from '@/app/components/modalTheme';
import { ChevronDown, Clock, RotateCcw, X } from 'lucide-react';
import {
  WALLETS,
  fmtDay,
  fmtManilaTime,
  fmtRate,
  resolveFrom,
  resolveTlRate,
  walletLabel,
  type RateBook,
  type RateLevel,
  type WalletCode,
} from '@/app/lib/commissionRates';
import { nodePath, type Line, type RateNode } from './rateUi';

const toInput = (v: number | null | undefined) => (v == null ? '' : String(v));
const num = (s: string) => (s.trim() === '' || !Number.isFinite(Number(s)) ? null : Number(s));
type Pair = { dp: string; wd: string };

const FONT = { fontFamily: 'var(--font-manrope), ui-sans-serif, system-ui, sans-serif' };
const GROTESK = 'font-[family-name:var(--font-space-grotesk)]';
const CARD = 'relative flex w-full flex-col overflow-hidden rounded-[14px] bg-white text-[12px] text-foreground shadow-[0_24px_60px_-12px_rgba(15,18,34,0.35),0_0_0_1px_rgba(15,18,34,0.06)] dark:bg-[#16161d] dark:shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7),0_0_0_1px_rgba(255,255,255,0.06)]';
const LINE = 'border-[#E6E8EE] dark:border-[#262B38]';
const SOFT = 'bg-[#F6F7FA] dark:bg-[#1A1E29]';
const LABEL = 'text-[10.5px] font-bold uppercase tracking-[0.07em] text-[#9AA0AD]';
const BTN = 'h-[34px] rounded-[9px] px-4 text-[13px] font-semibold transition-colors';
const GHOST = `${BTN} bg-white text-foreground shadow-[inset_0_0_0_1px_#E6E8EE] hover:bg-[#F6F7FA] dark:bg-transparent dark:shadow-[inset_0_0_0_1px_#262B38] dark:hover:bg-[#1A1E29]`;
// "Nov 11, 5:34 PM" (Manila)
const shortStamp = (at: string) =>
  `${new Date(at).toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' })}, ${fmtManilaTime(at)}`;

// Right-aligned rate box with a "%" suffix.
function PctInput({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  return (
    <div className="relative">
      <input
        type="number"
        step="0.01"
        min="0"
        inputMode="decimal"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`h-8 w-full rounded-[8px] border ${LINE} bg-white pl-2.5 pr-6 text-right text-[13px] font-medium text-foreground outline-none ${GROTESK} placeholder:text-[#C0C4CE] focus:border-[var(--ui-accent)] focus:ring-[3px] focus:ring-[var(--ui-accent)]/15 dark:bg-[#12151D] dark:placeholder:text-[#4B5163] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`}
      />
      <span className="pointer-events-none absolute right-[9px] top-1/2 -translate-y-1/2 text-[12px] text-[#9AA0AD]">%</span>
    </div>
  );
}

export default function RateEditPanel({
  line,
  node: n,
  book,
  today,
  onClose,
  fontClassName,
  onSaved,
}: {
  line: Line;
  node: RateNode;
  book: RateBook;
  today: string;
  onClose: () => void;
  onSaved: () => void;
  fontClassName: string; // the page's font variables (the modal is portaled out of the page)
}) {
  // Close with the shared modal's 120ms out-animation; Esc closes too.
  const [closing, setClosing] = useState(false);
  const close = () => {
    if (closing) return;
    setClosing(true);
    setTimeout(onClose, 120);
  };
  // Reset → a second confirmation on top of this modal; Esc closes that first.
  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => {
    if (closing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmReset) {
        setConfirmReset(false);
        return;
      }
      setClosing(true);
      setTimeout(onClose, 120);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [closing, onClose, confirmReset]);

  const isLeader = n.level === 'leader';
  const showMode = isLeader || n.level === 'group';
  const path = nodePath(n);

  const own = book.ownAgent(n.level, n.key, today);
  const ownWallets = book.ownWallets(n.level, n.key, today);
  const tl = isLeader ? resolveTlRate(book, n.key, today) : null;
  // What this row follows without its own rate (one level up; a leader has none).
  const parentLevel: RateLevel | null = n.level === 'shop' ? 'group' : n.level === 'group' ? 'leader' : null;
  const parentRate = parentLevel ? resolveFrom(book, parentLevel, path, today) : null;
  const last = book.lastSaved(n.level, n.key);
  const history = book.history(n.level, n.key);

  const [dp, setDp] = useState(toInput(own?.dpRate));
  const [wd, setWd] = useState(toInput(own?.wdRate));
  const [tlRate, setTlRate] = useState(toInput(tl));
  const [wallets, setWallets] = useState<Record<WalletCode, Pair>>(() => {
    const out = {} as Record<WalletCode, Pair>;
    for (const { code } of WALLETS) {
      const r = book.ownAgent(n.level, n.key, today, code);
      out[code] = { dp: toInput(r?.dpRate), wd: toInput(r?.wdRate) };
    }
    return out;
  });
  const [eff, setEff] = useState(today);
  const [mode, setMode] = useState<'keep' | 'all'>('keep');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  // Placeholders = what applies when the box is left blank.
  const mainDp = num(dp);
  const mainWd = num(wd);
  const walletFallback = (w: WalletCode) => {
    if (mainDp != null && mainWd != null) return { dp: mainDp, wd: mainWd };
    const r = parentLevel ? resolveFrom(book, parentLevel, path, today, w) : null;
    return r ? { dp: r.dp, wd: r.wd } : null;
  };
  const setWallet = (w: WalletCode, k: keyof Pair, v: string) => setWallets((s) => ({ ...s, [w]: { ...s[w], [k]: v } }));

  // Save stays disabled until it would actually insert something — the same
  // comparison the server makes (against the rows in force on the chosen
  // effective date), so it can't be used to spam identical history rows.
  const at = eff || today;
  const same = (a: number | null | undefined, b: number | null) => (a ?? null) === b;
  const hasRate = (r: { dpRate: number | null; wdRate: number | null } | null) => !!r && r.dpRate != null && r.wdRate != null;
  // Any own agent rate below this node (any wallet) from `at` on — what
  // "Apply to everything under it" would clear.
  const ownBelow = (x: RateNode): boolean =>
    x.children.some(
      (c) =>
        [null, ...WALLETS.map((w) => w.code)].some(
          (w) => hasRate(book.rowAt(c.level, c.key, at, w)) || book.scheduled(c.level, c.key, at, w).some(hasRate)
        ) || ownBelow(c)
    );
  const changed = (() => {
    const cur = book.rowAt(n.level, n.key, at);
    if (!same(cur?.dpRate, num(dp)) || !same(cur?.wdRate, num(wd))) return true;
    if (isLeader && !same(cur?.tlRate, num(tlRate))) return true;
    for (const { code } of WALLETS) {
      const r = book.rowAt(n.level, n.key, at, code);
      const d = num(wallets[code].dp);
      const w = num(wallets[code].wd);
      if (d == null && w == null) {
        if (hasRate(r)) return true; // clearing a wallet rate
      } else if (!same(r?.dpRate, d) || !same(r?.wdRate, w)) return true;
    }
    return showMode && mode === 'all' && ownBelow(n);
  })();

  // Success → refresh the table and close the modal; a failure keeps it open
  // with the reason above the buttons.
  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/v2/commission-rates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ line, level: n.level, target: n.key, effectiveFrom: at, note, ...body }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? `Save failed (${res.status})`);
      onSaved();
      setBusy(false);
      setConfirmReset(false);
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
      setConfirmReset(false);
      setBusy(false);
    }
  }

  function save() {
    const pairs: [string, Pair][] = [['agent', { dp, wd }], ...WALLETS.map((w) => [w.label, wallets[w.code]] as [string, Pair])];
    const half = pairs.find(([, p]) => (p.dp.trim() === '') !== (p.wd.trim() === ''));
    if (half) {
      setError(`Enter both the ${half[0]} DP and WD rate, or leave both blank.`);
      return;
    }
    post({ action: 'save', dp, wd, tl: isLeader ? tlRate : undefined, wallets, mode: showMode ? mode : undefined });
  }

  // What Reset would do (same as the server's "remove" — clears this row's own
  // rates, all wallets, from the effective date).
  const canReset = !!own || ownWallets.length > 0;
  const resetCount = (own ? 1 : 0) + ownWallets.length;
  const resetRows = WALLETS.map(({ code, label }) => ({
    label,
    before: resolveFrom(book, n.level, path, at, code),
    after: parentLevel ? resolveFrom(book, parentLevel, path, at, code) : null,
  }));
  const afterAllZero = resetRows.every((r) => !r.after);
  const pct0 = (v: number | null | undefined) => (v == null || v === 0 ? '0%' : fmtRate(v));

  // Only shown when the date isn't today.
  const effNote =
    at > today
      ? { cls: 'text-[#9A4A00] dark:text-[#F5B97A]', text: `Scheduled — current rates stay until ${fmtDay(at)}.` }
      : at < today
        ? { cls: 'text-rose-600 dark:text-rose-400', text: `Backdated — commission from ${fmtDay(at)} to today will be recomputed.` }
        : null;

  if (typeof document === 'undefined') return null;

  const modal = createPortal(
    <div data-product={line} className={`${MODAL_OVERLAY_CLASS(closing)} backdrop-blur-none! ${fontClassName}`} onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Edit commission rate · ${n.name}`}
        onClick={(e) => e.stopPropagation()}
        className={`${CARD} max-h-[calc(100vh-48px)] max-w-[480px] ${closing ? 'dt-modal-card-out' : 'dt-modal-card-in'}`}
        style={FONT}
      >
        {/* Header */}
        <div className={`flex shrink-0 items-center gap-2.5 border-b ${LINE} px-[18px] py-3.5`}>
          <h2 className="min-w-0 truncate text-[15px] font-bold" title={n.name}>
            {n.name}
          </h2>
          {!isLeader && <span className="shrink-0 text-[11px] text-[#9AA0AD]">Leader: {n.leader}</span>}
          <span className="ml-auto shrink-0 text-[11px] text-[#9AA0AD]">{last ? `Modified ${shortStamp(last.createdAt)}` : 'Never modified'}</span>
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className={`ml-2 grid h-[26px] w-[26px] shrink-0 place-items-center rounded-[7px] border ${LINE} bg-white text-[#6B7080] hover:text-foreground dark:bg-transparent`}
          >
            <X size={13} />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-[18px] pb-1 pt-3.5">
          <p className={`${LABEL} mb-1.5`}>Agent rate</p>
          <div className="mb-3.5 grid grid-cols-[1fr_110px_110px] items-center gap-x-2 gap-y-1.5">
            <span />
            <span className="text-center text-[11px] font-semibold text-[#9AA0AD]">DP</span>
            <span className="text-center text-[11px] font-semibold text-[#9AA0AD]">WD</span>

            <span className="text-[13px] font-bold">All wallets</span>
            <PctInput label="All wallets DP rate" value={dp} onChange={setDp} placeholder={parentRate ? String(parentRate.dp) : '—'} />
            <PctInput label="All wallets WD rate" value={wd} onChange={setWd} placeholder={parentRate ? String(parentRate.wd) : '—'} />

            <div className="col-span-3 my-0.5 h-px bg-[#E6E8EE] dark:bg-[#262B38]" />

            {WALLETS.map(({ code, label }) => {
              const fb = walletFallback(code);
              return (
                <div key={code} className="contents">
                  <span className="text-[13px] font-semibold">{label}</span>
                  <PctInput label={`${label} DP rate`} value={wallets[code].dp} onChange={(v) => setWallet(code, 'dp', v)} placeholder={fb ? String(fb.dp) : '—'} />
                  <PctInput label={`${label} WD rate`} value={wallets[code].wd} onChange={(v) => setWallet(code, 'wd', v)} placeholder={fb ? String(fb.wd) : '—'} />
                </div>
              );
            })}
          </div>

          {/* TL comm + Effective from */}
          <div className={`grid ${isLeader ? 'grid-cols-2' : 'grid-cols-1'} gap-2.5 rounded-[10px] border ${LINE} ${SOFT} p-3`}>
            {isLeader && (
              <div>
                <label className="mb-[5px] block text-[12px] font-semibold">
                  TL comm <span className="font-medium text-[#9AA0AD]">· leader only</span>
                </label>
                <PctInput label="TL comm rate" value={tlRate} onChange={setTlRate} placeholder="0.00" />
              </div>
            )}
            <div>
              <label className="mb-[5px] block text-[12px] font-semibold" htmlFor="cr-eff">
                Effective from
              </label>
              <input
                id="cr-eff"
                type="date"
                value={eff}
                onChange={(e) => setEff(e.target.value)}
                className={`h-8 w-full rounded-[8px] border ${LINE} bg-white px-2.5 text-[13px] text-foreground outline-none focus:border-[var(--ui-accent)] focus:ring-[3px] focus:ring-[var(--ui-accent)]/15 dark:bg-[#12151D]`}
              />
            </div>
          </div>
          {effNote && <p className={`mt-1.5 text-[11.5px] ${effNote.cls}`}>{effNote.text}</p>}

          {/* Apply to — leader / group only */}
          {showMode && (
            <div className="mt-3 flex items-center gap-2">
              <span className={`${LABEL} shrink-0`}>Apply to</span>
              <div className={`flex flex-1 gap-1 rounded-[9px] ${SOFT} p-[3px]`} role="group" aria-label="Apply to">
                {(
                  [
                    ['keep', 'Skip custom rates', 'Only shops without their own rate follow the new rate'],
                    ['all', 'Overwrite all', 'Clears the agent rates (all wallets) of every group and shop below. TL comm isn’t touched.'],
                  ] as const
                ).map(([k, text, tip]) => (
                  <button
                    key={k}
                    type="button"
                    title={tip}
                    aria-pressed={mode === k}
                    onClick={() => setMode(k)}
                    className={`h-7 flex-1 rounded-[7px] text-[12px] font-semibold transition-colors ${
                      mode === k ? 'bg-white text-[var(--ui-accent)] shadow-[0_1px_2px_rgba(15,23,42,0.12)] dark:bg-[#12151D]' : 'text-[#6B7080] hover:text-foreground'
                    }`}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </div>
          )}

          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note (optional)"
            maxLength={500}
            aria-label="Note"
            className={`mt-3 h-8 w-full rounded-[8px] border ${LINE} bg-white px-2.5 text-[12.5px] text-foreground outline-none placeholder:text-[#B2B7C2] focus:border-[var(--ui-accent)] focus:ring-[3px] focus:ring-[var(--ui-accent)]/15 dark:bg-[#12151D]`}
          />

          {/* Rate history — collapsible */}
          <div className={`mt-3 overflow-hidden rounded-[10px] border ${LINE}`}>
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              aria-expanded={showHistory}
              className="flex w-full items-center gap-2 bg-white px-3 py-2.5 text-[12.5px] font-semibold text-foreground hover:bg-[#F6F7FA] dark:bg-transparent dark:hover:bg-[#1A1E29]"
            >
              <Clock size={14} />
              Rate history
              <span className={`rounded-full border ${LINE} ${SOFT} px-[7px] py-px text-[11px] font-semibold text-[#6B7080]`}>{history.length}</span>
              <ChevronDown size={14} className={`ml-auto text-[#9AA0AD] transition-transform duration-200 ${showHistory ? 'rotate-180' : ''}`} />
            </button>
            <div className={`grid transition-[grid-template-rows] duration-200 ease-out ${showHistory ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
              <div className="overflow-hidden">
                <ul className={`max-h-[180px] overflow-y-auto border-t ${LINE} px-3 pb-1.5`}>
                  {history.length === 0 && <li className="py-2 text-[12px] text-[#9AA0AD]">No changes yet.</li>}
                  {history.map((h) => {
                    const hasAgent = h.dpRate != null && h.wdRate != null;
                    return (
                      <li key={h.id} className={`flex gap-2.5 border-b border-dashed ${LINE} py-2 text-[12px] last:border-b-0`}>
                        <div className="min-w-0 flex-1">
                          <b className="font-semibold">{h.wallet ? walletLabel(h.wallet) : 'All wallets'}</b>
                          {' · '}
                          <span className={`text-[#6B7080] ${GROTESK}`}>{hasAgent ? `DP ${fmtRate(h.dpRate)} · WD ${fmtRate(h.wdRate)}` : '—'}</span>
                          {!hasAgent && <span className="ml-1 rounded-[4px] bg-rose-50 px-[5px] py-px text-[10px] font-bold text-rose-700 dark:bg-rose-950/40 dark:text-rose-400">RESET</span>}
                          {isLeader && !h.wallet && <span className={`text-[#6B7080] ${GROTESK}`}> · TL {fmtRate(h.tlRate ?? 0)}</span>}
                          {h.note && <div className="mt-0.5 break-words text-[11px] text-[#9AA0AD]">{h.note}</div>}
                        </div>
                        <div className="shrink-0 whitespace-nowrap text-right text-[11px] leading-snug text-[#9AA0AD]">
                          <b className="font-semibold text-[#6B7080]">{h.createdBy}</b> · {shortStamp(h.createdAt)}
                          <br />
                          Eff. {fmtDay(h.effectiveFrom)}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          </div>

          {error && (
            <p role="alert" className="mt-3 rounded-[8px] border border-rose-200 bg-rose-50 px-2.5 py-2 text-[12px] text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-400">
              {error}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className={`mt-3.5 flex shrink-0 items-center gap-2 border-t ${LINE} px-[18px] py-3`}>
          {canReset && (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              disabled={busy}
              className={`${BTN} mr-auto flex items-center gap-1.5 bg-white px-3 text-[#E5294A] shadow-[inset_0_0_0_1px_#F6C9D2] hover:bg-[#FDECEF] disabled:opacity-50 dark:bg-transparent dark:text-rose-400 dark:shadow-[inset_0_0_0_1px_rgba(244,63,94,0.35)] dark:hover:bg-rose-950/30`}
            >
              <RotateCcw size={13} />
              Reset
            </button>
          )}
          <button type="button" onClick={close} className={`${GHOST} ${canReset ? '' : 'ml-auto'}`}>
            Cancel
          </button>
          <button
            type="button"
            onClick={save}
            disabled={busy || !changed}
            title={changed ? undefined : 'No changes to save'}
            className={`${BTN} bg-[var(--ui-accent)] text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40`}
          >
            {busy ? 'Saving…' : 'Save rate'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );

  // Second step for Reset — before → after per wallet.
  const confirm = confirmReset
    ? createPortal(
        <div
          data-product={line}
          className={`fixed inset-0 z-[9999] grid place-items-center bg-[rgba(15,18,34,0.25)] px-4 ${fontClassName}`}
          onClick={(e) => {
            e.stopPropagation();
            setConfirmReset(false);
          }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label={`Reset ${n.name}'s rates`}
            onClick={(e) => e.stopPropagation()}
            className={`${CARD} max-w-[400px] dt-modal-card-in`}
            style={FONT}
          >
            <div className="flex gap-3 px-[18px] pb-3 pt-[18px]">
              <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[9px] bg-[#FDECEF] text-[#E5294A] dark:bg-rose-950/40 dark:text-rose-400">
                <RotateCcw size={16} />
              </span>
              <div className="min-w-0">
                <h3 className="text-[15px] font-bold">Reset {n.name}&apos;s rates?</h3>
                <p className="mt-[3px] text-[12.5px] text-[#6B7080]">
                  {afterAllZero ? (
                    <>
                      All 4 wallets go to <b className="text-foreground">0%</b>
                    </>
                  ) : (
                    <>
                      Rates go back to <b className="text-foreground">{parentRate?.key ?? 'the level above'}</b>
                    </>
                  )}{' '}
                  from <b className="text-foreground">{fmtDay(at, false)}</b>.
                </p>
              </div>
            </div>
            <div className="px-[18px]">
              <table className={`w-full border-separate border-spacing-0 overflow-hidden rounded-[9px] border ${LINE} text-[12.5px]`}>
                <thead>
                  <tr>
                    {['Wallet', 'DP', 'WD'].map((h, i) => (
                      <th key={h} className={`border-b ${LINE} ${SOFT} px-2.5 py-[7px] text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[#9AA0AD] ${i ? 'text-right' : 'text-left'}`}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {resetRows.map(({ label, before, after }, i) => (
                    <tr key={label}>
                      <td className={`px-2.5 py-[7px] ${i < resetRows.length - 1 ? `border-b ${LINE}` : ''}`}>{label}</td>
                      {(['dp', 'wd'] as const).map((k) => (
                        <td key={k} className={`px-2.5 py-[7px] text-right ${GROTESK} ${i < resetRows.length - 1 ? `border-b ${LINE}` : ''}`}>
                          <span className="text-[#9AA0AD]">{pct0(before?.[k])}</span>
                          <span className="px-[5px] text-[#9AA0AD]">→</span>
                          <span className={`font-semibold ${after?.[k] ? 'text-foreground' : 'text-[#B4173A] dark:text-rose-400'}`}>{pct0(after?.[k])}</span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className={`mt-3.5 flex justify-end gap-2 border-t ${LINE} px-[18px] py-3`}>
              <button type="button" onClick={() => setConfirmReset(false)} className={GHOST}>
                Cancel
              </button>
              <button type="button" onClick={() => post({ action: 'remove' })} disabled={busy} className={`${BTN} bg-[#E5294A] text-white hover:bg-[#D01F3F] disabled:opacity-50`}>
                {busy ? 'Resetting…' : `Reset ${resetCount} rate${resetCount === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )
    : null;

  return (
    <>
      {modal}
      {confirm}
    </>
  );
}

