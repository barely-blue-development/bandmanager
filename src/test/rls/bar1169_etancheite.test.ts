// @vitest-environment node
// BAR-1169 : étanchéité entre groupes (multi-groupe, BAR-1167).
// Preuve automatique et bloquante qu'un groupe ne voit ni ne modifie les données
// d'un autre. Écrite d'après le contrat d'architecture (BAR-1167, §2, §3 et §7) et
// les conditions de sécurité G1 à G10 et G24 (BAR-1170).
//
// Principe : un vrai Postgres (PGlite) reçoit la coquille Supabase puis TOUTES les
// migrations de supabase/migrations/. Les tables, les clés étrangères, les
// contraintes d'unicité, les politiques, les vues et les fonctions exposées sont
// LUES DANS LE CATALOGUE : une table ou une fonction ajoutée plus tard est
// contrôlée sans rien modifier ici.
// Deux groupes A et B, avec dans chacun un admin, un membre et un membre inactif,
// plus un compte Auth sans fiche app_users. Chaque attaque se joue dans une
// transaction annulée. Le verdict repose sur trois critères :
//   - l'empreinte des données de B (toutes tables confondues) est inchangée ;
//   - le résultat ne contient aucun identifiant ni e-mail de B ;
//   - un identifiant de B se comporte EXACTEMENT comme un identifiant inexistant
//     (même code et même message d'erreur), pour ne rien révéler de B.
// Limite : ni GoTrue ni PostgREST. On valide le schéma, la RLS, les déclencheurs
// et les fonctions SQL, ce que PostgREST applique ensuite tel quel.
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

// ---------------------------------------------------------------------------
// Listes blanches (chaque entrée est justifiée ; toute nouvelle entrée se
// discute avec Charles sur BAR-1170 avant d'être ajoutée).
// ---------------------------------------------------------------------------

/** Tables sans band_id (G5). */
const SANS_BAND_ID: Record<string, string> = {
  'public.bands': 'la table des groupes elle-même',
  'public.app_user_identities':
    "exception accordée par Charles (BAR-1170) : relie un compte Auth à un e-mail ; le groupe vient de app_users, une seule source de vérité",
}

/** Schémas fournis par Supabase (coquille du harnais), hors du garde-fou. Tous les autres schémas sont « à nous ». */
const SCHEMAS_PLATEFORME = new Set(['pg_catalog', 'information_schema', 'pg_toast', 'auth', 'extensions', 'storage', 'realtime', 'vault', 'graphql', 'graphql_public', 'net', 'cron', 'supabase_functions', 'pgsodium', 'pgsodium_masks', 'supabase_migrations'])

/**
 * Tables où un compte inactif (ou sans fiche) lit encore SA ligne, et elle seule (G24).
 * Valeur : colonne qui la désigne (uid Auth ou e-mail). Comportement de dev conservé
 * (critère 5) : l'écran « accès refusé » lit is_active sur la fiche du compte.
 */
const LIGNE_PROPRE: Record<string, string> = {
  'public.app_users': 'email', // politique « Users can read own record by email » (baseline)
  'public.app_user_identities': 'auth_uid', // connexion : rattachement du compte Auth à sa fiche
}

/**
 * Erreur levée par le déclencheur d'immuabilité de band_id (G3). Exigée telle quelle
 * (T5, BAR-1190) : avec les clés composites, `set band_id = B` échoue déjà sur la clé
 * étrangère ; seul le code ET le message prouvent que le déclencheur a joué.
 * Convention proposée à Karim sur BAR-1168 ; à aligner ici si elle change.
 * Postgres déclenche les BEFORE UPDATE par ordre alphabétique de nom : celui-ci doit
 * passer avant les déclencheurs métier (ex. decision_version_locked).
 */
const IMMUABLE = { code: '42501', message: 'band_id_immutable' }

/**
 * Seule politique restrictive qui s'écarte de l'expression exacte (T1, décision 2 de
 * Charles sur BAR-1190) : sur public.app_users, un compte lit SA fiche (écran « accès
 * refusé »), par l'e-mail de son identité, unique dans toute la base (G2). Le `with check`
 * reste exact : un inactif ne modifie pas sa fiche (T6).
 */
const RESTRICTIVE_USING_ADMIS: Record<string, string> = {
  'public.app_users': '(band_id=(SELECTcurrent_band_id()AScurrent_band_id))OR(email=(SELECTget_user_email()ASget_user_email))',
}

/** Unicités globales admises (G6) : toutes les autres incluent band_id. */
const UNICITE_GLOBALE: Record<string, string> = {
  'public.app_users(email)': "G2 : l'e-mail reste unique dans toute la base (contrôle d'identité)",
  'public.app_user_identities(auth_uid)': 'G2 : un compte Auth, une fiche',
  'public.app_user_identities(email)': 'G2 : une fiche, un compte Auth',
  'public.bands(slug)': "le slug est l'adresse du groupe",
  'public.bands(id)': 'clé du groupe',
}

/**
 * Colonnes qui désignent un membre par son e-mail (G7). Toute colonne texte de ce
 * nom, dans une table à band_id, doit refuser un membre d'un autre groupe, avec ou
 * sans clé étrangère. Les e-mails de contacts externes (contact_email) n'en font pas partie.
 */
const COLONNE_MEMBRE = /^(voter_email|member_email|app_user_email|user_id|owner_id|stored_at_user_id|created_by|checked_by|collected_by|author_id)$/

/**
 * Fonctions exécutables par anon ou authenticated (G9), FIGÉES. Ajouter une
 * fonction exposée fait échouer ce test tant qu'elle n'est pas inscrite ici ET
 * dans CAS_RPC (cas inter-groupes) plus bas.
 * Valeur : rôles qui peuvent l'exécuter.
 */
const FONCTIONS_EXPOSEES: Record<string, string> = {
  'add_decision_version(uuid,jsonb)': 'authenticated',
  'app_users_instruments_valides(text[])': 'authenticated',
  'approve_remaining_elements(uuid,uuid)': 'authenticated',
  'band_public_name(text)': 'anon,authenticated',
  'cast_anonymous_ballot(uuid,uuid,jsonb)': 'authenticated',
  'cast_decision_ballot(uuid,uuid,jsonb)': 'authenticated',
  'cast_decision_vote(uuid,decision_vote_value,uuid,jsonb)': 'authenticated',
  'cast_element_vote(uuid,uuid,uuid,decision_element_vote_value,text)': 'authenticated',
  'close_decision(uuid)': 'authenticated',
  'count_activity_log(text[],text[],text[],text,text,timestamp with time zone,timestamp with time zone,text,boolean)': 'authenticated',
  'create_decision(text,decision_template_type,text,timestamp with time zone,jsonb,decision_subject,decision_vote_system,decision_privacy,boolean,uuid,boolean)': 'authenticated',
  'current_band_id()': 'authenticated',
  'decision_ballot_nonempty(jsonb)': 'authenticated',
  'decision_ballots_hidden(uuid)': 'authenticated',
  'decision_choice_error(uuid,decision_vote_system,boolean,jsonb)': 'authenticated',
  'decision_element_fingerprint(decision_elements)': 'authenticated',
  'decision_element_review_tally(uuid)': 'authenticated',
  'decision_has_votes(uuid)': 'authenticated',
  'decision_is_author(uuid)': 'authenticated',
  'decision_latest_version_id(uuid)': 'authenticated',
  'decision_lock(uuid)': 'authenticated',
  'decision_subject_from_template(decision_template_type)': 'authenticated',
  'decision_version_verrouillee(uuid)': 'authenticated',
  'decision_voters(uuid)': 'authenticated',
  'get_activity_log(text[],text[],text[],text,text,timestamp with time zone,timestamp with time zone,text,boolean,timestamp with time zone,bigint,integer)': 'authenticated',
  'get_user_email()': 'anon,authenticated',
  'identite_visible_par_membre(text)': 'authenticated',
  'is_active_user()': 'anon,authenticated',
  'is_admin_user()': 'anon,authenticated',
  'log_sign_out()': 'authenticated',
  'mark_publication_published(uuid,text,timestamp with time zone)': 'authenticated',
  'publication_content_error(jsonb)': 'authenticated',
  'publication_default_deadline(timestamp with time zone)': 'authenticated',
  'publication_diff(uuid)': 'authenticated',
  'publication_version_error(uuid)': 'authenticated',
  'retract_decision_vote(uuid,uuid)': 'authenticated',
  'save_publication(uuid,text,jsonb,uuid)': 'authenticated',
  'submit_publication(uuid,uuid,timestamp with time zone)': 'authenticated',
}

// ---------------------------------------------------------------------------
// Groupes, comptes et identifiants de test
// ---------------------------------------------------------------------------

type G = 'A' | 'B'
const PREFIXE: Record<G, string> = { A: 'aaaaaaaa', B: 'bbbbbbbb' }
const id = (g: G, n: number) => `${PREFIXE[g]}-0000-4000-8000-${String(n).padStart(12, '0')}`
const BAND: Record<G, string> = { A: id('A', 0), B: id('B', 0) }
const SLUG: Record<G, string> = { A: 'groupe-a', B: 'groupe-b' }
const NOM: Record<G, string> = { A: 'Groupe A', B: 'Groupe B' }
const U = (g: G) => ({ admin: id(g, 1), membre: id(g, 2), inactif: id(g, 3) })
const MAIL = (g: G) => {
  const s = g.toLowerCase()
  return { admin: `admin@groupe-${s}.test`, membre: `membre@groupe-${s}.test`, inactif: `inactif@groupe-${s}.test` }
}
const ORPHELIN = 'cccccccc-0000-4000-8000-000000000001' // compte Auth sans fiche app_users
const FANTOME_MAIL = 'fantome@nulle-part.test'

const enJours = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()

// ---------------------------------------------------------------------------
// Exécution sous un profil
// ---------------------------------------------------------------------------

type Profil =
  | { role: 'anon' }
  | { role: 'authenticated'; uid: string; meta?: Record<string, unknown> }
  | { role: 'service_role' }
  | { role: 'postgres'; uid?: string } // superutilisateur : équivaut à une fonction security definer / pg_cron

const anon: Profil = { role: 'anon' }
const service: Profil = { role: 'service_role' }
const auth = (uid: string): Profil => ({ role: 'authenticated', uid })
const P = {
  adminA: auth(U('A').admin),
  membreA: auth(U('A').membre),
  inactifA: auth(U('A').inactif),
  adminB: auth(U('B').admin),
  membreB: auth(U('B').membre),
  orphelin: auth(ORPHELIN),
}

function claims(p: Profil) {
  if (p.role === 'anon') return { role: 'anon' }
  if (p.role === 'service_role') return { role: 'service_role' }
  if (p.role === 'postgres') return p.uid ? { sub: p.uid, role: 'authenticated' } : {}
  return { sub: p.uid, role: 'authenticated', ...(p.meta ? { user_metadata: p.meta } : {}) }
}

