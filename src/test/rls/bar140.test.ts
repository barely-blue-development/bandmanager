// @vitest-environment node
// Tests BAR-140 : moteur de vote des décisions (lot 2), côté base.
// Vrai Postgres (PGlite) muni de la coquille Supabase ; on rejoue
// supabase/migrations/ dans l'ordre de la CLI. Scénarios à plusieurs
// utilisateurs (créateur, admin, membres, ancien membre) sous le rôle
// authenticated, comme les appels de l'app.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
const FICHIER = '20261211120000_decisions_moteur_vote.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const AVANT = MIGRATIONS.slice(0, MIGRATIONS.indexOf(FICHIER))
// BAR-213 : la reprise des publications (lot 4) convertit les Story / Post / Reel
// ouverts du jeu ci-dessous ; elle a ses propres tests (bar213.test.ts). Ici, on
// vérifie l'état laissé par le lot 2 : elle n'est ni rejouée ni retirée.
const REPRISE_LOT4 = '20261212200200_decisions_lot4_reprise_publications.sql'
// BAR-1168 : le multi-groupe (20261230120000) rattache toutes les tables, dont
// decision_reprise_publications_lot4, que crée la reprise écartée ci-dessus. La
// chaîne s'arrête donc avant lui : ce fichier vérifie le moteur de vote d'un seul
// groupe ; le multi-groupe a ses propres tests (bar1169_etancheite, bar1168).
const MULTI_GROUPE = '20261230120000'
const APRES = MIGRATIONS.slice(MIGRATIONS.indexOf(FICHIER) + 1).filter(
  (f) => f !== REPRISE_LOT4 && f.split('_')[0] < MULTI_GROUPE,
)
const MIGRATION = read(`supabase/migrations/${FICHIER}`)
const ROLLBACK = read('supabase/rollback/20261211120000_decisions_moteur_vote_rollback.sql')
// BAR-168 : les migrations postérieures (lot 3) se retirent d'abord, dans l'ordre inverse.
const ROLLBACKS_APRES = APRES.slice()
  .reverse()
  .map((f) => read(`supabase/rollback/${f.replace(/\.sql$/, '_rollback.sql')}`))
const CRON = read('supabase/ops/decisions_cloture_auto_cron.sql')
const CRON_ROLLBACK = read('supabase/ops/decisions_cloture_auto_cron_rollback.sql')

const uid = (n: number) => `00000000-0000-0000-0000-000000140${String(n).padStart(3, '0')}`
const U_CREATEUR = uid(1)
const U_ADMIN = uid(2)
const U_M1 = uid(3)
const U_M2 = uid(4)
const U_ANCIEN = uid(5) // ancien membre (is_active = false)

const MEMBRES = `
  insert into public.app_users (email, name, role, is_active) values
    ('createur@bar140.test','Créateur','member',true),
    ('admin@bar140.test','Admin','admin',true),
    ('m1@bar140.test','M1','member',true),
    ('m2@bar140.test','M2','member',true),
    ('ancien@bar140.test','Ancien','member',false);
  insert into auth.users (id, email, email_confirmed_at) values
    ('${U_CREATEUR}','createur@bar140.test',now()),
    ('${U_ADMIN}','admin@bar140.test',now()),
    ('${U_M1}','m1@bar140.test',now()),
    ('${U_M2}','m2@bar140.test',now()),
    ('${U_ANCIEN}','ancien@bar140.test',now());
  insert into public.app_user_identities (auth_uid, email) values
    ('${U_CREATEUR}','createur@bar140.test'),
    ('${U_ADMIN}','admin@bar140.test'),
    ('${U_M1}','m1@bar140.test'),
    ('${U_M2}','m2@bar140.test'),
    ('${U_ANCIEN}','ancien@bar140.test')
  on conflict (auth_uid) do nothing;`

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

async function base(seed = '') {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of AVANT) await db.exec(read(`supabase/migrations/${f}`))
  await db.exec(MEMBRES)
  if (seed) await db.exec(seed)
  await db.exec(MIGRATION)
  for (const f of APRES) await db.exec(read(`supabase/migrations/${f}`))
  return db
}

// Crée une décision par la RPC (sous l'identité du créateur), renvoie son id
// et l'id de sa version 1.
async function creer(
  db: PGlite,
  opts: { auto?: boolean; deadline?: string | null; who?: string; versions?: number } = {},
) {
  const versions = JSON.stringify(Array.from({ length: opts.versions ?? 1 }, (_, i) => ({ title: `V${i + 1}` })))
  return as(db, opts.who ?? U_CREATEUR, async () => {
    const id = await val<string>(
      db,
      `select (public.create_decision(p_title => 'D', p_subject => 'question', p_versions => $1::jsonb,
               p_deadline => $2::timestamptz, p_auto_close_when_all_voted => $3)).id as v`,
      [versions, opts.deadline ?? null, opts.auto ?? true],
    )
    const v1 = await val<string>(
      db,
      `select id as v from public.decision_versions where decision_id = $1 order by version_number desc limit 1`,
      [id],
    )
    return { id: id!, v: v1! }
  })
}

// Dernière version d'une décision (lue hors API, comme l'écran l'affiche).
const derniere = (db: PGlite, d: string) =>
  val<string>(db, `select id as v from public.decision_versions where decision_id = $1 order by version_number desc limit 1`, [d])

// Vote comme l'écran : sur la version affichée. Sans `version`, la dernière ;
// `null` envoie explicitement une version absente.
const voter = async (db: PGlite, who: string, d: string, vote: string, version?: string | null) => {
  const v = version === undefined ? await derniere(db, d) : version
  return as(db, who, () => db.query(`select public.cast_decision_vote($1, $2::public.decision_vote_value, $3)`, [d, vote, v]))
}

