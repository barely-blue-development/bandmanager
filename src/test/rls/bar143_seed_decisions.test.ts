// @vitest-environment node
// Tests BAR-143 : le seed synthétique des décisions (recette de la reprise du
// lot 2) s'applique sur une base vierge munie de toutes les migrations, se
// rejoue à l'identique, refuse une base qui n'est pas la base de test, et
// couvre les cas demandés (décomptes vérifiés avec la requête d'empreinte).
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
const SEED = read('supabase/tests/seed/decisions_lot2.sql')
const EMPREINTE = read('supabase/tests/seed/decisions_lot2_empreinte.sql')
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()

type Detail = {
  seed: boolean
  titre: string
  statut: string
  echeance_paris: string | null
  version: string
  version_active: boolean
  pour: number
  contre: number
  abstention: number
  total_votes: number
  votes_membres_inactifs: number
  commentaires: number
}
type Synthese = Record<string, number | string>

let db: PGlite

async function empreinte() {
  const res = await db.exec(EMPREINTE)
  const detail = res.at(-2)!.rows as unknown as Detail[]
  const synthese = res.at(-1)!.rows[0] as unknown as Synthese
  return { detail, synthese }
}

const ligne = (detail: Detail[], prefixe: string, version = 'v1') => {
  const l = detail.find((d) => d.titre.startsWith(`[Seed lot 2] ${prefixe}`) && d.version === version)
  if (!l) throw new Error(`ligne absente : ${prefixe} ${version}`)
  return l
}
const n = (x: unknown) => Number(x)

beforeAll(async () => {
  db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  for (const f of MIGRATIONS) await db.exec(read(`supabase/migrations/${f}`))
}, 120_000)

afterAll(async () => {
  await db?.close()
})

