'use client';

// Agent app → Missing PIN screen (plan "Phase 1b"). Shown instead of the
// Missing page until this login session is unlocked; nothing from the page is
// rendered or fetched meanwhile. The server checks every PIN, keeps the
// wrong-try lock and stamps the unlock on the session — this screen only
// shows what it is told. The PIN is only ever sent in a POST body.
import { useEffect, useRef, useState } from 'react';
import { Svg } from '@/app/components/agent/icons';
import { popLayer, pushLayer } from '@/app/components/agent/backStack';
import { redirectIfSessionExpired } from '@/app/lib/notesApp';
import { MISSING_PIN_LENGTH, isWeakPin, type MissingPinStatus } from '@/app/lib/missingPin';

type Mode = 'create' | 'confirm' | 'enter';
const TXT: Record<Mode, [string, string]> = {
  create: ['Create your PIN', 'Set a 6-digit PIN to open Missing.'],
  confirm: ['Confirm your PIN', 'Enter the same 6 digits again.'],
  enter: ['Enter your PIN', 'Enter your 6-digit PIN to open Missing.'],
};
const HELP = 'Please connect with Admin on Telegram group.';
const LOCK_SVG = '<rect x="4" y="10" width="16" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>';
const EYE_SVG = '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>';
const EYE_OFF_SVG = '<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.6 9.6 0 0 0 4.4-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>';
const CLOSE_SVG = '<path d="M6 6l12 12M18 6 6 18"/>';

