// @vitest-environment node
// Tests BAR-224 : la révision du fichier Drive entre dans l'empreinte d'un
// média (migration 20261216120000). Révision observée par drive-media
// (service_role) seulement ; copiée par la base dans l'élément ; une nouvelle
// révision = contenu modifié (pas de report de votes, publication plus prête,
// marquage « publiée » refusé) ; révision inconnue = jamais de report.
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
const MIGRATION = '20261216120000_decisions_revision_drive.sql'
const RB = read('supabase/rollback/20261216120000_decisions_revision_drive_rollback.sql')
// BAR-1168 : les fonctions de révision Drive prennent le groupe en premier
// paramètre (drive-media le déduit du JWT, BAR-1172) ; les jeux de données de ce
// fichier sont ceux de Barely Blue (un_groupe.sql).
const BB = `(select id from public.bands where slug = 'barely-blue')`
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()

const uid = (n: number) => `00000000-0000-0000-0000-000000224${String(n).padStart(3, '0')}`
const U_AUTEUR = uid(1)
const U_ADMIN = uid(2)
const U_M1 = uid(3)

const MEMBRES = `
  update public.app_users set is_active = false;
  insert into public.app_users (email, name, role, is_active) values
    ('auteur@bar224.test','Auteur','member',true),
    ('admin@bar224.test','Admin','admin',true),
    ('m1@bar224.test','M1','member',true);
  insert into auth.users (id, email, email_confirmed_at) values
    ('${U_AUTEUR}','auteur@bar224.test',now()),
    ('${U_ADMIN}','admin@bar224.test',now()),
    ('${U_M1}','m1@bar224.test',now());
  insert into public.app_user_identities (auth_uid, email) values
    ('${U_AUTEUR}','auteur@bar224.test'),
    ('${U_ADMIN}','admin@bar224.test'),
    ('${U_M1}','m1@bar224.test')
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
    return (
      await db.query<{ v: number }>(`select public.drive_media_record_revisions(${BB}, $1::jsonb) as v`, [
        JSON.stringify(items),
      ])
    ).rows[0].v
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
let compteur = 0
/** Un fichier Drive par scénario (les révisions observées sont globales). */
const fichier = () => `drv224_${String(++compteur).padStart(4, '0')}_XXXXXX`
const contenu = (fileId: string, caption: string, media: Record<string, unknown> = {}) => ({
  media: [{ drive_file_id: fileId, media_type: 'photo', format: 'post', ...media }],
  caption,
  publication_date: enJours(5),
})

interface Sauvee {
  decision_id: string
  version_id: string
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
const envoyer = (db: PGlite, d: string, v: string) =>
  as(db, U_AUTEUR, () => db.query(`select public.submit_publication($1, $2)`, [d, v]))
const toutOk = (db: PGlite, who: string, d: string, v: string) =>
  as(db, who, () => db.query(`select public.approve_remaining_elements($1, $2)`, [d, v]))
const media = (db: PGlite, version: string) =>
  db
    .query<{
      id: string
      drive_revision: string | null
    }>(`select id, drive_revision from public.decision_elements where version_id = $1 and kind = 'media'`, [version])
    .then((r) => r.rows[0])
const etatMedia = (db: PGlite, who: string, version: string) =>
  as(db, who, () =>
    val<string>(
      db,
      `select status as v from public.decision_element_states where version_id = $1 and kind = 'media'`,
      [version]
    )
  )
const etatPublication = (db: PGlite, who: string, d: string) =>
  as(
    db,
    who,
    async () =>
      (
        await db.query<{ state: string; content_changed_count: number }>(
          `select state, content_changed_count from public.decision_publication_states where decision_id = $1`,
          [d]
        )
      ).rows[0]
  )
const reportes = (db: PGlite, version: string) =>
  val<number>(
    db,
    `select count(*)::int as v from public.decision_element_votes vo
       join public.decision_elements e on e.id = vo.element_id
      where vo.version_id = $1 and e.kind = 'media' and vo.carried_from is not null`,
    [version]
  )
const publier = (db: PGlite, d: string) =>
  as(db, U_AUTEUR, () => db.query(`select public.mark_publication_published($1, null, null)`, [d]))

/** v1 envoyée et validée par les deux votants (admin, m1). */
async function v1Validee(db: PGlite, fileId: string) {
  const s = await enregistrer(db, contenu(fileId, 'Légende v1'))
  await envoyer(db, s.decision_id, s.version_id)
  await toutOk(db, U_ADMIN, s.decision_id, s.version_id)
  await toutOk(db, U_M1, s.decision_id, s.version_id)
  return { d: s.decision_id, v1: s.version_id }
}
/** v2 : seule la légende change. */
async function v2(db: PGlite, d: string, fileId: string) {
  const s = await enregistrer(db, contenu(fileId, 'Légende v2'), d)
  const diff = await as(db, U_AUTEUR, () =>
    val<Record<string, unknown[]>>(db, `select public.publication_diff($1) as v`, [d])
  )
  await envoyer(db, d, s.version_id)
  return { v2: s.version_id, diff: diff! }
}

async function base() {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of MIGRATIONS) await db.exec(read(`supabase/migrations/${f}`))
  await db.exec(UN_GROUPE)
  await db.exec(MEMBRES)
  return db
}

describe('BAR-224 : la révision vient du serveur, jamais du client', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('un membre ne lit ni n’écrit les révisions observées, et n’appelle pas la fonction d’enregistrement', async () => {
    const f = fichier()
    await as(db, U_ADMIN, async () => {
      await refus(db.query(`select * from public.drive_file_revisions`), /permission denied/)
      await refus(
        db.query(`insert into public.drive_file_revisions (drive_file_id, revision) values ($1, 'h:faux')`, [
          f,
        ]),
        /permission denied/
      )
      await refus(
        db.query(`select public.drive_media_record_revisions(${BB}, $1::jsonb)`, [
          JSON.stringify([{ id: f, revision: 'h:faux' }]),
        ]),
        /permission denied/
      )
    })
    await as(db, U_AUTEUR, () =>
      refus(
        db.query(`select public.decision_element_content_changed(${BB}, $1, null, now())`, [f]),
        /permission denied/
      )
    )
  })

  it('une révision glissée dans le contenu est refusée ; l’élément porte celle observée par le serveur', async () => {
    const f = fichier()
    await refus(
      enregistrer(db, contenu(f, 'Essai', { drive_revision: 'h:imposee' })),
      'publication_media_invalid'
    )
    await observer(db, [{ id: f, revision: 'h:serveur1' }])
    const s = await enregistrer(db, contenu(f, 'Essai'))
    expect((await media(db, s.version_id)).drive_revision).toBe('h:serveur1')
    // Écriture directe dans les éléments : aucun droit pour l'API.
    await as(db, U_AUTEUR, () =>
      refus(
        db.query(
          `insert into public.decision_elements (decision_id, version_id, kind, position, drive_file_id, media_type, format, drive_revision, fingerprint)
           values ($1, $2, 'media', 2, $3, 'photo', 'post', 'h:imposee', '')`,
          [s.decision_id, s.version_id, fichier()]
        ),
        /permission denied/
      )
    )
  })

  it('même en écriture privilégiée, la révision fournie est remplacée par celle observée (ou null)', async () => {
    const s = await enregistrer(db, contenu(fichier(), 'Essai'))
    const inconnu = fichier()
    await db.query(
      `insert into public.decision_elements (decision_id, version_id, kind, position, drive_file_id, media_type, format, drive_revision, fingerprint)
       values ($1, $2, 'media', 2, $3, 'photo', 'post', 'h:imposee', '')`,
      [s.decision_id, s.version_id, inconnu]
    )
    expect(
      await val<string>(
        db,
        `select drive_revision as v from public.decision_elements where drive_file_id = $1`,
        [inconnu]
      )
    ).toBeNull()
    // Et un élément ne se modifie jamais (pas de révision réécrite après coup).
    await refus(
      db.query(`update public.decision_elements set drive_revision = 'h:x' where drive_file_id = $1`, [
        inconnu,
      ]),
      'decision_element_immutable'
    )
  })
})

describe('BAR-224 : enregistrement des révisions (drive_media_record_revisions)', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  const ligne = (f: string) =>
    db
      .query<{
        revision: string | null
        changed_at: string | null
      }>(`select revision, changed_at from public.drive_file_revisions where drive_file_id = $1`, [f])
      .then((r) => r.rows[0])

  it('une observation sans révision n’efface pas une révision connue ; un changement date changed_at', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: null }])
    expect(await ligne(f)).toMatchObject({ revision: null, changed_at: null })
    await observer(db, [{ id: f, revision: 'h:r1' }])
    expect(await ligne(f)).toMatchObject({ revision: 'h:r1', changed_at: null }) // inconnue → connue : pas un changement
    await observer(db, [{ id: f, revision: null }])
    expect((await ligne(f)).revision).toBe('h:r1')
    await observer(db, [{ id: f, revision: 'h:r1' }])
    expect((await ligne(f)).changed_at).toBeNull()
    await observer(db, [{ id: f, revision: 'm:0123456789abcdef0123456789abcdef' }])
    const l = await ligne(f)
    expect(l.revision).toBe('m:0123456789abcdef0123456789abcdef')
    expect(l.changed_at).not.toBeNull()
  })

  it('doublons dans un même appel : une seule ligne, la révision connue l’emporte', async () => {
    const f = fichier()
    expect(
      await observer(db, [
        { id: f, revision: null },
        { id: f, revision: 'h:r9' },
      ])
    ).toBe(1)
    expect((await ligne(f)).revision).toBe('h:r9')
  })

  it('entrées invalides refusées en bloc (id, révision, taille)', async () => {
    const f = fichier()
    await refus(observer(db, []), 'drive_revisions_invalid')
    await refus(observer(db, [{ id: 'court', revision: 'h:r' }]), 'drive_revisions_invalid')
    await refus(observer(db, [{ id: f, revision: 'sans-prefixe' }]), 'drive_revisions_invalid')
    await refus(observer(db, [{ id: f, revision: 'h:<script>' }]), 'drive_revisions_invalid')
    await refus(
      observer(
        db,
        Array.from({ length: 26 }, () => ({ id: fichier(), revision: 'h:r' }))
      ),
      'drive_revisions_invalid'
    )
    expect(await ligne(f)).toBeUndefined()
  })
})

describe('BAR-224 : report des votes selon la révision', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('même révision : le média garde ses votes', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a' }])
    const { d } = await v1Validee(db, f)
    await observer(db, [{ id: f, revision: 'h:a' }])
    const { v2: v, diff } = await v2(db, d, f)
    expect(diff.unchanged.map((e) => (e as { kind: string }).kind)).toContain('media')
    expect(await reportes(db, v)).toBe(2)
    expect(await etatMedia(db, U_M1, v)).toBe('validated')
  })

  it('nouvelle révision observée avant la v2 : média « modifié », votes non reportés', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a' }])
    const { d } = await v1Validee(db, f)
    await observer(db, [{ id: f, revision: 'h:b' }])
    const { v2: v, diff } = await v2(db, d, f)
    expect(diff.changed.map((e) => (e as { kind: string }).kind)).toContain('media')
    expect(diff.unchanged.map((e) => (e as { kind: string }).kind)).not.toContain('media')
    expect(await reportes(db, v)).toBe(0)
    expect((await media(db, v)).drive_revision).toBe('h:b')
    expect(await etatMedia(db, U_M1, v)).toBe('pending')
  })

  it('révision inconnue (Google n’en donne pas, ou jamais lue) : jamais de report, comportement explicite', async () => {
    const f = fichier()
    const { d, v1 } = await v1Validee(db, f)
    expect((await media(db, v1)).drive_revision).toBeNull()
    await observer(db, [{ id: f, revision: null }])
    const { v2: v, diff } = await v2(db, d, f)
    expect((await media(db, v)).drive_revision).toBeNull()
    expect(diff.changed.map((e) => (e as { kind: string }).kind)).toContain('media')
    expect(diff.unchanged.map((e) => (e as { kind: string }).kind)).not.toContain('media')
    expect(await reportes(db, v)).toBe(0)
  })
})

describe('BAR-224 : contenu modifié pendant la validation', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('média validé puis modifié dans Drive : plus prêt, marquage « publiée » refusé ; retour à la révision validée : publiable', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a' }])
    const { d, v1 } = await v1Validee(db, f)
    expect((await etatPublication(db, U_M1, d)).state).toBe('ready')

    await observer(db, [{ id: f, revision: 'h:b' }])
    expect(await etatMedia(db, U_M1, v1)).toBe('content_changed')
    expect(await etatPublication(db, U_M1, d)).toMatchObject({
      state: 'content_changed',
      content_changed_count: 1,
    })
    await refus(publier(db, d), 'publication_media_changed')

    // BAR-490 : « publiée » exige aussi le type lu par drive-media.
    await observer(db, [{ id: f, revision: 'h:a', mime_type: 'image/jpeg' }])
    expect(await etatMedia(db, U_M1, v1)).toBe('validated')
    await publier(db, d)
    expect(await etatPublication(db, U_M1, d)).toMatchObject({ state: 'published' })
  })

  it('votes reportés puis fichier modifié : la v2 n’est pas publiable', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a' }])
    const { d } = await v1Validee(db, f)
    const { v2: v } = await v2(db, d, f)
    expect(await reportes(db, v)).toBe(2)
    await observer(db, [{ id: f, revision: 'h:c' }])
    expect(await etatMedia(db, U_ADMIN, v)).toBe('content_changed')
    await refus(publier(db, d), 'publication_media_changed')
  })

  it('un veto reste prioritaire sur « contenu modifié »', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a' }])
    const s = await enregistrer(db, contenu(f, 'Légende'))
    await envoyer(db, s.decision_id, s.version_id)
    const e = (await media(db, s.version_id)).id
    await as(db, U_M1, () =>
      db.query(`select public.cast_element_vote($1, $2, $3, 'veto', 'Non')`, [s.decision_id, s.version_id, e])
    )
    await observer(db, [{ id: f, revision: 'h:b' }])
    expect(await etatMedia(db, U_M1, s.version_id)).toBe('blocked')
    expect((await etatPublication(db, U_M1, s.decision_id)).state).toBe('blocked')
  })

  it('révision inconnue à la création : une révision connue lue ensuite n’est pas un changement ; un remplacement ultérieur, si', async () => {
    const f = fichier()
    const { d, v1 } = await v1Validee(db, f)
    await observer(db, [{ id: f, revision: 'h:a' }])
    expect(await etatMedia(db, U_M1, v1)).toBe('validated')
    await observer(db, [{ id: f, revision: 'h:b' }])
    expect(await etatMedia(db, U_M1, v1)).toBe('content_changed')
    await refus(publier(db, d), 'publication_media_changed')
  })

  it('anciens liens repris (legacy_url) : empreinte inchangée par la migration', async () => {
    const legacy = await val<string>(
      db,
      `select public.decision_element_fingerprint(row(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'media', 1,
         null, null, null, 'photo', 'post', 'https://example.org/a.jpg', null, null, null, null, null, null, '', now(), null,
         ${BB})::public.decision_elements) as v` // BAR-1168 : band_id, dernière colonne de la ligne
    )
    const attendu = await val<string>(
      db,
      `select md5(jsonb_build_array('media', jsonb_build_array('legacy:https://example.org/a.jpg', 'post'))::text) as v`
    )
    expect(legacy).toBe(attendu)
  })
})

describe('BAR-224 : retour arrière', () => {
  it('le retour arrière s’applique sur une base avec révisions, puis la migration se rejoue', async () => {
    const db = await base()
    try {
      const f = fichier()
      await observer(db, [{ id: f, revision: 'h:a' }])
      const { d } = await v1Validee(db, f)
      await db.exec(ROLLBACK_MULTI_GROUPE)
      await db.exec(RB)
      expect(await val<boolean>(db, `select to_regclass('public.drive_file_revisions') is null as v`)).toBe(
        true
      )
      const etat = () =>
        as(db, U_M1, () =>
          val<string>(
            db,
            `select state as v from public.decision_publication_states where decision_id = $1`,
            [d]
          )
        )
      expect(await etat()).toBe('ready')
      await publier(db, d)
      expect(await etat()).toBe('published')
      await db.exec(read(`supabase/migrations/${MIGRATION}`))
      expect(
        await val<boolean>(db, `select to_regclass('public.drive_file_revisions') is not null as v`)
      ).toBe(true)
    } finally {
      await db.close()
    }
  }, 120_000)
})
