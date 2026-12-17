// One-off, idempotent apply of drizzle/0069_missing_reference_per_type.sql — drizzle-kit
// migrate has a known pre-existing gap in this project (0038+ were applied
// via scripts like this one and aren't in its tracker). Runs the .sql file's
// own statements, so the file stays the single source of truth. Every
// statement is safe to re-run.
// Run with:
// npx tsx --env-file=.env.local scripts/_apply-missing-reference-per-type-migration.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getDb } from '../app/lib/db/client';
import { sql } from 'drizzle-orm';

async function main() {
  const db = getDb();
  const file = readFileSync(join(__dirname, '..', 'drizzle', '0069_missing_reference_per_type.sql'), 'utf8');
  const statements = file.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
  for (const stmt of statements) {
    await db.execute(sql.raw(stmt));
    console.log('OK:', stmt.split('\n').find((l) => !l.startsWith('--'))?.slice(0, 90));
  }
  console.log('Migration 0069 applied (idempotent).');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
