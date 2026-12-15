// BAR-20 : chaque fonction edge du dépôt doit être déclarée dans
// supabase/config.toml avec verify_jwt = true, pour qu'un redéploiement ne
// désactive pas la vérification du JWT par la passerelle.
import { describe, expect, it } from 'vitest'
import configToml from '../../config.toml?raw'

// Fonctions du dépôt = dossiers supabase/functions/<nom>/index.ts (hors _shared).
const functionEntries = import.meta.glob('../*/index.ts')

function functionNames(): string[] {
  return Object.keys(functionEntries)
    .map((file) => file.split('/')[1])
    .filter((name) => !name.startsWith('_'))
    .sort()
}

/** Lecture minimale des sections [functions.<nom>] et de leur verify_jwt. */
function parseFunctionSections(toml: string): Map<string, string | undefined> {
  const sections = new Map<string, string | undefined>()
  let current: string | null = null
  for (const raw of toml.split('\n')) {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) continue
    const header = line.match(/^\[(.+)\]$/)
    if (header) {
      const fn = header[1].match(/^functions\.([A-Za-z0-9_-]+)$/)
      current = fn ? fn[1] : null
      if (current) sections.set(current, undefined)
      continue
    }
    const kv = line.match(/^verify_jwt\s*=\s*(\S+)$/)
    if (current && kv) sections.set(current, kv[1])
  }
  return sections
}

describe('supabase/config.toml', () => {
  const sections = parseFunctionSections(configToml)
  const names = functionNames()

  it('liste au moins les fonctions connues', () => {
    expect(names).toEqual(
      expect.arrayContaining([
        'concert-notifications',
        'concert-preparation-members',
        'concert-preparation-reminders',
        'drive-media',
        'gmail-auth',
        'gmail-sync',
        'gmail-thread',
        'push-notifications',
      ])
    )
  })

  it.each(names)('%s : verify_jwt = true', (name) => {
    expect(sections.get(name)).toBe('true')
  })

  it('ne déclare aucune fonction absente du dépôt', () => {
    expect([...sections.keys()].filter((name) => !names.includes(name))).toEqual([])
  })

  it("le parseur détecte un verify_jwt = false", () => {
    const parsed = parseFunctionSections('[functions.x]\nverify_jwt = false # commentaire\n[functions.y]\n')
    expect(parsed.get('x')).toBe('false')
    expect(parsed.has('y')).toBe(true)
    expect(parsed.get('y')).toBeUndefined()
  })
})