const cloturer = (db: PGlite, who: string, d: string) =>
  as(db, who, async () => (await db.query<Record<string, unknown>>(`select * from public.close_decision($1)`, [d])).rows[0])

const resultat = async (db: PGlite, d: string) =>
  (await db.query<Record<string, unknown>>(`select * from public.decision_results where decision_id = $1`, [d])).rows[0]

const statut = (db: PGlite, d: string) => val<string>(db, `select status::text as v from public.decisions where id = $1`, [d])

// ---------------------------------------------------------------------------
// Reprise des données existantes
// ---------------------------------------------------------------------------
const D = (n: number) => `00000000-0000-0000-0000-0000001400${String(n).padStart(2, '0')}`
const V = (n: number) => `00000000-0000-0000-0000-0000001401${String(n).padStart(2, '0')}`

// Jeu représentatif, posé avec les règles du lot 0 :
//  D1 story ouverte, 2 versions, un vote sur v1 et un vote sur v2
//  D2 binary close, 2 pour / 1 contre                         -> adopté
//  D3 date close, 1 pour / 1 contre / 1 abstention            -> rejeté (égalité)
//  D4 google_drive close, aucun vote                          -> rejeté (zéro vote)
//  D5 google_drive ouverte, sans version                      -> version 1 créée
//  D6 reel close, vote détaché par BAR-124 (version_id null)  -> rattaché, compté
//  D7 post ouverte, échéance passée                           -> reste ouverte (cron)
const SEED_REPRISE = `
  insert into public.decisions (id, title, template_type, status, created_by, deadline) values
    ('${D(1)}','D1','story','open','${U_CREATEUR}',null),
    ('${D(2)}','D2','binary','open','${U_CREATEUR}',null),
    ('${D(3)}','D3','date','open','${U_CREATEUR}',null),
    ('${D(4)}','D4','google_drive','open','${U_CREATEUR}',null),
    ('${D(5)}','D5','google_drive','open','${U_CREATEUR}',null),
    ('${D(6)}','D6','reel','open','${U_CREATEUR}',null),
    ('${D(7)}','D7','post','open','${U_CREATEUR}',now() + interval '1 day');
  insert into public.decision_versions (id, decision_id, version_number, title, created_by) values
    ('${V(11)}','${D(1)}',1,'D1v1','${U_CREATEUR}'),
    ('${V(12)}','${D(1)}',2,'D1v2','${U_CREATEUR}'),
    ('${V(21)}','${D(2)}',1,'D2v1','${U_CREATEUR}'),
    ('${V(31)}','${D(3)}',1,'D3v1','${U_CREATEUR}'),
    ('${V(41)}','${D(4)}',1,'D4v1','${U_CREATEUR}'),
    ('${V(61)}','${D(6)}',1,'D6v1','${U_CREATEUR}'),
    ('${V(71)}','${D(7)}',1,'D7v1','${U_CREATEUR}');
  insert into public.decision_votes (decision_id, version_id, user_id, vote) values
    ('${D(1)}','${V(11)}','${U_M1}','approve'),
    ('${D(1)}','${V(12)}','${U_M2}','reject'),
    ('${D(2)}','${V(21)}','${U_M1}','approve'),
    ('${D(2)}','${V(21)}','${U_M2}','approve'),
    ('${D(2)}','${V(21)}','${U_ADMIN}','reject'),
    ('${D(3)}','${V(31)}','${U_M1}','approve'),
    ('${D(3)}','${V(31)}','${U_M2}','reject'),
    ('${D(3)}','${V(31)}','${U_ADMIN}','abstain'),
    ('${D(6)}',null,'${U_M1}','approve'),
    ('${D(7)}','${V(71)}','${U_M1}','approve');
  alter table public.decisions disable trigger decisions_updated_at;
  update public.decisions set status = 'closed', updated_at = '2026-11-01T10:00:00Z'
   where id in ('${D(2)}','${D(3)}','${D(4)}','${D(6)}');
  alter table public.decisions enable trigger decisions_updated_at;
  update public.decisions set deadline = now() - interval '1 hour' where id = '${D(7)}';`

const COMPTES = `select (select count(*) from public.decisions)::int as decisions,
                        (select count(*) from public.decision_votes)::int as votes,
                        (select count(*) from public.decisions where status = 'closed')::int as closes`

