// @vitest-environment node
// Tests BAR-213 : Décisions lot 4 côté base. Publication validée élément par
// élément (OK / À modifier / Veto), brouillon visible de l'auteur seul, état
// calculé par le serveur, verdict figé (publiée / retirée), nouvelle version
// partielle (report des votes des éléments inchangés), échéance, reprise des
// Story / Post / Reel et retours arrière.
// Vrai Postgres (PGlite) muni de la coquille Supabase, migrations rejouées dans
// l'ordre de la CLI ; appels sous le rôle authenticated, comme l'app.
// Règles : document « parcours-lot4 » de BAR-209 (recommandations de Zoé).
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
const REPRISE = '20261212200200_decisions_lot4_reprise_publications.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()
const AVANT_REPRISE = MIGRATIONS.slice(0, MIGRATIONS.indexOf(REPRISE))
const APRES_REPRISE = MIGRATIONS.slice(MIGRATIONS.indexOf(REPRISE) + 1)
const RB_REPRISE = read('supabase/rollback/20261212200200_decisions_lot4_reprise_publications_rollback.sql')
const RB_DURCISSEMENT = read(
  'supabase/rollback/20261212200150_decisions_lot4_brouillons_durcissement_rollback.sql'
)
const RB_PUBLICATION = read('supabase/rollback/20261212200100_decisions_lot4_publication_rollback.sql')
const RB_TYPES = read('supabase/rollback/20261212200000_decisions_lot4_types_rollback.sql')

const uid = (n: number) => `00000000-0000-0000-0000-000000213${String(n).padStart(3, '0')}`
const U_AUTEUR = uid(1)
const U_ADMIN = uid(2)
const U_M1 = uid(3)
const U_M2 = uid(4)
const U_M3 = uid(5)
const U_ANCIEN = uid(6) // ancien membre (is_active = false)

