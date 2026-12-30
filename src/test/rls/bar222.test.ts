// @vitest-environment node
// Tests BAR-222 : décisions lot 4, versions brouillon durcies
// (migration 20261212200150). Une v2 en brouillon pendant que la v1 est en
// validation :
//   1. ses commentaires ne se lisent, ne s'écrivent et ne se déplacent que par
//      son auteur (la version doit être visible, pas seulement la décision) ;
//   2. son titre reste dans la version brouillon et ne passe sur la décision
//      qu'à l'envoi ;
//   3. carried_from n'est pas modifiable par l'API.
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
// BAR-1168 : sur la chaîne complète, le multi-groupe s'annule d'abord (ordre
// réaliste d'un retour arrière), avant celui d'une migration plus ancienne.
const ROLLBACK_MULTI_GROUPE = read('supabase/rollback/20261230120000_multi_groupe_base_rollback.sql')
const MIGRATION = '20261212200150_decisions_lot4_brouillons_durcissement.sql'
const RB = read('supabase/rollback/20261212200150_decisions_lot4_brouillons_durcissement_rollback.sql')
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()

const uid = (n: number) => `00000000-0000-0000-0000-000000222${String(n).padStart(3, '0')}`
const U_AUTEUR = uid(1)
const U_ADMIN = uid(2)
const U_M1 = uid(3)
const U_M2 = uid(4)

