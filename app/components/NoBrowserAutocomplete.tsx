'use client';

import { useEffect } from 'react';

// App-wide: stop the browser's saved-entries popup (Chrome's "previously
// typed" list) from opening over our own dropdowns and fields — it showed
// stale brands/amounts on top of the record forms. Every text-like input
// without its own autocomplete gets autocomplete="off". Inputs that set
// autoComplete themselves (Login, Change Password — password-manager
// support) are left alone.
//
// Applied when a field is pressed or focused (capture phase, before the
// browser opens its suggestions) — never ahead of time. Stamping every input
// on mount raced React's hydration: page content inside a Suspense boundary
// hydrates after this root-level effect, so the server HTML no longer matched
// ("A tree hydrated but some attributes … autocomplete") on any SSR'd input.
const SELECTOR = 'input:not([autocomplete]):not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=range]), textarea:not([autocomplete])';

export default function NoBrowserAutocomplete() {
  useEffect(() => {
    const stamp = (e: Event) => {
      const el = e.target;
      if (el instanceof Element && el.matches(SELECTOR)) el.setAttribute('autocomplete', 'off');
    };
    document.addEventListener('pointerdown', stamp, true);
    document.addEventListener('focusin', stamp, true);
    return () => {
      document.removeEventListener('pointerdown', stamp, true);
      document.removeEventListener('focusin', stamp, true);
    };
  }, []);
  return null;
}
