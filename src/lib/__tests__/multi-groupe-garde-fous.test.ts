// BAR-1173 — garde-fous statiques du multi-groupe côté front, d'après la revue de Charles
// (BAR-1170) : relus à chaque `npm test`, ils échouent si un futur changement les enfreint.
// - G18 : le front n'envoie jamais `band_id` (insertions, mises à jour, filtres) ; la base prend
//   son défaut, `current_band_id()`, le groupe du compte connecté.
// - G6 : chaque `upsert … onConflict` vise une clé unique qui inclut `band_id`.
// - G20 : le service worker ne met pas en cache les réponses de Supabase ni des fonctions edge.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(process.cwd(), 'src')

/** Code de l'application : hors tests, harnais RLS et types générés. */
function appSourceFiles(dir = SRC): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      return ['__tests__', 'test', 'types'].includes(entry.name) ? [] : appSourceFiles(path)
    }
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

/** Le code sans ses commentaires (assez fin pour ce contrôle : les `//` des URL sont gardés). */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
}

const sources = appSourceFiles().map((path) => ({
  path: relative(process.cwd(), path),
  code: withoutComments(readFileSync(path, 'utf8')),
}))

/**
 * Cibles de conflit sans `band_id` permises : `app_user_identities` n'a pas de `band_id`
 * (exception accordée par Charles, contrat §2 : le groupe vient de `app_users`).
 */
const ON_CONFLICT_WITHOUT_BAND = new Set(['auth_uid'])

describe('multi-groupe — garde-fous du front (BAR-1173)', () => {
  it('lit bien le code de l’application', () => {
    expect(sources.length).toBeGreaterThan(50)
    expect(sources.some((s) => s.path.endsWith('src/lib/bands.ts'))).toBe(true)
  })

  it('G18 — `band_id` n’apparaît que dans une cible `onConflict` ou dans le harnais E2E', () => {
    // Le harnais `?__e2e` joue le rôle de la base dans le stockage local (jamais d'appel à l'API) :
    // ses lignes reçoivent le groupe du compte du harnais (`E2E_BAND_ID`), comme le ferait le
    // défaut de la base.
    const isHarnessFile = (path: string) => /(^|\/)src\/lib\/e2e[^/]*\.ts$/.test(path)
    const allowed = (line: string) =>
      /onConflict:\s*['"`][a-z_,]+['"`]/.test(line) || /\bband_id:\s*E2E_BAND(?:_ID|\.id)\b/.test(line)
    // Le nom d'une clé dans un embarquement (`bands!app_users_band_id_fkey(…)`, suivi ou non d'un
    // autre modificateur comme `!inner`) désigne la relation à lire, sans PGRST201 : il n'envoie
    // aucun `band_id`. Le reste de la ligne est contrôlé.
    const withoutRelationHints = (line: string) => line.replace(/![a-z_]+_band_id_fkey(?=[!(])/g, '!')

    const offenders = sources
      .filter(({ path }) => !isHarnessFile(path))
      .flatMap(({ path, code }) =>
        code
          .split('\n')
          .map((line, index) => ({ line: line.trim(), number: index + 1 }))
          .filter(({ line }) => withoutRelationHints(line).includes('band_id') && !allowed(line))
          .map(({ line, number }) => `${path}:${number} ${line}`)
      )
    expect(offenders).toEqual([])
  })

  it('G6 — chaque `onConflict` inclut `band_id` (sauf app_user_identities)', () => {
    const targets = sources.flatMap(({ path, code }) =>
      [...code.matchAll(/onConflict:\s*['"`]([^'"`]+)['"`]/g)].map((match) => ({ path, target: match[1] }))
    )
    expect(targets.length).toBeGreaterThan(0)
    const offenders = targets.filter(
      ({ target }) =>
        !ON_CONFLICT_WITHOUT_BAND.has(target) &&
        !target
          .split(',')
          .map((column) => column.trim())
          .includes('band_id')
    )
    expect(offenders).toEqual([])
  })

  it('G20 — le service worker ne met en cache ni Supabase ni les fonctions edge', () => {
    const sw = sources.find((s) => s.path.endsWith('src/sw.ts'))
    expect(sw).toBeDefined()
    expect(sw!.code).not.toMatch(/supabase/i)
    expect(sw!.code).not.toMatch(/functions\/v1/)
  })
})
