import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Polices servies par l'app (BAR-1192) : src/fonts.css et absence de Google Fonts.
const ROOT = process.cwd()
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')

type Face = { family: string; style: string; display: string; file: string; ranges: string[] }

const FACES: Face[] = [...read('src/fonts.css').matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body]) => ({
  family: /font-family:\s*'([^']+)'/.exec(body)?.[1] ?? '',
  style: /font-style:\s*(\w+)/.exec(body)?.[1] ?? '',
  display: /font-display:\s*(\w+)/.exec(body)?.[1] ?? '',
  file: /url\('([^']+)'\)/.exec(body)?.[1] ?? '',
  ranges: (/unicode-range:\s*([^;]+);/.exec(body)?.[1] ?? '').split(',').map((r) => r.trim()),
}))

const subsetOf = (face: Face) => /-(latin-ext|latin)-/.exec(face.file)?.[1]

function covers(face: Face, char: string): boolean {
  const code = char.codePointAt(0)!
  return face.ranges.some((range) => {
    const [from, to = from] = range.replace(/^U\+/, '').split('-').map((hex) => parseInt(hex, 16))
    return code >= from && code <= to
  })
}

describe('src/fonts.css (BAR-1192)', () => {
  it('déclare Inter (droit et italique) et Outfit, en latin-ext puis latin uniquement', () => {
    // L'ordre compte : la dernière règle l'emporte quand les plages se recoupent.
    expect(FACES.map((face) => `${face.family} ${face.style} ${subsetOf(face)}`)).toEqual([
      'Inter normal latin-ext',
      'Inter normal latin',
      'Inter italic latin-ext',
      'Inter italic latin',
      'Outfit normal latin-ext',
      'Outfit normal latin',
    ])
    expect(FACES.every((face) => face.display === 'swap')).toBe(true)
  })

  it('chaque fichier de police existe dans son paquet', () => {
    for (const face of FACES) {
      expect(existsSync(join(ROOT, 'node_modules', face.file)), face.file).toBe(true)
    }
  })

  it('le texte de l’interface en français est couvert par latin, déclarée après latin-ext', () => {
    // U+202F : espace fine insécable des nombres (fr-FR) et des champs date natifs. Absente du
    // fichier, mais déclarée en latin comme chez Google : Chrome la dessine alors comme avant.
    const text = 'Répétition à l’Élysée : « Ça déchire ! » – 1\u202F250,50\u00A0€ … Noël, œuvre, ÿ, ÀÂÆÇÈÉÊËÎÏÔŒÙÛÜ'
    for (const face of FACES.filter((f) => subsetOf(f) === 'latin')) {
      expect([...text].filter((char) => !covers(face, char)), `${face.family} ${face.style}`).toEqual([])
    }
    // Une espace, présente dans presque tout texte, ne doit jamais faire télécharger latin-ext.
    for (const face of FACES.filter((f) => subsetOf(f) === 'latin-ext')) {
      expect([' ', '\u00A0', '\u202F'].filter((char) => covers(face, char)), `${face.family} ${face.style}`).toEqual([])
    }
  })

  it('les noms propres hors latin-1 restent dans la police (latin-ext)', () => {
    for (const char of ['ł', 'ő', 'č', 'ş', 'Ÿ']) {
      for (const family of ['Inter', 'Outfit']) {
        const faces = FACES.filter((face) => face.family === family && subsetOf(face) === 'latin-ext')
        expect(faces.length).toBeGreaterThan(0)
        for (const face of faces) expect(covers(face, char), `${family} ${face.style} ${char}`).toBe(true)
      }
    }
  })
})

describe('Google Fonts (BAR-1192)', () => {
  // Points échappés acceptés : l'ancienne route de src/sw.ts était une regex (`fonts\.googleapis\.com`).
  const GOOGLE_FONTS = /fonts\\?\.(googleapis|gstatic)\\?\.com/i

  function shippedFiles(dir: string): string[] {
    return readdirSync(join(ROOT, dir)).flatMap((name) => {
      const path = `${dir}/${name}`
      if (statSync(join(ROOT, path)).isDirectory()) return path === 'src/test' ? [] : shippedFiles(path)
      return /\.(test|spec)\.tsx?$/.test(name) ? [] : [path]
    })
  }

  it('n’apparaît plus dans le code livré (index.html, vercel.json, vite.config.ts, public/, src/)', () => {
    const files = ['index.html', 'vercel.json', 'vite.config.ts', ...shippedFiles('public'), ...shippedFiles('src')]
    expect(files).toContain('src/sw.ts')
    expect(files.filter((file) => GOOGLE_FONTS.test(read(file)))).toEqual([])
  })
})