const MEMBRES = `
  insert into public.app_users (email, name, role, is_active) values
    ('auteur@bar213.test','Auteur','member',true),
    ('admin@bar213.test','Admin','admin',true),
    ('m1@bar213.test','M1','member',true),
    ('m2@bar213.test','M2','member',true),
    ('m3@bar213.test','M3','member',true),
    ('ancien@bar213.test','Ancien','member',false);
  insert into auth.users (id, email, email_confirmed_at) values
    ('${U_AUTEUR}','auteur@bar213.test',now()),
    ('${U_ADMIN}','admin@bar213.test',now()),
    ('${U_M1}','m1@bar213.test',now()),
    ('${U_M2}','m2@bar213.test',now()),
    ('${U_M3}','m3@bar213.test',now()),
    ('${U_ANCIEN}','ancien@bar213.test',now());
  insert into public.app_user_identities (auth_uid, email) values
    ('${U_AUTEUR}','auteur@bar213.test'),
    ('${U_ADMIN}','admin@bar213.test'),
    ('${U_M1}','m1@bar213.test'),
    ('${U_M2}','m2@bar213.test'),
    ('${U_M3}','m3@bar213.test'),
    ('${U_ANCIEN}','ancien@bar213.test')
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

async function base(opts: { seed?: string; reprise?: boolean } = {}) {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of AVANT_REPRISE) await db.exec(read(`supabase/migrations/${f}`))
  await db.exec(MEMBRES)
  if (opts.seed) await db.exec(opts.seed)
  if (opts.reprise !== false) {
    await db.exec(read(`supabase/migrations/${REPRISE}`))
    for (const f of APRES_REPRISE) await db.exec(read(`supabase/migrations/${f}`))
    await db.exec(UN_GROUPE)
    // BAR-224 : révisions déjà lues par drive-media (sinon, révision inconnue,
    // aucun vote de média n'est reporté). Scénarios dédiés : bar224.test.ts.
    await db.exec(REVISIONS_CONNUES)
  }
  return db
}

/** Attend un refus dont le message est exactement `code` (lisible par decision-errors.ts). */
async function refus(p: Promise<unknown>, code: string | RegExp) {
  await expect(p).rejects.toThrow(typeof code === 'string' ? new RegExp(`^${code}$`) : code)
}

// BAR-490 : avec le type lu, sans quoi « publiée » est refusé (publication_media_unverified).
const REVISIONS_CONNUES = `insert into public.drive_file_revisions (drive_file_id, revision, mime_type) values
  ('drivePhoto1_AAAAAAAA', 'h:rev1', 'image/jpeg'), ('drivePhoto2_BBBBBBBB', 'h:rev1', 'image/jpeg'),
  ('driveVideo1_CCCCCCCC', 'h:rev1', 'video/mp4');`

const enJours = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()
// BAR-653 : les dates « fixes » des tests sont posées deux ans plus tard que l'année en cours.
// Une date figée (2027-01-15…) finit par passer dans le passé, et la base applique alors une autre
// règle (publication_date_in_past) et le test échoue à partir de ce jour. Le jour et l'heure restent
// fixes (janvier et février = heure d'hiver à Paris).
const AN = new Date().getUTCFullYear() + 2
const PHOTO1 = 'drivePhoto1_AAAAAAAA'
const PHOTO2 = 'drivePhoto2_BBBBBBBB'
const VIDEO1 = 'driveVideo1_CCCCCCCC'

type Media = Record<string, unknown>
const photo = (id: string, format = 'post'): Media => ({
  drive_file_id: id,
  name: `${id}.jpg`,
  mime_type: 'image/jpeg',
  media_type: 'photo',
  format,
})
const contenu = (over: Record<string, unknown> = {}) => ({
  media: [photo(PHOTO1), photo(PHOTO2)],
  caption: 'Merci Bercy ! On remet ça samedi.',
  tags: ['#live', '#rock', '@salle'],
  music: { title: 'Titre', artist: 'Le groupe', url: 'https://example.org/titre' },
  publication_date: enJours(5),
  ...over,
})

interface Sauvee {
  decision_id: string
  version_id: string
  version_number: number
  status: string
  diff: Record<string, unknown> | null
}
const enregistrer = (
  db: PGlite,
  who: string,
  content: unknown,
  opts: { decision?: string | null; title?: string | null; cle?: string | null } = {}
) =>
  as(
    db,
    who,
    async () =>
      (
        await db.query<{ v: Sauvee }>(`select public.save_publication($1, $2, $3::jsonb, $4) as v`, [
          opts.decision ?? null,
          opts.title === undefined ? 'Post du concert' : opts.title,
          JSON.stringify(content),
          opts.cle ?? null,
        ])
      ).rows[0].v
  )
const envoyer = (db: PGlite, who: string, d: string, v: string, deadline: string | null = null) =>
  as(
    db,
    who,
    async () =>
      (
        await db.query<{ v: Record<string, unknown> }>(`select public.submit_publication($1, $2, $3) as v`, [
          d,
          v,
          deadline,
        ])
      ).rows[0].v
  )

/** Éléments d'une version (lus hors API), dans l'ordre d'affichage. */
const elements = async (db: PGlite, version: string) =>
  (
    await db.query<{
      id: string
      kind: string
      position: number
      fingerprint: string
      drive_file_id: string | null
    }>(
      `select e.id, e.kind::text as kind, e.position, e.fingerprint, e.drive_file_id from public.decision_elements e
        where e.version_id = $1 order by e.kind, e.position`,
      [version]
    )
  ).rows
const el = async (db: PGlite, version: string, kind: string, position = 1) =>
  (await elements(db, version)).find((e) => e.kind === kind && e.position === position)!.id

const voter = (
  db: PGlite,
  who: string,
  d: string,
  v: string,
  e: string,
  value: string,
  comment: string | null = null
) =>
  as(db, who, () =>
    db.query(`select public.cast_element_vote($1, $2, $3, $4::public.decision_element_vote_value, $5)`, [
      d,
      v,
      e,
      value,
      comment,
    ])
  )
const toutOk = (db: PGlite, who: string, d: string, v: string) =>
  as(db, who, () => val<number>(db, `select public.approve_remaining_elements($1, $2) as v`, [d, v]))

const etat = (db: PGlite, who: string, d: string) =>
  as(
    db,
    who,
    async () =>
      (
        await db.query<Record<string, unknown>>(
          `select * from public.decision_publication_states where decision_id = $1`,
          [d]
        )
      ).rows[0]
  )
const etatsElements = (db: PGlite, who: string, v: string) =>
  as(
    db,
    who,
    async () =>
      (
        await db.query<Record<string, unknown>>(
          `select * from public.decision_element_states where version_id = $1 order by kind, position`,
          [v]
        )
      ).rows
  )
const publier = (db: PGlite, who: string, d: string, url: string | null = 'https://instagram.com/p/abc') =>
  as(
    db,
    who,
    async () =>
      (
        await db.query<Record<string, unknown>>(`select * from public.mark_publication_published($1, $2)`, [
          d,
          url,
        ])
      ).rows[0]
  )
const statut = (db: PGlite, d: string) =>
  val<string>(db, `select status::text as v from public.decisions where id = $1`, [d])
interface Resultat {
  verdict: string
  vote_system: string
  close_reason: string
  closed_by: string | null
  voters_count: number
  non_voters_count: number
  tally: {
    voters_expected: number
    published_url?: string | null
    elements: Array<{ kind: string; status: string }>
  }
}
const resultat = async (db: PGlite, d: string) =>
  (await db.query<Resultat>(`select * from public.decision_results where decision_id = $1`, [d])).rows[0]

/** Publication envoyée au groupe : {d, v} */
async function envoyee(db: PGlite, content = contenu()) {
  const s = await enregistrer(db, U_AUTEUR, content)
  await envoyer(db, U_AUTEUR, s.decision_id, s.version_id)
  return { d: s.decision_id, v: s.version_id }
}
const VOTANTS = [U_ADMIN, U_M1, U_M2, U_M3]

// ---------------------------------------------------------------------------
// 1. Brouillon
// ---------------------------------------------------------------------------
describe('BAR-213 : brouillon', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('enregistré à chaque étape, visible de son auteur seul (décision, versions, éléments, état)', async () => {
    const s1 = await enregistrer(
      db,
      U_AUTEUR,
      { media: [photo(PHOTO1)] },
      { cle: '00000000-0000-0000-0213-000000000001' }
    )
    expect(s1.status).toBe('draft')
    // Étape 2, même clé de création : même publication, contenu remplacé.
    const s2 = await enregistrer(
      db,
      U_AUTEUR,
      { media: [photo(PHOTO1)], caption: 'Légende' },
      {
        cle: '00000000-0000-0000-0213-000000000001',
      }
    )
    expect(s2.decision_id).toBe(s1.decision_id)
    expect(s2.version_id).toBe(s1.version_id)
    expect((await elements(db, s2.version_id)).map((e) => e.kind)).toEqual(['media', 'caption'])

    const lus = (who: string) =>
      as(db, who, async () => ({
        decisions: (await db.query(`select 1 from public.decisions where id = $1`, [s1.decision_id])).rows
          .length,
        versions: (
          await db.query(`select 1 from public.decision_versions where decision_id = $1`, [s1.decision_id])
        ).rows.length,
        elements: (
          await db.query(`select 1 from public.decision_elements where decision_id = $1`, [s1.decision_id])
        ).rows.length,
        etat: (
          await db.query(`select 1 from public.decision_publication_states where decision_id = $1`, [
            s1.decision_id,
          ])
        ).rows.length,
        tally: (await db.query(`select 1 from public.decision_element_review_tally($1)`, [s1.version_id]))
          .rows.length,
        commentaires: (
          await db.query(`select 1 from public.decision_comments where decision_id = $1`, [s1.decision_id])
        ).rows.length,
      }))
    // Note de l'auteur sur son brouillon : invisible des autres.
    await as(db, U_AUTEUR, () =>
      db.query(
        `insert into public.decision_comments (decision_id, user_id, content) values ($1, $2, 'Note')`,
        [s1.decision_id, U_AUTEUR]
      )
    )
    expect(await lus(U_AUTEUR)).toEqual({
      decisions: 1,
      versions: 1,
      elements: 2,
      etat: 1,
      tally: 2,
      commentaires: 1,
    })
    expect(await lus(U_M1)).toEqual({
      decisions: 0,
      versions: 0,
      elements: 0,
      etat: 0,
      tally: 0,
      commentaires: 0,
    })
    expect(await lus(U_ADMIN)).toEqual({
      decisions: 0,
      versions: 0,
      elements: 0,
      etat: 0,
      tally: 0,
      commentaires: 0,
    })
    expect((await etat(db, U_AUTEUR, s1.decision_id)).state).toBe('draft')
  })

  it('un brouillon ne reçoit ni vote, ni commentaire, ni modification d’un autre membre', async () => {
    const s = await enregistrer(db, U_AUTEUR, contenu())
    const e = await el(db, s.version_id, 'caption')
    await refus(voter(db, U_M1, s.decision_id, s.version_id, e, 'ok'), 'decision_not_found')
    await refus(
      as(db, U_M1, () =>
        db.query(
          `insert into public.decision_comments (decision_id, version_id, element_id, user_id, content)
                  values ($1, $2, $3, $4, 'Bien')`,
          [s.decision_id, s.version_id, e, U_M1]
        )
      ),
      /row-level security/
    )
    await refus(enregistrer(db, U_M1, contenu(), { decision: s.decision_id }), 'decision_not_found')
    await refus(envoyer(db, U_M1, s.decision_id, s.version_id), 'decision_not_found')
    await refus(
      as(db, U_ADMIN, () => db.query(`select public.close_decision($1)`, [s.decision_id])),
      'decision_not_found'
    )
    await refus(publier(db, U_ADMIN, s.decision_id), 'decision_not_found')
    // L'auteur lui-même ne vote pas, et un brouillon ne se clôt pas.
    await refus(voter(db, U_AUTEUR, s.decision_id, s.version_id, e, 'ok'), 'decision_draft')
    await refus(
      as(db, U_AUTEUR, () => db.query(`select public.close_decision($1)`, [s.decision_id])),
      'decision_draft'
    )
    // Suppression du brouillon par son auteur : possible.
    await as(db, U_AUTEUR, () => db.query(`delete from public.decisions where id = $1`, [s.decision_id]))
    expect(await statut(db, s.decision_id)).toBeNull()
  })

  it('une publication ne s’écrit que par les RPC (création, versions, éléments, statut)', async () => {
    await refus(
      as(db, U_AUTEUR, () =>
        db.query(`select public.create_decision(p_title => 'X', p_subject => 'social_post',
                    p_vote_system => 'element_review', p_auto_close_when_all_voted => false,
                    p_versions => '[{"title":"v1"}]'::jsonb)`)
      ),
      'decision_publication_rpc_required'
    )
    const s = await enregistrer(db, U_AUTEUR, contenu())
    await refus(
      as(db, U_AUTEUR, () =>
        db.query(`select public.add_decision_version($1, '{"title":"v2"}'::jsonb)`, [s.decision_id])
      ),
      'decision_publication_rpc_required'
    )
    await refus(
      as(db, U_AUTEUR, () =>
        db.query(
          `insert into public.decision_elements (decision_id, version_id, kind, position, caption, fingerprint)
                  values ($1, $2, 'caption', 1, 'x', 'x')`,
          [s.decision_id, s.version_id]
        )
      ),
      /permission denied/
    )
    await refus(
      as(db, U_AUTEUR, () =>
        db.query(`update public.decisions set status = 'open' where id = $1`, [s.decision_id])
      ),
      'decision_status_via_rpc'
    )
    // Un brouillon ne se crée pas sur une autre décision.
    const autre = await as(db, U_AUTEUR, () =>
      val<string>(
        db,
        `select (public.create_decision(p_title => 'Q', p_subject => 'question',
                         p_versions => '[{"title":"v1"}]'::jsonb)).id as v`
      )
    )
    await refus(
      as(db, U_AUTEUR, () =>
        db.query(
          `insert into public.decision_versions (decision_id, title, is_draft) values ($1, 'v2', true)`,
          [autre]
        )
      ),
      'decision_publication_rpc_required'
    )
  })
})

// ---------------------------------------------------------------------------
// 2. Contenu et envoi
// ---------------------------------------------------------------------------
describe('BAR-213 : contenu et envoi', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('aucune URL de média : un média est un id Drive', async () => {
    await refus(
      enregistrer(db, U_AUTEUR, { media: [{ ...photo(PHOTO1), thumbnail_url: 'https://lh3.google/x' }] }),
      'publication_media_url_forbidden'
    )
    await refus(
      enregistrer(db, U_AUTEUR, {
        media: [{ url: 'https://exemple.org/a.jpg', media_type: 'photo', format: 'post' }],
      }),
      'publication_media_url_forbidden'
    )
    await refus(
      enregistrer(db, U_AUTEUR, { media: [{ ...photo('court'), drive_file_id: 'court' }] }),
      'publication_media_invalid'
    )
    // BAR-212 §8 D9 : id Drive de 10 à 128 caractères [A-Za-z0-9_-].
    await refus(enregistrer(db, U_AUTEUR, { media: [photo('a'.repeat(129))] }), 'publication_media_invalid')
    await refus(enregistrer(db, U_AUTEUR, { media: [photo('abc/def../ghijk')] }), 'publication_media_invalid')
    await enregistrer(db, U_AUTEUR, { media: [photo('a'.repeat(128))] })
    // D6 : l'empreinte ne se fournit pas, ni dans le contenu ni dans la table.
    await refus(
      enregistrer(db, U_AUTEUR, { media: [{ ...photo(PHOTO1), fingerprint: 'x' }] }),
      'publication_media_invalid'
    )
    await refus(
      enregistrer(db, U_AUTEUR, { media: [photo(PHOTO1), photo(PHOTO1)] }),
      'publication_media_duplicate'
    )
    await refus(
      enregistrer(db, U_AUTEUR, {
        media: Array.from({ length: 11 }, (_, i) => photo(`driveFichier_${String(i).padStart(4, '0')}`)),
      }),
      'publication_media_too_many'
    )
  })

  it('contraintes de table (D6, D9) : empreinte recalculée, id Drive, lien musique https, ancien lien http(s)', async () => {
    const s = await enregistrer(db, U_AUTEUR, contenu())
    // Même en écriture privilégiée (hors RPC), la base impose ses règles.
    const ins = (cols: string, vals: string) =>
      db.query<{ fingerprint: string }>(
        `insert into public.decision_elements (decision_id, version_id, kind, position, ${cols}, fingerprint)
                values ($1, $2, ${vals}, 'falsifiee') returning fingerprint`,
        [s.decision_id, s.version_id]
      )
    const fp = (
      await ins('media_type, format, drive_file_id', `'media', 9, 'photo', 'post', '${'b'.repeat(40)}'`)
    ).rows[0]
    expect(fp.fingerprint).not.toBe('falsifiee')
    expect(fp.fingerprint).toMatch(/^[0-9a-f]{32}$/)
    await refus(
      ins('media_type, format, drive_file_id', `'media', 8, 'photo', 'post', '${'c'.repeat(129)}'`),
      /decision_elements_drive_file_id_check/
    )
    await refus(
      ins('media_type, format, legacy_url', `'media', 7, 'photo', 'post', 'javascript:alert(1)'`),
      /decision_elements_legacy_url_check/
    )
    await refus(
      ins('media_type, format, legacy_url', `'media', 7, 'photo', 'post', 'data:image/png;base64,AAAA'`),
      /decision_elements_legacy_url_check/
    )
    await db.query(`delete from public.decision_elements where version_id = $1 and kind = 'music'`, [
      s.version_id,
    ])
    await refus(
      ins('music_title, music_url', `'music', 1, 'T', 'http://exemple.org/son'`),
      /decision_elements_music_url_check/
    )
    await refus(
      ins('music_title, music_url', `'music', 1, 'T', 'https://x.org/${'a'.repeat(2000)}'`),
      /decision_elements_music_url_check/
    )
    // Une empreinte ne se réécrit pas non plus.
    await refus(
      db.query(`update public.decision_elements set fingerprint = 'x' where version_id = $1`, [s.version_id]),
      'decision_element_immutable'
    )
  })

  it('limites : légende 2 200, 30 hashtags, musique avec titre et lien http(s), date valide', async () => {
    await refus(enregistrer(db, U_AUTEUR, { caption: 'x'.repeat(2201) }), 'publication_caption_too_long')
    await refus(
      enregistrer(db, U_AUTEUR, { tags: Array.from({ length: 31 }, (_, i) => `#t${i}`) }),
      'publication_tags_too_many'
    )
    await refus(enregistrer(db, U_AUTEUR, { tags: ['deux mots'] }), 'publication_tags_invalid')
    await refus(enregistrer(db, U_AUTEUR, { music: { artist: 'Sans titre' } }), 'publication_music_invalid')
    await refus(
      enregistrer(db, U_AUTEUR, { music: { title: 'T', url: 'javascript:alert(1)' } }),
      'publication_music_invalid'
    )
    // BAR-212 §8 D9 : https seulement, 2 000 caractères au plus.
    await refus(
      enregistrer(db, U_AUTEUR, { music: { title: 'T', url: 'http://exemple.org/son' } }),
      'publication_music_invalid'
    )
    await refus(
      enregistrer(db, U_AUTEUR, { music: { title: 'T', url: 'https://x.org/a b' } }),
      'publication_music_invalid'
    )
    await refus(
      enregistrer(db, U_AUTEUR, { music: { title: 'T', url: 'https://x.org/' + 'a'.repeat(2000) } }),
      'publication_music_invalid'
    )
    await enregistrer(db, U_AUTEUR, { music: { title: 'T', url: 'https://open.spotify.com/track/abc' } })
    await refus(enregistrer(db, U_AUTEUR, { publication_date: 'demain' }), 'publication_date_invalid')
    await refus(enregistrer(db, U_AUTEUR, { inconnu: 1 }), 'publication_content_invalid')
    // Doublons de tags retirés (casse ignorée), ordre gardé.
    const s = await enregistrer(db, U_AUTEUR, { tags: ['#Live', ' #rock ', '#live', ''] })
    expect(
      await val<string[]>(db, `select tags as v from public.decision_elements where version_id = $1`, [
        s.version_id,
      ])
    ).toEqual(['#Live', '#rock'])
  })

  it('envoi : médias, format unique, Reel = une vidéo, date future obligatoire', async () => {
    const vide = await enregistrer(db, U_AUTEUR, { caption: 'Rien' })
    await refus(envoyer(db, U_AUTEUR, vide.decision_id, vide.version_id), 'publication_media_required')
    const mixte = await enregistrer(db, U_AUTEUR, contenu({ media: [photo(PHOTO1), photo(PHOTO2, 'story')] }))
    await refus(envoyer(db, U_AUTEUR, mixte.decision_id, mixte.version_id), 'publication_format_mixed')
    const reel = await enregistrer(db, U_AUTEUR, contenu({ media: [photo(PHOTO1, 'reel')] }))
    await refus(envoyer(db, U_AUTEUR, reel.decision_id, reel.version_id), 'publication_reel_single_video')
    const sansDate = await enregistrer(db, U_AUTEUR, contenu({ publication_date: null }))
    await refus(envoyer(db, U_AUTEUR, sansDate.decision_id, sansDate.version_id), 'publication_date_required')
    const passee = await enregistrer(db, U_AUTEUR, contenu({ publication_date: enJours(-1) }))
    await refus(envoyer(db, U_AUTEUR, passee.decision_id, passee.version_id), 'publication_date_in_past')
    const okReel = await enregistrer(
      db,
      U_AUTEUR,
      contenu({
        media: [{ drive_file_id: VIDEO1, media_type: 'video', mime_type: 'video/mp4', format: 'reel' }],
      })
    )
    const r = await envoyer(db, U_AUTEUR, okReel.decision_id, okReel.version_id)
    expect(r.version_number).toBe(1)
    expect(await statut(db, okReel.decision_id)).toBe('open')
    // Double envoi (double toucher) : sans effet.
    const r2 = await envoyer(db, U_AUTEUR, okReel.decision_id, okReel.version_id)
    expect(r2.version_id).toBe(r.version_id)
  })

  it('échéance proposée la veille à 18:00 (Paris), 2 h avant à moins de 24 h ; modifiable ; avant la publication', async () => {
    expect(
      // Dates fixes lointaines : la règle « 2 h avant » s'applique à moins de 24 h de now(),
      // une date proche finit donc par passer sous ce seuil (BAR-650 : le test a cassé le 19/12 à 20:00 UTC).
      await val<string>(db, `select public.publication_default_deadline('2036-12-20T20:00:00Z')::text as v`)
    ).toMatch(/^2036-12-19 17:00:00/) // hiver : 18:00 Paris = 17:00 UTC
    expect(
      await val<string>(db, `select public.publication_default_deadline('2037-07-14T08:00:00Z')::text as v`)
    ).toMatch(/^2037-07-13 16:00:00/) // été : 18:00 Paris = 16:00 UTC
    const proche = new Date(Date.now() + 10 * 3_600_000).toISOString()
    expect(
      new Date(
        (await val<string>(db, `select public.publication_default_deadline($1) as v`, [proche]))!
      ).getTime()
    ).toBe(new Date(proche).getTime() - 2 * 3_600_000)

    const pub = enJours(5)
    const s = await enregistrer(db, U_AUTEUR, contenu({ publication_date: pub }))
    await refus(
      envoyer(db, U_AUTEUR, s.decision_id, s.version_id, enJours(6)),
      'publication_deadline_after_date'
    )
    await refus(envoyer(db, U_AUTEUR, s.decision_id, s.version_id, enJours(-1)), 'decision_deadline_in_past')
    const choisie = enJours(2)
    const r = await envoyer(db, U_AUTEUR, s.decision_id, s.version_id, choisie)
    expect(new Date(r.deadline as string).getTime()).toBe(new Date(choisie).getTime())
    const s2 = await enregistrer(db, U_AUTEUR, contenu({ publication_date: pub }))
    const r2 = await envoyer(db, U_AUTEUR, s2.decision_id, s2.version_id)
    const attendu = await val<string>(db, `select public.publication_default_deadline($1) as v`, [pub])
    expect(new Date(r2.deadline as string).getTime()).toBe(new Date(attendu!).getTime())
  })

  it('seul l’auteur enregistre et envoie (pas un autre membre, pas un admin) ; un ancien membre ne crée rien', async () => {
    const s = await envoyee(db)
    await refus(enregistrer(db, U_M1, contenu(), { decision: s.d }), 'decision_publication_forbidden')
    await refus(enregistrer(db, U_ADMIN, contenu(), { decision: s.d }), 'decision_publication_forbidden')
    await refus(enregistrer(db, U_ANCIEN, contenu()), 'decision_publication_forbidden')
  })
})

