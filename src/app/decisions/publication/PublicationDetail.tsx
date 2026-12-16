import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, CalendarClock, Check, FilePen, RefreshCw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { ToastAction } from '@/components/ui/toast'
import { useAuth } from '@/contexts/AuthContext'
import { toast } from '@/hooks/use-toast'
import { usePublication } from '@/hooks/usePublication'
import { closeDecision, deleteDecision, updateDecision, type Decision } from '@/lib/decisions'
import { messageErreurDecision } from '@/lib/decision-errors'
import { isDraftDeadlinePast, suggestedDeadlineInput } from '@/lib/decision-draft'
import { parisInputToIso } from '@/lib/paris-time'
import {
  approveRemainingElements,
  castElementVote,
  compareVersions,
  elementDisplayState,
  markPublicationPublished,
  sortElements,
  type ElementVoteValue,
  type PublicationElement,
} from '@/lib/publications'
import { ConfirmDialog } from '../ConfirmDialog'
import { formatDeadline, isDeadlineSoon } from '../decision-ui'
import { DecisionActionsMenu } from '../[id]/DecisionActionsMenu'
import { DecisionHeader } from '../[id]/DecisionHeader'
import { ContentItemBallot, RemovedElement, type ElementComment } from './ContentItemBallot'
import { ContentPreview } from './ContentPreview'
import { ElementStatusBanner, VersionBanner } from './PublicationBanners'
import { PublicationVerdict } from './PublicationVerdict'
import { publicationOutcome } from './publication-ui'

/** Délai d'annulation de « Tout est OK » : la base ne retire pas un vote, on attend avant d'envoyer. */
export const ALL_OK_UNDO_MS = 6000

const OPEN_STATES = new Set(['in_review', 'blocked', 'content_changed', 'changes_requested', 'ready'])

function DetailSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Chargement de la publication">
      <Skeleton className="h-11 w-11" />
      <Skeleton className="h-8 w-3/4" />
      <Skeleton className="h-16 rounded-lg" />
      <Skeleton className="aspect-[4/5] w-full max-w-[360px] rounded-lg" />
      <Skeleton className="h-32 rounded-lg" />
      <Skeleton className="h-32 rounded-lg" />
    </div>
  )
}

/**
 * Fiche d'une publication (lot 4, BAR-214) : verdict, bandeau d'état, aperçu au format,
 * bulletin par élément et « Tout est OK » (maquettes Susan BAR-210 §1). Tous les états
 * viennent du serveur (decision_publication_states, decision_element_states).
 */
