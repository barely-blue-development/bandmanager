// @vitest-environment node
// BAR-1172 (G16) : périmètre Drive d'un groupe (logique pure).
import { describe, expect, it, vi } from 'vitest'

import {
  MAX_SCOPE_LOOKUPS,
  ancestorChain,
  createFolderCache,
  isInBandScope,
  safeFolderIds,
  type FolderInfo,
  type FolderLookup,
} from './driveScope'

const RACINE_A = 'racineGroupeA_000001'
const RACINE_B = 'racineGroupeB_000001'
const SOUS_A = 'sousDossierA_000001'
const MON_DRIVE = 'monDriveInvisible_01'
const PARTAGE = 'drivePartage_000001'

/** Arborescence simulée : dossier → parents ; absent = invisible pour le compte de service. */
function tree(parents: Record<string, string[]>, driveIds: Record<string, string> = {}) {
  const lookup = vi.fn(async (id: string): Promise<FolderInfo | 'indisponible'> =>
    id in parents ? { visible: true, parents: parents[id], driveId: driveIds[id] ?? null } : { visible: false }
  )
  return lookup
}

const own = (...ids: string[]) => new Map(ids.map((id) => [id, true]))

describe('safeFolderIds', () => {
  it('garde les identifiants sûrs, au plus 10', () => {
    expect(safeFolderIds([RACINE_A, '../x', 42, 'https://evil.test/a', SOUS_A])).toEqual([RACINE_A, SOUS_A])
    expect(safeFolderIds(PARTAGE)).toEqual([PARTAGE])
    expect(safeFolderIds('abc')).toEqual([])
    expect(safeFolderIds(undefined)).toEqual([])
    expect(safeFolderIds({ 0: RACINE_A })).toEqual([])
    expect(safeFolderIds(Array.from({ length: 12 }, (_, i) => `dossier_${String(i).padStart(6, '0')}`))).toHaveLength(10)
  })
})

describe('ancestorChain', () => {
  it('remonte les parents jusqu’au sommet visible', async () => {
    const lookup = tree({ [SOUS_A]: [RACINE_A], [RACINE_A]: [MON_DRIVE] })
    const chain = await ancestorChain({ parents: [SOUS_A] }, lookup)
    expect(chain).toEqual({ ok: true, folders: [SOUS_A, RACINE_A, MON_DRIVE], complete: true })
    expect(lookup).toHaveBeenCalledTimes(3)
  })

  it('suit le Drive partagé du fichier et des dossiers', async () => {
    const lookup = tree({ [SOUS_A]: [PARTAGE], [PARTAGE]: [] }, { [SOUS_A]: PARTAGE })
    const chain = await ancestorChain({ parents: [SOUS_A], driveId: PARTAGE }, lookup)
    expect(chain).toEqual({ ok: true, folders: [SOUS_A, PARTAGE], complete: true })
  })

  it('plusieurs parents : toutes les branches sont lues', async () => {
    const lookup = tree({ [RACINE_A]: [], [RACINE_B]: [] })
    const chain = await ancestorChain({ parents: [RACINE_A, RACINE_B] }, lookup)
    expect(chain).toEqual({ ok: true, folders: [RACINE_A, RACINE_B], complete: true })
  })

  it('boucle dans l’arborescence : chaque dossier lu une fois', async () => {
    const lookup = tree({ [SOUS_A]: [RACINE_A], [RACINE_A]: [SOUS_A] })
    const chain = await ancestorChain({ parents: [SOUS_A] }, lookup)
    expect(chain).toEqual({ ok: true, folders: [SOUS_A, RACINE_A], complete: true })
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('borne atteinte : chaîne incomplète, jamais plus de MAX_SCOPE_LOOKUPS lectures', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => `profond_${String(i).padStart(6, '0')}`)
    const parents = Object.fromEntries(ids.map((id, i) => [id, i + 1 < ids.length ? [ids[i + 1]] : []]))
    const lookup = tree(parents)
    const chain = await ancestorChain({ parents: [ids[0]] }, lookup)
    expect(chain.ok && chain.complete).toBe(false)
    expect(lookup).toHaveBeenCalledTimes(MAX_SCOPE_LOOKUPS)
  })

  it('panne Google sur un dossier → indisponible', async () => {
    const lookup: FolderLookup = async (id) => (id === RACINE_A ? 'indisponible' : { visible: true, parents: [RACINE_A], driveId: null })
    expect(await ancestorChain({ parents: [SOUS_A] }, lookup)).toEqual({ ok: false, state: 'indisponible' })
  })

  it('identifiants de parents non sûrs : ignorés (jamais envoyés à Google)', async () => {
    const lookup = tree({})
    const chain = await ancestorChain({ parents: ['../files?q=x', 'https://evil.test'] }, lookup)
    expect(chain).toEqual({ ok: true, folders: [], complete: true })
    expect(lookup).not.toHaveBeenCalled()
  })
})