const mmss = (ms: number) => {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

export default function MissingPin({ status, onUnlocked }: { status: MissingPinStatus; onUnlocked: (justSet: boolean) => void }) {
  const [mode, setMode] = useState<Mode>(status.hasPin ? 'enter' : 'create');
  const [first, setFirst] = useState('');
  const [v, setV] = useState('');
  const [show, setShow] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState(0); // bump → shake once (remounts the boxes)
  const [errOn, setErrOn] = useState(false); // red until the next digit
  const [busy, setBusy] = useState(false);
  const [lockCount, setLockCount] = useState(status.lockCount);
  // Lock end on the PHONE's clock (server time corrected for skew).
  const toLocal = (iso: string | null, serverNow: string) => (iso ? Date.parse(iso) - (Date.parse(serverNow) - Date.now()) : 0);
  const [until, setUntil] = useState(() => toLocal(status.lockedUntil, status.now));
  const [now, setNow] = useState(() => Date.now());
  const locked = until > now;
  const inputRef = useRef<HTMLInputElement>(null);
  const helpRef = useRef<HTMLDialogElement>(null);

  // 1 s ticker only while a lock is counting down.
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= until) {
        setUntil(0);
        setMsg('Wrong PIN again adds 3 more minutes.');
      }
    }, 500);
    return () => clearInterval(t);
  }, [until]);

  useEffect(() => {
    if (!locked && !busy) inputRef.current?.focus();
  }, [locked, busy, mode, err]);

  const fail = (m: string) => {
    setV('');
    setMsg(m);
    setErr((e) => e + 1);
    setErrOn(true);
  };

  const post = async (path: 'set' | 'verify', pin: string) => {
    const res = await fetch(`/api/leader/missing-pin/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin }),
      cache: 'no-store',
    });
    const j = (await res.json().catch(() => ({}))) as { error?: string; triesLeft?: number; lockedUntil?: string; lockCount?: number; now?: string };
    // A wrong PIN is a 401 too — only anything else means the login ended.
    if (res.status === 401 && j.error !== 'wrong_pin') redirectIfSessionExpired(res);
    return { res, j };
  };

  const submit = async (pin: string) => {
    if (mode === 'create') {
      if (isWeakPin(pin)) return fail('PIN too easy. Choose another.');
      setFirst(pin);
      setV('');
      setMsg('');
      setMode('confirm');
      return;
    }
    if (mode === 'confirm' && pin !== first) {
      setFirst('');
      setMode('create');
      return fail("PINs don't match. Try again.");
    }
    setBusy(true);
    try {
      const { res, j } = await post(mode === 'confirm' ? 'set' : 'verify', pin);
      if (res.ok) {
        setV('');
        // "PIN set" is toasted by the Missing page once it opens (this screen unmounts now).
        onUnlocked(mode === 'confirm');
        return;
      }
      if (j.error === 'weak_pin') {
        setFirst('');
        setMode('create');
        return fail('PIN too easy. Choose another.');
      }
      if (j.error === 'pin_exists') {
        setFirst('');
        setMode('enter');
        return fail('A PIN is already set. Enter your PIN.');
      }
      if (j.error === 'no_pin') {
        setMode('create');
        return fail('Your PIN was reset. Create a new PIN.');
      }
      if (j.error === 'wrong_pin') {
        const n = j.triesLeft ?? 0;
        return fail(`Wrong PIN. ${n} ${n === 1 ? 'try' : 'tries'} left.`);
      }
      if (j.error === 'locked' && j.lockedUntil && j.now) {
        setV('');
        setMsg('');
        setErr((e) => e + 1);
        setErrOn(true);
        setLockCount(j.lockCount ?? lockCount + 1);
        setNow(Date.now());
        setUntil(toLocal(j.lockedUntil, j.now));
        return;
      }
      fail('Something went wrong. Try again.');
    } catch {
      fail('Not sent. Check your connection.');
    } finally {
      setBusy(false);
    }
  };

  const onInput = (raw: string) => {
    const d = raw.replace(/\D/g, '').slice(0, MISSING_PIN_LENGTH);
    setV(d);
    if (d.length) setErrOn(false);
    if (d.length) setMsg('');
    if (d.length === MISSING_PIN_LENGTH && !busy) void submit(d);
  };

  const openHelp = () => {
    const el = helpRef.current;
    if (!el || el.open) return;
    el.showModal();
    pushLayer('ms-pin-help', () => {
      el.close();
      return true;
    });
  };
  useEffect(() => {
    const el = helpRef.current;
    if (!el) return;
    const onClose = () => popLayer('ms-pin-help');
    el.addEventListener('close', onClose);
    return () => el.removeEventListener('close', onClose);
  }, []);

  const [title, sub] = TXT[mode];
  const lineMsg = locked ? `Too many wrong tries. Try again in ${mmss(until - now)}.` : msg;
  const showHint = locked || (lockCount > 0 && mode === 'enter');
  const off = locked || busy;

  return (
    <section className="ms-pin" aria-live="polite">
      <span className="ms-pin-ic">
        <Svg inner={LOCK_SVG} size={26} sw={2} />
      </span>
      <h2>{title}</h2>
      <p className="ms-pin-sub">{sub}</p>
      <label key={err} className={`ms-otp${errOn ? ' err' : ''}${off ? ' off' : ''}`}>
        {Array.from({ length: MISSING_PIN_LENGTH }, (_, i) => (
          <i key={i} className={`${v[i] ? 'f' : ''}${i === v.length && !off ? ' cur' : ''}`}>
            {v[i] ? (show ? v[i] : '•') : ''}
          </i>
        ))}
        <input
          ref={inputRef}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={MISSING_PIN_LENGTH}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          aria-label="6-digit PIN"
          value={v}
          disabled={off}
          onChange={(e) => onInput(e.target.value)}
        />
      </label>
      <button
        type="button"
        className="ms-eye"
        onClick={() => {
          setShow((s) => !s);
          inputRef.current?.focus();
        }}
      >
        <Svg inner={show ? EYE_OFF_SVG : EYE_SVG} size={18} sw={2} />
        {show ? 'Hide PIN' : 'Show PIN'}
      </button>
      <p className="ms-pin-msg">{lineMsg}</p>
      {showHint && <p className="ms-pin-hint">{HELP}</p>}
      {mode === 'enter' && (
        <div className="ms-pin-links">
          <button type="button" onClick={openHelp}>
            Forgot PIN?
          </button>
          <button type="button" onClick={openHelp}>
            Change PIN
          </button>
        </div>
      )}

      <dialog
        ref={helpRef}
        className="ms-dlg"
        onClick={(e) => {
          if (e.target === e.currentTarget) helpRef.current?.close();
        }}
      >
        <div className="ms-sh">
          <div className="ms-hd">
            <h2>Need help with your PIN?</h2>
            <button type="button" className="ms-xb" aria-label="Close" onClick={() => helpRef.current?.close()}>
              <Svg inner={CLOSE_SVG} size={16} sw={2.2} />
            </button>
          </div>
          <p className="ms-note" style={{ marginTop: 0 }}>
            {HELP}
          </p>
          <div className="ms-foot one">
            <button type="button" className="ms-btn sub" onClick={() => helpRef.current?.close()}>
              OK
            </button>
          </div>
        </div>
      </dialog>
    </section>
  );
}
