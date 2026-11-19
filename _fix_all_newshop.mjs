import { Pool } from 'pg';

const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const client = await pool.connect();

try {
  await client.query('BEGIN');

  // Resolve, per family, the single real (non-placeholder) leader_id —
  // same logic as the verification query, now driving an actual UPDATE.
  const { rows: resolved } = await client.query(`
    WITH core AS (
      SELECT a.id, a.leader_id AS lid, regexp_replace(a.agent_code, '-(BK|NG|RK|UP)$', '', 'i') AS c
      FROM agents a
    ),
    fam AS (
      SELECT id, lid, (regexp_match(c, '([A-Za-z]+)[0-9]+$'))[1] AS family
      FROM core
    ),
    family_leader AS (
      SELECT family, MIN(lid) AS real_leader_id
      FROM fam
      WHERE family IS NOT NULL AND lid NOT IN (23, 247)
      GROUP BY family
      HAVING COUNT(DISTINCT lid) = 1
    )
    SELECT fam.id AS agent_id, family_leader.real_leader_id
    FROM fam
    JOIN family_leader ON family_leader.family = fam.family
    WHERE fam.lid IN (23, 247)
  `);
  console.log('Agents to update:', resolved.length);

  let updated = 0;
  for (const r of resolved) {
    await client.query(`UPDATE agents SET leader_id = $1, updated_at = now() WHERE id = $2`, [r.real_leader_id, r.agent_id]);
    updated++;
  }
  console.log('Agents updated:', updated);

  await client.query('COMMIT');
  console.log('Committed.');

  const { rows: remaining } = await client.query(`SELECT COUNT(*) AS n FROM agents WHERE leader_id IN (23, 247)`);
  console.log('\nRemaining on placeholder leaders (New Shop / New-TempAutoPlot) after fix:', remaining[0].n);
} catch (err) {
  await client.query('ROLLBACK');
  console.error('Rolled back due to error:', err.message);
  throw err;
} finally {
  client.release();
  await pool.end();
}
