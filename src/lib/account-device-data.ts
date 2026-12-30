/**
 * Données d'un compte gardées dans ce navigateur, effacées à la déconnexion (condition G20 de la
 * revue de Charles, BAR-1170 ; BAR-1173). Un autre compte, peut-être d'un autre groupe, connecté
 * ensuite dans le même navigateur n'en voit rien.
 * - Brouillons de décision et de publication (déjà rangés par compte : `decision-draft.ts`,
 *   `publication-draft.ts`).
 * - Dernier dossier ouvert dans le sélecteur Google Drive (le Drive du groupe).
 *
 * Restent : le thème, le choix de groupe de développement (`bands.ts`) et la liste des membres
 * saisie sur la page Groupe, rangée par groupe (`group-settings.ts`).
 *
 * Les clés sont recopiées ici plutôt qu'importées : ce module est chargé avec `AuthContext`, au
 * démarrage, et ne doit pas tirer les modules de brouillon dans le chunk d'entrée. Un test vérifie
 * qu'elles restent identiques à celles des modules qui les écrivent.
 */

/** Préfixes des brouillons : `bm:decision-draft:<compte>` et `bm_publication_draft:<compte>:<portée>`. */
export const ACCOUNT_DEVICE_KEY_PREFIXES: readonly string[] = ['bm:decision-draft:', 'bm_publication_draft:']

/** Clés exactes : dernier dossier du sélecteur Google Drive. */
export const ACCOUNT_DEVICE_KEYS: readonly string[] = ['drive_picker_last_folder']

type PurgeableStorage = Pick<Storage, 'length' | 'key' | 'removeItem'>

function browserLocalStorage(): PurgeableStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function isAccountDeviceKey(key: string): boolean {
  return ACCOUNT_DEVICE_KEYS.includes(key) || ACCOUNT_DEVICE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))
}

/** Efface les données de compte de ce navigateur. Sans effet si le stockage est indisponible. */
export function purgeAccountDeviceData(storage: PurgeableStorage | null = browserLocalStorage()): void {
  if (!storage) return
  try {
    const keys: string[] = []
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (key !== null && isAccountDeviceKey(key)) keys.push(key)
    }
    for (const key of keys) storage.removeItem(key)
  } catch {
    // Stockage indisponible (navigation privée, quota) : rien à effacer.
  }
}
