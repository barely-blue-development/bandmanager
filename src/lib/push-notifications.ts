import { e2eStorageGet, e2eStorageSet, isE2EMode } from '@/lib/e2e'
import { supabase } from '@/lib/supabase'

const E2E_PUSH_STATUS_KEY = 'bm_e2e_push_notifications'

export interface PushNotificationStatus {
  supported: boolean
  subscribed: boolean
  permission: NotificationPermission | 'unsupported'
  reason?: string
}

function hasPushEnv() {
  return Boolean(import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY)
}

function isSecurePushContext() {
  return window.isSecureContext || window.location.hostname === 'localhost'
}

function arePushApisAvailable() {
  return typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const outputArray = new Uint8Array(rawData.length)

  for (let index = 0; index < rawData.length; index += 1) {
    outputArray[index] = rawData.charCodeAt(index)
  }

  return outputArray
}

async function getServiceWorkerRegistration() {
  const timeout = new Promise<never>((_, reject) => {
    window.setTimeout(() => reject(new Error('Service worker indisponible. Rechargez la page en HTTPS.')), 10_000)
  })

  return (await Promise.race([navigator.serviceWorker.ready, timeout])) as ServiceWorkerRegistration
}

function unsupportedStatus(reason: string): PushNotificationStatus {
  return {
    supported: false,
    subscribed: false,
    permission: 'unsupported',
    reason,
  }
}

/** Endpoint de l'abonnement push de ce navigateur, ou null s'il n'y en a pas (ou si le service worker ne répond pas). */
async function getLocalPushEndpoint(): Promise<string | null> {
  try {
    const registration = await getServiceWorkerRegistration()
    const subscription = await registration.pushManager.getSubscription()
    return subscription?.endpoint || null
  } catch {
    return null
  }
}

/**
 * État push de CET appareil (BAR-849) : « abonné » si la base a une ligne pour l'endpoint
 * de ce navigateur, et non plus « le membre a au moins une ligne, tous appareils confondus ».
 * Avant, après une purge (désactivation du membre, BAR-847) ou un 404/410, un appareil dont la
 * ligne avait disparu s'affichait « activé » tant qu'un autre appareil du membre avait la sienne.
 *
 * Pas de réabonnement automatique : l'appareil se réinscrit seulement quand le membre clique
 * sur « Activer » (choix BAR-847 : la réactivation d'un membre ne recrée aucun abonnement).
 */
export async function getPushNotificationStatus(): Promise<PushNotificationStatus> {
  if (isE2EMode()) {
    return {
      supported: true,
      subscribed: e2eStorageGet<boolean>(E2E_PUSH_STATUS_KEY, false),
      permission: 'granted',
    }
  }

  if (!hasPushEnv()) {
    return unsupportedStatus('Clé publique Web Push absente de la configuration front.')
  }

  if (!isSecurePushContext()) {
    return unsupportedStatus('Les notifications push exigent HTTPS ou localhost.')
  }

  if (!arePushApisAvailable()) {
    return unsupportedStatus('Ce navigateur ne prend pas en charge les notifications push.')
  }

  const permission = Notification.permission

  // Sans abonnement dans ce navigateur, l'appareil ne peut rien recevoir : inutile d'interroger la base.
  const endpoint = await getLocalPushEndpoint()
  if (!endpoint) {
    return { supported: true, subscribed: false, permission }
  }

  // `endpoint` : la fonction répond pour la ligne de cet appareil. Une version de la fonction qui
  // l'ignore répond pour le membre (comportement d'avant BAR-849) : pas de régression dans l'ordre
  // de déploiement front / fonction.
  const { data, error } = await supabase.functions.invoke('push-notifications', {
    body: { action: 'status', endpoint },
  })

  if (error) throw error
  if (data?.error) throw new Error(data.error)

  return {
    supported: true,
    subscribed: Boolean(data?.subscribed),
    permission,
  }
}

