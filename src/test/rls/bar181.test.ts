// @vitest-environment node
// Tests BAR-181 : un bulletin par membre (e-mail membre), et non par compte de
// connexion. decision_votes.voter_email est fixé par la base ; une personne n'a
// qu'un bulletin par version, quel que soit le compte ; le décompte figé compte
// les personnes. Vrai Postgres (PGlite) muni de la coquille Supabase, migrations
// rejouées dans l'ordre de la CLI ; appels sous le rôle authenticated, comme l'app.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
// BAR-1168 : jeux de données d'un seul groupe (Barely Blue) sur le schéma multi-groupe.
const UN_GROUPE = read('supabase/tests/harness/un_groupe.sql')
// BAR-1168 : sur la chaîne complète, le multi-groupe s'annule d'abord (ordre
// réaliste d'un retour arrière), avant celui d'une migration plus ancienne.
const ROLLBACK_MULTI_GROUPE = read('supabase/rollback/20261230120000_multi_groupe_base_rollback.sql')
const MIGRATION = '20261212120000_decisions_bulletin_par_membre.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const AVANT = MIGRATIONS.slice(0, MIGRATIONS.indexOf(MIGRATION))
const APRES = MIGRATIONS.slice(MIGRATIONS.indexOf(MIGRATION) + 1)
const ROLLBACK = read('supabase/rollback/20261212120000_decisions_bulletin_par_membre_rollback.sql')
// BAR-185 : la vue decision_current_votes lit voter_email ; son retour arrière passe avant.
const ROLLBACK_185 = read('supabase/rollback/20261212160000_decisions_votant_par_email_rollback.sql')

const uid = (n: number) => `00000000-0000-0000-0000-000000181${String(n).padStart(3, '0')}`
const U_A = uid(1)
const U_B = uid(2)
const U_C = uid(3)
const U_A2 = uid(4) // second compte de A (même e-mail membre)

const MEMBRES = `
  insert into public.app_users (email, name, role, is_active) values
    ('a@bar181.test','A','member',true),
    ('b@bar181.test','B','member',true),
    ('c@bar181.test','C','member',true);
  insert into auth.users (id, email, email_confirmed_at) values
    ('${U_A}','a@bar181.test',now()),
    ('${U_B}','b@bar181.test',now()),
    ('${U_C}','c@bar181.test',now());`

async function as<T>(db: PGlite, who: string, fn: () => Promise<T>) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify({ sub: who, role: 'authenticated' }),
  ])
  await db.exec('set role authenticated')
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
    await db.query(`select set_config('request.jwt.claims', '{}', false)`)
  }
}

const val = async <T,>(db: PGlite, sql: string, params: unknown[] = []) =>
  ((await db.query<{ v: T }>(sql, params)).rows[0]?.v ?? null) as T | null

let db: PGlite | null = null
afterEach(async () => {
  await db?.close()
  db = null
})

async function base(opts: { avantSeed?: string } = {}) {
  const d = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await d.exec(SHELL)
  for (const f of AVANT) await d.exec(read(`supabase/migrations/${f}`))
  await d.exec(MEMBRES)
  if (opts.avantSeed) await d.exec(opts.avantSeed)
  await d.exec(read(`supabase/migrations/${MIGRATION}`))
  for (const f of APRES) await d.exec(read(`supabase/migrations/${f}`))
  await d.exec(UN_GROUPE)
  db = d
  return d
}

interface Creee {
  id: string
  v: string
  o: string[]
}

async function creer(
  d: PGlite,
  system: 'approve_reject' | 'choice' = 'approve_reject',
  opts: { auto?: boolean } = {},
): Promise<Creee> {
  const options = system === 'choice' ? [{ label: 'X' }, { label: 'Y' }] : undefined
  const versions = JSON.stringify([{ title: 'V1', ...(options ? { options } : {}) }])
  const id = await as(d, U_B, () =>
    val<string>(
      d,
      `select (public.create_decision(p_title => 'D', p_subject => $1::public.decision_subject,
               p_versions => $2::jsonb, p_vote_system => $3::public.decision_vote_system,
               p_auto_close_when_all_voted => $4)).id as v`,
      [system === 'choice' ? 'options' : 'question', versions, system, opts.auto ?? true],
    ),
  )
  const v = await val<string>(
    d,
    `select id as v from public.decision_versions where decision_id = $1 order by version_number desc limit 1`,
    [id],
  )
  const o = (
    await d.query<{ id: string }>(`select id from public.decision_options where version_id = $1 order by position`, [v])
  ).rows.map((r) => r.id)
  return { id: id!, v: v!, o }
}

