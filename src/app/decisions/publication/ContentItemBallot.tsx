import { useEffect, useId, useRef, useState } from 'react'
import {
  CalendarClock,
  ChevronDown,
  ExternalLink,
  FileWarning,
  Hash,
  Loader2,
  Music2,
  RefreshCw,
  Type,
  type LucideIcon,
} from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { DriveThumbnail } from '@/components/features/drive/DriveThumbnail'
import { driveViewUrl } from '@/lib/drive-media'
import {
  elementKey,
  elementLabel,
  tallyLabel,
  type ElementDisplayState,
  type ElementState,
  type ElementVoteValue,
  type PublicationElement,
} from '@/lib/publications'
import { cn, nameInitials } from '@/lib/utils'
import { CaptionDiff } from './CaptionDiff'
import {
  CHOICES,
  COMMENT_PROMPT,
  publicationDateLabel,
  STATE_STYLES,
  VOTE_WORD,
} from './publication-ui'

export interface ElementComment {
  id: string
  name: string
  value: ElementVoteValue
  comment: string
  /** Vote repris de la version précédente (élément inchangé). */
  carried: boolean
}

export interface ContentItemBallotProps {
  element: PublicationElement
  state: ElementState | undefined
  displayState: ElementDisplayState
  /** À partir de la v2 : l'élément a-t-il changé depuis la version précédente ? */
  versionStatus: 'changed' | 'unchanged' | null
  versionNumber: number
  /** Légende de la version précédente (diff), si la légende a changé. */
  previousCaption?: string | null
  canVote: boolean
  myVote: ElementVoteValue | null
  myComment: string | null
  comments: ElementComment[]
  voters: Array<{ name: string; value: ElementVoteValue }>
  onVote: (value: ElementVoteValue, comment?: string) => Promise<void>
}

const KIND_ICON: Record<Exclude<PublicationElement['kind'], 'media'>, LucideIcon> = {
  caption: Type,
  tags: Hash,
  music: Music2,
  publication_date: CalendarClock,
}

