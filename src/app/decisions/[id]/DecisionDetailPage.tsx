import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/hooks/use-toast'
import { useDecisionVote } from '@/hooks/useDecisionVote'
import { useDecisionBallot } from '@/hooks/useDecisionBallot'
import { useAnonymousBallot } from '@/hooks/useAnonymousBallot'
import { useRetryWhenOnline } from '@/hooks/useRetryWhenOnline'
import { useAuth } from '@/contexts/AuthContext'
import {
  listActiveMembers,
  listAppUsersWithAuthUid,
  type ActiveMembersResult,
  type AppUserWithAuthUid,
} from '@/lib/app-users'
import {
  closeDecision as closeDecisionRpc,
  computeParticipation,
  isOwnVote,
  addDecisionVersion,
  createDecisionComment,
  deleteDecision,
  deleteDecisionComment,
  deleteDecisionVersion,
  getDecision,
  getDecisionResult,
  isAutoCloseOverdue,
  listDecisionComments,
  listDecisionVersions,
  listDecisionVoteHistory,
  listDecisionVoters,
  listDecisionVotes,
  needsVoterList,
  type Decision,
  type DecisionComment,
  type DecisionParticipation,
  type DecisionResult,
  type DecisionVersion,
  type DecisionVote,
  type DecisionVoteValue,
} from '@/lib/decisions'
import { messageErreurDecision } from '@/lib/decision-errors'
import {
  decodeBallot,
  isAnonymousSystem,
  isBallotEmpty,
  isOptionSystem,
  isPreferenceSystem,
  listDecisionOptions,
  provisionalTally,
  type DecisionOption,
} from '@/lib/decision-systems'
import {
  hasParticipated,
  lastParticipationAt,
  listDecisionParticipations,
  participationsAsVotes,
  type DecisionParticipationRow,
} from '@/lib/decision-participations'
import { resultRows, votersLabel } from '../decision-results-ui'
import { OptionResults } from './OptionResults'
import { OptionVoteSection } from './OptionVoteSection'
import { PreferenceVoteSection } from './PreferenceVoteSection'
import { isPreferenceBallot, preferenceBallotLine } from './ballots/preference-ballot'
import type { EachVoteLine } from './PreferenceResults'
import { AddVersionDialog, type VersionDraft } from '../AddVersionDialog'
import { AnonymousNotice } from '../AnonymousNotice'
import { ConfirmDialog } from '../ConfirmDialog'
import { ANONYMOUS_LABELS, formatDeadline, isDeadlineSoon, isDeadlinePassed } from '../decision-ui'
import { DecisionActionsMenu } from './DecisionActionsMenu'
import { DecisionComments } from './DecisionComments'
import { DecisionHeader } from './DecisionHeader'
import { DecisionVersionsSection } from './DecisionVersionsSection'
import { DecisionVoteSection } from './DecisionVoteSection'
import { useDecisionClosingWatch } from './useDecisionClosingWatch'
import { ParticipationSummary, VoteResults } from './ParticipationSummary'
import { OptionsLoadError, ParticipationLoadError } from './RetryButton'
import { AnonymousResultPending } from './anonymous/AnonymousResultPending'
import { AnonymousVoteSection } from './anonymous/AnonymousVoteSection'
import { closeNeedsConfirmation, confirmTexts, type Confirmation } from './confirm-texts'
import { versionDraftToInput } from './version-input'
import { lazyNamedPage } from '@/lib/lazy-page'

// Lot 4 (BAR-214) : fiche d'une publication, chargée seulement pour ce système de vote.
const PublicationDetail = lazyNamedPage(() => import('../publication/PublicationDetail'), 'PublicationDetail')

