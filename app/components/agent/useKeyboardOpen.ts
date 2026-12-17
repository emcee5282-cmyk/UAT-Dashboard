'use client';

// True while the phone's on-screen keyboard is up. The bottom nav is
// position:fixed;bottom:0, so when the keyboard shrinks the viewport (Android
// browsers and the Notes app) it would ride up and sit on top of the keyboard.
// AgentShell hides it while this is true.
//
// "Up" = a text field has focus AND the visible height dropped well below the
// tallest height seen at this width. Both are needed: Android's back button
// closes the keyboard without blurring the field (focus alone would keep the
// nav hidden), and a desktop window being resized isn't a keyboard (height
// alone would hide it).

import { useEffect, useState } from 'react';

const NOT_TEXT = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color', 'hidden', 'image']);
const MIN_DROP = 120; // px — smaller changes are browser toolbars, not a keyboard

function isTextField(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !NOT_TEXT.has(el.type);
  return el instanceof HTMLElement && el.isContentEditable;
}

export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const vv = window.visualViewport;
    let width = window.innerWidth;
    let tallest = 0;

    const check = () => {
      if (window.innerWidth !== width) {
        // Rotated or resized sideways: start measuring again.
        width = window.innerWidth;
        tallest = 0;
      }
      const h = Math.min(window.innerHeight, vv ? vv.height : Infinity);
      const focused = isTextField(document.activeElement);
      // Only learn the full height while no field is focused, so a keyboard
      // that was already up when we started can't become the baseline.
      if (!focused || tallest === 0) tallest = Math.max(tallest, h);
      setOpen(focused && tallest - h > MIN_DROP);
    };
    // focusout fires before the next element gets focus — look a tick later.
    const later = () => setTimeout(check, 0);

    check();
    window.addEventListener('resize', check);
    vv?.addEventListener('resize', check);
    document.addEventListener('focusin', later);
    document.addEventListener('focusout', later);
    return () => {
      window.removeEventListener('resize', check);
      vv?.removeEventListener('resize', check);
      document.removeEventListener('focusin', later);
      document.removeEventListener('focusout', later);
    };
  }, []);

  return open;
}
