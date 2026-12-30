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
// Puis 20261216120000_decisions_revision_drive (BAR-224) : appliquée sur la base de
// test le 16/12/2026 à la même version ; total 9298b1bf1c63445419997967557182ef,
// identique au rejeu PGlite composante par composante.
// Puis 20261217120000 et 20261217120100 (BAR-410, lot 5 vote anonyme) ; la requête
// d'empreinte couvre aussi le schéma private (les lignes du schéma public sont
// inchangées : 5f4b0594… sans le lot 5). Valeurs ci-dessous = base de test relevée
// le 17/12/2026 avec BAR-224 et le lot 5 aux mêmes versions (historique identique
// au dossier) : total c286a33d92d2a44351af950e7bdad1fc, identique au rejeu PGlite
// de ce dossier composante par composante.
// Puis 20261217160000_decisions_media_drive_envoi (BAR-466) : appliquée sur la base
// de test le 17/12/2026 à la même version (fichier et ligne d'historique dans une
// transaction) ; total 105a011de6b7c6ea58bc7ad7de39b38d, identique au rejeu PGlite
// composante par composante.
// Puis 20261217200000_decisions_publication_media_non_verifie (BAR-490) : appliquée
// sur la base de test le 17/12/2026 à la même version (fichier et ligne d'historique
// dans une transaction, md5 du fichier identique) ; seule « fonctions » change ;
// total c8459011ff099d926b0e3bed504def40, identique au rejeu PGlite.
// Puis 20261224120000_purge_push_subscriptions_on_deactivation (BAR-847) : une
// fonction et un déclencheur sur app_users ; seules « fonctions » et « triggers »
// changent ; total bcf763a1ce07c7f3e1f91e503058511f. Appliquée sur la base de test
// le 24/12/2026 à la même version (fichier et ligne d'historique dans une
// transaction, md5 du fichier identique) ; empreinte relevée identique au rejeu
// PGlite composante par composante.
// Puis 20261224180000_profil_lot1 (BAR-842) : colonnes instruments, phone et
// previous_login_at, contraintes sur app_users, deux fonctions et un déclencheur ;
// « colonnes », « contraintes », « fonctions » et « triggers » changent ; total
// b3c5165def57a2227e037f18ceb56701. Appliquée sur la base de test le 24/12/2026 à
// la même version (fichier et ligne d'historique dans une transaction, md5 du
// fichier identique) ; empreinte relevée identique au rejeu PGlite composante par
// composante.
// Puis 20261224203000_fiche_membre_desactive (BAR-894) : politique « Users can
// update their own profile » (membre actif exigé), une fonction et un déclencheur
// sur app_users ; « fonctions », « politiques » et « triggers » changent ; total
// 8d4d71035b81e0a480f37f05d212184b (rejeu PGlite).
// Puis 20261225010000_push_subscriptions_lecture_seule (BAR-916) : droits de table
// de push_subscriptions (SELECT seul pour authenticated, rien pour anon) et une
// seule politique SELECT ; « politiques » et « rls+droits tables » changent ; total
// 7f914bf0ccc1efd73594710c9a71d9fe (rejeu PGlite, après BAR-894).
// Puis 20261225020000_decisions_lot6_types, 20261225020100_decisions_lot6_nominatif
// et 20261225020200_decisions_lot6_anonyme (BAR-877) : trois valeurs de
// decision_vote_system, bornes, bulletins, calcul, lecture des bulletins (L6-9) et
// vote anonyme par compteurs ; « contraintes », « fonctions », « politiques » et
// « types » changent ; total f91d27022d3f870ec8c9c4235c8dd6b1 (rejeu PGlite, après
// BAR-916), valeur relevée aussi sur la base de test le 30/12/2026 (BAR-932).
// D'abord numérotées 20261224200000 à 20261224200200, renumérotées le 25/12/2026
// après 20261224203000, passée en prod la première (BAR-894) : la renumérotation
// ne change que les noms et des commentaires hors des corps, pas l'empreinte.
// Puis 20261230120000_multi_groupe_base (BAR-1168) : table bands, band_id sur
// 43 tables, unicités et clés par groupe, politiques restrictives, déclencheurs
// band_id_immuable ; toutes les composantes changent sauf « types » ; total
// d969db9cec29c73b181005a244969186 (rejeu PGlite, après le lot 6).
// Puis 20261230140000_multi_groupe_conditions_t (BAR-1168, conditions T de
// BAR-1190) : déclencheur aa_band_id_immutable (insert + update), politique de
// app_users, current_band_id() pour service_role ; « fonctions », « politiques »
// et « triggers » changent ; total 20384a505f9c40e89227212c24e9c4f4 (rejeu
// PGlite), valeur relevée aussi sur la base de test le 30/12/2026 après ces deux
// migrations, passées après le lot 6.
// Puis 20261230160000_multi_groupe_lot6 (BAR-1168) : les trois fonctions du vote
// anonyme reprennent leur version du lot 6, bornée au groupe ; decision_voters et
// decision_ballots_hidden lisent la décision dans le groupe de l'appelant ;
// seules « fonctions » changent ; total 9ed71611e7ec93ab3e3e40567aaea8d5 (rejeu
// PGlite).
// Puis 20261230200000_multi_groupe_fonctions_support (BAR-1193) : creer_groupe,
// releve_beta et supprimer_groupe (postgres et service_role seulement) ; seules
// « fonctions » changent ; total 1d9b846141fd34669aa5273b867f1b18 (rejeu PGlite).
// Puis 20261230220000_fiche_inactive_sans_telephone (BAR-921, d'abord numérotée
// 20261225030000) : déclencheur app_users_clear_phone_on_deactivation élargi
// (INSERT, UPDATE OF is_active, phone) et contrainte app_users_phone_inactive_check ;
// seules « contraintes » et « triggers » changent ; total
// 52275194a6a9fb15425230e38e45e3f0 (rejeu PGlite, après BAR-1193 ;
// c37dbe2ea923ea90c87dcc79825c77b2 sans lui).
// Puis 20261230230000_creer_groupe_refus_sans_erreur (BAR-1193, revue Charles
// BAR-1251) : creer_groupe renvoie (resultat, band_id) sans erreur pour un
// refus ; service_role ne garde que releve_beta ; seules « fonctions »
// changent ; total 546ff823d1f8f2e560631cbd30b9217c (rejeu PGlite).
// Puis 20261230234500_decisions_vote_inactif_refus (BAR-1259) : contrôle du
// membre actif en tête de cast_decision_vote, cast_decision_ballot,
// cast_element_vote et approve_remaining_elements ; seules « fonctions »
// changent ; total f3860cf34c1b99937058450a2843d3e8 (rejeu PGlite, après
// BAR-1193 ; cff2e41c6cf9694e57c0fc95fe6dee21 sans lui). Appliquée sur la base
// de test le 30/12/2026 à la même version (CLI) : md5 de pg_get_functiondef
// identique au rejeu pour les quatre fonctions.
// Branche BAR-1172 (PR #182), relevée avant cette fusion : avec
// 20261230180000_multi_groupe_drive_racines (table band_drive_roots, déclencheur
// « un dossier, un seul groupe », drive_media_root_owners), tout change sauf
// « types » ; total b2bac0e10f5f76c4a2a1df0d32b19336 (1421 objets) sur le rejeu
// PGlite et sur la base de test, sans BAR-1193, BAR-921 ni BAR-1259 ; puis
// e989341ba2345254078f638242613432 relevé sur la base de test par BAR-1193 avec
// ses migrations et celles de BAR-921 et BAR-1259.
// Fusion de dev (592cb5a) dans BAR-1172 le 30/12/2026 : rejeu PGlite du dossier
// fusionné (20261230120000 à 20261230234500, dont 20261230180000) ; total
// e989341ba2345254078f638242613432 (1425 objets), relevé identique composante par
// composante sur la base de test le 30/12/2026 (mêmes versions appliquées).
const BASE_TEST_08_12 = {
  colonnes: '0c9789fcc0ba5079f4d753195e41c54e',
  contraintes: '39fb2bd9a745a12e8b68c35c586aa591',
  fonctions: 'af80d8a7cea62340cc14362da92a2650',
  index: '1b1e4b6f0370771f901bdb21e208c4a3',
  politiques: '97b50d1aee0e786b921f04008a3b7562',
  'rls+droits tables': '8031bb3fbf465b033207cfa2c3ead926',
  triggers: '24cad478b2a1d905d3d7cfc479347e24',
  types: 'ce96baa7c60d1873794128a36267ea1a',
  total: 'e989341ba2345254078f638242613432',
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
