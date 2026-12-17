// Run: npx tsx --test app/lib/announcementHighlight.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highlightLine } from './announcementHighlight';

const bold = (s: string) => highlightLine(s).filter((p) => p.bold).map((p) => p.text);

test('spec example: date + time range = one bold run', () => {
  assert.deepEqual(bold('Maintenance on 9 December 2026, from 5:30 AM to 8:00 AM. Please wait.'), ['9 December 2026, from 5:30 AM to 8:00 AM']);
});

test('many date formats', () => {
  assert.deepEqual(bold('due December 9, 2026 ok'), ['December 9, 2026']);
  assert.deepEqual(bold('due Dec 9th ok'), ['Dec 9th']);
  assert.deepEqual(bold('on 9th of Dec'), ['9th of Dec']);
  assert.deepEqual(bold('from 2026-12-09 on'), ['2026-12-09']);
  assert.deepEqual(bold('from 09/12/2026 on'), ['09/12/2026']);
  assert.deepEqual(bold('from 9.12.26 on'), ['9.12.26']);
  assert.deepEqual(bold('all of December 2026'), ['December 2026']);
  assert.deepEqual(bold('Monday, 9 Dec'), ['Monday, 9 Dec']);
});

test('many time formats', () => {
  assert.deepEqual(bold('at 5pm sharp'), ['5pm']);
  assert.deepEqual(bold('at 17:30 today'), ['17:30']);
  assert.deepEqual(bold('at 5:30 a.m. (GMT+6)'), ['5:30 a.m. (GMT+6)']);
  assert.deepEqual(bold('10:00 PM - 11:30 PM'), ['10:00 PM - 11:30 PM']);
  assert.deepEqual(bold('at 5.30 pm'), ['5.30 pm']);
});

test('Bengali', () => {
  assert.deepEqual(bold('৯ ডিসেম্বর ২০২৬, সকাল ৫:৩০ থেকে ৮:০০ পর্যন্ত'), ['৯ ডিসেম্বর ২০২৬', '৫:৩০ থেকে ৮:০০']);
});

test('not dates / times', () => {
  assert.deepEqual(bold('Send 2.50 taka, 300 shops, version 1.2, you may go, March forward'), []);
  assert.deepEqual(bold('Top 3 leaders win'), []);
  assert.deepEqual(bold('code A5:30X'), []);
});

test('old **markup** still bold, markers gone', () => {
  assert.deepEqual(highlightLine('a **b** c'), [
    { text: 'a ', bold: false },
    { text: 'b', bold: true },
    { text: ' c', bold: false },
  ]);
});
