// BAR-655 : garde-fou contre les dates figées proches dans les tests qui lisent l'horloge réelle.
//
// Contexte : bar213.test.ts a cassé la CI le 19/12/2026 (BAR-650) parce qu'une date de publication
// écrite en dur est passée sous `now()`. La base applique alors une autre règle
// (`publication_date_in_past`, `decision_deadline_in_past`) et le test échoue sans changement de code.
//
// Périmètre :
// - `src/test/**` : tests PGlite, où chaque RPC lit `now()` (échéances, dates de publication) ;
// - `e2e/**` : specs Playwright, qui tournent sur l'horloge réelle du navigateur.
// Les autres tests unitaires injectent leur `now` : la suite complète a été rejouée avec une horloge
// avancée au 31/12/2035 sans aucun échec (diagnostic de BAR-655).
//
// Règle : une date littérale AAAA-MM-JJ, postérieure à aujourd'hui et antérieure au SEUIL, est
// refusée. Une telle date deviendra un jour passée et changera le comportement du test.
// À la place : une date calculée depuis `Date.now()` (voir `enJours()` dans bar213.test.ts), ou une
// date lointaine (≥ 2036). Pour un changement d'heure, garder le jour et l'heure locales et choisir
// une année au même calendrier (ex. 2038 pour 2027 : bascules les dim. 28/03 et 31/10).
//
// Exception : ajouter `date-figee-ok: <raison>` en commentaire sur la ligne (date jamais comparée à
// `now()`, par exemple une date proposée dans un vote).
//
// Le SEUIL est fixe : l'ensemble des dates signalées ne peut que se réduire avec le temps, donc ce
// test ne peut pas casser tout seul un jour donné (BAR-215).
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const SEUIL = '2036-01-01'
const DOSSIERS = ['src/test', 'e2e']
const EXTENSIONS = /\.(ts|tsx|mjs|js)$/
const MARQUEUR = 'date-figee-ok'
const DATE = /(?<!\d)(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?!\d)/g

interface DateFigee {
  ligne: number
  date: string
  texte: string
}

/** Dates littérales de `source` comprises strictement entre `aujourdhui` et `seuil` (AAAA-MM-JJ). */
function datesFigeesProches(source: string, aujourdhui: string, seuil = SEUIL): DateFigee[] {
  const trouvees: DateFigee[] = []
  source.split('\n').forEach((texte, i) => {
    const t = texte.trim()
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return
    if (texte.includes(MARQUEUR)) return
    for (const m of texte.matchAll(DATE)) {
      if (m[0] > aujourdhui && m[0] < seuil) trouvees.push({ ligne: i + 1, date: m[0], texte: t })
    }
  })
  return trouvees
}

function fichiers(dossier: string): string[] {
  return readdirSync(dossier).flatMap((nom) => {
    const chemin = join(dossier, nom)
    if (statSync(chemin).isDirectory()) return fichiers(chemin)
    return EXTENSIONS.test(nom) ? [chemin] : []
  })
}

const jour = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`

describe('BAR-655 : détection des dates figées proches', () => {
  // Dates construites pour que ce fichier ne contienne pas lui-même de date proche littérale.
  const AUJ = jour(2030, 6, 15)
  const PROCHE = jour(2030, 6, 16)
  const LOIN = jour(2036, 1, 1)
  const PASSEE = jour(2030, 6, 15)

  it('signale une date future antérieure au seuil, avec sa ligne', () => {
    const src = `const a = 1\nawait rpc({ p_deadline: '${PROCHE}T18:00:00Z' })`
    expect(datesFigeesProches(src, AUJ)).toEqual([
      { ligne: 2, date: PROCHE, texte: `await rpc({ p_deadline: '${PROCHE}T18:00:00Z' })` },
    ])
  })

  it('laisse passer les dates passées ou du jour, et les dates lointaines (≥ seuil)', () => {
    const src = `f('${PASSEE}')\nf('${jour(2026, 12, 1)}')\nf('${LOIN}')\nf('${jour(2099, 6, 20)}')`
    expect(datesFigeesProches(src, AUJ)).toEqual([])
  })

  it('ignore les commentaires et les lignes marquées date-figee-ok', () => {
    const src = [
      `// une date figée (${PROCHE}) finit par passer`,
      ` * exemple : ${PROCHE}`,
      `opt('${PROCHE}') // ${MARQUEUR} : date proposée, jamais comparée à now()`,
    ].join('\n')
    expect(datesFigeesProches(src, AUJ)).toEqual([])
  })

  it('ignore les formes qui ne sont pas des dates (mois 13, jour 45)', () => {
    expect(datesFigeesProches(`'${jour(2030, 13, 45)}T25:00:00Z'`, AUJ)).toEqual([])
  })
})

describe('BAR-655 : aucune date figée proche dans les tests qui lisent l’horloge réelle', () => {
  it(`src/test et e2e : pas de date littérale entre aujourd’hui et ${SEUIL}`, () => {
    const aujourdhui = new Date().toISOString().slice(0, 10)
    const racine = process.cwd()
    const ici = relative(racine, join(racine, 'src/test/dates-figees.test.ts'))
    const fautes = DOSSIERS.flatMap((d) => fichiers(join(racine, d)))
      .map((f) => relative(racine, f))
      .filter((f) => f !== ici)
      .flatMap((f) =>
        datesFigeesProches(readFileSync(join(racine, f), 'utf8'), aujourdhui).map(
          (x) => `${f}:${x.ligne} — ${x.date} — ${x.texte}`
        )
      )
    expect(
      fautes,
      'Date figée proche : calcule-la depuis Date.now() ou passe-la en 2036 ou plus (voir l’en-tête de ce fichier).'
    ).toEqual([])
  })
})
