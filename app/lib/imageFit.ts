// Image viewer sizing (staff ticket chat). Scales are fractions of the
// image's natural size: 1 = 100% (actual pixels).

export const VIEWER_MAX_SCALE = 3; // 300%
export const VIEWER_MARGIN = 16; // px kept free around the image at fit

/**
 * The scale at which the whole image is visible inside the box, centred,
 * aspect ratio kept — never above 1, so small images aren't blown up.
 * `turned` = rotated 90°/270° (width and height swap on screen).
 */
export function fitScale(natural: { w: number; h: number }, box: { w: number; h: number }, turned = false): number {
  const w = turned ? natural.h : natural.w;
  const h = turned ? natural.w : natural.h;
  if (w <= 0 || h <= 0) return 1;
  const bw = Math.max(1, box.w - VIEWER_MARGIN * 2);
  const bh = Math.max(1, box.h - VIEWER_MARGIN * 2);
  return Math.min(1, bw / w, bh / h);
}

/** Zoom range for an image: from its fit scale up to 300% (or fit, if fit were ever larger). */
export function zoomRange(fit: number): { min: number; max: number } {
  return { min: fit, max: Math.max(VIEWER_MAX_SCALE, fit) };
}

export function clampScale(scale: number, fit: number): number {
  const { min, max } = zoomRange(fit);
  return Math.min(max, Math.max(min, scale));
}
