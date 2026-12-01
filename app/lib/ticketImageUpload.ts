'use client';

// Ticket chat image pipeline, shared by the staff and leader chat pages:
// compress in the browser → thumbnail → upload (POST .../attachments) with
// progress. The message itself is only posted after this resolves, so a
// message never exists without its stored image.

export const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
// Before compression a photo may be bigger — it's shrunk first, and the
// server's 5MB cap applies to what is actually uploaded.
const MAX_PICK_BYTES = 25 * 1024 * 1024;

const COMPRESS_MAX_PX = 1600;
const COMPRESS_QUALITY = 0.8;
const THUMB_MAX_PX = 600;

// Upload watchdogs: fail after 30s without any upload progress, or 3 min
// total even while still moving.
export const UPLOAD_STALL_MS = 30_000;
export const UPLOAD_HARD_CAP_MS = 180_000;
// A text-only send (or the final post after an upload) fails after 30s.
export const SEND_TIMEOUT_MS = 30_000;

export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
  }
}

export function validateImagePick(file: File): string | null {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) return 'Only PNG, JPEG, GIF or WebP images can be sent.';
  if (file.size > MAX_PICK_BYTES) return 'Image is too large.';
  return null;
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

function draw(bitmap: ImageBitmap, maxPx: number, opaque: boolean): HTMLCanvasElement {
  const scale = Math.min(1, maxPx / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (ctx) {
    if (opaque) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

// WebP where the browser can encode it (keeps transparency), else JPEG on
// white. Never makes a file bigger; GIFs are left alone (animation).
async function encode(bitmap: ImageBitmap, maxPx: number, quality: number): Promise<Blob | null> {
  const webp = await canvasBlob(draw(bitmap, maxPx, false), 'image/webp', quality);
  if (webp && webp.type === 'image/webp') return webp;
  return canvasBlob(draw(bitmap, maxPx, true), 'image/jpeg', quality);
}

export type PreparedImage = { file: File; thumb: Blob | null; width: number | null; height: number | null };

export async function prepareImage(file: File): Promise<PreparedImage> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { file, thumb: null, width: null, height: null };
  }
  try {
    let out = file;
    let { width, height } = bitmap;
    if (file.type !== 'image/gif') {
      const blob = await encode(bitmap, COMPRESS_MAX_PX, COMPRESS_QUALITY);
      const scale = Math.min(1, COMPRESS_MAX_PX / Math.max(width, height));
      if (blob && (blob.size < file.size || scale < 1)) {
        const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
        out = new File([blob], file.name.replace(/\.[^.]+$/, '') + '.' + ext, { type: blob.type });
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }
    }
    const thumb = await encode(bitmap, THUMB_MAX_PX, 0.8);
    return { file: out, thumb: thumb && thumb.size <= 400 * 1024 ? thumb : null, width, height };
  } catch {
    return { file, thumb: null, width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

// Uploads a prepared image; resolves to the attachment id. Progress 0–100.
export function uploadTicketImage(
  ticketId: string | number,
  img: PreparedImage,
  onProgress: (pct: number) => void,
  signal?: AbortSignal
): Promise<number> {
  if (img.file.size > MAX_IMAGE_BYTES) return Promise.reject(new Error('Image is too large (max 5MB).'));
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(stall);
      clearTimeout(hard);
      fn();
    };
    const fail = (msg: string) => () => {
      finish(() => reject(new TimeoutError(msg)));
      xhr.abort();
    };
    let stall = setTimeout(fail('Upload stalled — no progress for 30 seconds.'), UPLOAD_STALL_MS);
    const hard = setTimeout(fail('Upload took longer than 3 minutes.'), UPLOAD_HARD_CAP_MS);
    xhr.open('POST', `/api/tickets/${ticketId}/attachments`);
    xhr.upload.onprogress = (e) => {
      clearTimeout(stall);
      stall = setTimeout(fail('Upload stalled — no progress for 30 seconds.'), UPLOAD_STALL_MS);
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let data: { attachmentId?: number; error?: string } = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && data.attachmentId) finish(() => resolve(data.attachmentId!));
      else finish(() => reject(new Error(data.error || 'Could not upload the image.')));
    };
    xhr.onerror = () => finish(() => reject(new Error('Could not upload the image — check your connection.')));
    xhr.onabort = () => finish(() => reject(new DOMException('Aborted', 'AbortError')));
    signal?.addEventListener('abort', () => xhr.abort());
    const form = new FormData();
    form.append('file', img.file);
    if (img.width && img.height) {
      form.append('width', String(img.width));
      form.append('height', String(img.height));
    }
    if (img.thumb) form.append('thumb', img.thumb, 'thumb');
    xhr.send(form);
  });
}

// fetch with the 30s send timeout (and an outer abort signal).
export async function postWithTimeout(url: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, SEND_TIMEOUT_MS);
  const onOuter = () => ctrl.abort();
  signal?.addEventListener('abort', onOuter);
  try {
    return await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctrl.signal });
  } catch (err) {
    if (timedOut) throw new TimeoutError('Sending took longer than 30 seconds.');
    // fetch's own network failure ("Failed to fetch") → plain words.
    if (err instanceof TypeError) throw new Error('Not sent — check your connection.');
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onOuter);
  }
}
