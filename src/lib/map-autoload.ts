// BAR-1247 : « Toujours afficher la carte sur cet appareil ». Sans ce choix, la page Carte
// n'appelle Google qu'après « Afficher la carte ». Préférence de l'appareil (localStorage) :
// elle n'est jamais envoyée au serveur et ne suit pas le membre sur un autre appareil.

export const MAP_AUTOLOAD_STORAGE_KEY = 'map_autoload'

/** Mention affichée avant le chargement de la carte (décision RGPD de BAR-1246). */
export const MAP_PROVIDER_NOTICE =
  'La carte est fournie par Google Maps : l’adresse IP de votre appareil est transmise à Google.'

export function readMapAutoload(): boolean {
  try {
    return localStorage.getItem(MAP_AUTOLOAD_STORAGE_KEY) === '1'
  } catch {
    // Stockage indisponible (navigation privée stricte…) : la carte attend le geste du membre.
    return false
  }
}

export function storeMapAutoload(enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem(MAP_AUTOLOAD_STORAGE_KEY, '1')
    else localStorage.removeItem(MAP_AUTOLOAD_STORAGE_KEY)
  } catch {
    // Choix appliqué pour cette visite, simplement non mémorisé.
  }
}
