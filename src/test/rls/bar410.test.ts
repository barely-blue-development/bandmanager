// @vitest-environment node
// Tests BAR-410 : Décisions lot 5 côté base, vote anonyme.
// Compteurs dans le schéma private, participation lisible par les membres,
// RPC cast_anonymous_ballot, résultat à la clôture à partir de 3 participants
// (withheld en dessous), un seul tour, écritures nominatives refusées,
// clôture manuelle / à l'échéance / tous les membres ont voté, retour arrière.
// Vrai Postgres (PGlite) muni de la coquille Supabase, migrations rejouées dans
// l'ordre de la CLI ; appels sous le rôle authenticated, comme l'app.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
// BAR-1168 : jeux de données d'un seul groupe (Barely Blue) sur le schéma multi-groupe.
const UN_GROUPE = read('supabase/tests/harness/un_groupe.sql')
const FINGERPRINT = read('supabase/tests/harness/schema_fingerprint.sql')
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const LOT5 = ['20261217120000_decisions_lot5_types.sql', '20261217120100_decisions_lot5_vote_anonyme.sql']
const AVANT_LOT5 = MIGRATIONS.filter((f) => f < LOT5[0])
const APRES_LOT5 = MIGRATIONS.filter((f) => f > LOT5[1])
const RB_VOTE = read('supabase/rollback/20261217120100_decisions_lot5_vote_anonyme_rollback.sql')
const RB_TYPES = read('supabase/rollback/20261217120000_decisions_lot5_types_rollback.sql')

const uid = (n: number) => `00000000-0000-0000-0000-000000410${String(n).padStart(3, '0')}`
const U_AUTEUR = uid(1)
const U_ADMIN = uid(2)
const U_M1 = uid(3)
const U_M2 = uid(4)
const U_M3 = uid(5)
const U_ANCIEN = uid(6)
const EMAIL: Record<string, string> = {
  [U_AUTEUR]: 'auteur@bar410.test',
  [U_ADMIN]: 'admin@bar410.test',
  [U_M1]: 'm1@bar410.test',
  [U_M2]: 'm2@bar410.test',
  [U_M3]: 'm3@bar410.test',
  [U_ANCIEN]: 'ancien@bar410.test',
}
const ACTIFS = [U_AUTEUR, U_ADMIN, U_M1, U_M2, U_M3]

const MEMBRES = `
  update public.app_users set is_active = false;
  insert into public.app_users (email, name, role, is_active) values
    ('auteur@bar410.test','Auteur','member',true),
    ('admin@bar410.test','Admin','admin',true),
    ('m1@bar410.test','M1','member',true),
    ('m2@bar410.test','M2','member',true),
    ('m3@bar410.test','M3','member',true),
    ('ancien@bar410.test','Ancien','member',false);
  insert into auth.users (id, email, email_confirmed_at) values
    ${Object.entries(EMAIL).map(([id, e]) => `('${id}','${e}',now())`).join(',\n    ')};
  insert into public.app_user_identities (auth_uid, email) values
    ${Object.entries(EMAIL).map(([id, e]) => `('${id}','${e}')`).join(',\n    ')}
  on conflict (auth_uid) do nothing;`

/** Codes de la RPC de vote : liste fermée (note de conception §3.1). */
const CODES_VOTE: Record<string, string> = {
  decision_vote_not_member: 'Seuls les membres actifs du groupe votent.',
  decision_not_found: 'Décision introuvable.',
  decision_not_anonymous: "Cette décision n'est pas en vote anonyme.",
  decision_closed: 'La décision est close : les votes sont fermés.',
  decision_deadline_passed: "L'échéance de la décision est passée : les votes sont fermés.",
  decision_version_outdated: 'La décision a changé : rechargez-la avant de voter.',
  decision_ballot_invalid: 'Bulletin invalide.',
  decision_already_voted: 'Participation déjà enregistrée.',
}

async function as<T>(db: PGlite, who: string | null, fn: () => Promise<T>) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify(who ? { sub: who, role: 'authenticated' } : { role: 'anon' }),
  ])
  await db.exec(who ? 'set role authenticated' : 'set role anon')
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  }
}

async function asService<T>(db: PGlite, fn: () => Promise<T>) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ role: 'service_role' })])
  await db.exec('set role service_role')
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  }
}

const val = async <T,>(db: PGlite, sql: string, params: unknown[] = []) =>
  ((await db.query<{ v: T }>(sql, params)).rows[0]?.v ?? null) as T | null

/** Attend un refus dont le message est exactement `code`. */
async function refus(p: Promise<unknown>, code: string | RegExp) {
  await expect(p).rejects.toThrow(typeof code === 'string' ? new RegExp(`^${code}$`) : code)
}

/** Erreur complète (message, indice, détail) d'un appel qui doit échouer. */
async function erreur(p: Promise<unknown>) {
  try {
    await p
  } catch (e) {
    const x = e as { message: string; hint?: string; detail?: string; code?: string }
    return { message: x.message, hint: x.hint ?? null, detail: x.detail ?? null, code: x.code ?? null }
  }
  throw new Error('aucune erreur levée')
}

async function base() {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of MIGRATIONS) await db.exec(read(`supabase/migrations/${f}`))
  await db.exec(UN_GROUPE)
  await db.exec(MEMBRES)
  return db
}

const enJours = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()

type Systeme = 'approve_reject' | 'availability' | 'choice' | 'rating'
interface Decision {
  id: string
  version: string
  options: string[] // identifiants, dans l'ordre des positions
}

const OPTIONS: Record<Systeme, unknown[] | undefined> = {
  approve_reject: undefined,
  availability: [{ date_at: enJours(10) }, { date_at: enJours(11) }, { date_at: enJours(12) }],
  choice: [{ label: 'Alpha' }, { label: 'Bravo' }, { label: 'Charlie' }],
  rating: [{ label: 'Titre A' }, { label: 'Titre B' }, { label: 'Titre C' }],
}

async function versionCourante(db: PGlite, id: string) {
  const version = (await val<string>(db, `select public.decision_latest_version_id($1) as v`, [id]))!
  const { rows } = await db.query<{ id: string }>(
    `select id from public.decision_options where version_id = $1 order by position`,
    [version],
  )
  return { version, options: rows.map((r) => r.id) }
}

async function creer(
  db: PGlite,
  opts: {
    systeme?: Systeme
    privacy?: 'anonymous' | 'nominative'
    multiple?: boolean
    autoClose?: boolean
    deadline?: string | null
    who?: string
  } = {},
): Promise<Decision> {
  const systeme = opts.systeme ?? 'approve_reject'
  const version: Record<string, unknown> = { title: 'Version 1' }
  if (OPTIONS[systeme]) version.options = OPTIONS[systeme]
  const id = await as(db, opts.who ?? U_AUTEUR, async () =>
    val<string>(
      db,
      `select (public.create_decision(
         p_title => 'Décision', p_subject => 'question', p_vote_system => $1::public.decision_vote_system,
         p_privacy => $2::public.decision_privacy, p_versions => $3::jsonb,
         p_auto_close_when_all_voted => $4, p_allow_multiple => $5, p_deadline => $6::timestamptz)).id as v`,
      [systeme, opts.privacy ?? 'anonymous', JSON.stringify([version]), opts.autoClose ?? false,
        opts.multiple ?? false, opts.deadline === undefined ? enJours(7) : opts.deadline],
    ),
  )
  return { id: id!, ...(await versionCourante(db, id!)) }
}