// ---------------------------------------------------------------------------
// 3. Bulletin par élément
// ---------------------------------------------------------------------------
describe('BAR-213 : bulletin par élément', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('vote d’un non-votant refusé : ancien membre, auteur', async () => {
    const { d, v } = await envoyee(db)
    const e = await el(db, v, 'caption')
    await refus(voter(db, U_ANCIEN, d, v, e, 'ok'), 'decision_vote_not_member')
    await refus(voter(db, U_AUTEUR, d, v, e, 'ok'), 'decision_vote_author')
    // Écriture directe dans la table : mêmes règles.
    await refus(
      as(db, U_AUTEUR, () =>
        db.query(
          `insert into public.decision_element_votes (decision_id, version_id, element_id, user_id, value)
                  values ($1, $2, $3, $4, 'ok')`,
          [d, v, e, U_AUTEUR]
        )
      ),
      'decision_vote_author'
    )
    await refus(
      as(db, U_M1, () =>
        db.query(
          `insert into public.decision_element_votes (decision_id, version_id, element_id, user_id, value)
                  values ($1, $2, $3, $4, 'ok')`,
          [d, v, e, U_M2]
        )
      ),
      /row-level security/
    )
  })

  it('commentaire obligatoire pour À modifier et Veto (RPC et table), rattaché à l’élément', async () => {
    const { d, v } = await envoyee(db)
    const e = await el(db, v, 'caption')
    await refus(voter(db, U_M1, d, v, e, 'change'), 'decision_element_comment_required')
    await refus(voter(db, U_M1, d, v, e, 'veto', '   '), 'decision_element_comment_required')
    await voter(db, U_M1, d, v, e, 'change', 'Ajouter la date du concert')
    await voter(db, U_M2, d, v, e, 'ok')
    // Changer son vote OK -> Veto exige aussi un commentaire.
    await refus(
      as(db, U_M2, () =>
        db.query(`update public.decision_element_votes set value = 'veto' where element_id = $1`, [e])
      ),
      /decision_element_comment_required|decision_element_votes_comment_required/
    )
    expect(
      (
        await db.query(
          `select voter_email, value::text, comment from public.decision_element_votes where element_id = $1 order by voter_email`,
          [e]
        )
      ).rows
    ).toEqual([
      { voter_email: 'm1@bar213.test', value: 'change', comment: 'Ajouter la date du concert' },
      { voter_email: 'm2@bar213.test', value: 'ok', comment: null },
    ])
    // Fil de l'élément : réponse rattachée à l'élément.
    await as(db, U_AUTEUR, () =>
      db.query(
        `insert into public.decision_comments (decision_id, version_id, element_id, user_id, content)
                values ($1, $2, $3, $4, 'Corrigé en v2')`,
        [d, v, e, U_AUTEUR]
      )
    )
    expect(
      await val<number>(db, `select count(*)::int as v from public.decision_comments where element_id = $1`, [
        e,
      ])
    ).toBe(1)
  })

  it('un membre ne touche pas au vote d’un autre ; un vote ne se retire pas', async () => {
    const { d, v } = await envoyee(db)
    const e = await el(db, v, 'tags')
    await voter(db, U_M1, d, v, e, 'ok')
    const n = await as(
      db,
      U_M2,
      async () =>
        (
          await db.query(
            `update public.decision_element_votes set value = 'veto', comment = 'x' where element_id = $1`,
            [e]
          )
        ).affectedRows
    )
    expect(n).toBe(0)
    await refus(
      as(db, U_M1, () => db.query(`delete from public.decision_element_votes where element_id = $1`, [e])),
      /permission denied/
    )
    await refus(
      as(db, U_M1, () =>
        db.query(
          `update public.decision_element_votes set voter_email = 'm2@bar213.test' where element_id = $1`,
          [e]
        )
      ),
      /permission denied/
    )
  })

  it('« Tout est OK » valide d’un coup les seuls éléments sans vote, sans toucher À modifier / Veto', async () => {
    const { d, v } = await envoyee(db)
    const tous = await elements(db, v) // 2 médias, légende, tags, musique, date = 6
    expect(tous.length).toBe(6)
    await voter(db, U_M1, d, v, await el(db, v, 'caption'), 'change', 'Trop longue')
    await voter(db, U_M1, d, v, await el(db, v, 'media', 2), 'veto', 'Photo floue')
    expect(await toutOk(db, U_M1, d, v)).toBe(4)
    expect(await toutOk(db, U_M1, d, v)).toBe(0)
    const mes = (
      await db.query<{ kind: string; position: number; value: string }>(
        `select e.kind::text, e.position, vo.value::text from public.decision_element_votes vo
           join public.decision_elements e on e.id = vo.element_id
          where vo.version_id = $1 and vo.voter_email = 'm1@bar213.test' order by e.kind, e.position`,
        [v]
      )
    ).rows.map((r) => `${r.kind}${r.position}:${r.value}`)
    expect(mes).toEqual([
      'media1:ok',
      'media2:veto',
      'caption1:change',
      'tags1:ok',
      'music1:ok',
      'publication_date1:ok',
    ])
    expect((await etat(db, U_M1, d)).my_remaining_count).toBe(0)
    expect((await etat(db, U_M2, d)).my_remaining_count).toBe(6)
    expect((await etat(db, U_AUTEUR, d)).my_remaining_count).toBeNull()
    // L'auteur : « Tout est OK » refusé (il ne vote pas).
    await refus(toutOk(db, U_AUTEUR, d, v), 'decision_vote_author')
  })
})

