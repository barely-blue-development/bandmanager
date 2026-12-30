// @vitest-environment node
// BAR-1193 : fonctions de support de la bêta multi-groupe (creer_groupe,
// releve_beta, supprimer_groupe), migrations 20261230200000 et 20261230230000
// (revue Charles, BAR-1251 : un refus de creer_groupe se renvoie sans erreur,
// pour que Postgres ne journalise pas le nom et l'adresse saisis).
//
// Un vrai Postgres (PGlite) reçoit la coquille Supabase puis toutes les
// migrations. Deux groupes A et B ont chacun au moins une ligne dans CHAQUE table
// à band_id (vérifié par le catalogue) ; chaque scénario se joue dans une
// transaction annulée.
// Critères (BAR-1193) :
//   - anon et authenticated ne peuvent appeler aucune des trois fonctions ;
//   - le relevé ne compte que le groupe demandé, ne renvoie que des compteurs,
//     et refuse barely-blue ;
//   - supprimer_groupe vide tout le groupe, ne touche aucune ligne de l'autre
//     groupe et refuse barely-blue ;
//   - creer_groupe refuse un slug réservé ou déjà pris ;
//   - (BAR-1251) un refus de creer_groupe renvoie son code, ne lève pas
//     d'erreur et ne crée rien ; seul postgres (éditeur SQL) peut créer ou
//     supprimer un groupe, service_role ne garde que le relevé.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()

const FICHIER = '20261230200000_multi_groupe_fonctions_support.sql'
const ROLLBACK = read('supabase/rollback/20261230200000_multi_groupe_fonctions_support_rollback.sql')
const CORRECTIF = '20261230230000_creer_groupe_refus_sans_erreur.sql'
const ROLLBACK_CORRECTIF = read('supabase/rollback/20261230230000_creer_groupe_refus_sans_erreur_rollback.sql')
// BAR-1316 : redéfinit supprimer_groupe (rapprochement exact des comptes) ; son
// retour arrière passe avant ceux de BAR-1193 (ordre inverse des migrations).
const BAR1316 = '20261230235000_app_users_adresse_normalisee.sql'
const ROLLBACK_BAR1316 = read('supabase/rollback/20261230235000_app_users_adresse_normalisee_rollback.sql')
const FINGERPRINT = read('supabase/tests/harness/schema_fingerprint.sql')

const SCHEMAS_PLATEFORME = ['pg_catalog', 'information_schema', 'pg_toast', 'auth', 'extensions', 'storage', 'realtime', 'vault', 'graphql', 'graphql_public', 'net', 'cron', 'supabase_functions', 'pgsodium', 'pgsodium_masks', 'supabase_migrations']

const FONCTIONS = {
  creer: 'public.creer_groupe(text,text,text,text)',
  releve: 'public.releve_beta(text)',
  supprimer: 'public.supprimer_groupe(text)',
}

const BB = 'b1ae0b1e-0000-4000-8000-000000000001'

// ---------------------------------------------------------------------------
// Groupes, comptes et identifiants de test
// ---------------------------------------------------------------------------

type G = 'A' | 'B'
const PREFIXE: Record<G, string> = { A: 'aaaaaaaa', B: 'bbbbbbbb' }
const id = (g: G, n: number) => `${PREFIXE[g]}-0000-4000-8000-${String(n).padStart(12, '0')}`
const BAND: Record<G, string> = { A: id('A', 0), B: id('B', 0) }
const SLUG: Record<G, string> = { A: 'groupe-a', B: 'groupe-b' }
const U = (g: G) => ({ admin: id(g, 1), membre: id(g, 2), inactif: id(g, 3) })
const MAIL = (g: G) => {
  const s = g.toLowerCase()
  return {
    admin: `admin@groupe-${s}.test`,
    membre: `membre@groupe-${s}.test`,
    inactif: `inactif@groupe-${s}.test`,
    nouveau: `nouveau@groupe-${s}.test`,
  }
}
const ORPHELIN = 'cccccccc-0000-4000-8000-000000000001' // compte Auth sans fiche
const enJours = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()
/** Instant SQL : jour calendaire de Paris (aujourd'hui + n), à h heures (heure de Paris). */
const J = (n: number, h = 12) =>
  `((((now() at time zone 'Europe/Paris')::date + (${n}))::timestamp + interval '${h} hours') at time zone 'Europe/Paris')`
/** Instant SQL : il y a h heures (toujours dans la période du relevé pour 24 < h < 160). */
const H = (h: number) => `(now() - interval '${h} hours')`

// ---------------------------------------------------------------------------
// Exécution sous un profil
// ---------------------------------------------------------------------------

type Profil =
  | { role: 'anon' }
  | { role: 'authenticated'; uid: string }
  | { role: 'service_role' }
  | { role: 'postgres'; uid?: string }

const anon: Profil = { role: 'anon' }
const service: Profil = { role: 'service_role' }
const pg: Profil = { role: 'postgres' }
const auth = (uid: string): Profil => ({ role: 'authenticated', uid })

function claims(p: Profil) {
  if (p.role === 'anon') return { role: 'anon' }
  if (p.role === 'service_role') return { role: 'service_role' }
  if (p.role === 'postgres') return p.uid ? { sub: p.uid, role: 'authenticated' } : {}
  return { sub: p.uid, role: 'authenticated' }
}

interface Issue {
  ok: boolean
  rows: Record<string, unknown>[]
  code: string | null
  message: string | null
}

/** Exécute sql sous le profil p, dans un point de sauvegarde (doit être dans une transaction). */
async function sous(db: PGlite, p: Profil, sql: string, params: unknown[] = [], multi = false): Promise<Issue> {
  await db.exec('savepoint s')
  await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims(p))])
  if (p.role !== 'postgres') await db.exec(`set local role ${p.role}`)
  try {
    const r = multi ? ((await db.exec(sql)).at(-1) ?? { rows: [] }) : await db.query<Record<string, unknown>>(sql, params)
    await db.exec('release savepoint s')
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', true)`)
    return { ok: true, rows: r.rows as Record<string, unknown>[], code: null, message: null }
  } catch (e) {
    await db.exec('rollback to savepoint s')
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', true)`)
    const x = e as { code?: string; message?: string }
    return { ok: false, rows: [], code: x.code ?? null, message: x.message ?? String(e) }
  }
}

/** Transaction toujours annulée : aucun scénario ne laisse de trace pour le suivant. */
async function annulee<T>(db: PGlite, fn: () => Promise<T>): Promise<T> {
  await db.exec('begin')
  try {
    return await fn()
  } finally {
    await db.exec('rollback')
  }
}

/** Exécution validée (préparation des données). */
async function exec(db: PGlite, p: Profil, sql: string, params: unknown[] = []) {
  await db.exec('begin')
  const r = await sous(db, p, sql, params, params.length === 0 && sql.trim().replace(/;\s*$/, '').includes(';'))
  await db.exec(r.ok ? 'commit' : 'rollback')
  if (!r.ok) throw new Error(`${r.code} ${r.message}\n${sql}`)
  return r.rows
}

