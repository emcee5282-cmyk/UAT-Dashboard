// Run: npx tsx --test app/lib/chatAlbum.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { albumLayout, groupAlbums, singleImageSize, CHAT_IMG_MAX_W } from './chatAlbum';

const t0 = Date.parse('2026-12-06T03:00:00Z');
const img = (id: number, sec: number, extra: Record<string, unknown> = {}) => ({
  id,
  senderRole: 'staff',
  senderId: 7,
  createdAt: new Date(t0 + sec * 1000).toISOString(),
  attachmentUrl: `/a/${id}`,
  message: '',
  replyTo: null,
  ...extra,
});

test('single image fits 260x320, aspect kept, never enlarged', () => {
  assert.deepEqual(singleImageSize(1080, 2400), { w: 144, h: 320 }); // tall phone screenshot
  assert.deepEqual(singleImageSize(4000, 1500), { w: 260, h: 98 }); // wide photo
  assert.deepEqual(singleImageSize(120, 80), { w: 120, h: 80 }); // small image stays actual size
});

test('consecutive image-only messages from one sender within 60s form an album', () => {
  const m = [img(1, 0), img(2, 5), img(3, 9)];
  const g = groupAlbums(m);
  assert.deepEqual(g.get(1)?.map((x) => x.id), [1, 2, 3]);
  assert.equal(g.get(2), null);
  assert.equal(g.get(3), null);
});

test('albums break on caption, reply, other sender, time gap and dividers', () => {
  const m = [img(1, 0), img(2, 2, { message: 'hi' }), img(3, 4), img(4, 6, { senderId: 8 }), img(5, 200), img(6, 202), img(7, 204)];
  const g = groupAlbums(m, (id) => id === 7);
  assert.equal(g.has(1), false);
  assert.equal(g.has(3), false);
  assert.deepEqual(g.get(5)?.map((x) => x.id), [5, 6]); // 7 is after the unread divider
  assert.equal(g.has(7), false);
});

test('album rows fill the width exactly', () => {
  for (const n of [2, 3, 4, 5, 7, 10]) {
    const rows = albumLayout(Array.from({ length: n }, (_, i) => ({ w: i % 2 ? 1080 : 4000, h: i % 2 ? 2400 : 1500 })));
    assert.equal(rows.reduce((a, r) => a + r.cells.length, 0), n);
    for (const r of rows) assert.equal(r.cells.reduce((a, c) => a + c.w, 0) + 2 * (r.cells.length - 1), CHAT_IMG_MAX_W);
  }
});
