// drive-media (BAR-211) : miniatures Drive relayées et état de partage, lues
// côté serveur par un compte de service Google en lecture seule.
//   GET  /functions/v1/drive-media?file=<id>&size=s400  → octets de la miniature
//   POST /functions/v1/drive-media/check  ["<id>", …]    → { results: [...] }
// Déployer avec verify_jwt = true (supabase/config.toml). Toute la logique est
// dans _shared/driveMedia.ts (testée sous vitest) ; ce fichier ne fait que
// brancher Deno : contrôle de membre, secret, fetch.
// Secret : GOOGLE_DRIVE_SA_KEY (JSON du compte de service). Absent ou
// illisible → 503 « drive_not_configured », sans détail (avis BAR-212, B7).
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { allowedOrigins, requireMember } from '../_shared/auth.ts'
import { createDriveMediaHandler } from '../_shared/driveMedia.ts'
import { createServiceAccountTokenProvider, parseServiceAccountKey } from '../_shared/googleServiceAccount.ts'

const fetchImpl: typeof fetch = (input, init) => fetch(input, init)

const serviceAccount = parseServiceAccountKey(Deno.env.get('GOOGLE_DRIVE_SA_KEY'))
const tokens = serviceAccount ? createServiceAccountTokenProvider(serviceAccount, fetchImpl) : null

Deno.serve(
  createDriveMediaHandler({
    allowedOrigins,
    authenticate: async (req) => {
      const auth = await requireMember(req)
      return auth.ok ? null : auth.response
    },
    tokens,
    fetchImpl,
  })
)
