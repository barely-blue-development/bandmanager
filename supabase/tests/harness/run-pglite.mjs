// Usage: node run.mjs <baseline.sql> <migration.sql> <test.sql> [--skip-migration]
import { readFileSync } from 'node:fs';
// Prérequis : npm i --prefix /tmp/pglite @electric-sql/pglite@0.2 ; PGLITE_PATH=/tmp/pglite/node_modules/@electric-sql/pglite/dist/index.js
const { PGlite } = await import(process.env.PGLITE_PATH ?? '@electric-sql/pglite');
const [baseline, migration, test] = process.argv.slice(2);
const skip = process.argv.includes('--skip-migration');
const db = new PGlite();
await db.exec(readFileSync(baseline, 'utf8'));
if (!skip) await db.exec(readFileSync(migration, 'utf8'));
const testSql = readFileSync(test, 'utf8').replace(/^create extension if not exists pgtap.*$/m, '');
const res = await db.exec(testSql);
for (const r of res) for (const row of r.rows) for (const v of Object.values(row)) if (typeof v === 'string' && /^(ok|not ok|1\.\.|FIN)/.test(v)) console.log(v);
