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
  if (typeof document.startViewTransition !== 'function' || reduced) {
    setTheme(mode);
    done();
    return;
  }
  const t = document.startViewTransition(() => setTheme(mode));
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
