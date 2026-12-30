/**
 * « Se déconnecter de tous les appareils » (BAR-843, A4), dans l'ordre de Charles (BAR-844) :
 * 1. journal d'activité (BAR-51) ;
 * 2. fermeture des autres sessions (`scope: 'others'`) ;
 * 3. suppression en base de tous les abonnements push du membre ;
 * 4. désabonnement push du navigateur courant ;
 * 5. fermeture de la session courante (`scope: 'local'`).
 *
 * Les autres sessions sont révoquées AVANT la purge : sinon, entre la purge et la
 * révocation, un autre appareil encore connecté pourrait se réabonner. Tant que la purge
 * n'a pas réussi, on reste connecté sur cet appareil : on n'annonce jamais « déconnecté
 * partout » si les notifications n'ont pas été coupées.
 *
 * Chaque étape peut être rejouée sans effet de bord : « Réessayer » reprend à l'étape 2
 * avec `skipLog`, pour ne pas journaliser deux fois la même déconnexion.
 */
import { supabase } from '@/lib/supabase'
import { logSignOut } from '@/lib/activity-log-sign-out'
import { unsubscribeAllPushDevices, unsubscribeLocalPushSubscription } from '@/lib/push-notifications'

/** Étape qui a échoué : `others` (rien n'a changé), `push` (autres appareils déjà déconnectés), `local`. */
export type SignOutEverywhereStep = 'others' | 'push' | 'local'

export class SignOutEverywhereError extends Error {
  readonly step: SignOutEverywhereStep
  /** Erreur d'origine (Auth, fonction edge). */
  readonly reason: unknown

  constructor(step: SignOutEverywhereStep, reason: unknown) {
    super(`Déconnexion de tous les appareils interrompue (étape ${step})`)
    this.name = 'SignOutEverywhereError'
    this.step = step
    this.reason = reason
  }
}

export interface SignOutEverywhereOptions {
  /** Nouvel essai après un échec : le journal a déjà été écrit au premier essai. */
  skipLog?: boolean
}

export async function signOutEverywhere({ skipLog = false }: SignOutEverywhereOptions = {}): Promise<void> {
  if (!skipLog) await logSignOut()

  const others = await supabase.auth.signOut({ scope: 'others' })
  if (others.error) throw new SignOutEverywhereError('others', others.error)

  try {
    await unsubscribeAllPushDevices()
  } catch (error) {
    throw new SignOutEverywhereError('push', error)
  }

  await unsubscribeLocalPushSubscription()

  const local = await supabase.auth.signOut({ scope: 'local' })
  if (local.error) throw new SignOutEverywhereError('local', local.error)
}