describe('BAR-143 seed décisions lot 2', () => {
  it('refuse une base qui contient un membre hors @bandmanager.test', async () => {
    await db.exec(`insert into public.app_users (email, name, role, is_active)
                   values ('quelquun@exemple.fr', 'Réel', 'member', true)`)
    await expect(db.exec(SEED)).rejects.toThrow(/BAR-143/)
    await db.exec(`rollback; delete from public.app_users where email = 'quelquun@exemple.fr'`)
    const { rows } = await db.query<{ n: number }>(`select count(*)::int n from public.decisions`)
    expect(rows[0].n).toBe(0)
  })

  it("s'applique et couvre les cas demandés", async () => {
    await db.exec(SEED)
    const { detail, synthese } = await empreinte()
    const seed = detail.filter((d) => d.seed)

    // 24 décisions, 27 versions (07 en a 3, 12 en a 2), + 1 ligne « sans version » (14).
    expect(n(synthese.decisions)).toBe(24)
    expect(n(synthese.versions)).toBe(27)
    expect(n(synthese.votes)).toBe(81)
    expect(n(synthese.votes_sans_version)).toBe(2)
    expect(n(synthese.commentaires)).toBe(5)
    expect(seed).toHaveLength(29)

    const c = (p: string, v?: string) => {
      const l = ligne(detail, p, v)
      return [n(l.pour), n(l.contre), n(l.abstention)]
    }
    expect(c('01')).toEqual([0, 0, 0]) // 1. ouverte sans vote
    expect(c('02')).toEqual([2, 1, 1]) // 2. mélangés
    expect(c('03')).toEqual([4, 1, 1]) // 3. majorité Pour
    expect(c('04')).toEqual([1, 3, 0]) // 4. majorité Contre
    expect(c('05')).toEqual([2, 2, 1]) // 5. égalité
    expect(c('06')).toEqual([0, 0, 3]) // 6. que des abstentions
    expect(c('07', 'v1')).toEqual([2, 1, 0]) // 7. plusieurs versions
    expect(c('07', 'v2')).toEqual([2, 0, 1])
    expect(c('07', 'v3')).toEqual([0, 0, 0])
    expect(ligne(detail, '07', 'v3').version_active).toBe(true)
    expect(ligne(detail, '07', 'v1').version_active).toBe(false)

    // 8. échéance passée, encore ouverte
    expect(ligne(detail, '08').statut).toBe('open')
    expect(ligne(detail, '08').echeance_paris).toBe('2026-12-01 20:00 +01')
    // 9. close puis rouverte, avec un vote après la réouverture
    expect(ligne(detail, '09').statut).toBe('open')
    expect(c('09')).toEqual([2, 1, 0])
    // 10. close définitivement
    expect(ligne(detail, '10').statut).toBe('closed')
    expect(c('10')).toEqual([4, 1, 0])
    // 11. vote d'un membre devenu inactif (et aussi sur 10 et 12)
    expect(n(ligne(detail, '11').votes_membres_inactifs)).toBe(1)
    expect(n(ligne(detail, '10').votes_membres_inactifs)).toBe(1)
    // 12. commentaires : v1, v2 (dont un membre inactif), sans version
    expect(n(ligne(detail, '12', 'v1').commentaires)).toBe(1)
    expect(n(ligne(detail, '12', 'v2').commentaires)).toBe(2)
    expect(n(ligne(detail, '12', 'sans version').commentaires)).toBe(1)
    // 14. votes sans version
    expect(c('14', 'sans version')).toEqual([1, 1, 0])

    // 13. échéances Europe/Paris
    const ech = (p: string) => ligne(detail, p).echeance_paris
    expect(ech('13a')).toBe('2027-01-15 23:30 +01')
    expect(ech('13b')).toBe('2027-01-16 00:30 +01')
    expect(ech('13c')).toBe('2026-03-28 23:30 +01')
    expect(ech('13d')).toBe('2026-03-29 00:30 +01')
    expect(ech('13e')).toBe('2026-03-29 03:30 +02')
    expect(ech('13f')).toBe('2026-10-24 23:30 +02')
    expect(ech('13g')).toBe('2026-10-25 00:30 +02')
    expect(ech('13h')).toBe('2026-10-25 02:30 +02')
    expect(ech('13i')).toBe('2026-10-25 02:30 +01')
    expect(ech('13j')).toBe('2027-03-28 00:30 +01')
    expect(ech('13k')).toBe('2027-10-31 00:30 +02')

    // Le membre 07 est inactif à la fin ; ses identités existent.
    const { rows } = await db.query<{ actif: boolean; identite: number }>(`
      select u.is_active actif,
             (select count(*)::int from public.app_user_identities i where i.email = u.email) identite
        from public.app_users u where u.email = 'seed-lot2-gaelle@bandmanager.test'`)
    expect(rows[0]).toEqual({ actif: false, identite: 1 })
  })

  it('se rejoue à l’identique sans toucher aux autres décisions', async () => {
    const avant = (await empreinte()).synthese.condense_md5
    await db.exec(`insert into public.decisions (id, title, template_type)
                   values ('00000000-0000-4000-8000-000000000001', 'Hors seed', 'binary')`)
    await db.exec(SEED)
    const { detail, synthese } = await empreinte()
    expect(n(synthese.decisions)).toBe(25)
    expect(detail.filter((d) => !d.seed).map((d) => d.titre)).toEqual(['Hors seed'])
    await db.exec(`delete from public.decisions where id = '00000000-0000-4000-8000-000000000001'`)
    expect((await empreinte()).synthese.condense_md5).toBe(avant)
  })

  it('les triggers de vote restent actifs : un vote sur une décision close est refusé', async () => {
    await expect(
      db.exec(`insert into public.decision_votes (decision_id, user_id, vote)
               values ('b0143001-0000-4000-8000-000000000010', 'b0143000-0000-4000-8000-000000000006', 'approve')`)
    ).rejects.toThrow(/decision_closed/)
  })
})
