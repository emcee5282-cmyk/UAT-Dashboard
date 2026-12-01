// Chat header presence text (client-safe, no imports). `online` comes from
// the server (active within 2 minutes, see app/lib/presence.ts); the rest is
// relative to the viewer's clock and timezone.
//   Online      → "Active now"
//   < 1 hour    → "Active 5m ago"
//   today       → "Active 2h ago"
//   yesterday   → "Last active yesterday, 18:20"
//   older       → "Last active 28 Nov, 10:02" (year added if not this year)
//   never       → "Not active yet"

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function presenceLabel(p: { lastActiveAt: string | null; online: boolean } | null | undefined, now = Date.now()): string {
  if (!p || !p.lastActiveAt) return 'Not active yet';
  if (p.online) return 'Active now';
  const at = new Date(p.lastActiveAt);
  const t = at.getTime();
  if (Number.isNaN(t)) return 'Not active yet';
  // Not online any more means at least 2 minutes (also absorbs clock skew).
  const mins = Math.max(2, Math.floor((now - t) / 60_000));
  const today = startOfDay(new Date(now));
  if (mins < 60) return `Active ${mins}m ago`;
  if (t >= today) return `Active ${Math.floor(mins / 60)}h ago`;
  if (t >= today - 86_400_000) return `Last active yesterday, ${hhmm(at)}`;
  const year = at.getFullYear() !== new Date(now).getFullYear() ? ` ${at.getFullYear()}` : '';
  return `Last active ${at.getDate()} ${MONTHS[at.getMonth()]}${year}, ${hhmm(at)}`;
}