describe('BAR-140 : reprise des décisions existantes', () => {
  let db: PGlite
  let avant: Record<string, number>
  beforeAll(async () => {
    db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
    await db.exec(SHELL)
    for (const f of AVANT) await db.exec(read(`supabase/migrations/${f}`))
    await db.exec(MEMBRES)
    await db.exec(SEED_REPRISE)
    avant = (await db.query<Record<string, number>>(COMPTES)).rows[0]
    await db.exec(MIGRATION)
    for (const f of APRES) await db.exec(read(`supabase/migrations/${f}`))
  }, 120_000)
  afterAll(() => db.close())

  it('aucune perte : mêmes nombres de décisions, de votes et de décisions closes', async () => {
    expect((await db.query<Record<string, number>>(COMPTES)).rows[0]).toEqual(avant)
    expect(avant).toEqual({ decisions: 7, votes: 10, closes: 4 })
  })

  it('sujet déduit de template_type, système actuel, nominatif, clôture auto activée', async () => {
    const r = await db.query(
      `select title, subject::text, vote_system::text, privacy::text, auto_close_when_all_voted
         from public.decisions order by title`,
    )
    expect(r.rows.map((x) => Object.values(x as object))).toEqual([
      ['D1', 'social_post', 'approve_reject', 'nominative', true],
      ['D2', 'question', 'approve_reject', 'nominative', true],
      ['D3', 'date', 'approve_reject', 'nominative', true],
      ['D4', 'document', 'approve_reject', 'nominative', true],
      ['D5', 'document', 'approve_reject', 'nominative', true],
      ['D6', 'social_post', 'approve_reject', 'nominative', true],
      ['D7', 'social_post', 'approve_reject', 'nominative', true],
    ])
  })

  it('une décision sans version reçoit une version 1 ; chaque vote est rattaché à la dernière version', async () => {
    expect(
      await val(db, `select count(*)::int as v from public.decision_versions where decision_id = $1`, [D(5)]),
    ).toBe(1)
    const r = await db.query<{ decision_id: string; version_id: string }>(
      `select vo.decision_id, vo.version_id from public.decision_votes vo order by 1, 2`,
    )
    for (const row of r.rows) {
      expect(row.version_id).toBe(
        await val(db, `select public.decision_latest_version_id($1) as v`, [row.decision_id]),
      )
    }
    expect(r.rows.filter((x) => x.decision_id === D(1)).map((x) => x.version_id)).toEqual([V(12), V(12)])
  })

  it('décisions closes : résultat calculé et figé (adopté, égalité = rejet, zéro vote = rejet)', async () => {
    const r = await db.query<Record<string, unknown>>(
      `select decision_id, verdict::text, tally, voters_count, active_members_count, non_voters_count, version_number,
              close_reason::text, closed_by, closed_at, migrated
         from public.decision_results order by decision_id`,
    )
    const closedAt = new Date('2026-11-01T10:00:00Z')
    expect(r.rows).toEqual([
      { decision_id: D(2), verdict: 'adopted', tally: { approve: 2, reject: 1, abstain: 0 }, voters_count: 3,
        active_members_count: 4, non_voters_count: 1, version_number: 1, close_reason: 'manual', closed_by: null, closed_at: closedAt, migrated: true },
      { decision_id: D(3), verdict: 'rejected', tally: { approve: 1, reject: 1, abstain: 1 }, voters_count: 3,
        active_members_count: 4, non_voters_count: 1, version_number: 1, close_reason: 'manual', closed_by: null, closed_at: closedAt, migrated: true },
      { decision_id: D(4), verdict: 'rejected', tally: { approve: 0, reject: 0, abstain: 0 }, voters_count: 0,
        active_members_count: 4, non_voters_count: 4, version_number: 1, close_reason: 'manual', closed_by: null, closed_at: closedAt, migrated: true },
      { decision_id: D(6), verdict: 'adopted', tally: { approve: 1, reject: 0, abstain: 0 }, voters_count: 1,
        active_members_count: 4, non_voters_count: 3, version_number: 1, close_reason: 'manual', closed_by: null, closed_at: closedAt, migrated: true },
    ])
  })

  it('une décision ouverte à échéance passée reste ouverte jusqu’au passage de la clôture automatique', async () => {
    expect(await statut(db, D(7))).toBe('open')
    expect(await val(db, `select public.decisions_close_due() as v`)).toBe(1)
    const r = await resultat(db, D(7))
    expect(r).toMatchObject({ close_reason: 'auto_deadline', verdict: 'adopted', migrated: false })
  })
})

// ---------------------------------------------------------------------------
// Moteur : verdict, versions, clôtures, droits
// ---------------------------------------------------------------------------
describe('BAR-140 : verdict calculé par le serveur', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('adopté si Pour > Contre (abstentions comptées, hors comparaison)', async () => {
    const d = await creer(db)
    await voter(db, U_M1, d.id, 'approve')
    await voter(db, U_M2, d.id, 'abstain')
    const r = await cloturer(db, U_CREATEUR, d.id)
    expect(r).toMatchObject({
      verdict: 'adopted',
      tally: { approve: 1, reject: 0, abstain: 1 },
      voters_count: 2,
      active_members_count: 4,
      non_voters_count: 2,
      version_number: 1,
      version_id: d.v,
      close_reason: 'manual',
      closed_by: U_CREATEUR,
      migrated: false,
    })
    expect(await statut(db, d.id)).toBe('closed')
  })

  it('rejeté si Contre > Pour', async () => {
    const d = await creer(db)
    await voter(db, U_M1, d.id, 'approve')
    await voter(db, U_M2, d.id, 'reject')
    await voter(db, U_ADMIN, d.id, 'reject')
    expect(await cloturer(db, U_CREATEUR, d.id)).toMatchObject({
      verdict: 'rejected',
      tally: { approve: 1, reject: 2, abstain: 0 },
    })
  })

  it('égalité Pour / Contre = rejet', async () => {
    const d = await creer(db)
    await voter(db, U_M1, d.id, 'approve')
    await voter(db, U_M2, d.id, 'reject')
    await voter(db, U_ADMIN, d.id, 'abstain')
    expect(await cloturer(db, U_CREATEUR, d.id)).toMatchObject({
      verdict: 'rejected',
      tally: { approve: 1, reject: 1, abstain: 1 },
    })
  })

  it('zéro vote exprimé = rejet (abstentions seules ou aucun vote)', async () => {
    const vide = await creer(db)
    expect(await cloturer(db, U_CREATEUR, vide.id)).toMatchObject({
      verdict: 'rejected',
      tally: { approve: 0, reject: 0, abstain: 0 },
      voters_count: 0,
    })
    const abst = await creer(db)
    await voter(db, U_M1, abst.id, 'abstain')
    expect(await cloturer(db, U_CREATEUR, abst.id)).toMatchObject({ verdict: 'rejected', voters_count: 1 })
  })
})

