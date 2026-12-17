// drive-media (BAR-211) : miniatures Drive relayées et état de partage, lues
// côté serveur par un compte de service Google en lecture seule.
//   GET  /functions/v1/drive-media?file=<id>&size=s400  → octets de la miniature
//   POST /functions/v1/drive-media/check  ["<id>", …]    → { results: [...] }
// Déployer avec verify_jwt = true (supabase/config.toml). Toute la logique est
// dans _shared/driveMedia.ts (testée sous vitest) ; ce fichier ne fait que
// brancher Deno : contrôle de membre, secret, fetch.
// Secret : GOOGLE_DRIVE_SA_KEY (JSON du compte de service). Absent ou
// illisible → 503 « drive_not_configured », sans détail (avis BAR-212, B7).
// BAR-224 : les révisions lues sont enregistrées par
// drive_media_record_revisions avec la clé service-role, que le gestionnaire
// n'utilise qu'après authenticate (membre actif). BAR-466 : avec le type MIME
// lu chez Google (refus en base des fichiers ni photo ni vidéo).
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.47.0'
import { allowedOrigins, requireMember } from '../_shared/auth.ts'
import { createDriveMediaHandler, type DriveRevisionRecord } from '../_shared/driveMedia.ts'
import { createServiceAccountTokenProvider, parseServiceAccountKey } from '../_shared/googleServiceAccount.ts'

const fetchImpl: typeof fetch = (input, init) => fetch(input, init)

const serviceAccount = parseServiceAccountKey(Deno.env.get('GOOGLE_DRIVE_SA_KEY'))
const tokens = serviceAccount ? createServiceAccountTokenProvider(serviceAccount, fetchImpl) : null

const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') ?? '').trim()
const SUPABASE_SERVICE_ROLE_KEY = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim()
let service: SupabaseClient | null = null

// Appelé par le gestionnaire seulement après le contrôle du membre (BAR-224).
// Lève une erreur sans détail : le gestionnaire journalise « echec » seulement.
async function recordRevisions(items: DriveRevisionRecord[]): Promise<void> {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error('missing_env')
  service ??= createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  const { error } = await service.rpc('drive_media_record_revisions', { p_items: items })
  if (error) throw new Error('record_failed')
}

Deno.serve(
  createDriveMediaHandler({
    allowedOrigins,
    authenticate: async (req) => {
      const auth = await requireMember(req)
      return auth.ok ? null : auth.response
    },
    tokens,
    fetchImpl,
    recordRevisions,
  })
)
