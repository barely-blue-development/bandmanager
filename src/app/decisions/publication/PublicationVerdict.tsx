import { useState, type MouseEvent } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatParis } from '@/lib/paris-time'
import {
  elementKey,
  elementLabel,
  type ElementVote,
  type PublicationElement,
  type PublicationState,
} from '@/lib/publications'
import { DecisionVerdict } from '../[id]/DecisionVerdict'
import type { VerdictView } from '../decision-ui'
import { contentChangedMessage, type PublicationOutcome } from './publication-ui'

function listLabels(labels: string[]): string {
  return labels.length <= 1
    ? (labels[0] ?? '')
    : `${labels.slice(0, -1).join(', ')} et ${labels[labels.length - 1]}`
}

/** Lien vers la carte d'un élément (même ancre que le bandeau d'état). */
function scrollToElement(e: MouseEvent, key: string) {
  e.preventDefault()
  document.getElementById(`element-${key}`)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
}

function NewVersionButton({ hasDraft, onClick }: { hasDraft: boolean; onClick: () => void }) {
  return (
    <Button
      variant="outline"
      className="min-h-11 w-full sm:w-auto"
      onClick={onClick}
      data-testid="publication-new-version"
    >
      <RefreshCw className="h-4 w-4" aria-hidden="true" />
      {hasDraft ? 'Reprendre la nouvelle version' : 'Préparer une nouvelle version'}
    </Button>
  )
}

interface PublicationVerdictProps {
  state: PublicationState
  outcome: PublicationOutcome
  blockedElements: PublicationElement[]
  /** BAR-465 : médias dont le fichier Drive a changé depuis l'envoi (état serveur `content_changed`). */
  changedElements?: PublicationElement[]
  vetoes: ElementVote[]
  publishedByName: string | null
  canPublish: boolean
  isAuthor: boolean
  onMarkPublished: (url: string) => Promise<void>
  onNewVersion: () => void
}

/**
 * Verdicts « Prête à publier », « Bloquée (veto) », « Publié » (maquettes BAR-210 §5), et
 * « Fichier Drive modifié » (BAR-465) : comme un veto, il empêche de publier tant qu'une
 * nouvelle version n'est pas envoyée au vote.
 * L'icône lucide (`VERDICT_STYLES`) est le seul indicateur visuel : pas d'emoji dans le
 * titre, comme les autres verdicts (BAR-406).
 */
export function PublicationVerdict({
  state,
  outcome,
  blockedElements,
  changedElements = [],
  vetoes,
  publishedByName,
  canPublish,
  isAuthor,
  onMarkPublished,
  onNewVersion,
}: PublicationVerdictProps) {
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const view: VerdictView = (() => {
    switch (outcome) {
      case 'ready':
        return {
          outcome,
          headline: 'Prête à publier',
          summary: `${state.validated_count} élément${state.validated_count > 1 ? 's' : ''} validé${state.validated_count > 1 ? 's' : ''} sur ${state.elements_count}`,
        }
      case 'blocked':
        return {
          outcome,
          headline: 'Bloquée (veto)',
          summary: `Veto sur ${listLabels(blockedElements.map((e) => elementLabel(e)))}`,
        }
      case 'content_changed': {
        const count = changedElements.length || state.content_changed_count || 1
        return {
          outcome,
          headline: count > 1 ? 'Fichiers Drive modifiés' : 'Fichier Drive modifié',
          summary: contentChangedMessage(count, isAuthor),
        }
      }
      case 'published': {
        const at = state.published_at ?? state.closed_at
        return {
          outcome,
          headline: 'Publié',
          summary: [
            at && `Publié le ${formatParis(new Date(at), 'dayMonthTime')}`,
            publishedByName && `par ${publishedByName}`,
          ]
            .filter(Boolean)
            .join(' '),
        }
      }
    }
  })()

  const confirm = async () => {
    setSaving(true)
    setError(null)
    try {
      await onMarkPublished(url)
      setOpen(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <DecisionVerdict
      verdict={view}
      closedAt={outcome === 'published' ? state.closed_at : null}
      versionNumber={state.version_number}
      closeLabel={null}
      dataOutcome={outcome}
    >
      {outcome === 'ready' &&
        (canPublish ? (
          <Button
            className="min-h-11 w-full sm:w-auto"
            onClick={() => setOpen(true)}
            data-testid="mark-published"
          >
            Marquer comme publié
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">En attente de publication par l’auteur.</p>
        ))}
      {outcome === 'blocked' && (
        <div className="space-y-2">
          <ul className="space-y-1" data-testid="verdict-blocked-list">
            {blockedElements.map((el) => {
              const key = elementKey(el)
              const first = vetoes.find((v) => v.element_id === el.id && v.value === 'veto')
              return (
                <li key={el.id}>
                  <a
                    href={`#element-${key}`}
                    className="block min-h-11 rounded-md px-2 py-1.5 hover:bg-accent"
                    data-testid={`verdict-blocked-${key}`}
                    onClick={(e) => scrollToElement(e, key)}
                  >
                    <span className="text-sm font-medium">{elementLabel(el)}</span>
                    {first?.comment && (
                      <span className="line-clamp-2 text-xs text-muted-foreground">{first.comment}</span>
                    )}
                  </a>
                </li>
              )
            })}
          </ul>
          {isAuthor && <NewVersionButton hasDraft={!!state.draft_version_id} onClick={onNewVersion} />}
        </div>
      )}
      {outcome === 'content_changed' && (
        <div className="space-y-2">
          {changedElements.length > 0 && (
            <ul className="space-y-1" data-testid="verdict-content-changed-list">
              {changedElements.map((el) => {
                const key = elementKey(el)
                return (
                  <li key={el.id}>
                    <a
                      href={`#element-${key}`}
                      className="block min-h-11 rounded-md px-2 py-1.5 hover:bg-accent"
                      data-testid={`verdict-content-changed-${key}`}
                      onClick={(e) => scrollToElement(e, key)}
                    >
                      <span className="block text-sm font-medium">{elementLabel(el)}</span>
                      {el.file_name && (
                        <span className="block truncate text-xs text-muted-foreground">{el.file_name}</span>
                      )}
                    </a>
                  </li>
                )
              })}
            </ul>
          )}
          {isAuthor && <NewVersionButton hasDraft={!!state.draft_version_id} onClick={onNewVersion} />}
        </div>
      )}
      {outcome === 'published' && state.published_url && (
        <a
          href={state.published_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-2"
        >
          Voir la publication
        </a>
      )}

      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Marquer comme publié ?</AlertDialogTitle>
            <AlertDialogDescription>
              La publication sera close : elle ne pourra plus être modifiée.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1">
            <Label htmlFor="published-url">Lien de la publication (facultatif)</Label>
            <Input
              id="published-url"
              type="url"
              inputMode="url"
              placeholder="https://…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="h-11 text-base"
            />
          </div>
          {error && (
            <p
              role="alert"
              className="text-sm text-red-700 dark:text-red-400"
              data-testid="mark-published-error"
            >
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11" data-testid="mark-published-cancel">
              Annuler
            </AlertDialogCancel>
            <AlertDialogAction
              className="min-h-11"
              onClick={(e) => {
                e.preventDefault()
                void confirm()
              }}
              disabled={saving}
              data-testid="mark-published-confirm"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Confirmer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DecisionVerdict>
  )
}