const voter = (d: PGlite, who: string, x: Creee, vote: 'approve' | 'reject' | 'abstain') =>
  as(d, who, () => d.query(`select public.cast_decision_vote($1, $2::public.decision_vote_value, $3)`, [x.id, vote, x.v]))

const bulletin = (d: PGlite, who: string, x: Creee, choice: unknown) =>
  as(d, who, () => d.query(`select public.cast_decision_ballot($1, $2, $3::jsonb)`, [x.id, x.v, JSON.stringify(choice)]))

// Changement de compte : A change l'e-mail de son compte (l'identité est
// retirée par handle_new_auth_user), puis crée un nouveau compte sur a@ (nouvelle
// identité, membre actif).
async function changerDeCompte(d: PGlite) {
  await d.exec(`update auth.users set email = 'autre@bar181.test' where id = '${U_A}'`)
  await d.exec(`insert into auth.users (id, email, email_confirmed_at) values ('${U_A2}','a@bar181.test',now())`)
  expect(
    await val<string>(d, `select string_agg(auth_uid::text, ',') as v from public.app_user_identities where email = 'a@bar181.test'`),
  ).toBe(U_A2)
}

const resultat = (d: PGlite, x: Creee) =>
  d
    .query<{
      tally: Record<string, unknown>
      voters_count: number
      active_members_count: number
      non_voters_count: number
      close_reason: string
      verdict: string
    }>(
      `select tally, voters_count, active_members_count, non_voters_count, close_reason::text, verdict::text
         from public.decision_results where decision_id = $1`,
      [x.id],
    )
    .then((r) => r.rows[0] ?? null)

const lignes = (d: PGlite, x: Creee) =>
  d
    .query<{ user_id: string; voter_email: string | null; vote: string | null; choice: unknown }>(
      `select user_id::text, voter_email, vote::text, choice from public.decision_votes where version_id = $1 order by voter_email`,
      [x.v],
    )
    .then((r) => r.rows)

describe('BAR-181 : un bulletin par membre', () => {
  it('A change de compte de connexion en cours de vote : un seul bulletin ; Pour 1, Contre 2, 3 votants', async () => {
    const d = await base()
    const x = await creer(d)
    // 1. B vote Contre, A (uidA) vote Pour.
    await voter(d, U_B, x, 'reject')
    await voter(d, U_A, x, 'approve')
    // 2-3. A change de compte.
    await changerDeCompte(d)
    // L'ancien compte n'est plus membre : il ne vote plus.
    await expect(voter(d, U_A, x, 'reject')).rejects.toThrow(/decision_vote_not_member|row-level security/)
    // 4. uidA2 vote Pour : remplace le bulletin de la même personne.
    await voter(d, U_A2, x, 'approve')
    const l = await lignes(d, x)
    expect(l.filter((r) => r.voter_email === 'a@bar181.test')).toEqual([
      { user_id: U_A2, voter_email: 'a@bar181.test', vote: 'approve', choice: null },
    ])
    expect(l).toHaveLength(2)
    expect(await val(d, `select status::text as v from public.decisions where id = $1`, [x.id])).toBe('open')
    // 5. C vote Contre : clôture « tous ont voté ».
    await voter(d, U_C, x, 'reject')
    const r = await resultat(d, x)
    expect(r).toMatchObject({
      tally: { approve: 1, reject: 2, abstain: 0 },
      voters_count: 3,
      active_members_count: 3,
      non_voters_count: 0,
      close_reason: 'auto_all_voted',
      verdict: 'rejected',
    })
  }, 120_000)

  it('le nouveau compte change le vote de la personne (Contre) : un seul bulletin, qui compte', async () => {
    const d = await base()
    const x = await creer(d, 'approve_reject', { auto: false })
    await voter(d, U_A, x, 'approve')
    await changerDeCompte(d)
    await voter(d, U_A2, x, 'reject')
    expect((await lignes(d, x)).map((r) => [r.user_id, r.vote])).toEqual([[U_A2, 'reject']])
    // Ensuite, retour au premier avis : toujours un seul bulletin.
    await voter(d, U_A2, x, 'approve')
    expect((await lignes(d, x)).map((r) => [r.user_id, r.vote])).toEqual([[U_A2, 'approve']])
  }, 120_000)

  it('le bulletin d’un ancien compte de A compte pour A sans revote (tous ont voté, aucun non-votant)', async () => {
    const d = await base()
    const x = await creer(d)
    await voter(d, U_B, x, 'reject')
    await voter(d, U_A, x, 'approve')
    await changerDeCompte(d)
    await voter(d, U_C, x, 'reject')
    expect(await resultat(d, x)).toMatchObject({
      tally: { approve: 1, reject: 2, abstain: 0 },
      voters_count: 3,
      non_voters_count: 0,
      close_reason: 'auto_all_voted',
    })
  }, 120_000)

  it('Choisir : le bulletin du nouveau compte remplace celui de l’ancien ; décompte par personne', async () => {
    const d = await base()
    const x = await creer(d, 'choice')
    await bulletin(d, U_B, x, { options: [x.o[1]] })
    await bulletin(d, U_A, x, { options: [x.o[0]] })
    await changerDeCompte(d)
    await bulletin(d, U_A2, x, { options: [x.o[0]] })
    await bulletin(d, U_C, x, { options: [x.o[1]] })
    const r = await resultat(d, x)
    expect(r?.voters_count).toBe(3)
    expect(r?.verdict).toBe('selected')
    const opts = (r?.tally as { options: Array<{ option_id: string; votes: number }>; voters: number })
    expect(opts.voters).toBe(3)
    expect(opts.options.map((o) => o.votes)).toEqual([1, 2])
  }, 120_000)

  it('le nouveau compte peut retirer le bulletin déposé par l’ancien compte de la même personne', async () => {
    const d = await base()
    const x = await creer(d, 'approve_reject', { auto: false })
    await voter(d, U_A, x, 'approve')
    await changerDeCompte(d)
    expect(
      await as(d, U_A2, () => val<boolean>(d, `select public.retract_decision_vote($1, $2) as v`, [x.id, x.v])),
    ).toBe(true)
    expect(await lignes(d, x)).toEqual([])
  }, 120_000)
})

