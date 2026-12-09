// Announcement pop-up (agent app): dates and times in the message are shown
// bold automatically — staff type plain text, no markup. A date followed by
// times joined by "from / to / - / , / থেকে …" becomes ONE bold run
// ("9 December 2026, from 5:30 AM to 8:00 AM"). `**x**` from older messages
// still shows bold (markers removed). English + Bengali digits/months.

export type HighlightPart = { text: string; bold: boolean };

const D = '[0-9০-৯]';
const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?' +
  '|জানুয়ারি|জানুয়ারী|ফেব্রুয়ারি|ফেব্রুয়ারী|মার্চ|এপ্রিল|মে|জুন|জুলাই|আগস্ট|আগষ্ট|সেপ্টেম্বর|অক্টোবর|নভেম্বর|ডিসেম্বর';
const WEEKDAY =
  'monday|tuesday|wednesday|thursday|friday|saturday|sunday|সোমবার|মঙ্গলবার|বুধবার|বৃহস্পতিবার|শুক্রবার|শনিবার|রবিবার';
const ORD = '(?:st|nd|rd|th)?';
const YEAR = `${D}{4}`;
const AMPM = '(?:\\s*(?:[ap]\\.m\\.?|[ap]m)(?![\\p{L}]))';
const ZONE = '(?:\\s*\\(?(?:(?:gmt|utc)\\s*[+-]\\s*[0-9]{1,2}(?::?[0-9]{2})?|bst|bdt|pht)\\)?(?![\\p{L}]))?';

const PATTERNS = [
  // 9 December 2026 · 9th of Dec · ৯ ডিসেম্বর ২০২৬
  `${D}{1,2}${ORD}\\s*(?:of\\s+)?(?:${MONTH})(?:,?\\s*${YEAR})?`,
  // December 9, 2026 · Dec 9th
  `(?:${MONTH})\\s+${D}{1,2}${ORD}(?:,?\\s*${YEAR})?`,
  // December 2026
  `(?:${MONTH})\\s+${YEAR}`,
  // 2026-12-09 · 09/12/2026 · 9.12.26
  `${D}{4}[-/.]${D}{1,2}[-/.]${D}{1,2}`,
  `${D}{1,2}[-/.]${D}{1,2}[-/.](?:${D}{4}|${D}{2})`,
  // 5:30 AM · 17:30 · 5:30:00 pm (GMT+6) · 5.30 pm (a dot needs am/pm: 2.50 is money)
  `${D}{1,2}:${D}{2}(?::${D}{2})?${AMPM}?${ZONE}`,
  `${D}{1,2}\\.${D}{2}${AMPM}${ZONE}`,
  // 5 AM · 5pm
  `${D}{1,2}${AMPM}${ZONE}`,
  // Monday
  `(?:${WEEKDAY})`,
];

// a hit must not touch a letter/digit on either side ("A5:30" and "15.30.2" stay plain)
const HIT = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${PATTERNS.join('|')})(?![\\p{L}\\p{M}\\p{N}])`, 'giu');
// what may sit between two hits for them to become one bold run
const JOIN = /^(?:[\s,]|(?:from|to|until|till|and|at|on|between|through|থেকে|পর্যন্ত|হতে|এবং|তারিখ)(?![\p{L}])|[-–—~])*$/iu;

function autoParts(text: string): HighlightPart[] {
  const hits: { s: number; e: number }[] = [];
  for (const m of text.matchAll(HIT)) {
    const s = m.index!;
    const e = s + m[0].length;
    const last = hits[hits.length - 1];
    if (last && JOIN.test(text.slice(last.e, s))) last.e = e;
    else hits.push({ s, e });
  }
  const out: HighlightPart[] = [];
  let at = 0;
  for (const h of hits) {
    if (h.s > at) out.push({ text: text.slice(at, h.s), bold: false });
    out.push({ text: text.slice(h.s, h.e), bold: true });
    at = h.e;
  }
  if (at < text.length) out.push({ text: text.slice(at), bold: false });
  return out;
}

/** One line of the message → plain / bold pieces (dates & times bold). */
export function highlightLine(line: string): HighlightPart[] {
  const out: HighlightPart[] = [];
  for (const piece of line.split(/(\*\*[^*\n]+\*\*)/g)) {
    if (!piece) continue;
    if (piece.length > 4 && piece.startsWith('**') && piece.endsWith('**')) out.push({ text: piece.slice(2, -2), bold: true });
    else out.push(...autoParts(piece));
  }
  return out;
}
