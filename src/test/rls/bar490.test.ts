// @vitest-environment node
// Tests BAR-490 (suite de BAR-466, migration 20261217200000) : au marquage
// « publiée », chaque média Drive de la dernière version doit avoir un type
// observé par drive-media (drive_file_revisions.mime_type), que sa révision
// soit connue ou non. Enregistrement et envoi inchangés (type inconnu accepté).
// Type et révision toujours fournis par la base (drive-media, service_role),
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
const MIGRATION = '20261217200000_decisions_publication_media_non_verifie.sql'
const RB = read('supabase/rollback/20261217200000_decisions_publication_media_non_verifie_rollback.sql')
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()

const uid = (n: number) => `00000000-0000-0000-0000-000000490${String(n).padStart(3, '0')}`
const U_AUTEUR = uid(1)
const U_ADMIN = uid(2)
const U_M1 = uid(3)

const MEMBRES = `
  update public.app_users set is_active = false;
  insert into public.app_users (email, name, role, is_active) values
    ('auteur@bar490.test','Auteur','member',true),
    ('admin@bar490.test','Admin','admin',true),
    ('m1@bar490.test','M1','member',true);
  insert into auth.users (id, email, email_confirmed_at) values
    ('${U_AUTEUR}','auteur@bar490.test',now()),
    ('${U_ADMIN}','admin@bar490.test',now()),
    ('${U_M1}','m1@bar490.test',now());
  insert into public.app_user_identities (auth_uid, email) values
    ('${U_AUTEUR}','auteur@bar490.test'),
    ('${U_ADMIN}','admin@bar490.test'),
    ('${U_M1}','m1@bar490.test')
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
const DATE_PUBLICATION = enJours(5)
let compteur = 0
/** Un fichier Drive par scénario (les révisions observées sont globales). */
const fichier = () => `drv490_${String(++compteur).padStart(4, '0')}_XXXXXX`
const contenu = (fichiers: string[], caption: string, mediaType: 'photo' | 'video' = 'photo') => ({
  media: fichiers.map((f) => ({ drive_file_id: f, media_type: mediaType, format: 'post' })),
  caption,
  publication_date: DATE_PUBLICATION,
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
const publier = (db: PGlite, d: string, who = U_AUTEUR) =>
  as(db, who, () => db.query(`select public.mark_publication_published($1, null, null)`, [d]))
const etat = (db: PGlite, d: string) =>
  as(db, U_M1, () =>
    val<string>(db, `select state as v from public.decision_publication_states where decision_id = $1`, [d])
  )
const resultats = (db: PGlite, d: string) =>
  val<number>(db, `select count(*)::int as v from public.decision_results where decision_id = $1`, [d])
const statut = (db: PGlite, d: string) =>
  val<string>(db, `select status::text as v from public.decisions where id = $1`, [d])

/** Publication enregistrée, envoyée et validée par les deux votants (admin, m1). */
async function validee(db: PGlite, fichiers: string[], mediaType: 'photo' | 'video' = 'photo') {
  const s = await enregistrer(db, contenu(fichiers, 'Légende', mediaType))
  await envoyer(db, s.decision_id, s.version_id)
  await toutOk(db, U_ADMIN, s.decision_id, s.version_id)
  await toutOk(db, U_M1, s.decision_id, s.version_id)
  expect(await etat(db, s.decision_id)).toBe('ready')
  return s.decision_id
}

async function base() {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of MIGRATIONS) await db.exec(read(`supabase/migrations/${f}`))
  await db.exec(UN_GROUPE)
  await db.exec(MEMBRES)
  return db
}

describe('BAR-490 : « publiée » refusé pour un média Drive dont le type n’a jamais été lu', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('fichier jamais lu : enregistrement et envoi acceptés, « publiée » refusé ; accepté après une observation image/jpeg', async () => {
    const f = fichier()
    const d = await validee(db, [f])
    await refus(publier(db, d), 'publication_media_unverified')
    expect(await resultats(db, d)).toBe(0)
    expect(await statut(db, d)).toBe('open')

    await observer(db, [{ id: f, revision: 'h:a', mime_type: 'image/jpeg' }])
    await publier(db, d)
    expect(await etat(db, d)).toBe('published')
    expect(await resultats(db, d)).toBe(1)
  })

  it('révision connue mais type inconnu (fichier lu avant 20261217160000) : refusé, puis accepté une fois le type lu', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a' }])
    const d = await validee(db, [f])
    await refus(publier(db, d), 'publication_media_unverified')
    // Une nouvelle lecture sans type ne suffit pas.
    await observer(db, [{ id: f, revision: 'h:a', mime_type: null }])
    await refus(publier(db, d), 'publication_media_unverified')
    // Même révision, type enfin lu (miniature ou /check) : accepté.
    await observer(db, [{ id: f, revision: 'h:a', mime_type: 'image/jpeg' }])
    await publier(db, d)
    expect(await etat(db, d)).toBe('published')
  })

  it('un seul média sur deux sans type : refusé', async () => {
    const [f1, f2] = [fichier(), fichier()]
    await observer(db, [{ id: f1, revision: 'h:a', mime_type: 'image/png' }])
    const d = await validee(db, [f1, f2])
    await refus(publier(db, d), 'publication_media_unverified')
    await observer(db, [{ id: f2, revision: null, mime_type: 'image/webp' }])
    await publier(db, d)
    expect(await etat(db, d)).toBe('published')
  })

  it('l’administrateur est soumis au même contrôle', async () => {
    const f = fichier()
    const d = await validee(db, [f])
    await refus(publier(db, d, U_ADMIN), 'publication_media_unverified')
    await observer(db, [{ id: f, revision: 'h:a', mime_type: 'video/mp4' }])
    // Le type lu contredit « photo » : l'autre refus, plus précis, prend le relais.
    await refus(publier(db, d, U_ADMIN), 'publication_media_type_invalid')
    expect(await resultats(db, d)).toBe(0)
  })

  it('vidéo lue comme telle, révision inconnue : acceptée (seul le type compte)', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: null, mime_type: 'video/mp4' }])
    const d = await validee(db, [f], 'video')
    await publier(db, d)
    expect(await etat(db, d)).toBe('published')
  })

  it('relecture juste avant le marquage : un contenu modifié depuis le vote est refusé', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a' }])
    const d = await validee(db, [f])
    // /check lancé par l'écran avant l'appel : nouveau type ET nouvelle révision.
    await observer(db, [{ id: f, revision: 'h:b', mime_type: 'image/jpeg' }])
    await refus(publier(db, d), 'publication_media_changed')
    expect(await resultats(db, d)).toBe(0)
  })

  it('ordre des refus : type inconnu en dernier (rouvrir l’aperçu ne règle pas les autres)', async () => {
    // Type invalide sur un média, type inconnu sur l'autre.
    const [doc, inconnu] = [fichier(), fichier()]
    const d1 = await validee(db, [doc, inconnu])
    await observer(db, [{ id: doc, revision: null, mime_type: 'application/vnd.google-apps.document' }])
    await refus(publier(db, d1), 'publication_media_type_invalid')

    // Contenu modifié sur un média, type inconnu sur l'autre.
    const [modifie, inconnu2] = [fichier(), fichier()]
    await observer(db, [{ id: modifie, revision: 'h:a', mime_type: 'image/jpeg' }])
    const d2 = await validee(db, [modifie, inconnu2])
    await observer(db, [{ id: modifie, revision: 'h:b' }])
    await refus(publier(db, d2), 'publication_media_changed')

    // Validation incomplète, type inconnu.
    const s = await enregistrer(db, contenu([fichier()], 'Pas encore validée'))
    await envoyer(db, s.decision_id, s.version_id)
    await refus(publier(db, s.decision_id), 'publication_not_ready')
  })

  it('le membre ne peut pas écrire le type lui-même', async () => {
    const f = fichier()
    const d = await validee(db, [f])
    await as(db, U_AUTEUR, async () => {
      await refus(
        db.query(`select public.drive_media_record_revisions(${BB}, $1::jsonb)`, [
          JSON.stringify([{ id: f, revision: 'h:a', mime_type: 'image/jpeg' }]),
        ]),
        /permission denied/
      )
      await refus(
        db.query(
          `insert into public.drive_file_revisions (drive_file_id, mime_type) values ($1, 'image/jpeg')`,
          [f]
        ),
        /permission denied/
      )
      await refus(
        db.query(`update public.drive_file_revisions set mime_type = 'image/jpeg' where drive_file_id = $1`, [
          f,
        ]),
        /permission denied/
      )
    })
    await refus(publier(db, d), 'publication_media_unverified')
  })

  it('les autres refus sont inchangés : non-auteur, validation incomplète', async () => {
    const f = fichier()
    await observer(db, [{ id: f, revision: 'h:a', mime_type: 'image/jpeg' }])
    const d = await validee(db, [f])
    await refus(publier(db, d, U_M1), 'decision_publish_forbidden')

    const g = fichier()
    await observer(db, [{ id: g, revision: 'h:a', mime_type: 'image/jpeg' }])
    const s = await enregistrer(db, contenu([g], 'Pas encore validée'))
    await envoyer(db, s.decision_id, s.version_id)
    await refus(publier(db, s.decision_id), 'publication_not_ready')
  })
})

async function empreinte(db: PGlite) {
  const rows = (await db.exec(FINGERPRINT)).at(-1)!.rows as { part: string; h: string }[]
  return Object.fromEntries(rows.map((r) => [r.part, r.h]))
}

describe('BAR-490 : retour arrière', () => {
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

  it('après le retour arrière, un média jamais lu se publie ; la migration se rejoue', async () => {
    const db = await base()
    try {
      await db.exec(ROLLBACK_MULTI_GROUPE)
      await db.exec(RB)
      const d1 = await validee(db, [fichier()])
      await publier(db, d1)
      expect(await etat(db, d1)).toBe('published')

      await db.exec(read(`supabase/migrations/${MIGRATION}`))
      const d2 = await validee(db, [fichier()])
      await refus(publier(db, d2), 'publication_media_unverified')
    } finally {
      await db.close()
    }
  }, 120_000)
})
