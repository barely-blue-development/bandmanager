// @vitest-environment node
// BAR-1172 (G12, G13) : test statique du code des fonctions edge.
//
// La clé service_role contourne la RLS. Le client brut n'existe donc qu'à deux
// endroits, et chacun n'y fait qu'une lecture hors groupe (liste ci-dessous) :
//   _shared/auth.ts      app_users : la fiche de l'appelant, par son e-mail
//                        vérifié (unique dans toute la base, G2), qui donne
//                        son groupe ;
//   _shared/scheduler.ts bands : la liste des groupes d'une tâche planifiée.
// Tout le reste passe par forBand (bandScope.ts). Le groupe ne vient jamais de
// la requête (G12) : aucune fonction ne lit band_id / bandId ailleurs que dans
// le résultat de requireMember.
//
// Le test lit les sources : toute nouvelle fonction ou tout nouveau module y
// est soumis sans rien déclarer.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const FUNCTIONS_DIR = fileURLToPath(new URL('..', import.meta.url))

/** Fichiers où le client service_role brut existe (et rien d'autre). */
const RAW_CLIENT_FILES = ['_shared/auth.ts', '_shared/scheduler.ts']

/**
 * Liste blanche commentée des requêtes sur le client brut (G13).
 * Toute autre requête `.from(` / `.rpc(` sur ce client fait échouer le test.
 */
const RAW_QUERIES: Record<string, string[]> = {
  // La fiche de l'appelant donne son groupe : seule lecture possible avant de le connaître.
  '_shared/auth.ts': ["admin.from('app_users')"],
  // Une tâche planifiée n'a pas d'utilisateur : elle liste les groupes, puis les traite un par un.
  '_shared/scheduler.ts': ["admin.from('bands')"],
}

/** Seuls noms sous lesquels les fonctions reçoivent le client borné. */
const SCOPED_RECEIVERS = ['db', 'band.db', 'store']

function listSources(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name === 'test-support' || name === 'node_modules') continue
      out.push(...listSources(path))
    } else if (/\.(ts|js|mjs|tsx)$/.test(name) && !/\.test\.ts$/.test(name)) {
      out.push(path)
    }
  }
  return out
}

/** Code sans commentaires, appels chaînés sur plusieurs lignes ramenés sur une seule. */
function code(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\s*\n\s*\./g, '.')
}

const SOURCES = listSources(FUNCTIONS_DIR).map((path) => {
  const file = relative(FUNCTIONS_DIR, path).split('\\').join('/')
  return { file, code: code(readFileSync(path, 'utf8')) }
})

