'use client';

// Agent app theme — the design's own mechanism: localStorage 'theme',
// <html data-theme>, meta theme-color. Applied before first paint by
// AGENT_THEME_SCRIPT (agentThemeScript.ts, rendered by AgentDocument). Independent of the
// dashboard's ThemeProvider ('dashboard-theme' / .dark), which the agent
// app's styles never read.
import { useSyncExternalStore } from 'react';

export type AgentTheme = 'light' | 'dark';

const listeners = new Set<() => void>();
const read = (): AgentTheme => (document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');

export function applyAgentTheme(mode: AgentTheme) {
  try {
    localStorage.setItem('theme', mode);
  } catch {}
  document.documentElement.setAttribute('data-theme', mode);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', mode === 'dark' ? '#0E1015' : '#FFFFFF');
  listeners.forEach((f) => f());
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