const voter = (db: PGlite, who: string, d: Decision, ballot: unknown, version = d.version) =>
  as(db, who, () =>
    db.query(`select public.cast_anonymous_ballot($1, $2, $3::jsonb)`, [d.id, version, JSON.stringify(ballot)]),
  )

const fermer = (db: PGlite, who: string, d: Decision) =>
  as(db, who, () => db.query(`select (public.close_decision($1)).verdict`, [d.id]))

interface Compteur {
  slot: number
  answer: string
  n: number
  xmin: string
}
const compteurs = async (db: PGlite, d: Decision) =>
  (
    await db.query<Compteur>(
      `select slot, answer, n, xmin::text as xmin from private.decision_anonymous_tallies
        where decision_id = $1 order by slot, answer`,
      [d.id],
    )
  ).rows

const resultat = async (db: PGlite, d: Decision) =>
  (
    await db.query<{
      verdict: string
      tally: Record<string, unknown>
      voters_count: number
      active_members_count: number
      non_voters_count: number
      privacy: string
      close_reason: string
      xmin: string
    }>(`select r.*, r.xmin::text as xmin from public.decision_results r where decision_id = $1`, [d.id])
  ).rows[0] ?? null

const xminParticipations = async (db: PGlite, d: Decision) =>
  (
    await db.query<{ xmin: string }>(
      `select xmin::text as xmin from public.decision_participations where decision_id = $1`,
      [d.id],
    )
  ).rows.map((r) => r.xmin)