describe('isInBandScope', () => {
  const chain = (folders: string[], complete = true) => ({ ok: true as const, folders, complete })

  it('racine du groupe dans la chaîne → dans le périmètre', () => {
    expect(isInBandScope(chain([SOUS_A, RACINE_A, MON_DRIVE]), own(RACINE_A))).toBe(true)
  })

  it('aucune racine → hors périmètre (fichier partagé un à un, ou ailleurs)', () => {
    expect(isInBandScope(chain([MON_DRIVE]), new Map())).toBe(false)
    expect(isInBandScope(chain([]), new Map())).toBe(false)
  })

  it('racine d’un autre groupe seulement → hors périmètre', () => {
    expect(isInBandScope(chain([SOUS_A, RACINE_B]), new Map([[RACINE_B, false]]))).toBe(false)
  })

  it('racine du groupe ET racine d’un autre groupe (imbriquées ou deux parents) → hors périmètre (échec fermé)', () => {
    const owners = new Map([
      [RACINE_A, true],
      [RACINE_B, false],
    ])
    expect(isInBandScope(chain([SOUS_A, RACINE_A, RACINE_B]), owners)).toBe(false)
    expect(isInBandScope(chain([RACINE_B, RACINE_A]), owners)).toBe(false)
  })

  it('chaîne incomplète ou indisponible → hors périmètre', () => {
    expect(isInBandScope(chain([SOUS_A, RACINE_A], false), own(RACINE_A))).toBe(false)
    expect(isInBandScope({ ok: false, state: 'indisponible' }, own(RACINE_A))).toBe(false)
  })
})

describe('createFolderCache', () => {
  it('un dossier lu n’est relu qu’après le délai', async () => {
    let t = 0
    const cache = createFolderCache(() => t, 1000)
    const lookup = tree({ [RACINE_A]: [] })
    const cached = cache(lookup)
    await cached(RACINE_A)
    await cached(RACINE_A)
    expect(lookup).toHaveBeenCalledTimes(1)
    // Partagé entre requêtes (autre lecture branchée sur le même cache).
    const other = tree({ [RACINE_A]: [] })
    await cache(other)(RACINE_A)
    expect(other).not.toHaveBeenCalled()
    t = 1000
    await cached(RACINE_A)
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('une panne n’est jamais mise en cache', async () => {
    const cache = createFolderCache(() => 0)
    const lookup = vi.fn<FolderLookup>().mockResolvedValueOnce('indisponible').mockResolvedValue({ visible: false })
    const cached = cache(lookup)
    expect(await cached(RACINE_A)).toBe('indisponible')
    expect(await cached(RACINE_A)).toEqual({ visible: false })
    expect(await cached(RACINE_A)).toEqual({ visible: false })
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('taille bornée : la plus ancienne entrée sort', async () => {
    const cache = createFolderCache(() => 0, 60_000, 2)
    const lookup = tree({})
    const cached = cache(lookup)
    await cached('dossier_000001')
    await cached('dossier_000002')
    await cached('dossier_000003')
    await cached('dossier_000001')
    expect(lookup).toHaveBeenCalledTimes(4)
    await cached('dossier_000003')
    expect(lookup).toHaveBeenCalledTimes(4)
  })
})
