// @vitest-environment node
// Tests BAR-70 : l'historique supabase/migrations/ se rejoue sur une base vierge
// et donne un schéma identique à la prod.
//
// On rejoue le dossier dans l'ordre de la CLI Supabase (tri lexicographique) sur
// PGlite muni d'une coquille Supabase (rôles, auth.users, auth.uid(), droits par
// défaut du schéma public relevés en prod), puis on calcule l'empreinte
// supabase/tests/harness/schema_fingerprint.sql.
//
// Empreintes de référence, obtenues avec la même requête (lecture seule) :
// - prod `vxjavwfqbtmaqayukaan`, 08/12/2026 (état au 04/12, après bar6) ;
// - base de test `fjicharmrcxzngaacgke` (BAR-69), = prod + activity_log +
//   log_sign_out_garde + connexion_non_membre (BAR-73) + contact_roles_select_membres
//   (BAR-78, relevée le 08/12/2026).
// Si une migration future modifie le schéma, seule la seconde partie de ce test
// doit être mise à jour (nouvelle empreinte relevée sur la base de test).
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const SHELL = read('supabase/tests/harness/supabase_shell.sql')
const FINGERPRINT = read('supabase/tests/harness/schema_fingerprint.sql')
const SEED = read('supabase/seed.sql')

