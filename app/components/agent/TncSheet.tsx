'use client';

// Agent app → Terms & conditions bottom sheet. Slides up from the bottom over
// a lightly blurred page (the page text stays readable behind it); the nav
// bar is hidden while it's open (CSS: .agent-app:has(.tnc-scrim) .nav).
//   mode 'gate' — Balance, while the Balance API answers 403 tnc_required (the
//     server gate): no X, Esc / backdrop / Android back do nothing; the only
//     way out is "I agree" (after scrolling to the bottom) or leaving the page.
//   mode 'view' — opened from Account → Terms & conditions: X, Esc, backdrop
//     tap and Android back close it; "I agree" is shown too while not accepted.
import { useEffect, useRef } from 'react';
import { I, Svg } from './icons';
import { useI18n } from './i18n';
import TncReader from './TncReader';
import { popLayer, pushLayer } from './backStack';
import { loadTnc, useTnc } from './tnc';

const LAYER = 'tnc-sheet';

export default function TncSheet({ mode, onAccepted, onClose }: { mode: 'gate' | 'view'; onAccepted?: () => void; onClose?: () => void }) {
  const { g } = useI18n();
  const tnc = useTnc();
  const sheetRef = useRef<HTMLDivElement>(null);
  const gate = mode === 'gate';

  useEffect(() => {
    void loadTnc();
    sheetRef.current?.focus();
  }, []);

  // Esc: closes the view sheet; swallowed by the gate so nothing underneath reacts.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (!gate) onClose?.();
    };
    document.addEventListener('keydown', k, true);
    return () => document.removeEventListener('keydown', k, true);
  }, [gate, onClose]);

  // Android back: the view sheet closes; the gate stays (back is refused).
  useEffect(() => {
    pushLayer(LAYER, () => {
      if (gate) return false;
      onClose?.();
      return true;
    });
    return () => popLayer(LAYER);
  }, [gate, onClose]);

  // Background page doesn't scroll behind the sheet.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  return (
    <div className="tnc-scrim" onClick={gate ? undefined : () => onClose?.()}>
      <div
        ref={sheetRef}
        className="tnc-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tnc-sheet-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="tnc-grab" aria-hidden />
        <div className="tnc-head">
          <div className="tnc-head-txt">
            <h2 id="tnc-sheet-title">{gate ? g('tncGateTitle') : g('tncTitle')}</h2>
            {gate && <p className="tnc-head-sub">{g('tncTitle')}</p>}
          </div>
          {!gate && (
            <button type="button" className="icon-btn tnc-x" aria-label={g('annClose')} onClick={() => onClose?.()}>
              <Svg inner={I.x} size={20} sw={2} />
            </button>
          )}
        </div>
        {tnc ? <TncReader tnc={tnc} onAccepted={onAccepted} /> : <div className="tnc-box tnc-loading" aria-hidden />}
      </div>
    </div>
  );
}
