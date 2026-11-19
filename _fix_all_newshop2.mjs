import { Pool } from 'pg';

const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const { rows: before } = await pool.query(`SELECT COUNT(*) AS n FROM agents WHERE leader_id IN (23, 247)`);
console.log('Before:', before[0].n);

const result = await pool.query(`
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
  UPDATE agents
  SET leader_id = family_leader.real_leader_id, updated_at = now()
  FROM fam
  JOIN family_leader ON family_leader.family = fam.family
  WHERE agents.id = fam.id AND fam.lid IN (23, 247)
`);
console.log('Rows updated:', result.rowCount);

const { rows: after } = await pool.query(`SELECT COUNT(*) AS n FROM agents WHERE leader_id IN (23, 247)`);
console.log('After:', after[0].n);

await pool.end();
