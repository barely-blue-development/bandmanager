// @vitest-environment node
// BAR-1173 : PostgREST refuse d'embarquer une table quand plusieurs relations y mènent
// (erreur PGRST201). Depuis les clés composites `(…, band_id)` de BAR-1168, `app_users` et
// `bands` sont reliées quatre fois : par la clé `app_users_band_id_fkey` et par trois tables de
// jonction. Le profil se lisait avec `bands(…)` sans indice, et plus aucun compte n'entrait dans
// l'app sur la base Test (recette de Jerome et Rached), alors que les tests simulés passaient.
//
// Ce test rejoue les migrations sur un vrai Postgres (PGlite) et compte les relations comme le
// fait PostgREST. Il vérifie ensuite que chaque `select` du code (front et fonctions edge) qui
// embarque une table désigne exactement une relation.
//
// Modèle de PostgREST reproduit ici (les vues ne sont pas comptées) :
//   - plusieurs-à-un : clé étrangère de la table vers la table embarquée ;
//   - un-à-plusieurs : clé étrangère de la table embarquée vers la table ;
//   - plusieurs-à-plusieurs : table de jonction qui a une clé étrangère vers chacune des deux
//     tables, toutes leurs colonnes faisant partie de sa clé primaire.
// Seule la clé primaire fait une table de jonction, pas une contrainte UNIQUE : PostgREST ne
// cherche les jonctions que parmi les colonnes de la clé primaire (`addM2MRels` et `tablePKCols`,
// `src/library/PostgREST/SchemaCache.hs`, lu le 30/12/2026, BAR-1191). Une contrainte UNIQUE
// ne fait que changer un plusieurs-à-un en un-à-un, sans relation de plus. La base Test le
// confirme : `concert_preparation_member_statuses` et `push_subscriptions` ont une contrainte
// UNIQUE qui couvre leurs clés vers `app_users` et `bands`, et son PGRST201 listait 4 relations,
// pas 6.
// Un indice `table!indice(…)` retient la relation dont la clé porte ce nom, dont l'unique
// colonne porte ce nom, ou dont la table de jonction porte ce nom.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')

interface Relation {
  kind: 'm2o' | 'o2m' | 'm2m'
  /** Nom de la clé étrangère, ou de la table de jonction pour une relation plusieurs-à-plusieurs. */
  via: string
  /** Colonnes de la clé étrangère (côté qui la porte). */
  cols: string[]
}

interface Embed {
  file: string
  table: string
  target: string
  hint: string | null
}

// --- Embarquements écrits dans le code -----------------------------------------------------------

const SOURCE_DIRS = ['src', 'supabase/functions']

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) ? [path] : []
  })
}

/**
 * Tables embarquées dans une liste de colonnes PostgREST, sous-embarquements compris :
 * `alias:table!indice!inner(colonnes)`, `...table(colonnes)`.
 */
function parseEmbeds(table: string, columns: string): Omit<Embed, 'file'>[] {
  const found: Omit<Embed, 'file'>[] = []
  let tokenStart = 0
  let i = 0
  while (i < columns.length) {
    if (columns[i] === ',') tokenStart = i + 1
    if (columns[i] !== '(') {
      i++
      continue
    }
    let depth = 1
    let end = i + 1
    while (end < columns.length && depth > 0) {
      if (columns[end] === '(') depth++
      if (columns[end] === ')') depth--
      end++
    }
    const spec = columns.slice(tokenStart, i).trim().replace(/^\.\.\./, '')
    const [target, ...modifiers] = spec.slice(spec.indexOf(':') + 1).split('!')
    const hint = modifiers.find((m) => m !== 'inner' && m !== 'left') ?? null
    found.push({ table, target, hint })
    found.push(...parseEmbeds(target, columns.slice(i + 1, end - 1)))
    i = end
  }
  return found
}