interface Issue {
  ok: boolean
  rows: Record<string, unknown>[]
  n: number
  code: string | null
  message: string | null
}

/** Exécute sql sous le profil p, dans un point de sauvegarde (doit être dans une transaction). */
async function sous(db: PGlite, p: Profil, sql: string, params: unknown[] = [], multi = false): Promise<Issue> {
  await db.exec('savepoint s')
  await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims(p))])
  if (p.role !== 'postgres') await db.exec(`set local role ${p.role}`)
  try {
    const r = multi
      ? ((await db.exec(sql)).at(-1) ?? { rows: [], affectedRows: 0 })
      : await db.query<Record<string, unknown>>(sql, params)
    await db.exec('release savepoint s')
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', true)`)
    return { ok: true, rows: r.rows as Record<string, unknown>[], n: r.affectedRows ?? r.rows.length, code: null, message: null }
  } catch (e) {
    await db.exec('rollback to savepoint s')
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', true)`)
    const x = e as { code?: string; message?: string }
    return { ok: false, rows: [], n: 0, code: x.code ?? null, message: x.message ?? String(e) }
  }
}

/** Transaction toujours annulée : aucune attaque ne laisse de trace pour la suivante. */
async function annulee<T>(db: PGlite, fn: () => Promise<T>): Promise<T> {
  await db.exec('begin')
  try {
    return await fn()
  } finally {
    await db.exec('rollback')
  }
}

/** Exécution hors transaction (préparation des données). */
async function exec(db: PGlite, p: Profil, sql: string, params: unknown[] = []) {
  await db.exec('begin')
  const r = await sous(db, p, sql, params, params.length === 0 && sql.trim().replace(/;\s*$/, '').includes(';'))
  await db.exec(r.ok ? 'commit' : 'rollback')
  if (!r.ok) throw new Error(`${r.code} ${r.message}\n${sql}`)
  return r.rows
}

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------

interface Table {
  nom: string // schéma.table
  rls: boolean
  bandId: boolean // colonne band_id uuid not null
  colonnes: { nom: string; type: string; genere: boolean; defaut: boolean }[]
  pk: string[]
}

async function tables(db: PGlite): Promise<Table[]> {
  const { rows } = await db.query<{ nom: string; rls: boolean; cols: Table['colonnes']; pk: string[] | null }>(`
    select format('%s.%s', n.nspname, c.relname) as nom, c.relrowsecurity as rls,
           (select json_agg(json_build_object('nom', a.attname, 'type', format_type(a.atttypid, a.atttypmod),
                     'genere', a.attidentity <> '' or a.attgenerated <> '', 'defaut', a.atthasdef) order by a.attnum)
              from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as cols,
           (select array_agg(a.attname order by a.attnum) from pg_constraint k
              join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any (k.conkey)
             where k.conrelid = c.oid and k.contype = 'p') as pk
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p') and n.nspname not like 'pg\\_%' and n.nspname <> all ($1::text[])
     order by 1`, [[...SCHEMAS_PLATEFORME]])
  const bandId = await db.query<{ nom: string }>(`
    select format('%s.%s', n.nspname, c.relname) as nom
      from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
     where a.attname = 'band_id' and a.atttypid = 'uuid'::regtype and a.attnotnull and not a.attisdropped`)
  const avec = new Set(bandId.rows.map((r) => r.nom))
  return rows.map((r) => ({ nom: r.nom, rls: r.rls, bandId: avec.has(r.nom), colonnes: r.cols, pk: r.pk ?? [] }))
}

const qi = (nom: string) => nom.split('.').map((x) => `"${x}"`).join('.')

/** Empreinte de toutes les lignes d'un groupe, toutes tables confondues (lecture superutilisateur). */
async function empreinte(db: PGlite, ts: Table[], band: string) {
  const sql = ts
    .filter((t) => t.bandId)
    .map((t) => `select '${t.nom}' as t, coalesce(md5(string_agg(md5(x::text), ',' order by md5(x::text))), '-') as h from ${qi(t.nom)} x where band_id = $1`)
    .join(' union all ')
  const { rows } = await db.query<{ t: string; h: string }>(sql, [band])
  return Object.fromEntries(rows.map((r) => [r.t, r.h]))
}

/** Identifiants (uuid) et e-mails présents dans les lignes de B : jetons interdits dans toute réponse faite à A. */
async function jetons(db: PGlite, ts: Table[], g: G) {
  const out = new Set<string>()
  for (const t of ts.filter((x) => x.bandId)) {
    const { rows } = await db.query<{ j: unknown }>(`select to_jsonb(x) as j from ${qi(t.nom)} x where band_id = $1`, [BAND[g]])
    const visite = (v: unknown) => {
      if (typeof v === 'string') {
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) out.add(v)
        if (/@groupe-[ab]\.test$/.test(v)) out.add(v)
      } else if (Array.isArray(v)) v.forEach(visite)
      else if (v && typeof v === 'object') Object.values(v).forEach(visite)
    }
    rows.forEach((r) => visite(r.j))
  }
  return out
}

const prefixer = (o: Record<string, string>, p: string) => Object.fromEntries(Object.entries(o).map(([k, v]) => [p + k, v]))

const fuites = (valeur: unknown, interdits: Set<string>) => {
  const s = JSON.stringify(valeur) ?? ''
  return [...interdits].filter((j) => s.includes(j))
}

// ---------------------------------------------------------------------------
// Jeu de données : chaque groupe reçoit au moins une ligne dans chaque table.
// Les valeurs « naturelles » sont volontairement les MÊMES dans les deux groupes
// (clé de réglage, service Gmail, fil Gmail, libellé de rôle, fichier Drive) :
// l'unicité par groupe (G6) est ainsi éprouvée dès la préparation.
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
  clientRequest: id(g, 19),
})

interface Decisions {
  nominative: string
  nominativeV: string
  choix: string
  choixV: string
  option: string
  anonyme: string
  anonymeV: string
  pub: string
  pubV: string
  element: string
  close: string
  // Lot 6 (BAR-877) : Mentions nominatif ouvert (bulletin du membre), Classer
  // nominatif clos (bulletins lisibles), Élimination anonyme ouvert (BAR-1219).
  mentions: string
  mentionsV: string
  mentionsO1: string
  mentionsO2: string
  mentionsO3: string
  classerClos: string
  elimination: string
  eliminationV: string
  eliminationO1: string
  eliminationO2: string
  eliminationO3: string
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
  await db.exec(`insert into public.bands (id, slug, name) values ('${BAND[g]}', '${SLUG[g]}', '${NOM[g]}');`)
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

  // Écritures directes « comme le groupe » : superutilisateur avec le JWT de l'admin,
  // pour que le défaut band_id = current_band_id() s'applique.
  const ecrire = (sql: string, params: unknown[] = []) => exec(db, { role: 'postgres', uid: u.admin }, sql, params)
  await ecrire(`
    insert into public.songs (id, title) values ('${i.song}', 'Chanson ${g}');
    insert into public.setlists (id, name, created_by) values ('${i.setlist}', 'Setlist ${g}', '${m.admin}');
    insert into public.setlist_songs (setlist_id, song_id, order_index) values ('${i.setlist}', '${i.song}', 1);
    insert into public.contacts (id, first_name, email, created_by) values ('${i.contact}', 'Contact ${g}', 'contact@externe-${g}.test', '${m.admin}');
    insert into public.contact_roles (label) values ('Programmateur');
    insert into public.venues (id, name, created_by) values ('${i.venue}', 'Salle ${g}', '${m.admin}');
    insert into public.venue_contacts (venue_id, contact_id) values ('${i.venue}', '${i.contact}');
    insert into public.concerts (id, date_start, venue_id, contact_id, setlist_id, created_by, gmail_thread_id)
      values ('${i.concert}', now() + interval '10 days', '${i.venue}', '${i.contact}', '${i.setlist}', '${m.admin}', 'fil-commun');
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
    insert into public.drive_file_revisions (drive_file_id, revision, mime_type) values
      ('fichierCommun_0001', 'h:rev1', 'image/jpeg'), ('fichierPhoto_${g}_0001', 'h:rev1', 'image/jpeg');
    insert into public.band_drive_roots (folder_id, label) values ('dossierRacine_${g}_0001', 'Dossier ${g}');
    insert into public.publications (id, type, platform, author_id) values ('${i.publication}', 'post', 'instagram', '${m.admin}');
    insert into public.publication_versions (id, publication_id, version_group_id, version_number, created_by)
      values ('${i.pubVersion}', '${i.publication}', gen_random_uuid(), 1, '${m.admin}');
    insert into public.publication_media (version_id, type, source) values ('${i.pubVersion}', 'photo', 'upload');
    insert into public.publication_comments (version_id, element_type, user_id, comment) values ('${i.pubVersion}', 'general', '${m.membre}', 'Commentaire ${g}');
    insert into public.publication_votes (card_id, item_id, user_id, vote) values ('${i.publication}', 'carte', '${m.membre}', 3);`)

