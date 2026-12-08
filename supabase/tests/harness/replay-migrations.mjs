// BAR-70 — Rejoue supabase/migrations/*.sql (ordre lexicographique, comme la
// CLI Supabase) sur une base PGlite vierge munie de la coquille Supabase, puis
// affiche l'empreinte du schéma (schema_fingerprint.sql).
// Usage : node supabase/tests/harness/replay-migrations.mjs [--jusqua <version>]
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const root = join(import.meta.dirname, '..', '..');
const idx = process.argv.indexOf('--jusqua');
const jusqua = idx > 0 ? process.argv[idx + 1] : null;

const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } });
await db.exec(readFileSync(join(root, 'tests/harness/supabase_shell.sql'), 'utf8'));
const files = readdirSync(join(root, 'migrations')).filter((f) => f.endsWith('.sql')).sort();
for (const f of files) {
  if (jusqua && f.split('_')[0] > jusqua) break;
  try {
    await db.exec(readFileSync(join(root, 'migrations', f), 'utf8'));
    console.log(`ok  ${f}`);
  } catch (e) {
    console.error(`ÉCHEC ${f} : ${e.message}`);
    process.exit(1);
  }
}
const res = await db.exec(readFileSync(join(root, 'tests/harness/schema_fingerprint.sql'), 'utf8'));
console.table(res.at(-1).rows);
await db.close();
