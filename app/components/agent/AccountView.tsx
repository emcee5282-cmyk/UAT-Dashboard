'use client';

// Agent app → Account (design #view-account). Profile from the session
// (/api/auth/me), Language (app-wide, shared with New ticket), Dark mode,
// Notifications + Contact support ("Coming soon" placeholders, as in the
// design), Change password (the existing /change-password page), and
// Log out with a confirm (POST /api/auth/logout → /login).
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from '@/app/lib/auth/useSession';
import AgentShell, { useAgent } from './AgentShell';
import { I, Svg } from './icons';
import { setLang, useI18n } from './i18n';
import { applyAgentTheme, useAgentTheme } from './theme';

export default function AccountView({ version }: { version: string }) {
  const { g } = useI18n();
  return (
    <AgentShell tab="account" title={g('account')}>
      <Account version={version} />
    </AgentShell>
  );
}

function Account({ version }: { version: string }) {
  const { g, lang } = useI18n();
  const { toast } = useAgent();
  const router = useRouter();
  const session = useSession();
  const theme = useAgentTheme();
  const [notif, setNotif] = useState(true);
  const [cfm, setCfm] = useState(false);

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
    <div className="acc">
      <div className="profile">
        <div className="pf-av">{initials}</div>
        <div>
          <b>{display}</b>
          <span>{session ? `@${session.username} · ${session.roleLabel}` : ''}</span>
        </div>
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
        <button className="row tap" onClick={() => router.push('/change-password')}>
          <Svg inner={I.lock} size={19} sw={1.9} join />
          <span className="rl">{g('changePw')}</span>
          {chev}
        </button>
      </div>

      <div className="grp-lbl">{g('help')}</div>
      <div className="grp">
        <button className="row tap" onClick={() => toast(g('comingSoon'))}>
          <Svg inner={I.headset} size={19} sw={1.9} join />
          <span className="rl">{g('support')}</span>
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
    </div>
  );
}