// ---------------------------------------------------------------------------
// C2 : compteurs isolés
// ---------------------------------------------------------------------------
describe('BAR-410 C2 : compteurs dans un schéma sans aucun droit', () => {
  let db: PGlite
  let d: Decision
  beforeAll(async () => {
    db = await base()
    d = await creer(db)
  }, 120_000)
  afterAll(() => db.close())

  it('lecture et écriture refusées en membre, admin, anon et service_role', async () => {
    const requetes = [
      `select * from private.decision_anonymous_tallies`,
      `update private.decision_anonymous_tallies set n = n + 1`,
      `delete from private.decision_anonymous_tallies`,
      `insert into private.decision_anonymous_tallies (decision_id, slot, answer) values ('${d.id}', 0, 'approve')`,
      `select private.decision_freeze_anonymous(null, 'manual', null, null)`,
    ]
    for (const q of requetes) {
      for (const who of [U_M1, U_ADMIN, null]) {
        await refus(as(db, who, () => db.query(q)), /permission denied for schema private/)
      }
      await refus(asService(db, () => db.query(q)), /permission denied for schema private/)
    }
  })

  // BAR-1168 : les compteurs portent band_id (G5) ; seuls ajouts au catalogue, la
  // politique restrictive band_isolation (G4, aucune politique permissive : rien
  // n'est ouvert), la clé vers bands (G8) et le déclencheur aa_band_id_immutable (G3),
  // dont la fonction private.band_id_immutable s'ajoute à la liste des fonctions de private.
  it('catalogue : aucun droit, RLS sans policy permissive, ni horodatage, ni identité, ni trigger autre que aa_band_id_immutable, ni publication', async () => {
    for (const role of ['anon', 'authenticated', 'service_role', 'public']) {
      if (role !== 'public') {
        expect(await val(db, `select has_schema_privilege($1, 'private', 'usage') as v`, [role])).toBe(false)
        for (const p of ['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) {
          expect(
            await val(db, `select has_table_privilege($1, 'private.decision_anonymous_tallies', $2) as v`, [role, p]),
          ).toBe(false)
        }
      }
    }
    // Aucune fonction de private exécutable par un rôle de l'API.
    const fonctions = await db.query<{ role: string; f: string }>(`
      select r.role, p.oid::regprocedure::text as f
        from pg_proc p cross join (values ('anon'), ('authenticated'), ('service_role')) r(role)
       where p.pronamespace = 'private'::regnamespace and has_function_privilege(r.role, p.oid, 'execute')`)
    expect(fonctions.rows).toEqual([])
    // Lot 6 (BAR-877) : + 3 fonctions de calcul pures (IMMUTABLE), qui ne lisent aucune table,
    // + la liste des cases des compteurs anonymes (IMMUTABLE, aucune table lue).
    // BAR-1172 : + le déclencheur « un dossier Drive racine, un seul groupe »
    // (band_drive_roots), sans droit d'exécution pour l'API (contrôle ci-dessus).
    const fonctionsPrivees = await db.query<{ proname: string }>(
      `select proname from pg_proc where pronamespace = 'private'::regnamespace order by 1`,
    )
    expect(fonctionsPrivees.rows.map((r) => r.proname)).toEqual([
      'band_drive_roots_un_seul_groupe',
      'band_id_immutable',
      'decision_anonymous_lot6_cells',
      'decision_anonymous_open',
      'decision_elimination_result',
      'decision_freeze_anonymous',
      'decision_mj_result',
      'decision_participations_garde',
      'decision_ranking_result',
    ])
    expect(
      await val(
        db,
        `select count(*)::int as v from pg_proc
          where pronamespace = 'private'::regnamespace and proname like '%\\_result' and provolatile <> 'i'`,
      ),
    ).toBe(0)
    expect(
      await val(
        db,
        `select to_regprocedure('private.band_id_immutable()') is not null as v`,
      ),
    ).toBe(true)
    expect(
      await val(
        db,
        `select relrowsecurity as v from pg_class c where c.oid = 'private.decision_anonymous_tallies'::regclass`,
      ),
    ).toBe(true)
    const politiques = await db.query<{ polname: string; permissive: boolean }>(`
      select polname, polpermissive as permissive from pg_policy
       where polrelid = 'private.decision_anonymous_tallies'::regclass order by 1`)
    expect(politiques.rows).toEqual([{ polname: 'band_isolation', permissive: false }])
    const colonnes = await db.query<{ attname: string; type: string; ident: string }>(`
      select attname, format_type(atttypid, atttypmod) as type, attidentity::text as ident
        from pg_attribute where attrelid = 'private.decision_anonymous_tallies'::regclass
         and attnum > 0 and not attisdropped order by attnum`)
    expect(colonnes.rows.map((c) => `${c.attname} ${c.type}`)).toEqual([
      'decision_id uuid',
      'slot smallint',
      'answer text',
      'n integer',
      'band_id uuid',
    ])
    expect(colonnes.rows.every((c) => c.ident === '')).toBe(true)
    expect(
      await val(
        db,
        `select count(*)::int as v from pg_attrdef where adrelid = 'private.decision_anonymous_tallies'::regclass
            and pg_get_expr(adbin, adrelid) ~* 'nextval|now|clock|timestamp'`,
      ),
    ).toBe(0)
    const fks = await db.query<{ t: string }>(`
      select confrelid::regclass::text as t from pg_constraint
       where conrelid = 'private.decision_anonymous_tallies'::regclass and contype = 'f' order by 1`)
    expect(fks.rows.map((r) => r.t)).toEqual(['bands', 'decisions'])
    const triggers = await db.query<{ tgname: string }>(`
      select tgname from pg_trigger
       where tgrelid = 'private.decision_anonymous_tallies'::regclass and not tgisinternal order by 1`)
    expect(triggers.rows.map((r) => r.tgname)).toEqual(['aa_band_id_immutable'])
    expect(
      await val(db, `select count(*)::int as v from pg_publication_tables where schemaname = 'private'`),
    ).toBe(0)
    expect(
      await val(
        db,
        `select count(*)::int as v from pg_default_acl where defaclnamespace = 'private'::regnamespace`,
      ),
    ).toBe(0)
  })

  it('aucune vue ni fonction de public ne lit les compteurs, sauf le vote et la clôture', async () => {
    expect(
      await val(
        db,
        `select count(*)::int as v from information_schema.view_table_usage where table_schema = 'private'`,
      ),
    ).toBe(0)
    const { rows } = await db.query<{ proname: string }>(`
      select p.proname from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.prosrc ~ 'private\\.'
       order by 1`)
    // decision_compute_result (lot 6, BAR-877) appelle les fonctions de calcul pures de
    // private, sans lire les compteurs : seuls le vote et la clôture les lisent.
    expect(rows.map((r) => r.proname)).toEqual(['cast_anonymous_ballot', 'decision_compute_result', 'decision_freeze_result'])
    const { rows: lecteurs } = await db.query<{ proname: string }>(`
      select p.proname from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.prosrc ~ 'decision_anonymous_tallies'
       order by 1`)
    expect(lecteurs.map((r) => r.proname)).toEqual(['cast_anonymous_ballot'])
  })

  it('compteurs créés à zéro par la création, une ligne par position et par réponse', async () => {
    const k = await compteurs(db, d)
    expect(k.map((c) => `${c.slot}:${c.answer}:${c.n}`)).toEqual(['0:abstain:0', '0:approve:0', '0:reject:0'])
    const dispo = await creer(db, { systeme: 'availability' })
    expect((await compteurs(db, dispo)).length).toBe(90)
    const noter = await creer(db, { systeme: 'rating' })
    expect((await compteurs(db, noter)).length).toBe(150)
    const choisir = await creer(db, { systeme: 'choice' })
    expect((await compteurs(db, choisir)).length).toBe(30)
    const nominatif = await creer(db, { privacy: 'nominative' })
    expect((await compteurs(db, nominatif)).length).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// C3 : RPC de vote
// ---------------------------------------------------------------------------
describe('BAR-410 C3 : cast_anonymous_ballot', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('SECURITY DEFINER, search_path vide, VOLATILE, renvoie void, interdite à anon', async () => {
    const { rows } = await db.query<{ prosecdef: boolean; cfg: string[]; vol: string; ret: string }>(`
      select prosecdef, proconfig as cfg, provolatile as vol, prorettype::regtype::text as ret
        from pg_proc where oid = 'public.cast_anonymous_ballot(uuid, uuid, jsonb)'::regprocedure`)
    expect(rows[0]).toEqual({ prosecdef: true, cfg: ['search_path=""'], vol: 'v', ret: 'void' })
    const droits = (role: string) =>
      val(db, `select has_function_privilege($1, 'public.cast_anonymous_ballot(uuid, uuid, jsonb)', 'execute') as v`, [
        role,
      ])
    expect(await droits('anon')).toBe(false)
    expect(await droits('authenticated')).toBe(true)
    expect(
      await val(
        db,
        `select exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                         where p.oid = 'public.cast_anonymous_ballot(uuid, uuid, jsonb)'::regprocedure
                           and a.grantee = 0) as v`,
      ),
    ).toBe(false)
  })

  it('chaque contrôle renvoie un code de la liste fermée, avec une phrase fixe, sans valeur du bulletin', async () => {
    const d = await creer(db)
    const nominative = await creer(db, { privacy: 'nominative' })
    const cas: [string, () => Promise<unknown>][] = [
      ['decision_vote_not_member', () => voter(db, U_ANCIEN, d, { vote: 'approve' })],
      [
        'decision_not_found',
        () => voter(db, U_M1, { ...d, id: '00000000-0000-0000-0000-00000000dead' }, { vote: 'approve' }),
      ],
      ['decision_not_anonymous', () => voter(db, U_M1, nominative, { vote: 'approve' })],
      ['decision_version_outdated', () => voter(db, U_M1, d, { vote: 'approve' }, nominative.version)],
      ['decision_ballot_invalid', () => voter(db, U_M1, d, { vote: 'secret-value-xyz' })],
    ]
    for (const [code, appel] of cas) {
      const e = await erreur(appel())
      expect(e.message).toBe(code)
      expect(e.hint).toBe(CODES_VOTE[code])
      expect(JSON.stringify(e)).not.toMatch(/secret-value-xyz|approve|@bar410/)
    }
    await voter(db, U_M1, d, { vote: 'reject' })
    const deja = await erreur(voter(db, U_M1, d, { vote: 'approve' }))
    expect(deja.message).toBe('decision_already_voted')
    expect(deja.hint).toBe(CODES_VOTE.decision_already_voted)
    expect(JSON.stringify(deja)).not.toMatch(/approve|reject|@bar410/)

    const echeance = await creer(db)
    await db.query(`update public.decisions set deadline = now() - interval '1 minute' where id = $1`, [echeance.id])
    const e1 = await erreur(voter(db, U_M1, echeance, { vote: 'approve' }))
    expect([e1.message, e1.hint]).toEqual(['decision_deadline_passed', CODES_VOTE.decision_deadline_passed])

    const close = await creer(db)
    await fermer(db, U_AUTEUR, close)
    const e2 = await erreur(voter(db, U_M1, close, { vote: 'approve' }))
    expect([e2.message, e2.hint]).toEqual(['decision_closed', CODES_VOTE.decision_closed])
  })

  it('bulletins incohérents refusés sans aucun compteur modifié', async () => {
    const pc = await creer(db)
    const dispo = await creer(db, { systeme: 'availability' })
    const unique = await creer(db, { systeme: 'choice' })
    const multiple = await creer(db, { systeme: 'choice', multiple: true })
    const noter = await creer(db, { systeme: 'rating' })
    const autre = await creer(db, { systeme: 'choice' })
    const [a, b, c] = noter.options
    const invalides: [Decision, unknown][] = [
      [pc, null],
      [pc, {}],
      [pc, { vote: 'oui' }],
      [pc, { vote: ['approve'] }],
      [pc, { vote: 'approve', extra: 1 }],
      [pc, { options: [] }],
      [pc, 'approve'],
      [dispo, { availability: {} }],
      [dispo, { availability: { [dispo.options[0]]: 'peut-etre' } }],
      [dispo, { availability: { [dispo.options[0]]: true } }],
      [dispo, { availability: { 'pas-un-uuid': 'yes' } }],
      [dispo, { availability: { [autre.options[0]]: 'yes' } }],
      [dispo, { availability: [dispo.options[0]] }],
      [unique, { options: [] }],
      [unique, { options: [unique.options[0], unique.options[1]] }],
      [unique, { options: [autre.options[0]] }],
      [unique, { options: [1] }],
      [multiple, { options: [multiple.options[0], multiple.options[0]] }],
      [multiple, { options: ['00000000-0000-0000-0000-00000000beef'] }],
      [noter, { ratings: { [a]: 0, [b]: 3, [c]: 3 } }],
      [noter, { ratings: { [a]: 6, [b]: 3, [c]: 3 } }],
      [noter, { ratings: { [a]: 2.5, [b]: 3, [c]: 3 } }],
      [noter, { ratings: { [a]: 2.0, [b]: 3, [c]: '3' } }],
      [noter, { ratings: { [a]: 3, [b]: 3 } }], // incomplet
      [noter, { ratings: { [a]: 3, [b]: 3, [c]: 3, [autre.options[0]]: 3 } }],
      [noter, { ratings: {} }],
      [noter, { ratings: { [a]: 1e300, [b]: 3, [c]: 3 } }],
    ]
    for (const [d, ballot] of invalides) {
      const e = await erreur(voter(db, U_M2, d, ballot))
      expect(e.message, JSON.stringify(ballot)).toBe('decision_ballot_invalid')
      expect(e.hint).toBe(CODES_VOTE.decision_ballot_invalid)
    }
    for (const d of [pc, dispo, unique, multiple, noter]) {
      expect((await compteurs(db, d)).every((k) => k.n === 0)).toBe(true)
      expect(await xminParticipations(db, d)).toEqual([])
    }
  })

  it('bulletins valides : un incrément par réponse, Disponibilités partiel accepté', async () => {
    const dispo = await creer(db, { systeme: 'availability' })
    await voter(db, U_M1, dispo, { availability: { [dispo.options[1]]: 'maybe' } })
    await voter(db, U_M2, dispo, { availability: { [dispo.options[0]]: 'yes', [dispo.options[2]]: 'no' } })
    const k = (await compteurs(db, dispo)).filter((x) => x.n > 0).map((x) => `${x.slot}:${x.answer}:${x.n}`)
    expect(k).toEqual(['1:yes:1', '2:maybe:1', '3:no:1'])
    const multiple = await creer(db, { systeme: 'choice', multiple: true })
    await voter(db, U_M1, multiple, { options: [multiple.options[2], multiple.options[0]] })
    expect((await compteurs(db, multiple)).filter((x) => x.n > 0).map((x) => x.slot)).toEqual([1, 3])
  })
})

// ---------------------------------------------------------------------------
// C4 : participation, seule écriture journalisée
// ---------------------------------------------------------------------------
describe('BAR-410 C4 : participation', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it("un vote écrit une seule ligne de journal, sans valeur, et ne touche ni décision, ni version, ni option", async () => {
    const d = await creer(db, { systeme: 'choice' })
    const etat = () =>
      db.query(
        `select 'o' as t, id::text, xmin::text, xmax::text from public.decision_options where decision_id = $1
         union all
         select 'v', id::text, xmin::text, xmax::text from public.decision_versions where decision_id = $1
         order by 1, 2`,
        [d.id],
      )
    const avant = (await etat()).rows
    const decisionAvant = await val<string>(db, `select xmin::text as v from public.decisions where id = $1`, [d.id])
    const journalAvant = await val<number>(db, `select count(*)::int as v from public.activity_log`)
    await voter(db, U_M1, d, { options: [d.options[1]] })
    expect((await etat()).rows).toEqual(avant)
    expect(await val(db, `select xmin::text as v from public.decisions where id = $1`, [d.id])).toBe(decisionAvant)
    const { rows } = await db.query<Record<string, unknown>>(
      `select event_type, module, entity_type, entity_id, label, changed_fields, actor_uid
         from public.activity_log order by id desc limit 1`,
    )
    expect(await val(db, `select count(*)::int as v from public.activity_log`)).toBe(journalAvant! + 1)
    expect(rows[0]).toEqual({
      event_type: 'create',
      module: 'decisions',
      entity_type: 'decision_participations',
      entity_id: d.id,
      label: null,
      changed_fields: null,
      actor_uid: U_M1,
    })
    expect(await val(db, `select count(*)::int as v from public.decision_results where decision_id = $1`, [d.id])).toBe(0)
  })

  it('chacun relit les participations, dont la sienne ; un ancien membre ne lit rien', async () => {
    const d = await creer(db)
    await voter(db, U_M2, d, { vote: 'abstain' })
    const lues = await as(db, U_M2, () =>
      db.query<{ voter_email: string }>(
        `select voter_email from public.decision_participations where decision_id = $1`,
        [d.id],
      ),
    )
    expect(lues.rows).toEqual([{ voter_email: 'm2@bar410.test' }])
    const parM3 = await as(db, U_M3, () =>
      db.query(`select decision_id, voter_email, created_at from public.decision_participations where decision_id = $1`, [
        d.id,
      ]),
    )
    expect(parM3.rows.length).toBe(1)
    const ancien = await as(db, U_ANCIEN, () =>
      db.query(`select 1 from public.decision_participations where decision_id = $1`, [d.id]),
    )
    expect(ancien.rows).toEqual([])
    await refus(as(db, null, () => db.query(`select 1 from public.decision_participations`)), /permission denied/)
  })

  it("personne n'écrit une participation en direct ; la suppression de la décision l'emporte", async () => {
    const d = await creer(db)
    await voter(db, U_M1, d, { vote: 'approve' })
    for (const who of [U_M1, U_ADMIN]) {
      await refus(
        as(db, who, () =>
          db.query(`insert into public.decision_participations (decision_id, voter_email) values ($1, $2)`, [
            d.id,
            EMAIL[U_M3],
          ]),
        ),
        /permission denied/,
      )
      await refus(
        as(db, who, () => db.query(`delete from public.decision_participations where decision_id = $1`, [d.id])),
        /permission denied/,
      )
      await refus(
        as(db, who, () =>
          db.query(`update public.decision_participations set voter_email = 'x' where decision_id = $1`, [d.id]),
        ),
        /permission denied/,
      )
    }
    await refus(
      asService(db, () => db.query(`delete from public.decision_participations where decision_id = $1`, [d.id])),
      /permission denied/,
    )
    await refus(
      db.query(`delete from public.decision_participations where decision_id = $1`, [d.id]),
      'decision_participation_immutable',
    )
    await refus(
      db.query(`update public.decision_participations set created_at = now() where decision_id = $1`, [d.id]),
      'decision_participation_immutable',
    )
    await as(db, U_AUTEUR, () => db.query(`delete from public.decisions where id = $1`, [d.id]))
    expect(await val(db, `select count(*)::int as v from public.decision_participations where decision_id = $1`, [d.id])).toBe(0)
    expect(await compteurs(db, d)).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// C5 : règles de mode
// ---------------------------------------------------------------------------
describe('BAR-410 C5 : règles de mode', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('anonyme refusé hors des 4 systèmes, par la RPC comme en écriture directe, pour tous les rôles', async () => {
    await refus(
      as(db, U_AUTEUR, () =>
        db.query(`select public.create_decision(p_title => 'Pub', p_subject => 'question',
                    p_vote_system => 'element_review', p_privacy => 'anonymous',
                    p_versions => '[{"title":"v"}]'::jsonb)`),
      ),
      'decision_privacy_system_unavailable',
    )
    for (const run of [
      (q: string) => as(db, U_AUTEUR, () => db.query(q)),
      (q: string) => as(db, U_ADMIN, () => db.query(q)),
      (q: string) => db.query(q),
    ]) {
      await refus(
        run(`insert into public.decisions (title, subject, vote_system, privacy, created_by)
             values ('Pub', 'question', 'element_review', 'anonymous', '${U_AUTEUR}')`),
        'decision_privacy_system_unavailable',
      )
    }
    const nominative = await creer(db, { privacy: 'nominative' })
    await db.query(
      `update public.decisions set vote_system = 'element_review', subject = 'social_post',
         auto_close_when_all_voted = false, allow_multiple = false where id = $1`,
      [nominative.id],
    )
    await refus(
      db.query(`update public.decisions set privacy = 'anonymous' where id = $1`, [nominative.id]),
      'decision_privacy_system_unavailable',
    )
  })

  it('anonyme → nominatif toujours refusé ; système figé, même hors API', async () => {
    const d = await creer(db)
    for (const who of [U_AUTEUR, U_ADMIN]) {
      await refus(
        as(db, who, () => db.query(`update public.decisions set privacy = 'nominative' where id = $1`, [d.id])),
        'decision_privacy_locked',
      )
    }
    await refus(db.query(`update public.decisions set privacy = 'nominative' where id = $1`, [d.id]), 'decision_privacy_locked')
    await refus(
      db.query(`update public.decisions set vote_system = 'choice' where id = $1`, [d.id]),
      'decision_vote_system_locked',
    )
  })

  it('nominatif → anonyme avant tout vote : accepté, compteurs créés ; après un vote : refusé', async () => {
    const d = await creer(db, { privacy: 'nominative' })
    await as(db, U_AUTEUR, () => db.query(`update public.decisions set privacy = 'anonymous' where id = $1`, [d.id]))
    expect((await compteurs(db, d)).length).toBe(3)
    await voter(db, U_M1, d, { vote: 'approve' })

    const vote = await creer(db, { privacy: 'nominative' })
    await as(db, U_M1, () =>
      db.query(`select public.cast_decision_vote($1, 'approve', $2)`, [vote.id, vote.version]),
    )
    await refus(
      as(db, U_AUTEUR, () => db.query(`update public.decisions set privacy = 'anonymous' where id = $1`, [vote.id])),
      'decision_settings_locked',
    )
    await refus(
      db.query(`update public.decisions set privacy = 'anonymous' where id = $1`, [vote.id]),
      'decision_settings_locked',
    )
    expect(await compteurs(db, vote)).toEqual([])
  })

  it('un seul tour : version acceptée avant le 1er vote sans toucher aux compteurs, refusée ensuite', async () => {
    const d = await creer(db, { systeme: 'choice' })
    const avant = await compteurs(db, d)
    const v2 = await as(db, U_AUTEUR, () =>
      val<string>(
        db,
        `select (public.add_decision_version($1, $2::jsonb)).id as v`,
        [d.id, JSON.stringify({ title: 'Version 2', options: [{ label: 'Un' }, { label: 'Deux' }] })],
      ),
    )
    expect(await compteurs(db, d)).toEqual(avant)
    const courante = { ...d, ...(await versionCourante(db, d.id)) }
    expect(courante.version).toBe(v2)
    await refus(voter(db, U_M1, d, { options: [d.options[0]] }), 'decision_version_outdated')
    await voter(db, U_M1, courante, { options: [courante.options[1]] })

    const nbVersions = () => val<number>(db, `select count(*)::int as v from public.decision_versions where decision_id = $1`, [d.id])
    const n = await nbVersions()
    for (const who of [U_AUTEUR, U_ADMIN]) {
      await refus(
        as(db, who, () =>
          db.query(`select public.add_decision_version($1, $2::jsonb)`, [
            d.id,
            JSON.stringify({ title: 'Version 3', options: [{ label: 'X' }, { label: 'Y' }] }),
          ]),
        ),
        'decision_anonymous_version_locked',
      )
      await refus(
        as(db, who, () =>
          db.query(`insert into public.decision_versions (decision_id, title) values ($1, 'Directe')`, [d.id]),
        ),
        'decision_anonymous_version_locked',
      )
      await refus(
        as(db, who, () => db.query(`delete from public.decision_versions where decision_id = $1`, [d.id])),
        'decision_anonymous_version_locked',
      )
      await refus(
        as(db, who, () =>
          db.query(`insert into public.decision_options (decision_id, version_id, position, label) values ($1, $2, 3, 'Trois')`, [
            d.id,
            courante.version,
          ]),
        ),
        'decision_version_locked',
      )
      await refus(
        as(db, who, () => db.query(`delete from public.decision_options where version_id = $1`, [courante.version])),
        'decision_version_locked',
      )
    }
    await refus(
      db.query(`insert into public.decision_versions (decision_id, title) values ($1, 'Directe')`, [d.id]),
      'decision_anonymous_version_locked',
    )
    await refus(db.query(`delete from public.decision_versions where id = $1`, [courante.version]), 'decision_anonymous_version_locked')
    await refus(
      db.query(`update public.decision_options set label = 'Autre' where version_id = $1`, [courante.version]),
      'decision_version_locked',
    )
    await refus(
      db.query(`delete from public.decision_options where version_id = $1`, [courante.version]),
      'decision_version_locked',
    )
    expect(await nbVersions()).toBe(n)
  })

  it('réglages figés dès la 1re participation ; réouverture refusée', async () => {
    const d = await creer(db, { systeme: 'choice' })
    await voter(db, U_M1, d, { options: [d.options[0]] })
    for (const set of [`allow_multiple = true`, `auto_close_when_all_voted = true`, `subject = 'date'`]) {
      await refus(
        as(db, U_AUTEUR, () => db.query(`update public.decisions set ${set} where id = $1`, [d.id])),
        'decision_settings_locked',
      )
    }
    await fermer(db, U_AUTEUR, d)
    await refus(db.query(`update public.decisions set status = 'open' where id = $1`, [d.id]), 'decision_closed_final')
  })

  it('RPC nominatives et écriture directe dans decision_votes refusées sur une décision anonyme', async () => {
    const d = await creer(db)
    const appels = [
      () => db.query(`select public.cast_decision_vote($1, 'approve', $2)`, [d.id, d.version]),
      () => db.query(`select public.cast_decision_ballot($1, $2, '{"options": []}'::jsonb)`, [d.id, d.version]),
      () => db.query(`select public.retract_decision_vote($1, $2)`, [d.id, d.version]),
      () =>
        db.query(`insert into public.decision_votes (decision_id, version_id, user_id, vote) values ($1, $2, $3, 'approve')`, [
          d.id,
          d.version,
          U_M1,
        ]),
    ]
    for (const appel of appels) await refus(as(db, U_M1, appel), 'decision_anonymous_ballot_required')
    await refus(
      db.query(`insert into public.decision_votes (decision_id, version_id, user_id, vote) values ($1, $2, $3, 'approve')`, [
        d.id,
        d.version,
        U_M1,
      ]),
      'decision_anonymous_ballot_required',
    )
    expect(await val(db, `select count(*)::int as v from public.decision_votes where decision_id = $1`, [d.id])).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// C6 : résultat
// ---------------------------------------------------------------------------
describe('BAR-410 C6 : résultat après clôture, seuil de 3', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('rien avant la clôture ; sous 3 participants : withheld, aucun décompte', async () => {
    const d = await creer(db, { systeme: 'rating' })
    const note = (x: number) => Object.fromEntries(d.options.map((o) => [o, x]))
    await voter(db, U_M1, d, { ratings: note(5) })
    await voter(db, U_M2, d, { ratings: note(1) })
    expect(await resultat(db, d)).toBeNull()
    const ligne = await as(db, U_M1, () =>
      db.query<Record<string, unknown>>(`select * from public.decisions where id = $1`, [d.id]),
    )
    expect(JSON.stringify(ligne.rows[0])).not.toMatch(/"(n|tally|votes|ratings|average)"/)
    expect(await fermer(db, U_AUTEUR, d)).toBeTruthy()
    const r = (await resultat(db, d))!
    expect(r.verdict).toBe('withheld')
    expect(r.tally).toEqual({ system: 'rating', voters: 2 })
    expect([r.voters_count, r.active_members_count, r.non_voters_count, r.privacy]).toEqual([2, 5, 3, 'anonymous'])
    expect(await compteurs(db, d)).toEqual([])
    const vu = await as(db, U_M3, () =>
      db.query<{ verdict: string }>(`select verdict from public.decision_results where decision_id = $1`, [d.id]),
    )
    expect(vu.rows).toEqual([{ verdict: 'withheld' }])
  })

  it('à 3 participants : verdict et score par option seulement, pour les 4 systèmes', async () => {
    const pc = await creer(db)
    await voter(db, U_M1, pc, { vote: 'approve' })
    await voter(db, U_M2, pc, { vote: 'approve' })
    await voter(db, U_M3, pc, { vote: 'reject' })
    await fermer(db, U_AUTEUR, pc)
    const rpc = (await resultat(db, pc))!
    expect([rpc.verdict, rpc.tally, rpc.voters_count]).toEqual(['adopted', { approve: 2, reject: 1, abstain: 0 }, 3])

    const dispo = await creer(db, { systeme: 'availability' })
    const [d1, d2, d3] = dispo.options
    await voter(db, U_M1, dispo, { availability: { [d1]: 'yes', [d2]: 'maybe', [d3]: 'no' } })
    await voter(db, U_M2, dispo, { availability: { [d1]: 'maybe', [d2]: 'yes' } })
    await voter(db, U_M3, dispo, { availability: { [d2]: 'yes' } })
    await fermer(db, U_AUTEUR, dispo)
    const rd = (await resultat(db, dispo))!
    expect(rd.verdict).toBe('selected')
    expect(rd.tally.top_option_ids).toEqual([d2])
    expect((rd.tally.options as Record<string, unknown>[]).map((o) => [o.option_id, o.available])).toEqual([
      [d1, 2],
      [d2, 3],
      [d3, 0],
    ])
    expect(Object.keys(rd.tally).sort()).toEqual(['options', 'system', 'top_option_ids', 'voters'])
    expect(Object.keys((rd.tally.options as object[])[0]).sort()).toEqual([
      'available',
      'date_at',
      'label',
      'option_id',
      'position',
    ])

    const choix = await creer(db, { systeme: 'choice', multiple: true })
    const [c1, c2, c3] = choix.options
    await voter(db, U_M1, choix, { options: [c1, c3] })
    await voter(db, U_M2, choix, { options: [c3] })
    await voter(db, U_M3, choix, { options: [c1, c3] })
    await fermer(db, U_AUTEUR, choix)
    const rc = (await resultat(db, choix))!
    expect([rc.verdict, rc.tally.top_option_ids, rc.tally.allow_multiple]).toEqual(['selected', [c3], true])
    expect((rc.tally.options as Record<string, unknown>[]).map((o) => o.votes)).toEqual([2, 0, 3])
    void c2

    const noter = await creer(db, { systeme: 'rating' })
    const [n1, n2, n3] = noter.options
    await voter(db, U_M1, noter, { ratings: { [n1]: 5, [n2]: 4, [n3]: 1 } })
    await voter(db, U_M2, noter, { ratings: { [n1]: 3, [n2]: 4, [n3]: 2 } })
    await voter(db, U_M3, noter, { ratings: { [n1]: 4, [n2]: 4, [n3]: 3 } })
    await fermer(db, U_AUTEUR, noter)
    const rn = (await resultat(db, noter))!
    // Moyennes égales (4) : départage par le nombre de 5, appliqué mais non publié.
    expect(rn.verdict).toBe('selected')
    expect(rn.tally.top_option_ids).toEqual([n1])
    expect((rn.tally.options as Record<string, unknown>[]).map((o) => [o.average, o.ratings])).toEqual([
      [4, 3],
      [4, 3],
      [2, 3],
    ])
    expect(Object.keys((rn.tally.options as object[])[0]).sort()).toEqual([
      'average',
      'date_at',
      'label',
      'option_id',
      'position',
      'ratings',
    ])
  })

  it('même tally, octet pour octet, pour les mêmes bulletins dans deux ordres de vote', async () => {
    const tallies: string[] = []
    for (const ordre of [
      [U_M1, U_M2, U_M3, U_ADMIN],
      [U_ADMIN, U_M3, U_M2, U_M1],
    ]) {
      const d = await creer(db, { systeme: 'availability' })
      const [a, b, c] = d.options
      const bulletins: Record<string, unknown> = {
        [U_M1]: { availability: { [a]: 'yes', [b]: 'no' } },
        [U_M2]: { availability: { [b]: 'yes', [c]: 'maybe' } },
        [U_M3]: { availability: { [c]: 'yes' } },
        [U_ADMIN]: { availability: { [a]: 'maybe', [c]: 'no' } },
      }
      for (const who of ordre) await voter(db, who, d, bulletins[who])
      await fermer(db, U_AUTEUR, d)
      const t = await val<string>(db, `select tally::text as v from public.decision_results where decision_id = $1`, [d.id])
      tallies.push(t!.split(a).join('A').split(b).join('B').split(c).join('C').replace(/"date_at": "[^"]+"/g, ''))
    }
    expect(tallies[0]).toBe(tallies[1])
  })

  it('mêmes bulletins en nominatif et en anonyme : même verdict, même classement', async () => {
    for (const systeme of ['approve_reject', 'availability', 'choice', 'rating'] as Systeme[]) {
      const res: { verdict: string; top: number[] }[] = []
      for (const privacy of ['nominative', 'anonymous'] as const) {
        const d = await creer(db, { systeme, privacy })
        const [a, b, c] = d.options
        const bulletins: Record<Systeme, unknown[]> = {
          approve_reject: [{ vote: 'reject' }, { vote: 'approve' }, { vote: 'reject' }],
          availability: [
            { availability: { [a]: 'yes', [b]: 'yes', [c]: 'no' } },
            { availability: { [a]: 'maybe', [b]: 'yes', [c]: 'yes' } },
            { availability: { [a]: 'no', [b]: 'maybe', [c]: 'yes' } },
          ],
          choice: [{ options: [b] }, { options: [c] }, { options: [b] }],
          rating: [
            { ratings: { [a]: 2, [b]: 5, [c]: 4 } },
            { ratings: { [a]: 3, [b]: 3, [c]: 5 } },
            { ratings: { [a]: 5, [b]: 4, [c]: 3 } },
          ],
        }
        const votants = [U_M1, U_M2, U_M3]
        for (const [i, who] of votants.entries()) {
          const ballot = bulletins[systeme][i] as Record<string, unknown>
          if (privacy === 'anonymous') await voter(db, who, d, ballot)
          else if (systeme === 'approve_reject')
            await as(db, who, () => db.query(`select public.cast_decision_vote($1, $2, $3)`, [d.id, ballot.vote, d.version]))
          else
            await as(db, who, () =>
              db.query(`select public.cast_decision_ballot($1, $2, $3::jsonb)`, [d.id, d.version, JSON.stringify(ballot)]),
            )
        }
        await fermer(db, U_AUTEUR, d)
        const r = (await resultat(db, d))!
        res.push({
          verdict: r.verdict,
          top: ((r.tally.top_option_ids as string[]) ?? []).map((id) => d.options.indexOf(id)),
        })
      }
      expect(res[1], systeme).toEqual(res[0])
    }
  })

  it("un résultat anonyme ne s'écrit qu'après la clôture et respecte le seuil, même en direct", async () => {
    const d = await creer(db)
    const inserer = (verdict: string, voters: number, tally: unknown) =>
      db.query(
        `insert into public.decision_results (decision_id, version_id, version_number, vote_system, verdict, tally,
           voters_count, active_members_count, non_voters_count, closed_at, close_reason)
         values ($1, $2, 1, 'approve_reject', $3::public.decision_verdict, $4::jsonb, $5, 5, 0, now(), 'manual')`,
        [d.id, d.version, verdict, JSON.stringify(tally), voters],
      )
    await refus(inserer('withheld', 2, { system: 'approve_reject', voters: 2 }), 'decision_result_before_close')
    await db.query(`update public.decisions set status = 'closed' where id = $1`, [d.id])
    await refus(inserer('rejected', 2, { approve: 0, reject: 2, abstain: 0 }), /decision_results_anonymat/)
    await refus(inserer('withheld', 2, { system: 'approve_reject', voters: 2, approve: 1 }), /decision_results_anonymat/)
    await refus(inserer('withheld', 3, { system: 'approve_reject', voters: 3 }), /decision_results_anonymat/)
    const nominative = await creer(db, { privacy: 'nominative' })
    await db.query(`update public.decisions set status = 'closed' where id = $1`, [nominative.id])
    await refus(
      db.query(
        `insert into public.decision_results (decision_id, version_id, version_number, vote_system, verdict, tally,
           voters_count, active_members_count, non_voters_count, closed_at, close_reason, privacy)
         values ($1, $2, 1, 'approve_reject', 'withheld', '{"system":"approve_reject","voters":0}', 0, 5, 5, now(), 'manual', 'anonymous')`,
        [nominative.id, nominative.version],
      ),
      /decision_results_anonymat/,
    )
  })
})

// ---------------------------------------------------------------------------
// C7 : compteurs créés à l'ouverture, supprimés à la clôture ; courses
// ---------------------------------------------------------------------------
describe('BAR-410 C7 : cycle des compteurs et clôtures', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('avant le 1er vote : compteurs à 0 écrits par la transaction du créateur, inchangés par une version', async () => {
    const d = await creer(db, { systeme: 'rating' })
    const k = await compteurs(db, d)
    expect(k.every((c) => c.n === 0)).toBe(true)
    expect(new Set(k.map((c) => c.xmin)).size).toBe(1)
    await as(db, U_AUTEUR, () =>
      db.query(`select public.add_decision_version($1, $2::jsonb)`, [
        d.id,
        JSON.stringify({ title: 'V2', options: [{ label: 'P' }, { label: 'Q' }] }),
      ]),
    )
    expect(await compteurs(db, d)).toEqual(k)
  })

  it('« déjà voté » : code distinct, une seule participation, relue par le membre', async () => {
    const d = await creer(db)
    await voter(db, U_M1, d, { vote: 'approve' })
    await refus(voter(db, U_M1, d, { vote: 'reject' }), 'decision_already_voted')
    await refus(voter(db, U_M1, d, { vote: 'approve' }), 'decision_already_voted')
    expect(await xminParticipations(db, d)).toHaveLength(1)
    const mienne = await as(db, U_M1, () =>
      val<number>(
        db,
        `select count(*)::int as v from public.decision_participations
          where decision_id = $1 and voter_email = public.get_user_email()`,
        [d.id],
      ),
    )
    expect(mienne).toBe(1)
    expect((await compteurs(db, d)).reduce((s, c) => s + c.n, 0)).toBe(1)
  })

  const voterTrois = async (d: Decision) => {
    for (const who of [U_M1, U_M2, U_M3]) await voter(db, who, d, { vote: 'approve' })
  }
  const verifierApresCloture = async (d: Decision, raison: string) => {
    const r = (await resultat(db, d))!
    expect(r.close_reason).toBe(raison)
    expect(await compteurs(db, d)).toEqual([])
    expect(await xminParticipations(db, d)).not.toContain(r.xmin)
    expect(await val(db, `select status::text as v from public.decisions where id = $1`, [d.id])).toBe('closed')
  }

  it('clôture manuelle : compteurs supprimés, résultat écrit par la clôture', async () => {
    const d = await creer(db)
    await voterTrois(d)
    await fermer(db, U_ADMIN, d)
    await verifierApresCloture(d, 'manual')
    await refus(voter(db, U_ADMIN, d, { vote: 'approve' }), 'decision_closed')
  })

  it("clôture à l'échéance par decisions_close_due : vote refusé avant, compteurs supprimés après", async () => {
    const d = await creer(db)
    await voterTrois(d)
    await db.query(`update public.decisions set deadline = now() - interval '1 minute' where id = $1`, [d.id])
    await refus(voter(db, U_ADMIN, d, { vote: 'approve' }), 'decision_deadline_passed')
    expect(await val(db, `select public.decisions_close_due() as v`)).toBeGreaterThanOrEqual(1)
    await verifierApresCloture(d, 'auto_deadline')
  })

  it('tous les membres ont voté : la décision reste ouverte après le dernier vote, la tâche planifiée la clôt', async () => {
    const d = await creer(db, { autoClose: true })
    for (const who of ACTIFS) await voter(db, who, d, { vote: who === U_M3 ? 'reject' : 'approve' })
    expect(await val(db, `select status::text as v from public.decisions where id = $1`, [d.id])).toBe('open')
    expect(await resultat(db, d)).toBeNull()
    expect(await val(db, `select public.decisions_close_due() as v`)).toBeGreaterThanOrEqual(1)
    await verifierApresCloture(d, 'auto_all_voted')
    const r = (await resultat(db, d))!
    expect([r.verdict, r.tally, r.non_voters_count]).toEqual(['adopted', { approve: 4, reject: 1, abstain: 0 }, 0])
  })

  it('aucun trigger de la participation ne clôt', async () => {
    const { rows } = await db.query<{ tgname: string }>(`
      select tgname from pg_trigger
       where tgrelid = 'public.decision_participations'::regclass and not tgisinternal order by 1`)
    // BAR-1168 : aa_band_id_immutable (G3) refuse seulement un changement de groupe.
    expect(rows.map((r) => r.tgname)).toEqual([
      'aa_band_id_immutable',
      'activity_log_capture_ins',
      'decision_participations_garde',
    ])
  })

  it('clôture automatique en échec : rien publié, compteurs intacts, journal sans texte d’erreur', async () => {
    const d = await creer(db)
    await voterTrois(d)
    await db.query(
      `update private.decision_anonymous_tallies set n = n + 5 where decision_id = $1 and answer = 'reject'`,
      [d.id],
    )
    const avant = await compteurs(db, d)
    await db.query(`update public.decisions set deadline = now() - interval '1 minute' where id = $1`, [d.id])
    const notices: string[] = []
    await db.query(`select public.decisions_close_due()`, [], { onNotice: (n) => notices.push(n.message ?? '') })
    expect(await resultat(db, d)).toBeNull()
    expect(await val(db, `select status::text as v from public.decisions where id = $1`, [d.id])).toBe('open')
    expect(await compteurs(db, d)).toEqual(avant)
    await refus(voter(db, U_ADMIN, d, { vote: 'approve' }), 'decision_deadline_passed')
    const mien = notices.filter((m) => m.includes(d.id))
    expect(mien).toEqual([`decisions_close_due : décision ${d.id} non close (échéance) : P0001 decision_anonymous_close_failed`])
    await refus(fermer(db, U_AUTEUR, d), 'decision_anonymous_tally_inconsistent')
  })
})

// ---------------------------------------------------------------------------
// Retour arrière
// ---------------------------------------------------------------------------
describe('BAR-410 : retour arrière', () => {
  it("s'arrête sans rien changer si une décision anonyme existe ; sinon revient au lot 4", async () => {
    const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
    try {
      await db.exec(SHELL)
      for (const f of AVANT_LOT5) await db.exec(read(`supabase/migrations/${f}`))
      await db.exec(MEMBRES)
      const empreinte = async () =>
        Object.fromEntries(((await db.exec(FINGERPRINT)).at(-1)!.rows as { part: string; h: string }[]).map((r) => [r.part, r.h]))
      const avant = await empreinte()
      for (const f of [...LOT5, ...APRES_LOT5]) await db.exec(read(`supabase/migrations/${f}`))
      const apres = await empreinte()
      const d = await creer(db)
      await refus(db.exec(RB_VOTE), /BAR-410 retour arrière : 1 décision\(s\) anonyme\(s\)/)
      await db.exec('rollback')
      expect(await empreinte()).toEqual(apres)
      await db.query(`delete from public.decisions where id = $1`, [d.id])
      // Migrations postérieures au lot 5 (BAR-466…) : leur retour arrière d'abord, dans l'ordre inverse.
      for (const f of [...APRES_LOT5].reverse())
        await db.exec(read(`supabase/rollback/${f.replace(/\.sql$/, '_rollback.sql')}`))
      await db.exec(RB_VOTE)
      await db.exec(RB_TYPES)
      const retour = await empreinte()
      expect({ ...retour, types: null, total: null }).toEqual({ ...avant, types: null, total: null })
      expect(await val(db, `select count(*)::int as v from pg_namespace where nspname = 'private'`)).toBe(0)
      for (const f of [...LOT5, ...APRES_LOT5]) await db.exec(read(`supabase/migrations/${f}`))
      expect(await empreinte()).toEqual(apres)
    } finally {
      await db.close()
    }
  }, 180_000)
})

// ---------------------------------------------------------------------------
// Le fichier pgTAP, exécuté sur PGlite avec le mini-pgTAP de BAR-6
// ---------------------------------------------------------------------------
const MINI_PGTAP = /-- Mini pgTAP[\s\S]*?grant execute on all functions in schema extensions to anon, authenticated;/.exec(
  read('supabase/tests/harness/bar6_prod_baseline.sql'),
)![0]
const PGTAP = read('supabase/tests/database/bar410_vote_anonyme.test.sql').replace(
  /^create extension if not exists pgtap.*$/m,
  '',
)

describe('BAR-410 : suite pgTAP sur PGlite', () => {
  it('toutes les assertions du plan passent', async () => {
    const db = await base()
    try {
      await db.exec(MINI_PGTAP)
      const res = await db.exec(PGTAP)
      const lignes = res
        .flatMap((r) => r.rows.flatMap((row) => Object.values(row)))
        .filter((v): v is string => typeof v === 'string' && /^(1\.\.|ok|not ok|FIN)/.test(v))
      const plan = Number(lignes.find((l) => l.startsWith('1..'))?.slice(3))
      expect(lignes.filter((l) => l.startsWith('not ok'))).toEqual([])
      expect(plan).toBe(31)
      expect(lignes.filter((l) => l.startsWith('ok')).length).toBe(plan)
    } finally {
      await db.close()
    }
  }, 120_000)
})