/** Écritures de préparation qui antidatent des lignes : déclencheurs utilisateur suspendus le temps de l'update. */
async function antidater(db: PGlite, tables: string[], sql: string) {
  await db.exec(`begin;
    ${tables.map((t) => `alter table ${t} disable trigger user;`).join('\n')}
    ${sql};
    ${tables.map((t) => `alter table ${t} enable trigger user;`).join('\n')}
    commit;`)
}

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------

/** Tables à band_id (hors bands), lues dans le catalogue. */
async function tablesGroupe(db: PGlite): Promise<string[]> {
  const { rows } = await db.query<{ t: string }>(`
    select format('%s.%s', n.nspname, c.relname) as t
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'band_id' and not a.attisdropped
     where c.relkind in ('r', 'p') and n.nspname not like 'pg\\_%' and n.nspname <> all ($1::text[])
       and c.relname <> 'bands'
     order by 1`, [SCHEMAS_PLATEFORME])
  return rows.map((r) => r.t)
}

const qi = (nom: string) => nom.split('.').map((x) => `"${x}"`).join('.')

async function comptes(db: PGlite, ts: string[], band: string) {
  const out: Record<string, number> = {}
  for (const t of ts) {
    const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from ${qi(t)} where band_id = $1`, [band])
    out[t] = rows[0].n
  }
  return out
}

/** Empreinte de toutes les lignes d'un groupe, plus ses fiches d'identité et ses comptes Auth. */
async function empreinte(db: PGlite, ts: string[], band: string) {
  const parts = ts.map(
    (t) => `select '${t}' as t, coalesce(md5(string_agg(md5(x::text), ',' order by md5(x::text))), '-') as h from ${qi(t)} x where band_id = $1`,
  )
  parts.push(`select 'bands', coalesce(md5(string_agg(x::text, ',')), '-') from public.bands x where id = $1`)
  parts.push(`select 'identites', coalesce(md5(string_agg(md5(i::text), ',' order by md5(i::text))), '-')
                from public.app_user_identities i join public.app_users u on u.email = i.email where u.band_id = $1`)
  parts.push(`select 'auth', coalesce(md5(string_agg(md5(a::text), ',' order by md5(a::text))), '-')
                from auth.users a join public.app_users u on lower(u.email) = lower(a.email) where u.band_id = $1`)
  const { rows } = await db.query<{ t: string; h: string }>(parts.join(' union all '), [band])
  return Object.fromEntries(rows.map((r) => [r.t, r.h]))
}

// ---------------------------------------------------------------------------
// Jeu de données : chaque groupe reçoit au moins une ligne dans chaque table
// (même principe que bar1169_etancheite.test.ts).
// ---------------------------------------------------------------------------

const ID = (g: G) => ({
  song: id(g, 10),
  setlist: id(g, 11),
  contact: id(g, 12),
  venue: id(g, 13),
  concert: id(g, 14),
  equipment: id(g, 15),
  transaction: id(g, 16),
  publication: id(g, 17),
  pubVersion: id(g, 18),
  concertRappel: id(g, 20),
  concertPasse: id(g, 21),
  concertAnnule: id(g, 22),
})

interface Decisions {
  nominative: string
  anonyme: string
  close: string
  dispo: string
  dispoV: string
}

async function creerDecision(db: PGlite, qui: Profil, args: Record<string, unknown>) {
  const noms = Object.keys(args)
  const sql = `select (public.create_decision(${noms.map((k, i) => `${k} => $${i + 1}`).join(', ')})).id as id`
  const rows = await exec(db, qui, sql, Object.values(args))
  return rows[0].id as string
}
const derniereVersion = async (db: PGlite, d: string) =>
  (await db.query<{ v: string }>(`select id as v from public.decision_versions where decision_id = $1 order by version_number desc limit 1`, [d])).rows[0].v

async function semer(db: PGlite, g: G): Promise<Decisions> {
  const u = U(g)
  const m = MAIL(g)
  const i = ID(g)
  await db.exec(`insert into public.bands (id, slug, name) values ('${BAND[g]}', '${SLUG[g]}', 'Groupe ${g}');`)
  await db.exec(`
    insert into public.app_users (email, name, role, is_active, band_id) values
      ('${m.admin}', 'Admin ${g}', 'admin', true, '${BAND[g]}'),
      ('${m.membre}', 'Membre ${g}', 'member', true, '${BAND[g]}'),
      ('${m.inactif}', 'Inactif ${g}', 'member', false, '${BAND[g]}');
    insert into auth.users (id, email, email_confirmed_at) values
      ('${u.admin}', '${m.admin}', now()), ('${u.membre}', '${m.membre}', now()), ('${u.inactif}', '${m.inactif}', now());
    insert into public.app_user_identities (auth_uid, email) values
      ('${u.admin}', '${m.admin}'), ('${u.membre}', '${m.membre}'), ('${u.inactif}', '${m.inactif}')
    on conflict (auth_uid) do nothing;`)

  // Écritures directes « comme le groupe » : superutilisateur avec le JWT de l'admin.
  const ecrire = (sql: string, params: unknown[] = []) => exec(db, { role: 'postgres', uid: u.admin }, sql, params)
  await ecrire(`
    insert into public.songs (id, title) values ('${i.song}', 'Chanson ${g}');
    insert into public.setlists (id, name, created_by) values ('${i.setlist}', 'Setlist ${g}', '${m.admin}');
    insert into public.setlist_songs (setlist_id, song_id, order_index) values ('${i.setlist}', '${i.song}', 1);
    insert into public.contacts (id, first_name, email, created_by) values ('${i.contact}', 'Contact ${g}', 'contact@externe-${g}.test', '${m.admin}');
    insert into public.contact_roles (label) values ('Programmateur');
    insert into public.venues (id, name, created_by) values ('${i.venue}', 'Salle ${g}', '${m.admin}');
    insert into public.venue_contacts (venue_id, contact_id) values ('${i.venue}', '${i.contact}');
    insert into public.concerts (id, date_start, venue_id, contact_id, setlist_id, created_by, gmail_thread_id, cachet)
      values ('${i.concert}', now() + interval '30 days', '${i.venue}', '${i.contact}', '${i.setlist}', '${m.admin}', 'fil-commun', 123);
    insert into public.concert_contacts (concert_id, contact_id) values ('${i.concert}', '${i.contact}');
    insert into public.equipment (id, name, owner_type, owner_id, stored_at_user_id, created_by)
      values ('${i.equipment}', 'Ampli ${g}', 'personal', '${m.membre}', '${m.membre}', '${m.admin}');
    insert into public.concert_equipment (concert_id, equipment_id, checked_by) values ('${i.concert}', '${i.equipment}', '${m.membre}');
    insert into public.concert_transactions (id, concert_id, payer, payer_type, beneficiary, beneficiary_type, amount, created_by)
      values ('${i.transaction}', '${i.concert}', 'Groupe', 'band', 'Membre', 'member', 10, '${u.admin}');
    insert into public.concert_incomes (concert_id, category, amount, collected_by, created_by) values ('${i.concert}', 'merch', 20, '${m.membre}', '${u.admin}');
    insert into public.concert_lineup (concert_id, artist_name, order_index, created_by) values ('${i.concert}', 'Artiste ${g}', 1, '${m.admin}');
    insert into public.concert_parking (concert_id, transaction_id, created_by) values ('${i.concert}', '${i.transaction}', '${m.admin}');
    insert into public.concert_captation (concert_id, type, contact_id, transaction_id, created_by)
      values ('${i.concert}', 'photo', '${i.contact}', '${i.transaction}', '${m.admin}');
    insert into public.concert_preparation (concert_id) values ('${i.concert}');
    insert into public.concert_preparation_member_statuses (concert_id, member_email) values ('${i.concert}', '${m.membre}');
    insert into public.custom_dictionary (user_id, word) values ('${m.membre}', 'motcommun');
    insert into public.push_subscriptions (app_user_email, endpoint, p256dh, auth) values ('${m.membre}', 'https://push.example/${g}', 'cle', 'secret');
    insert into public.gmail_threads (thread_id, subject) values ('fil-commun', 'Sujet ${g}');
    insert into public.integration_tokens (service, refresh_token) values ('gmail', 'jeton-${g}');
    insert into public.app_settings (key, value) values ('reglage-commun', 'valeur ${g}');
    insert into public.drive_file_revisions (drive_file_id, revision, mime_type) values ('fichierPhoto_${g}_0001', 'h:rev1', 'image/jpeg');
    insert into public.publications (id, type, platform, author_id) values ('${i.publication}', 'post', 'instagram', '${m.admin}');
    insert into public.publication_versions (id, publication_id, version_group_id, version_number, created_by)
      values ('${i.pubVersion}', '${i.publication}', gen_random_uuid(), 1, '${m.admin}');
    insert into public.publication_media (version_id, type, source) values ('${i.pubVersion}', 'photo', 'upload');
    insert into public.publication_comments (version_id, element_type, user_id, comment) values ('${i.pubVersion}', 'general', '${m.membre}', 'Commentaire ${g}');
    insert into public.publication_votes (card_id, item_id, user_id, vote) values ('${i.publication}', 'carte', '${m.membre}', 3);`)
  // Dossiers Drive racine (BAR-1172), si la table existe déjà sur cette branche.
  if ((await db.query<{ t: string | null }>(`select to_regclass('public.band_drive_roots')::text as t`)).rows[0].t) {
    await ecrire(`insert into public.band_drive_roots (folder_id, label) values ('dossierRacine_${g}_0001', 'Racine ${g}')`)
  }

  // Décisions : par les RPC, comme l'application.
  const admin = auth(u.admin)
  const membre = auth(u.membre)
  const nominative = await creerDecision(db, admin, {
    p_title: `Nominative ${g}`, p_subject: 'question', p_vote_system: 'approve_reject', p_privacy: 'nominative',
    p_versions: JSON.stringify([{ title: 'V1' }]), p_deadline: enJours(7), p_auto_close_when_all_voted: false,
  })
  const nominativeV = await derniereVersion(db, nominative)
  await exec(db, membre, `select public.cast_decision_vote($1, 'approve', $2)`, [nominative, nominativeV])
  await ecrire(`insert into public.decision_comments (decision_id, version_id, user_id, content) values ($1, $2, $3, 'Commentaire ${g}')`, [nominative, nominativeV, u.membre])

  const choix = await creerDecision(db, admin, {
    p_title: `Choix ${g}`, p_subject: 'options', p_vote_system: 'choice', p_privacy: 'nominative',
    p_versions: JSON.stringify([{ title: 'V1', options: [{ label: 'Alpha' }, { label: 'Bravo' }] }]),
    p_deadline: enJours(7), p_auto_close_when_all_voted: false,
  })
  const choixV = await derniereVersion(db, choix)
  const option = (await db.query<{ id: string }>(`select id from public.decision_options where version_id = $1 order by position limit 1`, [choixV])).rows[0].id
  await exec(db, membre, `select public.cast_decision_ballot($1, $2, $3::jsonb)`, [choix, choixV, JSON.stringify({ options: [option] })])

  const anonyme = await creerDecision(db, admin, {
    p_title: `Anonyme ${g}`, p_subject: 'question', p_vote_system: 'approve_reject', p_privacy: 'anonymous',
    p_versions: JSON.stringify([{ title: 'V1' }]), p_deadline: enJours(7), p_auto_close_when_all_voted: false,
  })
  await exec(db, membre, `select public.cast_anonymous_ballot($1, $2, $3::jsonb)`, [anonyme, await derniereVersion(db, anonyme), JSON.stringify({ vote: 'approve' })])

  const sauvee = await exec(db, admin, `select public.save_publication(null, $1, $2::jsonb, null) as v`, [
    `Publication ${g}`,
    JSON.stringify({
      media: [{ drive_file_id: `fichierPhoto_${g}_0001`, name: 'photo.jpg', mime_type: 'image/jpeg', media_type: 'photo', format: 'post' }],
      caption: `Légende ${g}`, tags: ['#live'], publication_date: enJours(5),
    }),
  ])
  const { decision_id: pub, version_id: pubV } = sauvee[0].v as { decision_id: string; version_id: string }
  await exec(db, admin, `select public.submit_publication($1, $2, null)`, [pub, pubV])
  const element = (await db.query<{ id: string }>(`select id from public.decision_elements where version_id = $1 and kind = 'caption'`, [pubV])).rows[0].id
  await exec(db, membre, `select public.cast_element_vote($1, $2, $3, 'ok', null)`, [pub, pubV, element])

  const close = await creerDecision(db, admin, {
    p_title: `Close ${g}`, p_subject: 'question', p_vote_system: 'approve_reject', p_privacy: 'nominative',
    p_versions: JSON.stringify([{ title: 'V1' }]), p_deadline: enJours(7), p_auto_close_when_all_voted: false,
  })
  await exec(db, membre, `select public.cast_decision_vote($1, 'reject', $2)`, [close, await derniereVersion(db, close)])
  await exec(db, admin, `select public.close_decision($1)`, [close])

  const dispo = await creerDecision(db, admin, {
    p_title: `Disponibilités ${g}`, p_subject: 'date', p_vote_system: 'availability',
    p_versions: JSON.stringify([{ title: 'V1', options: [{ date_at: enJours(20) }, { date_at: enJours(21) }] }]),
    p_deadline: enJours(10), p_auto_close_when_all_voted: false,
  })
  const dispoV = await derniereVersion(db, dispo)
  const opts = (await db.query<{ id: string }>(`select id from public.decision_options where version_id = $1 order by position`, [dispoV])).rows.map((r) => r.id)
  for (const qui of [admin, membre]) {
    await exec(db, qui, `select public.cast_decision_ballot($1, $2, $3::jsonb)`,
      [dispo, dispoV, JSON.stringify({ availability: { [opts[0]]: 'yes', [opts[1]]: 'no' } })])
  }

  await ecrire(`insert into public.decision_reprise_dates_lot3 (decision_id, action) values ('${close}', 'converted');
                insert into public.decision_reprise_publications_lot4 (decision_id, action) values ('${close}', 'converted');`)
  return { nominative, anonyme, close, dispo, dispoV }
}

/**
 * Données du relevé, aux dates maîtrisées (période : les 7 jours de Paris avant aujourd'hui).
 * A : valeurs attendues détaillées dans RELEVE_A. B : d'autres valeurs, toutes dans la
 * période, pour qu'une fuite de B vers le relevé de A se voie.
 */
async function semerReleve(db: PGlite, g: G, d: Decisions) {
  const u = U(g)
  const m = MAIL(g)
  const i = ID(g)
  const b = BAND[g]
  // Une fiche active jamais connectée (activation) : A seulement.
  if (g === 'A') {
    await db.exec(`insert into public.app_users (email, name, role, is_active, band_id) values ('${m.nouveau}', 'Nouveau ${g}', 'member', true, '${b}')`)
  }
  await db.exec(`
    update public.app_user_identities set last_login_at = ${H(48)} where auth_uid = '${u.admin}';
    update public.app_user_identities set last_login_at = now() where auth_uid = '${u.inactif}';

    -- Journal : concerts créés / modifiés par un membre.
    insert into public.activity_log (band_id, event_type, module, entity_type, entity_id, actor_uid, occurred_at) values
      ${g === 'A'
        ? `('${b}', 'create', 'concerts', 'concerts', 'c1', '${u.admin}', ${H(72)}),
           ('${b}', 'create', 'concerts', 'concerts', 'c1', '${u.admin}', ${H(71)}),
           ('${b}', 'create', 'concerts', 'concerts', 'c2', '${u.admin}', ${H(30)}),
           ('${b}', 'update', 'concerts', 'concerts', 'c1', '${u.admin}', ${H(29)}),
           ('${b}', 'create', 'concerts', 'concerts', 'c3', '${u.admin}', ${H(200)}),
           ('${b}', 'create', 'concerts', 'concerts', 'c4', '${u.admin}', now())`
        : `('${b}', 'create', 'concerts', 'concerts', 'b1', '${u.admin}', ${H(72)}),
           ('${b}', 'create', 'concerts', 'concerts', 'b2', '${u.admin}', ${H(72)}),
           ('${b}', 'create', 'concerts', 'concerts', 'b3', '${u.admin}', ${H(72)}),
           ('${b}', 'create', 'concerts', 'concerts', 'b4', '${u.admin}', ${H(72)}),
           ('${b}', 'create', 'concerts', 'concerts', 'b5', '${u.admin}', ${H(72)}),
           ('${b}', 'update', 'concerts', 'concerts', 'b1', '${u.admin}', ${H(70)}),
           ('${b}', 'update', 'concerts', 'concerts', 'b2', '${u.admin}', ${H(70)})`};

    -- Checklist : matériel coché, checklist du concert semé terminée.
    update public.concert_equipment set checked_at = ${H(72)}, status = 'ready' where band_id = '${b}';
    update public.concert_preparation_member_statuses set completed_at = ${H(72)} where band_id = '${b}';

    -- Appareils abonnés.
    insert into public.push_subscriptions (band_id, app_user_email, endpoint, p256dh, auth, user_agent) values
      ('${b}', '${m.admin}', 'https://push.example/${g}/ios', 'cle', 'secret', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) Safari/604.1'),
      ('${b}', '${m.admin}', 'https://push.example/${g}/android', 'cle', 'secret', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120.0 Mobile'),
      ('${b}', '${m.inactif}', 'https://push.example/${g}/inactif', 'cle', 'secret', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X)');

    -- Rappels : concert dont l'échéance J-7 tombe il y a 3 jours, concert joué il y a
    -- 3 jours (échéance J-1 il y a 4 jours), concert annulé (ignoré).
    insert into public.concerts (id, band_id, date_start, created_by, status) values
      ('${i.concertRappel}', '${b}', ${J(4, 20)}, '${m.admin}', 'accepted'),
      ('${i.concertPasse}', '${b}', ${J(-3, 20)}, '${m.admin}', 'accepted'),
      ('${i.concertAnnule}', '${b}', ${J(4, 20)}, '${m.admin}', 'cancelled');
    insert into public.concert_preparation_member_statuses (band_id, concert_id, member_email, completed_at, reminder_sent_7_days_at) values
      ('${b}', '${i.concertRappel}', '${m.admin}', ${J(-5, 10)}, null),
      ('${b}', '${i.concertRappel}', '${m.membre}', null, ${J(-3, 9)}),
      ('${b}', '${i.concertPasse}', '${m.admin}', ${J(-4, 10)}, null),
      ('${b}', '${i.concertPasse}', '${m.membre}', null, null),
      ('${b}', '${i.concertAnnule}', '${m.membre}', null, ${J(-3, 9)});`)

  // Décisions : créées dans la période (nominative et anonyme : Approuver / Refuser ;
  // Disponibilités), close dans la période, réponses aux Disponibilités après 24 h et 72 h
  // (A) ou 1 h et 1 h (B).
  await antidater(db, ['public.decisions'], `
    update public.decisions set created_at = ${H(72)} where id in ('${d.nominative}', '${d.anonyme}');
    update public.decisions set created_at = ${H(120)} where id = '${d.dispo}'`)
  await antidater(db, ['public.decision_results'], `update public.decision_results set closed_at = ${H(50)} where decision_id = '${d.close}'`)
  await antidater(db, ['public.decision_votes'], g === 'A'
    ? `update public.decision_votes set created_at = ${H(96)} where decision_id = '${d.dispo}' and voter_email = '${m.admin}';
       update public.decision_votes set created_at = ${H(48)} where decision_id = '${d.dispo}' and voter_email = '${m.membre}'`
    : `update public.decision_votes set created_at = ${H(119)} where decision_id = '${d.dispo}'`)
}

/**
 * Base rejouée : toutes les migrations, sauf celles de « sauf ». L'exclusion se
 * fait par nom : une migration posée plus tard par une autre tâche reste dans
 * les deux bases comparées.
 */
async function nouvelleBase({ sauf = [] }: { sauf?: string[] } = {}) {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of MIGRATIONS) if (!sauf.includes(f)) await db.exec(read(`supabase/migrations/${f}`))
  await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  return db
}

/** Relevé d'un groupe. Hors transaction, il s'exécute dans une transaction annulée. */
const releve = async (db: PGlite, slug: string, p: Profil = pg, dejaEnTransaction = false) => {
  const appel = () => sous(db, p, `select indicateur, valeur from public.releve_beta($1)`, [slug])
  const r = dejaEnTransaction ? await appel() : await annulee(db, appel)
  if (!r.ok) throw new Error(`${r.code} ${r.message}`)
  return Object.fromEntries(r.rows.map((x) => [x.indicateur as string, x.valeur === null ? null : Number(x.valeur)]))
}

const SYSTEMES = ['approve_reject', 'availability', 'choice', 'rating', 'element_review', 'majority_judgment', 'ranking', 'elimination']

/** Relevé attendu pour A (voir semerReleve). */
function releveA(premier: number, dernier: number) {
  const parSysteme: Record<string, number> = {}
  for (const s of SYSTEMES) {
    parSysteme[`decisions_creees_${s}`] = 0
    parSysteme[`decisions_closes_${s}`] = 0
    parSysteme[`participation_votants_${s}`] = 0
    parSysteme[`participation_membres_${s}`] = 0
  }
  return {
    periode_premier_jour: premier,
    periode_dernier_jour: dernier,
    membres_actifs: 3, // admin, membre, nouveau
    membres_actifs_connectes: 2, // nouveau ne s'est jamais connecté
    membres_actifs_7_jours: 2, // admin (connexion il y a 48 h), membre (votes du jour) ; inactif exclu
    concerts_crees: 2, // c1 (deux entrées), c2 ; c3 avant la période, c4 aujourd'hui
    concerts_modifies: 1,
    ...parSysteme,
    decisions_creees_approve_reject: 2, // nominative + anonyme
    decisions_creees_availability: 1,
    decisions_closes_approve_reject: 1,
    participation_votants_approve_reject: 1,
    participation_membres_approve_reject: 2, // admin + membre actifs à la clôture
    disponibilites_reponses: 2,
    disponibilites_delai_median_heures: 48, // médiane de 24 h et 72 h
    checklist_materiel_coche: 1,
    checklists_terminees: 3, // membre (concert semé), admin (concert à rappel), admin (concert joué)
    checklists_concerts_passes: 2,
    checklists_concerts_passes_terminees: 1,
    membres_abonnes: 2, // admin, membre ; l'abonnement de l'inactif ne compte pas
    appareils_abonnes: 3,
    appareils_ios: 1,
    appareils_android: 1,
    appareils_autres: 1,
    rappels_j14_membres_concernes: 0,
    rappels_j14_attendus: 0,
    rappels_j14_envoyes: 0,
    // J-7 (concert à rappel) : admin avait terminé avant le jour J-7 ; membre abonné et
    // relancé ; nouveau non abonné. Le concert annulé ne compte pas.
    rappels_j7_membres_concernes: 2,
    rappels_j7_attendus: 1,
    rappels_j7_envoyes: 1,
    // J-1 (concert joué) : admin a terminé le jour même (encore concerné), membre et
    // nouveau jamais ; admin et membre abonnés ; aucun rappel horodaté.
    rappels_j1_membres_concernes: 3,
    rappels_j1_attendus: 2,
    rappels_j1_envoyes: 0,
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('BAR-1193 : fonctions de support de la bêta (creer_groupe, releve_beta, supprimer_groupe)', () => {
  let db: PGlite
  let TABLES: string[]
  let dA: Decisions
  let periode: { premier: number; dernier: number }

  beforeAll(async () => {
    db = await nouvelleBase()
    dA = await semer(db, 'A')
    const dB = await semer(db, 'B')
    await semerReleve(db, 'A', dA)
    await semerReleve(db, 'B', dB)
    await db.exec(`insert into auth.users (id, email, email_confirmed_at) values ('${ORPHELIN}', 'orphelin@nulle-part.test', now())`)
    TABLES = await tablesGroupe(db)
    const { rows } = await db.query<{ p: number; d: number }>(`
      select to_char((now() at time zone 'Europe/Paris')::date - 7, 'YYYYMMDD')::int as p,
             to_char((now() at time zone 'Europe/Paris')::date - 1, 'YYYYMMDD')::int as d`)
    periode = { premier: rows[0].p, dernier: rows[0].d }
  }, 120_000)
  afterAll(() => db.close())

  // -------------------------------------------------------------------------
  describe('droits (règle commune, G9)', () => {
    it('security definer, search_path vide, propriétaire postgres ; ni public, ni anon, ni authenticated ; service_role pour le relevé seulement', async () => {
      const { rows } = await db.query<{ f: string; sd: boolean; cfg: string[] | null; owner: string; anon: boolean; auth: boolean; svc: boolean; pub: boolean }>(`
        select p.oid::regprocedure::text as f, p.prosecdef as sd, p.proconfig as cfg, pg_get_userbyid(p.proowner) as owner,
               has_function_privilege('anon', p.oid, 'execute') as anon,
               has_function_privilege('authenticated', p.oid, 'execute') as auth,
               has_function_privilege('service_role', p.oid, 'execute') as svc,
               exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0) as pub
          from pg_proc p
         where p.oid in (to_regprocedure($1), to_regprocedure($2), to_regprocedure($3))
         order by 1`, [FONCTIONS.creer, FONCTIONS.releve, FONCTIONS.supprimer])
      expect(rows).toHaveLength(3)
      for (const f of rows) {
        expect(f.sd, f.f).toBe(true)
        expect(f.cfg ?? [], f.f).toContainEqual(expect.stringMatching(/^search_path=(""|)$/))
        expect(f.owner, f.f).toBe('postgres')
        expect(f.anon, f.f).toBe(false)
        expect(f.auth, f.f).toBe(false)
        expect(f.pub, f.f).toBe(false)
      }
      // BAR-1251 : creer_groupe et supprimer_groupe ne passent que par l'éditeur
      // SQL (postgres) ; la routine hebdomadaire garde le relevé.
      expect(Object.fromEntries(rows.map((f) => [f.f, f.svc]))).toEqual({
        'creer_groupe(text,text,text,text)': false,
        'releve_beta(text)': true,
        'supprimer_groupe(text)': false,
      })
    })

    it('anon, un admin, un membre et un membre inactif authentifiés ne peuvent appeler aucune des trois fonctions', async () => {
      const appels = [
        [`select * from public.creer_groupe('beta1', 'Nom', 'x@y.test', 'Admin')`],
        [`select * from public.releve_beta('groupe-a')`],
        [`select * from public.supprimer_groupe('groupe-a')`],
        [`select * from public.supprimer_groupe('groupe-b')`],
      ]
      for (const p of [anon, auth(U('A').admin), auth(U('A').membre), auth(U('A').inactif), auth(U('B').admin), auth(ORPHELIN)]) {
        for (const [sql] of appels) {
          const r = await annulee(db, () => sous(db, p, sql))
          expect({ p, sql, ok: r.ok, code: r.code }).toEqual({ p, sql, ok: false, code: '42501' })
        }
      }
      // Rien n'a bougé.
      const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from public.bands`)
      expect(rows[0].n).toBe(3)
    })

    it('postgres (éditeur SQL) appelle les trois ; service_role (routine) le relevé seulement', async () => {
      await annulee(db, async () => {
        const c = await sous(db, pg, `select * from public.creer_groupe('beta1', 'Nom', 'x@y.test', 'Admin')`)
        expect(c.ok, c.message ?? '').toBe(true)
        expect(c.rows[0].resultat).toBe('ok')
        const r = await sous(db, pg, `select * from public.releve_beta('groupe-a')`)
        expect(r.ok, r.message ?? '').toBe(true)
        const s = await sous(db, pg, `select * from public.supprimer_groupe('beta1')`)
        expect(s.ok, s.message ?? '').toBe(true)
      })
      await annulee(db, async () => {
        const r = await sous(db, service, `select * from public.releve_beta('groupe-a')`)
        expect(r.ok, r.message ?? '').toBe(true)
        // Une requête /rpc avec la clé service-role ne crée ni ne supprime de groupe.
        for (const sql of [
          `select * from public.creer_groupe('beta1', 'Nom', 'x@y.test', 'Admin')`,
          `select * from public.supprimer_groupe('groupe-a')`,
        ]) {
          const x = await sous(db, service, sql)
          expect({ sql, ok: x.ok, code: x.code }).toEqual({ sql, ok: false, code: '42501' })
        }
        const n = await db.query<{ b: number; u: number }>(`select (select count(*)::int from public.bands) as b, (select count(*)::int from public.app_users) as u`)
        expect(n.rows[0]).toEqual({ b: 3, u: 7 })
      })
    })
  })

  // -------------------------------------------------------------------------
  describe('creer_groupe', () => {
    const CODES_REFUS = [
      'band_slug_invalid',
      'band_slug_reserved',
      'band_slug_taken',
      'band_name_invalid',
      'band_admin_email_invalid',
      'band_admin_email_taken',
      'band_admin_name_invalid',
    ]
    const compter = async () =>
      (await db.query<{ b: number; u: number }>(`select (select count(*)::int from public.bands) as b, (select count(*)::int from public.app_users) as u`)).rows[0]

    /**
     * Appel dans une transaction annulée ; les comptes sont lus DANS la transaction,
     * juste après l'appel : un refus ne doit rien avoir créé, même provisoirement.
     */
    const appeler = (sql: string, params: unknown[] = [], preparation = '') =>
      annulee(db, async () => {
        if (preparation) await db.exec(preparation)
        const r = await sous(db, pg, sql, params)
        return { ...r, apres: await compter() }
      })

    it('crée le groupe et sa fiche admin active (adresse sans espaces, en minuscules) et ne renvoie que (ok, id)', async () => {
      await annulee(db, async () => {
        const r = await sous(db, pg, `select * from public.creer_groupe('beta1', '  Les Testeurs  ', '  Premier.Admin@Exemple.TEST ', ' Camille ')`)
        expect(r.ok, r.message ?? '').toBe(true)
        expect(r.rows).toHaveLength(1)
        expect(Object.keys(r.rows[0])).toEqual(['resultat', 'band_id'])
        expect(r.rows[0].resultat).toBe('ok')
        const nouveau = r.rows[0].band_id as string
        expect(nouveau).toMatch(/^[0-9a-f-]{36}$/)

        const bands = await db.query(`select slug, name from public.bands where id = $1`, [nouveau])
        expect(bands.rows).toEqual([{ slug: 'beta1', name: 'Les Testeurs' }])
        const fiches = await db.query(`select email, name, role, is_active from public.app_users where band_id = $1`, [nouveau])
        expect(fiches.rows).toEqual([{ email: 'premier.admin@exemple.test', name: 'Camille', role: 'admin', is_active: true }])

        // Le premier admin se connecte : son compte Auth le rattache au nouveau groupe.
        const uid = 'eeeeeeee-0000-4000-8000-000000000001'
        await db.exec(`insert into auth.users (id, email, email_confirmed_at) values ('${uid}', 'premier.admin@exemple.test', now());
          insert into public.app_user_identities (auth_uid, email) values ('${uid}', 'premier.admin@exemple.test') on conflict (auth_uid) do nothing;`)
        const qui = await sous(db, auth(uid), `select public.current_band_id() as b, public.is_admin_user() as admin`)
        expect(qui.rows).toEqual([{ b: nouveau, admin: true }])
      })
    })

    it('modèle de la procédure (valeurs entre $v$) : une apostrophe ne casse pas la requête', async () => {
      // La requête telle que l'utilisateur la colle dans l'éditeur SQL, sans paramètre.
      await annulee(db, async () => {
        const r = await sous(db, pg, `select * from public.creer_groupe(
          $v$beta1$v$,
          $v$L'Écho des Caves$v$,
          $v$ Sinead.O'Brien@Exemple.test $v$,
          $v$Zoë d'Arc$v$
        );`)
        expect(r.ok, r.message ?? '').toBe(true)
        expect(r.rows[0].resultat).toBe('ok')
        const fiche = await db.query(`select b.slug, b.name as groupe, u.email, u.name from public.bands b join public.app_users u on u.band_id = b.id where b.id = $1`, [r.rows[0].band_id])
        expect(fiche.rows).toEqual([{ slug: 'beta1', groupe: "L'Écho des Caves", email: "sinead.o'brien@exemple.test", name: "Zoë d'Arc" }])
      })
    })

    it('refuse un slug réservé, déjà pris ou mal formé : renvoie le code, sans erreur, et ne crée rien', async () => {
      const cas: Array<[string | null, string]> = [
        ['www', 'band_slug_reserved'],
        ['admin', 'band_slug_reserved'],
        ['api', 'band_slug_reserved'],
        ['auth', 'band_slug_reserved'],
        ['staging', 'band_slug_reserved'],
        ['barely-blue', 'band_slug_reserved'],
        ['groupe-b', 'band_slug_taken'],
        ['groupe-a', 'band_slug_taken'],
        ['Beta1', 'band_slug_invalid'],
        ['b1', 'band_slug_invalid'],
        ['-beta', 'band_slug_invalid'],
        ['beta-', 'band_slug_invalid'],
        ['be ta', 'band_slug_invalid'],
        ['beta1.evil', 'band_slug_invalid'],
        ['a'.repeat(31), 'band_slug_invalid'],
        [null, 'band_slug_invalid'],
      ]
      for (const [slug, code] of cas) {
        const r = await appeler(`select * from public.creer_groupe($1, 'Nom', 'nouvel.admin@exemple.test', 'Admin')`, [slug])
        expect({ slug, ok: r.ok, rows: r.rows, apres: r.apres }).toEqual({ slug, ok: true, rows: [{ resultat: code, band_id: null }], apres: { b: 3, u: 7 } })
      }
    })

    it('refuse un nom, une adresse ou un nom d’admin invalides, et une adresse déjà membre d’un groupe : code seul, sans erreur, rien de créé', async () => {
      const cas: Array<[unknown[], string]> = [
        [['   ', 'x@y.test', 'Admin'], 'band_name_invalid'],
        [[null, 'x@y.test', 'Admin'], 'band_name_invalid'],
        [['N'.repeat(101), 'x@y.test', 'Admin'], 'band_name_invalid'],
        [['Nom secret', 'pas-une-adresse', 'Admin'], 'band_admin_email_invalid'],
        [['Nom secret', 'deux mots@exemple.test', 'Admin'], 'band_admin_email_invalid'],
        [['Nom secret', 'a@b.test,c@d.test', 'Admin'], 'band_admin_email_invalid'],
        [['Nom secret', null, 'Admin'], 'band_admin_email_invalid'],
        [['Nom secret', '  ADMIN@groupe-b.test ', 'Admin'], 'band_admin_email_taken'],
        [['Nom secret', 'inactif@groupe-a.test', 'Admin'], 'band_admin_email_taken'],
        [['Nom secret', 'x@y.test', '  '], 'band_admin_name_invalid'],
        [['Nom secret', 'x@y.test', 'A'.repeat(41)], 'band_admin_name_invalid'],
      ]
      for (const [args, code] of cas) {
        const r = await appeler(`select * from public.creer_groupe('beta1', $1, $2, $3)`, args)
        expect({ args, ok: r.ok, rows: r.rows, apres: r.apres }).toEqual({ args, ok: true, rows: [{ resultat: code, band_id: null }], apres: { b: 3, u: 7 } })
      }
    })

    it('course perdue (slug ou adresse pris entre la vérification et l’insertion) : même code, sans erreur, rien de créé', async () => {
      // Un déclencheur de test insère la ligne concurrente juste avant celle de
      // creer_groupe, après ses vérifications : l'insertion heurte l'unicité.
      const slugPris = `
        create function public.t_course_slug() returns trigger language plpgsql as $f$
        begin insert into public.bands (slug, name) values (new.slug, 'concurrent'); return new; end $f$;
        create trigger t_course before insert on public.bands for each row
          when (new.name <> 'concurrent') execute function public.t_course_slug();`
      const adressePrise = `
        create function public.t_course_adresse() returns trigger language plpgsql as $f$
        begin
          insert into public.app_users (band_id, email, name, role, is_active)
          values ('${BAND.B}', new.email, 'concurrent', 'admin', true);
          return new;
        end $f$;
        create trigger t_course before insert on public.app_users for each row
          when (new.name <> 'concurrent') execute function public.t_course_adresse();`
      for (const [preparation, code] of [[slugPris, 'band_slug_taken'], [adressePrise, 'band_admin_email_taken']]) {
        const r = await appeler(`select * from public.creer_groupe('beta1', 'Nom', 'x@y.test', 'Admin')`, [], preparation)
        expect({ code, ok: r.ok, message: r.message, rows: r.rows, apres: r.apres }).toEqual({
          code,
          ok: true,
          message: null,
          rows: [{ resultat: code, band_id: null }],
          apres: { b: 3, u: 7 },
        })
      }
    })

    it('une erreur imprévue lève encore une exception, et rien n’est créé', async () => {
      // Contrainte d'unicité inconnue de creer_groupe : elle ne la maquille pas en refus.
      const r = await appeler(`select * from public.creer_groupe('beta1', 'Imprévu', 'x@y.test', 'Admin')`, [], `
        create unique index t_imprevu on public.bands (name) where name = 'Imprévu';
        insert into public.bands (slug, name) values ('imprevu-1', 'Imprévu');`)
      expect([r.ok, r.code]).toEqual([false, '23505'])
      // Seule reste la ligne posée par la préparation du test.
      expect(r.apres).toEqual({ b: 4, u: 7 })
    })

    it('aucun refus ne passe par une erreur ou un message : le source ne lève rien, à part l’erreur imprévue relancée', async () => {
      const { rows } = await db.query<{ src: string }>(`select prosrc as src from pg_proc where oid = to_regprocedure($1)`, [FONCTIONS.creer])
      const src = rows[0].src
      expect(src).not.toMatch(/raise\s+(exception|warning|notice|info|log|debug)\b/i)
      expect(src.match(/\braise\s*;/gi)).toHaveLength(1)
      // Chaque code de refus est bien renvoyé par la fonction.
      for (const code of CODES_REFUS) expect(src, code).toContain(`'${code}'`)
    })
  })

  // -------------------------------------------------------------------------
  describe('releve_beta', () => {
    it('jeu de données : chaque table à band_id a au moins une ligne dans A et dans B', async () => {
      const vides: string[] = []
      for (const g of ['A', 'B'] as G[]) {
        for (const [t, n] of Object.entries(await comptes(db, TABLES, BAND[g]))) if (n === 0) vides.push(`${g} ${t}`)
      }
      // Une nouvelle table à band_id ? Ajoute-lui une ligne dans semer().
      expect(vides).toEqual([])
    })

    it('donne exactement les compteurs attendus pour A, sur la période (7 jours de Paris avant aujourd’hui)', async () => {
      expect(await releve(db, SLUG.A)).toEqual(releveA(periode.premier, periode.dernier))
    })

    it('ne compte que le groupe demandé : supprimer tout B ne change rien au relevé de A, et B a bien ses propres chiffres', async () => {
      const avant = await releve(db, SLUG.A)
      const b = await releve(db, SLUG.B)
      expect(b).not.toEqual(avant)
      expect(b.concerts_crees).toBe(5)
      expect(b.disponibilites_delai_median_heures).toBe(1)
      await annulee(db, async () => {
        const s = await sous(db, pg, `select * from public.supprimer_groupe('groupe-b')`)
        expect(s.ok, s.message ?? '').toBe(true)
        expect(await releve(db, SLUG.A, pg, true)).toEqual(avant)
      })
    })

    it('compteurs seulement : aucune valeur ne désigne une personne, une ligne ou un contenu', async () => {
      const r = await annulee(db, () => sous(db, pg, `select indicateur, valeur, pg_typeof(valeur)::text as type from public.releve_beta('groupe-a')`))
      expect(r.ok).toBe(true)
      for (const x of r.rows) {
        expect(x.indicateur).toMatch(/^[a-z0-9_]+$/)
        expect(x.type).toBe('numeric')
      }
      expect(Object.keys(r.rows[0]).sort()).toEqual(['indicateur', 'type', 'valeur'])
      // Valeurs : des nombres (ou null pour une médiane sans réponse), rien d'autre.
      for (const x of r.rows) expect(x.valeur === null || /^\d+(\.\d)?$/.test(String(x.valeur)), String(x.indicateur)).toBe(true)
      // Noms : la liste fixe des indicateurs, sans aucune donnée du groupe.
      expect(r.rows.map((x) => x.indicateur).sort()).toEqual(Object.keys(releveA(0, 0)).sort())
    })

    it('ne lit ni compteurs anonymes, ni résultat, ni contenu de bulletin, ni montant', async () => {
      const { rows } = await db.query<{ src: string }>(`select prosrc as src from pg_proc where oid = to_regprocedure($1)`, [FONCTIONS.releve])
      const src = rows[0].src
      expect(src).not.toMatch(/tall(y|ies)|verdict|\bchoice\b|\.vote\b|\bamount\b|cachet|\btitle\b|\bname\b|\bcomment\b|\bcontent\b|refresh_token/i)
    })

    it('refuse barely-blue et un groupe inconnu', async () => {
      const bb = await annulee(db, () => sous(db, pg, `select * from public.releve_beta('barely-blue')`))
      expect([bb.ok, bb.code, bb.message]).toEqual([false, '42501', 'band_protected'])
      const inconnu = await annulee(db, () => sous(db, pg, `select * from public.releve_beta('beta9')`))
      expect([inconnu.ok, inconnu.code, inconnu.message]).toEqual([false, 'P0002', 'band_not_found'])
      const nul = await annulee(db, () => sous(db, pg, `select * from public.releve_beta(null)`))
      expect([nul.ok, nul.code, nul.message]).toEqual([false, 'P0002', 'band_not_found'])
    })

    it('refuse Barely Blue même si son slug a changé (identifiant fixe)', async () => {
      await annulee(db, async () => {
        await db.exec(`update public.bands set slug = 'ancien-bb' where id = '${BB}'`)
        const r = await sous(db, pg, `select * from public.releve_beta('ancien-bb')`)
        expect([r.ok, r.code, r.message]).toEqual([false, '42501', 'band_protected'])
        const s = await sous(db, pg, `select * from public.supprimer_groupe('ancien-bb')`)
        expect([s.ok, s.code, s.message]).toEqual([false, '42501', 'band_protected'])
      })
    })
  })

  // -------------------------------------------------------------------------
  describe('supprimer_groupe', () => {
    it('vide tout A (chaque table à band_id, fiches, identités, comptes Auth, ligne bands) et renvoie les comptages par table', async () => {
      const avant = await comptes(db, TABLES, BAND.A)
      await annulee(db, async () => {
        const r = await sous(db, pg, `select nom_table, lignes from public.supprimer_groupe('groupe-a')`)
        expect(r.ok, r.message ?? '').toBe(true)
        const renvoye = Object.fromEntries(r.rows.map((x) => [x.nom_table as string, Number(x.lignes)]))
        expect(renvoye).toEqual({
          ...avant,
          'public.app_user_identities': 3, // admin, membre, inactif (nouveau ne s'est jamais connecté)
          'auth.users': 3,
          'public.bands': 1,
        })
        // Plus aucune ligne de A, nulle part.
        expect(Object.values(await comptes(db, TABLES, BAND.A)).every((n) => n === 0)).toBe(true)
        const reste = await db.query<{ b: number; i: number; a: number }>(`
          select (select count(*)::int from public.bands where id = $1) as b,
                 (select count(*)::int from public.app_user_identities where email like '%@groupe-a.test') as i,
                 (select count(*)::int from auth.users where email like '%@groupe-a.test') as a`, [BAND.A])
        expect(reste.rows[0]).toEqual({ b: 0, i: 0, a: 0 })
      })
    })

    it('ne touche aucune ligne de B, ni Barely Blue, ni un compte Auth sans fiche', async () => {
      const avantB = await empreinte(db, TABLES, BAND.B)
      const avantBB = await empreinte(db, TABLES, BB)
      await annulee(db, async () => {
        const r = await sous(db, pg, `select * from public.supprimer_groupe('groupe-a')`)
        expect(r.ok, r.message ?? '').toBe(true)
        expect(await empreinte(db, TABLES, BAND.B)).toEqual(avantB)
        expect(await empreinte(db, TABLES, BB)).toEqual(avantBB)
        const orphelin = await db.query(`select id from auth.users where id = $1`, [ORPHELIN])
        expect(orphelin.rows).toHaveLength(1)
        // B fonctionne toujours : son admin lit ses décisions.
        const lecture = await sous(db, auth(U('B').admin), `select count(*)::int as n from public.decisions`)
        expect(lecture.rows[0].n).toBeGreaterThan(0)
      })
    })

    it('refuse barely-blue et un groupe inconnu, sans rien supprimer', async () => {
      const avant = await empreinte(db, TABLES, BAND.A)
      for (const [slug, code, message] of [['barely-blue', '42501', 'band_protected'], ['beta9', 'P0002', 'band_not_found'], [null, 'P0002', 'band_not_found']]) {
        const r = await annulee(db, () => sous(db, pg, `select * from public.supprimer_groupe($1)`, [slug]))
        expect({ slug, ok: r.ok, code: r.code, message: r.message }).toEqual({ slug, ok: false, code, message })
      }
      expect(await empreinte(db, TABLES, BAND.A)).toEqual(avant)
    })

    it('appelée par postgres avec le JWT d’un membre, elle n’écrit rien au journal du groupe et réussit', async () => {
      await annulee(db, async () => {
        const r = await sous(db, { role: 'postgres', uid: U('A').admin }, `select * from public.supprimer_groupe('groupe-a')`)
        expect(r.ok, r.message ?? '').toBe(true)
        expect(Object.values(await comptes(db, TABLES, BAND.A)).every((n) => n === 0)).toBe(true)
      })
    })

    it('tout ou rien : si une ligne d’un autre groupe référence un compte Auth du groupe, rien n’est supprimé', async () => {
      const avant = await empreinte(db, TABLES, BAND.A)
      await annulee(db, async () => {
        // Anomalie simulée : une transaction de B créée par le compte Auth de l'admin de A.
        await db.exec(`update public.concert_transactions set created_by = '${U('A').admin}' where band_id = '${BAND.B}'`)
        const r = await sous(db, pg, `select * from public.supprimer_groupe('groupe-a')`)
        expect(r.ok).toBe(false)
        expect(r.code).toBe('23503')
        expect(await empreinte(db, TABLES, BAND.A)).toEqual(avant)
      })
    })

    it('un groupe créé par creer_groupe se supprime par supprimer_groupe', async () => {
      await annulee(db, async () => {
        const c = await sous(db, pg, `select resultat, band_id as id from public.creer_groupe('beta1', 'Nom', 'x@y.test', 'Admin')`)
        expect(c.rows[0].resultat).toBe('ok')
        const nouveau = c.rows[0].id as string
        const s = await sous(db, pg, `select nom_table, lignes from public.supprimer_groupe('beta1') where lignes > 0`)
        expect(s.rows.map((x) => [x.nom_table, Number(x.lignes)])).toEqual([
          ['public.app_users', 1],
          ['public.bands', 1],
        ])
        const reste = await db.query(`select 1 from public.bands where id = $1`, [nouveau])
        expect(reste.rows).toHaveLength(0)
      })
    })
  })

  it('le jeu de décisions de A couvre le vote anonyme (compteurs, participation) avant suppression', async () => {
    const { rows } = await db.query<{ p: number; k: number }>(`
      select (select count(*)::int from public.decision_participations where decision_id = $1) as p,
             (select count(*)::int from private.decision_anonymous_tallies where decision_id = $1) as k`, [dA.anonyme])
    expect(rows[0].p).toBe(1)
    expect(rows[0].k).toBeGreaterThan(0)
  })
})

