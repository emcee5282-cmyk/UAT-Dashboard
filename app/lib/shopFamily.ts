// Shop family (= the Agent Report's GROUP): the same rule as getShopGroup in
// the Agent Report work (feature/leader-portal, app/lib/agentReport.ts) —
// when that lands it should import from here instead of keeping a copy.
// Uppercase + trim, split by "-", take the LAST segment shaped letters+digits
// (SOUR003), family = its letters. Up to 2 letters after the digits are
// dropped (AVENT001NG → AVENT, DREAM016E → DREAM). No such segment → the
// whole name, matched: false.
// Pure (no DB / Node imports): used by the server scope checks and the
// Users & Roles form alike.
export function getShopGroup(shopName: string): { group: string; matched: boolean } {
  const name = shopName.trim().toUpperCase();
  const segments = name.split('-');
  for (let i = segments.length - 1; i >= 0; i--) {
    const m = /^([A-Z]+)\d+[A-Z]{0,2}$/.exec(segments[i]);
    if (m) return { group: m[1], matched: true };
  }
  return { group: name, matched: false };
}

export const shopFamily = (shopName: string) => getShopGroup(shopName).group;

/** Family names as stored: trimmed, uppercased, unique, A–Z. */
export function cleanFamilies(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const set = new Set<string>();
  for (const v of raw) if (typeof v === 'string' && v.trim()) set.add(v.trim().toUpperCase());
  return [...set].sort();
}

/** Shop codes → families with their shop count, A–Z (Users & Roles picker). */
export function familiesOf(shopCodes: string[]): { family: string; shops: number }[] {
  const n = new Map<string, number>();
  for (const code of shopCodes) {
    if (!code?.trim()) continue;
    const f = shopFamily(code);
    n.set(f, (n.get(f) ?? 0) + 1);
  }
  return [...n.entries()].map(([family, shops]) => ({ family, shops })).sort((a, b) => a.family.localeCompare(b.family));
}
