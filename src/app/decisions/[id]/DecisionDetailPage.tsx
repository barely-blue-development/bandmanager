import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, Calendar, Lock, MessageSquare, Plus, Trash2 } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { ToastAction } from '@/components/ui/toast'
import { toast } from '@/hooks/use-toast'
import { useDecisionVote } from '@/hooks/useDecisionVote'
import { useAuth } from '@/contexts/AuthContext'
import {
  listActiveMembers,
  listAppUsersWithAuthUid,
  type ActiveMembersResult,
  type AppUserWithAuthUid,
} from '@/lib/app-users'
import { cn } from '@/lib/utils'
import {
  computeParticipation,
  addDecisionVersion,
  createDecisionComment,
  deleteDecision,
  deleteDecisionComment,
  deleteDecisionVersion,
  getDecision,
  listDecisionComments,
  listDecisionVersions,
  listDecisionVotes,
  updateDecision,
  TEMPLATE_CONFIG,
  type Decision,
  type DecisionComment,
  type DecisionVersion,
  type DecisionVote,
  type DecisionVoteValue,
} from '@/lib/decisions'
import { messageErreurDecision } from '@/lib/decision-errors'
import { parisInputToIso } from '@/lib/paris-time'
import { AddVersionDialog, type VersionDraft } from '../AddVersionDialog'
import { ConfirmDialog } from '../ConfirmDialog'
import { formatDeadline, formatShortDate, isDeadlineSoon, isDeadlinePassed, TEMPLATE_ICON_COLOR, TEMPLATE_ICONS } from '../decision-ui'
import { DecisionActionsMenu } from './DecisionActionsMenu'
import { ParticipationSummary, VoteResults } from './ParticipationSummary'
import { VersionContent } from './VersionContent'
import { VoteCard } from './VoteCard'

type Confirmation =
  | { kind: 'close'; missing: number }
  | { kind: 'decision' }
  | { kind: 'version'; id: string; number: number }
  | { kind: 'comment'; id: string }

function errorToast(e: unknown) {
  toast({ title: 'Erreur', description: messageErreurDecision(e), variant: 'destructive' })
}

function versionLabel(decision: Decision, v: DecisionVersion): string {
  if (decision.template_type === 'date' && v.date_option) return formatShortDate(v.date_option)
  return `V${v.version_number}${v.title ? ` — ${v.title}` : ''}`
}

function DetailSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Chargement de la décision">
      <div className="flex items-center justify-between">
        <Skeleton className="h-11 w-11" />
        <Skeleton className="h-11 w-11" />
      </div>
      <Skeleton className="h-5 w-24" />
      <Skeleton className="h-8 w-3/4" />
      <Skeleton className="h-40 rounded-lg" />
      <Skeleton className="h-24 rounded-lg" />
    </div>
  )
}

