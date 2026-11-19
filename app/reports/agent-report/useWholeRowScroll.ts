'use client';

// Whole rows only (explicit instruction): the mouse wheel / trackpad moves a
// table box straight from one row stop to the next — instant, no smooth
// "settling" — 3 rows per wheel notch like Excel. Scrollbar drags and
// keyboard scrolling are squared up to the nearest stop once they stop.
// Sideways scrolling is left alone.
import { useEffect, type RefObject } from 'react';

const PX_PER_ROW = 33; // a 100px wheel notch ≈ 3 rows

// Top of `el` inside the box's scrolled content, in px (layout-based, so a
// sticky element's stuck position doesn't skew it — callers pass non-sticky
// elements: a <tbody> or a plain row).
export function contentTop(box: HTMLElement, el: Element): number {
  return el.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientTop + box.scrollTop;
}

// Box height = header + footer + a whole number of rows, at most `max`, so
// the bottom edge also lands on a row boundary.
export function fitBoxToRows(box: HTMLElement, headH: number, footH: number, rowH: number, max: number) {
  if (rowH <= 0) return;
  const borders = box.offsetHeight - box.clientHeight;
  const fit = Math.max(1, Math.floor((max - headH - footH - borders) / rowH));
  box.style.maxHeight = `${headH + footH + fit * rowH + borders}px`;
}

export function useWholeRowScroll(boxRef: RefObject<HTMLElement | null>, getStops: () => number[], active: boolean) {
  useEffect(() => {
    const box = boxRef.current;
    if (!box || !active) return;
    let acc = 0;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;

    function stops(): number[] {
      const max = box!.scrollHeight - box!.clientHeight;
      const set = new Set<number>([0, max]);
      for (const s of getStops()) set.add(Math.round(s));
      return [...set].filter((s) => s >= 0 && s <= max).sort((a, b) => a - b);
    }

    function onWheel(e: WheelEvent) {
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
      if (box!.scrollHeight <= box!.clientHeight) return; // nothing to scroll: let the page scroll
      e.preventDefault();
      const unit = e.deltaMode === 1 ? PX_PER_ROW : e.deltaMode === 2 ? box!.clientHeight : 1;
      acc += e.deltaY * unit;
      const steps = Math.trunc(acc / PX_PER_ROW);
      if (steps === 0) return;
      acc -= steps * PX_PER_ROW;
      const list = stops();
      let i = 0;
      for (let k = 0; k < list.length; k++) if (list[k] <= box!.scrollTop + 1) i = k;
      box!.scrollTop = list[Math.min(list.length - 1, Math.max(0, i + steps))];
    }

    function onScroll() {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        const list = stops();
        const top = box!.scrollTop;
        if (list.some((s) => Math.abs(s - top) <= 1)) return;
        box!.scrollTop = list.reduce((best, s) => (Math.abs(s - top) < Math.abs(best - top) ? s : best), list[0]);
      }, 120);
    }

    box.addEventListener('wheel', onWheel, { passive: false });
    box.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(settleTimer);
      box.removeEventListener('wheel', onWheel);
      box.removeEventListener('scroll', onScroll);
    };
  }, [boxRef, getStops, active]);
}