export async function enablePushNotifications() {
  if (isE2EMode()) {
    e2eStorageSet(E2E_PUSH_STATUS_KEY, true)
    return getPushNotificationStatus()
  }

  if (!hasPushEnv()) {
    throw new Error('La clé publique Web Push n’est pas configurée.')
  }

  const vapidPublicKey = import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY
  if (!vapidPublicKey) {
    throw new Error('La clé publique Web Push n’est pas configurée.')
  }

  if (!arePushApisAvailable() || !isSecurePushContext()) {
    throw new Error('Les notifications push ne sont pas disponibles sur cet appareil.')
  }

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') {
    throw new Error('Autorisation de notifications refusée.')
  }

  const registration = await getServiceWorkerRegistration()
  const applicationServerKey = urlBase64ToUint8Array(vapidPublicKey)
  const existingSubscription = await registration.pushManager.getSubscription()
  const subscription =
    existingSubscription ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    }))

  const subscriptionJson = subscription.toJSON()
  const p256dh = subscriptionJson.keys?.p256dh
  const auth = subscriptionJson.keys?.auth

  if (!p256dh || !auth) {
    throw new Error('Abonnement push invalide: clés manquantes.')
  }

  const { data, error } = await supabase.functions.invoke('push-notifications', {
    body: {
      action: 'subscribe',
      subscription: {
        endpoint: subscription.endpoint,
        expirationTime: subscription.expirationTime,
        keys: { p256dh, auth },
      },
    },
  })

  if (error) throw error
  if (data?.error) throw new Error(data.error)

  return getPushNotificationStatus()
}

/**
 * « Se déconnecter de tous les appareils », étape 3 (avis de Charles, BAR-844) : supprime en
 * base TOUS les abonnements push du membre connecté, tous appareils confondus. Passe par la
 * fonction `push-notifications` (`unsubscribe` sans `endpoint`), qui filtre côté serveur sur
 * l'e-mail du jeton. Jamais de `delete()` direct sur `push_subscriptions` : la RLS laisse un
 * admin supprimer les lignes de tout le groupe. Lève en cas d'échec (hors ligne, 5xx).
 */
export async function unsubscribeAllPushDevices(): Promise<void> {
  if (isE2EMode()) {
    e2eStorageSet(E2E_PUSH_STATUS_KEY, false)
    return
  }

  const { data, error } = await supabase.functions.invoke('push-notifications', {
    body: { action: 'unsubscribe' },
  })

  if (error) throw error
  if (data?.error) throw new Error(data.error)
}

/**
 * Étape 4 : désabonne le navigateur courant. Ne lève jamais : sans ligne en base (étape 3),
 * rien n'est plus envoyé à cet appareil. `getRegistration()` plutôt que `ready` : sans
 * service worker, `ready` ne se résout jamais et bloquerait la déconnexion.
 */
export async function unsubscribeLocalPushSubscription(): Promise<void> {
  if (isE2EMode() || !arePushApisAvailable()) return
  try {
    const registration = await navigator.serviceWorker.getRegistration()
    const subscription = await registration?.pushManager.getSubscription()
    await subscription?.unsubscribe()
  } catch {
    // Volontairement ignoré.
  }
}

export async function disablePushNotifications() {
  if (isE2EMode()) {
    e2eStorageSet(E2E_PUSH_STATUS_KEY, false)
    return getPushNotificationStatus()
  }

  if (!arePushApisAvailable()) {
    return getPushNotificationStatus()
  }

  const registration = await getServiceWorkerRegistration()
  const subscription = await registration.pushManager.getSubscription()
  const endpoint = subscription?.endpoint

  // « Désactiver » ne vise que cet appareil (BAR-849). Sans abonnement local, on ne connaît pas
  // son endpoint, et un `unsubscribe` sans endpoint supprimerait les lignes de TOUS les appareils
  // du membre : on n'envoie rien.
  if (!subscription || !endpoint) {
    return getPushNotificationStatus()
  }

  await subscription.unsubscribe()

  const { data, error } = await supabase.functions.invoke('push-notifications', {
    body: {
      action: 'unsubscribe',
      endpoint,
    },
  })

  if (error) throw error
  if (data?.error) throw new Error(data.error)

  return getPushNotificationStatus()
}