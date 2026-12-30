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
// BAR-1172 (G13, G16) : authenticate renvoie l'accès du membre, borné à SON
// groupe (requireMember → db) : périmètre Drive (drive_media_root_owners) et
// révisions (drive_media_record_revisions) reçoivent le groupe de l'appelant en
// p_band_id, posé par le client borné, jamais par la requête.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { allowedOrigins, requireMember } from '../_shared/auth.ts'
import type { BandScopedClient } from '../_shared/bandScope.ts'
import { createDriveMediaHandler, type DriveMediaCaller, type DriveRevisionRecord } from '../_shared/driveMedia.ts'
import { createServiceAccountTokenProvider, parseServiceAccountKey } from '../_shared/googleServiceAccount.ts'

const fetchImpl: typeof fetch = (input, init) => fetch(input, init)

const serviceAccount = parseServiceAccountKey(Deno.env.get('GOOGLE_DRIVE_SA_KEY'))
const tokens = serviceAccount ? createServiceAccountTokenProvider(serviceAccount, fetchImpl) : null

function callerFor(db: BandScopedClient): DriveMediaCaller {
  return {
    // G16 : racines enregistrées parmi les dossiers de la chaîne. Lève une erreur
    // sans détail : le gestionnaire répond alors « indisponible ».
    rootOwners: async (folderIds: string[]) => {
      const { data, error } = await db.rpc('drive_media_root_owners', { p_folder_ids: folderIds })
      if (error) throw new Error('scope_failed')
      const owners = new Map<string, boolean>()
      for (const row of (data ?? []) as { folder_id?: unknown; own?: unknown }[]) {
        if (typeof row.folder_id === 'string' && typeof row.own === 'boolean') owners.set(row.folder_id, row.own)
      }
      return owners
    },
    // BAR-224 : appelé par le gestionnaire seulement après le contrôle du membre.
    // Lève une erreur sans détail : le gestionnaire journalise « echec » seulement.
    recordRevisions: async (items: DriveRevisionRecord[]) => {
      const { error } = await db.rpc('drive_media_record_revisions', { p_items: items })
      if (error) throw new Error('record_failed')
    },
  }
}

Deno.serve(
  createDriveMediaHandler({
    allowedOrigins,
    authenticate: async (req) => {
      const auth = await requireMember(req)
      return auth.ok ? callerFor(auth.db) : auth.response
    },
    tokens,
    fetchImpl,
  })
)
