// BAR-1172 (G17, contrat §4) : accès service_role des fonctions planifiées.
//
// Une tâche planifiée (pg_cron → pg_net) n'a pas d'utilisateur : elle traite
// TOUS les groupes, un par un, explicitement. Ce module est, avec auth.ts, le
// seul endroit où le client service_role brut existe (test statique G13) :
// - isSchedulerRequest : secret partagé x-cron-secret, ou clé service_role
//   (BAR-6) ; la clé anon ne suffit jamais ;
// - listBandsForSchedule : la liste des groupes (table bands, sans band_id),
//   chacun avec son client borné (bandScope.ts). Toute requête de la tâche
//   passe par ce client : une notification ne part qu'aux membres du groupe
//   de la ligne traitée.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.47.0'
import { forBand, isBandId, type BandScopedClient } from './bandScope.ts'
import { isAuthorizedSchedulerCall } from './security.ts'

const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') ?? '').trim()
const SUPABASE_SERVICE_ROLE_KEY = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim()
// BAR-6 : secret partagé avec la tâche planifiée (en-tête x-cron-secret).
const CRON_SECRET = (Deno.env.get('CRON_SECRET') ?? '').trim()

export function schedulerConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY)
}

/** Appel de la tâche planifiée (x-cron-secret) ou avec la clé service_role. */
export function isSchedulerRequest(req: Request): boolean {
  return isAuthorizedSchedulerCall({
    cronSecretHeader: req.headers.get('x-cron-secret'),
    authorizationHeader: req.headers.get('Authorization'),
    expectedCronSecret: CRON_SECRET,
    serviceRoleKey: SUPABASE_SERVICE_ROLE_KEY,
  })
}

export type ScheduledBand = { id: string; slug: string; db: BandScopedClient }

/** Tous les groupes, chacun avec son client borné. Lève une erreur sans détail. */
export async function listBandsForSchedule(): Promise<ScheduledBand[]> {
  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  // Seule lecture hors groupe (liste commentée du test statique G13) : la liste
  // des groupes elle-même (bands n'a pas de band_id).
  const { data, error } = await admin.from('bands').select('id, slug').order('slug', { ascending: true })
  if (error) throw new Error('bands_lookup_failed')
  return ((data ?? []) as { id: unknown; slug: unknown }[])
    .filter((b): b is { id: string; slug: string } => isBandId(b.id) && typeof b.slug === 'string')
    .map((b) => ({ id: b.id, slug: b.slug, db: forBand(admin, b.id) }))
}
