// Contrôle d'accès commun aux fonctions edge (Deno).
// Ordre imposé : 1) JWT vérifié auprès de Supabase Auth, 2) fiche app_users
// active (admin si demandé), 3) seulement ensuite, client service-role.
// BAR-1172 (G12, G13) : le groupe de l'appelant est lu sur sa fiche app_users
// active (jamais dans un paramètre, un en-tête ou user_metadata). La fonction
// ne reçoit que `db`, le client service-role borné à ce groupe (bandScope.ts) :
// le client brut ne sort pas de ce fichier.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.47.0'
import { forBand, type BandScopedClient } from './bandScope.ts'
import { buildCorsHeaders, decideAccess, isTestProjectUrl, parseAllowedOrigins } from './security.ts'

const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') ?? '').trim()
const SUPABASE_ANON_KEY = (Deno.env.get('SUPABASE_ANON_KEY') ?? '').trim()
const SUPABASE_SERVICE_ROLE_KEY = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim()

export const allowedOrigins = parseAllowedOrigins(Deno.env.get('ALLOWED_ORIGINS'))

// Préversions Vercel acceptées en CORS sur la base de test uniquement (BAR-1176),
// d'après SUPABASE_URL : la prod ne peut pas les accepter, même mal configurée.
// allowedOrigins (redirect_uri Gmail, drive-media) reste une liste stricte.
const ALLOW_VERCEL_PREVIEWS = isTestProjectUrl(SUPABASE_URL)

export function corsHeadersFor(req: Request): Record<string, string> {
  return buildCorsHeaders(req.headers.get('Origin'), allowedOrigins, undefined, {
    allowVercelPreviews: ALLOW_VERCEL_PREVIEWS,
  })
}

export function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersFor(req), 'Content-Type': 'application/json' },
  })
}

export type Caller = { authUid: string; email: string; role: string; name: string | null; bandId: string }

export type AuthResult =
  | { ok: true; caller: Caller; db: BandScopedClient }
  | { ok: false; response: Response }

export async function requireMember(req: Request, opts: { requireAdmin?: boolean } = {}): Promise<AuthResult> {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
    return { ok: false, response: jsonResponse(req, { error: 'Missing Supabase env' }, 500) }
  }

  const authHeader = req.headers.get('Authorization') ?? ''
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : ''
  if (!token) {
    return { ok: false, response: jsonResponse(req, { error: 'Unauthorized' }, 401) }
  }

  const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } })
  const { data: userData, error: userError } = await anonClient.auth.getUser(token)
  // La clé anon (ou toute clé sans utilisateur) n'est pas un JWT de session : 401.
  if (userError || !userData?.user?.email) {
    return { ok: false, response: jsonResponse(req, { error: 'Unauthorized' }, 401) }
  }

  // E-mail non confirmé : refus avant même de créer le client service-role.
  // decideAccess refait ce contrôle ensuite ; il reste la référence testée.
  if (!userData.user.email_confirmed_at) {
    return { ok: false, response: jsonResponse(req, { error: 'Email not confirmed' }, 403) }
  }

  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  // Seule lecture hors groupe (liste commentée du test statique G13) : la fiche
  // de l'appelant, par son e-mail vérifié, unique dans toute la base (G2). Elle
  // donne le groupe ; tout le reste passe par forBand(admin, band_id).
  const { data: appUser, error: appUserError } = await admin
    .from('app_users')
    .select('role, is_active, name, band_id')
    .eq('email', userData.user.email)
    .maybeSingle()
  if (appUserError) {
    console.error('[auth] app_users lookup failed', appUserError.message)
    return { ok: false, response: jsonResponse(req, { error: 'Internal error' }, 500) }
  }

  const decision = decideAccess(userData.user, appUser, opts.requireAdmin ?? false)
  if (!decision.ok) {
    return { ok: false, response: jsonResponse(req, { error: decision.error }, decision.status) }
  }

  // decideAccess a vérifié que band_id est un uuid.
  const bandId = String(appUser?.band_id)
  return {
    ok: true,
    caller: {
      authUid: userData.user.id,
      email: userData.user.email,
      role: String(appUser?.role),
      name: appUser?.name ?? null,
      bandId,
    },
    db: forBand(admin, bandId),
  }
}
