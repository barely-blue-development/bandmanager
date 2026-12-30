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
// BAR-1168 : jeux de données d'un seul groupe (Barely Blue) sur le schéma multi-groupe.
const UN_GROUPE = read('supabase/tests/harness/un_groupe.sql')
// BAR-1168 : sur la chaîne complète, le multi-groupe s'annule d'abord (ordre
// réaliste d'un retour arrière), avant celui d'une migration plus ancienne.
const ROLLBACK_MULTI_GROUPE = read('supabase/rollback/20261230120000_multi_groupe_base_rollback.sql')
const FINGERPRINT = read('supabase/tests/harness/schema_fingerprint.sql')
const MIGRATION = '20261217160000_decisions_media_drive_envoi.sql'
const RB = read('supabase/rollback/20261217160000_decisions_media_drive_envoi_rollback.sql')
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()

const uid = (n: number) => `00000000-0000-0000-0000-000000466${String(n).padStart(3, '0')}`
const U_AUTEUR = uid(1)
const U_ADMIN = uid(2)
const U_M1 = uid(3)

const MEMBRES = `
  update public.app_users set is_active = false;
  insert into public.app_users (email, name, role, is_active) values
    ('auteur@bar466.test','Auteur','member',true),
    ('admin@bar466.test','Admin','admin',true),
    ('m1@bar466.test','M1','member',true);
  insert into auth.users (id, email, email_confirmed_at) values
    ('${U_AUTEUR}','auteur@bar466.test',now()),
    ('${U_ADMIN}','admin@bar466.test',now()),
    ('${U_M1}','m1@bar466.test',now());
  insert into public.app_user_identities (auth_uid, email) values
    ('${U_AUTEUR}','auteur@bar466.test'),
    ('${U_ADMIN}','admin@bar466.test'),
    ('${U_M1}','m1@bar466.test')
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

// BAR-1168 : sur le schéma multi-groupe, les fonctions de révision Drive prennent
// le groupe en premier paramètre (drive-media le déduit du JWT, BAR-1172) ; les
// jeux de données de ce fichier sont ceux de Barely Blue (un_groupe.sql).
const BB = `(select id from public.bands where slug = 'barely-blue')`

/** Comme drive-media : rôle service_role, après le contrôle du membre. */
async function observer(
  db: PGlite,
  items: { id: string; revision: string | null; mime_type?: string | null }[]
) {
  // Après le retour arrière du multi-groupe, la signature d'avant (sans groupe).
  const multiGroupe = await val<boolean>(
    db,
    `select to_regprocedure('public.drive_media_record_revisions(uuid, jsonb)') is not null as v`
  )
  await db.exec('set role service_role')
  try {
    await db.query(
      multiGroupe
        ? `select public.drive_media_record_revisions(${BB}, $1::jsonb)`
        : `select public.drive_media_record_revisions($1::jsonb)`,
      [JSON.stringify(items)]
    )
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
const fichier = () => `drv466_${String(++compteur).padStart(4, '0')}_XXXXXX`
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
const publier = (db: PGlite, d: string) =>
  as(db, U_AUTEUR, () => db.query(`select public.mark_publication_published($1, null, null)`, [d]))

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
/** Votes reportés sur le média du fichier donné dans une version. */
const reportes = (db: PGlite, version: string, fileId: string) =>
  val<number>(
    db,
    `select count(*)::int as v from public.decision_element_votes vo
       join public.decision_elements e on e.id = vo.element_id
      where vo.version_id = $1 and e.drive_file_id = $2 and vo.carried_from is not null`,
    [version, fileId]
  )
const reportesHorsMedia = (db: PGlite, version: string) =>
  val<number>(
    db,
    `select count(*)::int as v from public.decision_element_votes vo
       join public.decision_elements e on e.id = vo.element_id
      where vo.version_id = $1 and e.kind <> 'media' and vo.carried_from is not null`,
    [version]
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
  await db.exec(UN_GROUPE)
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

describe('BAR-466 : envoi d’un brouillon non réenregistré après un changement dans Drive', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('fichier modifié entre l’enregistrement et l’envoi : aucun vote reporté sur le média', async () => {
    const { f, d, v1, v2, avant, envoi } = await v2NonReenregistree(db)
    // À l'enregistrement, le brouillon portait encore l'ancienne révision.
    expect(avant.drive_revision).toBe('h:a')
    expect(avant.fingerprint).toBe((await medias(db, v1))[0].fingerprint)

    expect(await reportes(db, v2, f)).toBe(0)
    // La date de publication, elle, n'a pas changé : ses votes suivent.
    expect(await reportesHorsMedia(db, v2)).toBe(2)

    // Le média envoyé porte la révision lue à l'envoi ; même id qu'au brouillon.
    const apres = (await medias(db, v2))[0]
    expect(apres).toMatchObject({ id: avant.id, drive_revision: 'h:b' })
    expect(apres.fingerprint).not.toBe(avant.fingerprint)

    // Diff renvoyé par l'envoi : média « modifié », plus « inchangé ».
    expect(kinds(envoi.diff?.changed)).toContain('media')
    expect(kinds(envoi.diff?.unchanged)).not.toContain('media')

    // La v2 est à revoter, pas « contenu modifié » dès sa naissance.
    expect(await etatMedia(db, U_M1, v2, f)).toBe('pending')
    expect(await etatPublication(db, U_M1, d)).toMatchObject({
      state: 'in_review',
      content_changed_count: 0,
    })
  })

  it('fichier inchangé : les votes du média sont reportés comme avant', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a' }])
    const { d } = await v1Validee(db, [f])
    const s = await enregistrer(db, contenu([f], 'Légende v2'), d)
    await observer(db, [{ id: f, revision: 'h:a' }])
    const envoi = await envoyer(db, d, s.version_id)
    expect(kinds(envoi.diff?.unchanged)).toContain('media')
    expect(await reportes(db, s.version_id, f)).toBe(2)
    expect(await etatMedia(db, U_M1, s.version_id, f)).toBe('validated')
  })

  it('deux médias, un seul modifié : seul le média inchangé garde ses votes', async () => {
    const [f1, f2] = [fichier(), fichier()]
    await observer(db, [
      { id: f1, revision: 'h:a' },
      { id: f2, revision: 'h:a' },
    ])
    const { d } = await v1Validee(db, [f1, f2])
    const s = await enregistrer(db, contenu([f1, f2], 'Légende v2'), d)
    await observer(db, [{ id: f2, revision: 'm:0123456789abcdef0123456789abcdef' }])
    await envoyer(db, d, s.version_id)
    expect(await reportes(db, s.version_id, f1)).toBe(2)
    expect(await reportes(db, s.version_id, f2)).toBe(0)
    expect(await etatMedia(db, U_M1, s.version_id, f1)).toBe('validated')
    expect(await etatMedia(db, U_M1, s.version_id, f2)).toBe('pending')
    expect((await medias(db, s.version_id)).map((m) => m.drive_revision)).toEqual([
      'h:a',
      'm:0123456789abcdef0123456789abcdef',
    ])
  })

  it('révision inconnue à l’envoi : jamais de report', async () => {
    const f = fichier()
    const { d } = await v1Validee(db, [f])
    const s = await enregistrer(db, contenu([f], 'Légende v2'), d)
    await observer(db, [{ id: f, revision: null }])
    await envoyer(db, d, s.version_id)
    expect((await medias(db, s.version_id))[0].drive_revision).toBeNull()
    expect(await reportes(db, s.version_id, f)).toBe(0)
  })

  it('révision inconnue en v1, connue seulement à l’envoi de la v2 : pas de report (rien ne prouve que le contenu est le même)', async () => {
    const f = fichier()
    const { d, v1 } = await v1Validee(db, [f])
    const s = await enregistrer(db, contenu([f], 'Légende v2'), d)
    await observer(db, [{ id: f, revision: 'h:a' }])
    await envoyer(db, d, s.version_id)
    expect((await medias(db, v1))[0].drive_revision).toBeNull()
    expect((await medias(db, s.version_id))[0].drive_revision).toBe('h:a')
    expect(await reportes(db, s.version_id, f)).toBe(0)
    expect(await etatMedia(db, U_M1, s.version_id, f)).toBe('pending')
  })

  it('première version : le média envoyé porte la révision lue à l’envoi et n’est pas « contenu modifié »', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a' }])
    const s = await enregistrer(db, contenu([f], 'Légende'))
    await observer(db, [{ id: f, revision: 'h:b' }])
    await envoyer(db, s.decision_id, s.version_id)
    expect((await medias(db, s.version_id))[0].drive_revision).toBe('h:b')
    expect(await etatMedia(db, U_M1, s.version_id, f)).toBe('pending')
    await toutOk(db, U_ADMIN, s.decision_id, s.version_id)
    await toutOk(db, U_M1, s.decision_id, s.version_id)
    expect((await etatPublication(db, U_M1, s.decision_id)).state).toBe('ready')
  })

  it('renvoyer une version déjà envoyée ne recrée rien', async () => {
    const { d, v2 } = await v2NonReenregistree(db)
    const avant = await medias(db, v2)
    const f = avant[0].drive_file_id
    await observer(db, [{ id: f, revision: 'h:c' }])
    const envoi = await envoyer(db, d, v2)
    expect(envoi.diff).toBeNull()
    expect(await medias(db, v2)).toEqual(avant)
  })

  it('les droits ne changent pas : un autre membre ne peut pas envoyer le brouillon, et rien n’est recalé', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a' }])
    const { d } = await v1Validee(db, [f])
    const s = await enregistrer(db, contenu([f], 'Légende v2'), d)
    await observer(db, [{ id: f, revision: 'h:b' }])
    await refus(envoyer(db, d, s.version_id, U_ADMIN), /decision_version_not_found|decision_publication_forbidden/)
    await refus(envoyer(db, d, s.version_id, U_M1), /decision_version_not_found|decision_publication_forbidden/)
    expect((await medias(db, s.version_id))[0].drive_revision).toBe('h:a')
    // Aucun moyen pour le client d'écrire un élément ou une révision.
    await as(db, U_AUTEUR, async () => {
      await refus(
        db.query(`update public.decision_elements set drive_revision = 'h:b' where version_id = $1`, [
          s.version_id,
        ]),
        /permission denied/
      )
      await refus(
        db.query(`delete from public.decision_elements where version_id = $1`, [s.version_id]),
        /permission denied/
      )
    })
  })
})

const DOC = 'application/vnd.google-apps.document'

describe('BAR-466 : type MIME observé par drive-media (drive_media_record_revisions)', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  const ligne = (f: string) =>
    db
      .query<{
        revision: string | null
        mime_type: string | null
      }>(`select revision, mime_type from public.drive_file_revisions where drive_file_id = $1`, [f])
      .then((r) => r.rows[0])

  it('type enregistré en minuscules ; une observation sans type ne l’efface pas ; ancien format accepté', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a', mime_type: 'Image/JPEG' }])
    expect(await ligne(f)).toEqual({ revision: 'h:a', mime_type: 'image/jpeg' })
    await observer(db, [{ id: f, revision: 'h:b', mime_type: null }])
    expect(await ligne(f)).toEqual({ revision: 'h:b', mime_type: 'image/jpeg' })
    // drive-media BAR-224 (sans la clé mime_type) : toujours accepté.
    await observer(db, [{ id: f, revision: 'h:c' }])
    expect(await ligne(f)).toEqual({ revision: 'h:c', mime_type: 'image/jpeg' })
  })

  it('type hors format refusé en bloc, rien enregistré', async () => {
    const f = fichier()
    for (const mime of ['image', 'image/jpeg; x=1', '<b>/x', `image/${'a'.repeat(128)}`]) {
      await refus(observer(db, [{ id: f, revision: 'h:a', mime_type: mime }]), 'drive_revisions_invalid')
    }
    await refus(
      db.query(`select public.drive_media_record_revisions(${BB}, $1::jsonb)`, [
        JSON.stringify([{ id: f, revision: 'h:a', mime_type: 42 }]),
      ]),
      'drive_revisions_invalid'
    )
    expect(await ligne(f)).toBeUndefined()
  })

  it('un membre ne lit pas le type et n’appelle pas le contrôle', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: null, mime_type: DOC }])
    await as(db, U_AUTEUR, async () => {
      await refus(db.query(`select mime_type from public.drive_file_revisions`), /permission denied/)
      await refus(
        db.query(`select public.decision_element_media_type_invalid(${BB}, $1, 'photo')`, [f]),
        /permission denied/
      )
    })
  })
})

describe('BAR-466 : un fichier qui n’est ni une photo ni une vidéo ne se publie pas', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('enregistrement refusé pour un Google Doc annoncé comme photo', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: null, mime_type: DOC }])
    await refus(enregistrer(db, contenu([f], 'Doc')), 'publication_media_type_invalid')
  })

  it('enregistrement refusé si le type annoncé contredit celui lu dans Drive', async () => {
    const [video, photo] = [fichier(), fichier()]
    await observer(db, [
      { id: video, revision: 'h:a', mime_type: 'video/mp4' },
      { id: photo, revision: 'h:a', mime_type: 'image/png' },
    ])
    await refus(enregistrer(db, contenu([video], 'Vidéo dite photo')), 'publication_media_type_invalid')
    await refus(enregistrer(db, contenu([photo], 'Photo dite vidéo', 'video')), 'publication_media_type_invalid')
    // Types cohérents : accepté.
    await enregistrer(db, contenu([video], 'Vidéo', 'video'))
    await enregistrer(db, contenu([photo], 'Photo'))
  })

  it('type inconnu (fichier jamais lu) : accepté, comme une révision inconnue', async () => {
    const s = await enregistrer(db, contenu([fichier()], 'Jamais lu'))
    expect(s.version_id).toBeTruthy()
  })

  it('type lu entre l’enregistrement et l’envoi : envoi refusé, brouillon intact', async () => {
    const f = fichier()
    const s = await enregistrer(db, contenu([f], 'Doc pas encore lu'))
    await observer(db, [{ id: f, revision: null, mime_type: DOC }])
    await refus(envoyer(db, s.decision_id, s.version_id), 'publication_media_type_invalid')
    expect(
      await val<string>(db, `select status::text as v from public.decisions where id = $1`, [s.decision_id])
    ).toBe('draft')
    expect(await medias(db, s.version_id)).toHaveLength(1)
  })

  it('type lu seulement après l’envoi : « publiée » refusé même si tout est validé', async () => {
    const f = fichier()
    const { d } = await v1Validee(db, [f])
    expect((await etatPublication(db, U_M1, d)).state).toBe('ready')
    await observer(db, [{ id: f, revision: null, mime_type: DOC }])
    await refus(publier(db, d), 'publication_media_type_invalid')
    expect(
      await val<number>(db, `select count(*)::int as v from public.decision_results where decision_id = $1`, [d])
    ).toBe(0)
  })

  it('photo et vidéo lues comme telles : publiables', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a', mime_type: 'image/heic' }])
    const { d } = await v1Validee(db, [f])
    await publier(db, d)
    expect((await etatPublication(db, U_M1, d)).state).toBe('published')
  })
})

async function empreinte(db: PGlite) {
  const rows = (await db.exec(FINGERPRINT)).at(-1)!.rows as { part: string; h: string }[]
  return Object.fromEntries(rows.map((r) => [r.part, r.h]))
}

describe('BAR-466 : retour arrière', () => {
  it('remet exactement le schéma d’avant la migration (empreinte du catalogue)', async () => {
    const avant = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
    const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
    try {
      for (const [base_, jusque] of [
        [avant, (m: string) => m < MIGRATION],
        [db, (m: string) => m <= MIGRATION],
      ] as const) {
        await base_.exec(SHELL)
        for (const f of MIGRATIONS.filter(jusque)) await base_.exec(read(`supabase/migrations/${f}`))
      }
      await db.exec(RB)
      expect(await empreinte(db)).toEqual(await empreinte(avant))
    } finally {
      await avant.close()
      await db.close()
    }
  }, 120_000)

  it('le retour arrière remet le report par empreinte stockée, puis la migration se rejoue', async () => {
    const db = await base()
    try {
      const doc = fichier()
      await observer(db, [{ id: doc, revision: null, mime_type: DOC }])
      await db.exec(ROLLBACK_MULTI_GROUPE)
      await db.exec(RB)
      expect(
        await val<boolean>(
          db,
          `select to_regprocedure('public.decision_element_media_type_invalid(text, public.media_type)') is null as v`
        )
      ).toBe(true)
      // drive-media BAR-466 (avec mime_type) reste compatible avec la fonction rétablie.
      await observer(db, [{ id: fichier(), revision: 'h:a', mime_type: 'image/jpeg' }])
      // Plus de refus du type : retour au comportement de BAR-224.
      await enregistrer(db, contenu([doc], 'Doc'))
      // Ancien comportement (BAR-224 seul) : votes reportés malgré le changement.
      const avant = await v2NonReenregistree(db)
      expect(await reportes(db, avant.v2, avant.f)).toBe(2)
      expect((await medias(db, avant.v2))[0].drive_revision).toBe('h:a')

      await db.exec(read(`supabase/migrations/${MIGRATION}`))
      await observer(db, [{ id: doc, revision: null, mime_type: DOC }])
      await refus(enregistrer(db, contenu([doc], 'Doc')), 'publication_media_type_invalid')
      const apres = await v2NonReenregistree(db)
      expect(await reportes(db, apres.v2, apres.f)).toBe(0)
      expect((await medias(db, apres.v2))[0].drive_revision).toBe('h:b')
    } finally {
      await db.close()
    }
  }, 120_000)
})