function ElementSummary({
  element,
  previousCaption,
}: {
  element: PublicationElement
  previousCaption?: string | null
}) {
  switch (element.kind) {
    case 'media':
      return <p className="truncate text-sm text-muted-foreground">{element.file_name ?? 'Fichier Drive'}</p>
    case 'caption':
      return previousCaption != null ? (
        <CaptionDiff before={previousCaption} after={element.caption ?? ''} />
      ) : (
        <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm">{element.caption}</p>
      )
    case 'tags':
      return (
        <div className="flex flex-wrap gap-1.5">
          {(element.tags ?? []).map((t) => (
            <Badge key={t} variant="outline" className="font-normal">
              {t}
            </Badge>
          ))}
        </div>
      )
    case 'music':
      return (
        <p className="flex items-center gap-2 text-sm">
          <span className="truncate">
            {[element.music_title, element.music_artist].filter(Boolean).join(' — ')}
          </span>
          {element.music_url && (
            <a
              href={element.music_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md hover:bg-accent"
              aria-label="Écouter (lien externe)"
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          )}
        </p>
      )
    case 'publication_date':
      return element.publication_date ? (
        <p className="text-sm">{publicationDateLabel(element.publication_date)}</p>
      ) : null
  }
}

/**
 * Carte d'un élément avec son bulletin OK · À modifier · Veto (maquettes Susan
 * BAR-210 §4.1-4.2, parcours Zoé BAR-209 §3). OK s'enregistre en un tap ;
 * À modifier et Veto exigent un commentaire. L'état affiché vient du serveur.
 */
export function ContentItemBallot({
  element,
  state,
  displayState,
  versionStatus,
  versionNumber,
  previousCaption,
  canVote,
  myVote,
  myComment,
  comments,
  voters,
  onVote,
}: ContentItemBallotProps) {
  const key = elementKey(element)
  const tid = `element-${key}`
  const titleId = useId()
  const commentId = useId()
  const style = STATE_STYLES[displayState]
  const [draftChoice, setDraftChoice] = useState<Exclude<ElementVoteValue, 'ok'> | null>(null)
  const [comment, setComment] = useState('')
  const [saving, setSaving] = useState<ElementVoteValue | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(displayState !== 'validated')
  const [showVoters, setShowVoters] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (draftChoice) textareaRef.current?.focus()
  }, [draftChoice])

  const pressed = draftChoice ?? saving ?? myVote

  const choose = async (value: ElementVoteValue) => {
    setError(null)
    if (value === 'ok') {
      setDraftChoice(null)
      setSaving('ok')
      try {
        await onVote('ok')
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setSaving(null)
      }
      return
    }
    setDraftChoice(value)
    // On reprend le commentaire déjà publié si l'on revient sur le même choix.
    setComment(myVote === value ? (myComment ?? '') : '')
  }

  const save = async () => {
    if (!draftChoice) return
    if (!comment.trim()) {
      setError('Un commentaire est obligatoire.')
      return
    }
    setError(null)
    setSaving(draftChoice)
    try {
      await onVote(draftChoice, comment.trim())
      setDraftChoice(null)
    } catch (e) {
      // Jamais de perte du commentaire saisi : il reste dans le champ.
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(null)
    }
  }

  const header = (
    <div className="flex items-center gap-3">
      {element.kind === 'media' ? (
        <div className="h-14 w-14 shrink-0 overflow-hidden rounded-md bg-muted">
          {element.drive_file_id && (
            <DriveThumbnail
              fileId={element.drive_file_id}
              alt={`${elementLabel(element)}, ${element.file_name ?? ''}`}
              isVideo={element.media_type === 'video'}
              size="s220"
              fill
              compact
              className="h-full"
            />
          )}
        </div>
      ) : (
        (() => {
          const Icon = KIND_ICON[element.kind]
          return <Icon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        })()
      )}
      <h3 id={titleId} className="min-w-0 flex-1 truncate font-medium">
        {elementLabel(element)}
      </h3>
      <Badge
        variant={style.badge ? 'outline' : displayState === 'to_vote' ? 'outline' : 'secondary'}
        className={cn('shrink-0', style.badge)}
        data-testid={`${tid}-badge`}
      >
        {displayState === 'content_changed' && (
          <FileWarning className="mr-1 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
        {displayState === 'in_progress' && state ? `${state.ok}/${state.voters_expected} OK` : style.label}
      </Badge>
    </div>
  )

  const drive = element.kind === 'media' ? driveViewUrl(element.drive_file_id) : null

  return (
    <section
      aria-labelledby={titleId}
      id={tid}
      className="scroll-mt-20"
      data-testid={tid}
      data-state={displayState}
      data-version-status={versionStatus ?? undefined}
    >
      <Card
        className={cn(
          'space-y-3 border-l-4 p-3',
          versionStatus === 'changed' ? 'border-l-primary' : style.border
        )}
      >
        {displayState === 'validated' && !expanded ? (
          <button
            type="button"
            className="flex min-h-11 w-full items-center gap-2 text-left"
            onClick={() => setExpanded(true)}
            aria-expanded={false}
            data-testid={`${tid}-expand`}
          >
            <div className="min-w-0 flex-1">{header}</div>
            <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="sr-only">Afficher le détail</span>
          </button>
        ) : (
          <>
            {header}

            {displayState === 'content_changed' && (
              <p
                className="flex items-start gap-2 text-sm text-amber-700 dark:text-amber-400"
                data-testid={`${tid}-content-changed`}
              >
                <FileWarning className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0">Le fichier Drive a changé depuis la validation.</span>
              </p>
            )}

            {versionStatus === 'changed' && (
              <Badge
                className="gap-1 border-transparent bg-primary/10 text-primary"
                data-testid={`${tid}-reset`}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Modifié en v{versionNumber} — votes remis à zéro
              </Badge>
            )}
            {versionStatus === 'unchanged' && (
              <p className="text-xs text-muted-foreground" data-testid={`${tid}-unchanged`}>
                Inchangé — votes conservés
              </p>
            )}

            <ElementSummary
              element={element}
              previousCaption={versionStatus === 'changed' ? previousCaption : null}
            />

            {canVote && (
              <div
                role="group"
                aria-label={`Ton vote pour ${elementLabel(element)}`}
                className="grid grid-cols-3 gap-2"
              >
                {CHOICES.map((c) => {
                  const active = pressed === c.value
                  const Icon = c.icon
                  return (
                    <button
                      key={c.value}
                      type="button"
                      aria-pressed={active}
                      aria-label={c.shortLabel ? c.label : undefined}
                      disabled={saving !== null}
                      onClick={() => void choose(c.value)}
                      data-testid={`${tid}-choice-${c.value}`}
                      className={cn(
                        'flex min-h-11 items-center justify-center gap-1 rounded-md border px-1 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70',
                        active ? c.active : 'border-input bg-background text-foreground hover:bg-accent'
                      )}
                    >
                      {saving === c.value ? (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                      ) : (
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      )}
                      {c.shortLabel ? (
                        <>
                          <span className="min-[390px]:hidden">{c.shortLabel}</span>
                          <span className="hidden min-[390px]:inline">{c.label}</span>
                        </>
                      ) : (
                        c.label
                      )}
                    </button>
                  )
                })}
              </div>
            )}

            {canVote && draftChoice && (
              <div className="space-y-2">
                <label htmlFor={commentId} className="text-sm font-medium">
                  {COMMENT_PROMPT[draftChoice]}
                </label>
                <Textarea
                  ref={textareaRef}
                  id={commentId}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  aria-required="true"
                  className="min-h-20 text-base"
                  maxLength={2000}
                  data-testid={`${tid}-comment`}
                />
                {draftChoice === 'veto' && (
                  <p className="text-xs text-muted-foreground">
                    Un veto bloque toute la publication jusqu’à correction.
                  </p>
                )}
                <div className="flex gap-2">
                  <Button
                    className="min-h-11"
                    onClick={() => void save()}
                    disabled={!comment.trim() || saving !== null}
                    data-testid={`${tid}-comment-save`}
                  >
                    {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    Enregistrer
                  </Button>
                  <Button
                    variant="ghost"
                    className="min-h-11"
                    onClick={() => setDraftChoice(null)}
                    disabled={saving !== null}
                  >
                    Annuler
                  </Button>
                </div>
              </div>
            )}

            {error && (
              <p
                role="alert"
                className="text-sm text-red-700 dark:text-red-400"
                data-testid={`${tid}-comment-error`}
              >
                {error}
              </p>
            )}

            {comments.length > 0 && (
              <ul className="space-y-2 border-t border-border pt-2" data-testid={`${tid}-comments`}>
                {comments.map((c) => (
                  <li key={c.id} className="flex gap-2 text-sm">
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold"
                      aria-hidden="true"
                    >
                      {nameInitials(c.name)}
                    </span>
                    <span className="min-w-0">
                      <span className="font-medium">{c.name}</span>{' '}
                      <span className="text-muted-foreground">
                        · {VOTE_WORD[c.value]}
                        {c.carried ? ' (version précédente)' : ''}
                      </span>
                      <span className="block whitespace-pre-wrap break-words">{c.comment}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {state && (
                <p className="min-w-0 flex-1 text-xs text-muted-foreground" data-testid={`${tid}-tally`}>
                  {tallyLabel(state)}
                </p>
              )}
              {voters.length > 0 && (
                <Button
                  variant="link"
                  size="sm"
                  className="min-h-11 px-0"
                  aria-expanded={showVoters}
                  onClick={() => setShowVoters((v) => !v)}
                  data-testid={`${tid}-voters`}
                >
                  {showVoters ? 'Masquer' : 'Voir qui'}
                </Button>
              )}
            </div>
            {showVoters && (
              <ul className="text-xs text-muted-foreground">
                {voters.map((v) => (
                  <li key={v.name}>
                    {v.name} : {VOTE_WORD[v.value]}
                  </li>
                ))}
              </ul>
            )}

            {drive && (
              <Button asChild variant="outline" className="min-h-11 w-full sm:w-auto">
                <a href={drive} target="_blank" rel="noopener noreferrer" data-testid="drive-open">
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  Ouvrir dans Drive
                </a>
              </Button>
            )}
          </>
        )}
      </Card>
    </section>
  )
}

/** Élément retiré dans la nouvelle version : ligne barrée, non votable. */
export function RemovedElement({
  element,
  versionNumber,
}: {
  element: PublicationElement
  versionNumber: number
}) {
  return (
    <p
      className="flex min-h-11 items-center rounded-lg border border-dashed border-border px-3 text-sm text-muted-foreground line-through"
      data-testid={`element-${elementKey(element)}-removed`}
    >
      {elementLabel(element)} — retiré en v{versionNumber}
    </p>
  )
}