describe('BAR-1193 : retour arrière', () => {
  const empreinteSchema = async (db: PGlite) => {
    const rows = (await db.exec(FINGERPRINT)).at(-1)!.rows as { part: string; h: string }[]
    return Object.fromEntries(rows.map((r) => [r.part, r.h]))
  }

  it('le correctif passe après 20261230200000', () => {
    expect(MIGRATIONS).toContain(FICHIER)
    expect(MIGRATIONS).toContain(CORRECTIF)
    expect(MIGRATIONS.indexOf(CORRECTIF)).toBeGreaterThan(MIGRATIONS.indexOf(FICHIER))
  })

  it('le retour arrière du correctif rend exactement le schéma de 20261230200000, puis le correctif se rejoue', async () => {
    const avec = await nouvelleBase()
    const sans = await nouvelleBase({ sauf: [CORRECTIF, BAR1316] })
    try {
      const apres = await empreinteSchema(avec)
      await avec.exec(ROLLBACK_BAR1316)
      await avec.exec(ROLLBACK_CORRECTIF)
      expect(await empreinteSchema(avec)).toEqual(await empreinteSchema(sans))
      await avec.exec(read(`supabase/migrations/${CORRECTIF}`))
      await avec.exec(read(`supabase/migrations/${BAR1316}`))
      expect(await empreinteSchema(avec)).toEqual(apres)
    } finally {
      await avec.close()
      await sans.close()
    }
  }, 120_000)

  it('le retour arrière de 20261230200000, appliqué après le correctif, rend le schéma d’avant les fonctions de support, puis les deux migrations se rejouent', async () => {
    const avec = await nouvelleBase()
    const sans = await nouvelleBase({ sauf: [FICHIER, CORRECTIF, BAR1316] })
    try {
      const apres = await empreinteSchema(avec)
      await avec.exec(ROLLBACK_BAR1316)
      await avec.exec(ROLLBACK)
      expect(await empreinteSchema(avec)).toEqual(await empreinteSchema(sans))
      await avec.exec(read(`supabase/migrations/${FICHIER}`))
      await avec.exec(read(`supabase/migrations/${CORRECTIF}`))
      await avec.exec(read(`supabase/migrations/${BAR1316}`))
      expect(await empreinteSchema(avec)).toEqual(apres)
    } finally {
      await avec.close()
      await sans.close()
    }
  }, 120_000)
})