const BASELINE = '20261204190919_baseline_prod.sql'
const MIGRATIONS = readdirSync(join(process.cwd(), 'supabase/migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort()

const PROD_04_12 = {
  colonnes: '701d46aae2c9f4891cbc8223b6b76d7e',
  contraintes: '383280c76cde375ea0c09f0ef4c37580',
  fonctions: 'e0d41d1a2ddf83f55a7c9bdddb8c1dc2',
  index: 'cf5d915f421cf8b4d852827b866cfcaf',
  politiques: 'b705da92eb53cf68bba9b7a029b3dc42',
  'rls+droits tables': 'c856352b5bb0ed05b98dfd7af339614b',
  triggers: '8fcfe0cbc4a11681646f5fde4f2822b6',
  types: '2fd89f0d8f58e60f00c1c7c42444592b',
  total: 'f65599f54f5f2ce111d30af7ef591e3d',
}

// Base de test fjicharmrcxzngaacgke après 20261210100000_decisions_versions_votes_durcissement
// (BAR-124). Relevée le 10/12/2026 : la base de test porte aussi
// 20261209120000_identites_membres_actifs (BAR-109, pas encore dans dev) ; le
// rejeu PGlite dossier + BAR-109 y donne exactement l’empreinte de la base de
// test (total 8f5c21849a3c8f446f4dee32f34e284f). Valeurs ci-dessous : dossier
// de cette branche seul (sans BAR-109).
// Puis 20261210140000_decision_version_verrouillee_membres (BAR-124, revue
// BAR-33) : seule l’empreinte « fonctions » change (rejeu PGlite du 10/12/2026).
// Relevée ensuite sur la base de test (10/12/2026, version 20261210140000) :
// total 6081c1e6eafbc3617ee83eccba224fdd, identique au rejeu PGlite
// dossier + BAR-109.
// Puis 20261210180000_identites_membres_actifs (BAR-109, renumérotée depuis
// 20261209120000 pour rester postérieure à toutes les versions de dev) : seules
// « fonctions » et « politiques » changent ; total 6081c1e6eafbc3617ee83eccba224fdd,
// celui de la base de test qui porte déjà cette migration.
// Puis 20261211120000_decisions_moteur_vote (BAR-140, lot 2) : relevée sur la
// base de test le 11/12/2026 après application à la même version ;
// total f4e13c1e0bd79f06aeaa7695e5d4e09c.
// Puis 20261211180000, 20261211180100 et 20261211180200 (BAR-168, lot 3) :
// relevée sur la base de test le 11/12/2026 après application aux mêmes
// versions ; total a5c7ebafedeb194a1c8ae63eee4b0c51, identique au rejeu PGlite.
// La requête d'empreinte trie désormais en collation "C" (schema_fingerprint.sql) :
// sans cela, l'ordre de string_agg dépendait de la collation de la base
// (Supabase en_US ignore les « _ »), et « fonctions » différait entre PGlite et
// la base de test pour une même liste de fonctions.
// Puis 20261212120000_decisions_bulletin_par_membre (BAR-181) : relevée sur la
// base de test le 12/12/2026 après application à la même version ; total
// 2c5ad78f2f440e2ffc0b8e2143e859ba, identique au rejeu PGlite.
// Puis 20261212160000_decisions_votant_par_email (BAR-185) : relevée sur le
// rejeu PGlite, puis confirmée sur la base de test le 12/12/2026 après
// application à la même version : total c732a4704d8f089727b81e72ac146779,
// identique composante par composante.
// Puis 20261212200000, 20261212200100 et 20261212200200 (BAR-213, lot 4) :
// relevée sur la base de test le 12/12/2026 après application aux mêmes
// versions ; total 054bd3c089c16d82e443522dadf3d730, identique au rejeu PGlite.
// Revue sécurité BAR-212 §8 (D9) : id Drive borné à 128, liens musique et publié https,
// ancien lien http(s) ; réappliquées sur la base de test le 12/12/2026 aux mêmes
// versions (retour arrière puis rejeu) ; total 4bf2edf928a774aa3e74e94a40c4f591,
// identique au rejeu PGlite composante par composante.
// Puis 20261212200150_decisions_lot4_brouillons_durcissement (BAR-222) : appliquée
// sur la base de test le 12/12/2026 à la même version (après 200200, déjà en place) ;
// total 5f4b05944d39c82bd73a0034cfaf9b0d, identique au rejeu PGlite composante par composante.
// Puis 20261217120000 et 20261217120100 (BAR-410, lot 5 vote anonyme) ; la requête
// d'empreinte couvre aussi le schéma private (les lignes du schéma public sont
// inchangées : 5f4b0594… sans le lot 5). Valeurs ci-dessous = rejeu PGlite de ce
// dossier. La base de test porte en plus 20261216120000 (BAR-224, pas encore sur
// dev) : relevée le 17/12/2026 après application du lot 5 aux mêmes versions,
// total c286a33d92d2a44351af950e7bdad1fc, identique au rejeu PGlite
// « dossier + BAR-224 » composante par composante. La branche fusionnée en second
// reprend les valeurs de la base de test.
const BASE_TEST_08_12 = {
  colonnes: '1fb878c6925bcbfb0dd94d361f7285a0',
  contraintes: 'b291e22539f56b138c981e74c944453c',
  fonctions: 'e9d6a0fc1714e15ed37331c563008f85',
  index: '15fe75fdab8678a05af04562d51442a8',
  politiques: 'd6bc3ead4123a52a8a1f7c44e827726d',
  'rls+droits tables': '2a691960f2916bf1311b8f7a0c6d2909',
  triggers: 'a2c480171478ecf911c1d8aa9ecebe47',
  types: '3a94e311e0476b707d75bcc1103dab9d',
  total: 'd0f6b1e2f538b945ef913580a198ea08',
}

async function baseVierge() {
  const db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
  await db.exec(SHELL)
  return db
}

async function empreinte(db: PGlite) {
  const res = await db.exec(FINGERPRINT)
  const rows = res.at(-1)!.rows as { part: string; h: string }[]
  return Object.fromEntries(rows.map((r) => [r.part, r.h]))
}

describe('BAR-70 : historique des migrations rejouable', () => {
  it('le dossier commence par la baseline et chaque version est unique', () => {
    expect(MIGRATIONS[0]).toBe(BASELINE)
    const versions = MIGRATIONS.map((f) => f.split('_')[0])
    expect(new Set(versions).size).toBe(versions.length)
    for (const v of versions) expect(v).toMatch(/^\d{14}$/)
  })

  describe('baseline seule', () => {
    let db: PGlite
    beforeAll(async () => {
      db = await baseVierge()
      await db.exec(read(`supabase/migrations/${BASELINE}`))
    }, 60_000)
    afterAll(() => db.close())

    it('donne exactement le schéma de la prod au 04/12/2026', async () => {
      expect(await empreinte(db)).toEqual(PROD_04_12)
    })
  })

  describe('rejeu complet du dossier', () => {
    let db: PGlite
    const appliquees: string[] = []
    beforeAll(async () => {
      db = await baseVierge()
      for (const f of MIGRATIONS) {
        await db.exec(read(`supabase/migrations/${f}`))
        appliquees.push(f)
      }
    }, 60_000)
    afterAll(() => db.close())

    it('applique activity_log, log_sign_out_garde puis connexion_non_membre sans erreur', () => {
      expect(appliquees).toEqual(MIGRATIONS)
      expect(appliquees).toContain('20261207171500_activity_log.sql')
      expect(appliquees).toContain('20261208140000_log_sign_out_garde.sql')
      expect(appliquees).toContain('20261208190000_connexion_non_membre.sql')
    })

    it('donne le même schéma que la base de test BAR-69', async () => {
      // Échec après une nouvelle migration DDL ? C'est attendu : relève
      // l'empreinte sur la base de test fjicharmrcxzngaacgke (après y avoir
      // appliqué la migration) et mets à jour BASE_TEST_08_12.
      expect(
        await empreinte(db),
        "nouvelle migration ? relève l'empreinte sur fjicharmrcxzngaacgke",
      ).toEqual(BASE_TEST_08_12)
    })

    it('le seed local (supabase db reset) passe sur le schéma rejoué', async () => {
      await db.exec(SEED)
      const { rows } = await db.query<{ n: number }>('select count(*)::int as n from public.app_users')
      expect(rows[0].n).toBeGreaterThan(0)
    })

    it('conserve les garde-fous RLS de BAR-6 (pas de régression liée à la baseline)', async () => {
      const { rows } = await db.query<{ relname: string; relrowsecurity: boolean }>(
        `select relname, relrowsecurity from pg_class
          where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`
      )
      expect(rows).toEqual([])
      const tok = await db.query<{ ok: boolean }>(
        `select has_table_privilege('authenticated', 'public.integration_tokens', 'select') as ok`
      )
      expect(tok.rows[0].ok).toBe(false)
      const trg = await db.query<{ n: number }>(
        `select count(*)::int as n from pg_trigger where tgname = 'app_users_protect_sensitive_columns'`
      )
      expect(trg.rows[0].n).toBe(1)
    })
  })
})
