// Terms & conditions text format — markdown-like, parsed into a small tree
// that app/components/TncText.tsx turns into React elements (the admin
// preview on /admin/terms uses the same component).
//   blank line   → new paragraph
//   line break   → line break inside the paragraph
//   **text**     → bold
//   ==text==     → highlight (<mark>, var(--bg-highlight))
//   __text__     → underline (<u>)
// Markers can nest (**==x==**, **__x__**) and can span line breaks inside one
// paragraph (a style never crosses a blank line). A marker with no closing
// pair in its paragraph stays as typed.
// SAFETY: there is no HTML anywhere — the tree only holds plain strings,
// line breaks and the three allowed styles, and React renders every string as
// text, so "<b>", "<script>" or any other markup typed by the admin shows up
// literally. Nothing is ever passed to dangerouslySetInnerHTML.

export const TNC_MAX_LENGTH = 50_000;

export type TncInline = { t: 'text'; v: string } | { t: 'br' } | { t: 'b' | 'mark' | 'u'; c: TncInline[] };
export type TncParagraph = TncInline[];
export type TncDoc = TncParagraph[];
export type TncMarker = '**' | '==' | '__';

const MARKERS = [
  { m: '**', t: 'b' as const },
  { m: '==', t: 'mark' as const },
  { m: '__', t: 'u' as const },
];

export function parseInline(s: string): TncInline[] {
  const out: TncInline[] = [];
  let text = '';
  const flush = () => {
    if (text) out.push({ t: 'text', v: text });
    text = '';
  };
  let i = 0;
  while (i < s.length) {
    if (s[i] === '\n') {
      flush();
      out.push({ t: 'br' });
      i++;
      continue;
    }
    const hit = MARKERS.find((k) => s.startsWith(k.m, i));
    if (hit) {
      const close = s.indexOf(hit.m, i + hit.m.length);
      // Needs a closing pair and something inside (so "****" stays literal).
      if (close > i + hit.m.length) {
        flush();
        out.push({ t: hit.t, c: parseInline(s.slice(i + hit.m.length, close)) });
        i = close + hit.m.length;
        continue;
      }
    }
    text += s[i];
    i++;
  }
  flush();
  return out;
}

const PARA_BREAK = /\n(?:[ \t]*\n)+/;

export function parseTnc(content: string): TncDoc {
  return content
    .replace(/\r\n?/g, '\n')
    .split(PARA_BREAK)
    .map((p) => p.replace(/^\n+|\n+$/g, ''))
    .filter((p) => p.trim() !== '')
    .map(parseInline);
}

// Admin editor: wrap the selection [start, end) with a marker. Whitespace and
// line breaks at the edges of the selection stay outside the markers. A
// selection that crosses a blank line is wrapped paragraph by paragraph (a
// style can't cross paragraphs). With nothing selected, inserts an empty pair
// and puts the cursor between them. Returns the new text and the selection to
// restore: the same words (one paragraph), or the whole wrapped range.
export function wrapSelection(value: string, start: number, end: number, marker: TncMarker): { value: string; start: number; end: number } {
  const a = Math.max(0, Math.min(start, end));
  const b = Math.min(value.length, Math.max(start, end));
  const sel = value.slice(a, b);
  if (!sel.trim()) {
    const next = value.slice(0, a) + marker + marker + value.slice(b);
    return { value: next, start: a + marker.length, end: a + marker.length };
  }
  const wrapChunk = (chunk: string) => {
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(chunk)!;
    return m[2] ? m[1] + marker + m[2] + marker + m[3] : chunk;
  };
  // Split on paragraph breaks but keep them (capturing group) so they're put back as typed.
  const parts = sel.split(/(\n(?:[ \t]*\n)+)/);
  const wrapped = parts.map((p, i) => (i % 2 === 1 ? p : wrapChunk(p))).join('');
  const next = value.slice(0, a) + wrapped + value.slice(b);
  const chunks = parts.filter((p, i) => i % 2 === 0 && p.trim());
  if (chunks.length === 1) {
    const lead = /^\s*/.exec(wrapped)![0].length;
    const trail = /\s*$/.exec(wrapped)![0].length;
    return { value: next, start: a + lead + marker.length, end: a + wrapped.length - trail - marker.length };
  }
  return { value: next, start: a, end: a + wrapped.length };
}
