'use client';

// Agent app → Terms & conditions reader, inside TncSheet (Balance gate and
// Account → Terms & conditions): version line, then one scroll box with the
// admin's "What's new" note on top (version 2+) and the text (TncText), both
// in the app language at first; the English / বাংলা switch on the version
// line changes only the T&C text (shown when the version has Bangla text). When this
// account hasn't accepted the active version: "I agree", disabled until the
// box is scrolled to the bottom (or fits), with the confirm note above it.
import { useCallback, useEffect, useRef, useState } from 'react';
import TncText from '@/app/components/TncText';
import { scrolledToBottom, tncTextFor, type AgentTnc } from '@/app/lib/tnc';
import { useI18n } from './i18n';
import { acceptTnc } from './tnc';

export default function TncReader({ tnc, onAccepted }: { tnc: AgentTnc; onAccepted?: () => void }) {
  const { g, lang } = useI18n();
  // English / বাংলা switch for the T&C text only (not the app language).
  // Starts in the app language every time the sheet opens.
  const [docLang, setDocLang] = useState<'en' | 'bn'>(lang);
  const hasBn = !!tnc.contentBn?.trim();
  const shown = hasBn ? docLang : 'en';
  const text = tncTextFor(tnc, shown);
  const boxRef = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const check = useCallback(() => {
    const el = boxRef.current;
    if (el && scrolledToBottom(el)) setAtBottom(true); // once reached, stays unlocked
  }, []);
  // Short text that fits without scrolling unlocks at once; re-check on resize.
  useEffect(() => {
    check();
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [check, text.content]);

  async function agree() {
    setBusy(true);
    setFailed(false);
    const ok = await acceptTnc().catch(() => false);
    setBusy(false);
    if (ok) onAccepted?.();
    else setFailed(true);
  }

  const mustAccept = tnc.version != null && !tnc.accepted;
  return (
    <div className="tnc-reader">
      {tnc.version != null && (
        <div className="tnc-ver-row">
          <p className="tnc-ver">{g('tncVersion', tnc.version)}</p>
          {hasBn && (
            <div className="tnc-lang" role="group" aria-label="Language">
              {(['en', 'bn'] as const).map((l) => (
                <button key={l} type="button" aria-pressed={shown === l} className={shown === l ? 'on' : ''} onClick={() => setDocLang(l)}>
                  {l === 'en' ? 'English' : 'বাংলা'}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div ref={boxRef} className="tnc-box" onScroll={check} tabIndex={0} lang={shown}>
        {tnc.version == null ? (
          <p className="tnc-empty">{g('tncNone')}</p>
        ) : (
          <>
            {text.summary && (
              <section className="tnc-new" aria-label={g('tncWhatsNew', tnc.version)}>
                <div className="tnc-new-head">
                  <span className="tnc-new-title">{g('tncWhatsNew', tnc.version)}</span>
                  {!tnc.accepted && <span className="new-tag">{g('tncNew')}</span>}
                </div>
                <TncText content={text.summary} />
              </section>
            )}
            <TncText content={text.content} />
          </>
        )}
      </div>
      {mustAccept ? (
        <div className="tnc-act">
          <p className="tnc-note">{atBottom ? g('tncConfirmNote') : g('tncScrollHint')}</p>
          {failed && <p className="tnc-err">{g('tncSaveFail')}</p>}
          <button type="button" className="tnc-agree" disabled={!atBottom || busy} onClick={agree}>
            {g('tncAgree')}
          </button>
        </div>
      ) : (
        tnc.version != null && <p className="tnc-done">{g('tncAcceptedV', tnc.version)}</p>
      )}
    </div>
  );
}
