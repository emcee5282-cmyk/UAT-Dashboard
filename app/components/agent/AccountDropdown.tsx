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
import type { LeaderGrade } from '@/app/lib/leaderPerformance';
import { RateBlock } from './ResponseRate';
import { openTncSheet, useTncNew } from './tnc';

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
  const tncNew = useTncNew();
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
            <ResponseRate open={open} onOpenPage={() => onClose(() => router.push('/leader/performance'))} />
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
            {/* Terms & conditions: NEW until this account accepts the active version (server state). */}
            <button className="row tap" onClick={() => onClose(openTncSheet)}>
              <Svg inner={I.doc} size={19} sw={1.9} join />
              <span className="rl">{g('tncTitle')}</span>
              {tncNew && <span className="new-tag">{g('tncNew')}</span>}
              {chev}
            </button>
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

// This month's Missing response rate (GET /api/leader/performance) under the
// profile row, drawn by the shared RateBlock. Loaded each time the dropdown
// opens (no polling); hidden for an account with no leader scope (403).
// Tapping it opens the Performance page (grade per month, /leader/performance).
function ResponseRate({ open, onOpenPage }: { open: boolean; onOpenPage: () => void }) {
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
  return (
    <button type="button" className="pf-rate-tap" title={g('respRateTip')} aria-label={g('perfOpen')} onClick={onOpenPage}>
      <RateBlock score={data ? data.score : null} label={g('respRate')} after={<Svg inner={I.chevRight} size={16} sw={2.2} className="chev" />} />
    </button>
  );
}
