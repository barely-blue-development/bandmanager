/**
 * État du mode hors ligne (BAR-9 / BAR-33).
 *
 * Recharger l'app sans réseau ne fonctionne que si le service worker est
 * installé, actif ET contrôle la page courante. Ce module le vérifie sans
 * deviner, pour pouvoir l'afficher à l'utilisateur (et diagnostiquer un
 * téléphone sur lequel le mode avion échoue).
 */

export type OfflineState =
  /** Navigateur sans service worker (ou contexte non sécurisé). */
  | 'unsupported'
  /** Aucun service worker enregistré pour cette adresse. */
  | 'not-registered'
  /** Téléchargement des fichiers de l'app en cours : ne pas couper le réseau. */
  | 'installing'
  /** Service worker actif mais il ne contrôle pas encore cet onglet : recharger. */
  | 'needs-reload'
  /** Rechargement hors ligne possible. */
  | 'ready'

export interface OfflineStatus {
  state: OfflineState
  /** Nombre de fichiers de l'app en cache (précache Workbox). */
  precachedCount: number
}

const PRECACHE_PREFIX = 'workbox-precache'

async function countPrecachedFiles(cacheStorage: CacheStorage | undefined): Promise<number> {
  if (!cacheStorage) return 0
  try {
    const names = (await cacheStorage.keys()).filter((name) => name.startsWith(PRECACHE_PREFIX))
    let total = 0
    for (const name of names) {
      const cache = await cacheStorage.open(name)
      total += (await cache.keys()).length
    }
    return total
  } catch {
    return 0
  }
}

export async function getOfflineStatus(
  nav: Navigator = navigator,
  cacheStorage: CacheStorage | undefined = typeof caches === 'undefined' ? undefined : caches
): Promise<OfflineStatus> {
  if (!('serviceWorker' in nav) || !nav.serviceWorker) {
    return { state: 'unsupported', precachedCount: 0 }
  }

  const registration = await nav.serviceWorker.getRegistration()
  const precachedCount = await countPrecachedFiles(cacheStorage)

  if (!registration) return { state: 'not-registered', precachedCount }
  if (!registration.active) return { state: 'installing', precachedCount }
  if (!nav.serviceWorker.controller) return { state: 'needs-reload', precachedCount }
  // Un nouveau SW peut s'installer alors qu'un ancien contrôle déjà la page :
  // l'ancien suffit pour recharger hors ligne, l'app reste utilisable.
  if (precachedCount === 0) return { state: 'installing', precachedCount }
  return { state: 'ready', precachedCount }
}

export const OFFLINE_STATE_LABELS: Record<OfflineState, { label: string; hint: string }> = {
  unsupported: {
    label: 'Non disponible',
    hint: "Ce navigateur ne permet pas d'utiliser l'app hors ligne.",
  },
  'not-registered': {
    label: 'Non installé',
    hint: "L'app n'est pas encore enregistrée pour le hors ligne. Rechargez la page avec du réseau.",
  },
  installing: {
    label: 'Installation en cours…',
    hint: "Les fichiers de l'app se téléchargent. Gardez le réseau quelques secondes.",
  },
  'needs-reload': {
    label: 'Rechargez la page',
    hint: 'Le mode hors ligne est prêt, il sera actif après un rechargement avec du réseau.',
  },
  ready: {
    label: 'Prêt',
    hint: "Vous pouvez passer en mode avion : l'app se rechargera sans réseau. Les données non encore chargées resteront indisponibles.",
  },
}
