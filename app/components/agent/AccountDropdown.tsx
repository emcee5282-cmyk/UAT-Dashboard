'use client';

// Agent app → Account, as a dropdown under the header avatar (same frame
// and behavior as the notifications dropdown). Content is the design's
// Account view: profile, Settings (Language EN/বাংলা shared with New
// ticket, Dark mode, Notifications placeholder, Change password → the
// existing /change-password page), Help (App version: the installed Notes
// app's version from its User-Agent "NotesApp/<x.y.z>"; in a browser the
// site's version from package.json) and Log out with a confirm.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from '@/app/lib/auth/useSession';
import { useAgentMeta } from './AgentMeta';
import { I, Svg } from './icons';
import { setLang, useI18n } from './i18n';
import { applyAgentTheme, useAgentTheme } from './theme';
import { gradeOf, type LeaderGrade } from '@/app/lib/leaderPerformance';

const noSubscribe = () => () => {};
const notesAppVersion = () => /\bNotesApp\/(\d+(?:\.\d+){0,3})/.exec(navigator.userAgent)?.[1] ?? null;

export default function AccountDropdown({ open, onClose }: { open: boolean; onClose: (then?: () => void) => void }) {
  const { g, lang } = useI18n();
  const { version: siteVersion } = useAgentMeta();
  const appVersion = useSyncExternalStore(noSubscribe, notesAppVersion, () => null);
  const version = appVersion ?? siteVersion;
  const router = useRouter();
  const session = useSession();
  const theme = useAgentTheme();
  const [notif, setNotif] = useState(true);
  const [cfm, setCfm] = useState(false);

  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !cfm && onClose();
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [open, cfm, onClose]);

  const display = session?.name || session?.username || '';
  const initials = display.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase();
  const dark = theme === 'dark';
  const chev = <Svg inner={I.chevRight} size={16} sw={2.2} className="chev" />;

  async function logout() {
    setCfm(false);
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/login';
  }

  return (
    <>
      <div className={`np-bg${open ? ' open' : ''}`} onClick={() => onClose()} />
      <div className={`np acc-dd${open ? ' open' : ''}`} role="dialog" aria-label={g('account')}>
        <div className="np-list acc">
          <div className="profile pf-card">
            <div className="pf-row">
              <div className="pf-av">{initials}</div>
              <div className="pf-txt">
                <b>{display}</b>
                <span>{session ? `@${session.username} · ${session.roleLabel}` : ''}</span>
              </div>
            </div>
            <ResponseRate open={open} />
          </div>

          <div className="grp-lbl">{g('settings')}</div>
          <div className="grp">
            <div className="row">
              <Svg inner={I.lang} size={19} sw={1.9} join />
              <span className="rl">{g('language')}</span>
              <div className="mini-seg">
                <button className={lang === 'en' ? 'on' : undefined} onClick={() => setLang('en')}>
                  EN
                </button>
                <button className={lang === 'bn' ? 'on' : undefined} onClick={() => setLang('bn')}>
                  বাংলা
                </button>
              </div>
            </div>
            <div className="row">
              {/* sun = light, moon = dark */}
              <Svg inner={dark ? I.moon : I.sun} size={19} sw={1.9} join />
              <span className="rl">{g('theme')}</span>
              <button className={`switch${dark ? ' on' : ''}`} role="switch" aria-checked={dark} aria-label="Dark mode" onClick={() => applyAgentTheme(dark ? 'light' : 'dark')}>
                <i />
              </button>
            </div>
            <div className="row">
              <Svg inner={I.bell} size={19} sw={1.9} join />
              <span className="rl">{g('notifications')}</span>
              <button className={`switch${notif ? ' on' : ''}`} role="switch" aria-checked={notif} aria-label="Notifications" onClick={() => setNotif((n) => !n)}>
                <i />
              </button>
            </div>
            <button className="row tap" onClick={() => onClose(() => router.push('/change-password'))}>
              <Svg inner={I.lock} size={19} sw={1.9} join />
              <span className="rl">{g('changePw')}</span>
              {chev}
            </button>
          </div>

          <div className="grp-lbl">{g('help')}</div>
          <div className="grp">
            <div className="row">
              <Svg inner={I.info} size={19} sw={1.9} join />
              <span className="rl">{g('appVersion')}</span>
              <span className="rv">{version}</span>
            </div>
          </div>

          <button className="logout" onClick={() => setCfm(true)}>
            {g('logout')}
          </button>
        </div>
      </div>

      <div className={`dlg-bg${cfm ? ' open' : ''}`} id="cfm" role="alertdialog" aria-modal="true" onClick={(e) => e.target === e.currentTarget && setCfm(false)}>
        <div className="dlg">
          <div className="dlg-ic">
            <Svg inner={I.logoutIc} size={22} sw={2.2} />
          </div>
          <h3>{g('logoutQ')}</h3>
          <p>{g('logoutB')}</p>
          <div className="dlg-btns">
            <button className="keep" onClick={() => setCfm(false)}>
              {g('cancel')}
            </button>
            <button className="discard" onClick={logout}>
              {g('logout')}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

// This month's Missing response grade (GET /api/leader/performance), under
// the profile row: "Response rate" + grade pill, the % (score rounded DOWN, so
// it never shows a threshold not reached: 89.99 → 89%, Good), and a bar with
// the Good line (80%) marked as the target. Loaded each time the dropdown
// opens (no polling); hidden for an account with no leader scope (403).
const GRADE_KEY: Record<LeaderGrade['grade'], string> = { Excellent: 'gradeExcellent', Good: 'gradeGood', Fair: 'gradeFair', Poor: 'gradePoor', 'Very Poor': 'gradeVeryPoor' };
// Colour slides with the score (not one colour per grade): green at 100 →
// yellow-green in the 80s → amber 70s → orange 60s → red-orange 50 → red ≤30.
// Hue stops, linear in between; lightness from --rc-l (lighter in dark mode,
// agent-design.css) so the % stays readable on both themes.
const HUE_STOPS: [number, number][] = [[100, 142], [90, 118], [80, 82], [70, 42], [60, 26], [50, 14], [30, 2]];
function rateColor(score: number): string {
  const s = Math.max(0, Math.min(100, score));
  let hue = HUE_STOPS[HUE_STOPS.length - 1][1];
  for (let i = 0; i < HUE_STOPS.length - 1; i++) {
    const [hi, hHi] = HUE_STOPS[i];
    const [lo, hLo] = HUE_STOPS[i + 1];
    if (s >= lo) {
      hue = hLo + ((s - lo) / (hi - lo)) * (hHi - hLo);
      break;
    }
  }
  return `hsl(${Math.round(hue)} 78% var(--rc-l))`;
}
const TARGET = 80;

function ResponseRate({ open }: { open: boolean }) {
  const { g } = useI18n();
  const [data, setData] = useState<LeaderGrade | null | 'none'>(null);
  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    fetch('/api/leader/performance', { cache: 'no-store', signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : r.status === 403 ? 'none' : null))
      .then((j: LeaderGrade | 'none' | null) => j && setData(j))
      .catch(() => {});
    return () => ctrl.abort();
  }, [open]);

  if (data === 'none') return null;
  const pct = data ? Math.floor(data.score) : 0;
  // Grade from the score with the shared rule — never a name sent by the server, so a
  // stale server build can't leave a label / colour this card doesn't know.
  const grade = data ? gradeOf(data.score) : null;
  const color = data ? rateColor(data.score) : 'var(--line)';
  return (
    <div className="pf-rate" title={g('respRateTip')}>
      <div className="pf-rate-top">
        <span>{g('respRate')}</span>
        {data && (
          <em style={{ color, borderColor: `color-mix(in srgb, ${color} 35%, transparent)`, background: `color-mix(in srgb, ${color} 10%, transparent)` }}>
            {grade && g(GRADE_KEY[grade])}
          </em>
        )}
      </div>
      <b style={{ color: data ? color : undefined }}>{data ? `${pct}%` : '−'}</b>
      <div className="pf-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={g('respRate')}>
        <i style={{ width: `${pct}%`, background: color }} />
        <s style={{ left: `${TARGET}%` }} />
      </div>
      <small>
        <span style={{ left: `${TARGET}%` }}>{g('respTarget', TARGET)}</span>
      </small>
    </div>
  );
}
