import { Calendar, ExternalLink, FileText, Music, ToggleLeft } from 'lucide-react'

import { DriveThumbnail } from '@/components/features/drive/DriveThumbnail'
import { Badge } from '@/components/ui/badge'
import type { DecisionTemplateType, DecisionVersion } from '@/lib/decisions'
import { driveFileIdFromUrl, driveViewUrl, isValidDriveFileId, safeHttpsUrl } from '@/lib/drive-media'
import { formatDeadline } from '../decision-ui'

function fmtDate(iso: string | null): string {
  return formatDeadline(iso, 'longDateTime') ?? '—'
}

// Aperçu d'un fichier Drive : miniature relayée par drive-media (BAR-211),
// sans iframe ni session Google côté lecteur. Lien construit depuis l'id validé.
function DriveEmbed({ fileId, fileName, mimeType }: { fileId: string; fileName: string; mimeType: string }) {
  const driveUrl = driveViewUrl(fileId)

  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <div className="flex items-center gap-2 border-b border-border bg-muted px-3 py-2">
        <FileText className="h-4 w-4 shrink-0 text-[#4285F4]" />
        <span className="flex-1 truncate text-sm text-foreground">{fileName}</span>
        {driveUrl && (
          <a
            href={driveUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Ouvrir ${fileName} dans Google Drive`}
            className="-my-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ExternalLink className="h-5 w-5" aria-hidden="true" />
          </a>
        )}
      </div>
      {isValidDriveFileId(fileId) ? (
        <DriveThumbnail fileId={fileId} alt={fileName} isVideo={mimeType.startsWith('video/')} />
      ) : (
        <p className="p-4 text-sm text-muted-foreground">Fichier Drive invalide.</p>
      )}
    </div>
  )
}

// Média d'une ancienne publication (Pour / Contre, non reprise) : jamais chargé
// automatiquement depuis l'URL saisie (BAR-244). Un lien Drive passe par la
// miniature drive-media ; une autre URL https: devient un simple lien.
function LegacyMedia({ url }: { url: string }) {
  const driveId = driveFileIdFromUrl(url)
  if (driveId) return <DriveEmbed fileId={driveId} fileName="Média" mimeType="" />

  const href = safeHttpsUrl(url)
  if (!href) {
    return (
      <p className="rounded-xl border border-border bg-muted p-3 text-sm text-muted-foreground">Média non disponible</p>
    )
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-muted px-3 py-2 text-sm text-primary hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
      Ouvrir le média
    </a>
  )
}

export function VersionContent({
  version,
  templateType,
  optionSystem = false,
  canVote = true,
}: {
  version: DecisionVersion
  /** NULL pour une décision créée par sujet seul (BAR-198) : contenu générique. */
  templateType: DecisionTemplateType | null
  /** Système à options (lot 3) : la date unique et l'aide Oui / Non du lot 2 ne s'appliquent pas. */
  optionSystem?: boolean
  /**
   * Le membre peut encore répondre dans « Ton vote ». Sinon la consigne Oui / Non n'a plus lieu
   * d'être : décision close (BAR-154), votes fermés à l'échéance, vote anonyme envoyé (BAR-478).
   */
  canVote?: boolean
}) {
  const isMedia = templateType === 'story' || templateType === 'post' || templateType === 'reel'
  const googleDriveUrl = safeHttpsUrl(version.google_drive_url)

  return (
    <div className="space-y-4">
      {isMedia && version.media_url && <LegacyMedia url={version.media_url} />}

      {isMedia && version.content_urls && version.content_urls.length > 0 && (
        <div className="space-y-3">
          {version.content_urls.map((item, i) => (
            <DriveEmbed
              key={i}
              fileId={item.drive_file_id}
              fileName={item.drive_file_name}
              mimeType={item.drive_mime_type}
            />
          ))}
        </div>
      )}

      {isMedia && version.publication_date && (
        <div className="flex items-center gap-3 rounded-xl border border-border bg-muted p-3">
          <Calendar className="h-4 w-4 text-primary shrink-0" />
          <span className="text-sm text-foreground">Publication : <strong>{fmtDate(version.publication_date)}</strong></span>
        </div>
      )}

      {isMedia && version.content_text && (
        <p className="whitespace-pre-wrap text-sm text-foreground rounded-xl border border-border bg-muted p-3">{version.content_text}</p>
      )}

      {isMedia && version.music && (
        <div className="flex items-center gap-3 rounded-xl border border-border bg-muted p-3">
          <Music className="h-4 w-4 text-primary shrink-0" />
          <span className="text-sm text-foreground">{version.music}</span>
        </div>
      )}

      {isMedia && version.tags && version.tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {version.tags.map((tag) => (
            <Badge key={tag} variant="secondary" className="text-xs">{tag}</Badge>
          ))}
        </div>
      )}

      {templateType === 'google_drive' && googleDriveUrl && !version.drive_file_id && (
        <a
          href={googleDriveUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-muted p-4 text-sm text-primary hover:bg-accent transition-colors"
        >
          <FileText className="h-5 w-5 shrink-0" />
          <span className="truncate">{googleDriveUrl}</span>
          <ExternalLink className="ml-auto h-4 w-4 shrink-0" />
        </a>
      )}

      {version.drive_file_id && version.drive_file_name && version.drive_mime_type && (
        <DriveEmbed
          fileId={version.drive_file_id}
          fileName={version.drive_file_name}
          mimeType={version.drive_mime_type}
        />
      )}

      {templateType === 'date' && !optionSystem && (
        <div className="flex items-center gap-3 rounded-xl border border-border bg-muted p-4">
          <Calendar className="h-5 w-5 text-primary shrink-0" />
          {version.date_option
            ? <span className="text-base font-semibold">{fmtDate(version.date_option)}</span>
            : <span className="text-sm text-muted-foreground italic">Aucune date renseignée</span>
          }
        </div>
      )}

      {templateType === 'binary' && canVote && !optionSystem && (
        <div data-testid="version-vote-hint" className="flex items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-4">
          <ToggleLeft className="h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" />
          <span className="text-sm text-foreground">Répondez par <strong>Oui</strong> (Approuver) ou <strong>Non</strong> (Refuser) dans « Ton vote ».</span>
        </div>
      )}

      {version.description && (
        <p className="whitespace-pre-wrap text-sm text-foreground">{version.description}</p>
      )}
    </div>
  )
}