// ---------------------------------------------------------------------------
// 4. État, veto, publication, verdict figé
// ---------------------------------------------------------------------------
describe('BAR-213 : état calculé, veto bloquant, publié réservé, verdict figé', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('validé = tous les votants attendus (membres actifs hors auteur) ont mis OK ; prête quand tout est validé', async () => {
    const { d, v } = await envoyee(db)
    expect((await etat(db, U_M1, d)).state).toBe('in_review')
    expect((await etat(db, U_M1, d)).voters_expected).toBe(4)
    for (const who of [U_ADMIN, U_M1, U_M2]) await toutOk(db, who, d, v)
    let s = await etat(db, U_M1, d)
    expect([s.state, s.validated_count, s.pending_count]).toEqual(['in_review', 0, 6])
    await toutOk(db, U_M3, d, v)
    s = await etat(db, U_M1, d)
    expect([s.state, s.validated_count, s.elements_count]).toEqual(['ready', 6, 6])
    // Les votes restent modifiables tant que ce n'est pas publié.
    await voter(db, U_M3, d, v, await el(db, v, 'caption'), 'change', 'Une virgule')
    s = await etat(db, U_M1, d)
    expect([s.state, s.changes_count]).toEqual(['changes_requested', 1])
    const parElement = await etatsElements(db, U_M3, v)
    expect(parElement.find((x) => x.kind === 'caption')).toMatchObject({
      status: 'changes_requested',
      ok: 3,
      change: 1,
      my_vote: 'change',
    })
  })

  it('un veto sur un seul élément bloque la publication ; « Marquer comme publié » refusé tant qu’elle n’est pas prête', async () => {
    const { d, v } = await envoyee(db)
    for (const who of VOTANTS) await toutOk(db, who, d, v)
    await voter(db, U_M2, d, v, await el(db, v, 'media', 2), 'veto', 'On ne voit personne')
    const s = await etat(db, U_AUTEUR, d)
    expect([s.state, s.blocked_count, s.validated_count]).toEqual(['blocked', 1, 5])
    await refus(publier(db, U_AUTEUR, d), 'publication_not_ready')
    await refus(publier(db, U_ADMIN, d), 'publication_not_ready')
    expect(await statut(db, d)).toBe('open')
  })

  it('publié : auteur ou admin seulement, publication prête ; verdict figé, plus aucun vote', async () => {
    const { d, v } = await envoyee(db)
    for (const who of VOTANTS) await toutOk(db, who, d, v)
    await refus(publier(db, U_M1, d), 'decision_publish_forbidden')
    await refus(publier(db, U_ANCIEN, d), 'decision_publish_forbidden')
    await refus(publier(db, U_AUTEUR, d, 'ftp://x'), 'publication_url_invalid')
    await refus(publier(db, U_AUTEUR, d, 'http://instagram.com/p/abc'), 'publication_url_invalid')
    await refus(publier(db, U_AUTEUR, d, 'javascript:alert(1)'), 'publication_url_invalid')
    const r = await publier(db, U_ADMIN, d)
    expect(r.verdict).toBe('published')
    expect(await statut(db, d)).toBe('closed')
    const fige = await resultat(db, d)
    expect(fige.vote_system).toBe('element_review')
    expect(fige.close_reason).toBe('manual')
    expect(fige.closed_by).toBe(U_ADMIN)
    expect(fige.voters_count).toBe(4)
    expect(fige.non_voters_count).toBe(0)
    expect(fige.tally.voters_expected).toBe(4)
    expect(fige.tally.published_url).toBe('https://instagram.com/p/abc')
    expect(fige.tally.elements.map((e) => e.status)).toEqual(Array(6).fill('validated'))
    expect((await etat(db, U_M1, d)).state).toBe('published')

    // Figé : plus de vote, plus de version, résultat intouchable.
    await refus(voter(db, U_M1, d, v, await el(db, v, 'caption'), 'change', 'Trop tard'), 'decision_closed')
    await refus(enregistrer(db, U_AUTEUR, contenu(), { decision: d }), 'decision_closed')
    await refus(
      db.query(`update public.decision_results set verdict = 'withdrawn' where decision_id = $1`, [d]),
      'decision_result_frozen'
    )
    await refus(
      as(db, U_ADMIN, () => db.query(`update public.decisions set status = 'open' where id = $1`, [d])),
      /decision_closed/
    )
    // Idempotent ; une nouvelle adhésion ne change pas le verdict figé.
    expect((await publier(db, U_AUTEUR, d)).verdict).toBe('published')
    await db.exec(`update public.app_users set is_active = true where email = 'ancien@bar213.test'`)
    expect((await resultat(db, d)).tally.voters_expected).toBe(4)
    await db.exec(`update public.app_users set is_active = false where email = 'ancien@bar213.test'`)
  })

  it('clôture avant publication : verdict figé « withdrawn » (auteur ou admin)', async () => {
    const { d, v } = await envoyee(db)
    await voter(db, U_M1, d, v, await el(db, v, 'caption'), 'veto', 'Non')
    await refus(
      as(db, U_M1, () => db.query(`select public.close_decision($1)`, [d])),
      'decision_close_forbidden'
    )
    await as(db, U_AUTEUR, () => db.query(`select public.close_decision($1)`, [d]))
    const r = await resultat(db, d)
    expect(r.verdict).toBe('withdrawn')
    expect(r.tally.elements.find((e) => e.kind === 'caption')!.status).toBe('blocked')
    await refus(publier(db, U_AUTEUR, d), 'decision_closed')
  })
})

