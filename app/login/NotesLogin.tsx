'use client';

// Login as seen inside the "Notes" Android app (android/). Same backend as
// the normal page (POST /api/auth/login, same accounts, lockout and
// sessions) — only the look differs: notepad logo + "Notes", no company
// name, the agent app's light palette, and the purple gradient of the
// Tickets "+" button (--brand / --brand-2 in agent-design.css).
//
// Form per Chrome's Modern Web Guidance (forms): visible labels above the
// fields, native `required` read through ValidityState, errors shown inline
// (never browser bubbles or alerts) and announced via aria-live, focus sent
// to the first invalid field, 16px inputs (no zoom on focus), 48px+ tap
// targets, enterkeyhint, no autocorrect/capitalize on the username, a
// type="button" show/hide toggle with aria-pressed, and the submit button
// disabled only after a valid submit. Deliberate deviation, by decision:
// no autofill at all (autocomplete="off" on both fields; the app also turns
// Android autofill off), and no "Remember me".
import { useRef, useState, type FormEvent } from 'react';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { SESSION_EXPIRED_MESSAGE } from './messages';

const BRAND = '#5B4BF5';
const BRAND_2 = '#8B5CF6';
const WRONG = 'Wrong username or password';

export function NotepadLogo({ size = 56 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <rect x="9" y="5" width="30" height="38" rx="5" fill="#FCD34D" />
      <rect x="9" y="5" width="30" height="8" rx="5" fill="#F59E0B" />
      <rect x="9" y="10" width="30" height="3" fill="#F59E0B" />
      <path d="M15 20h18M15 26h18M15 32h12" stroke="#92400E" strokeOpacity=".45" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

type Field = 'username' | 'password';

export default function NotesLogin({ expired }: { expired: boolean }) {
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState(expired ? SESSION_EXPIRED_MESSAGE : '');
  const submittingRef = useRef(false);
  const userRef = useRef<HTMLInputElement>(null);
  const passRef = useRef<HTMLInputElement>(null);

  const clearField = (f: Field) => {
    if (fieldErrors[f]) setFieldErrors((e) => ({ ...e, [f]: undefined }));
    if (formError) setFormError('');
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;

    const user = userRef.current!;
    const pass = passRef.current!;
    const errs: Partial<Record<Field, string>> = {};
    if (user.validity.valueMissing || !user.value.trim()) errs.username = 'Enter your username';
    if (pass.validity.valueMissing) errs.password = 'Enter your password';
    setFieldErrors(errs);
    setFormError('');
    setNotice('');
    if (errs.username) return user.focus();
    if (errs.password) return pass.focus();

    submittingRef.current = true;
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: user.value.trim(), password: pass.value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // 401 covers wrong password, unknown user and a locked account alike
        // (the server never says which — see verifyCredentials).
        setFormError(res.status === 401 ? WRONG : data.error || 'Something went wrong. Please try again.');
        pass.value = '';
        pass.focus();
        submittingRef.current = false;
        setLoading(false);
        return;
      }
      // Hard navigation so the proxy sees the fresh cookie; the server picks
      // the target (the leader's /tickets, or /change-password).
      window.location.replace(typeof data.redirectTo === 'string' && data.redirectTo.startsWith('/') ? data.redirectTo : '/tickets');
    } catch {
      setFormError('No connection. Please try again.');
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const inputBox = (bad: boolean) =>
    `flex min-h-[52px] items-center rounded-[14px] border-[1.5px] bg-white transition-colors focus-within:border-[#5B4BF5] ${
      bad ? 'border-[#E11D48]' : 'border-[#D9DEE6]'
    }`;
  const inputCls =
    'min-w-0 flex-1 self-stretch bg-transparent px-4 text-[16px] text-[#0F172A] outline-none placeholder:text-[#94A3B8]';

  return (
    <main
      className="flex min-h-dvh w-full flex-col items-center bg-white px-6 pb-10 pt-[max(15vh,48px)] font-[Inter,sans-serif] text-[#0F172A]"
      style={{ colorScheme: 'light' }}
    >
      <div className="w-full max-w-[380px]">
        <header className="mb-9 flex flex-col items-center gap-3">
          <NotepadLogo />
          <h1 className="text-[26px] font-bold tracking-[-0.01em]">Notes</h1>
        </header>

        <form onSubmit={handleSubmit} noValidate aria-labelledby="notes-login-title" className="flex flex-col gap-5">
          <h2 id="notes-login-title" className="sr-only">
            Log in
          </h2>

          {notice && (
            <p role="status" className="rounded-xl bg-[#FFF6DB] px-4 py-3 text-[14px] font-medium text-[#9A5B05]">
              {notice}
            </p>
          )}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="notes-username" className="text-[14px] font-semibold text-[#334155]">
              Username
            </label>
            <div className={inputBox(!!fieldErrors.username)}>
              <input
                ref={userRef}
                id="notes-username"
                name="username"
                type="text"
                required
                maxLength={100}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                aria-invalid={!!fieldErrors.username}
                aria-describedby={fieldErrors.username ? 'notes-username-error' : undefined}
                onInput={() => clearField('username')}
                className={inputCls}
              />
            </div>
            {fieldErrors.username && (
              <p id="notes-username-error" className="text-[13px] font-medium text-[#E11D48]">
                {fieldErrors.username}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="notes-password" className="text-[14px] font-semibold text-[#334155]">
              Password
            </label>
            <div className={inputBox(!!fieldErrors.password)}>
              <input
                ref={passRef}
                id="notes-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                required
                maxLength={200}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                aria-invalid={!!fieldErrors.password}
                aria-describedby={fieldErrors.password ? 'notes-password-error' : undefined}
                onInput={() => clearField('password')}
                className={inputCls}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-pressed={showPassword}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="grid h-[48px] w-[48px] shrink-0 place-items-center rounded-[12px] text-[#64748B] active:bg-[#F0F2F5]"
              >
                {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
              </button>
            </div>
            {fieldErrors.password && (
              <p id="notes-password-error" className="text-[13px] font-medium text-[#E11D48]">
                {fieldErrors.password}
              </p>
            )}
          </div>

          {/* Server result: always rendered so screen readers announce changes. */}
          <p aria-live="polite" className={`text-[14px] font-medium text-[#E11D48] ${formError ? '' : 'sr-only'}`}>
            {formError}
          </p>

          <button
            type="submit"
            disabled={loading}
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[14px] text-[16px] font-semibold text-white transition-transform active:scale-[0.98] disabled:opacity-70"
            style={{ background: `linear-gradient(135deg, ${BRAND}, ${BRAND_2})`, boxShadow: '0 8px 18px -6px rgba(91,75,245,.65)' }}
          >
            {loading && <Loader2 size={18} className="animate-spin" />}
            {loading ? 'Logging in…' : 'Login'}
          </button>
        </form>
      </div>
    </main>
  );
}
