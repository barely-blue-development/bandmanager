// Test du garde-fou de la migration BAR-6 : elle doit s'interrompre si une
// identité existante diverge déjà de auth.users (relecture BAR-17).
// Usage : PGLITE_PATH=... node bar6_guard.test.mjs
import { readFileSync } from 'node:fs';
const { PGlite } = await import(process.env.PGLITE_PATH ?? '@electric-sql/pglite');
const here = new URL('.', import.meta.url);
const baseline = readFileSync(new URL('bar6_prod_baseline.sql', here), 'utf8');
const migration = readFileSync(new URL('../../migrations_archive/20261204190918_bar6_securite_rls.sql', here), 'utf8');

const setup = `
insert into public.app_users (email, name, role) values
  ('admin@g.test', 'Admin', 'admin'), ('membre@g.test', 'Membre', 'member');
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@g.test', now()),
  ('00000000-0000-0000-0000-0000000000b1', 'membre@g.test', now());`;

const cas = [
  { nom: 'état cohérent : migration appliquée', pre: '', attendu: 'ok' },
  { nom: 'usurpation antérieure : migration interrompue', attendu: 'erreur',
    pre: `alter table auth.users disable trigger on_auth_user_created;
      insert into public.app_users (email, name, role) values ('cible@g.test', 'Cible', 'admin');
      insert into auth.users (id, email, email_confirmed_at) values ('00000000-0000-0000-0000-0000000000c1', 'pirate@g.test', now());
      insert into public.app_user_identities (auth_uid, email) values ('00000000-0000-0000-0000-0000000000c1', 'cible@g.test');` },
  { nom: 'identité d\'un compte non confirmé : migration interrompue', attendu: 'erreur',
    pre: `update auth.users set email_confirmed_at = null where id = '00000000-0000-0000-0000-0000000000b1';` },
];

let echecs = 0;
for (const c of cas) {
  const db = new PGlite();
  await db.exec(baseline);
  await db.exec(setup + c.pre);
  let obtenu = 'ok';
  try { await db.exec(migration); } catch (e) { obtenu = /BAR-6 : identités incohérentes/.test(e.message) ? 'erreur' : `autre erreur: ${e.message}`; }
  const ok = obtenu === c.attendu;
  if (!ok) echecs++;
  console.log(`${ok ? 'ok' : 'not ok'} - ${c.nom}${ok ? '' : ` (obtenu: ${obtenu})`}`);
  await db.close();
}
console.log(`FIN: ${cas.length} tests, ${echecs} échec(s)`);
process.exit(echecs ? 1 : 0);