// ---------------------------------------------------------------------------
// 5. Nouvelle version partielle
// ---------------------------------------------------------------------------
describe('BAR-213 : nouvelle version', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('les éléments inchangés gardent leurs votes ; modifiés, ajoutés, retirés repartent à zéro ; le veto retiré disparaît', async () => {
    const { d, v } = await envoyee(db)
    await toutOk(db, U_M1, d, v)
    await voter(db, U_M2, d, v, await el(db, v, 'media', 2), 'veto', 'Photo floue')
    await toutOk(db, U_M2, d, v)
    await voter(db, U_M3, d, v, await el(db, v, 'caption'), 'change', 'Faute')
    expect((await etat(db, U_M1, d)).state).toBe('blocked')

    // v2 : photo 2 retirée, légende corrigée, une vidéo ajoutée ; le reste identique.
    const v2 = await enregistrer(
      db,
      U_AUTEUR,
      contenu({
        media: [photo(PHOTO1), { drive_file_id: VIDEO1, media_type: 'video', format: 'post' }],
        caption: 'Merci Bercy ! On remet ça samedi 20.',
        publication_date: (
          await db.query<{ d: Date }>(
            `select publication_date as d from public.decision_elements where version_id = $1 and kind = 'publication_date'`,
            [v]
          )
        ).rows[0].d.toISOString(),
      }),
      { decision: d }
    )
    expect(v2.version_number).toBe(2)
    // Pendant la préparation, la v1 reste votable et la v2 est invisible des autres.
    expect((await etat(db, U_M1, d)).version_id).toBe(v)
    expect(
      await as(db, U_M1, () =>
        val<number>(db, `select count(*)::int as v from public.decision_versions where decision_id = $1`, [d])
      )
    ).toBe(1)
    expect((await etat(db, U_AUTEUR, d)).draft_version_id).toBe(v2.version_id)
    await refus(
      voter(db, U_M1, d, v2.version_id, await el(db, v2.version_id, 'caption'), 'ok'),
      'decision_version_not_found'
    )

    const diff = v2.diff as Record<string, Array<{ kind: string; position: number }>> & {
      order_changed: boolean
    }
    const resume = (k: string) => diff[k].map((x) => `${x.kind}${x.position}`)
    expect(resume('unchanged')).toEqual(['media1', 'tags1', 'music1', 'publication_date1'])
    expect(resume('changed')).toEqual(['caption1'])
    expect(resume('added')).toEqual(['media2'])
    expect(resume('removed')).toEqual(['media2'])
    expect(diff.order_changed).toBe(false)

    await envoyer(db, U_AUTEUR, d, v2.version_id)
    const parElement = await etatsElements(db, U_M1, v2.version_id)
    const vu = (kind: string, pos = 1) => parElement.find((x) => x.kind === kind && x.position === pos)!
    expect([vu('media').ok, vu('media').veto]).toEqual([2, 0]) // photo 1 : OK de M1 et M2 reportés
    expect(vu('media', 2)).toMatchObject({ ok: 0, veto: 0, status: 'pending' }) // vidéo ajoutée
    expect(vu('caption')).toMatchObject({ ok: 0, change: 0, status: 'pending' }) // modifiée
    expect(vu('tags')).toMatchObject({ ok: 2 })
    const s = await etat(db, U_M1, d)
    expect([s.state, s.version_number, s.blocked_count]).toEqual(['in_review', 2, 0])
    expect(
      await val<number>(
        db,
        `select count(*)::int as v from public.decision_element_votes where version_id = $1 and carried_from is not null`,
        [v2.version_id]
      )
    ).toBe(8) // M1 et M2 sur photo 1, tags, musique, date
    // Votes de la v1 : historique figé.
    await refus(voter(db, U_M3, d, v, await el(db, v, 'tags'), 'ok'), 'decision_version_outdated')
    // Un vote reporté reste modifiable (et n'est plus un report).
    await voter(db, U_M1, d, v2.version_id, vu('tags').element_id as string, 'change', 'Ajouter #paris')
    expect(
      await val<string>(
        db,
        `select carried_from::text as v from public.decision_element_votes where element_id = $1 and voter_email = 'm1@bar213.test'`,
        [vu('tags').element_id]
      )
    ).toBeNull()
  })

  it('un « À modifier » ou un veto sur un élément inchangé est reporté tel quel', async () => {
    const { d, v } = await envoyee(db)
    await voter(db, U_M1, d, v, await el(db, v, 'tags'), 'veto', 'Pas ce tag')
    await voter(db, U_M2, d, v, await el(db, v, 'music'), 'change', 'Autre extrait')
    const v2 = await enregistrer(db, U_AUTEUR, contenu({ caption: 'Nouvelle légende' }), { decision: d })
    // Contenu identique hors légende, sauf la date (contenu() en génère une autre) : on la reprend.
    const date = (
      await db.query<{ d: Date }>(
        `select publication_date as d from public.decision_elements where version_id = $1 and kind = 'publication_date'`,
        [v]
      )
    ).rows[0].d
    await enregistrer(
      db,
      U_AUTEUR,
      contenu({ caption: 'Nouvelle légende', publication_date: date.toISOString() }),
      { decision: d }
    )
    await envoyer(db, U_AUTEUR, d, v2.version_id)
    const s = await etat(db, U_M1, d)
    expect([s.state, s.blocked_count, s.changes_count]).toEqual(['blocked', 1, 1])
    const vo = (
      await db.query<{ value: string; comment: string }>(
        `select vo.value::text, vo.comment from public.decision_element_votes vo
          join public.decision_elements e on e.id = vo.element_id
         where vo.version_id = $1 order by e.kind`,
        [v2.version_id]
      )
    ).rows
    expect(vo).toEqual([
      { value: 'veto', comment: 'Pas ce tag' },
      { value: 'change', comment: 'Autre extrait' },
    ])
  })

  it('changer le format remet le média à zéro ; changer l’ordre ne remet rien à zéro', async () => {
    const { d, v } = await envoyee(db, contenu({ publication_date: `${AN}-01-15T18:00:00Z` }))
    await toutOk(db, U_M1, d, v)
    // Ordre inversé : ordre signalé, aucun vote perdu.
    const v2 = await enregistrer(
      db,
      U_AUTEUR,
      contenu({ media: [photo(PHOTO2), photo(PHOTO1)], publication_date: `${AN}-01-15T18:00:00Z` }),
      { decision: d }
    )
    expect((v2.diff as { order_changed: boolean; changed: unknown[] }).order_changed).toBe(true)
    expect((v2.diff as { changed: unknown[] }).changed).toEqual([])
    await envoyer(db, U_AUTEUR, d, v2.version_id)
    expect(
      await val<number>(
        db,
        `select count(*)::int as v from public.decision_element_votes where version_id = $1`,
        [v2.version_id]
      )
    ).toBe(6)
    // Format Post -> Story : les deux médias repartent à zéro, le reste garde ses votes.
    const v3 = await enregistrer(
      db,
      U_AUTEUR,
      contenu({
        media: [photo(PHOTO2, 'story'), photo(PHOTO1, 'story')],
        publication_date: `${AN}-01-15T18:00:00Z`,
      }),
      { decision: d }
    )
    expect((v3.diff as Record<string, Array<{ kind: string }>>).changed.map((x) => x.kind)).toEqual([
      'media',
      'media',
    ])
    await envoyer(db, U_AUTEUR, d, v3.version_id)
    const parElement = await etatsElements(db, U_M1, v3.version_id)
    expect(parElement.map((x) => `${x.kind}:${x.ok}`)).toEqual([
      'media:0',
      'media:0',
      'caption:1',
      'tags:1',
      'music:1',
      'publication_date:1',
    ])
  })

  it('les empreintes ne dépendent pas du fuseau de la session ; la date de publication change = élément modifié', async () => {
    const a = await enregistrer(db, U_AUTEUR, { publication_date: `${AN}-02-01T10:00:00+01:00` })
    await db.exec(`set timezone = 'America/New_York'`)
    const b = await enregistrer(db, U_AUTEUR, { publication_date: `${AN}-02-01T09:00:00Z` })
    await db.exec(`reset timezone`)
    const fp = async (s: Sauvee) => (await elements(db, s.version_id))[0].fingerprint
    expect(await fp(a)).toBe(await fp(b))
    const c = await enregistrer(db, U_AUTEUR, { publication_date: `${AN}-02-01T09:01:00Z` })
    expect(await fp(c)).not.toBe(await fp(a))
  })
})

