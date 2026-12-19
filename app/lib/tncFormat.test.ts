// Run: npx tsx --test app/lib/tncFormat.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInline, parseTnc, wrapSelection } from './tncFormat';

test('bold and highlight, nested', () => {
  assert.deepEqual(parseInline('a **b** c'), [
    { t: 'text', v: 'a ' },
    { t: 'b', c: [{ t: 'text', v: 'b' }] },
    { t: 'text', v: ' c' },
  ]);
  assert.deepEqual(parseInline('==x=='), [{ t: 'mark', c: [{ t: 'text', v: 'x' }] }]);
  assert.deepEqual(parseInline('**==x==**'), [{ t: 'b', c: [{ t: 'mark', c: [{ t: 'text', v: 'x' }] }] }]);
  assert.deepEqual(parseInline('__x__'), [{ t: 'u', c: [{ t: 'text', v: 'x' }] }]);
  assert.deepEqual(parseInline('**__x__**'), [{ t: 'b', c: [{ t: 'u', c: [{ t: 'text', v: 'x' }] }] }]);
  assert.deepEqual(parseInline('a __ b'), [{ t: 'text', v: 'a __ b' }]);
});

test('unclosed or empty markers stay as typed', () => {
  assert.deepEqual(parseInline('2 ** 3'), [{ t: 'text', v: '2 ** 3' }]);
  assert.deepEqual(parseInline('****'), [{ t: 'text', v: '****' }]);
  assert.deepEqual(parseInline('a == b'), [{ t: 'text', v: 'a == b' }]);
});

test('sanitization: HTML is never markup, only text', () => {
  const doc = parseTnc('<script>alert(1)</script> **<img src=x onerror=alert(1)>**');
  assert.deepEqual(doc, [
    [
      { t: 'text', v: '<script>alert(1)</script> ' },
      { t: 'b', c: [{ t: 'text', v: '<img src=x onerror=alert(1)>' }] },
    ],
  ]);
  // Only text / b / u / mark nodes can ever come out.
  const kinds = new Set<string>();
  const walk = (n: { t: string; c?: unknown[] }) => {
    kinds.add(n.t);
    (n.c as { t: string }[] | undefined)?.forEach(walk);
  };
  parseTnc('**a** ==b== __u__ <a href="javascript:x">c</a>\n\n<iframe>\nx').flat().forEach(walk);
  assert.deepEqual([...kinds].sort(), ['b', 'br', 'mark', 'text', 'u']);
});

test('paragraphs and line breaks', () => {
  const doc = parseTnc('Line 1\nLine 2\r\n\r\n\n  \nPara 2\n');
  assert.equal(doc.length, 2);
  assert.deepEqual(doc[0], [{ t: 'text', v: 'Line 1' }, { t: 'br' }, { t: 'text', v: 'Line 2' }]);
  assert.deepEqual(doc[1], [{ t: 'text', v: 'Para 2' }]);
  assert.deepEqual(parseTnc('  \n\n '), []);
});

test('wrapSelection', () => {
  assert.deepEqual(wrapSelection('pay on time', 4, 11, '**'), { value: 'pay **on time**', start: 6, end: 13 });
  assert.deepEqual(wrapSelection('abc', 1, 1, '=='), { value: 'a====bc', start: 3, end: 3 });
  assert.deepEqual(wrapSelection('abc', 3, 0, '**'), { value: '**abc**', start: 2, end: 5 });
});

test('styles span line breaks inside a paragraph, never across paragraphs', () => {
  // The admin's real case: bold + underline over two lines.
  const doc = parseTnc('Intro.\n**__- 30-Minute Rule: confirm.\n- Unauthorized: prohibited.__**');
  assert.deepEqual(doc, [
    [
      { t: 'text', v: 'Intro.' },
      { t: 'br' },
      { t: 'b', c: [{ t: 'u', c: [{ t: 'text', v: '- 30-Minute Rule: confirm.' }, { t: 'br' }, { t: 'text', v: '- Unauthorized: prohibited.' }] }] },
    ],
  ]);
  // A pair split by a blank line stays literal.
  assert.deepEqual(parseTnc('**a\n\nb**'), [[{ t: 'text', v: '**a' }], [{ t: 'text', v: 'b**' }]]);
});

test('wrapSelection keeps edge whitespace outside and wraps each paragraph', () => {
  // Trailing line break selected (triple-click) stays outside.
  assert.deepEqual(wrapSelection('one\ntwo', 0, 4, '**'), { value: '**one**\ntwo', start: 2, end: 5 });
  // Across lines in one paragraph: one pair.
  assert.equal(wrapSelection('a\nb', 0, 3, '__').value, '__a\nb__');
  // Across a blank line: one pair per paragraph, the blank line kept.
  const r = wrapSelection('x\n\ny\n \nz', 0, 8, '==');
  assert.equal(r.value, '==x==\n\n==y==\n \n==z==');
  assert.deepEqual([r.start, r.end], [0, r.value.length]);
  assert.equal(parseTnc(r.value).length, 3);
  // Only whitespace selected: empty pair at the cursor.
  assert.deepEqual(wrapSelection('a  b', 1, 3, '**'), { value: 'a****b', start: 3, end: 3 });
});
