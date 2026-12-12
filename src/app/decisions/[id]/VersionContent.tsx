import { Calendar, ExternalLink, FileText, Music, ToggleLeft } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import type { DecisionTemplateType, DecisionVersion } from '@/lib/decisions'
import { formatDeadline } from '../decision-ui'

function fmtDate(iso: string | null): string {
  return formatDeadline(iso, 'longDateTime') ?? '—'
}

function DriveEmbed({ fileId, fileName, mimeType }: { fileId: string; fileName: string; mimeType: string }) {
  const isImage = mimeType.startsWith('image/')
  const driveUrl = `https://drive.google.com/file/d/${fileId}/view`
  const previewUrl = `https://drive.google.com/file/d/${fileId}/preview`

  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <div className="flex items-center gap-2 border-b border-border bg-muted px-3 py-2">
        <FileText className="h-4 w-4 shrink-0 text-[#4285F4]" />
        <span className="flex-1 truncate text-sm text-foreground">{fileName}</span>
        <a
          href={driveUrl}
          target="_blank"
          rel="noreferrer"
          aria-label={`Ouvrir ${fileName} dans Google Drive`}
          className="-my-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ExternalLink className="h-5 w-5" aria-hidden="true" />
        </a>
      </div>
      {isImage ? (
        <img
          src={`https://drive.google.com/thumbnail?id=${fileId}&sz=w1200`}
          alt={fileName}
          className="max-h-96 w-full object-contain bg-muted"
          onError={(e) => {
            const img = e.currentTarget
            img.style.display = 'none'
            const iframe = img.nextElementSibling as HTMLIFrameElement | null
            if (iframe) iframe.style.display = 'block'
          }}
        />
      ) : null}
      <iframe
        src={previewUrl}
        title={fileName}
        allow="autoplay"
        className="w-full bg-muted"
        style={{
          height: '24rem',
          display: isImage ? 'none' : 'block',
          border: 'none',
        }}
      />
    </div>
  )
}

export function VersionContent({
  version,
  templateType,
  optionSystem = false,
  isClosed = false,
}: {
  version: DecisionVersion
  /** NULL pour une décision créée par sujet seul (BAR-198) : contenu générique. */
  templateType: DecisionTemplateType | null
  /** Système à options (lot 3) : la date unique et l'aide Oui / Non du lot 2 ne s'appliquent pas. */
  optionSystem?: boolean
  /** Décision close : la consigne de vote n'a plus lieu d'être (BAR-154). */
  isClosed?: boolean
}) {
  const isMedia = templateType === 'story' || templateType === 'post' || templateType === 'reel'

  return (
    <div className="space-y-4">
      {isMedia && version.media_url && (
        <div className="overflow-hidden rounded-xl border border-border">
          <img
            src={version.media_url}
            alt="Média"
            className="max-h-96 w-full object-contain bg-muted"
            onError={(e) => {
              const el = e.currentTarget
              el.style.display = 'none'
              el.nextElementSibling?.removeAttribute('hidden')
            }}
          />
          <a
            href={version.media_url}
            target="_blank"
            rel="noreferrer"
            className="hidden flex items-center gap-2 p-3 text-sm text-primary hover:underline"
          >
            <ExternalLink className="h-4 w-4" />
            Ouvrir le média
          </a>
        </div>
      )}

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

      {templateType === 'google_drive' && version.google_drive_url && !version.drive_file_id && (
        <a
          href={version.google_drive_url}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-2 rounded-xl border border-border bg-muted p-4 text-sm text-primary hover:bg-accent transition-colors"
        >
          <FileText className="h-5 w-5 shrink-0" />
          <span className="truncate">{version.google_drive_url}</span>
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

      {templateType === 'binary' && !isClosed && !optionSystem && (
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

