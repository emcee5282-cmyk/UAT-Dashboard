'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { BACKGROUND_POLL_HEADERS } from '@/app/lib/auth/backgroundPoll';

// Online presence heartbeat (users.last_active_at, see app/lib/presence.ts).
// While the tab is visible: one ping right away, then every 60s. When the
// tab is hidden or closed: one final ping, then stop until it's visible
// again. Sent as a background request so it never keeps a login alive past
// the idle timeout; a 401/403 (logged out, password change pending) stops
// it until the next page load.

const HEARTBEAT_MS = 60_000;
// Pages with no signed-in user, or never opened by a person.
const SKIP_PREFIXES = ['/login', '/internal'];

function ping(keepalive = false): Promise<boolean> {
  return fetch('/api/me/presence', { method: 'POST', headers: BACKGROUND_POLL_HEADERS, keepalive, cache: 'no-store' })
    .then((r) => r.status !== 401 && r.status !== 403)
    .catch(() => true); // offline: keep trying on the next beat
}

export default function PresenceHeartbeat() {
  const pathname = usePathname();
  const skip = SKIP_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'));

  useEffect(() => {
    if (skip) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    let stopped = false;

    const beat = () => {
      ping().then((ok) => {
        if (!ok) {
          stopped = true;
          stop();
        }
      });
    };
    const start = () => {
      if (stopped || timer) return;
      beat();
      timer = setInterval(beat, HEARTBEAT_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') start();
      else {
        // Final ping marks the moment they left.
        if (timer && !stopped) ping(true);
        stop();
      }
    };
    const onPageHide = () => {
      if (timer && !stopped) ping(true);
      stop();
    };

    if (document.visibilityState === 'visible') start();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
    // Re-run only when moving into/out of a skipped page, not per navigation.
  }, [skip]);

  return null;
}
