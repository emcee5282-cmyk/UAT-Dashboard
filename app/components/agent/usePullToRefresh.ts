'use client';

// Pull-to-refresh for the agent app's scroll container (.agent-app is its own
// scroller, so the browser's native pull-to-refresh never fires there — and
// an installed PWA has none at all). Touch only.
//
// - Starts only when the list is at the very top, the first move is
//   downward and more vertical than horizontal (chip rows still swipe).
// - Messenger style: the tab's content (below the sticky header + chips)
//   slides down, and the icon shows in the gap that opens under the header.
// - Resistance: the content follows at half the finger distance, capped.
// - Release past THRESHOLD → refresh (the gap stays open with the icon
//   spinning for at least MIN_SPIN_MS, at most TIMEOUT_MS); release before
//   it → springs back.
// - Everything moves by writing styles directly (no React state per frame),
//   so dragging never re-renders the tab's list. The content's transform is
//   removed again at rest (a transform would re-anchor fixed descendants).

import { useEffect, useRef } from 'react';

const THRESHOLD = 64; // px the content must travel to trigger
const MAX_PULL = 96;
const HOLD = 52; // gap kept open while refreshing
const ICON = 24; // icon box (centered in the gap)
const MIN_SPIN_MS = 600;
const TIMEOUT_MS = 10_000;
const SETTLE_MS = 220;

export function usePullToRefresh(
  scrollRef: React.RefObject<HTMLElement | null>,
  onRefresh: () => Promise<unknown>,
  disabled: boolean
) {
  const indicatorRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const onRefreshRef = useRef(onRefresh);
  const disabledRef = useRef(disabled);
  useEffect(() => {
    onRefreshRef.current = onRefresh;
    disabledRef.current = disabled;
  });

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let tracking = false;
    let decided = false;
    let busy = false;
    let startX = 0;
    let startY = 0;
    let pull = 0;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;

    const paint = (d: number, animate: boolean) => {
      const ind = indicatorRef.current;
      const body = bodyRef.current;
      if (!ind || !body) return;
      clearTimeout(settleTimer);
      for (const n of [ind, body]) n.classList.toggle('anim', animate);
      ind.classList.toggle('ready', d >= THRESHOLD);
      body.style.transform = d > 0 ? `translateY(${d}px)` : '';
      // Icon centered in the opened gap; fades in over the first ~28px.
      ind.style.transform = `translateY(${Math.max(0, (d - ICON) / 2)}px)`;
      ind.style.opacity = d > 0 ? String(Math.min(1, d / 28)) : '0';
      const icon = ind.firstElementChild as HTMLElement | null;
      if (icon && !ind.classList.contains('spin')) icon.style.transform = `rotate(${Math.round((Math.min(d, THRESHOLD) / THRESHOLD) * 270)}deg)`;
    };

    const settle = () => {
      pull = 0;
      paint(0, true);
      settleTimer = setTimeout(() => {
        indicatorRef.current?.classList.remove('anim', 'spin', 'ready');
        bodyRef.current?.classList.remove('anim');
        if (bodyRef.current) bodyRef.current.style.transform = '';
      }, SETTLE_MS);
    };

    const run = async () => {
      busy = true;
      indicatorRef.current?.classList.add('spin');
      paint(HOLD, true);
      const t0 = Date.now();
      await Promise.race([
        Promise.resolve()
          .then(() => onRefreshRef.current())
          .catch(() => {}),
        new Promise((r) => setTimeout(r, TIMEOUT_MS)),
      ]);
      const left = MIN_SPIN_MS - (Date.now() - t0);
      if (left > 0) await new Promise((r) => setTimeout(r, left));
      settle();
      setTimeout(() => {
        busy = false;
      }, SETTLE_MS);
    };

    const onStart = (e: TouchEvent) => {
      tracking = false;
      if (busy || disabledRef.current || e.touches.length !== 1 || el.scrollTop > 0) return;
      tracking = true;
      decided = false;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    };

    const onMove = (e: TouchEvent) => {
      if (!tracking) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (!decided) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        decided = true;
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
          tracking = false;
          return;
        }
      }
      if (el.scrollTop > 0) {
        tracking = false;
        settle();
        return;
      }
      pull = Math.max(0, Math.min(MAX_PULL, dy * 0.5));
      if (pull > 0 && e.cancelable) e.preventDefault(); // no rubber-band / native refresh while pulling
      paint(pull, false);
    };

    const onEnd = () => {
      if (!tracking) return;
      tracking = false;
      if (pull >= THRESHOLD) void run();
      else if (pull > 0) settle();
    };

    // A cancelled touch (system gesture, call…) never refreshes.
    const onCancel = () => {
      if (!tracking) return;
      tracking = false;
      if (pull > 0) settle();
    };

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onCancel);
    return () => {
      clearTimeout(settleTimer);
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onCancel);
    };
  }, [scrollRef]);

  return { indicatorRef, bodyRef };
}
