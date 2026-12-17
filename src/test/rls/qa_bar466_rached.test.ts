// @vitest-environment node
// Tests BAR-466 (suite de BAR-224, migration 20261217160000) :
//  A. submit_publication recale les médias du brouillon sur la dernière
//     révision Drive observée AU MOMENT DE L'ENVOI. Cas fermé : brouillon v2
//     enregistré, fichier modifié dans Drive, envoi sans réenregistrer → aucun
//     vote reporté sur le média.
//  B. (revue sécurité de Charles, point 1) un fichier que Drive décrit comme
//     n'étant ni une image ni une vidéo est refusé par la base : à
//     l'enregistrement, à l'envoi et au marquage « publiée ».
// Révision et type toujours fournis par la base (drive-media, service_role),
// jamais par le client.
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
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()

const uid = (n: number) => `00000000-0000-0000-0000-000000466${String(n).padStart(3, '0')}`
const U_AUTEUR = uid(1)
const U_ADMIN = uid(2)
const U_M1 = uid(3)
const U_INACTIF = uid(4)

const MEMBRES = `
  update public.app_users set is_active = false;
  insert into public.app_users (email, name, role, is_active) values
    ('auteur@bar466.test','Auteur','member',true),
    ('admin@bar466.test','Admin','admin',true),
    ('m1@bar466.test','M1','member',true),
    ('inactif@bar466.test','Inactif','member',false);
  insert into auth.users (id, email, email_confirmed_at) values
    ('${U_AUTEUR}','auteur@bar466.test',now()),
    ('${U_ADMIN}','admin@bar466.test',now()),
    ('${U_M1}','m1@bar466.test',now()),
    ('${U_INACTIF}','inactif@bar466.test',now());
  insert into public.app_user_identities (auth_uid, email) values
    ('${U_AUTEUR}','auteur@bar466.test'),
    ('${U_ADMIN}','admin@bar466.test'),
    ('${U_M1}','m1@bar466.test'),
    ('${U_INACTIF}','inactif@bar466.test')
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

/** Comme drive-media : rôle service_role, après le contrôle du membre. */
async function observer(
  db: PGlite,
  items: { id: string; revision: string | null; mime_type?: string | null }[]
) {
  await db.exec('set role service_role')
  try {
    await db.query(`select public.drive_media_record_revisions($1::jsonb)`, [JSON.stringify(items)])
  } finally {
    await db.exec('reset role')
  }
}

const val = async <T>(db: PGlite, sql: string, params: unknown[] = []) =>
  ((await db.query<{ v: T }>(sql, params)).rows[0]?.v ?? null) as T | null

async function refus(p: Promise<unknown>, code: string | RegExp) {
  await expect(p).rejects.toThrow(typeof code === 'string' ? new RegExp(`^${code}$`) : code)
}

const enJours = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()
/** Même date de publication d'une version à l'autre : seuls les médias et la légende changent. */
const DATE_PUBLICATION = enJours(5)
let compteur = 0
/** Un fichier Drive par scénario (les révisions observées sont globales). */
const fichier = () => `drvqa_${String(++compteur).padStart(4, '0')}_XXXXXX`
const contenu = (fichiers: string[], caption: string, mediaType: 'photo' | 'video' = 'photo') => ({
  media: fichiers.map((f) => ({ drive_file_id: f, media_type: mediaType, format: 'post' })),
  caption,
  publication_date: DATE_PUBLICATION,
})

interface Sauvee {
  decision_id: string
  version_id: string
}
interface Envoi {
  version_id: string
  diff: Record<string, { kind: string; element_id?: string }[]> | null
}
const enregistrer = (db: PGlite, content: unknown, decision: string | null = null) =>
  as(
    db,
    U_AUTEUR,
    async () =>
      (
        await db.query<{ v: Sauvee }>(`select public.save_publication($1, $2, $3::jsonb) as v`, [
          decision,
          'Post du concert',
          JSON.stringify(content),
        ])
      ).rows[0].v
  )
const envoyer = (db: PGlite, d: string, v: string, who = U_AUTEUR) =>
  as(
    db,
    who,
    async () =>
      (await db.query<{ v: Envoi }>(`select public.submit_publication($1, $2) as v`, [d, v])).rows[0].v
  )
const toutOk = (db: PGlite, who: string, d: string, v: string) =>
  as(db, who, () => db.query(`select public.approve_remaining_elements($1, $2)`, [d, v]))

interface Media {
  id: string
  drive_file_id: string
  drive_revision: string | null
  fingerprint: string
}
const medias = (db: PGlite, version: string) =>
  db
    .query<Media>(
      `select id, drive_file_id, drive_revision, fingerprint from public.decision_elements
        where version_id = $1 and kind = 'media' order by position`,
      [version]
    )
    .then((r) => r.rows)
const etatMedia = (db: PGlite, who: string, version: string, fileId: string) =>
  as(db, who, () =>
    val<string>(
      db,
      `select s.status as v from public.decision_element_states s
         join public.decision_elements e on e.id = s.element_id
        where s.version_id = $1 and e.drive_file_id = $2`,
      [version, fileId]
    )
  )
/** Votes reportés sur le média du fichier donné dans une version. */
const reportes = (db: PGlite, version: string, fileId: string) =>
  val<number>(
    db,
    `select count(*)::int as v from public.decision_element_votes vo
       join public.decision_elements e on e.id = vo.element_id
      where vo.version_id = $1 and e.drive_file_id = $2 and vo.carried_from is not null`,
    [version, fileId]
  )
const kinds = (l: { kind: string }[] | undefined) => (l ?? []).map((e) => e.kind)

/** v1 envoyée et validée par les deux votants (admin, m1). */
async function v1Validee(db: PGlite, fichiers: string[]) {
  const s = await enregistrer(db, contenu(fichiers, 'Légende v1'))
  await envoyer(db, s.decision_id, s.version_id)
  await toutOk(db, U_ADMIN, s.decision_id, s.version_id)
  await toutOk(db, U_M1, s.decision_id, s.version_id)
  return { d: s.decision_id, v1: s.version_id }
}

async function base() {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of MIGRATIONS) await db.exec(read(`supabase/migrations/${f}`))
  await db.exec(MEMBRES)
  return db
}

/**
 * Le cas de la tâche : v1 validée en révision h:a ; brouillon v2 enregistré
 * (légende modifiée, média identique, encore en h:a) ; le fichier passe en h:b
 * dans Drive ; envoi SANS réenregistrer le brouillon.
 */
async function v2NonReenregistree(db: PGlite) {
  const f = fichier()
  await observer(db, [{ id: f, revision: 'h:a' }])
  const { d, v1 } = await v1Validee(db, [f])
  const s = await enregistrer(db, contenu([f], 'Légende v2'), d)
  const avant = (await medias(db, s.version_id))[0]
  await observer(db, [{ id: f, revision: 'h:b' }])
  const envoi = await envoyer(db, d, s.version_id)
  return { f, d, v1, v2: s.version_id, avant, envoi }
}

describe('QA Rached — BAR-466 scénarios complémentaires', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('chaîne v1 → v2 (fichier modifié) → v3 non réenregistrée, fichier stable : votes de la v2 reportés sur la v3', async () => {
    const { f, d, v2 } = await v2NonReenregistree(db)
    await toutOk(db, U_ADMIN, d, v2)
    await toutOk(db, U_M1, d, v2)
    const s3 = await enregistrer(db, contenu([f], 'Légende v3'), d)
    await observer(db, [{ id: f, revision: 'h:b' }])
    const envoi = await envoyer(db, d, s3.version_id)
    expect(kinds(envoi.diff?.unchanged)).toContain('media')
    expect(await reportes(db, s3.version_id, f)).toBe(2)
    expect(await etatMedia(db, U_M1, s3.version_id, f)).toBe('validated')
  })

  it('chaîne v1 → v2 → v3 : le fichier change encore avant l’envoi de la v3 → aucun report', async () => {
    const { f, d, v2 } = await v2NonReenregistree(db)
    await toutOk(db, U_ADMIN, d, v2)
    await toutOk(db, U_M1, d, v2)
    const s3 = await enregistrer(db, contenu([f], 'Légende v3'), d)
    await observer(db, [{ id: f, revision: 'h:c' }])
    await envoyer(db, d, s3.version_id)
    expect(await reportes(db, s3.version_id, f)).toBe(0)
    expect((await medias(db, s3.version_id))[0].drive_revision).toBe('h:c')
  })

  it('même fichier présent deux fois : refusé dès l’enregistrement (aucun recalage ambigu possible)', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a' }])
    await refus(enregistrer(db, contenu([f, f], 'Légende')), /publication_media_duplicate/)
  })

  it('vidéo dont le type lu entre l’enregistrement et l’envoi est image/jpeg : envoi refusé, brouillon intact', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a' }])
    const s = await enregistrer(db, contenu([f], 'Légende', 'video'))
    const avant = await medias(db, s.version_id)
    await observer(db, [{ id: f, revision: 'h:a', mime_type: 'image/jpeg' }])
    await refus(envoyer(db, s.decision_id, s.version_id), /publication_media_type_invalid/)
    expect(await medias(db, s.version_id)).toEqual(avant)
  })

  it('membre inactif : ne peut ni envoyer le brouillon d’un autre ni déclencher le recalage', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a' }])
    const s = await enregistrer(db, contenu([f], 'Légende'))
    await observer(db, [{ id: f, revision: 'h:b' }])
    await expect(envoyer(db, s.decision_id, s.version_id, U_INACTIF)).rejects.toThrow()
    expect((await medias(db, s.version_id))[0].drive_revision).toBe('h:a')
  })

  it('anonyme et membre : pas d’écriture des révisions ni du type (réservé à service_role)', async () => {
    await db.exec('set role anon')
    try {
      await expect(
        db.query(
          `select public.drive_media_record_revisions('[{"id":"drvqa_anon_XXXXXX","revision":"h:z","mime_type":"image/png"}]'::jsonb)`
        )
      ).rejects.toThrow()
      await expect(db.query(`select mime_type from public.drive_file_revisions limit 1`)).rejects.toThrow()
    } finally {
      await db.exec('reset role')
    }
    await expect(
      as(db, U_M1, () =>
        db.query(
          `select public.drive_media_record_revisions('[{"id":"drvqa_m1_XXXXXXXX","revision":"h:z"}]'::jsonb)`
        )
      )
    ).rejects.toThrow()
  })
})