describe('BAR-140 : votes rattachés à une version, remise à zéro', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('une nouvelle version remet les votes à zéro ; l’historique reste, figé', async () => {
    const d = await creer(db)
    await voter(db, U_M1, d.id, 'approve')
    await voter(db, U_M2, d.id, 'approve')
    const v2 = await as(db, U_CREATEUR, () =>
      val<string>(db, `select (public.add_decision_version($1, '{"title":"V2"}')).id as v`, [d.id]),
    )
    // Votes qui comptent : aucun.
    expect(
      await as(db, U_M1, () =>
        val(db, `select count(*)::int as v from public.decision_current_votes where decision_id = $1`, [d.id]),
      ),
    ).toBe(0)
    // Historique : toujours lisible (affichage « vous aviez voté Pour sur la v1 »).
    expect(
      await as(db, U_M1, () =>
        val(db, `select vote::text as v from public.decision_votes where version_id = $1 and user_id = $2`, [d.v, U_M1]),
      ),
    ).toBe('approve')

    // Ancienne version : ni vote, ni modification, ni retrait.
    await expect(voter(db, U_M1, d.id, 'reject', d.v)).rejects.toThrow('decision_version_outdated')
    await as(db, U_M1, async () => {
      await expect(
        db.query(`update public.decision_votes set vote = 'reject' where version_id = $1 and user_id = $2`, [d.v, U_M1]),
      ).rejects.toThrow('decision_version_outdated')
      await expect(
        db.query(`delete from public.decision_votes where version_id = $1 and user_id = $2`, [d.v, U_M1]),
      ).rejects.toThrow('decision_version_outdated')
      await expect(db.query(`select public.retract_decision_vote($1, $2)`, [d.id, d.v])).rejects.toThrow(
        'decision_version_outdated',
      )
      // Déplacer un vote d'une version à l'autre est refusé.
      await expect(
        db.query(`update public.decision_votes set version_id = $1 where version_id = $2 and user_id = $3`, [v2, d.v, U_M1]),
      ).rejects.toThrow('decision_vote_immutable')
    })

    // Vote sur la v2, changement puis retrait.
    await voter(db, U_M1, d.id, 'reject', v2)
    await voter(db, U_M1, d.id, 'approve', v2)
    expect(
      await val(db, `select count(*)::int as v from public.decision_votes where decision_id = $1 and user_id = $2`, [
        d.id,
        U_M1,
      ]),
    ).toBe(2)
    expect(await as(db, U_M1, () => val(db, `select public.retract_decision_vote($1, $2) as v`, [d.id, v2]))).toBe(true)
    await voter(db, U_M2, d.id, 'reject')

    // Le résultat ne compte que la dernière version.
    expect(await cloturer(db, U_CREATEUR, d.id)).toMatchObject({
      version_id: v2,
      version_number: 2,
      tally: { approve: 0, reject: 1, abstain: 0 },
      verdict: 'rejected',
    })
  })

  it('un membre ne vote que pour lui ; un ancien membre ne vote pas', async () => {
    const d = await creer(db)
    await as(db, U_M1, async () => {
      await expect(
        db.query(`insert into public.decision_votes (decision_id, version_id, user_id, vote) values ($1, $2, $3, 'approve')`, [
          d.id,
          d.v,
          U_M2,
        ]),
      ).rejects.toThrow(/row-level security/)
    })
    await expect(voter(db, U_ANCIEN, d.id, 'approve')).rejects.toThrow('decision_vote_not_member')
  })

  it('choice est refusé pour le système approve_reject', async () => {
    const d = await creer(db)
    await as(db, U_M1, async () => {
      await expect(
        db.query(`select public.cast_decision_vote($1, 'approve', $2, '{"score": 3}'::jsonb)`, [d.id, d.v]),
      ).rejects.toThrow('decision_choice_invalid')
    })
  })
})

describe('BAR-140 : clôture automatique', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('tous les membres actifs ont voté sur la dernière version : clôture immédiate (all_voted)', async () => {
    const d = await creer(db)
    for (const u of [U_CREATEUR, U_ADMIN, U_M1]) await voter(db, u, d.id, 'approve')
    expect(await statut(db, d.id)).toBe('open')
    await voter(db, U_M2, d.id, 'reject')
    expect(await statut(db, d.id)).toBe('closed')
    expect(await resultat(db, d.id)).toMatchObject({
      close_reason: 'auto_all_voted',
      closed_by: null,
      verdict: 'adopted',
      tally: { approve: 3, reject: 1, abstain: 0 },
      voters_count: 4,
      active_members_count: 4,
    })
  })

  it('les votes d’une ancienne version ne comptent pas pour « tout le monde a voté »', async () => {
    const d = await creer(db)
    for (const u of [U_CREATEUR, U_ADMIN, U_M1]) await voter(db, u, d.id, 'approve')
    await as(db, U_CREATEUR, () => db.query(`select public.add_decision_version($1, '{"title":"V2"}')`, [d.id]))
    await voter(db, U_M2, d.id, 'approve')
    expect(await statut(db, d.id)).toBe('open')
  })

  it('désactivée par réglage : la décision reste ouverte', async () => {
    const d = await creer(db, { auto: false })
    for (const u of [U_CREATEUR, U_ADMIN, U_M1, U_M2]) await voter(db, u, d.id, 'approve')
    expect(await statut(db, d.id)).toBe('open')
    expect(await val(db, `select public.decisions_close_due() as v`)).toBe(0)
    expect(await statut(db, d.id)).toBe('open')
  })

  it('un membre actif jamais connecté (sans identité) n’a pas voté : pas de clôture', async () => {
    const tmp = await base(`insert into public.app_users (email, name, role, is_active) values ('nouveau@bar140.test','Nouveau','member',true);`)
    try {
      const d = await creer(tmp)
      for (const u of [U_CREATEUR, U_ADMIN, U_M1, U_M2]) await voter(tmp, u, d.id, 'approve')
      expect(await statut(tmp, d.id)).toBe('open')
    } finally {
      await tmp.close()
    }
  }, 120_000)

  it('échéance : vote refusé après l’échéance, puis clôture par la tâche (deadline, closed_at = échéance)', async () => {
    const d = await creer(db, { deadline: new Date(Date.now() + 3600_000).toISOString() })
    await voter(db, U_M1, d.id, 'approve')
    // L'échéance passe (simulée en la reculant, hors API).
    await db.query(`update public.decisions set deadline = now() - interval '10 minutes' where id = $1`, [d.id])
    const echeance = await val<Date>(db, `select deadline as v from public.decisions where id = $1`, [d.id])
    await expect(voter(db, U_M2, d.id, 'reject')).rejects.toThrow('decision_deadline_passed')

    expect(await val(db, `select public.decisions_close_due() as v`)).toBeGreaterThanOrEqual(1)
    const r = await resultat(db, d.id)
    expect(r).toMatchObject({ close_reason: 'auto_deadline', closed_by: null, verdict: 'adopted', tally: { approve: 1, reject: 0, abstain: 0 } })
    expect(r.closed_at).toEqual(echeance)
  })

  it('idempotence : relancer la tâche ou close_decision ne recalcule rien', async () => {
    const d = await creer(db)
    await voter(db, U_M1, d.id, 'reject')
    const r1 = await cloturer(db, U_CREATEUR, d.id)
    expect(await val(db, `select public.decisions_close_due() as v`)).toBe(0)
    expect(await cloturer(db, U_ADMIN, d.id)).toEqual(r1)
    expect(await val(db, `select public.decisions_close_due() as v`)).toBe(0)
    expect(await resultat(db, d.id)).toEqual(r1)
    expect(await val(db, `select count(*)::int as v from public.decision_results where decision_id = $1`, [d.id])).toBe(1)
  })
})