/** `.from('table')` suivi directement de `.select('colonnes')`. */
const FROM_SELECT = /\.from\(\s*(['"`])(\w+)\1\s*\)\s*(\.select\(\s*(['"`])([\s\S]*?)\4)/g
/** Tout `.select('colonnes')`, pour repérer un embarquement dont la table n'est pas lisible. */
const ANY_SELECT = /\.select\(\s*(['"`])([\s\S]*?)\1/g

const embeds: Embed[] = []
/** `select` qui embarquent une table sans `.from(…)` juste avant : ce test ne sait pas les vérifier. */
const unchecked: string[] = []

for (const file of SOURCE_DIRS.flatMap(sourceFiles)) {
  const source = read(file)
  const checkedAt = new Set<number>()
  for (const m of source.matchAll(FROM_SELECT)) {
    checkedAt.add(m.index + m[0].indexOf(m[3]))
    for (const embed of parseEmbeds(m[2], m[5])) embeds.push({ file, ...embed })
  }
  for (const m of source.matchAll(ANY_SELECT)) {
    if (m[2].includes('(') && !checkedAt.has(m.index)) {
      unchecked.push(`${file}:${source.slice(0, m.index).split('\n').length}`)
    }
  }
}

// --- Relations vues par PostgREST sur le schéma rejoué --------------------------------------------

const RELATIONS_SQL = `
with fk as (
  select c.conname::text as conname, t.relname::text as tbl, ft.relname::text as ftbl,
         array(select a.attname::text from unnest(c.conkey) as k(n)
               join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n order by 1) as cols
  from pg_constraint c
  join pg_class t on t.oid = c.conrelid
  join pg_class ft on ft.oid = c.confrelid
  where c.contype = 'f'
    and t.relnamespace = 'public'::regnamespace
    and ft.relnamespace = 'public'::regnamespace
),
pk as (
  select t.relname::text as tbl,
         array(select a.attname::text from unnest(c.conkey) as k(n)
               join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n) as cols
  from pg_constraint c
  join pg_class t on t.oid = c.conrelid
  where c.contype = 'p' and t.relnamespace = 'public'::regnamespace
)
select 'm2o' as kind, conname as via, cols from fk where tbl = $1 and ftbl = $2
union all
select 'o2m', conname, cols from fk where tbl = $2 and ftbl = $1 and $1 <> $2
union all
select 'm2m', a.tbl, a.cols || b.cols
from fk a
join fk b on b.tbl = a.tbl and b.conname <> a.conname
join pk on pk.tbl = a.tbl
where a.ftbl = $1 and b.ftbl = $2 and (a.cols || b.cols) <@ pk.cols
`

async function relations(db: PGlite, table: string, target: string): Promise<Relation[]> {
  const res = await db.query<Relation>(RELATIONS_SQL, [table, target])
  return res.rows
}

function retained(rels: Relation[], hint: string | null): Relation[] {
  if (!hint) return rels
  return rels.filter((r) => r.via === hint || (r.kind !== 'm2m' && r.cols.length === 1 && r.cols[0] === hint))
}

const describeRelation = (r: Relation) => `${r.kind} ${r.via}`

describe('BAR-1173 — embarquements PostgREST sur le schéma rejoué', () => {
  let db: PGlite

  beforeAll(async () => {
    db = new PGlite({ extensions: { uuid_ossp, pgcrypto } })
    await db.exec(read('supabase/tests/harness/supabase_shell.sql'))
    const migrations = readdirSync(join(ROOT, 'supabase/migrations'))
      .filter((f) => f.endsWith('.sql'))
      .sort()
    for (const f of migrations) await db.exec(read(`supabase/migrations/${f}`))
  }, 120_000)

  afterAll(async () => {
    await db?.close()
  })

  it('témoin : sans indice, `bands` depuis `app_users` mène à 4 relations, comme le PGRST201 de la base Test', async () => {
    const rels = await relations(db, 'app_users', 'bands')
    expect(rels.map(describeRelation).sort()).toEqual([
      'm2m custom_dictionary',
      'm2m decision_participations',
      'm2m publication_votes',
      'm2o app_users_band_id_fkey',
    ])
  })

  it('le profil désigne son groupe par une seule relation : app_users.band_id → bands', async () => {
    const profile = embeds.filter((e) => e.file === 'src/lib/app-users.ts' && e.target === 'bands')
    expect(profile).toEqual([
      { file: 'src/lib/app-users.ts', table: 'app_users', target: 'bands', hint: 'app_users_band_id_fkey' },
    ])
    expect(retained(await relations(db, 'app_users', 'bands'), profile[0].hint)).toEqual([
      { kind: 'm2o', via: 'app_users_band_id_fkey', cols: ['band_id'] },
    ])
  })

  it('chaque select du code qui embarque une table désigne exactement une relation', async () => {
    // Le relevé n'est pas vide : il trouve au moins les embarquements connus au 30/12.
    expect(embeds.map((e) => `${e.file} ${e.table} → ${e.target}`)).toEqual(
      expect.arrayContaining([
        'src/lib/app-users.ts app_users → bands',
        'src/components/features/gmail/GmailThreadDetail.tsx concerts → venues',
        'supabase/functions/concert-notifications/index.ts concerts → venues',
        'supabase/functions/concert-preparation-reminders/index.ts concerts → venues',
      ]),
    )

    const notSingle: string[] = []
    for (const e of embeds) {
      const rels = retained(await relations(db, e.table, e.target), e.hint)
      if (rels.length !== 1) {
        const spec = `${e.table} → ${e.target}${e.hint ? `!${e.hint}` : ''}`
        notSingle.push(`${e.file} : ${spec} (${rels.map(describeRelation).join(', ') || 'aucune relation'})`)
      }
    }
    expect(notSingle).toEqual([])
  })

  it('chaque select qui embarque une table suit directement son .from(…), pour être vérifié ici', () => {
    expect(unchecked).toEqual([])
  })
})
