'use client';

// Full-screen slip viewer (agent app → Missing → Slip Proof → tap the slip).
// Same gestures for an image and a video slip:
// - opens at FIT: the whole slip, centred, never cropped
// - two fingers: pinch zoom (1×–5×, anchored between the fingers) + pan
// - one finger when zoomed: pan
// - one finger swipe at fit: the slip follows the finger and the backdrop
//   fades; let go past ~100px (or a quick flick) = back to the preview
// - × button, Esc and Android back close it too (own back-stack layer)
// Image: double-tap zooms 2.5× at that spot / back to fit.
// Video: plays on open, from where the preview was; a tap plays/pauses; bottom bar = play/pause, seek, time
// (the native controls would fight the gestures, so they're replaced).
// Gestures write the transform straight to the DOM (no React re-render per move).
import { useEffect, useRef, useState } from 'react';
import { popLayer, pushLayer } from '@/app/components/agent/backStack';
import { useMissingT } from './missingI18n';

type Pt = { x: number; y: number };
const MAX = 5;
const DISMISS_PX = 100;

const clock = (sec: number) => {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

export default function SlipViewer({
  url,
  video = false,
  startAt = 0,
  muted = false,
  onClose,
}: {
  url: string;
  video?: boolean;
  startAt?: number; // video: carry on from the preview's position
  muted?: boolean;
  onClose: (videoTime?: number) => void; // video: hands the position back to the preview
}) {
  const { m } = useMissingT();
  const dlg = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const media = useRef<HTMLImageElement & HTMLVideoElement>(null);
  const startRef = useRef({ startAt, muted }); // read once, on open
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  // video bar state (only re-renders the bar, not the gesture state)
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(0);

  useEffect(() => {
    const d = dlg.current!;
    const st = stage.current!;
    const el = media.current!;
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
      onCloseRef.current(video ? el.currentTime : undefined);
    };
    d.addEventListener('close', onDlgClose);

    const natural = () => (video ? [el.videoWidth, el.videoHeight] : [el.naturalWidth, el.naturalHeight]);

    // view state: scale s, translation (tx,ty) of the slip centre from the stage centre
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
      el.classList.toggle('anim', anim);
      el.style.transform = `translate(${tx}px,${ty}px) scale(${s})`;
      d.style.setProperty('--bg-a', String(Math.max(0.15, 1 - drag / 320)));
    };
    const fit = () => {
      const r = box();
      const [nw, nh] = natural();
      if (!nw || !nh || !r.width) return;
      const k = Math.min(r.width / nw, r.height / nh);
      fitW = nw * k;
      fitH = nh * k;
      el.style.width = `${fitW}px`;
      el.style.height = `${fitH}px`;
      el.style.left = `${(r.width - fitW) / 2}px`;
      el.style.top = `${(r.height - fitH) / 2}px`;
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
      st.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, local(e));
      if (ptrs.size === 1) moved = false;
      else moved = true; // a second finger = never a tap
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
      if (ptrs.size === 0 && !moved && e.type === 'pointerup') {
        if (video) {
          // tap = play / pause
          if (el.paused) void el.play().catch(() => {});
          else el.pause();
        } else {
          // double-tap toggles fit ↔ 2.5× at the tapped spot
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
      }
      begin(); // a finger left a pinch → carry on panning with the other one
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(s * Math.exp(-e.deltaY / 300), local(e));
      paint(false);
    };

    const loaded = video ? 'loadedmetadata' : 'load';
    st.addEventListener('pointerdown', down);
    st.addEventListener('pointermove', move);
    st.addEventListener('pointerup', up);
    st.addEventListener('pointercancel', up);
    st.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener(loaded, fit);
    window.addEventListener('resize', fit);
    if (video ? el.readyState >= 1 : el.complete) fit();
    if (video) {
      el.muted = startRef.current.muted;
      const go = () => {
        if (startRef.current.startAt > 0) el.currentTime = startRef.current.startAt;
        // sound refused → play muted rather than not at all
        void el.play().catch(() => {
          el.muted = true;
          void el.play().catch(() => {});
        });
      };
      if (el.readyState >= 1) go();
      else el.addEventListener('loadedmetadata', go, { once: true });
    }
    return () => {
      st.removeEventListener('pointerdown', down);
      st.removeEventListener('pointermove', move);
      st.removeEventListener('pointerup', up);
      st.removeEventListener('pointercancel', up);
      st.removeEventListener('wheel', wheel);
      el.removeEventListener(loaded, fit);
      window.removeEventListener('resize', fit);
      d.removeEventListener('close', onDlgClose);
      if (video) el.pause();
      if (d.open) d.close();
      popLayer('ms-zoom');
    };
  }, [video]);

  const toggle = () => {
    const v = media.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => {});
    else v.pause();
  };

  return (
    <dialog ref={dlg} className="ms-zoom" aria-label={video ? m('fullVideo') : m('fullSlip')}>
      <div ref={stage} className="ms-zoom-st" tabIndex={-1}>
        {video ? (
          <video
            ref={media}
            src={url}
            playsInline
            preload="auto"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => setDur(e.currentTarget.duration)}
            onDurationChange={(e) => setDur(e.currentTarget.duration)}
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- external slip link, shown as-is
          <img ref={media} src={url} alt="Slip proof" referrerPolicy="no-referrer" draggable={false} />
        )}
      </div>
      <button type="button" className="ms-zoom-x" aria-label={m('close')} onClick={() => dlg.current?.close()}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
      {video && (
        <div className="ms-zoom-bar">
          <button type="button" aria-label={playing ? m('pause') : m('play')} onClick={toggle}>
            {playing ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <rect x="6" y="5" width="4" height="14" rx="1" />
                <rect x="14" y="5" width="4" height="14" rx="1" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" />
              </svg>
            )}
          </button>
          <span>{clock(time)}</span>
          <input
            type="range"
            min={0}
            max={dur || 0}
            step={0.1}
            value={Math.min(time, dur || 0)}
            aria-label={m('seek')}
            onChange={(e) => {
              const v = media.current;
              if (v) v.currentTime = Number(e.target.value);
              setTime(Number(e.target.value));
            }}
          />
          <span>{clock(dur)}</span>
        </div>
      )}
    </dialog>
  );
}