export function PublicationDetail({
  decision,
  onDecisionChanged,
}: {
  decision: Decision
  onDecisionChanged: () => void
}) {
  const navigate = useNavigate()
  const { user, isAdmin } = useAuth()
  const { data, isLoading, error, reload } = usePublication(decision.id)
  const { state, elements, versions, elementStates, votes, users } = data

  const [pendingOk, setPendingOk] = useState<Set<string> | null>(null)
  const allOkTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const allOkCommit = useRef<(() => void) | null>(null)
  const [confirm, setConfirm] = useState<'withdraw' | 'delete' | null>(null)
  // Pré-rempli « demain même heure » et sans `min` : sur Android, un `min` à l'heure courante
  // bloquait le sélecteur d'heure même après avoir choisi un autre jour (BAR-271).
  const [newDeadline, setNewDeadline] = useState(() => suggestedDeadlineInput())
  const [savingDeadline, setSavingDeadline] = useState(false)

  const isAuthor = !!user && decision.created_by === user.id
  const canManage = isAuthor || isAdmin
  const versionId = state?.version_id ?? null
  const versionNumber = state?.version_number ?? 1
  const canVote = !isAuthor && !!state && OPEN_STATES.has(state.state) && !state.deadline_passed

  const current = useMemo(
    () => sortElements(elements.filter((e) => e.version_id === versionId)),
    [elements, versionId]
  )
  const previousVersionId = useMemo(
    () => versions.find((v) => v.version_number === versionNumber - 1)?.id ?? null,
    [versions, versionNumber]
  )
  const comparison = useMemo(
    () =>
      previousVersionId
        ? compareVersions(
            current,
            elements.filter((e) => e.version_id === previousVersionId)
          )
        : null,
    [current, elements, previousVersionId]
  )
  const stateById = useMemo(() => new Map(elementStates.map((s) => [s.element_id, s])), [elementStates])
  const nameOf = useMemo(() => {
    const byUid = new Map(users.map((u) => [u.auth_uid, u.name]))
    return (uid: string | null | undefined) => (uid ? (byUid.get(uid) ?? 'Membre') : 'Membre')
  }, [users])

  const myVoteOf = useCallback(
    (el: PublicationElement): ElementVoteValue | null =>
      stateById.get(el.id)?.my_vote ?? (pendingOk?.has(el.id) ? 'ok' : null),
    [stateById, pendingOk]
  )
  const remaining = canVote ? current.filter((el) => !myVoteOf(el)) : []
  const blocking = current.filter((el) => stateById.get(el.id)?.status === 'blocked')

  // « Tout est OK » : envoi différé, envoyé tout de suite si l'appli passe en arrière-plan.
  useEffect(() => {
    const flushAllOk = () => allOkCommit.current?.()
    const onHidden = () => document.visibilityState === 'hidden' && flushAllOk()
    document.addEventListener('visibilitychange', onHidden)
    window.addEventListener('pagehide', flushAllOk)
    return () => {
      document.removeEventListener('visibilitychange', onHidden)
      window.removeEventListener('pagehide', flushAllOk)
      flushAllOk()
    }
  }, [])

  const undoAllOk = () => {
    if (allOkTimer.current) clearTimeout(allOkTimer.current)
    allOkTimer.current = null
    allOkCommit.current = null
    setPendingOk(null)
  }

  const allOk = () => {
    if (!versionId || remaining.length === 0 || pendingOk) return
    const ids = new Set(remaining.map((el) => el.id))
    setPendingOk(ids)
    const commit = () => {
      if (allOkTimer.current) clearTimeout(allOkTimer.current)
      allOkTimer.current = null
      allOkCommit.current = null
      void approveRemainingElements(decision.id, versionId)
        .catch((e: unknown) =>
          toast({
            variant: 'destructive',
            title: 'Votes non enregistrés',
            description: messageErreurDecision(e),
          })
        )
        .then(reload)
        .finally(() => setPendingOk(null))
    }
    allOkCommit.current = commit
    allOkTimer.current = setTimeout(commit, ALL_OK_UNDO_MS)
    toast({
      title: `${ids.size} élément${ids.size > 1 ? 's' : ''} mis en OK`,
      duration: ALL_OK_UNDO_MS,
      action: (
        <ToastAction
          altText="Annuler « Tout est OK »"
          className="min-h-11"
          onClick={undoAllOk}
          data-testid="all-ok-undo"
        >
          Annuler
        </ToastAction>
      ),
    })
  }

  const vote = async (el: PublicationElement, value: ElementVoteValue, comment?: string) => {
    if (!versionId) return
    try {
      await castElementVote({ decisionId: decision.id, versionId, elementId: el.id, value, comment })
    } catch (e) {
      await reload()
      throw new Error(messageErreurDecision(e))
    }
    await reload()
  }

  const markPublished = async (url: string) => {
    try {
      await markPublicationPublished(decision.id, url)
    } catch (e) {
      throw new Error(messageErreurDecision(e))
    }
    toast({ title: 'Marquée comme publiée' })
    await reload()
    onDecisionChanged()
  }

  const newDeadlinePast = isDraftDeadlinePast(newDeadline)

  const postponeDeadline = async () => {
    if (!newDeadline || newDeadlinePast || savingDeadline) return
    setSavingDeadline(true)
    try {
      await updateDecision(decision.id, { deadline: parisInputToIso(newDeadline) })
      toast({ title: 'Échéance décalée', description: 'Les votes sont rouverts.' })
      setNewDeadline(suggestedDeadlineInput())
      onDecisionChanged()
      await reload()
    } catch (e) {
      toast({ variant: 'destructive', title: 'Erreur', description: messageErreurDecision(e) })
    } finally {
      setSavingDeadline(false)
    }
  }

  const onConfirm = async () => {
    const kind = confirm
    setConfirm(null)
    try {
      if (kind === 'withdraw') {
        await closeDecision(decision.id)
        toast({ title: 'Publication retirée' })
        onDecisionChanged()
        await reload()
      } else if (kind === 'delete') {
        await deleteDecision(decision.id)
        navigate('/decisions', { replace: true })
      }
    } catch (e) {
      toast({ variant: 'destructive', title: 'Erreur', description: messageErreurDecision(e) })
    }
  }

  if (isLoading) return <DetailSkeleton />
  if (error || !state) {
    return (
      <Card>
        <CardContent className="space-y-3 py-8 text-center">
          <p className="text-sm text-muted-foreground">Impossible de charger la publication.</p>
          <Button variant="outline" className="min-h-11" onClick={() => void reload()}>
            Réessayer
          </Button>
        </CardContent>
      </Card>
    )
  }

  const isClosed = state.state === 'published' || state.state === 'withdrawn'
  const outcome = publicationOutcome(state.state)
  const newVersion = () => navigate(`/decisions/${decision.id}/publication`)
  const caption = current.find((e) => e.kind === 'caption')
  const tags = current.find((e) => e.kind === 'tags')
  const music = current.find((e) => e.kind === 'music')
  const date = current.find((e) => e.kind === 'publication_date')
  const media = current.filter((e) => e.kind === 'media')
  const resetCount = comparison ? [...comparison.status.values()].filter((s) => s === 'changed').length : 0

  return (
    <div className="space-y-4 pb-24 lg:pb-0">
      <div className="flex items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="icon"
          className="-ml-2 h-11 w-11"
          aria-label="Retour aux décisions"
          onClick={() => navigate('/decisions')}
        >
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </Button>
        {canManage && (
          <DecisionActionsMenu
            isClosed={isClosed}
            onClose={() => setConfirm('withdraw')}
            onDelete={() => setConfirm('delete')}
          />
        )}
      </div>

      <DecisionHeader
        decision={decision}
        isClosed={isClosed}
        deadlineReached={state.deadline_passed && !isClosed}
        deadlineSoon={!isClosed && isDeadlineSoon(state.deadline)}
        deadline={formatDeadline(state.deadline)}
        reviewDeadline
      />

      {state.state === 'draft' && (
        <Card>
          <CardContent className="space-y-3 p-4">
            <p className="flex items-center gap-2 text-sm">
              <FilePen className="h-4 w-4" aria-hidden="true" />
              Brouillon : pas encore envoyé au groupe.
            </p>
            {isAuthor && (
              <Button className="min-h-11 w-full sm:w-auto" onClick={newVersion}>
                Reprendre le brouillon
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {isAuthor && !isClosed && state.state !== 'draft' && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Check className="h-4 w-4" aria-hidden="true" />
          Tu es l’auteur : tu ne votes pas sur ta publication.
        </p>
      )}

      {/* Téléphone : verdict et bandeaux, puis aperçu, puis bulletin (maquettes §1). Bureau : aperçu collant à gauche. */}
      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,360px)_1fr] lg:gap-x-6">
        <div className="space-y-4 empty:hidden lg:col-start-2 lg:row-start-1">
          {outcome && (
            <PublicationVerdict
              state={state}
              outcome={outcome}
              blockedElements={blocking}
              vetoes={votes}
              publishedByName={null}
              canPublish={canManage}
              isAuthor={isAuthor}
              onMarkPublished={markPublished}
              onNewVersion={newVersion}
            />
          )}

          {state.state !== 'draft' && !isClosed && (
            <ElementStatusBanner state={state} blockingElements={blocking} />
          )}

          {comparison && versionNumber > 1 && (
            <VersionBanner
              versionNumber={versionNumber}
              resetCount={resetCount}
              keptCount={current.length - resetCount}
              removedCount={comparison.removed.length}
            />
          )}

          {isAuthor && !isClosed && state.state !== 'draft' && outcome !== 'blocked' && (
            <Button
              variant="outline"
              className="min-h-11 w-full sm:w-auto"
              onClick={newVersion}
              data-testid="publication-new-version"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {state.draft_version_id ? 'Reprendre la nouvelle version' : 'Préparer une nouvelle version'}
            </Button>
          )}

          {state.deadline_passed && !isClosed && canManage && (
            <Card>
              <CardContent className="space-y-2 p-4">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <CalendarClock className="h-4 w-4" aria-hidden="true" />
                  Échéance dépassée : les votes sont fermés.
                </p>
                <Label htmlFor="publication-postpone" className="text-xs text-muted-foreground">
                  Décaler l’échéance (heure de Paris)
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="publication-postpone"
                    type="datetime-local"
                    value={newDeadline}
                    onChange={(e) => setNewDeadline(e.target.value)}
                    aria-invalid={newDeadlinePast || undefined}
                    aria-describedby={newDeadlinePast ? 'publication-postpone-error' : undefined}
                    className="h-11 flex-1 text-base"
                    data-testid="decision-new-deadline"
                  />
                  <Button
                    className="min-h-11"
                    onClick={() => void postponeDeadline()}
                    disabled={!newDeadline || newDeadlinePast || savingDeadline}
                    data-testid="decision-postpone-submit"
                  >
                    Décaler
                  </Button>
                </div>
                {newDeadlinePast && (
                  <p
                    id="publication-postpone-error"
                    className="text-xs text-destructive"
                    data-testid="decision-postpone-error"
                  >
                    Cette échéance est passée : choisis une date et une heure à venir.
                  </p>
                )}
              </CardContent>
            </Card>
          )}
        </div>

        <div className="lg:sticky lg:top-20 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:self-start">
          {current.length > 0 && (
            <ContentPreview
              format={media[0]?.format ?? 'post'}
              media={media.map((m) => ({
                fileId: m.drive_file_id,
                name: m.file_name ?? 'Fichier',
                isVideo: m.media_type === 'video',
              }))}
              caption={caption?.caption ?? ''}
              tags={tags?.tags ?? []}
              music={
                music
                  ? { title: music.music_title ?? '', artist: music.music_artist, url: music.music_url }
                  : null
              }
              publicationIso={date?.publication_date ?? null}
            />
          )}
        </div>

        <div className="space-y-4 lg:col-start-2 lg:row-start-2">
          {state.state !== 'draft' && (
            <div className="space-y-3" data-testid="element-ballot">
              {current.map((el) => {
                const s = stateById.get(el.id)
                const elementVotes = votes.filter((v) => v.element_id === el.id)
                const mine = elementVotes.find((v) => v.user_id === user?.id)
                const comments: ElementComment[] = elementVotes
                  .filter((v) => v.value !== 'ok' && v.comment)
                  .map((v) => ({
                    id: v.id,
                    name: nameOf(v.user_id),
                    value: v.value,
                    comment: v.comment ?? '',
                    carried: !!v.carried_from,
                  }))
                const myVote = myVoteOf(el)
                return (
                  <ContentItemBallot
                    key={el.id}
                    element={el}
                    state={s}
                    displayState={elementDisplayState(s ? { ...s, my_vote: myVote } : undefined, { canVote })}
                    versionStatus={comparison?.status.get(el.id) ?? null}
                    versionNumber={versionNumber}
                    previousCaption={
                      el.kind === 'caption' ? (comparison?.previousOf.get(el.id)?.caption ?? '') : null
                    }
                    canVote={canVote}
                    myVote={myVote}
                    myComment={mine?.comment ?? null}
                    comments={comments}
                    voters={elementVotes.map((v) => ({ name: nameOf(v.user_id), value: v.value }))}
                    onVote={(value, comment) => vote(el, value, comment)}
                  />
                )
              })}
              {comparison?.removed.map((el) => (
                <RemovedElement key={el.id} element={el} versionNumber={versionNumber} />
              ))}
            </div>
          )}

          {remaining.length > 0 && (
            <div
              // Au-dessus de la navigation basse (MobileNav : 4rem + zone sûre, masquée à partir de md).
              className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 border-t border-border bg-background/95 p-3 backdrop-blur md:bottom-0 md:pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:static lg:z-auto lg:border-0 lg:bg-transparent lg:p-0"
              data-testid="all-ok-bar"
            >
              <Button
                className="min-h-11 w-full"
                onClick={allOk}
                data-testid="all-ok"
                data-remaining={remaining.length}
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                Tout est OK ({remaining.length} restant{remaining.length > 1 ? 's' : ''})
              </Button>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirm === 'delete' ? `Supprimer « ${decision.title} » ?` : 'Retirer la publication ?'}
        description={
          confirm === 'delete'
            ? 'Les versions, votes et commentaires seront supprimés définitivement.'
            : 'Les votes sont fermés et la publication est close sans être publiée.'
        }
        confirmLabel={confirm === 'delete' ? 'Supprimer' : 'Retirer'}
        destructive
        onConfirm={() => void onConfirm()}
      />
    </div>
  )
}