function errorToast(e: unknown) {
  toast({ title: 'Erreur', description: messageErreurDecision(e), variant: 'destructive' })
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
  const { user, appUser, isAdmin } = useAuth()
  const memberEmail = appUser?.email ?? null

  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [decision, setDecision] = useState<Decision | null>(null)
  const [versions, setVersions] = useState<DecisionVersion[]>([])
  const [votes, setVotes] = useState<DecisionVote[]>([])
  const [comments, setComments] = useState<DecisionComment[]>([])
  const [users, setUsers] = useState<AppUserWithAuthUid[]>([])
  const [activeMembers, setActiveMembers] = useState<ActiveMembersResult>({ members: [], identitiesComplete: false })
  // Lot 2 (BAR-141) : résultat figé (décision close) et historique des votes, toutes versions.
  const [result, setResult] = useState<DecisionResult | null>(null)
  const [voteHistory, setVoteHistory] = useState<DecisionVote[]>([])
  // Lot 3 (BAR-169) : dates ou options proposées, toutes versions.
  const [options, setOptions] = useState<DecisionOption[]>([])
  // Échec de lecture des options : on l'affiche plutôt qu'un bulletin vide (suivi BAR-169).
  const [optionsError, setOptionsError] = useState(false)
  // Lot 5 (BAR-413) : vote anonyme, qui a voté (jamais quoi).
  const [participations, setParticipations] = useState<DecisionParticipationRow[]>([])
  // Lot 6 (B7) : Mentions, Classer, Élimination en nominatif ouvert — qui a voté, sans le bulletin
  // (RPC decision_voters) ; `null` si la liste n'a pas pu être lue : participation inconnue (BAR-940).
  const [voterEmails, setVoterEmails] = useState<string[] | null>(null)
  // « Réessayer » sur un bloc en erreur (options, verdict) : relecture en cours (BAR-174).
  const [isRetrying, setIsRetrying] = useState(false)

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
        // Le résultat figé et l'historique ne bloquent pas la fiche : en cas d'échec,
        // le verdict affiche « Impossible d'afficher le résultat » (jamais un verdict par défaut).
        // Vote anonyme : sans la participation, on ne saurait pas si tu as voté → erreur de fiche.
        const [[r, h, o, vr], parts] = await Promise.all([
          Promise.allSettled([
            d?.status === 'closed' ? getDecisionResult(id) : Promise.resolve(null),
            listDecisionVoteHistory(id),
            listDecisionOptions(id),
            needsVoterList(d) ? listDecisionVoters(id) : Promise.resolve(null),
          ]),
          d?.privacy === 'anonymous' ? listDecisionParticipations(id) : Promise.resolve([]),
        ])
        if (cancelled) return
        setParticipations(parts)
        setVoterEmails(vr.status === 'fulfilled' ? vr.value : null)
        setOptions(o.status === 'fulfilled' ? o.value : [])
        setOptionsError(o.status === 'rejected')
        setResult(r.status === 'fulfilled' ? r.value : null)
        setVoteHistory(h.status === 'fulfilled' ? h.value : [])
        setDecision(d)
        setVersions(v)
        setVotes(vt)
        setComments(cm)
        setUsers(u)
        setActiveMembers(m)
        // On ouvre la fiche sur la dernière version : c'est la seule sur laquelle on vote (BAR-140).
        if (v.length > 0) setActiveVersionId(v[v.length - 1].id)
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

  // Après un vote, après un refus « décision close / échéance passée / nouvelle version »
  // (BAR-136, BAR-141), ou pendant la clôture automatique : on recharge votes, versions,
  // décision et résultat figé. Un vote peut clore la décision (tout le monde a voté).
  // Les relectures se chevauchent (une par tap en Disponibilités / Noter, BAR-203) et peuvent
  // répondre dans le désordre : seule la dernière lancée met l'écran à jour. Sinon une relecture
  // ancienne ferait reculer le bulletin, et le tap suivant effacerait en base la réponse perdue.
  const reloadSeq = useRef(0)
  const isAnonymous = decision?.privacy === 'anonymous'
  const reloadVotes = useCallback(async () => {
    if (!id) return
    const seq = ++reloadSeq.current
    const [vt, d, v, h, o, p, vr] = await Promise.allSettled([
      listDecisionVotes(id),
      getDecision(id),
      listDecisionVersions(id),
      listDecisionVoteHistory(id),
      listDecisionOptions(id),
      isAnonymous ? listDecisionParticipations(id) : Promise.resolve(null),
      // Condition sur la décision d'avant : les lectures partent ensemble. Si la relecture découvre la
      // clôture, cet appel est de trop mais sans effet (une décision close n'utilise plus la liste).
      // L'attendre de getDecision ajouterait un aller-retour à chaque relecture (BAR-1001).
      needsVoterList(decision) ? listDecisionVoters(id) : Promise.resolve(null),
    ])
    if (seq !== reloadSeq.current) return
    if (p.status === 'fulfilled' && p.value) setParticipations(p.value)
    // Pas de liste d'avant en cas d'échec : une nouvelle version remet les votes à zéro, et ton
    // vote vient peut-être de changer. La participation devient inconnue (BAR-940).
    if (needsVoterList(decision)) setVoterEmails(vr.status === 'fulfilled' ? vr.value : null)
    if (o.status === 'fulfilled') {
      setOptions(o.value)
      setOptionsError(false)
    }
    // En cas d'échec, l'écran garde l'état connu : le vote lui-même est déjà confirmé ou refusé.
    if (vt.status === 'fulfilled') setVotes(vt.value)
    if (h.status === 'fulfilled') setVoteHistory(h.value)
    if (v.status === 'fulfilled') {
      const latestBefore = versions[versions.length - 1]?.id
      setVersions(v.value)
      const latest = v.value[v.value.length - 1]
      // Nouvelle version publiée entre-temps : on l'affiche.
      if (latest && latest.id !== latestBefore) setActiveVersionId(latest.id)
    }
    if (d.status === 'fulfilled' && d.value) {
      setDecision(d.value)
      if (d.value.status === 'closed') {
        try {
          const r = await getDecisionResult(id)
          if (seq === reloadSeq.current) setResult(r)
        } catch {
          // Sans résultat, la fiche affiche « Impossible d'afficher le résultat » + Réessayer.
        }
      }
    }
  }, [id, versions, isAnonymous, decision])

  // Réponse inconnue après un envoi anonyme : ma participation existe-t-elle ? (`null` : illisible)
  const recheckParticipation = useCallback(async () => {
    if (!id) return null
    try {
      const rows = await listDecisionParticipations(id)
      setParticipations(rows)
      return hasParticipated(rows, memberEmail)
    } catch {
      return null
    }
  }, [id, memberEmail])

  const retryReload = async () => {
    if (isRetrying) return
    setIsRetrying(true)
    try {
      await reloadVotes()
    } finally {
      setIsRetrying(false)
    }
  }

  const reloadVersions = async () => {
    if (!id) return
    setVersions(await listDecisionVersions(id))
  }

  const reloadComments = async () => {
    if (!id) return
    setComments(await listDecisionComments(id))
  }

  const userById = useMemo(() => new Map(users.map((u) => [u.auth_uid, u])), [users])
  const serverVote = useMemo(
    () => votes.find((v) => isOwnVote(v, user?.id, memberEmail))?.vote ?? null,
    [votes, user, memberEmail]
  )
  // Dernière version (numéro le plus haut) : seuls ses votes comptent (BAR-140).
  const latestVersion = versions[versions.length - 1] ?? null
  const activeVersion = useMemo(
    () => versions.find((v) => v.id === activeVersionId) ?? versions[versions.length - 1] ?? null,
    [versions, activeVersionId]
  )
  // Systèmes à options (lot 3) : la valeur `vote` n'y a pas de sens, on ne l'affiche pas.
  const optionSystem = decision && isOptionSystem(decision.vote_system) ? decision.vote_system : null
  // Lot 6 : Mentions, Classer, Élimination (bulletin complet, aucun résultat avant la clôture, B7).
  const preferenceSystem = decision && isPreferenceSystem(decision.vote_system) ? decision.vote_system : null
  const ballotSystem = optionSystem ?? preferenceSystem
  const allowMultiple = !!decision?.allow_multiple
  const latestOptions = useMemo(() => options.filter((o) => o.version_id === latestVersion?.id), [options, latestVersion])
  // Lot 6 nominatif ouvert : la base ne renvoie que ton bulletin (L6-9) ; qui a voté vient de
  // decision_voters. Liste illisible : `null`, jamais les bulletins lisibles (le tien, « 1/5 »).
  const voterRows = useMemo(
    () =>
      needsVoterList(decision)
        ? (voterEmails?.map((email) => ({ user_id: '', voter_email: email, vote: null })) ?? null)
        : votes.map((v) => ({ user_id: v.user_id, voter_email: v.voter_email, vote: null })),
    [decision, voterEmails, votes]
  )
  // `null` : participation inconnue (lot 6 nominatif ouvert sans liste des votants, BAR-940).
  const participation = useMemo<DecisionParticipation | null>(() => {
    // Vote anonyme : une ligne par votant, rattachée à son e-mail de membre, sans valeur.
    if (isAnonymous) return computeParticipation(activeMembers.members, participationsAsVotes(participations), true)
    const rows = ballotSystem ? voterRows : votes
    return rows ? computeParticipation(activeMembers.members, rows, activeMembers.identitiesComplete) : null
  }, [activeMembers, votes, ballotSystem, voterRows, isAnonymous, participations])
  // Votes de la dernière version : bulletins lisibles, ou votants du lot 6 nominatif (B7).
  // `null` si la participation est inconnue : la remise à zéro prévient alors sans chiffre (BAR-940).
  const currentVoteCount = preferenceSystem && !isAnonymous ? (participation?.voted ?? null) : votes.length
  // Participation inconnue (hors ligne, panne) : la fiche relit seule au retour du réseau, comme
  // « Réessayer » le fait au tap (BAR-941).
  useRetryWhenOnline(participation === null, () => void retryReload())
  const voteCounts = useMemo(() => {
    const counts: Record<DecisionVoteValue, number> = { approve: 0, reject: 0, abstain: 0 }
    // Bulletin à options : `vote` nul, rien à compter ici (BAR-954).
    for (const v of votes) if (v.vote) counts[v.vote]++
    return counts
  }, [votes])

  const voteState = useDecisionVote({
    decisionId: id,
    userId: user?.id,
    versionId: latestVersion?.id ?? null,
    currentVote: serverVote,
    onChanged: () => void reloadVotes(),
  })

  // Bulletin des systèmes à options (lot 3) : appelé à chaque rendu (règle des hooks).
  const optionIds = useMemo(() => latestOptions.map((o) => o.id), [latestOptions])
  const myChoice = useMemo(
    () => votes.find((v) => isOwnVote(v, user?.id, memberEmail))?.choice ?? null,
    [votes, user, memberEmail]
  )
  const serverBallot = useMemo(
    () => decodeBallot(ballotSystem ?? 'availability', myChoice, optionIds),
    [ballotSystem, myChoice, optionIds]
  )
  const ballotState = useDecisionBallot({
    decisionId: id,
    userId: user?.id,
    versionId: latestVersion?.id ?? null,
    system: ballotSystem ?? 'availability',
    optionIds,
    allowMultiple,
    serverBallot,
    onChanged: () => void reloadVotes(),
  })
  // Lot 5 : bulletin anonyme, composé puis envoyé une fois (spec Susan BAR-409 §4).
  const anonymousBallot = useAnonymousBallot({
    decisionId: id,
    versionId: latestVersion?.id ?? null,
    system: isAnonymous && isAnonymousSystem(decision?.vote_system) ? decision.vote_system : null,
    optionIds,
    allowMultiple,
    hasVoted: isAnonymous && hasParticipated(participations, memberEmail),
    recheckParticipation,
    onChanged: () => void reloadVotes(),
  })
  // Résultats provisoires : comptes seulement, sans gagnant (le verdict est figé par la base).
  const provisionalRows = useMemo(() => {
    if (!optionSystem) return []
    const tallies = provisionalTally(optionSystem, latestOptions, votes.map((v) => v.choice))
    return resultRows(optionSystem, allowMultiple, tallies, latestOptions, votes.length)
  }, [optionSystem, allowMultiple, latestOptions, votes])

  // Échéance atteinte, clôture automatique pas encore passée : on relit jusqu'au verdict.
  // Vote anonyme : quand tous les membres actifs ont voté, la base clôt dans la minute (BAR-410 §5.3).
  const allVotedAnonymous =
    isAnonymous &&
    !!decision?.auto_close_when_all_voted &&
    !!participation &&
    participation.total > 0 &&
    participation.voted >= participation.total
  // Heure du dernier vote attendu : point de départ du délai de 5 min avant le signal d'échec (BAR-410 §5.4).
  const allVotedAt = useMemo(
    () =>
      allVotedAnonymous ? lastParticipationAt(participations, activeMembers.members.map((m) => m.email)) : null,
    [allVotedAnonymous, participations, activeMembers]
  )
  const now = useDecisionClosingWatch(
    decision?.deadline,
    !decision || decision.status === 'closed',
    () => void reloadVotes(),
    allVotedAnonymous
  )

  // Ton dernier vote sur une version antérieure, quand tu n'as pas encore revoté (BAR-141).
  const previousVote = useMemo(() => {
    // Bandeau « revote » : Pour / Contre seulement (il cite la valeur du vote précédent).
    if (!user || !latestVersion || serverVote || ballotSystem) return null
    const numberById = new Map(versions.map((v) => [v.id, v.version_number]))
    let best: { vote: DecisionVoteValue; version: number; versionId: string } | null = null
    for (const v of voteHistory) {
      if (!v.vote || !isOwnVote(v, user.id, memberEmail) || v.version_id === latestVersion.id) continue
      const n = numberById.get(v.version_id)
      if (n !== undefined && (!best || n > best.version)) best = { vote: v.vote, version: n, versionId: v.version_id }
    }
    return best
  }, [user, memberEmail, latestVersion, serverVote, ballotSystem, versions, voteHistory])

  // « Voir le vote de chacun » (parcours de Zoé BAR-875 §5.4) : décision close et nominative
  // seulement (C10-b) ; après la clôture, la base laisse lire tous les bulletins (L6-9).
  const eachVote = useMemo<EachVoteLine[]>(() => {
    if (!preferenceSystem || isAnonymous || decision?.status !== 'closed' || !result) return []
    const frozen = options.filter((o) => !result.version_id || o.version_id === result.version_id)
    const ids = frozen.map((o) => o.id)
    const nameByEmail = new Map(activeMembers.members.map((m) => [m.email, m.name]))
    const lines: EachVoteLine[] = []
    for (const v of votes) {
      if (result.version_id && v.version_id !== result.version_id) continue
      const ballot = decodeBallot(preferenceSystem, v.choice, ids)
      if (!isPreferenceBallot(ballot) || isBallotEmpty(ballot)) continue
      const name =
        (v.voter_email && nameByEmail.get(v.voter_email)) || userById.get(v.user_id)?.name || v.voter_email || 'Ancien membre'
      lines.push({ key: v.id, name, line: preferenceBallotLine(ballot, frozen) })
    }
    return lines.sort((a, b) => a.name.localeCompare(b.name, 'fr'))
  }, [preferenceSystem, isAnonymous, decision?.status, result, options, votes, activeMembers, userById])

  // Clôture manuelle définitive (BAR-140) : la base fige le résultat et le renvoie.
  const closeNow = async () => {
    if (!id) return
    try {
      const frozen = await closeDecisionRpc(id)
      setResult(frozen)
      setDecision((d) => (d ? { ...d, status: 'closed' } : d))
      // Sous le seuil d'un vote anonyme, rien n'est publié : pas de « résultat figé ».
      toast({ title: 'Décision clôturée', description: frozen?.verdict === 'withheld' ? undefined : 'Le résultat est figé.' })
    } catch (e) {
      errorToast(e)
    }
  }

  const onClose = async () => {
    const close = {
      kind: 'close' as const,
      // Participation inconnue (BAR-940) : on confirme quand même, sans dire combien manquent.
      missing: participation ? participation.total - participation.voted : null,
      // Lu par la seule règle anonyme, où la participation est toujours connue : ce 0 n'est jamais lu.
      voters: participation?.voted ?? 0,
      total: activeMembers.members.length,
      anonymous: isAnonymous,
    }
    if (closeNeedsConfirmation(close)) setConfirmation(close)
    else await closeNow()
  }

  const onConfirm = async () => {
    const c = confirmation
    setConfirmation(null)
    if (!c || !id) return
    try {
      if (c.kind === 'close') {
        await closeNow()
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
      const newVersion = await addDecisionVersion(id, versionDraftToInput(draft))
      // Les votes de la version précédente ne comptent plus (BAR-140).
      toast({
        title: `Version ${newVersion.version_number} publiée`,
        // Nombre inconnu (BAR-940) : la fenêtre a prévenu sans affirmer qu'il y avait des votes
        // (« Des votes ont peut-être déjà été enregistrés », BAR-941) ; le toast non plus, sur le
        // modèle du cas connu (texte de Zoé, BAR-1293).
        description:
          currentVoteCount === null
            ? 'Votes éventuels remis à zéro.'
            : currentVoteCount > 0
              ? 'Votes remis à zéro.'
              : undefined,
      })
      setIsAddVersionOpen(false)
      setActiveVersionId(newVersion.id)
      await reloadVotes()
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

  if (decision.vote_system === 'element_review') {
    return (
      <Suspense fallback={<DetailSkeleton />}>
        <PublicationDetail decision={decision} onDecisionChanged={() => void reloadVotes()} />
      </Suspense>
    )
  }

  const isClosed = decision.status === 'closed'
  // La base refuse aussi les votes une fois l'échéance passée, même si la décision n'est pas close.
  const deadlineReached = !isClosed && isDeadlinePassed(decision.deadline, now)
  const votesClosed = isClosed || deadlineReached
  const deadline = formatDeadline(decision.deadline)
  const deadlineSoon = !isClosed && isDeadlineSoon(decision.deadline, now)
  // Clôture automatique en retard de plus de 5 min (BAR-410 §5.4) : le message n'est utile qu'à
  // ceux qui peuvent clôturer à la main (créateur, admin) ; les autres gardent « en cours de calcul ».
  const autoCloseFailed = canManage && isAutoCloseOverdue(decision, allVotedAt, now)
  // Consigne « Réponds par Oui… » : seulement tant que « Ton vote » attend une réponse.
  const canVote = !votesClosed && !(isAnonymous && anonymousBallot.voted)
  // Participation figée à la clôture (decision_results) ; sinon, en direct ; `null` si inconnue.
  const shownParticipation =
    result && participation
      ? {
          ...participation,
          voted: result.active_members_count - result.non_voters_count,
          total: result.active_members_count,
        }
      : participation

  // Décision close : le système affiché est celui du résultat figé (une décision « date »
  // reprise et close garde son verdict Pour / Contre d'origine, BAR-163).
  const shownSystem = isClosed ? (result && isOptionSystem(result.vote_system) ? result.vote_system : null) : optionSystem
  // Lot 6 : sans résultat lisible, la section affiche « Impossible d'afficher le résultat ».
  const shownPreference = isClosed && result && isPreferenceSystem(result.vote_system) ? result.vote_system : preferenceSystem

  const showPreviousVersion = () => {
    if (!previousVote) return
    setActiveVersionId(previousVote.versionId)
    document.getElementById('decision-versions')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }

  const confirmProps = confirmTexts(confirmation, decision.title)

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
            onClose={() => void onClose()}
            onDelete={() => setConfirmation({ kind: 'decision' })}
          />
        )}
      </div>

      <DecisionHeader
        decision={decision}
        isClosed={isClosed}
        deadlineReached={deadlineReached}
        deadlineSoon={deadlineSoon}
        deadline={deadline}
        allVoted={allVotedAnonymous}
        autoCloseFailed={autoCloseFailed}
      />

      {isAnonymous && isAnonymousSystem(decision.vote_system) ? (
        <>
          {/* Texte imposé (BAR-407, A7), sous l'en-tête : avant le bulletin, puis au-dessus du verdict. */}
          <AnonymousNotice />
          <AnonymousVoteSection
            system={decision.vote_system}
            allowMultiple={allowMultiple}
            options={options}
            latestOptions={latestOptions}
            optionsError={optionsError}
            isClosed={isClosed}
            votesClosed={votesClosed}
            result={result}
            closedByName={result?.closed_by ? (userById.get(result.closed_by)?.name ?? null) : null}
            state={anonymousBallot}
            versionNumber={versions.length > 1 ? (latestVersion?.version_number ?? null) : null}
            retrying={isRetrying}
            onRetry={() => void retryReload()}
          />
        </>
      ) : shownPreference ? (
        <PreferenceVoteSection
          system={shownPreference}
          options={options}
          latestOptions={latestOptions}
          optionsError={optionsError}
          isClosed={isClosed}
          result={result}
          closedByName={result?.closed_by ? (userById.get(result.closed_by)?.name ?? null) : null}
          ballotState={ballotState}
          votesClosed={votesClosed}
          versionNumber={versions.length > 1 ? (latestVersion?.version_number ?? null) : null}
          eachVote={eachVote}
          retrying={isRetrying}
          onRetry={() => void retryReload()}
        />
      ) : shownSystem && optionsError ? (
        <OptionsLoadError retrying={isRetrying} onRetry={() => void retryReload()} />
      ) : shownSystem ? (
        <OptionVoteSection
          system={shownSystem}
          allowMultiple={allowMultiple}
          options={options}
          latestOptions={latestOptions}
          isClosed={isClosed}
          result={result}
          closedByName={result?.closed_by ? (userById.get(result.closed_by)?.name ?? null) : null}
          ballotState={ballotState}
          votesClosed={votesClosed}
          versionNumber={versions.length > 1 ? (latestVersion?.version_number ?? null) : null}
        />
      ) : (
        <DecisionVoteSection
          isClosed={isClosed}
          result={result}
          closedByName={result?.closed_by ? (userById.get(result.closed_by)?.name ?? null) : null}
          serverVote={serverVote}
          voteState={voteState}
          votesClosed={votesClosed}
          deadlineReached={deadlineReached}
          versionNumber={versions.length > 1 ? (latestVersion?.version_number ?? null) : null}
          latestVersionNumber={latestVersion?.version_number ?? null}
          previousVote={previousVote}
          onShowPrevious={showPreviousVersion}
          retryingResult={isRetrying}
          onRetryResult={() => void retryReload()}
        />
      )}

      {/* Participation (figée une fois la décision close) puis résultats en cours */}
      <Card>
        <CardContent className="space-y-5 p-4">
          {shownParticipation ? (
            <ParticipationSummary participation={shownParticipation} isClosed={isClosed} />
          ) : (
            // Lot 6 nominatif ouvert, liste des votants illisible : pas de compteur faux (BAR-940).
            <ParticipationLoadError retrying={isRetrying} onRetry={() => void retryReload()} />
          )}
          {!isClosed && isAnonymous ? (
            // Aucun chiffre avant la clôture en anonyme (spec Susan BAR-409 §5.2).
            <AnonymousResultPending voters={participation?.voted ?? 0} />
          ) : !isClosed && preferenceSystem ? (
            // Lot 6 : rien avant la clôture, même en nominatif (B7, C10 mot pour mot, sans ligne du seuil).
            <p className="text-sm text-muted-foreground" data-testid="result-pending">
              {ANONYMOUS_LABELS.resultPending}
            </p>
          ) : (
            !isClosed &&
            !(optionSystem && optionsError) &&
            (optionSystem ? (
              <OptionResults
                system={optionSystem}
                allowMultiple={allowMultiple}
                rows={provisionalRows}
                title="Résultats provisoires"
                note={votersLabel(votes.length, activeMembers.members.length)}
              />
            ) : (
              <VoteResults counts={voteCounts} />
            ))
          )}
        </CardContent>
      </Card>

      {decision.description && (
        <p className="whitespace-pre-wrap text-sm text-muted-foreground">{decision.description}</p>
      )}

      <DecisionVersionsSection
        decision={decision}
        versions={versions}
        activeVersion={activeVersion}
        activeVersionId={activeVersionId}
        latestVersion={latestVersion}
        isClosed={isClosed}
        canManage={canManage}
        // Vote anonyme : un seul tour, plus d'ajout ni de suppression de version après le 1er vote (A10).
        lockedByAnonymousVote={isAnonymous && participations.length > 0}
        canVote={canVote}
        onSelect={setActiveVersionId}
        onAdd={() => setIsAddVersionOpen(true)}
        onDelete={(v) => setConfirmation({ kind: 'version', id: v.id, number: v.version_number })}
      />

      <DecisionComments
        comments={comments}
        versions={versions}
        userById={userById}
        currentUserId={user?.id}
        isClosed={isClosed}
        anonymous={isAnonymous}
        newComment={newComment}
        onNewCommentChange={setNewComment}
        isSaving={isSavingComment}
        onSubmit={() => void submitComment()}
        onDelete={(commentId) => setConfirmation({ kind: 'comment', id: commentId })}
      />

      <AddVersionDialog
        open={isAddVersionOpen}
        onOpenChange={setIsAddVersionOpen}
        templateType={decision.template_type}
        versionNumber={(latestVersion?.version_number ?? 0) + 1}
        onSubmit={submitVersion}
        isSubmitting={isSavingVersion}
        currentVotes={currentVoteCount}
        optionSystem={ballotSystem}
        currentOptions={latestOptions}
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
