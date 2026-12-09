'use client';

// Agent app chat extras (Messenger-style):
// - ImageViewer: full-screen photo inside the app (never a new page) —
//   thumbnail first, full image over it; pinch / double-tap zoom, drag to
//   pan when zoomed, swipe down to close; Download.
// - ActionSheet: long-press menu (Reply, Download).
// - useBubbleGestures: swipe a bubble right to reply, long-press for the menu.
// - ReplyQuote: the quoted message inside a bubble / the composer bar.
// - downloadImage: saves the full image with a readable file name.
import { useEffect, useRef, useState } from 'react';
import { I, Svg } from './icons';
import type { G } from './i18n';
import { BACKGROUND_POLL_HEADERS } from '@/app/lib/auth/backgroundPoll';
import { saveBlob } from '@/app/lib/saveBlob';

export type ReplyPreview = { id: number; senderRole: 'leader' | 'staff' | 'system'; text: string; hasImage: boolean };

/* ---------------- download ---------------- */
// Downloads never count as session activity (same as polls).
export async function downloadImage(url: string, baseName: string): Promise<void> {
  const res = await fetch(url, { cache: 'force-cache', headers: BACKGROUND_POLL_HEADERS });
  if (!res.ok) throw new Error('download');
  const blob = await res.blob();
  const ext = ((blob.type.split('/')[1] || 'jpg').split(';')[0] || 'jpg').replace('jpeg', 'jpg');
  await saveBlob(blob, `${baseName}.${ext}`);
}

/* ---------------- quote ---------------- */
export function ReplyQuote({ r, g, onJump }: { r: ReplyPreview; g: G; onJump?: (id: number) => void }) {
  const who = r.senderRole === 'leader' ? g('you') : 'Admin';
  return (
    <button
      type="button"
      className="q"
      onClick={(e) => {
        e.stopPropagation();
        onJump?.(r.id);
      }}
    >
      <b>{who}</b>
      <span>{r.text || (r.hasImage ? '📷 ' + g('photo') : '')}</span>
    </button>
  );
}

/* ---------------- swipe to reply + long press ---------------- */
const SWIPE_MAX = 72;
const SWIPE_TRIGGER = 56;
const LONG_PRESS_MS = 450;

export function useBubbleGestures({ onReply, onLongPress }: { onReply?: () => void; onLongPress?: () => void }) {
  const [dx, setDx] = useState(0);
  const st = useRef<{ x: number; y: number; id: number; horiz: boolean | null; timer: ReturnType<typeof setTimeout> | null; fired: boolean } | null>(null);
  const suppressClick = useRef(false);

  const end = () => {
    const s = st.current;
    if (s?.timer) clearTimeout(s.timer);
    if (s && s.horiz && dxRef.current >= SWIPE_TRIGGER) onReply?.();
    st.current = null;
    setDx(0);
    dxRef.current = 0;
  };
  const dxRef = useRef(0);

  return {
    dx,
    // the click after a long press / swipe must not also open the photo
    consumeClick: () => {
      const v = suppressClick.current;
      suppressClick.current = false;
      return v;
    },
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const timer = onLongPress
          ? setTimeout(() => {
              if (!st.current || st.current.horiz) return;
              st.current.fired = true;
              suppressClick.current = true;
              navigator.vibrate?.(15);
              onLongPress();
            }, LONG_PRESS_MS)
          : null;
        st.current = { x: e.clientX, y: e.clientY, id: e.pointerId, horiz: null, timer, fired: false };
      },
      onPointerMove: (e: React.PointerEvent) => {
        const s = st.current;
        if (!s || s.id !== e.pointerId || s.fired) return;
        const mx = e.clientX - s.x;
        const my = e.clientY - s.y;
        if (s.horiz === null && (Math.abs(mx) > 8 || Math.abs(my) > 8)) {
          s.horiz = Math.abs(mx) > Math.abs(my) && mx > 0 && !!onReply;
          if (s.timer) clearTimeout(s.timer);
          if (!s.horiz) {
            st.current = null; // vertical scroll — let the page have it
            return;
          }
        }
        if (s.horiz) {
          suppressClick.current = true;
          const v = Math.max(0, Math.min(SWIPE_MAX, mx * 0.75));
          dxRef.current = v;
          setDx(v);
        }
      },
      onPointerUp: end,
      onPointerCancel: end,
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(), // no native "save image" menu
    },
  };
}