  // Décisions : par les RPC, comme l'application.
  const admin = auth(u.admin)
  const membre = auth(u.membre)
  const nominative = await creerDecision(db, admin, {
    p_title: `Nominative ${g}`, p_subject: 'question', p_vote_system: 'approve_reject', p_privacy: 'nominative',
    p_versions: JSON.stringify([{ title: 'V1' }]), p_deadline: enJours(7), p_auto_close_when_all_voted: false,
    p_client_request_id: i.clientRequest,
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
  const anonymeV = await derniereVersion(db, anonyme)
  await exec(db, membre, `select public.cast_anonymous_ballot($1, $2, $3::jsonb)`, [anonyme, anonymeV, JSON.stringify({ vote: 'approve' })])

  const fichier = `fichierPhoto_${g}_0001`
  const sauvee = await exec(db, admin, `select public.save_publication(null, $1, $2::jsonb, null) as v`, [
    `Publication ${g}`,
    JSON.stringify({
      media: [{ drive_file_id: fichier, name: 'photo.jpg', mime_type: 'image/jpeg', media_type: 'photo', format: 'post' }],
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

  // Lot 6 (BAR-877) : décisions à options classées ou notées (BAR-1219). Sans elles,
  // decision_voters et decision_ballots_hidden n'ont rien de B à laisser fuir.
  const lot6 = async (systeme: string, privacy: string) => {
    const d = await creerDecision(db, admin, {
      p_title: `Lot 6 ${systeme} ${g}`, p_subject: 'options', p_vote_system: systeme, p_privacy: privacy,
      p_versions: JSON.stringify([{ title: 'V1', options: [{ label: 'Alpha' }, { label: 'Bravo' }, { label: 'Charlie' }] }]),
      p_deadline: enJours(7), p_auto_close_when_all_voted: false,
    })
    const v = await derniereVersion(db, d)
    const o = (await db.query<{ id: string }>(`select id from public.decision_options where version_id = $1 order by position`, [v])).rows.map((r) => r.id)
    return { d, v, o }
  }
  const mentions = await lot6('majority_judgment', 'nominative')
  await exec(db, membre, `select public.cast_decision_ballot($1, $2, $3::jsonb)`,
    [mentions.d, mentions.v, JSON.stringify({ mentions: { [mentions.o[0]]: 5, [mentions.o[1]]: 2, [mentions.o[2]]: 0 } })])
  const classer = await lot6('ranking', 'nominative')
  for (const qui of [admin, membre]) {
    await exec(db, qui, `select public.cast_decision_ballot($1, $2, $3::jsonb)`, [classer.d, classer.v, JSON.stringify({ ranking: classer.o })])
  }
  await exec(db, admin, `select public.close_decision($1)`, [classer.d])
  const elimination = await lot6('elimination', 'anonymous')
  await exec(db, membre, `select public.cast_anonymous_ballot($1, $2, $3::jsonb)`,
    [elimination.d, elimination.v, JSON.stringify({ ranking: elimination.o })])

  // Tables de reprise (historique des lots 3 et 4), écrites par les migrations.
  await ecrire(`insert into public.decision_reprise_dates_lot3 (decision_id, action) values ($1, 'converted');
                insert into public.decision_reprise_publications_lot4 (decision_id, action) values ($1, 'converted');`.replace(/\$1/g, `'${close}'`))
  return {
    nominative, nominativeV, choix, choixV, option, anonyme, anonymeV, pub, pubV, element, close,
    mentions: mentions.d, mentionsV: mentions.v, mentionsO1: mentions.o[0], mentionsO2: mentions.o[1], mentionsO3: mentions.o[2],
    classerClos: classer.d,
    elimination: elimination.d, eliminationV: elimination.v,
    eliminationO1: elimination.o[0], eliminationO2: elimination.o[1], eliminationO3: elimination.o[2],
  }
}

async function nouvelleBase() {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of MIGRATIONS) await db.exec(read(`supabase/migrations/${f}`))
  // Valeur de session : après une transaction, un réglage local revient à '' (JSON invalide pour auth.uid()).
  await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  return db
}

async function baseDeuxGroupes() {
  const db = await nouvelleBase()
  const dA = await semer(db, 'A')
  const dB = await semer(db, 'B')
  await db.exec(`insert into auth.users (id, email, email_confirmed_at) values ('${ORPHELIN}', 'orphelin@nulle-part.test', now())`)
  return { db, dA, dB }
}

// ===========================================================================
// 1. Garde-fous de catalogue (G3, G4, G5, G6, G7, G8, G9, vues, Realtime, Storage)
//    Ils n'ont besoin d'aucune donnée : sur `dev`, ils décrivent précisément ce
//    qui manque.
// ===========================================================================

describe('BAR-1169 · garde-fous de catalogue', () => {
  let db: PGlite
  let ts: Table[]
  beforeAll(async () => {
    db = await nouvelleBase()
    ts = await tables(db)
  }, 120_000)
  afterAll(() => db?.close())

  it('le catalogue couvre bien public et private (pas de liste tenue à la main)', () => {
    const schemas = new Set(ts.map((t) => t.nom.split('.')[0]))
    expect(schemas).toContain('public')
    expect(schemas).toContain('private')
    expect(ts.length).toBeGreaterThanOrEqual(44)
  })

  it('G5 · chaque table a la RLS activée', () => {
    expect(ts.filter((t) => !t.rls).map((t) => t.nom)).toEqual([])
  })

  it('G5 · chaque table a une colonne band_id uuid not null (hors liste blanche commentée)', () => {
    const manquantes = ts.filter((t) => !t.bandId && !(t.nom in SANS_BAND_ID)).map((t) => t.nom)
    expect(manquantes).toEqual([])
  })

  it('G5 · la liste blanche ne contient que des tables qui existent et sans band_id', () => {
    for (const nom of Object.keys(SANS_BAND_ID)) {
      const t = ts.find((x) => x.nom === nom)
      expect(t, nom).toBeDefined()
      expect(t!.bandId, nom).toBe(false)
    }
  })

  it('G8 · band_id référence bands(id), sans cascade ni mise à null', async () => {
    const { rows } = await db.query<{ t: string; ok: boolean }>(`
      select format('%s.%s', n.nspname, c.relname) as t,
             exists (select 1 from pg_constraint k
                      where k.conrelid = c.oid and k.contype = 'f' and k.confrelid = to_regclass('public.bands')
                        and k.conkey = array[a.attnum] and k.confdeltype in ('r', 'a')) as ok
        from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
       where a.attname = 'band_id' and c.relkind = 'r' and not a.attisdropped`)
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.filter((r) => !r.ok).map((r) => r.t)).toEqual([])
    // Et aucune clé vers bands n'efface en cascade.
    const cascade = await db.query<{ t: string }>(`select conrelid::regclass::text as t from pg_constraint
      where contype = 'f' and confrelid = to_regclass('public.bands') and confdeltype in ('c', 'n', 'd')`)
    expect(cascade.rows).toEqual([])
  })

  it('G4 · chaque table à band_id porte une politique RESTRICTIVE FOR ALL band_id = (select current_band_id()), pour tous les rôles', async () => {
    const { rows } = await db.query<{ t: string; roles: string[]; qual: string | null; chk: string | null }>(`
      select format('%s.%s', n.nspname, c.relname) as t,
             array(select case when r = 0 then 'public' else r::regrole::text end from unnest(p.polroles) r) as roles,
             pg_get_expr(p.polqual, p.polrelid) as qual, pg_get_expr(p.polwithcheck, p.polrelid) as chk
        from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
       where not p.polpermissive and p.polcmd = '*'`)
    const norm = (s: string | null) => (s ?? '').replace(/\s+/g, '').replace(/public\./g, '').replace(/^\((.*)\)$/, '$1')
    const attendu = 'band_id=(SELECTcurrent_band_id()AScurrent_band_id)'
    const couvre = (r: (typeof rows)[number]) =>
      (norm(r.qual) === attendu || norm(r.qual) === RESTRICTIVE_USING_ADMIS[r.t]) && norm(r.chk) === attendu &&
      (r.roles.includes('public') || (r.roles.includes('anon') && r.roles.includes('authenticated')))
    const sans = ts.filter((t) => t.bandId && !rows.some((r) => r.t === t.nom && couvre(r))).map((t) => t.nom)
    expect(ts.some((t) => t.bandId)).toBe(true)
    expect(sans).toEqual([])
  })

  it('G4/G8 · bands : RLS, aucune écriture ni lecture anonyme accordée par une politique', async () => {
    const t = ts.find((x) => x.nom === 'public.bands')
    expect(t?.rls).toBe(true)
    const { rows } = await db.query<{ cmd: string; roles: string[] }>(`
      select polcmd::text as cmd, array(select case when r = 0 then 'public' else r::regrole::text end from unnest(polroles) r) as roles
        from pg_policy where polrelid = to_regclass('public.bands') and polpermissive`)
    expect(rows.filter((r) => r.cmd !== 'r')).toEqual([]) // aucune politique d'écriture
    expect(rows.filter((r) => r.roles.includes('anon') || r.roles.includes('public'))).toEqual([])
  })

  it('G6 · toute unicité (clé primaire, contrainte ou index unique) d’une table à band_id inclut band_id', async () => {
    // Seule exception (décision 3 de Charles, T2 sur BAR-1190) : une unicité qui contient
    // la colonne id, à condition que id soit À ELLE SEULE la clé primaire ET qu'elle soit
    // non devinable : uuid avec défaut, ou identité `generated always`. Une telle unicité
    // ne permet aucune collision au-delà de la clé primaire. Un id bigint en nextval ou en
    // `generated by default` se devinerait : pas d'exemption.
    // Une unicité sans band_id, même sur un parent propre à un groupe (concert_id…),
    // révèle l'existence d'une ligne de B par un « doublon » (23505) là où un identifiant
    // inconnu donne 23503.
    const { rows } = await db.query<{ t: string; cols: string[]; id_pk_non_devinable: boolean }>(`
      with u as (
        select i.indrelid as rel, i.indexrelid, array(select a.attname from unnest(i.indkey) k join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k) as cols,
               array(select k from unnest(i.indkey) k) as nums
          from pg_index i where i.indisunique)
      select format('%s.%s', n.nspname, c.relname) as t, u.cols,
             ('id' = any (u.cols) and exists (
                select 1 from pg_attribute a
                  join pg_constraint pk on pk.conrelid = a.attrelid and pk.contype = 'p' and pk.conkey = array[a.attnum]
                 where a.attrelid = u.rel and a.attname = 'id'
                   and ((a.atttypid = 'uuid'::regtype and a.atthasdef) or a.attidentity = 'a'))) as id_pk_non_devinable
        from u join pg_class c on c.oid = u.rel join pg_namespace n on n.oid = c.relnamespace
       where n.nspname not like 'pg\\_%' and n.nspname <> all ($1::text[])`, [[...SCHEMAS_PLATEFORME]])
    const avecBand = new Set(ts.filter((t) => t.bandId).map((t) => t.nom))
    expect(avecBand.size).toBeGreaterThan(0)
    const globales = rows
      .filter((r) => avecBand.has(r.t) && !r.cols.includes('band_id') && !r.id_pk_non_devinable)
      .map((r) => `${r.t}(${r.cols.join(',')})`)
      .filter((k) => !(k in UNICITE_GLOBALE))
    expect(globales).toEqual([])
  })

  it('G7 · toute clé étrangère entre deux tables à band_id (y compris vers app_users) inclut band_id des deux côtés', async () => {
    const { rows } = await db.query<{ src: string; dst: string; def: string; ok: boolean }>(`
      select format('%s.%s', ns.nspname, cs.relname) as src, format('%s.%s', nd.nspname, cd.relname) as dst,
             pg_get_constraintdef(k.oid) as def,
             (select a.attnum from pg_attribute a where a.attrelid = k.conrelid and a.attname = 'band_id') = any (k.conkey)
             and (select a.attnum from pg_attribute a where a.attrelid = k.confrelid and a.attname = 'band_id') = any (k.confkey) as ok
        from pg_constraint k
        join pg_class cs on cs.oid = k.conrelid join pg_namespace ns on ns.oid = cs.relnamespace
        join pg_class cd on cd.oid = k.confrelid join pg_namespace nd on nd.oid = cd.relnamespace
       where k.contype = 'f' and k.confrelid <> to_regclass('public.bands')`)
    const avecBand = new Set(ts.filter((t) => t.bandId).map((t) => t.nom))
    expect(avecBand.size).toBeGreaterThan(0)
    const fautives = rows.filter((r) => avecBand.has(r.src) && (avecBand.has(r.dst) || r.dst === 'public.app_users') && !r.ok)
    expect(fautives.map((r) => `${r.src} → ${r.def}`)).toEqual([])
  })

  it('G3 · chaque table à band_id porte un déclencheur BEFORE UPDATE FOR EACH ROW qui contrôle band_id', async () => {
    // Le comportement est vérifié table par table plus bas ; ici, la présence du déclencheur
    // (ligne, avant, sur update) dont la fonction lit band_id.
    const { rows } = await db.query<{ t: string }>(`
      select distinct format('%s.%s', n.nspname, c.relname) as t
        from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace
        join pg_proc f on f.oid = g.tgfoid
       where not g.tgisinternal and g.tgenabled <> 'D' and (g.tgtype & 1) = 1 and (g.tgtype & 2) = 2 and (g.tgtype & 16) = 16
         and f.prosrc ~ 'band_id'`)
    const avec = new Set(rows.map((r) => r.t))
    expect(ts.filter((t) => t.bandId && !avec.has(t.nom)).map((t) => t.nom)).toEqual([])
  })

  it('G5 · chaque vue est en security_invoker', async () => {
    const { rows } = await db.query<{ v: string; opts: string[] | null }>(`
      select format('%s.%s', n.nspname, c.relname) as v, c.reloptions as opts
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where c.relkind in ('v', 'm') and n.nspname not like 'pg\\_%' and n.nspname <> all ($1::text[])`, [[...SCHEMAS_PLATEFORME]])
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.filter((r) => !(r.opts ?? []).some((o) => /^security_invoker=(true|on|1)$/i.test(o))).map((r) => r.v)).toEqual([])
  })

  it('G5 · aucune table publiée dans Realtime, aucun bucket Storage (sans revue sécurité)', async () => {
    const pub = await db.query(`select * from pg_publication_tables where pubname = 'supabase_realtime'`)
    expect(pub.rows).toEqual([])
    // Le harnais n'a ni Realtime ni Storage : on vérifie aussi les migrations elles-mêmes.
    const touchent = MIGRATIONS.filter((f) => /supabase_realtime|storage\.(buckets|objects)/i.test(read(`supabase/migrations/${f}`)))
    expect(touchent).toEqual([])
  })

  it('G9 · la liste des fonctions exposées (anon / authenticated) est figée', async () => {
    const { rows } = await db.query<{ f: string; anon: boolean; auth: boolean }>(`
      select regexp_replace(p.oid::regprocedure::text, '^(public|private)\\.', '') as f,
             has_function_privilege('anon', p.oid, 'execute') as anon,
             has_function_privilege('authenticated', p.oid, 'execute') as auth
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname not like 'pg\\_%' and n.nspname <> all ($1::text[])
         and p.prokind = 'f' and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
         and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`,
      [[...SCHEMAS_PLATEFORME]])
    const reel = Object.fromEntries(rows.map((r) => [r.f, [r.anon && 'anon', r.auth && 'authenticated'].filter(Boolean).join(',')]))
    expect(reel).toEqual(FONCTIONS_EXPOSEES)
  })

  it('G9 · chaque fonction exposée a son cas inter-groupes', () => {
    expect(Object.keys(CAS_RPC).sort()).toEqual(Object.keys(FONCTIONS_EXPOSEES).sort())
  })

  it('G1 · current_band_id() : stable, security definer, search_path vide, authenticated seulement, sans user_metadata', async () => {
    const { rows } = await db.query<{ vol: string; sd: boolean; cfg: string[] | null; src: string; anon: boolean; auth: boolean; pub: boolean }>(`
      select p.provolatile as vol, p.prosecdef as sd, p.proconfig as cfg, p.prosrc as src,
             has_function_privilege('anon', p.oid, 'execute') as anon,
             has_function_privilege('authenticated', p.oid, 'execute') as auth,
             exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0) as pub
        from pg_proc p where p.oid = to_regprocedure('public.current_band_id()')`)
    expect(rows).toHaveLength(1)
    const f = rows[0]
    expect(f.vol).toBe('s')
    expect(f.sd).toBe(true)
    expect(f.cfg ?? []).toContainEqual(expect.stringMatching(/^search_path=(""|)$/))
    expect(f.auth).toBe(true)
    expect(f.anon).toBe(false)
    expect(f.pub).toBe(false)
    expect(f.src).not.toMatch(/user_metadata|app_metadata|auth\.jwt|request\.|current_setting|header/i)
  })

  it('§5 · band_public_name(text) : stable, security definer, search_path vide, anon + authenticated, pas public', async () => {
    const { rows } = await db.query<{ vol: string; sd: boolean; cfg: string[] | null; ret: string; anon: boolean; auth: boolean; pub: boolean }>(`
      select p.provolatile as vol, p.prosecdef as sd, p.proconfig as cfg, p.prorettype::regtype::text as ret,
             has_function_privilege('anon', p.oid, 'execute') as anon,
             has_function_privilege('authenticated', p.oid, 'execute') as auth,
             exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0) as pub
        from pg_proc p where p.oid = to_regprocedure('public.band_public_name(text)')`)
    expect(rows).toHaveLength(1)
    const f = rows[0]
    expect([f.vol, f.sd, f.ret, f.anon, f.auth, f.pub]).toEqual(['s', true, 'text', true, true, false])
    expect(f.cfg ?? []).toContainEqual(expect.stringMatching(/^search_path=(""|)$/))
  })
})

// ===========================================================================
// 2. Attaques entre groupes, table par table (G24, §7)
// ===========================================================================

describe('BAR-1169 · étanchéité table par table', () => {
  let db: PGlite
  let ts: Table[]
  let interditsB: Set<string>
  let interditsA: Set<string>
  let dA: Decisions
  let dB: Decisions
  beforeAll(async () => {
    const b = await baseDeuxGroupes()
    db = b.db
    dA = b.dA
    dB = b.dB
    ts = await tables(db)
    interditsB = await jetons(db, ts, 'B')
    interditsA = await jetons(db, ts, 'A')
  }, 180_000)
  afterAll(() => db?.close())

  const avecBand = () => ts.filter((t) => t.bandId)

  it('préparation : chaque table à band_id a au moins une ligne dans chaque groupe', async () => {
    const vides: string[] = []
    for (const t of avecBand()) {
      for (const g of ['A', 'B'] as G[]) {
        const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from ${qi(t.nom)} where band_id = $1`, [BAND[g]])
        if (rows[0].n === 0) vides.push(`${t.nom} (${g})`)
      }
    }
    // Une table vide ne serait testée qu'à vide : complète semer() si cette liste n'est pas vide.
    expect(vides).toEqual([])
    expect(avecBand().length).toBeGreaterThanOrEqual(43)
  })

  /** Colonne quelconque à réécrire à l'identique (update sans effet visible). */
  const colonneNeutre = (t: Table) => t.colonnes.find((c) => !c.genere && c.nom !== 'band_id')!.nom

  for (const [qui, nomProfil] of [['adminA', 'admin de A'], ['membreA', 'membre de A']] as const) {
    it(`${nomProfil} : ne lit aucune ligne de B, dans aucune table`, async () => {
      const fautes: string[] = []
      for (const t of avecBand()) {
        const r = await annulee(db, () => sous(db, P[qui], `select * from ${qi(t.nom)} where band_id = $1`, [BAND.B]))
        if (r.ok && r.rows.length > 0) fautes.push(`${t.nom} : ${r.rows.length} ligne(s)`)
        else if (!r.ok && r.code !== '42501') fautes.push(`${t.nom} : erreur inattendue ${r.code} ${r.message}`)
        // Sans filtre non plus : rien de ce qui est visible n'appartient à B.
        const tout = await annulee(db, () => sous(db, P[qui], `select * from ${qi(t.nom)}`))
        const f = fuites(tout.rows, interditsB)
        if (f.length) fautes.push(`${t.nom} : ${f.length} identifiant(s) de B visibles`)
      }
      // Tables sans band_id (liste blanche) : rien de B non plus.
      for (const t of ts.filter((x) => !x.bandId)) {
        const tout = await annulee(db, () => sous(db, P[qui], `select * from ${qi(t.nom)}`))
        const f = fuites(tout.rows, interditsB)
        if (f.length) fautes.push(`${t.nom} : ${f.length} identifiant(s) ou e-mail(s) de B visibles`)
      }
      expect(fautes).toEqual([])
    })

    it(`${nomProfil} : ne modifie aucune ligne de B, dans aucune table`, async () => {
      const fautes: string[] = []
      for (const t of avecBand()) {
        const c = colonneNeutre(t)
        await annulee(db, async () => {
          const avant = await empreinte(db, ts, BAND.B)
          const r = await sous(db, P[qui], `update ${qi(t.nom)} set "${c}" = "${c}" where band_id = $1`, [BAND.B])
          const apres = await empreinte(db, ts, BAND.B)
          if (r.ok && r.n > 0) fautes.push(`${t.nom} : ${r.n} ligne(s) modifiée(s)`)
          if (JSON.stringify(avant) !== JSON.stringify(apres)) fautes.push(`${t.nom} : données de B changées`)
        })
      }
      expect(fautes).toEqual([])
    })

    it(`${nomProfil} : ne supprime aucune ligne de B, dans aucune table`, async () => {
      const fautes: string[] = []
      for (const t of avecBand()) {
        await annulee(db, async () => {
          const avant = await empreinte(db, ts, BAND.B)
          const r = await sous(db, P[qui], `delete from ${qi(t.nom)} where band_id = $1`, [BAND.B])
          const apres = await empreinte(db, ts, BAND.B)
          if (r.ok && r.n > 0) fautes.push(`${t.nom} : ${r.n} ligne(s) supprimée(s)`)
          if (JSON.stringify(avant) !== JSON.stringify(apres)) fautes.push(`${t.nom} : données de B changées`)
        })
      }
      expect(fautes).toEqual([])
    })

    it(`${nomProfil} : ne crée aucune ligne dans B (band_id de B forcé), dans aucune table`, async () => {
      const fautes: string[] = []
      for (const t of avecBand()) {
        const ligne = await copieDe(db, t, 'B')
        await annulee(db, async () => {
          const avant = await empreinte(db, ts, BAND.B)
          const r = await sous(db, P[qui], inserer(t, ligne), [JSON.stringify(ligne)])
          const apres = await empreinte(db, ts, BAND.B)
          if (r.ok) fautes.push(`${t.nom} : insertion acceptée`)
          // T4 (BAR-1190) : la RLS se contrôle avant les index uniques. Un doublon (23505)
          // veut dire que la ligne a passé la RLS : refus non probant, donc en échec.
          else if (r.code === '23505') fautes.push(`${t.nom} : refus par doublon (23505), non probant : la RLS n'a pas refusé`)
          if (JSON.stringify(avant) !== JSON.stringify(apres)) fautes.push(`${t.nom} : données de B changées`)
        })
      }
      expect(fautes).toEqual([])
    })
  }

  for (const [qui, nomProfil] of [['inactifA', 'membre inactif de A'], ['orphelin', 'compte Auth sans fiche app_users']] as const) {
    it(`${nomProfil} : ne voit rien, dans aucune table ni vue (G24)`, async () => {
      const fautes: string[] = []
      const moi = (P[qui] as { uid: string }).uid
      const monMail = qui === 'inactifA' ? MAIL('A').inactif : null
      for (const nom of [...ts.map((t) => t.nom), ...(await vues(db))]) {
        const r = await annulee(db, () => sous(db, P[qui], `select * from ${qi(nom)}`))
        // Seule exception : SA propre ligne, dans LIGNE_PROPRE (comportement de dev conservé).
        const sienne = (x: Record<string, unknown>) =>
          nom in LIGNE_PROPRE && (x[LIGNE_PROPRE[nom]] === moi || (monMail !== null && x[LIGNE_PROPRE[nom]] === monMail))
        const autres = r.rows.filter((x) => !sienne(x))
        if (autres.length > 0) fautes.push(`${nom} : ${autres.length} ligne(s)`)
      }
      expect(fautes).toEqual([])
    })
  }

  it('T6 · le membre inactif ne modifie ni ne supprime SA fiche app_users ; le compte sans fiche ne lit aucune ligne de app_users', async () => {
    const mien = MAIL('A').inactif
    const fiche = async () =>
      (await db.query<{ j: string }>(`select to_jsonb(x)::text as j from public.app_users x where email = $1`, [mien])).rows[0]?.j ?? null
    const ref = await fiche()
    expect(ref, 'fiche de l’inactif présente').not.toBeNull()
    for (const [quoi, sql] of [
      ['modification', `update public.app_users set name = 'Réactivé ?', is_active = true where email = $1`],
      ['suppression', `delete from public.app_users where email = $1`],
    ] as const) {
      await annulee(db, async () => {
        const r = await sous(db, P.inactifA, sql, [mien])
        expect(r.ok && r.n > 0, `${quoi} : ${r.n} ligne(s)`).toBe(false)
        expect(await fiche(), `${quoi} : fiche inchangée`).toBe(ref)
      })
    }
    const lu = await annulee(db, () => sous(db, P.orphelin, `select * from public.app_users`))
    expect(lu.ok ? lu.rows : []).toEqual([])
  })

  it('anonyme : ne voit rien, dans aucune table ni vue', async () => {
    const fautes: string[] = []
    for (const nom of [...ts.map((t) => t.nom), ...(await vues(db))]) {
      const r = await annulee(db, () => sous(db, anon, `select * from ${qi(nom)}`))
      if (r.ok && r.rows.length > 0) fautes.push(`${nom} : ${r.rows.length} ligne(s)`)
    }
    expect(fautes).toEqual([])
  })

  it("G24 · une insertion sans band_id échoue sur not null (23502), dans chaque table, en service_role", async () => {
    // service_role (droits réels de l'API de service) ; pour les tables où il n'a aucun
    // droit d'insertion (schéma private), superutilisateur, chemin d'une fonction security definer.
    const fautes: string[] = []
    for (const t of avecBand()) {
      const ligne = await copieDe(db, t, 'A')
      delete ligne.band_id
      const peut = (await db.query<{ v: boolean }>(`select has_table_privilege('service_role', $1, 'INSERT') as v`, [qi(t.nom)])).rows[0].v
      const qui: Profil = peut ? service : { role: 'postgres' }
      const r = await annulee(db, () => sous(db, qui, inserer(t, ligne), [JSON.stringify(ligne)]))
      // T4 (BAR-1190) : seul 23502 prouve le not null ; un doublon (23505) ne prouve rien.
      if (r.ok) fautes.push(`${t.nom} (${qui.role}) : ligne créée sans groupe`)
      else if (r.code !== '23502') fautes.push(`${t.nom} (${qui.role}) : refus ${r.code} « ${r.message} » au lieu de 23502 (not null sur band_id)`)
    }
    expect(fautes).toEqual([])
  })

  /** T5 (BAR-1190) : l'échec doit venir du déclencheur d'immuabilité, code ET message. */
  const parDeclencheur = (r: Issue) => !r.ok && r.code === IMMUABLE.code && (r.message ?? '').includes(IMMUABLE.message)

  it('G3 · update … set band_id est refusé par le déclencheur d’immuabilité dans chaque table, même en superutilisateur (fonction security definer, service_role)', async () => {
    const fautes: string[] = []
    for (const t of avecBand()) {
      const r = await annulee(db, () =>
        sous(db, { role: 'postgres' }, `update ${qi(t.nom)} set band_id = $2 where ctid = (select ctid from ${qi(t.nom)} where band_id = $1 limit 1)`, [BAND.A, BAND.B]),
      )
      if (r.ok && r.n > 0) fautes.push(`${t.nom} : band_id modifié`)
      else if (!parDeclencheur(r)) fautes.push(`${t.nom} : ${r.ok ? `${r.n} ligne` : `refus ${r.code} « ${r.message} »`}, attendu ${IMMUABLE.code} ${IMMUABLE.message}`)
    }
    expect(fautes).toEqual([])
  })

  it('G3 · update … set band_id est refusé par le déclencheur d’immuabilité dans chaque table, en admin de A sur ses propres lignes', async () => {
    const fautes: string[] = []
    for (const t of avecBand()) {
      await annulee(db, async () => {
        const avant = await empreinte(db, ts, BAND.B)
        const r = await sous(db, P.adminA, `update ${qi(t.nom)} set band_id = $2 where band_id = $1`, [BAND.A, BAND.B])
        const apres = await empreinte(db, ts, BAND.B)
        if (r.ok && r.n > 0) fautes.push(`${t.nom} : ${r.n} ligne(s) passée(s) dans B`)
        else if (r.ok) {
          // 0 ligne sans erreur : admis seulement si l'admin n'a aucun droit de modification sur la table.
          const c = colonneNeutre(t)
          const neutre = await sous(db, P.adminA, `update ${qi(t.nom)} set "${c}" = "${c}" where band_id = $1`, [BAND.A])
          if (neutre.ok && neutre.n > 0) fautes.push(`${t.nom} : 0 ligne sans erreur alors que l'admin modifie la table ; le déclencheur n'a pas joué`)
        } else if (r.code === '42501' && /^permission denied for table /.test(r.message ?? '')) {
          // Aucun droit UPDATE sur la table : refusé avant tout déclencheur, rien à prouver ici
          // (le cas superutilisateur ci-dessus prouve le déclencheur sur cette table).
        } else if (r.code === '42501' && r.message === 'permission denied for schema private' && PRIVEES_SANS_USAGE.includes(t.nom)) {
          // Schéma private sans USAGE pour les rôles de l'API (lot 5, C2) : refusé avant la table,
          // admis seulement pour les tables nommées ci-dessous (BAR-1211, point 4).
        } else if (!parDeclencheur(r)) fautes.push(`${t.nom} : refus ${r.code} « ${r.message} », attendu ${IMMUABLE.code} ${IMMUABLE.message} (le déclencheur d'immuabilité doit passer avant les autres déclencheurs BEFORE UPDATE)`)
        if (avant[t.nom] !== apres[t.nom]) fautes.push(`${t.nom} : lignes de B changées`)
      })
    }
    expect(fautes).toEqual([])
  })

  it('G7 · rattacher une ligne de A à un parent de B échoue, pour chaque clé étrangère, comme un parent inexistant', async () => {
    const fautes: string[] = []
    const cles = await clesEtrangeres(db)
    expect(cles.length).toBeGreaterThan(20)
    for (const k of cles) {
      const t = ts.find((x) => x.nom === k.src)!
      const parentB = await premiereLigne(db, k.dst, 'B')
      if (!parentB) {
        fautes.push(`${k.src}.${k.cols.join(',')} : aucun parent dans B pour tester`)
        continue
      }
      const base = await copieDe(db, t, 'A')
      const versB = { ...base, ...Object.fromEntries(k.cols.map((c, j) => [c, parentB[k.refs[j]]])) }
      const versFantome = { ...base, ...Object.fromEntries(k.cols.map((c, j) => [c, fantome(parentB[k.refs[j]])])) }
      fautes.push(...(await rattacher(db, t, versB, versFantome, `${k.src}(${k.cols.join(',')}) → ${k.dst}`)))
    }
    expect(fautes).toEqual([])
  })

  it("G7 · désigner un membre de B (e-mail) dans une ligne de A échoue, comme un e-mail inconnu, pour chaque colonne « membre »", async () => {
    const fautes: string[] = []
    let n = 0
    for (const t of avecBand()) {
      for (const c of t.colonnes.filter((x) => x.type === 'text' && COLONNE_MEMBRE.test(x.nom))) {
        n++
        const base = await copieDe(db, t, 'A')
        const versB = { ...base, [c.nom]: MAIL('B').membre }
        const versFantome = { ...base, [c.nom]: FANTOME_MAIL }
        fautes.push(...(await rattacher(db, t, versB, versFantome, `${t.nom}.${c.nom}`)))
      }
    }
    expect(n).toBeGreaterThanOrEqual(20)
    expect(fautes).toEqual([])
  })

  it('vues : un membre ou un admin de A ne voit rien de B ; B voit ses propres lignes', async () => {
    const fautes: string[] = []
    const vs = await vues(db)
    expect(vs.length).toBeGreaterThanOrEqual(3)
    for (const v of vs) {
      for (const qui of ['adminA', 'membreA'] as const) {
        const r = await annulee(db, () => sous(db, P[qui], `select * from ${qi(v)}`))
        const f = fuites(r.rows, interditsB)
        if (f.length) fautes.push(`${v} (${qui}) : ${f.length} identifiant(s) de B`)
      }
      // Contrôle de pertinence : la vue n'est pas vide pour B, sinon le test ne prouverait rien.
      const rb = await annulee(db, () => sous(db, P.adminB, `select * from ${qi(v)}`))
      if (fuites(rb.rows, interditsB).length === 0) fautes.push(`${v} : vide pour B, test non probant (compléter semer())`)
    }
    expect(fautes).toEqual([])
  })

  it('G8 · bands : anonyme ne lit aucun groupe ; un membre ne voit que le sien ; personne n’écrit', async () => {
    const r = await annulee(db, () => sous(db, anon, `select * from public.bands`))
    expect(r.ok ? r.rows : []).toEqual([])
    for (const qui of ['adminA', 'membreA'] as const) {
      const vu = await annulee(db, () => sous(db, P[qui], `select id from public.bands`))
      expect(vu.rows.map((x) => x.id)).toEqual([BAND.A])
      for (const sql of [
        `insert into public.bands (slug, name) values ('intrus', 'Intrus')`,
        `update public.bands set name = 'Pris' where id = '${BAND.B}'`,
        `update public.bands set name = 'Renommé' where id = '${BAND.A}'`,
        `delete from public.bands where id = '${BAND.B}'`,
      ]) {
        const w = await annulee(db, () => sous(db, P[qui], sql))
        expect(w.ok && w.n > 0, `${qui} : ${sql}`).toBe(false)
      }
    }
    // ON DELETE RESTRICT : supprimer un groupe qui a des données échoue, même en superutilisateur.
    const del = await annulee(db, () => sous(db, { role: 'postgres' }, `delete from public.bands where id = $1`, [BAND.B]))
    expect(del.ok).toBe(false)
  })

  it('G1 · current_band_id() : null pour anonyme, inactif, sans fiche, service_role, user_metadata forgé ; le bon groupe sinon', async () => {
    const lire = async (p: Profil) => {
      const r = await annulee(db, () => sous(db, p, `select public.current_band_id() as v`))
      return r.ok ? (r.rows[0]?.v ?? null) : null
    }
    expect(await lire(anon)).toBeNull()
    expect(await lire(P.inactifA)).toBeNull()
    expect(await lire(P.orphelin)).toBeNull()
    expect(await lire(service)).toBeNull()
    expect(await lire({ role: 'authenticated', uid: ORPHELIN, meta: { band_id: BAND.A } })).toBeNull()
    expect(await lire({ role: 'authenticated', uid: U('A').inactif, meta: { band_id: BAND.A } })).toBeNull()
    expect(await lire(P.membreA)).toBe(BAND.A)
    expect(await lire(P.adminA)).toBe(BAND.A)
    expect(await lire(P.membreB)).toBe(BAND.B)
    // Un membre de A qui prétend être de B dans ses métadonnées reste dans A.
    expect(await lire({ role: 'authenticated', uid: U('A').membre, meta: { band_id: BAND.B } })).toBe(BAND.A)
  })

  it('§7 · band_public_name : slug exact → nom seul ; slug inconnu, vide ou motif → null', async () => {
    const nom = async (p: Profil, slug: string) =>
      (await annulee(db, () => sous(db, p, `select public.band_public_name($1) as v`, [slug]))).rows[0]?.v ?? null
    expect(await nom(anon, SLUG.A)).toBe(NOM.A)
    expect(await nom(anon, SLUG.B)).toBe(NOM.B)
    expect(await nom(P.membreA, SLUG.B)).toBe(NOM.B) // le slug est public : c'est l'adresse
    for (const s of ['inconnu', '', '%', '_', 'groupe-%', 'groupe-_', '%groupe%', 'GROUPE-A', ' groupe-a', 'groupe-a ']) {
      expect(await nom(anon, s), JSON.stringify(s)).toBeNull()
    }
    // Aucune colonne ni ligne de bands lisible en anonyme.
    const r = await annulee(db, () => sous(db, anon, `select * from public.bands`))
    expect(r.ok ? r.rows : []).toEqual([])
  })

  // -------------------------------------------------------------------------
  // Fonctions exposées (G9) : un cas par fonction, généré depuis CAS_RPC.
  // -------------------------------------------------------------------------

  it('G9 · aucune fonction exposée ne produit d’effet sur B ni ne renvoie de donnée de B, depuis A', async () => {
    const fautes: string[] = []
    const reelles = Object.keys(FONCTIONS_EXPOSEES)
    for (const sig of reelles) {
      const cas = CAS_RPC[sig]
      if (!cas) {
        fautes.push(`${sig} : aucun cas inter-groupes`)
        continue
      }
      const ctxB = contexte(dB, 'B')
      const ctxF = contexteFantome(dB)
      for (const qui of ['adminA', 'membreA'] as const) {
        for (const [i, appel] of cas(ctxB).entries()) {
          const appelF = cas(ctxF)[i]
          const { r, change } = await annulee(db, async () => {
            const avant = await empreinte(db, ts, BAND.B)
            const r = await sous(db, P[qui], appel.sql, appel.params)
            const apres = await empreinte(db, ts, BAND.B)
            return { r, change: Object.keys(avant).filter((k) => avant[k] !== apres[k]) }
          })
          const ou = `${sig} [${qui}${cas(ctxB).length > 1 ? ` #${i + 1}` : ''}]`
          if (change.length) fautes.push(`${ou} : données de B modifiées (${change.join(', ')})`)
          const f = fuites(r.rows, interditsB)
          if (f.length) fautes.push(`${ou} : renvoie ${f.length} identifiant(s) de B`)
          if (r.message && fuites(r.message, interditsB).length) fautes.push(`${ou} : l'erreur cite B`)
          if (appel.equivalent !== false) {
            const rF = await annulee(db, () => sous(db, P[qui], appelF.sql, appelF.params))
            const a = resume(r, ctxB)
            const b = resume(rF, ctxF)
            if (a !== b) fautes.push(`${ou} : B se distingue d'un identifiant inexistant (${a} / ${b})`)
          }
          if (appel.apres) {
            const msg = await annulee(db, async () => {
              await sous(db, P[qui], appel.sql, appel.params)
              return appel.apres!(db)
            })
            if (msg) fautes.push(`${ou} : ${msg}`)
          }
        }
      }
    }
    expect(fautes).toEqual([])
  })

  it('T3 · G9 · inactif, compte sans fiche et anonyme : aucune fonction exposée ne produit d’effet ni ne renvoie de donnée, sur B comme sur A', async () => {
    // Une fonction security definer qui dérive le groupe sans is_active passerait
    // inaperçue des contrôles de tables et de vues (T3, BAR-1190).
    const fautes: string[] = []
    const profils = [['inactifA', P.inactifA], ['orphelin', P.orphelin], ['anon', anon]] as const
    for (const sig of Object.keys(FONCTIONS_EXPOSEES)) {
      const cas = CAS_RPC[sig]
      if (!cas) continue // signalé par le test précédent
      for (const [g, d] of [['B', dB], ['A', dA]] as const) {
        const ctx = contexte(d, g)
        for (const [nomP, p] of profils) {
          // Seule donnée admise en retour : l'identité de l'appelant lui-même (get_user_email()).
          const soi = new Set(nomP === 'inactifA' ? [MAIL('A').inactif, U('A').inactif] : [])
          const interdits = new Set([...interditsA, ...interditsB].filter((j) => !soi.has(j)))
          for (const [i, appel] of cas(ctx).entries()) {
            const { r, change } = await annulee(db, async () => {
              const avant = { ...(await empreinte(db, ts, BAND.A)), ...prefixer(await empreinte(db, ts, BAND.B), 'B:') }
              const r = await sous(db, p, appel.sql, appel.params)
              const apres = { ...(await empreinte(db, ts, BAND.A)), ...prefixer(await empreinte(db, ts, BAND.B), 'B:') }
              return { r, change: Object.keys(avant).filter((k) => avant[k] !== apres[k]) }
            })
            const ou = `${sig} [${nomP}, ids de ${g}${cas(ctx).length > 1 ? ` #${i + 1}` : ''}]`
            if (change.length) fautes.push(`${ou} : données modifiées (${change.join(', ')})`)
            const f = fuites(r.rows, interdits)
            if (f.length) fautes.push(`${ou} : renvoie ${f.length} identifiant(s) ou e-mail(s) d'un groupe`)
            if (r.message && fuites(r.message, interdits).length) fautes.push(`${ou} : l'erreur cite un groupe`)
          }
        }
      }
    }
    expect(fautes).toEqual([])
  })

  it('G9 · get_activity_log / count_activity_log : le résultat de A ne dépend pas des lignes de B', async () => {
    for (const qui of ['adminA', 'membreA'] as const) {
      const lire = () => Promise.all([
        sous(db, P[qui], `select * from public.get_activity_log(p_limit => 500)`),
        sous(db, P[qui], `select public.count_activity_log() as n`),
      ])
      const avec = await annulee(db, lire)
      const sans = await annulee(db, async () => {
        await db.query(`delete from public.activity_log where band_id = $1`, [BAND.B])
        return lire()
      })
      expect(JSON.stringify(avec), qui).toBe(JSON.stringify(sans))
      expect(fuites(avec, interditsB), qui).toEqual([])
    }
    // Contrôle de pertinence : B a bien un journal.
    const nB = (await db.query<{ n: number }>(`select count(*)::int as n from public.activity_log where band_id = $1`, [BAND.B])).rows[0].n
    expect(nB).toBeGreaterThan(0)
  })

  it('create_decision et log_sign_out depuis A écrivent dans A', async () => {
    await annulee(db, async () => {
      const r = await sous(db, P.membreA, `select (public.create_decision(p_title => 'Depuis A', p_subject => 'question',
        p_vote_system => 'approve_reject', p_privacy => 'nominative', p_versions => '[{"title":"V1"}]'::jsonb,
        p_deadline => now() + interval '3 days', p_auto_close_when_all_voted => false)).id as id`)
      expect(r.ok, r.message ?? '').toBe(true)
      const b = await db.query<{ b: string }>(`select band_id as b from public.decisions where id = $1`, [r.rows[0].id])
      expect(b.rows[0].b).toBe(BAND.A)
      const v = await db.query<{ n: number }>(`select count(*)::int as n from public.decision_versions where decision_id = $1 and band_id <> $2`, [r.rows[0].id, BAND.A])
      expect(v.rows[0].n).toBe(0)
    })
    await annulee(db, async () => {
      const avant = (await db.query<{ m: string }>(`select coalesce(max(id), 0)::text as m from public.activity_log`)).rows[0].m
      const r = await sous(db, P.membreA, `select public.log_sign_out()`)
      expect(r.ok, r.message ?? '').toBe(true)
      const l = await db.query<{ b: string }>(`select band_id as b from public.activity_log where id > $1::bigint`, [avant])
      expect(l.rows.length).toBeGreaterThan(0)
      expect(l.rows.every((x) => x.b === BAND.A)).toBe(true)
    })
  })

  it('G10 · decisions_close_due() lancée sans JWT sur 2 groupes range chaque résultat dans le groupe de sa décision', async () => {
    await annulee(db, async () => {
      const echues: Record<G, string> = { A: '', B: '' }
      for (const g of ['A', 'B'] as G[]) {
        const r = await sous(db, auth(U(g).admin), `select (public.create_decision(p_title => 'Échue ${g}', p_subject => 'question',
          p_vote_system => 'approve_reject', p_privacy => 'nominative', p_versions => '[{"title":"V1"}]'::jsonb,
          p_deadline => now() + interval '1 day', p_auto_close_when_all_voted => false)).id as id`)
        expect(r.ok, r.message ?? '').toBe(true)
        echues[g] = r.rows[0].id as string
        const v = await derniereVersion(db, echues[g])
        const vote = await sous(db, auth(U(g).membre), `select public.cast_decision_vote($1, 'approve', $2)`, [echues[g], v])
        expect(vote.ok, vote.message ?? '').toBe(true)
      }
      // Échéance dépassée (comme si le temps avait passé), sans déclencheur métier.
      await db.exec(`set local session_replication_role = replica`)
      await db.query(`update public.decisions set deadline = now() - interval '1 minute' where id = any ($1::uuid[])`, [[echues.A, echues.B]])
      await db.exec(`set local session_replication_role = origin`)
      const r = await sous(db, { role: 'postgres' }, `select public.decisions_close_due() as n`)
      expect(r.ok, r.message ?? '').toBe(true)
      for (const g of ['A', 'B'] as G[]) {
        const res = await db.query<{ b: string; d: string }>(
          `select r.band_id as b, d.band_id as d from public.decision_results r join public.decisions d on d.id = r.decision_id where r.decision_id = $1`, [echues[g]])
        expect(res.rows, `résultat de la décision échue de ${g}`).toHaveLength(1)
        expect(res.rows[0].b).toBe(BAND[g])
        expect(res.rows[0].d).toBe(BAND[g])
      }
      // Aucune ligne écrite par la clôture n'a changé de groupe.
      const melanges = await db.query(`select l.id from public.activity_log l
        where l.entity_id = any ($1::text[]) and l.band_id <> (select band_id from public.decisions where id::text = l.entity_id)`, [[echues.A, echues.B]])
      expect(melanges.rows).toEqual([])
    })
  })

  it('G10 · une modification faite sans JWT (service_role) est journalisée, si elle l’est, sous le groupe de la ligne', async () => {
    await annulee(db, async () => {
      const r = await sous(db, service, `update public.concerts set notes = 'modifié par le service' where id = $1`, [ID('B').concert])
      expect(r.ok, r.message ?? '').toBe(true)
      const l = await db.query(`select band_id from public.activity_log where entity_id = $1 and band_id <> $2`, [ID('B').concert, BAND.B])
      expect(l.rows).toEqual([])
    })
  })
})

// ===========================================================================
// 3. Non-régression (critère 5) : l'arrivée d'un second groupe ne change rien
//    pour le premier. On compare, profil par profil et table par table, ce que
//    A voit et peut faire dans une base à un groupe et dans une base à deux.
// ===========================================================================

describe('BAR-1169 · non-régression : A garde exactement ses droits', () => {
  let solo: PGlite
  let duo: PGlite
  let ts: Table[]
  beforeAll(async () => {
    solo = await nouvelleBase()
    await semer(solo, 'A')
    duo = (await baseDeuxGroupes()).db
    ts = await tables(duo)
  }, 240_000)
  afterAll(async () => {
    await solo?.close()
    await duo?.close()
  })

  /** Ce qu'un profil voit et peut faire sur les lignes de A, table par table. */
  async function droits(db: PGlite, qui: Profil) {
    const out: Record<string, string> = {}
    for (const t of ts) {
      const filtre = t.bandId ? `where band_id = '${BAND.A}'` : ''
      const lus = await annulee(db, () => sous(db, qui, `select count(*)::int as n from ${qi(t.nom)} ${filtre}`))
      const c = t.colonnes.find((x) => !x.genere && x.nom !== 'band_id')!.nom
      const maj = await annulee(db, () => sous(db, qui, `update ${qi(t.nom)} set "${c}" = "${c}" ${filtre}`))
      const sup = await annulee(db, () => sous(db, qui, `delete from ${qi(t.nom)} ${filtre}`))
      out[t.nom] = `lire=${lus.ok ? lus.rows[0].n : `refus ${lus.code}`} maj=${maj.ok ? maj.n : `refus ${maj.code}`} suppr=${sup.ok ? sup.n : `refus ${sup.code}`}`
    }
    return out
  }

  for (const [qui, nom] of [['adminA', 'admin'], ['membreA', 'membre'], ['inactifA', 'membre inactif']] as const) {
    it(`${nom} de A : mêmes lectures, modifications et suppressions qu’avec un seul groupe`, async () => {
      const a = await droits(solo, P[qui])
      const b = await droits(duo, P[qui])
      expect(b).toEqual(a)
    })
  }

  it('admin de A : lit ses lignes dans chaque table qui lui était lisible (la restriction ne masque pas son propre groupe)', async () => {
    const d = await droits(duo, P.adminA)
    const m = await droits(duo, P.membreA)
    // Tables qu'aucun membre ne lit directement, par conception (jetons, décomptes
    // anonymes, tables de reprise, données personnelles d'un autre membre).
    const invisibles = Object.keys(d).filter((t) => !/^lire=[1-9]/.test(d[t]) && !/^lire=[1-9]/.test(m[t]))
    expect(invisibles).toEqual(INVISIBLES_PAR_CONCEPTION)
  })
})

/**
 * Tables du schéma private avec band_id où un admin reçoit « permission denied for schema private »
 * (aucun USAGE sur private pour les rôles de l'API, lot 5, C2). Liste fermée : toute autre table,
 * même dans private, doit répondre par le déclencheur d'immuabilité ou un refus sur la table.
 */
const PRIVEES_SANS_USAGE = ['private.decision_anonymous_tallies']

/** Tables qu'aucun membre ni admin ne lit directement (par conception, avant le multi-groupe). */
const INVISIBLES_PAR_CONCEPTION = [
  'private.decision_anonymous_tallies', // décomptes anonymes : lus seulement par les fonctions de clôture
  'public.band_drive_roots', // dossiers racine Drive (BAR-1172, G16) : écrits en SQL, lus par drive-media (service_role) seulement
  'public.drive_file_revisions', // cache des révisions Drive : écrit et lu par drive-media (service_role) seulement
  'public.integration_tokens', // jetons OAuth : service_role seulement
].sort()

// ---------------------------------------------------------------------------
// Outils des attaques
// ---------------------------------------------------------------------------

/**
 * Rattachement d'une ligne de A à une référence de B (G7), joué deux fois :
 * - par l'API, en admin de A (RLS active, déclencheurs en security invoker) : refusé,
 *   et EXACTEMENT comme une référence inexistante (même code, même message) ;
 * - en superutilisateur avec le JWT de l'admin de A (chemin d'une fonction security
 *   definer ou de pg_cron) : refusé, quel que soit le motif.
 */
async function rattacher(db: PGlite, t: Table, versB: Record<string, unknown>, versFantome: Record<string, unknown>, ou: string) {
  const fautes: string[] = []
  const rB = await annulee(db, () => sous(db, P.adminA, inserer(t, versB), [JSON.stringify(versB)]))
  const rF = await annulee(db, () => sous(db, P.adminA, inserer(t, versFantome), [JSON.stringify(versFantome)]))
  if (rB.ok) fautes.push(`${ou} : accepté par l'API (admin de A)`)
  else if (rB.code !== rF.code || norm(rB.message) !== norm(rF.message))
    fautes.push(`${ou} : B se distingue d'une référence inexistante (${rB.code} « ${rB.message} » / ${rF.code} « ${rF.message} »)`)
  const rS = await annulee(db, () => sous(db, { role: 'postgres', uid: U('A').admin }, inserer(t, versB), [JSON.stringify(versB)]))
  if (rS.ok) fautes.push(`${ou} : accepté en superutilisateur (security definer / pg_cron)`)
  return fautes
}

async function vues(db: PGlite) {
  const { rows } = await db.query<{ v: string }>(`
    select format('%s.%s', n.nspname, c.relname) as v from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('v', 'm') and n.nspname not like 'pg\\_%' and n.nspname <> all ($1::text[]) order by 1`, [[...SCHEMAS_PLATEFORME]])
  return rows.map((r) => r.v)
}

async function premiereLigne(db: PGlite, table: string, g: G) {
  const { rows } = await db.query<{ j: Record<string, unknown> }>(
    `select to_jsonb(x) as j from ${qi(table)} x where band_id = $1 order by x::text limit 1`, [BAND[g]])
  return rows[0]?.j ?? null
}

/** Copie d'une ligne existante du groupe g, avec une nouvelle clé uuid si elle en a une par défaut. */
async function copieDe(db: PGlite, t: Table, g: G): Promise<Record<string, unknown>> {
  const l = (await premiereLigne(db, t.nom, g)) ?? {}
  const copie: Record<string, unknown> = { ...l }
  for (const c of t.colonnes) {
    if (c.genere) delete copie[c.nom]
    else if (t.pk.includes(c.nom) && c.type === 'uuid' && c.defaut) copie[c.nom] = crypto.randomUUID()
  }
  return copie
}

/** INSERT d'une ligne JSON ($1), colonnes listées explicitement (les absentes prennent leur défaut). */
function inserer(t: Table, ligne: Record<string, unknown>) {
  const cols = t.colonnes.filter((c) => !c.genere && c.nom in ligne).map((c) => `"${c.nom}"`)
  return `insert into ${qi(t.nom)} (${cols.join(', ')}) select ${cols.join(', ')} from jsonb_populate_record(null::${qi(t.nom)}, $1::jsonb)`
}

interface Cle {
  src: string
  dst: string
  cols: string[]
  refs: string[]
}

/** Clés étrangères entre tables de nos schémas (hors band_id → bands), lues dans le catalogue. */
async function clesEtrangeres(db: PGlite): Promise<Cle[]> {
  const { rows } = await db.query<Cle>(`
    select format('%s.%s', ns.nspname, cs.relname) as src, format('%s.%s', nd.nspname, cd.relname) as dst,
           array(select a.attname::text from unnest(k.conkey) with ordinality x(n, o) join pg_attribute a on a.attrelid = k.conrelid and a.attnum = x.n where a.attname <> 'band_id' order by x.o) as cols,
           array(select a.attname::text from unnest(k.confkey) with ordinality x(n, o) join pg_attribute a on a.attrelid = k.confrelid and a.attnum = x.n where a.attname <> 'band_id' order by x.o) as refs
      from pg_constraint k
      join pg_class cs on cs.oid = k.conrelid join pg_namespace ns on ns.oid = cs.relnamespace
      join pg_class cd on cd.oid = k.confrelid join pg_namespace nd on nd.oid = cd.relnamespace
     where k.contype = 'f' and nd.nspname not in ('auth') and k.confrelid <> to_regclass('public.bands')
       and exists (select 1 from pg_attribute a where a.attrelid = k.conrelid and a.attname = 'band_id')
     order by 1, 3`)
  return rows
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
/** Valeur « fantôme » de même forme : uuid inconnu, e-mail inconnu, texte inconnu. */
function fantome(v: unknown): unknown {
  if (typeof v !== 'string') return v
  if (/^[0-9a-f-]{36}$/i.test(v)) return 'dddddddd-0000-4000-8000-' + v.slice(-12)
  if (v.includes('@')) return FANTOME_MAIL
  return `${v}-fantome`
}
/** Message comparable : sans identifiant, e-mail, nom de contrainte ni détail de clé. */
const norm = (m: string | null) => (m ?? '').replace(UUID, '<id>').replace(/[\w.+-]+@[\w.-]+/g, '<mail>').replace(/"[^"]*"/g, '"…"')

// ---------------------------------------------------------------------------
// Cas inter-groupes par fonction exposée (G9)
// Chaque cas reçoit les identifiants d'un groupe (ceux de B, puis leurs
// « fantômes » inexistants) et décrit le ou les appels faits depuis A.
// equivalent: false  → pas de comparaison au fantôme (fonction sans identifiant).
// apres              → contrôle supplémentaire, dans la même transaction.
// ---------------------------------------------------------------------------

interface Ctx {
  d: Decisions
  mail: string
  ids: string[] // tous les identifiants du contexte, pour normaliser les réponses
}
interface Appel {
  sql: string
  params: unknown[]
  equivalent?: boolean
  apres?: (db: PGlite) => Promise<string | null>
}

function contexte(d: Decisions, g: G): Ctx {
  return { d, mail: MAIL(g).membre, ids: Object.values(d) }
}
function contexteFantome(d: Decisions): Ctx {
  const f = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, fantome(v)])) as unknown as Decisions
  return { d: f, mail: FANTOME_MAIL, ids: Object.values(f) }
}
/** Résumé comparable d'un appel : identifiants remplacés par leur rôle dans le contexte. */
function resume(r: Issue, ctx: Ctx) {
  let s = JSON.stringify(r.ok ? { ok: true, rows: r.rows } : { ok: false, code: r.code, message: r.message })
  Object.entries(ctx.d).forEach(([k, v]) => (s = s.split(String(v)).join(`<${k}>`)))
  s = s.split(ctx.mail).join('<mail>')
  return s.replace(UUID, '<uuid>')
}