export default function DecisionDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { user, isAdmin } = useAuth()

  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [decision, setDecision] = useState<Decision | null>(null)
  const [versions, setVersions] = useState<DecisionVersion[]>([])
  const [votes, setVotes] = useState<DecisionVote[]>([])
  const [comments, setComments] = useState<DecisionComment[]>([])
  const [users, setUsers] = useState<AppUserWithAuthUid[]>([])
  const [activeMembers, setActiveMembers] = useState<ActiveMembersResult>({ members: [], identitiesComplete: false })

  const [activeVersionId, setActiveVersionId] = useState<string | null>(null)
  const [isAddVersionOpen, setIsAddVersionOpen] = useState(false)
  const [isSavingVersion, setIsSavingVersion] = useState(false)
  const [newComment, setNewComment] = useState('')
  const [isSavingComment, setIsSavingComment] = useState(false)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const isCreator = !!user && decision?.created_by === user.id
  // BAR-134 : la base autorise la gestion au créateur ou à un admin (lot 0) ; l'écran suit.
  const canManage = isCreator || isAdmin

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      if (!id) return
      setIsLoading(true)
      setLoadError(null)
      try {
        const [d, v, vt, cm, u, m] = await Promise.all([
          getDecision(id),
          listDecisionVersions(id),
          listDecisionVotes(id),
          listDecisionComments(id),
          listAppUsersWithAuthUid(),
          listActiveMembers(),
        ])
        if (cancelled) return
        setDecision(d)
        setVersions(v)
        setVotes(vt)
        setComments(cm)
        setUsers(u)
        setActiveMembers(m)
        if (v.length > 0) setActiveVersionId((v.find((x) => x.is_active) ?? v[v.length - 1]).id)
      } catch (e) {
        if (!cancelled) setLoadError(messageErreurDecision(e))
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [id, reloadKey])

  // Après un vote, ou après un refus « décision close / échéance passée » (BAR-136) :
  // on recharge les votes et la décision, pour que l'écran passe à « Vote clos ».
  const reloadVotes = useCallback(async () => {
    if (!id) return
    const [vt, d] = await Promise.allSettled([listDecisionVotes(id), getDecision(id)])
    // En cas d'échec, l'écran garde l'état connu : le vote lui-même est déjà confirmé ou refusé.
    if (vt.status === 'fulfilled') setVotes(vt.value)
    if (d.status === 'fulfilled' && d.value) setDecision(d.value)
  }, [id])

  const reloadVersions = async () => {
    if (!id) return
    setVersions(await listDecisionVersions(id))
  }

  const reloadComments = async () => {
    if (!id) return
    setComments(await listDecisionComments(id))
  }

  const userById = useMemo(() => new Map(users.map((u) => [u.auth_uid, u])), [users])
  const serverVote = useMemo(() => votes.find((v) => v.user_id === user?.id)?.vote ?? null, [votes, user])
  const activeVersion = useMemo(
    () => versions.find((v) => v.id === activeVersionId) ?? versions[versions.length - 1] ?? null,
    [versions, activeVersionId]
  )
  const participation = useMemo(
    () => computeParticipation(activeMembers.members, votes, activeMembers.identitiesComplete),
    [activeMembers, votes]
  )
  const voteCounts = useMemo(() => {
    const counts: Record<DecisionVoteValue, number> = { approve: 0, reject: 0, abstain: 0 }
    for (const v of votes) counts[v.vote]++
    return counts
  }, [votes])

  const voteState = useDecisionVote({
    decisionId: id,
    userId: user?.id,
    versionId: activeVersionId,
    currentVote: serverVote,
    onChanged: () => void reloadVotes(),
  })

  const setStatus = async (status: Decision['status']) => {
    if (!id) return
    await updateDecision(id, { status })
    setDecision((d) => (d ? { ...d, status } : d))
  }

  const closeDecision = async () => {
    try {
      await setStatus('closed')
      toast({
        title: 'Décision clôturée',
        duration: 5000,
        action: (
          <ToastAction
            altText="Annuler la clôture"
            onClick={() => {
              setStatus('open').then(() => toast({ title: 'Décision rouverte' }), errorToast)
            }}
          >
            Annuler
          </ToastAction>
        ),
      })
    } catch (e) {
      errorToast(e)
    }
  }

  const onToggleStatus = async () => {
    if (!decision) return
    if (decision.status === 'closed') {
      try {
        await setStatus('open')
        toast({ title: 'Décision rouverte' })
      } catch (e) {
        errorToast(e)
      }
      return
    }
    const missing = participation.total - participation.voted
    if (missing > 0) setConfirmation({ kind: 'close', missing })
    else await closeDecision()
  }

  const onConfirm = async () => {
    const c = confirmation
    setConfirmation(null)
    if (!c || !id) return
    try {
      if (c.kind === 'close') {
        await closeDecision()
      } else if (c.kind === 'decision') {
        await deleteDecision(id)
        toast({ title: 'Décision supprimée' })
        navigate('/decisions')
      } else if (c.kind === 'version') {
        await deleteDecisionVersion(c.id)
        const remaining = versions.filter((v) => v.id !== c.id)
        setActiveVersionId(remaining[remaining.length - 1]?.id ?? null)
        toast({ title: 'Version supprimée' })
        await reloadVersions()
      } else {
        await deleteDecisionComment(c.id)
        toast({ title: 'Commentaire supprimé' })
        await reloadComments()
      }
    } catch (e) {
      errorToast(e)
    }
  }

  const submitVersion = async (draft: VersionDraft) => {
    if (!id || !user) return
    setIsSavingVersion(true)
    try {
      // Numéro et auteur attribués par la base (BAR-107).
      const newVersion = await addDecisionVersion(id, {
        title: draft.title || null,
        description: draft.description || null,
        media_url: draft.media_url || null,
        google_drive_url: draft.google_drive_url || null,
        date_option: parisInputToIso(draft.date_option),
        drive_file_id: draft.drive_file_id || null,
        drive_file_name: draft.drive_file_name || null,
        drive_mime_type: draft.drive_mime_type || null,
        publication_date: parisInputToIso(draft.publication_date),
        content_urls: draft.content_files.length
          ? draft.content_files.map((f) => ({ drive_file_id: f.id, drive_file_name: f.name, drive_mime_type: f.mimeType }))
          : null,
        content_text: draft.content_text || null,
        music: draft.music || null,
        tags: draft.tags ? draft.tags.split(',').map((t) => t.trim()).filter(Boolean) : null,
        is_active: false,
      })
      toast({ title: 'Version ajoutée' })
      setIsAddVersionOpen(false)
      setActiveVersionId(newVersion.id)
      await reloadVersions()
    } catch (e) {
      errorToast(e)
    } finally {
      setIsSavingVersion(false)
    }
  }

  const submitComment = async () => {
    if (!id || !user || !newComment.trim()) return
    setIsSavingComment(true)
    try {
      await createDecisionComment({
        decision_id: id,
        user_id: user.id,
        content: newComment.trim(),
        version_id: activeVersionId,
      })
      setNewComment('')
      await reloadComments()
    } catch (e) {
      errorToast(e)
    } finally {
      setIsSavingComment(false)
    }
  }

  if (isLoading) return <DetailSkeleton />

  if (loadError) {
    return (
      <Card>
        <CardContent className="space-y-3 py-8 text-center">
          <p className="text-sm text-muted-foreground">Impossible de charger la décision.</p>
          <Button variant="outline" className="min-h-11" onClick={() => setReloadKey((k) => k + 1)}>
            Réessayer
          </Button>
        </CardContent>
      </Card>
    )
  }

  if (!decision) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">Décision introuvable.</CardContent>
      </Card>
    )
  }

  const TemplateIcon = TEMPLATE_ICONS[decision.template_type]
  const config = TEMPLATE_CONFIG[decision.template_type]
  const isClosed = decision.status === 'closed'
  // La base refuse aussi les votes une fois l'échéance passée, même si la décision n'est pas close.
  const votesClosed = isClosed || isDeadlinePassed(decision.deadline)
  const deadline = formatDeadline(decision.deadline)
  const deadlineSoon = !isClosed && isDeadlineSoon(decision.deadline)

  const confirmProps = (() => {
    switch (confirmation?.kind) {
      case 'close':
        return {
          title: 'Clôturer la décision ?',
          description: `${confirmation.missing} membre${confirmation.missing > 1 ? "s n'ont" : " n'a"} pas encore voté. Clôturer quand même ?`,
          confirmLabel: 'Clôturer',
          destructive: false,
        }
      case 'version':
        return {
          title: `Supprimer la version ${confirmation.number} ?`,
          description: 'Cette version sera supprimée définitivement.',
          confirmLabel: 'Supprimer',
          destructive: true,
        }
      case 'comment':
        return {
          title: 'Supprimer ce commentaire ?',
          description: 'Le commentaire sera supprimé définitivement.',
          confirmLabel: 'Supprimer',
          destructive: true,
        }
      default:
        return {
          title: `Supprimer « ${decision.title} » ?`,
          description: 'Les votes, versions et commentaires seront supprimés définitivement.',
          confirmLabel: 'Supprimer',
          destructive: true,
        }
    }
  })()

  return (
    <div className="space-y-4">
      {/* En-tête : retour + menu ⋯ */}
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
            onToggleStatus={() => void onToggleStatus()}
            onDelete={() => setConfirmation({ kind: 'decision' })}
          />
        )}
      </div>

      {/* Titre */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="gap-1.5 font-medium">
            <TemplateIcon className={cn('h-3.5 w-3.5', TEMPLATE_ICON_COLOR[decision.template_type])} aria-hidden="true" />
            {config.label}
          </Badge>
          {isClosed && (
            <Badge variant="outline" className="gap-1 font-medium">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Clôturée
            </Badge>
          )}
        </div>
        <h1 className="text-xl font-bold leading-tight sm:text-2xl">{decision.title}</h1>
        {deadline &&
          (deadlineSoon ? (
            <p className="flex items-center gap-1.5 rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 dark:bg-amber-500/10 dark:text-amber-400">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              Échéance proche : {deadline}
            </p>
          ) : (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
              Échéance : {deadline}
            </p>
          ))}
      </div>

      {/* Ton vote — visible sans défiler */}
      <VoteCard state={voteState} isClosed={votesClosed} />

      {/* Participation puis résultats */}
      <Card>
        <CardContent className="space-y-5 p-4">
          <ParticipationSummary participation={participation} />
          <VoteResults counts={voteCounts} />
        </CardContent>
      </Card>

      {decision.description && (
        <p className="whitespace-pre-wrap text-sm text-muted-foreground">{decision.description}</p>
      )}

      {/* Versions */}
      <section className="space-y-3 pt-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-bold">Versions</h2>
          {canManage && !isClosed && (
            <Button variant="outline" className="min-h-11" onClick={() => setIsAddVersionOpen(true)}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              Ajouter une version
            </Button>
          )}
        </div>

        {versions.length > 1 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Choisir une version">
            {versions.map((v) => (
              <button
                key={v.id}
                type="button"
                aria-pressed={activeVersionId === v.id}
                onClick={() => setActiveVersionId(v.id)}
                className={cn(
                  'min-h-11 rounded-full border px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  activeVersionId === v.id
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border bg-muted text-muted-foreground hover:bg-accent'
                )}
              >
                {versionLabel(decision, v)}
              </button>
            ))}
          </div>
        )}

        {activeVersion && (
          <Card>
            <CardHeader className="p-4 pb-2">
              <CardTitle className="flex items-center justify-between gap-2 text-base">
                <span>{versionLabel(decision, activeVersion)}</span>
                {canManage && versions.length > 1 && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="-my-2 -mr-2 h-11 w-11 text-muted-foreground hover:text-destructive"
                    aria-label={`Supprimer la version ${activeVersion.version_number}`}
                    onClick={() =>
                      setConfirmation({ kind: 'version', id: activeVersion.id, number: activeVersion.version_number })
                    }
                  >
                    <Trash2 className="h-5 w-5" aria-hidden="true" />
                  </Button>
                )}
              </CardTitle>
              <p className="text-xs text-muted-foreground">Ajoutée le {formatShortDate(activeVersion.created_at)}</p>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              <VersionContent version={activeVersion} templateType={decision.template_type} />
            </CardContent>
          </Card>
        )}
      </section>

      {/* Commentaires */}
      <section className="space-y-3 pt-2">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <MessageSquare className="h-5 w-5" aria-hidden="true" />
          Commentaires
          {comments.length > 0 && <Badge variant="secondary">{comments.length}</Badge>}
        </h2>

        <div className="space-y-3">
          {comments.map((c) => {
            const author = userById.get(c.user_id)
            const authorName = author?.name ?? 'Membre'
            const isOwn = c.user_id === user?.id
            const vNum = c.version_id ? versions.find((v) => v.id === c.version_id)?.version_number : null
            return (
              <div key={c.id} className="flex gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold text-muted-foreground">
                  {(authorName[0] ?? '?').toUpperCase()}
                </div>
                <div className="flex-1 rounded-lg border border-border bg-card p-3">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold">{authorName}</span>
                      {vNum && (
                        <Badge variant="outline" className="px-1.5 py-0 text-xs">
                          V{vNum}
                        </Badge>
                      )}
                      <span className="text-xs text-muted-foreground">{formatShortDate(c.created_at)}</span>
                    </div>
                    {isOwn && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="-my-2 -mr-2 h-11 w-11 shrink-0 text-muted-foreground hover:text-destructive"
                        aria-label={`Supprimer ton commentaire du ${formatShortDate(c.created_at)}`}
                        onClick={() => setConfirmation({ kind: 'comment', id: c.id })}
                      >
                        <Trash2 className="h-5 w-5" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap text-sm">{c.content}</p>
                </div>
              </div>
            )
          })}
          {comments.length === 0 && <p className="text-sm text-muted-foreground">Aucun commentaire pour l&apos;instant.</p>}
        </div>

        {!isClosed && (
          <div className="space-y-2">
            <Textarea
              value={newComment}
              onChange={(e) => setNewComment(e.target.value)}
              placeholder="Ajouter un commentaire…"
              aria-label="Ajouter un commentaire"
              rows={3}
            />
            <div className="flex justify-end">
              <Button
                className="min-h-11"
                disabled={!newComment.trim() || isSavingComment}
                aria-busy={isSavingComment || undefined}
                onClick={() => void submitComment()}
              >
                {isSavingComment ? 'Envoi…' : 'Commenter'}
              </Button>
            </div>
          </div>
        )}
      </section>

      <AddVersionDialog
        open={isAddVersionOpen}
        onOpenChange={setIsAddVersionOpen}
        templateType={decision.template_type}
        versionNumber={versions.length + 1}
        onSubmit={submitVersion}
        isSubmitting={isSavingVersion}
      />

      <ConfirmDialog
        open={confirmation !== null}
        onOpenChange={(open) => !open && setConfirmation(null)}
        {...confirmProps}
        onConfirm={() => void onConfirm()}
      />
    </div>
  )
}