describe('BAR-140 : droits imposés par la base', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('seul le créateur ou un admin (actif) clôture', async () => {
    const d = await creer(db)
    await expect(cloturer(db, U_M1, d.id)).rejects.toThrow('decision_close_forbidden')
    await expect(cloturer(db, U_ANCIEN, d.id)).rejects.toThrow('decision_close_forbidden')
    expect(await statut(db, d.id)).toBe('open')
    expect(await cloturer(db, U_ADMIN, d.id)).toMatchObject({ close_reason: 'manual', closed_by: U_ADMIN })
  })

  it('le statut ne change pas par UPDATE direct, et une décision close ne se rouvre pas (même admin, même maintenance)', async () => {
    const d = await creer(db)
    await as(db, U_CREATEUR, async () => {
      await expect(db.query(`update public.decisions set status = 'closed' where id = $1`, [d.id])).rejects.toThrow(
        'decision_status_via_rpc',
      )
    })
    await cloturer(db, U_CREATEUR, d.id)
    await as(db, U_ADMIN, async () => {
      await expect(db.query(`update public.decisions set status = 'open' where id = $1`, [d.id])).rejects.toThrow(
        'decision_closed_final',
      )
      await expect(db.query(`update public.decisions set title = 'X' where id = $1`, [d.id])).rejects.toThrow(
        'decision_closed',
      )
    })
    await expect(db.query(`update public.decisions set status = 'open' where id = $1`, [d.id])).rejects.toThrow(
      'decision_closed_final',
    )
  })

  it('aucun vote ni nouvelle version sur une décision close', async () => {
    const d = await creer(db)
    await voter(db, U_M1, d.id, 'approve')
    await cloturer(db, U_CREATEUR, d.id)
    await expect(voter(db, U_M2, d.id, 'approve')).rejects.toThrow('decision_closed')
    await expect(voter(db, U_M1, d.id, 'reject')).rejects.toThrow('decision_closed')
    await expect(as(db, U_M1, () => db.query(`select public.retract_decision_vote($1)`, [d.id]))).rejects.toThrow(
      'decision_closed',
    )
    await expect(
      as(db, U_CREATEUR, () => db.query(`select public.add_decision_version($1, '{"title":"V2"}')`, [d.id])),
    ).rejects.toThrow('decision_closed')
  })

  it('le résultat figé n’est modifiable par personne (admin, maintenance), ni insérable par l’API', async () => {
    const d = await creer(db)
    await voter(db, U_M1, d.id, 'approve')
    await cloturer(db, U_CREATEUR, d.id)
    await as(db, U_ADMIN, async () => {
      await expect(
        db.query(`update public.decision_results set verdict = 'rejected' where decision_id = $1`, [d.id]),
      ).rejects.toThrow(/permission denied/)
      await expect(db.query(`delete from public.decision_results where decision_id = $1`, [d.id])).rejects.toThrow(
        /permission denied/,
      )
      await expect(
        db.query(
          `insert into public.decision_results (decision_id, vote_system, verdict, tally, voters_count, active_members_count, closed_at, close_reason)
           values ($1, 'approve_reject', 'adopted', '{}', 0, 0, now(), 'manual')`,
          [d.id],
        ),
      ).rejects.toThrow(/permission denied/)
      await expect(
        db.query(`select public.decision_freeze_result($1, 'manual')`, [d.id]),
      ).rejects.toThrow(/permission denied/)
      await expect(db.query(`select public.decisions_close_due()`)).rejects.toThrow(/permission denied/)
    })
    // Même le propriétaire (maintenance) ne modifie ni ne supprime.
    await expect(
      db.query(`update public.decision_results set verdict = 'rejected' where decision_id = $1`, [d.id]),
    ).rejects.toThrow('decision_result_frozen')
    await expect(db.query(`delete from public.decision_results where decision_id = $1`, [d.id])).rejects.toThrow(
      'decision_result_frozen',
    )
    expect(await resultat(db, d.id)).toMatchObject({ verdict: 'adopted' })
    // La suppression de la décision entière emporte son résultat.
    await as(db, U_CREATEUR, () => db.query(`delete from public.decisions where id = $1`, [d.id]))
    expect(await resultat(db, d.id)).toBeUndefined()
  })

  it('les résultats sont lisibles par les membres actifs seulement', async () => {
    const d = await creer(db)
    await cloturer(db, U_CREATEUR, d.id)
    expect(
      await as(db, U_M1, () => val(db, `select count(*)::int as v from public.decision_results where decision_id = $1`, [d.id])),
    ).toBe(1)
    expect(
      await as(db, U_ANCIEN, () =>
        val(db, `select count(*)::int as v from public.decision_results where decision_id = $1`, [d.id]),
      ),
    ).toBe(0)
  })

  it('réglages modifiables avant le premier vote, verrouillés ensuite (titre et échéance restent modifiables)', async () => {
    const d = await creer(db)
    await as(db, U_CREATEUR, async () => {
      await db.query(`update public.decisions set subject = 'date', auto_close_when_all_voted = false where id = $1`, [d.id])
    })
    await voter(db, U_M1, d.id, 'approve')
    await as(db, U_CREATEUR, async () => {
      for (const set of [`subject = 'options'`, `auto_close_when_all_voted = true`, `template_type = 'date'`]) {
        await expect(db.query(`update public.decisions set ${set} where id = $1`, [d.id])).rejects.toThrow(
          'decision_settings_locked',
        )
      }
      await db.query(`update public.decisions set title = 'Nouveau titre', deadline = now() + interval '2 days' where id = $1`, [
        d.id,
      ])
      await expect(
        db.query(`update public.decisions set deadline = now() - interval '1 day' where id = $1`, [d.id]),
      ).rejects.toThrow('decision_deadline_in_past')
    })
  })

  it('anonymous (lot 5, BAR-410) : accepté pour les systèmes couverts, refusé ailleurs, même hors API', async () => {
    const privacy = await as(db, U_CREATEUR, () =>
      val<string>(
        db,
        `select (public.create_decision(p_title => 'A', p_subject => 'question', p_privacy => 'anonymous',
                   p_versions => '[{"title":"V1"}]')).privacy::text as v`,
      ),
    )
    expect(privacy).toBe('anonymous')
    await expect(
      as(db, U_CREATEUR, () =>
        db.query(`select public.create_decision(p_title => 'P', p_subject => 'social_post', p_privacy => 'anonymous',
                   p_vote_system => 'element_review', p_auto_close_when_all_voted => false,
                   p_versions => '[{"title":"V1"}]')`),
      ),
    ).rejects.toThrow('decision_privacy_system_unavailable')
    await db.exec(`alter table public.decisions disable trigger decisions_garde_moteur`)
    await expect(
      db.query(
        `insert into public.decisions (title, subject, vote_system, privacy, created_by, auto_close_when_all_voted)
         values ('P', 'social_post', 'element_review', 'anonymous', $1, false)`,
        [U_CREATEUR],
      ),
    ).rejects.toThrow('decisions_anonymous_systems')
    await db.exec(`alter table public.decisions enable trigger decisions_garde_moteur`)
  })

  it('création idempotente : même client_request_id = une seule décision', async () => {
    const cle = '11111111-2222-3333-4444-555555555555'
    const appel = () =>
      as(db, U_M1, () =>
        val<string>(
          db,
          `select (public.create_decision(p_title => 'Idem', p_subject => 'question', p_versions => '[{"title":"V1"}]',
                    p_client_request_id => $1)).id as v`,
          [cle],
        ),
      )
    const a = await appel()
    const b = await appel()
    expect(b).toBe(a)
    expect(await val(db, `select count(*)::int as v from public.decisions where client_request_id = $1`, [cle])).toBe(1)
    expect(await val(db, `select count(*)::int as v from public.decision_versions where decision_id = $1`, [a])).toBe(1)
    // La même clé chez un autre membre crée sa propre décision.
    const c = await as(db, U_M2, () =>
      val<string>(
        db,
        `select (public.create_decision(p_title => 'Idem', p_subject => 'question', p_versions => '[{"title":"V1"}]',
                  p_client_request_id => $1)).id as v`,
        [cle],
      ),
    )
    expect(c).not.toBe(a)
  })

  it('l’ancien appel de create_decision (template_type) reste valable ; statut forcé à open', async () => {
    const r = await as(db, U_CREATEUR, () =>
      db.query<{ subject: string; status: string }>(
        `select subject::text, status::text from public.create_decision('Ancien', 'reel', null, null, '[{"title":"V1"}]')`,
      ),
    )
    expect(r.rows[0]).toEqual({ subject: 'social_post', status: 'open' })
  })

  it('fonctions internes sans droit EXECUTE pour anon / authenticated ; search_path fixé', async () => {
    const r = await db.query<{ proname: string; anon: boolean; auth: boolean; secdef: boolean; cfg: string[] | null }>(
      `select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth,
              p.prosecdef as secdef, p.proconfig as cfg
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and p.proname in ('decision_freeze_result','decisions_close_due','decision_close_if_all_voted',
                            'decision_all_voted','decision_votes_cloture_auto','decisions_garde_moteur',
                            'close_decision','cast_decision_vote','retract_decision_vote','create_decision',
                            'decision_has_votes','decision_results_figes')
        order by 1`,
    )
    const par = Object.fromEntries(r.rows.map((x) => [x.proname, x]))
    for (const f of ['decision_freeze_result', 'decisions_close_due', 'decision_close_if_all_voted', 'decision_all_voted',
      'decision_votes_cloture_auto', 'decisions_garde_moteur', 'decision_results_figes']) {
      expect([f, par[f].anon, par[f].auth]).toEqual([f, false, false])
    }
    for (const f of ['close_decision', 'cast_decision_vote', 'retract_decision_vote', 'create_decision', 'decision_has_votes']) {
      expect([f, par[f].anon, par[f].auth]).toEqual([f, false, true])
    }
    for (const x of r.rows) expect(x.cfg).toContain('search_path=""')
    expect(par.cast_decision_vote.secdef).toBe(false)
    expect(par.close_decision.secdef).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Critères du parcours de Zoé (BAR-137 / BAR-138)
// ---------------------------------------------------------------------------
describe('BAR-140 : critères du parcours (codes de refus, résultat, historique, échéance)', () => {
  let db: PGlite
  const U_INCONNU = uid(9) // compte authentifié sans fiche membre
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  const retirer = (who: string, d: string, v: string | null) =>
    as(db, who, () => db.query(`select public.retract_decision_vote($1, $2)`, [d, v]))

  it('vote et retrait : un code distinct par refus (non-membre, close, échéance, version absente / étrangère / dépassée)', async () => {
    const d = await creer(db, { deadline: new Date(Date.now() + 3600_000).toISOString() })
    const autre = await creer(db)

    // Non-membre : ancien membre, ou compte sans fiche.
    for (const who of [U_ANCIEN, U_INCONNU]) {
      await expect(voter(db, who, d.id, 'approve', d.v)).rejects.toThrow('decision_vote_not_member')
      await expect(retirer(who, d.id, d.v)).rejects.toThrow('decision_vote_not_member')
    }
    // Version absente, version d'une autre décision.
    await expect(voter(db, U_M1, d.id, 'approve', null)).rejects.toThrow('decision_version_required')
    await expect(retirer(U_M1, d.id, null)).rejects.toThrow('decision_version_required')
    await expect(voter(db, U_M1, d.id, 'approve', autre.v)).rejects.toThrow('decision_version_not_found')
    await expect(retirer(U_M1, d.id, autre.v)).rejects.toThrow('decision_version_not_found')
    // Version dépassée.
    await voter(db, U_M1, d.id, 'approve', d.v)
    await as(db, U_CREATEUR, () => db.query(`select public.add_decision_version($1, '{"title":"V2"}')`, [d.id]))
    await expect(voter(db, U_M1, d.id, 'reject', d.v)).rejects.toThrow('decision_version_outdated')
    await expect(retirer(U_M1, d.id, d.v)).rejects.toThrow('decision_version_outdated')
    const v2 = (await derniere(db, d.id))!
    // Échéance passée (décision encore ouverte).
    await db.query(`update public.decisions set deadline = now() - interval '1 minute' where id = $1`, [d.id])
    await expect(voter(db, U_M1, d.id, 'approve', v2)).rejects.toThrow('decision_deadline_passed')
    await expect(retirer(U_M1, d.id, v2)).rejects.toThrow('decision_deadline_passed')
    // Décision clôturée (le code « close » l'emporte sur l'échéance).
    await cloturer(db, U_CREATEUR, d.id)
    await expect(voter(db, U_M1, d.id, 'approve', v2)).rejects.toThrow('decision_closed')
    await expect(retirer(U_M1, d.id, v2)).rejects.toThrow('decision_closed')
  })

  it('vote refusé dès l’échéance (now() = deadline), même si la clôture automatique n’est pas passée', async () => {
    const d = await creer(db, { deadline: new Date(Date.now() + 3600_000).toISOString() })
    const claims = JSON.stringify({ sub: U_M1, role: 'authenticated' })
    // Une seule transaction : now() est identique pour l'échéance et le vote.
    await expect(
      db.exec(`begin;
        update public.decisions set deadline = now() where id = '${d.id}';
        select set_config('request.jwt.claims', '${claims}', true);
        set local role authenticated;
        select public.cast_decision_vote('${d.id}', 'approve', '${d.v}');
        commit;`),
    ).rejects.toThrow('decision_deadline_passed')
    await db.exec('rollback')
    // Hors transaction : l'échéance est passée, la tâche n'a pas tourné.
    await db.query(`update public.decisions set deadline = now() where id = $1`, [d.id])
    await expect(voter(db, U_M1, d.id, 'approve', d.v)).rejects.toThrow('decision_deadline_passed')
    expect(await statut(db, d.id)).toBe('open')
    expect(await resultat(db, d.id)).toBeUndefined()
    // Passage suivant de la tâche : clôture à l'échéance.
    await db.query(`select public.decisions_close_due()`)
    expect(await resultat(db, d.id)).toMatchObject({ close_reason: 'auto_deadline', closed_by: null })
  })

  it('le résultat figé expose verdict, décompte (dont non-votants), version, closed_at, mode et closed_by', async () => {
    // Clôture « tout le monde a voté ».
    const a = await creer(db)
    for (const u of [U_CREATEUR, U_ADMIN, U_M1]) await voter(db, u, a.id, 'approve')
    await voter(db, U_M2, a.id, 'abstain')
    const ra = await resultat(db, a.id)
    expect(ra).toMatchObject({
      verdict: 'adopted',
      tally: { approve: 3, reject: 0, abstain: 1 },
      voters_count: 4,
      active_members_count: 4,
      non_voters_count: 0,
      version_id: a.v,
      version_number: 1,
      close_reason: 'auto_all_voted',
      closed_by: null,
    })
    expect(ra.closed_at).toBeInstanceOf(Date)

    // Clôture manuelle par un admin, sur la v2.
    const b = await creer(db, { versions: 2 })
    await voter(db, U_M1, b.id, 'reject')
    const rb = await cloturer(db, U_ADMIN, b.id)
    expect(rb).toMatchObject({
      verdict: 'rejected',
      tally: { approve: 0, reject: 1, abstain: 0 },
      voters_count: 1,
      non_voters_count: 3,
      version_id: b.v,
      version_number: 2,
      close_reason: 'manual',
      closed_by: U_ADMIN,
    })
    // Les membres lisent ces champs.
    expect(
      await as(db, U_M2, () =>
        db.query(
          `select verdict, tally, voters_count, non_voters_count, version_id, version_number, closed_at, close_reason, closed_by
             from public.decision_results where decision_id = $1`,
          [b.id],
        ),
      ).then((r) => r.rows.length),
    ).toBe(1)
  })

  it('chaque membre relit ses propres votes sur les versions précédentes', async () => {
    const d = await creer(db)
    await voter(db, U_M1, d.id, 'approve')
    await as(db, U_CREATEUR, () => db.query(`select public.add_decision_version($1, '{"title":"V2"}')`, [d.id]))
    await voter(db, U_M1, d.id, 'reject')
    await as(db, U_CREATEUR, () => db.query(`select public.add_decision_version($1, '{"title":"V3"}')`, [d.id]))
    const lus = await as(db, U_M1, () =>
      db.query<{ version_number: number; vote: string }>(
        `select v.version_number, vo.vote::text as vote
           from public.decision_votes vo join public.decision_versions v on v.id = vo.version_id
          where vo.decision_id = $1 and vo.user_id = auth.uid()
          order by v.version_number`,
        [d.id],
      ),
    )
    expect(lus.rows).toEqual([
      { version_number: 1, vote: 'approve' },
      { version_number: 2, vote: 'reject' },
    ])
    // Ils ne comptent plus : aucun vote sur la v3.
    expect(
      await as(db, U_M1, () =>
        val(db, `select count(*)::int as v from public.decision_current_votes where decision_id = $1`, [d.id]),
      ),
    ).toBe(0)
  })

  it('création idempotente : un renvoi (même client_request_id) renvoie la décision existante, sans doublon de version', async () => {
    const cle = '22222222-3333-4444-5555-666666666666'
    const creerAvecCle = (titre: string) =>
      as(db, U_M1, () =>
        db.query<{ id: string; title: string }>(
          `select id, title from public.create_decision(p_title => $2, p_subject => 'question',
                    p_versions => '[{"title":"V1"},{"title":"V2"}]', p_client_request_id => $1)`,
          [cle, titre],
        ),
      ).then((r) => r.rows[0])
    const a = await creerAvecCle('Premier envoi')
    const b = await creerAvecCle('Renvoi')
    expect(b).toEqual(a)
    expect(await val(db, `select count(*)::int as v from public.decision_versions where decision_id = $1`, [a.id])).toBe(2)
  })
})

// ---------------------------------------------------------------------------
// Tâche pg_cron (script d'exploitation) — pg_cron simulé, comme bar20_cron
// ---------------------------------------------------------------------------
describe('BAR-140 : script pg_cron de clôture automatique', () => {
  let db: PGlite
  const FAUX_CRON = `
    create schema if not exists cron;
    create table cron.job (jobid serial primary key, jobname text unique, schedule text, command text);
    create function cron.schedule(n text, s text, c text) returns bigint language sql as
      $$ insert into cron.job (jobname, schedule, command) values (n, s, c) returning jobid::bigint $$;
    create function cron.unschedule(n text) returns boolean language sql as
      $$ with d as (delete from cron.job where jobname = n returning 1) select count(*) > 0 from d $$;`
  const sansExtension = (s: string) => s.replace(/^create extension if not exists pg_cron;$/m, '')

  beforeAll(async () => {
    db = await base()
    await db.exec(FAUX_CRON)
  }, 120_000)
  afterAll(() => db.close())

  it('planifie une seule tâche toutes les minutes, relançable, puis la retire', async () => {
    await db.exec(sansExtension(CRON))
    await db.exec(sansExtension(CRON))
    const jobs = (await db.query<{ jobname: string; schedule: string; command: string }>(`select jobname, schedule, command from cron.job`)).rows
    expect(jobs).toEqual([
      { jobname: 'decisions-cloture-auto', schedule: '* * * * *', command: 'select public.decisions_close_due()' },
    ])
    // La commande planifiée s'exécute telle quelle.
    await db.exec(jobs[0].command)
    await db.exec(CRON_ROLLBACK)
    expect(await val(db, `select count(*)::int as v from cron.job`)).toBe(0)
    await db.exec(CRON_ROLLBACK)
  })
})

// ---------------------------------------------------------------------------
// Retour arrière
// ---------------------------------------------------------------------------
describe('BAR-140 : retour arrière', () => {
  it('revient au modèle du lot 0 (un vote par membre, réouverture), puis la migration se rejoue', async () => {
    const db = await base(SEED_REPRISE)
    try {
      // Historique : M1 vote v1, nouvelle version, M1 revote sur v2.
      const d = await creer(db)
      await voter(db, U_M1, d.id, 'approve')
      await as(db, U_CREATEUR, () => db.query(`select public.add_decision_version($1, '{"title":"V2"}')`, [d.id]))
      await voter(db, U_M1, d.id, 'reject')
      const nbAvant = await val<number>(db, `select count(*)::int as v from public.decisions`)

      for (const r of ROLLBACKS_APRES) await db.exec(r)
      await db.exec(ROLLBACK)
      expect(await val(db, `select count(*)::int as v from public.decisions`)).toBe(nbAvant)
      expect(
        await val(db, `select string_agg(vote::text, ',') as v from public.decision_votes where decision_id = $1`, [d.id]),
      ).toBe('reject')
      expect(await val(db, `select to_regclass('public.decision_results')::text as v`)).toBeNull()
      // Lot 0 : le créateur rouvre une décision close.
      await as(db, U_CREATEUR, () => db.query(`update public.decisions set status = 'open' where id = $1`, [D(2)]))
      expect(await statut(db, D(2))).toBe('open')

      await db.exec(MIGRATION)
      expect(await val(db, `select count(*)::int as v from public.decision_results`)).toBe(3)
      expect(await val(db, `select count(*)::int as v from public.decisions`)).toBe(nbAvant)
    } finally {
      await db.close()
    }
  }, 120_000)
})