const MEMBRES = `
  insert into public.app_users (email, name, role, is_active) values
    ('auteur@bar222.test','Auteur','member',true),
    ('admin@bar222.test','Admin','admin',true),
    ('m1@bar222.test','M1','member',true),
    ('m2@bar222.test','M2','member',true);
  insert into auth.users (id, email, email_confirmed_at) values
    ('${U_AUTEUR}','auteur@bar222.test',now()),
    ('${U_ADMIN}','admin@bar222.test',now()),
    ('${U_M1}','m1@bar222.test',now()),
    ('${U_M2}','m2@bar222.test',now());
  insert into public.app_user_identities (auth_uid, email) values
    ('${U_AUTEUR}','auteur@bar222.test'),
    ('${U_ADMIN}','admin@bar222.test'),
    ('${U_M1}','m1@bar222.test'),
    ('${U_M2}','m2@bar222.test')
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

const val = async <T>(db: PGlite, sql: string, params: unknown[] = []) =>
  ((await db.query<{ v: T }>(sql, params)).rows[0]?.v ?? null) as T | null

async function refus(p: Promise<unknown>, code: string | RegExp) {
  await expect(p).rejects.toThrow(typeof code === 'string' ? new RegExp(`^${code}$`) : code)
}

const enJours = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()
const contenu = (caption: string) => ({
  media: [{ drive_file_id: 'drivePhoto1_AAAAAAAA', media_type: 'photo', format: 'post' }],
  caption,
  publication_date: enJours(5),
})

interface Sauvee {
  decision_id: string
  version_id: string
  status: string
  title: string
}
const enregistrer = (db: PGlite, content: unknown, opts: { decision?: string; title?: string | null } = {}) =>
  as(
    db,
    U_AUTEUR,
    async () =>
      (
        await db.query<{ v: Sauvee }>(`select public.save_publication($1, $2, $3::jsonb) as v`, [
          opts.decision ?? null,
          opts.title === undefined ? 'Post du concert' : opts.title,
          JSON.stringify(content),
        ])
      ).rows[0].v
  )
const envoyer = (db: PGlite, d: string, v: string) =>
  as(db, U_AUTEUR, () => db.query(`select public.submit_publication($1, $2)`, [d, v]))
const el = (db: PGlite, version: string, kind: string) =>
  val<string>(db, `select id as v from public.decision_elements where version_id = $1 and kind::text = $2`, [
    version,
    kind,
  ])
const commenter = (db: PGlite, who: string, d: string, v: string | null, e: string | null, texte = 'Avis') =>
  as(db, who, () =>
    val<string>(
      db,
      `insert into public.decision_comments (decision_id, version_id, element_id, user_id, content)
       values ($1, $2, $3, $4, $5) returning id as v`,
      [d, v, e, who, texte]
    )
  )
const lit = (db: PGlite, who: string, commentId: string) =>
  as(
    db,
    who,
    async () =>
      (await db.query(`select 1 from public.decision_comments where id = $1`, [commentId])).rows.length
  )
const titreDecision = (db: PGlite, who: string, d: string) =>
  as(db, who, () => val<string>(db, `select title as v from public.decisions where id = $1`, [d]))

async function base() {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of MIGRATIONS) await db.exec(read(`supabase/migrations/${f}`))
  await db.exec(UN_GROUPE)
  await db.exec(MEMBRES)
  // BAR-224 : révision déjà lue par drive-media, pour que le report s'applique.
  await db.exec(
    `insert into public.drive_file_revisions (drive_file_id, revision) values ('drivePhoto1_AAAAAAAA', 'h:rev1')`
  )
  return db
}

/** Publication envoyée (v1, en validation) puis v2 en brouillon. */
async function v2EnBrouillon(db: PGlite, titreV2: string | null = 'Titre de la v2') {
  const s1 = await enregistrer(db, contenu('Légende v1'))
  await envoyer(db, s1.decision_id, s1.version_id)
  const s2 = await enregistrer(db, contenu('Légende v2'), { decision: s1.decision_id, title: titreV2 })
  expect(s2.version_id).not.toBe(s1.version_id)
  return { d: s1.decision_id, v1: s1.version_id, v2: s2.version_id, s2 }
}

describe('BAR-222 : commentaires d’une version brouillon', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('l’auteur lit son commentaire sur un élément de la v2 ; les autres membres, admin compris, non', async () => {
    const p = await v2EnBrouillon(db)
    const e2 = (await el(db, p.v2, 'caption'))!
    const c = (await commenter(db, U_AUTEUR, p.d, p.v2, e2, 'Note de l’auteur'))!
    expect(await lit(db, U_AUTEUR, c)).toBe(1)
    expect(await lit(db, U_M1, c)).toBe(0)
    expect(await lit(db, U_ADMIN, c)).toBe(0)
    // Commentaire de version (sans élément) : même règle.
    const cv = (await commenter(db, U_AUTEUR, p.d, p.v2, null, 'Note de version'))!
    expect(await lit(db, U_AUTEUR, cv)).toBe(1)
    expect(await lit(db, U_M1, cv)).toBe(0)

    // Une fois la v2 envoyée, le groupe lit le fil de la v2.
    await envoyer(db, p.d, p.v2)
    expect(await lit(db, U_M1, c)).toBe(1)
    expect(await lit(db, U_AUTEUR, c)).toBe(1)
  })

  it('un autre membre ne commente pas la v2 en brouillon, même avec ses identifiants', async () => {
    const p = await v2EnBrouillon(db)
    const e2 = (await el(db, p.v2, 'caption'))!
    await refus(commenter(db, U_M1, p.d, p.v2, e2), /row-level security/)
    await refus(commenter(db, U_M1, p.d, p.v2, null), /row-level security/)
    await refus(commenter(db, U_ADMIN, p.d, p.v2, e2), /row-level security/)
    // La v1 en validation et la décision restent commentables.
    const e1 = (await el(db, p.v1, 'caption'))!
    expect(await commenter(db, U_M1, p.d, p.v1, e1)).toBeTruthy()
    expect(await commenter(db, U_M2, p.d, null, null)).toBeTruthy()
  })

  it('un membre ne déplace pas son commentaire vers la v2 en brouillon', async () => {
    const p = await v2EnBrouillon(db)
    const e1 = (await el(db, p.v1, 'caption'))!
    const e2 = (await el(db, p.v2, 'caption'))!
    const c = (await commenter(db, U_M1, p.d, p.v1, e1))!
    await refus(
      as(db, U_M1, () =>
        db.query(`update public.decision_comments set version_id = $2, element_id = $3 where id = $1`, [
          c,
          p.v2,
          e2,
        ])
      ),
      /row-level security/
    )
    // Modifier son texte reste possible.
    await as(db, U_M1, () =>
      db.query(`update public.decision_comments set content = 'Corrigé' where id = $1`, [c])
    )
    expect(
      await val<string>(db, `select content as v from public.decision_comments where id = $1`, [c])
    ).toBe('Corrigé')
  })
})

describe('BAR-222 : titre d’une nouvelle version', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('reste dans la version brouillon jusqu’à l’envoi ; la décision garde le titre de la v1', async () => {
    const p = await v2EnBrouillon(db, 'Titre de la v2')
    expect(p.s2.title).toBe('Titre de la v2')
    expect(await titreDecision(db, U_M1, p.d)).toBe('Post du concert')
    expect(await titreDecision(db, U_AUTEUR, p.d)).toBe('Post du concert')
    expect(
      await val<string>(db, `select title as v from public.decision_versions where id = $1`, [p.v2])
    ).toBe('Titre de la v2')

    // Nouvel enregistrement sans titre : le titre du brouillon est gardé ; avec un titre, il change.
    const s3 = await enregistrer(db, contenu('Légende v2 bis'), { decision: p.d, title: null })
    expect(s3.version_id).toBe(p.v2)
    expect(s3.title).toBe('Titre de la v2')
    const s4 = await enregistrer(db, contenu('Légende v2 ter'), { decision: p.d, title: '  Titre final  ' })
    expect(s4.title).toBe('Titre final')
    expect(await titreDecision(db, U_M1, p.d)).toBe('Post du concert')

    await envoyer(db, p.d, p.v2)
    expect(await titreDecision(db, U_M1, p.d)).toBe('Titre final')
  })

  it('une v2 enregistrée sans titre reprend celui de la décision', async () => {
    const p = await v2EnBrouillon(db, null)
    expect(p.s2.title).toBe('Post du concert')
    await envoyer(db, p.d, p.v2)
    expect(await titreDecision(db, U_M1, p.d)).toBe('Post du concert')
  })

  it('publication jamais envoyée : le titre change tout de suite (décision et version)', async () => {
    const s1 = await enregistrer(db, contenu('Légende'), { title: 'Premier titre' })
    const s2 = await enregistrer(db, contenu('Légende'), { decision: s1.decision_id, title: 'Second titre' })
    expect(s2.version_id).toBe(s1.version_id)
    expect(s2.title).toBe('Second titre')
    expect(await titreDecision(db, U_AUTEUR, s1.decision_id)).toBe('Second titre')
    await envoyer(db, s1.decision_id, s1.version_id)
    expect(await titreDecision(db, U_M1, s1.decision_id)).toBe('Second titre')
  })
})

describe('BAR-222 : carried_from', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('pas modifiable par l’API ; changer un vote reporté reste possible et efface le report', async () => {
    const p = await v2EnBrouillon(db)
    const m1 = (await el(db, p.v1, 'media'))!
    await as(db, U_M1, () => db.query(`select public.cast_element_vote($1, $2, $3, 'ok')`, [p.d, p.v1, m1]))
    await envoyer(db, p.d, p.v2) // le média est inchangé : le vote OK est reporté
    const m2 = (await el(db, p.v2, 'media'))!
    const report = await val<string>(
      db,
      `select carried_from::text as v from public.decision_element_votes where element_id = $1`,
      [m2]
    )
    expect(report).toBeTruthy()
    await refus(
      as(db, U_M1, () =>
        db.query(`update public.decision_element_votes set carried_from = null where element_id = $1`, [m2])
      ),
      /permission denied/
    )
    await as(db, U_M1, () =>
      db.query(`select public.cast_element_vote($1, $2, $3, 'change', 'Recadrer')`, [p.d, p.v2, m2])
    )
    const r = await db.query<{ value: string; carried_from: string | null }>(
      `select value::text as value, carried_from from public.decision_element_votes where element_id = $1`,
      [m2]
    )
    expect(r.rows).toEqual([{ value: 'change', carried_from: null }])
  })
})

describe('BAR-222 : retour arrière', () => {
  it('remet l’état de 20261212200100, puis la migration se rejoue', async () => {
    const db = await base()
    try {
      const p = await v2EnBrouillon(db)
      const e2 = (await el(db, p.v2, 'caption'))!
      const c = (await commenter(db, U_AUTEUR, p.d, p.v2, e2))!
      expect(await lit(db, U_M1, c)).toBe(0)
      await db.exec(ROLLBACK_MULTI_GROUPE)
      await db.exec(RB)
      expect(await lit(db, U_M1, c)).toBe(1) // comportement d'avant, restauré
      await db.exec(read(`supabase/migrations/${MIGRATION}`))
      expect(await lit(db, U_M1, c)).toBe(0)
      expect(await lit(db, U_AUTEUR, c)).toBe(1)
    } finally {
      await db.close()
    }
  }, 120_000)
})
