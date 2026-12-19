// One-off: merge leaders whose names differ only by letter case or spaces
// ("Daraz" / "DARAZ", "MR LEE" / "Mr  Lee"). Per group the kept row is the
// one already written ALL CAPS (then most shops, then oldest); its shops,
// user accounts and Missing cases are moved over, SDP exclusion is kept if
// ANY row had it, the others are deleted and the kept name is set to ALL CAPS
// with single spaces. Same rule as resolveOrCreateLeaderId (openingActionsService.ts).
// Dry run by default — prints the plan. Add --apply to write (one transaction).
// npx tsx --env-file=.env.local scripts/_merge-duplicate-leaders.ts [--apply]
import { getDb } from '../app/lib/db/client';
import { sql } from 'drizzle-orm';

type Row = { id: number; name: string; key: string; excluded: boolean; agents: number; users: number; mc: number };

async function main() {
  const apply = process.argv.includes('--apply');
  const db = getDb();
  const res = (await db.execute(sql`
    select l.id, l.name, regexp_replace(upper(l.name), '\\s', '', 'g') as key, l.excluded_from_sdp as excluded,
      (select count(*) from agents a where a.leader_id = l.id)::int as agents,
      (select count(*) from users u where u.leader_id = l.id)::int as users,
      (select count(*) from missing_cases m where m.leader_id = l.id)::int as mc
    from leaders l
    where regexp_replace(upper(l.name), '\\s', '', 'g') in (
      select regexp_replace(upper(name), '\\s', '', 'g') from leaders group by 1 having count(*) > 1)
    order by key, l.id`)) as unknown as { rows: Row[] };

  const groups = new Map<string, Row[]>();
  for (const r of res.rows) groups.set(r.key, [...(groups.get(r.key) ?? []), r]);
  if (!groups.size) return console.log('No duplicate leaders.');

  const plan = [...groups.values()].map((rows) => {
    const sorted = [...rows].sort(
      (a, b) =>
        Number(b.name === b.name.toUpperCase()) - Number(a.name === a.name.toUpperCase()) || b.agents - a.agents || a.id - b.id
    );
    const keep = sorted[0];
    return {
      keep,
      drop: sorted.slice(1),
      finalName: keep.name.trim().replace(/\s+/g, ' ').toUpperCase(),
      excluded: rows.some((r) => r.excluded),
    };
  });

  for (const p of plan) {
    const all = [p.keep, ...p.drop];
    console.log(
      `${p.finalName}  ←  ${all.map((r) => `"${r.name}" #${r.id} (${r.agents} shops, ${r.users} users, ${r.mc} missing)`).join(' + ')}`
    );
  }
  if (!apply) return console.log(`\nDry run: ${plan.length} group(s). Add --apply to merge.`);

  await db.transaction(async (tx) => {
    for (const p of plan) {
      const dropIds = p.drop.map((r) => r.id);
      const ids = sql.join(dropIds.map((id) => sql`${id}`), sql`, `);
      await tx.execute(sql`update agents set leader_id = ${p.keep.id} where leader_id in (${ids})`);
      await tx.execute(sql`update users set leader_id = ${p.keep.id} where leader_id in (${ids})`);
      await tx.execute(sql`update missing_cases set leader_id = ${p.keep.id} where leader_id in (${ids})`);
      await tx.execute(sql`delete from leaders where id in (${ids})`);
      await tx.execute(sql`update leaders set name = ${p.finalName}, excluded_from_sdp = ${p.excluded} where id = ${p.keep.id}`);
    }
  });
  console.log(`\nMerged ${plan.length} group(s).`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
