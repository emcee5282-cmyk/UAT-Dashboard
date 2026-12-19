// Run: npx tsx --test app/lib/tnc.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsTncAccept, publishError, readTncFields, scrolledToBottom, tncTextFor } from './tnc';

test('NEW badge / Balance gate: only for an active version not yet accepted', () => {
  assert.equal(needsTncAccept(null, []), false); // nothing published
  assert.equal(needsTncAccept(1, []), true);
  assert.equal(needsTncAccept(1, [1]), false);
  assert.equal(needsTncAccept(2, [1]), true); // new version published → ask again
  assert.equal(needsTncAccept(2, [1, 2]), false);
});

test('I Agree unlocks at the bottom of the text (or when it all fits)', () => {
  assert.equal(scrolledToBottom({ scrollTop: 0, clientHeight: 300, scrollHeight: 900 }), false);
  assert.equal(scrolledToBottom({ scrollTop: 595, clientHeight: 300, scrollHeight: 900 }), true); // within 8px
  assert.equal(scrolledToBottom({ scrollTop: 0, clientHeight: 300, scrollHeight: 300 }), true); // fits
});

test('publish needs English + Bangla; What\'s new EN + BN from version 2 on', () => {
  const all = { content: 'a', contentBn: 'ক', summary: 's', summaryBn: 'স' };
  assert.equal(publishError(all, true), null);
  assert.equal(publishError({ ...all, summary: '', summaryBn: '' }, false), null); // version 1: optional
  assert.match(publishError({ ...all, content: ' ' }, false)!, /English terms/);
  assert.match(publishError({ ...all, contentBn: '\n' }, false)!, /Bangla terms/);
  assert.match(publishError({ ...all, summary: '' }, true)!, /What's new \(English\)/);
  assert.match(publishError({ ...all, summaryBn: ' ' }, true)!, /What's new \(Bangla\)/);
  assert.match(publishError({ ...all, summary: 'x'.repeat(2001) }, true)!, /at most/);
  assert.deepEqual(readTncFields({ content: 'a', contentBn: 5, extra: 'x' }), { content: 'a', contentBn: '', summary: '', summaryBn: '' });
});

test('agents get the text of their language; Bangla falls back to English', () => {
  const t = { content: 'EN', contentBn: 'BN', summary: 'S', summaryBn: 'সার' };
  assert.deepEqual(tncTextFor(t, 'en'), { content: 'EN', summary: 'S' });
  assert.deepEqual(tncTextFor(t, 'bn'), { content: 'BN', summary: 'সার' });
  assert.deepEqual(tncTextFor({ content: 'EN', contentBn: null, summary: null, summaryBn: null }, 'bn'), { content: 'EN', summary: null });
  assert.deepEqual(tncTextFor({ ...t, contentBn: '  ', summaryBn: '' }, 'bn'), { content: 'EN', summary: 'S' });
});
