'use client';

// Full-screen slip viewer (agent app → Missing → Slip Proof → tap the image).
// - opens at FIT: the whole slip, centred, never cropped
// - two fingers: pinch zoom (1×–5×, anchored between the fingers) + pan
// - one finger when zoomed: pan; double-tap: zoom 2.5× at that spot / back to fit
// - one finger swipe at fit: the slip follows the finger and the backdrop
//   fades; let go past ~100px (or a quick flick) = back to the preview
// - × button, Esc and Android back close it too (own back-stack layer)
// Gestures write the transform straight to the DOM (no React re-render per move).
import { useEffect, useRef } from 'react';
import { popLayer, pushLayer } from '@/app/components/agent/backStack';

type Pt = { x: number; y: number };
const MAX = 5;
const DISMISS_PX = 100;

export default function SlipViewer({ url, onClose }: { url: string; onClose: () => void }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const d = dlg.current!;
    const st = stage.current!;
    const im = img.current!;
    d.showModal();
    st.focus({ preventScroll: true }); // not the × (it would show a focus ring)
    pushLayer('ms-zoom', () => {
      d.close();
      return true;
    });
    const onDlgClose = () => {
      // 'close' is queued, so a remount (StrictMode) can get the old one after re-opening
      if (d.open) return;
      popLayer('ms-zoom');
      onCloseRef.current();
    };
    d.addEventListener('close', onDlgClose);

    // view state: scale s, translation (tx,ty) of the image centre from the stage centre
    let s = 1, tx = 0, ty = 0, fitW = 0, fitH = 0;
    let drag = 0; // swipe-to-close offset feeds the backdrop fade
    const ptrs = new Map<number, Pt>();
    let start = { s: 1, tx: 0, ty: 0, dist: 1, mid: { x: 0, y: 0 } as Pt, t: 0 };
    let mode: 'none' | 'pan' | 'pinch' | 'swipe' = 'none';
    let lastTap = 0, lastTapPt: Pt = { x: 0, y: 0 }, moved = false;

    const box = () => st.getBoundingClientRect();
    const clampPan = () => {
      const r = box();
      const mx = Math.max(0, (fitW * s - r.width) / 2);
      const my = Math.max(0, (fitH * s - r.height) / 2);
      tx = Math.min(mx, Math.max(-mx, tx));
      ty = Math.min(my, Math.max(-my, ty));
    };
    const paint = (anim: boolean) => {
      im.classList.toggle('anim', anim);
      im.style.transform = `translate(${tx}px,${ty}px) scale(${s})`;
      d.style.setProperty('--bg-a', String(Math.max(0.15, 1 - drag / 320)));
    };
    const fit = () => {
      const r = box();
      if (!im.naturalWidth || !r.width) return;
      const k = Math.min(r.width / im.naturalWidth, r.height / im.naturalHeight);
      fitW = im.naturalWidth * k;
      fitH = im.naturalHeight * k;
      im.style.width = `${fitW}px`;
      im.style.height = `${fitH}px`;
      im.style.left = `${(r.width - fitW) / 2}px`;
      im.style.top = `${(r.height - fitH) / 2}px`;
      clampPan();
      paint(false);
    };
    // zoom to `ns` keeping the screen point p (stage coords from centre) fixed
    const zoomAt = (ns: number, p: Pt, from = { s, tx, ty }) => {
      ns = Math.min(MAX, Math.max(1, ns));
      tx = p.x - (p.x - from.tx) * (ns / from.s);
      ty = p.y - (p.y - from.ty) * (ns / from.s);
      s = ns;
      if (s === 1) { tx = 0; ty = 0; }
      clampPan();
    };
    const local = (e: { clientX: number; clientY: number }): Pt => {
      const r = box();
      return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
    };
    const pair = () => {
      const [a, b] = [...ptrs.values()];
      return { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    };
    const begin = () => {
      if (ptrs.size >= 2) {
        const p = pair();
        mode = 'pinch';
        start = { s, tx, ty, dist: p.dist, mid: p.mid, t: Date.now() };
      } else if (ptrs.size === 1) {
        const p = [...ptrs.values()][0];
        mode = s > 1.01 ? 'pan' : 'swipe';
        start = { s, tx, ty, dist: 1, mid: p, t: Date.now() };
      } else mode = 'none';
    };

    const down = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('button')) return;
      st.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, local(e));
      if (ptrs.size === 1) moved = false;
      begin();
    };
    const move = (e: PointerEvent) => {
      if (!ptrs.has(e.pointerId)) return;
      ptrs.set(e.pointerId, local(e));
      if (mode === 'pinch' && ptrs.size >= 2) {
        const p = pair();
        // scale about the starting midpoint, then follow the midpoint (two-finger pan)
        zoomAt(start.s * (p.dist / start.dist), start.mid, start);
        tx += p.mid.x - start.mid.x;
        ty += p.mid.y - start.mid.y;
        clampPan();
        moved = true;
        paint(false);
      } else if (mode === 'pan' || mode === 'swipe') {
        const p = [...ptrs.values()][0];
        const dx = p.x - start.mid.x, dy = p.y - start.mid.y;
        if (Math.hypot(dx, dy) > 6) moved = true;
        tx = start.tx + dx;
        ty = start.ty + dy;
        if (mode === 'pan') clampPan();
        else drag = Math.hypot(tx, ty);
        paint(false);
      }
    };
    const up = (e: PointerEvent) => {
      if (!ptrs.has(e.pointerId)) return;
      const endPt = ptrs.get(e.pointerId)!;
      ptrs.delete(e.pointerId);
      if (mode === 'swipe' && ptrs.size === 0) {
        const dt = Math.max(1, Date.now() - start.t);
        if (drag > DISMISS_PX || (drag > 40 && drag / dt > 0.6)) {
          d.close();
          return;
        }
        tx = 0; ty = 0; drag = 0;
        paint(true);
      }
      if (mode === 'pinch' && s < 1.01) { s = 1; tx = 0; ty = 0; paint(true); }
      // double-tap toggles fit ↔ 2.5× at the tapped spot
      if (ptrs.size === 0 && !moved) {
        const now = Date.now();
        if (now - lastTap < 300 && Math.hypot(endPt.x - lastTapPt.x, endPt.y - lastTapPt.y) < 30) {
          if (s > 1.01) { s = 1; tx = 0; ty = 0; clampPan(); }
          else zoomAt(2.5, endPt);
          drag = 0;
          paint(true);
          lastTap = 0;
        } else {
          lastTap = now;
          lastTapPt = endPt;
        }
      }
      begin(); // a finger left a pinch → carry on panning with the other one
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(s * Math.exp(-e.deltaY / 300), local(e));
      paint(false);
    };

    st.addEventListener('pointerdown', down);
    st.addEventListener('pointermove', move);
    st.addEventListener('pointerup', up);
    st.addEventListener('pointercancel', up);
    st.addEventListener('wheel', wheel, { passive: false });
    im.addEventListener('load', fit);
    window.addEventListener('resize', fit);
    if (im.complete) fit();
    return () => {
      st.removeEventListener('pointerdown', down);
      st.removeEventListener('pointermove', move);
      st.removeEventListener('pointerup', up);
      st.removeEventListener('pointercancel', up);
      st.removeEventListener('wheel', wheel);
      im.removeEventListener('load', fit);
      window.removeEventListener('resize', fit);
      d.removeEventListener('close', onDlgClose);
      if (d.open) d.close();
      popLayer('ms-zoom');
    };
  }, []);

  return (
    <dialog ref={dlg} className="ms-zoom" aria-label="Slip proof, full view">
      <div ref={stage} className="ms-zoom-st" tabIndex={-1}>
        {/* eslint-disable-next-line @next/next/no-img-element -- external slip link, shown as-is */}
        <img ref={img} src={url} alt="Slip proof" referrerPolicy="no-referrer" draggable={false} />
      </div>
      <button type="button" className="ms-zoom-x" aria-label="Close" onClick={() => dlg.current?.close()}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </dialog>
  );
}
