// Chat images, Telegram style — shared by the staff chat and the agent app.
//
// - One image: keeps its aspect ratio inside a 260 × 320 box (never cropped,
//   never enlarged past its stored size).
// - Several image-only messages in a row from the same person, sent close
//   together, show as one album: justified rows (each row the same height,
//   widths by aspect ratio), like a Telegram album.

export const CHAT_IMG_MAX_W = 260;
export const CHAT_IMG_MAX_H = 320;
export const ALBUM_GAP_PX = 2;
/** Next image joins the album when sent within this long of the previous one. */
export const ALBUM_WINDOW_MS = 60_000;
export const ALBUM_MAX = 10;
// Fallback size for older images with no stored dimensions.
const UNKNOWN = { w: 240, h: 180 };

/** On-screen size of a single image: fits the box, aspect kept, not upscaled. */
export function singleImageSize(w: number | null | undefined, h: number | null | undefined): { w: number; h: number } {
  if (!w || !h) return UNKNOWN;
  const s = Math.min(1, CHAT_IMG_MAX_W / w, CHAT_IMG_MAX_H / h);
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

export type AlbumMsg = {
  id: number;
  senderRole: string;
  senderId?: number | null;
  createdAt: string;
  attachmentUrl: string | null;
  message: string;
  replyTo?: unknown;
};

const imageOnly = (m: AlbumMsg) => !!m.attachmentUrl && !m.message && !m.replyTo;
const sameDay = (a: string, b: string) => new Date(a).toDateString() === new Date(b).toDateString();

/**
 * Groups the thread into albums. Returns, for each message that starts an
 * album of 2+, the ids in it; members after the first map to null (rendered
 * by the album). `breakBefore(id)` = something is drawn between messages
 * (e.g. the unread divider), so an album must not cross it; `breakAfter(id)`
 * likewise for something drawn after a message (e.g. "Seen by").
 */
export function groupAlbums<M extends AlbumMsg>(
  messages: M[],
  breakBefore: (id: number) => boolean = () => false,
  breakAfter: (id: number) => boolean = () => false
): Map<number, M[] | null> {
  const out = new Map<number, M[] | null>();
  let run: M[] = [];
  const flush = () => {
    if (run.length > 1) {
      out.set(run[0].id, run);
      for (const m of run.slice(1)) out.set(m.id, null);
    }
    run = [];
  };
  for (const m of messages) {
    const prev = run[run.length - 1];
    const joins =
      prev &&
      imageOnly(m) &&
      run.length < ALBUM_MAX &&
      m.senderRole === prev.senderRole &&
      (m.senderId ?? null) === (prev.senderId ?? null) &&
      sameDay(prev.createdAt, m.createdAt) &&
      new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() <= ALBUM_WINDOW_MS &&
      !breakAfter(prev.id) &&
      !breakBefore(m.id);
    if (!joins) {
      flush();
      if (imageOnly(m)) run = [m];
      continue;
    }
    run.push(m);
  }
  flush();
  return out;
}

export type AlbumCell = { w: number; h: number };
export type AlbumRow = { h: number; cells: AlbumCell[] };

// How many images go on each row: 2 → [2], 3 → [1,2], 4 → [2,2], 5 → [2,3],
// 6 → [3,3], 7 → [2,2,3], … (never more than 3 on a row).
function rowSizes(n: number): number[] {
  if (n <= 2) return [n];
  if (n === 3) return [1, 2];
  if (n === 4) return [2, 2];
  const rows = Math.ceil(n / 3);
  const base = Math.floor(n / rows);
  const sizes = Array.from({ length: rows }, () => base);
  for (let i = 0, extra = n - base * rows; extra > 0; i = (i + 1) % rows, extra--) sizes[rows - 1 - i]++;
  return sizes;
}

/**
 * Justified album layout, `width` wide: each row's images share one height so
 * the row fills the width exactly; the cells crop (object-fit: cover) only as
 * much as the row height clamp needs.
 */
export function albumLayout(sizes: { w: number | null | undefined; h: number | null | undefined }[], width = CHAT_IMG_MAX_W, gap = ALBUM_GAP_PX): AlbumRow[] {
  // Ratios clamped to 0.75–2 so no tile gets too thin next to a wide one.
  const ratios = sizes.map((s) => (s.w && s.h ? Math.min(2, Math.max(0.75, s.w / s.h)) : UNKNOWN.w / UNKNOWN.h));
  const rows: AlbumRow[] = [];
  let i = 0;
  for (const count of rowSizes(ratios.length)) {
    const rs = ratios.slice(i, i + count);
    i += count;
    const inner = width - gap * (count - 1);
    const sum = rs.reduce((a, r) => a + r, 0);
    const h = Math.round(Math.min(count === 1 ? 200 : 180, Math.max(90, inner / sum)));
    // Widths by ratio, rounded so the row adds up to exactly `width`.
    let used = 0;
    const cells = rs.map((r, k) => {
      const w = k === count - 1 ? inner - used : Math.round((inner * r) / sum);
      used += w;
      return { w, h };
    });
    rows.push({ h, cells });
  }
  return rows;
}
