'use client';

// Android back for the agent app — the design's History API pattern
// (pushState a marker entry when an overlay opens, history.back() when it
// closes from the UI, popstate = hardware back), generalised to a stack so
// back always closes the top layer first: sheets/dropdowns → ticket detail
// → New ticket (with the discard check).
//
// Next.js copies its own __NA marker into these entries (app-router's
// patched pushState), so popping them restores the same page — no reload.

type Layer = { key: string; onBack: () => boolean }; // onBack: true = closed, false = stay open
const stack: Layer[] = [];
let pendingBacks = 0; // history.back() calls we made, not yet popped
const afterBacks: (() => void)[] = [];
let installed = false;

function flushAfter() {
  if (pendingBacks > 0) return;
  while (afterBacks.length) afterBacks.shift()!();
}

function onPop() {
  if (pendingBacks > 0) {
    pendingBacks--;
    flushAfter();
    return;
  }
  const top = stack[stack.length - 1];
  if (!top) return;
  if (top.onBack()) stack.pop();
  else history.pushState({ ag: top.key }, ''); // stays open (e.g. discard dialog shown)
}

function install() {
  if (installed) return;
  installed = true;
  window.addEventListener('popstate', onPop);
}

// Run fn once every history.back() we started has been popped.
export function afterHistorySettles(fn: () => void) {
  afterBacks.push(fn);
  flushAfter();
}

export function pushLayer(key: string, onBack: () => boolean) {
  install();
  afterHistorySettles(() => {
    if (stack.some((l) => l.key === key)) return;
    stack.push({ key, onBack });
    history.pushState({ ag: key }, '');
  });
}

// Closing from the UI (×, Back, backdrop): drop the layer and its history
// entry. `then` runs after the entry is gone (safe to navigate / push).
export function popLayer(key: string, then?: () => void) {
  const i = stack.findIndex((l) => l.key === key);
  if (i >= 0) {
    // also drops anything opened above it
    const n = stack.length - i;
    stack.splice(i);
    pendingBacks += 1; // one go(-n) = one popstate
    history.go(-n);
  }
  if (then) afterHistorySettles(then);
}

export function hasLayer(key: string) {
  return stack.some((l) => l.key === key);
}
