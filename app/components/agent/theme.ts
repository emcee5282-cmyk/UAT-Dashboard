'use client';

// Agent app theme — the design's own mechanism: localStorage 'theme',
// <html data-theme>, meta theme-color. Applied before first paint by
// AGENT_THEME_SCRIPT (agentThemeScript.ts, rendered by AgentDocument). Independent of the
// dashboard's ThemeProvider ('dashboard-theme' / .dark), which the agent
// app's styles never read.
import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

export type AgentTheme = 'light' | 'dark';

const listeners = new Set<() => void>();
const read = (): AgentTheme => (document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');

function setTheme(mode: AgentTheme) {
  try {
    localStorage.setItem('theme', mode);
  } catch {}
  document.documentElement.setAttribute('data-theme', mode);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', mode === 'dark' ? '#0E1015' : '#FFFFFF');
  // Switch knobs etc. re-render now, inside the same update as the colours.
  flushSync(() => listeners.forEach((f) => f()));
}

// Same length as the ::view-transition crossfade (agent-base.css).
const FADE_MS = 220;

// Notes app 1.0.4+: window.NotesAppBridge.themeBars(top, bottom, body, ms)
// fades the status / navigation bars together with the page. Older apps
// don't have it and keep re-sampling the page a moment later (as before).
type BarsBridge = { themeBars?: (top: string, bottom: string, body: string, ms: number) => void };

// The page's background at its top and bottom edge — same rule as the app's
// own sampler (android/…/MainActivity.java BARS_JS): first background at
// least half opaque, walking up from the element there; body as fallback.
function edgeColor(el: Element | null): string {
  for (let e: Element | null = el; e; e = e.parentElement) {
    const c = getComputedStyle(e).backgroundColor;
    const m = /rgba?\(([^)]*)\)/.exec(c || '');
    if (m) {
      const p = m[1].split(/[\s,/]+/);
      if (p.length < 4 || parseFloat(p[3]) >= 0.5) return c;
    }
  }
  return '';
}

// The elements at the top and bottom edge are picked BEFORE the switch: inside
// a view transition's callback hit-testing doesn't see the page (it returned
// <html>, the light dashboard background). Their colours are read after the
// new theme is applied. The agent app's own root is the fallback colour.
function barsReporter(): ((ms: number) => void) | null {
  const bridge = (window as unknown as { NotesAppBridge?: BarsBridge }).NotesAppBridge;
  if (typeof bridge?.themeBars !== 'function') return null;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const topEl = document.elementFromPoint(w / 2, 1);
  const bottomEl = document.elementFromPoint(w / 2, h - 2);
  return (ms) => {
    try {
      const body = edgeColor(document.querySelector('.agent-app')) || edgeColor(document.body) || edgeColor(document.documentElement);
      bridge.themeBars!(edgeColor(topEl) || body, edgeColor(bottomEl) || body, body, ms);
    } catch {}
  };
}

/**
 * Switches the whole screen in one step. Per-element colour transitions are
 * off while it happens (html.theme-switching, agent-base.css), so no box lags
 * behind; where View Transitions exist the page crossfades once
 * (document.startViewTransition), otherwise it switches instantly. The Notes
 * app's status / navigation bars follow from the same data-theme change.
 */
export function applyAgentTheme(mode: AgentTheme) {
  const root = document.documentElement;
  root.classList.add('theme-switching');
  // Back on after the new colours have painted (two frames).
  const done = () => requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')));
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const tellAppBars = barsReporter() ?? (() => {});
  if (typeof document.startViewTransition !== 'function' || reduced) {
    setTheme(mode);
    tellAppBars(0);
    done();
    return;
  }
  // The new colours are in place inside the callback and the crossfade starts
  // right after it — the app's bars start their fade at the same moment.
  const t = document.startViewTransition(() => {
    setTheme(mode);
    tellAppBars(FADE_MS);
  });
  t.finished.finally(done);
}

export function useAgentTheme(): AgentTheme {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    read,
    () => 'light'
  );
}