/** Requêtes `<receveur>.from('table')` / `<receveur>.rpc('fn'` d'un fichier. */
function queries(src: string): string[] {
  return [...src.matchAll(/([\w.]+)\.(from|rpc)\(\s*(['"`])([^'"`]*)\3/g)].map(
    ([, receiver, method, , name]) => `${receiver.replace(/^await\./, '')}.${method}('${name}')`
  )
}

describe('BAR-1172 (G13) : client service_role borné au groupe', () => {
  it('les sources sont bien lues (garde-fou du test lui-même)', () => {
    const files = SOURCES.map((s) => s.file)
    for (const f of [...RAW_CLIENT_FILES, '_shared/bandScope.ts', 'gmail-sync/index.ts', 'drive-media/index.ts']) {
      expect(files).toContain(f)
    }
    expect(files.some((f) => f.includes('test-support') || f.endsWith('.test.ts'))).toBe(false)
  })

  it('createClient et la clé service_role : seulement dans auth.ts et scheduler.ts', () => {
    const offenders = SOURCES.filter(
      (s) => !RAW_CLIENT_FILES.includes(s.file) && /createClient|SUPABASE_SERVICE_ROLE_KEY|service_role_key/i.test(s.code)
    ).map((s) => s.file)
    expect(offenders).toEqual([])
  })

  it('supabase-js : import de valeur seulement dans auth.ts et scheduler.ts, ailleurs `import type`', () => {
    const offenders = SOURCES.flatMap((s) =>
      [...s.code.matchAll(/import\s+(type\s+)?[^;]*?from\s+['"]([^'"]*supabase-js[^'"]*)['"]/g)]
        .filter((m) => !m[1] && !RAW_CLIENT_FILES.includes(s.file))
        .map(() => s.file)
    )
    expect(offenders).toEqual([])
  })

  it('client brut : seulement les requêtes de la liste blanche, et aucune fonction SQL', () => {
    for (const file of RAW_CLIENT_FILES) {
      const src = SOURCES.find((s) => s.file === file)?.code ?? ''
      expect(queries(src)).toEqual(RAW_QUERIES[file])
      expect(src).not.toMatch(/\.rpc\(/)
    }
  })

  it('client brut : jamais renvoyé, seulement passé à forBand', () => {
    for (const file of RAW_CLIENT_FILES) {
      const src = SOURCES.find((s) => s.file === file)?.code ?? ''
      // Une seule création, la lecture de la liste blanche, puis forBand(admin, …).
      expect(src.match(/\badmin\b/g)).toHaveLength(3)
      expect(src).toMatch(/const admin = createClient\(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY/)
      expect(src).toMatch(/db: forBand\(admin, /)
      expect(src).not.toMatch(/export\s+(const|let|var)\s+admin\b/)
    }
  })

  it('ailleurs : toute requête passe par le client borné (db)', () => {
    const offenders = SOURCES.filter((s) => !RAW_CLIENT_FILES.includes(s.file) && s.file !== '_shared/bandScope.ts')
      .flatMap((s) => queries(s.code).map((q) => ({ file: s.file, q })))
      .filter(({ q }) => !SCOPED_RECEIVERS.some((r) => q.startsWith(`${r}.`)))
    expect(offenders).toEqual([])
  })

  it('bandScope.ts : le client brut ne sert qu’à from(table) et rpc(fn) filtrés', () => {
    const src = SOURCES.find((s) => s.file === '_shared/bandScope.ts')?.code ?? ''
    const raw = [...src.matchAll(/raw\.(\w+)\(/g)].map((m) => m[1])
    expect([...new Set(raw)].sort()).toEqual(['from', 'rpc'])
    // Chaque lecture, modification et suppression reçoit le filtre du groupe.
    for (const op of ['select', 'update', 'delete']) {
      expect(src).toMatch(new RegExp(`raw\\.from\\(table\\)\\.${op}\\([^)]*\\)\\.eq\\('band_id', bandId\\)`))
    }
    expect(src).toMatch(/raw\.rpc\(fn, \{ p_band_id: bandId, \.\.\.args \}\)/)
  })
})

describe('BAR-1172 (G12) : le groupe ne vient jamais de la requête', () => {
  const functionFiles = SOURCES.filter((s) => !s.file.startsWith('_shared/'))

  it('les points d’entrée des fonctions sont lus', () => {
    expect(functionFiles.length).toBeGreaterThanOrEqual(8)
  })

  it('band_id seulement dans une cible de conflit d’upsert ; bandId seulement depuis requireMember', () => {
    const offenders = functionFiles.flatMap((s) => {
      const withoutConflict = s.code.replace(/onConflict:\s*(['"])[^'"]*\1/g, '')
      const out: string[] = []
      if (/band_id/.test(withoutConflict)) out.push(`${s.file}: band_id`)
      const bandIds = [...withoutConflict.matchAll(/([\w.]*)\bbandId\b/g)].map((m) => m[1])
      if (bandIds.some((r) => r !== 'caller.')) out.push(`${s.file}: bandId hors caller`)
      if (/x-band|searchParams\.get\(\s*['"]band/i.test(withoutConflict)) out.push(`${s.file}: groupe lu dans la requête`)
      return out
    })
    expect(offenders).toEqual([])
  })
})