/* ---------------- action sheet (long press) ---------------- */
export function ActionSheet({
  open,
  onClose,
  items,
}: {
  open: boolean;
  onClose: () => void;
  items: { key: string; label: string; icon: string; onClick: () => void }[];
}) {
  return (
    <>
      <div className={`bs-bg${open ? ' open' : ''}`} onClick={onClose} />
      <div className={`bs ma${open ? ' open' : ''}`} role="menu">
        <div className="bs-grab" />
        {items.map((it) => (
          <button key={it.key} type="button" className="ma-row" role="menuitem" onClick={it.onClick}>
            <Svg inner={it.icon} size={20} join />
            <span>{it.label}</span>
          </button>
        ))}
      </div>
    </>
  );
}

/* ---------------- full-screen image viewer ---------------- */
const MAX_ZOOM = 4;
const DOUBLE_TAP_ZOOM = 2.5;

export function ImageViewer({
  open,
  thumb,
  full,
  who,
  when,
  onClose,
  onDownload,
  g,
}: {
  open: boolean;
  thumb: string | null;
  full: string | null;
  who: string;
  when: string;
  onClose: () => void;
  onDownload: () => void;
  g: G;
}) {
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState({ s: 1, x: 0, y: 0 });
  const [dragY, setDragY] = useState(0);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ startDist: number; startS: number; startX: number; startY: number; px: number; py: number; mx: number; my: number; moved: boolean } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [touching, setTouching] = useState(false); // no easing while a finger is down
  const lastTap = useRef(0);
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  });
  // Gesture updates write the ref at once: a finger lifting a frame later must
  // continue from where the image is now, not from the last render.
  const commit = (v: { s: number; x: number; y: number }) => {
    viewRef.current = v;
    setView(v);
  };

  // new photo → reset
  const [prevFull, setPrevFull] = useState(full);
  if (full !== prevFull) {
    setPrevFull(full);
    setLoaded(false);
    setView({ s: 1, x: 0, y: 0 });
    setDragY(0);
  }

  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [open, onClose]);

  const dist = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  // Midpoint of the two fingers, relative to the stage centre (where x/y = 0).
  const mid = () => {
    const [a, b] = [...pointers.current.values()];
    const r = stageRef.current?.getBoundingClientRect();
    const cx = r ? r.left + r.width / 2 : window.innerWidth / 2;
    const cy = r ? r.top + r.height / 2 : window.innerHeight / 2;
    return { x: (a.x + b.x) / 2 - cx, y: (a.y + b.y) / 2 - cy };
  };

  const onDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const v = viewRef.current;
    const two = pointers.current.size === 2;
    const m = two ? mid() : { x: 0, y: 0 };
    gesture.current = { startDist: two ? dist() : 0, startS: v.s, startX: v.x, startY: v.y, px: e.clientX, py: e.clientY, mx: m.x, my: m.y, moved: two || !!gesture.current?.moved };
    setTouching(true);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g0 = gesture.current;
    if (pointers.current.size === 2 && g0.startDist) {
      // Pinch: zoom around the point between the fingers (it stays under them).
      const s = Math.max(1, Math.min(MAX_ZOOM, (g0.startS * dist()) / g0.startDist));
      const m = mid();
      const k = s / g0.startS;
      commit(s === 1 ? { s: 1, x: 0, y: 0 } : { s, x: m.x - (g0.mx - g0.startX) * k, y: m.y - (g0.my - g0.startY) * k });
    } else if (pointers.current.size === 1) {
      const mx = e.clientX - g0.px;
      const my = e.clientY - g0.py;
      if (Math.hypot(mx, my) > 10) g0.moved = true;
      if (viewRef.current.s > 1) commit({ ...viewRef.current, x: g0.startX + mx, y: g0.startY + my });
      else setDragY(Math.max(0, my)); // swipe down to close
    }
  };
  const onUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size > 0) {
      // one finger left after a pinch: continue as a pan from here
      const [p] = [...pointers.current.values()];
      const v = viewRef.current;
      gesture.current = { startDist: 0, startS: v.s, startX: v.x, startY: v.y, px: p.x, py: p.y, mx: 0, my: 0, moved: true };
      return;
    }
    const g0 = gesture.current;
    gesture.current = null;
    setTouching(false);
    if (dragY > 110) {
      setDragY(0);
      onClose();
      return;
    }
    setDragY(0);
    // double tap: zoom in at that point / back to fit
    const moved = g0 ? (g0.moved ? 99 : Math.hypot(e.clientX - g0.px, e.clientY - g0.py)) : 99;
    // A tap on the dark area around the photo closes it (Back does too).
    if (moved < 10 && e.target === e.currentTarget && viewRef.current.s <= 1) {
      lastTap.current = 0;
      onClose();
      return;
    }
    if (moved < 10) {
      const now = Date.now();
      if (now - lastTap.current < 300) {
        lastTap.current = 0;
        const v = viewRef.current;
        commit(
          v.s > 1
            ? { s: 1, x: 0, y: 0 }
            : { s: DOUBLE_TAP_ZOOM, x: (window.innerWidth / 2 - e.clientX) * (DOUBLE_TAP_ZOOM - 1), y: (window.innerHeight / 2 - e.clientY) * (DOUBLE_TAP_ZOOM - 1) }
        );
      } else lastTap.current = now;
    }
  };

  const transform = `translate(${view.x}px, ${view.y + dragY}px) scale(${view.s})`;
  return (
    <div className={`iv${open ? ' open' : ''}`} role="dialog" aria-modal="true" aria-label={g('photo')} style={{ background: `rgba(0,0,0,${dragY ? Math.max(0.35, 1 - dragY / 400) : 1})` }}>
      <div className="iv-top">
        <button type="button" className="iv-btn" aria-label="Close" onClick={onClose}>
          <Svg inner={I.x} size={20} sw={2.4} />
        </button>
        <div className="iv-meta">
          <b>{who}</b>
          <span>{when}</span>
        </div>
        <button type="button" className="iv-btn" aria-label={g('download')} onClick={onDownload}>
          <Svg inner={I.download} size={20} sw={2.2} join />
        </button>
      </div>
      <div ref={stageRef} className={`iv-stage${touching ? ' touching' : ''}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        {thumb && !loaded && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="iv-img" src={thumb} alt="" style={{ transform }} draggable={false} />
        )}
        {full && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className={`iv-img${loaded ? '' : ' loading'}`} src={full} alt="" style={{ transform }} draggable={false} onLoad={() => setLoaded(true)} />
        )}
      </div>
    </div>
  );
}


/* ---------------- Messenger-style overlay scrollbar ---------------- */
// The design hides native scrollbars app-wide; the chat gets a thin bar on
// the right that appears while scrolling (or hovering) and fades ~1 s after,
// sized to the thread and draggable. Updated straight on the DOM (no React
// re-render per scroll frame).
const SB_MIN_THUMB = 36;
const SB_HIDE_MS = 1000;

export function OverlayScrollbar({ target }: { target: React.RefObject<HTMLElement | null> }) {
  const track = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = target.current;
    const tr = track.current;
    const th = thumb.current;
    if (!el || !tr || !th) return;
    let raf = 0;
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    let dragging: { y: number; top: number } | null = null;
    let thumbH = SB_MIN_THUMB;

    const layout = () => {
      raf = 0;
      const sh = el.scrollHeight;
      const ch = el.clientHeight;
      const can = sh > ch + 1;
      tr.style.display = can ? '' : 'none';
      if (!can) return;
      const trackH = tr.clientHeight;
      thumbH = Math.max(SB_MIN_THUMB, (trackH * ch) / sh);
      const top = (el.scrollTop / (sh - ch)) * (trackH - thumbH);
      th.style.height = `${thumbH}px`;
      th.style.transform = `translateY(${Math.max(0, Math.min(trackH - thumbH, top))}px)`;
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(layout);
    };
    const show = () => {
      tr.classList.add('on');
      clearTimeout(hideTimer);
      if (!dragging) hideTimer = setTimeout(() => tr.classList.remove('on'), SB_HIDE_MS);
    };
    const onScroll = () => {
      schedule();
      show();
    };
    const onEnter = () => {
      schedule();
      show();
    };

    // drag the thumb to scroll
    const onDown = (e: PointerEvent) => {
      e.preventDefault();
      th.setPointerCapture(e.pointerId);
      dragging = { y: e.clientY, top: el.scrollTop };
      tr.classList.add('on', 'drag');
      clearTimeout(hideTimer);
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const range = tr.clientHeight - thumbH;
      if (range <= 0) return;
      el.scrollTop = dragging.top + ((e.clientY - dragging.y) * (el.scrollHeight - el.clientHeight)) / range;
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = null;
      tr.classList.remove('drag');
      show();
    };

    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('mouseenter', onEnter);
    th.addEventListener('pointerdown', onDown);
    th.addEventListener('pointermove', onMove);
    th.addEventListener('pointerup', onUp);
    th.addEventListener('pointercancel', onUp);
    // thread grows/shrinks (new messages, older page, images loading, resize)
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    const mo = new MutationObserver(schedule);
    mo.observe(el, { childList: true, subtree: true });
    layout();
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(hideTimer);
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('mouseenter', onEnter);
      th.removeEventListener('pointerdown', onDown);
      th.removeEventListener('pointermove', onMove);
      th.removeEventListener('pointerup', onUp);
      th.removeEventListener('pointercancel', onUp);
      ro.disconnect();
      mo.disconnect();
    };
  }, [target]);

  return (
    <div ref={track} className="td-sb" aria-hidden="true">
      <div ref={thumb} className="td-sb-thumb" />
    </div>
  );
}
