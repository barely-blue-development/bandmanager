/**
 * Journal d'activité (BAR-51) : déconnexion.
 *
 * Module volontairement minuscule : il est importé par `AuthContext` (bundle
 * d'entrée), alors que le reste du journal n'est chargé qu'avec la page admin.
 */
import { supabase } from '@/lib/supabase'
import { isE2EMode } from '@/lib/e2e'

/**
 * Journalise la déconnexion (à appeler juste avant `supabase.auth.signOut()`).
 * Ne lève jamais et n'attend pas plus de `timeoutMs` : la déconnexion ne doit
 * pas dépendre du journal.
 */
export async function logSignOut(timeoutMs = 3000): Promise<void> {
  if (isE2EMode()) return
  try {
    await Promise.race([
      supabase.rpc('log_sign_out'),
      new Promise((resolve) => setTimeout(resolve, timeoutMs)),
    ])
  } catch {
    // Volontairement ignoré.
  }
}