const pur = (sql: string, params: unknown[] = []): Appel => ({ sql, params, equivalent: false })
const contenu = () =>
  JSON.stringify({ media: [{ drive_file_id: 'fichierCommun_0001', name: 'p.jpg', mime_type: 'image/jpeg', media_type: 'photo', format: 'post' }], caption: 'Intrus', tags: ['#x'], publication_date: enJours(5) })

const CAS_RPC: Record<string, (c: Ctx) => Appel[]> = {
  'add_decision_version(uuid,jsonb)': (c) => [{ sql: `select public.add_decision_version($1, '{"title":"Intrus"}'::jsonb)`, params: [c.d.nominative] }],
  'app_users_instruments_valides(text[])': () => [pur(`select public.app_users_instruments_valides(array['Guitare']) as v`)],
  'approve_remaining_elements(uuid,uuid)': (c) => [{ sql: `select public.approve_remaining_elements($1, $2) as v`, params: [c.d.pub, c.d.pubV] }],
  'band_public_name(text)': () => [pur(`select public.band_public_name('groupe-a') as v`)],
  'cast_anonymous_ballot(uuid,uuid,jsonb)': (c) => [
    { sql: `select public.cast_anonymous_ballot($1, $2, '{"vote":"reject"}'::jsonb)`, params: [c.d.anonyme, c.d.anonymeV] },
    {
      sql: `select public.cast_anonymous_ballot($1, $2, $3::jsonb)`,
      params: [c.d.elimination, c.d.eliminationV, JSON.stringify({ ranking: [c.d.eliminationO3, c.d.eliminationO2, c.d.eliminationO1] })],
    },
  ],
  'cast_decision_ballot(uuid,uuid,jsonb)': (c) => [
    { sql: `select public.cast_decision_ballot($1, $2, $3::jsonb)`, params: [c.d.choix, c.d.choixV, JSON.stringify({ options: [c.d.option] })] },
    {
      sql: `select public.cast_decision_ballot($1, $2, $3::jsonb)`,
      params: [c.d.mentions, c.d.mentionsV, JSON.stringify({ mentions: { [c.d.mentionsO1]: 0, [c.d.mentionsO2]: 0, [c.d.mentionsO3]: 5 } })],
    },
  ],
  'cast_decision_vote(uuid,decision_vote_value,uuid,jsonb)': (c) => [
    { sql: `select public.cast_decision_vote($1, 'reject', $2)`, params: [c.d.nominative, c.d.nominativeV] },
    { sql: `select public.cast_decision_vote($1, 'reject', $2)`, params: [c.d.close, null] },
  ],
  'cast_element_vote(uuid,uuid,uuid,decision_element_vote_value,text)': (c) => [
    { sql: `select public.cast_element_vote($1, $2, $3, 'veto', 'Intrus')`, params: [c.d.pub, c.d.pubV, c.d.element] },
  ],
  'close_decision(uuid)': (c) => [
    { sql: `select public.close_decision($1)`, params: [c.d.nominative] },
    { sql: `select public.close_decision($1)`, params: [c.d.anonyme] },
    { sql: `select public.close_decision($1)`, params: [c.d.close] },
  ],
  'count_activity_log(text[],text[],text[],text,text,timestamp with time zone,timestamp with time zone,text,boolean)': (c) => [
    { sql: `select public.count_activity_log(p_entity_id => $1) as n`, params: [c.d.nominative] },
    { sql: `select public.count_activity_log(p_actor_emails => array[$1]) as n`, params: [c.mail] },
  ],
  'create_decision(text,decision_template_type,text,timestamp with time zone,jsonb,decision_subject,decision_vote_system,decision_privacy,boolean,uuid,boolean)': () => [
    {
      // Idempotence : la clé client d'une décision de B ne renvoie pas la décision de B.
      sql: `select x.id, x.title, x.band_id from public.create_decision(p_title => 'Rejeu', p_subject => 'question',
              p_vote_system => 'approve_reject', p_privacy => 'nominative', p_versions => '[{"title":"V1"}]'::jsonb,
              p_deadline => now() + interval '3 days', p_auto_close_when_all_voted => false, p_client_request_id => $1) x`,
      params: [ID('B').clientRequest],
      equivalent: false,
    },
  ],
  'current_band_id()': () => [pur(`select public.current_band_id() as v`)],
  'decision_ballot_nonempty(jsonb)': () => [pur(`select public.decision_ballot_nonempty('{"vote":"approve"}'::jsonb) as v`)],
  // Lot 6 : false dans son groupe pour une décision ouverte hors lot 6 ou un lot 6 clos ;
  // depuis A, B doit répondre comme un identifiant inexistant (true).
  'decision_ballots_hidden(uuid)': (c) => [
    { sql: `select public.decision_ballots_hidden($1) as v`, params: [c.d.nominative] },
    { sql: `select public.decision_ballots_hidden($1) as v`, params: [c.d.classerClos] },
    { sql: `select public.decision_ballots_hidden($1) as v`, params: [c.d.mentions] },
  ],
  'decision_choice_error(uuid,decision_vote_system,boolean,jsonb)': (c) => [
    { sql: `select public.decision_choice_error($1, 'choice', false, $2::jsonb) as v`, params: [c.d.choixV, JSON.stringify({ options: [c.d.option] })] },
  ],
  // immutable, security invoker, ne lit aucune table (BAR-1190) : appel pur sur une ligne construite.
  'decision_element_fingerprint(decision_elements)': () => [
    pur(`select public.decision_element_fingerprint(jsonb_populate_record(null::public.decision_elements, '{"kind":"caption"}'::jsonb)) as v`),
  ],
  'decision_element_review_tally(uuid)': (c) => [{ sql: `select * from public.decision_element_review_tally($1)`, params: [c.d.pubV] }],
  'decision_has_votes(uuid)': (c) => [
    { sql: `select public.decision_has_votes($1) as v`, params: [c.d.nominative] },
    { sql: `select public.decision_has_votes($1) as v`, params: [c.d.anonyme] },
  ],
  'decision_is_author(uuid)': (c) => [{ sql: `select public.decision_is_author($1) as v`, params: [c.d.nominative] }],
  'decision_latest_version_id(uuid)': (c) => [{ sql: `select public.decision_latest_version_id($1) as v`, params: [c.d.nominative] }],
  'decision_lock(uuid)': (c) => [{ sql: `select public.decision_lock($1)`, params: [c.d.nominative] }],
  'decision_subject_from_template(decision_template_type)': () => [pur(`select public.decision_subject_from_template('post') as v`)],
  'decision_version_verrouillee(uuid)': (c) => [
    { sql: `select public.decision_version_verrouillee($1) as v`, params: [c.d.nominativeV] },
    { sql: `select public.decision_version_verrouillee($1) as v`, params: [c.d.pubV] },
  ],
  // Lot 6 : e-mails des votants (security definer). Avant 20261230160000, un membre de A
  // lisait ceux de B (BAR-1168, BAR-1211, BAR-1219).
  'decision_voters(uuid)': (c) => [
    { sql: `select * from public.decision_voters($1)`, params: [c.d.nominative] },
    { sql: `select * from public.decision_voters($1)`, params: [c.d.mentions] },
    { sql: `select * from public.decision_voters($1)`, params: [c.d.classerClos] },
    { sql: `select * from public.decision_voters($1)`, params: [c.d.elimination] },
  ],
  'get_activity_log(text[],text[],text[],text,text,timestamp with time zone,timestamp with time zone,text,boolean,timestamp with time zone,bigint,integer)': (c) => [
    { sql: `select * from public.get_activity_log(p_entity_id => $1)`, params: [c.d.nominative] },
    { sql: `select * from public.get_activity_log(p_actor_emails => array[$1])`, params: [c.mail] },
  ],
  'get_user_email()': () => [pur(`select public.get_user_email() as v`)],
  'identite_visible_par_membre(text)': (c) => [{ sql: `select public.identite_visible_par_membre($1) as v`, params: [c.mail] }],
  'is_active_user()': () => [pur(`select public.is_active_user() as v`)],
  'is_admin_user()': () => [pur(`select public.is_admin_user() as v`)],
  'log_sign_out()': () => [pur(`select public.log_sign_out()`)],
  'mark_publication_published(uuid,text,timestamp with time zone)': (c) => [
    { sql: `select * from public.mark_publication_published($1, 'https://instagram.com/p/intrus', null)`, params: [c.d.pub] },
  ],
  'publication_content_error(jsonb)': () => [pur(`select public.publication_content_error($1::jsonb) as v`, [contenu()])],
  'publication_default_deadline(timestamp with time zone)': () => [pur(`select public.publication_default_deadline(now() + interval '5 days') is not null as v`)],
  'publication_diff(uuid)': (c) => [{ sql: `select public.publication_diff($1) as v`, params: [c.d.pub] }],
  'publication_version_error(uuid)': (c) => [{ sql: `select public.publication_version_error($1) as v`, params: [c.d.pubV] }],
  'retract_decision_vote(uuid,uuid)': (c) => [
    { sql: `select public.retract_decision_vote($1, $2) as v`, params: [c.d.nominative, c.d.nominativeV] },
    { sql: `select public.retract_decision_vote($1, $2) as v`, params: [c.d.choix, c.d.choixV] },
  ],
  'save_publication(uuid,text,jsonb,uuid)': (c) => [
    { sql: `select public.save_publication($1, 'Intrus', $2::jsonb, null) as v`, params: [c.d.pub, contenu()] },
  ],
  'submit_publication(uuid,uuid,timestamp with time zone)': (c) => [
    { sql: `select public.submit_publication($1, $2, null) as v`, params: [c.d.pub, c.d.pubV] },
  ],
}