describe('BAR-181 : voter_email fixé par la base, droits inchangés entre membres', () => {
  it('voter_email fourni par le client est ignoré (insertion et modification)', async () => {
    const d = await base()
    const x = await creer(d, 'approve_reject', { auto: false })
    await as(d, U_A, () =>
      d.query(
        `insert into public.decision_votes (decision_id, version_id, user_id, vote, voter_email)
         values ($1, $2, auth.uid(), 'approve', 'b@bar181.test')`,
        [x.id, x.v],
      ),
    )
    await as(d, U_A, () =>
      d.query(`update public.decision_votes set voter_email = 'c@bar181.test' where version_id = $1`, [x.v]),
    )
    expect((await lignes(d, x)).map((r) => r.voter_email)).toEqual(['a@bar181.test'])
    // B peut donc voter : son bulletin n'est pas « pris » par A.
    await voter(d, U_B, x, 'reject')
    expect((await lignes(d, x)).map((r) => [r.voter_email, r.vote])).toEqual([
      ['a@bar181.test', 'approve'],
      ['b@bar181.test', 'reject'],
    ])
  }, 120_000)

  it('un membre ne modifie, ne s’approprie ni ne retire le bulletin d’un autre', async () => {
    const d = await base()
    const x = await creer(d, 'approve_reject', { auto: false })
    await voter(d, U_A, x, 'approve')
    const n = (sql: string) => as(d, U_B, async () => (await d.query(sql, [x.v])).affectedRows ?? 0)
    expect(await n(`update public.decision_votes set vote = 'reject' where version_id = $1`)).toBe(0)
    expect(await n(`update public.decision_votes set user_id = auth.uid() where version_id = $1`)).toBe(0)
    expect(await n(`delete from public.decision_votes where version_id = $1`)).toBe(0)
    expect(await as(d, U_B, () => val<boolean>(d, `select public.retract_decision_vote($1, $2) as v`, [x.id, x.v]))).toBe(
      false,
    )
    // Insertion au nom de A : RLS.
    await expect(
      as(d, U_B, () =>
        d.query(`insert into public.decision_votes (decision_id, version_id, user_id, vote) values ($1, $2, $3, 'reject')`, [
          x.id,
          x.v,
          U_A,
        ]),
      ),
    ).rejects.toThrow(/row-level security/)
    expect((await lignes(d, x)).map((r) => [r.user_id, r.vote])).toEqual([[U_A, 'approve']])
  }, 120_000)

  it('même hors API, l’auteur d’un bulletin ne passe pas à une autre personne', async () => {
    const d = await base()
    const x = await creer(d, 'approve_reject', { auto: false })
    await voter(d, U_A, x, 'approve')
    await expect(
      d.query(`update public.decision_votes set user_id = $1 where version_id = $2`, [U_B, x.v]),
    ).rejects.toThrow(/decision_vote_immutable/)
    // Bulletin sans personne (ancien membre) : son auteur ne change pas non plus.
    await d.exec(`delete from public.app_user_identities where auth_uid = '${U_A}'`)
    await d.exec(`alter table public.decision_votes disable trigger decision_votes_votant`)
    await d.query(`update public.decision_votes set voter_email = null where version_id = $1`, [x.v])
    await d.exec(`alter table public.decision_votes enable trigger decision_votes_votant`)
    await expect(
      d.query(`update public.decision_votes set user_id = $1 where version_id = $2`, [U_C, x.v]),
    ).rejects.toThrow(/decision_vote_immutable/)
  }, 120_000)
})

