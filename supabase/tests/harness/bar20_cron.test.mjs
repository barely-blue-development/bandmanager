// Test du script d'exploitation BAR-20 (tâche planifiée des rappels).
// pg_cron, pg_net et Vault n'existent pas dans PGlite : on les simule par des
// tables/fonctions minimales et on retire les `create extension` du script.
// Usage : PGLITE_PATH=... node bar20_cron.test.mjs
import { readFileSync } from 'node:fs';
const { PGlite } = await import(process.env.PGLITE_PATH ?? '@electric-sql/pglite');
const here = new URL('.', import.meta.url);
const strip = (sql) => sql.replace(/^create extension .*$/gm, '');
const script = strip(readFileSync(new URL('../../ops/concert_preparation_reminders_cron.sql', here), 'utf8'));
const rollback = readFileSync(new URL('../../ops/concert_preparation_reminders_cron_rollback.sql', here), 'utf8');

const stubs = `
create schema cron; create schema net; create schema vault;
create table cron.job (jobid serial primary key, jobname text unique, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as
  $$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid::bigint $$;
create function cron.unschedule(n text) returns boolean language sql as
  $$ with d as (delete from cron.job where jobname = n returning 1) select count(*) > 0 from d $$;
create table vault.decrypted_secrets (name text primary key, decrypted_secret text);
create table net.calls (url text, headers jsonb, body jsonb, timeout_ms int);
create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint
  language sql as $$ insert into net.calls values (url, headers, body, timeout_milliseconds) returning 1::bigint $$;`;

const secrets = `insert into vault.decrypted_secrets values
  ('bandmanager_project_url', 'https://exemple.supabase.co'),
  ('bandmanager_anon_jwt', 'jwt-anon-factice'),
  ('bandmanager_cron_secret', 'secret-cron-factice');`;

let n = 0, echecs = 0;
const check = (ok, nom, detail = '') => { n++; if (!ok) echecs++; console.log(`${ok ? 'ok' : 'not ok'} - ${nom}${ok ? '' : ` ${detail}`}`); };
const count = async (db) => (await db.query('select count(*)::int as c from cron.job')).rows[0].c;

// 1. Sans secrets : échec explicite, rien de planifié.
{
  const db = new PGlite(); await db.exec(stubs);
  let err = '';
  try { await db.exec(script); } catch (e) { err = e.message; }
  check(/secrets Vault manquants : bandmanager_anon_jwt, bandmanager_cron_secret, bandmanager_project_url/.test(err), 'sans secrets Vault : interruption explicite', err);
  check(await count(db) === 0, 'sans secrets Vault : aucune tâche créée');
  await db.close();
}
// 2. Secret vide (espaces) : refusé aussi.
{
  const db = new PGlite(); await db.exec(stubs + secrets + `update vault.decrypted_secrets set decrypted_secret = '  ' where name = 'bandmanager_cron_secret';`);
  let err = '';
  try { await db.exec(script); } catch (e) { err = e.message; }
  check(/manquants : bandmanager_cron_secret$/.test(err.split(' (')[0]), 'secret cron vide : interruption', err);
  check(await count(db) === 0, 'secret cron vide : aucune tâche créée');
  await db.close();
}
// 3. Cas nominal, idempotence, appel effectif, retour arrière.
{
  const db = new PGlite(); await db.exec(stubs + secrets);
  await db.exec(script);
  await db.exec(script);
  const jobs = (await db.query(`select * from cron.job`)).rows;
  check(jobs.length === 1 && jobs[0].jobname === 'concert-preparation-reminders', 'une seule tâche après deux exécutions (idempotent)', JSON.stringify(jobs));
  check(jobs[0]?.schedule === '0 7 * * *', 'planification quotidienne à 07:00 UTC', jobs[0]?.schedule);
  check(!/jwt-anon-factice|secret-cron-factice|exemple\.supabase/.test(jobs[0]?.command ?? ''), 'aucun secret en clair dans la commande planifiée');

  await db.exec(jobs[0].command);
  const call = (await db.query('select * from net.calls')).rows[0];
  check(call?.url === 'https://exemple.supabase.co/functions/v1/concert-preparation-reminders', 'URL de la fonction', call?.url);
  check(call?.headers?.Authorization === 'Bearer jwt-anon-factice', 'en-tête Authorization = JWT anon (verify_jwt)', JSON.stringify(call?.headers));
  check(call?.headers?.['x-cron-secret'] === 'secret-cron-factice', 'en-tête x-cron-secret transmis');
  check(call?.timeout_ms === 60000, 'délai 60 s');

  await db.exec(rollback);
  check(await count(db) === 0, 'retour arrière : tâche retirée');
  await db.exec(rollback);
  check(true, 'retour arrière relançable');
  await db.close();
}
// 4. Retour arrière sans pg_cron installé : sans effet, sans erreur.
{
  const db = new PGlite();
  let err = '';
  try { await db.exec(rollback); } catch (e) { err = e.message; }
  check(err === '', 'retour arrière sans pg_cron : pas d\'erreur', err);
  await db.close();
}
console.log(`FIN: ${n} tests, ${echecs} échec(s)`);
if (echecs) process.exit(1);