// ---------------------------------------------------------------------------
// 6. Échéance
// ---------------------------------------------------------------------------
describe('BAR-213 : échéance', () => {
  let db: PGlite
  beforeAll(async () => {
    db = await base()
  }, 120_000)
  afterAll(() => db.close())

  it('à l’échéance : votes fermés, pas de clôture automatique ; l’auteur ou un admin la décale et les votes rouvrent', async () => {
    const { d, v } = await envoyee(db)
    await toutOk(db, U_M1, d, v)
    await db.query(`update public.decisions set deadline = now() - interval '1 minute' where id = $1`, [d])
    const e = await el(db, v, 'caption')
    await refus(voter(db, U_M2, d, v, e, 'ok'), 'decision_deadline_passed')
    await refus(toutOk(db, U_M2, d, v), 'decision_deadline_passed')
    expect(await val<number>(db, `select public.decisions_close_due() as v`)).toBe(0)
    expect(await statut(db, d)).toBe('open')
    expect((await etat(db, U_M1, d)).state).toBe('deadline_passed')
    // Un membre ne décale pas (RLS : créateur ou admin).
    const n = await as(
      db,
      U_M1,
      async () =>
        (await db.query(`update public.decisions set deadline = now() + interval '1 day' where id = $1`, [d]))
          .affectedRows
    )
    expect(n).toBe(0)
    await as(db, U_ADMIN, () =>
      db.query(`update public.decisions set deadline = now() + interval '1 day' where id = $1`, [d])
    )
    await voter(db, U_M2, d, v, e, 'ok')
    expect((await etat(db, U_M1, d)).state).toBe('in_review')
  })

  it('les autres systèmes gardent leur règle : une échéance passée reste figée', async () => {
    const q = await as(db, U_AUTEUR, () =>
      val<string>(
        db,
        `select (public.create_decision(p_title => 'Q', p_subject => 'question',
                         p_versions => '[{"title":"v1"}]'::jsonb, p_deadline => now() + interval '1 day')).id as v`
      )
    )
    await db.query(`update public.decisions set deadline = now() - interval '1 minute' where id = $1`, [q])
    await refus(
      as(db, U_AUTEUR, () =>
        db.query(`update public.decisions set deadline = now() + interval '1 day' where id = $1`, [q])
      ),
      'decision_deadline_passed'
    )
    expect(await val<number>(db, `select public.decisions_close_due() as v`)).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// 7. Reprise des Story / Post / Reel et retours arrière
// ---------------------------------------------------------------------------
const D = (n: number) => `00000000-0000-0000-0000-0000002130${String(n).padStart(2, '0')}`
const V = (n: number) => `00000000-0000-0000-0000-0000002131${String(n).padStart(2, '0')}`
// P1 story ouverte, 2 versions : v1 (lien d'image externe), v2 (content_urls
//    Drive en objet + lien Drive en texte + doublon, légende, tags, musique, date).
//    Votes v2 : M1 Pour, M2 Contre, M3 Abstention, auteur Pour (non repris).
// P2 post close : inchangée.  P3 reel ouverte échue : close selon Pour / Contre.
// P4 post ouverte sans contenu : convertie, sans élément.
const SEED = `
  insert into public.decisions (id, title, template_type, status, created_by, deadline) values
    ('${D(1)}','P1','story','open','${U_AUTEUR}', now() + interval '3 days'),
    ('${D(2)}','P2','post','open','${U_AUTEUR}', null),
    ('${D(3)}','P3','reel','open','${U_AUTEUR}', now() + interval '1 day'),
    ('${D(4)}','P4','post','open','${U_AUTEUR}', null);
  insert into public.decision_versions (id, decision_id, title, media_url) values
    ('${V(11)}','${D(1)}','P1v1','https://cdn.exemple.org/affiche.png');
  -- Ancien lien hors http(s) : pas repris en élément, gardé dans la colonne d'origine.
  update public.decision_versions set google_drive_url = 'javascript:alert(1)' where id = '${V(11)}';
  insert into public.decision_votes (decision_id, version_id, user_id, vote) values
    ('${D(1)}','${V(11)}','${U_M3}','approve');
  insert into public.decision_versions (id, decision_id, title, content_urls, content_text, tags, music, publication_date) values
    ('${V(12)}','${D(1)}','P1v2',
     '[{"drive_file_id":"${PHOTO1}","drive_file_name":"a.jpg","drive_mime_type":"image/jpeg"},
       "https://drive.google.com/file/d/${VIDEO1}/view?usp=sharing",
       {"drive_file_id":"${PHOTO1}"}]'::jsonb,
     'Légende reprise', array['#live',' ','#Live','#rock'], 'Titre repris', now() + interval '4 days');
  insert into public.decision_versions (id, decision_id, title) values
    ('${V(21)}','${D(2)}','P2v1'), ('${V(31)}','${D(3)}','P3v1'), ('${V(41)}','${D(4)}','P4v1');
  insert into public.decision_votes (decision_id, version_id, user_id, vote) values
    ('${D(1)}','${V(12)}','${U_M1}','approve'),
    ('${D(1)}','${V(12)}','${U_M2}','reject'),
    ('${D(1)}','${V(12)}','${U_M3}','abstain'),
    ('${D(1)}','${V(12)}','${U_AUTEUR}','approve'),
    ('${D(2)}','${V(21)}','${U_M1}','approve'),
    ('${D(3)}','${V(31)}','${U_M1}','reject');
  update public.decisions set status = 'closed' where id = '${D(2)}';
  update public.decisions set deadline = now() - interval '1 hour' where id = '${D(3)}';`

const EMPREINTE_VOTES = `select md5(string_agg(id::text || vote::text || version_id::text, ',' order by id)) as v from public.decision_votes`

describe('BAR-213 : reprise des Story / Post / Reel', () => {
  let db: PGlite
  let votesAvant: string | null
  beforeAll(async () => {
    db = await base({ seed: SEED, reprise: false })
    votesAvant = await val<string>(db, EMPREINTE_VOTES)
    await db.exec(read(`supabase/migrations/${REPRISE}`))
    for (const f of APRES_REPRISE) await db.exec(read(`supabase/migrations/${f}`))
    await db.exec(UN_GROUPE)
  }, 120_000)
  afterAll(() => db.close())

  it('ouvertes converties sans perte (médias Drive, ancien lien en lecture seule, légende, tags, musique, date)', async () => {
    expect(
      await val<string>(db, `select vote_system::text as v from public.decisions where id = $1`, [D(1)])
    ).toBe('element_review')
    const v1 = (
      await db.query<Record<string, unknown>>(
        `select kind::text, drive_file_id, legacy_url, format::text from public.decision_elements where version_id = $1`,
        [V(11)]
      )
    ).rows
    expect(v1).toEqual([
      {
        kind: 'media',
        drive_file_id: null,
        legacy_url: 'https://cdn.exemple.org/affiche.png',
        format: 'story',
      },
    ])
    expect(
      await val<string>(db, `select google_drive_url as v from public.decision_versions where id = $1`, [
        V(11),
      ])
    ).toBe('javascript:alert(1)')
    const v2 = (
      await db.query<Record<string, unknown>>(
        `select e.kind::text as kind, e.position, e.drive_file_id, e.file_name, e.media_type::text as media_type,
                e.caption, e.tags, e.music_title
           from public.decision_elements e where e.version_id = $1 order by e.kind, e.position`,
        [V(12)]
      )
    ).rows
    expect(v2.map((e) => [e.kind, e.position, e.drive_file_id, e.media_type])).toEqual([
      ['media', 1, PHOTO1, 'photo'],
      ['media', 2, VIDEO1, 'photo'],
      ['caption', 1, null, null],
      ['tags', 1, null, null],
      ['music', 1, null, null],
      ['publication_date', 1, null, null],
    ])
    expect(v2[0].file_name).toBe('a.jpg')
    expect(v2[2].caption).toBe('Légende reprise')
    expect(v2[3].tags).toEqual(['#live', '#rock'])
    expect(v2[4].music_title).toBe('Titre repris')
    expect(
      await val<boolean>(db, `select auto_close_when_all_voted as v from public.decisions where id = $1`, [
        D(1),
      ])
    ).toBe(false)
    // P4 sans contenu : convertie, sans élément, en validation.
    expect((await etat(db, U_M1, D(4))).state).toBe('in_review')
  })

  it('votes de la dernière version : Pour -> OK, Contre -> À modifier commenté, Abstention et auteur non repris ; historique intact', async () => {
    const vo = (
      await db.query<{ voter_email: string; value: string; n: number; comment: string | null }>(
        `select voter_email, value::text, count(*)::int as n, min(comment) as comment from public.decision_element_votes
          where version_id = $1 group by 1, 2 order by 1`,
        [V(12)]
      )
    ).rows
    expect(vo.map((r) => [r.voter_email, r.value, r.n])).toEqual([
      ['m1@bar213.test', 'ok', 6],
      ['m2@bar213.test', 'change', 6],
    ])
    expect(vo[1].comment).toMatch(/Refuser/)
    expect(await val<string>(db, EMPREINTE_VOTES)).toBe(votesAvant)
    expect((await etat(db, U_M1, D(1))).state).toBe('changes_requested')
  })

  it('close inchangée ; ouverte échue close selon Pour / Contre', async () => {
    expect(
      await val<string>(db, `select vote_system::text as v from public.decisions where id = $1`, [D(2)])
    ).toBe('approve_reject')
    expect(await statut(db, D(3))).toBe('closed')
    expect((await resultat(db, D(3))).verdict).toBe('rejected')
    expect(
      (
        await db.query(
          `select decision_id, action from public.decision_reprise_publications_lot4 order by action, decision_id`
        )
      ).rows
    ).toEqual([
      { decision_id: D(3), action: 'closed_legacy' },
      { decision_id: D(1), action: 'converted' },
      { decision_id: D(4), action: 'converted' },
    ])
  })

  it('un ancien lien se garde dans une nouvelle version, sans pouvoir en saisir un nouveau', async () => {
    const ancien = await val<string>(
      db,
      `select id as v from public.decision_elements where version_id = $1`,
      [V(11)]
    )
    const s = await enregistrer(
      db,
      U_AUTEUR,
      { media: [{ legacy_element_id: ancien }, photo(PHOTO2, 'story')], publication_date: enJours(4) },
      { decision: D(1) }
    )
    const els = (
      await db.query<{ legacy_url: string | null }>(
        `select legacy_url from public.decision_elements where version_id = $1 and kind = 'media' order by position`,
        [s.version_id]
      )
    ).rows
    expect(els.map((e) => e.legacy_url)).toEqual(['https://cdn.exemple.org/affiche.png', null])
    await refus(
      enregistrer(
        db,
        U_AUTEUR,
        { media: [{ legacy_element_id: '00000000-0000-0000-0000-000000000000' }] },
        { decision: D(1) }
      ),
      'publication_media_invalid'
    )
    // Brouillon retiré pour la suite (retour arrière).
    await as(db, U_AUTEUR, () =>
      db.query(`delete from public.decision_versions where id = $1`, [s.version_id])
    )
  })

  it('retour arrière : refusé si une publication du lot 4 existe ; sinon retour à l’identique, puis rejeu', async () => {
    await db.exec(ROLLBACK_MULTI_GROUPE)
    // Retour arrière de la reprise : P1 et P4 repassent en Pour / Contre.
    await db.exec(RB_REPRISE)
    expect(
      await val<string>(db, `select vote_system::text as v from public.decisions where id = $1`, [D(1)])
    ).toBe('approve_reject')
    expect(
      await val<boolean>(db, `select auto_close_when_all_voted as v from public.decisions where id = $1`, [
        D(1),
      ])
    ).toBe(true)
    expect(await val<number>(db, `select count(*)::int as v from public.decision_elements`)).toBe(0)
    expect(await val<string>(db, EMPREINTE_VOTES)).toBe(votesAvant)

    // Durcissement BAR-222, défait avant le système.
    await db.exec(RB_DURCISSEMENT)
    // Une publication créée par l'écran bloque le retour arrière du système.
    const p = await envoyee(db)
    await refus(db.exec(RB_PUBLICATION), /BAR-213 retour arrière : 1 publication/)
    await db.exec('rollback')
    await db.query(`delete from public.decisions where id = $1`, [p.d])
    await db.exec(RB_PUBLICATION)
    await db.exec(RB_TYPES)
    expect(
      await val<number>(
        db,
        `select count(*)::int as v from pg_tables where tablename in ('decision_elements', 'decision_element_votes')`
      )
    ).toBe(0)
    expect(await val<string>(db, EMPREINTE_VOTES)).toBe(votesAvant)

    // Rejeu complet (le lot 3 et Pour / Contre sont intacts).
    await db.exec(read('supabase/migrations/20261212200100_decisions_lot4_publication.sql'))
    await db.exec(read('supabase/migrations/20261212200150_decisions_lot4_brouillons_durcissement.sql'))
    await db.exec(read(`supabase/migrations/${REPRISE}`))
    expect(
      await val<string>(db, `select vote_system::text as v from public.decisions where id = $1`, [D(1)])
    ).toBe('element_review')
  })

  it('retour arrière de la reprise refusé après un vote posé par l’écran', async () => {
    const v = await val<string>(db, `select public.decision_latest_version_id($1) as v`, [D(1)])
    await voter(db, U_M3, D(1), v!, await el(db, v!, 'caption'), 'ok')
    await refus(db.exec(RB_REPRISE), /vote\(s\) par élément posé\(s\) après la reprise/)
    await db.exec('rollback')
  })
})

// ---------------------------------------------------------------------------
// 8. Le fichier pgTAP, exécuté sur PGlite avec le mini-pgTAP de BAR-6
// ---------------------------------------------------------------------------
const MINI_PGTAP =
  /-- Mini pgTAP[\s\S]*?grant execute on all functions in schema extensions to anon, authenticated;/.exec(
    read('supabase/tests/harness/bar6_prod_baseline.sql')
  )![0]
const PGTAP = read('supabase/tests/database/bar213_lot4_publication.test.sql').replace(
  /^create extension if not exists pgtap.*$/m,
  ''
)

describe('BAR-213 : suite pgTAP sur PGlite', () => {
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
      expect(plan).toBe(27)
      expect(lignes.filter((l) => l.startsWith('ok')).length).toBe(plan)
    } finally {
      await db.close()
    }
  }, 120_000)
})