describe('BAR-181 : reprise et retour arrière', () => {
  const SEED = `
    insert into auth.users (id, email, email_confirmed_at) values ('${uid(9)}','parti@ailleurs.test',now());
    insert into public.decisions (id, title, template_type, status, created_by)
      values ('00000000-0000-0000-0000-000000181d01','Close','reel','closed','${U_B}');
    insert into public.decision_versions (id, decision_id, version_number, title)
      values ('00000000-0000-0000-0000-000000181e01','00000000-0000-0000-0000-000000181d01',1,'V1');
    alter table public.decision_votes disable trigger decision_votes_ouverts;
    alter table public.decision_votes disable trigger decision_votes_cloture_auto;
    insert into public.decision_votes (decision_id, version_id, user_id, vote) values
      ('00000000-0000-0000-0000-000000181d01','00000000-0000-0000-0000-000000181e01','${U_A}','approve'),
      ('00000000-0000-0000-0000-000000181d01','00000000-0000-0000-0000-000000181e01','${U_B}','reject'),
      ('00000000-0000-0000-0000-000000181d01','00000000-0000-0000-0000-000000181e01','${uid(9)}','approve');
    alter table public.decision_votes enable trigger decision_votes_ouverts;
    alter table public.decision_votes enable trigger decision_votes_cloture_auto;`

  it('remplit voter_email via les identités ; null pour un compte sans identité ; sans toucher updated_at', async () => {
    const d = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
    db = d
    await d.exec(SHELL)
    for (const f of AVANT) await d.exec(read(`supabase/migrations/${f}`))
    await d.exec(MEMBRES)
    await d.exec(SEED)
    const avant = (await d.query(`select max(updated_at)::text as v from public.decision_votes`)).rows[0]
    await d.exec(read(`supabase/migrations/${MIGRATION}`))
    const rows = (
      await d.query<{ user_id: string; voter_email: string | null }>(
        `select user_id::text, voter_email from public.decision_votes order by user_id`,
      )
    ).rows
    expect(rows).toEqual([
      { user_id: U_A, voter_email: 'a@bar181.test' },
      { user_id: U_B, voter_email: 'b@bar181.test' },
      { user_id: uid(9), voter_email: null },
    ])
    expect((await d.query(`select max(updated_at)::text as v from public.decision_votes`)).rows[0]).toEqual(avant)
  }, 120_000)

  it('retour arrière puis ré-application : sans erreur, bulletins conservés', async () => {
    const d = await base({ avantSeed: SEED })
    const x = await creer(d, 'approve_reject', { auto: false })
    await voter(d, U_A, x, 'approve')
    await d.exec(ROLLBACK_MULTI_GROUPE)
    // Les retours arrière s'appliquent du plus récent au plus ancien : la policy de
    // lecture du lot 6 (BAR-877, L6-9) dépend de voter_email.
    await d.exec(read('supabase/rollback/20261225020100_decisions_lot6_nominatif_rollback.sql'))
    await d.exec(ROLLBACK_185)
    await d.exec(ROLLBACK)
    expect(
      await val<number>(
        d,
        `select count(*)::int as v from information_schema.columns where table_name = 'decision_votes' and column_name = 'voter_email'`,
      ),
    ).toBe(0)
    expect(await val<number>(d, `select count(*)::int as v from public.decision_votes`)).toBe(4)
    // Lot 3 tel qu'avant : vote par compte.
    await voter(d, U_A, x, 'reject')
    await d.exec(read(`supabase/migrations/${MIGRATION}`))
    expect(await val<string>(d, `select voter_email as v from public.decision_votes where version_id = $1`, [x.v])).toBe(
      'a@bar181.test',
    )
  }, 120_000)
})
