// BAR-1172 (G16, correction F) : périmètre Drive d'un groupe, variante (a).
//
// Un seul compte de service Google lit les fichiers de tous les groupes. Chaque
// groupe a donc un ou plusieurs dossiers racine, enregistrés en SQL à
// l'embarquement (public.band_drive_roots, aucune écriture depuis l'app).
// drive-media ne sert un fichier que s'il est rangé sous un dossier racine du
// groupe de l'appelant. Pour le savoir, on remonte les dossiers parents du
// fichier (files.get sur chaque parent : jamais de files.list ni de recherche),
// avec un nombre d'appels borné et un cache, jusqu'au sommet visible par le
// compte de service. Puis la base dit, pour les dossiers de cette chaîne, s'ils
// sont des racines du groupe de l'appelant ou d'un autre groupe
// (drive_media_root_owners, service_role, borné au groupe).
//
// Règle : le fichier est dans le périmètre si la chaîne contient une racine du
// groupe de l'appelant ET aucune racine d'un autre groupe. Un dossier enregistré
// par erreur sous un dossier d'un autre groupe (ou au-dessus) ne sert donc rien
// à personne (échec fermé) au lieu de donner les fichiers de l'un à l'autre.
// Hors périmètre, drive-media répond exactement comme pour un fichier non
// partagé avec le compte de service.
//
// Module pur (lecture des dossiers injectée) : testé par vitest (driveScope.test.ts).
import { isSafeDriveFileId } from './security.ts'

/** Champs lus sur un dossier parent : rien d'autre que sa place dans l'arborescence. */
export const DRIVE_FOLDER_FIELDS = 'id,parents,driveId'
/** Appels files.get au plus pour remonter la chaîne d'UN fichier (hors cache). */
export const MAX_SCOPE_LOOKUPS = 12
export const FOLDER_CACHE_TTL_MS = 10 * 60 * 1000
export const FOLDER_CACHE_MAX_ENTRIES = 1000

/** Dossier lu chez Google : visible (avec ses parents) ou invisible pour le compte de service. */
export type FolderInfo = { visible: true; parents: string[]; driveId: string | null } | { visible: false }

/** Lecture d'un dossier : `indisponible` = panne, quota ou délai (périmètre inconnu). */
export type FolderLookup = (folderId: string) => Promise<FolderInfo | 'indisponible'>

export type ScopeChain = { ok: true; folders: string[]; complete: boolean } | { ok: false; state: 'indisponible' }

/** Identifiants de dossiers lus chez Google, traités comme non fiables. */
export function safeFolderIds(value: unknown): string[] {
  if (typeof value === 'string') return isSafeDriveFileId(value) ? [value] : []
  if (!Array.isArray(value)) return []
  return value.filter(isSafeDriveFileId).slice(0, 10)
}

/**
 * Chaîne des dossiers au-dessus d'un fichier : son Drive partagé éventuel, ses
 * parents, et les leurs, jusqu'au sommet visible par le compte de service.
 * `complete` = false si la borne d'appels a été atteinte avant le sommet.
 */
export async function ancestorChain(
  file: { parents?: unknown; driveId?: unknown },
  lookup: FolderLookup,
  maxLookups: number = MAX_SCOPE_LOOKUPS
): Promise<ScopeChain> {
  const folders: string[] = []
  const seen = new Set<string>()
  const queue = [...safeFolderIds(file.parents), ...safeFolderIds(file.driveId)]
  let lookups = 0
  while (queue.length > 0) {
    const id = queue.shift() as string
    if (seen.has(id)) continue
    seen.add(id)
    folders.push(id)
    if (lookups >= maxLookups) return { ok: true, folders, complete: false }
    lookups += 1
    const info = await lookup(id)
    if (info === 'indisponible') return { ok: false, state: 'indisponible' }
    if (!info.visible) continue // sommet atteint sur cette branche
    queue.push(...info.parents, ...(info.driveId ? [info.driveId] : []))
  }
  return { ok: true, folders, complete: true }
}

/**
 * Décision de périmètre. `owners` : pour chaque dossier de la chaîne qui est
 * une racine enregistrée, true = groupe de l'appelant, false = autre groupe.
 * Une chaîne incomplète (borne atteinte) n'est jamais dans le périmètre.
 */
export function isInBandScope(chain: ScopeChain, owners: ReadonlyMap<string, boolean>): boolean {
  if (!chain.ok || !chain.complete) return false
  let own = false
  for (const id of chain.folders) {
    const owner = owners.get(id)
    if (owner === false) return false
    if (owner === true) own = true
  }
  return own
}

/**
 * Cache des dossiers lus (partagé entre les requêtes d'une même instance) : la
 * place d'un dossier dans l'arborescence ne dépend pas de l'appelant. Les
 * pannes (`indisponible`) ne sont jamais mises en cache. Renvoie une fabrique :
 * chaque requête y branche sa propre lecture (son jeton, son délai).
 */
export function createFolderCache(
  now: () => number = Date.now,
  ttlMs: number = FOLDER_CACHE_TTL_MS,
  maxEntries: number = FOLDER_CACHE_MAX_ENTRIES
): (lookup: FolderLookup) => FolderLookup {
  const cache = new Map<string, { info: FolderInfo; at: number }>()
  return (lookup) => async (folderId: string) => {
    const hit = cache.get(folderId)
    if (hit && now() - hit.at < ttlMs) return hit.info
    const info = await lookup(folderId)
    if (info === 'indisponible') return info
    cache.delete(folderId)
    if (cache.size >= maxEntries) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
    cache.set(folderId, { info, at: now() })
    return info
  }
}
