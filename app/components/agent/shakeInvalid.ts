// Agent app forms: tapping Submit with a required field still empty shakes
// every element marked `.err` inside `root` and scrolls the first one into
// view, so the agent sees what is missing. Uses the Web Animations API so a
// second tap shakes again (a CSS class would only animate once). No shake
// under reduced motion — the red outline alone still shows the field.
export function shakeInvalid(root: HTMLElement | null) {
  if (!root) return;
  // Wait one frame so React has painted the `.err` classes set in the same tap.
  requestAnimationFrame(() => {
    const els = [...root.querySelectorAll<HTMLElement>('.err')];
    if (els.length === 0) return;
    els[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const el of els) {
      el.animate(
        [
          { transform: 'translateX(0)' },
          { transform: 'translateX(-6px)' },
          { transform: 'translateX(6px)' },
          { transform: 'translateX(-4px)' },
          { transform: 'translateX(4px)' },
          { transform: 'translateX(0)' },
        ],
        { duration: 380, easing: 'ease-in-out' }
      );
    }
  });
}
