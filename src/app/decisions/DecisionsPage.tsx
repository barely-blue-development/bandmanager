import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ClipboardCheck, PencilLine, Plus, Search, Trash2 } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { useAuth } from '@/contexts/AuthContext'
import { listActiveMembers, type ActiveMembersResult } from '@/lib/app-users'
import {
  computeParticipation,
  isOwnVote,
  groupDecisionsForUser,
  listAllDecisionVotes,
  listDecisionResults,
  listDecisionVoters,
  listDecisions,
  listMyDecisionVoteHistory,
  needsVoterList,
  TEMPLATE_CONFIG,
  type Decision,
  type DecisionResult,
  type DecisionTemplateType,
  type DecisionVoteSummary,
} from '@/lib/decisions'
import { clearDraft, loadDraft, type DecisionDraft } from '@/lib/decision-draft'
import {
  hasParticipated,
  listAllDecisionParticipations,
  participationsAsVotes,
  type DecisionParticipationSummary,
} from '@/lib/decision-participations'
import { messageErreurDecision } from '@/lib/decision-errors'
import { cn } from '@/lib/utils'
import { ConfirmDialog } from './ConfirmDialog'
import { DecisionCard } from './DecisionCard'
import { formatRelative } from './decision-ui'

const TEMPLATE_OPTIONS: Array<{ value: 'all' | DecisionTemplateType; label: string }> = [
  { value: 'all', label: 'Tous les types' },
  ...Object.entries(TEMPLATE_CONFIG).map(([k, v]) => ({ value: k as DecisionTemplateType, label: v.label })),
]

export default function DecisionsPage() {
  const { user, appUser } = useAuth()
  const memberEmail = appUser?.email ?? null
  const [decisions, setDecisions] = useState<Decision[]>([])
  const [votes, setVotes] = useState<DecisionVoteSummary[]>([])
  const [members, setMembers] = useState<ActiveMembersResult>({ members: [], identitiesComplete: false })
  // Lot 2 (BAR-141) : verdicts figés et décisions où j'ai voté sur une version précédente.
  const [results, setResults] = useState<Map<string, DecisionResult>>(new Map())
  const [votedBefore, setVotedBefore] = useState<Set<string>>(new Set())
  // Lot 5 (BAR-413) : votes anonymes, qui a voté (jamais quoi).
  const [participations, setParticipations] = useState<DecisionParticipationSummary[]>([])
  // Lot 6 (B7) : Mentions, Classer, Élimination en nominatif ouvert — la base ne renvoie que ton
  // bulletin ; « 3/5 ont voté » vient de decision_voters (qui a voté, jamais quoi).
  const [voterLists, setVoterLists] = useState<Map<string, string[]>>(new Map())
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  // Brouillon de création gardé sur le téléphone (BAR-141) : visible de son seul auteur.
  const userId = user?.id
  const [draft, setDraft] = useState<DecisionDraft | null>(() => (userId ? loadDraft(userId) : null))
  const [confirmDeleteDraft, setConfirmDeleteDraft] = useState(false)
  useEffect(() => {
    setDraft(userId ? loadDraft(userId) : null)
  }, [userId])
  const [showClosed, setShowClosed] = useState(false)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 250)
  const [templateFilter, setTemplateFilter] = useState<'all' | DecisionTemplateType>('all')

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      setIsLoading(true)
      setLoadError(null)
      try {
        const [d, v, m] = await Promise.all([listDecisions(), listAllDecisionVotes(), listActiveMembers()])
        const preferenceOpen = d.filter(needsVoterList)
        const [pa, [r, h], vl] = await Promise.all([
          // Vote anonyme : la participation remplace les votes. Bloquante comme eux : sans elle,
          // une décision déjà votée s'afficherait « À voter ». Une seule requête de plus, et
          // seulement s'il existe une décision anonyme.
          d.some((x) => x.privacy === 'anonymous') ? listAllDecisionParticipations() : Promise.resolve([]),
          // Compléments non bloquants : sans eux, la carte affiche « Clôturée » / « À voter ».
          Promise.allSettled([
            listDecisionResults(),
            userId ? listMyDecisionVoteHistory(userId, memberEmail) : Promise.resolve([]),
          ]),
          // Non bloquant : sans la liste, la carte n'affiche pas de compteur (BAR-940).
          Promise.allSettled(preferenceOpen.map((x) => listDecisionVoters(x.id))),
        ])
        if (cancelled) return
        setParticipations(pa)
        setVoterLists(
          new Map(
            preferenceOpen.flatMap((x, i) => {
              const res = vl[i]
              return res?.status === 'fulfilled' ? [[x.id, res.value] as const] : []
            })
          )
        )
        setResults(new Map((r.status === 'fulfilled' ? r.value : []).map((x) => [x.decision_id, x])))
        setVotedBefore(new Set((h.status === 'fulfilled' ? h.value : []).map((x) => x.decision_id)))
        setDecisions(d)
        setVotes(v)
        setMembers(m)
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
  }, [reloadKey, userId, memberEmail])

  const filtered = useMemo(() => {
    const needle = debouncedSearch.trim().toLowerCase()
    return decisions
      .filter((d) => templateFilter === 'all' || d.template_type === templateFilter)
      .filter((d) => !needle || d.title.toLowerCase().includes(needle) || (d.description ?? '').toLowerCase().includes(needle))
  }, [decisions, debouncedSearch, templateFilter])

  const participationsByDecision = useMemo(() => {
    const map = new Map<string, DecisionParticipationSummary[]>()
    for (const p of participations) {
      const list = map.get(p.decision_id) ?? []
      list.push(p)
      map.set(p.decision_id, list)
    }
    return map
  }, [participations])

  // Une décision anonyme où tu as voté passe dans « En cours », comme en nominatif.
  const groups = useMemo(
    () =>
      groupDecisionsForUser(
        filtered,
        [...votes, ...participations.map((p) => ({ decision_id: p.decision_id, user_id: '', voter_email: p.voter_email }))],
        user?.id,
        { memberEmail }
      ),
    [filtered, votes, participations, user, memberEmail]
  )

  const votesByDecision = useMemo(() => {
    const map = new Map<string, DecisionVoteSummary[]>()
    for (const v of votes) {
      const list = map.get(v.decision_id) ?? []
      list.push(v)
      map.set(v.decision_id, list)
    }
    return map
  }, [votes])

  const renderSection = (
    key: string,
    title: string,
    items: Decision[],
    options: { highlight?: boolean; badge?: 'default' | 'secondary' } = {}
  ) => (
    <section aria-labelledby={`decisions-${key}`} className="space-y-3">
      <h2 id={`decisions-${key}`} className="flex items-center gap-2 text-sm font-semibold">
        {title}
        <Badge variant={options.badge ?? 'secondary'}>{items.length}</Badge>
      </h2>
      <div className="grid gap-3">{items.map((d) => renderCard(d, options.highlight))}</div>
    </section>
  )

  // Participation d'une carte. `null` : inconnue — lot 6 nominatif ouvert dont la liste des votants
  // n'a pas pu être lue ; les bulletins lisibles se réduisent au tien, « 1/5 » serait faux (BAR-940).
  const cardParticipation = (d: Decision, parts: DecisionParticipationSummary[]) => {
    if (d.privacy === 'anonymous') return computeParticipation(members.members, participationsAsVotes(parts), true)
    if (!needsVoterList(d)) return computeParticipation(members.members, votesByDecision.get(d.id) ?? [], members.identitiesComplete)
    const voters = voterLists.get(d.id)
    if (!voters) return null
    const rows = voters.map((email) => ({ user_id: '', voter_email: email, vote: null }))
    return computeParticipation(members.members, rows, members.identitiesComplete)
  }

  const renderCard = (d: Decision, highlight = false) => {
    const anonymous = d.privacy === 'anonymous'
    const parts = participationsByDecision.get(d.id) ?? []
    const p = cardParticipation(d, parts)
    // Mon bulletin sur la dernière version : sa présence dit « j'ai voté ». Sa valeur `vote` ne sert
    // qu'au libellé « Ton vote : Pour » : elle est nulle pour tout bulletin, dont le choix est dans `choice` (BAR-954).
    // Lot 6 nominatif ouvert : la base ne renvoie que ton bulletin (L6-9), il reste donc visible ici.
    const mine = anonymous ? undefined : (votesByDecision.get(d.id) ?? []).find((v) => isOwnVote(v, user?.id, memberEmail))
    const result = results.get(d.id) ?? null
    return (
      <DecisionCard
        key={d.id}
        decision={d}
        hasVoted={anonymous ? hasParticipated(parts, memberEmail) : !!mine}
        myVote={mine?.vote ?? null}
        // Décision close : participation figée à la clôture.
        voted={result ? result.active_members_count - result.non_voters_count : (p?.voted ?? null)}
        total={result ? result.active_members_count : members.members.length}
        highlight={highlight}
        result={result}
        revote={!mine && votedBefore.has(d.id)}
      />
    )
  }

  const hasOpen = groups.toVote.length + groups.inProgress.length > 0

  return (
    <div className="space-y-6 py-2">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Décisions</h1>
        <Button asChild className="h-11 rounded-full px-6 font-semibold">
          <Link to="/decisions/new" data-testid="decision-new">
            {draft ? (
              <PencilLine className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Plus className="h-5 w-5" aria-hidden="true" />
            )}
            {draft ? 'Reprendre le brouillon' : 'Nouvelle décision'}
          </Link>
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher…"
            aria-label="Rechercher une décision"
            className="h-11 pl-10"
          />
        </div>
        <Select value={templateFilter} onValueChange={(v) => setTemplateFilter(v as 'all' | DecisionTemplateType)}>
          <SelectTrigger className="h-11 w-full sm:w-[180px]" aria-label="Filtrer par type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TEMPLATE_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <div className="grid gap-3" aria-busy="true" aria-label="Chargement des décisions">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-24 rounded-lg" />
          ))}
        </div>
      ) : loadError ? (
        <div role="alert" className="space-y-3 rounded-lg border border-border bg-card p-4 text-center">
          <p className="text-sm text-muted-foreground">Impossible de charger les décisions.</p>
          <Button variant="outline" className="min-h-11" onClick={() => setReloadKey((k) => k + 1)}>
            Réessayer
          </Button>
        </div>
      ) : (
        <div className="space-y-8">
          {draft && (
            <section aria-labelledby="decisions-drafts" className="space-y-3">
              <h2 id="decisions-drafts" className="text-sm font-semibold">
                Brouillon
              </h2>
              <div
                className="flex items-center gap-1 rounded-lg border border-dashed border-border bg-card pr-1"
                data-testid="decision-draft-card"
              >
                <Link
                  to="/decisions/new"
                  className="min-w-0 flex-1 rounded-lg p-4 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Badge variant="outline" className="gap-1.5 font-medium">
                    <PencilLine className="h-3.5 w-3.5" aria-hidden="true" />
                    Brouillon
                  </Badge>
                  <p className="mt-2 line-clamp-2 text-base font-medium">{draft.title.trim() || 'Sans titre'}</p>
                  <p className="mt-1 text-xs text-muted-foreground">modifié {formatRelative(draft.updatedAt)}</p>
                </Link>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-11 w-11 shrink-0"
                  aria-label="Supprimer le brouillon"
                  onClick={() => setConfirmDeleteDraft(true)}
                  data-testid="decision-draft-delete"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </section>
          )}

          {groups.toVote.length > 0
            ? renderSection('to-vote', 'À toi de voter', groups.toVote, { highlight: true, badge: 'default' })
            : hasOpen && <p className="text-sm text-muted-foreground">Tu es à jour : tu as voté sur toutes les décisions en cours.</p>}

          {groups.inProgress.length > 0 && renderSection('in-progress', 'En cours', groups.inProgress)}

          {!hasOpen && (
            <div className="flex flex-col items-center rounded-lg border border-dashed border-border px-4 py-10 text-center">
              <ClipboardCheck className="mb-3 h-8 w-8 text-muted-foreground" aria-hidden="true" />
              <p className="font-semibold">Aucune décision en cours</p>
              <p className="mt-1 text-sm text-muted-foreground">Crée une nouvelle décision pour commencer.</p>
            </div>
          )}

          {groups.closed.length > 0 && (
            <section aria-labelledby="decisions-closed" className="space-y-3">
              <h2 id="decisions-closed">
                <button
                  type="button"
                  aria-expanded={showClosed}
                  aria-controls="decisions-closed-list"
                  onClick={() => setShowClosed((v) => !v)}
                  className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-2 rounded-md px-2 text-sm font-semibold hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Clôturées
                  <Badge variant="secondary">{groups.closed.length}</Badge>
                  <ChevronDown
                    className={cn('ml-auto h-4 w-4 text-muted-foreground transition-transform', showClosed && 'rotate-180')}
                    aria-hidden="true"
                  />
                </button>
              </h2>
              <div id="decisions-closed-list" hidden={!showClosed} className="grid gap-3">
                {groups.closed.map((d) => renderCard(d))}
              </div>
            </section>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmDeleteDraft}
        onOpenChange={setConfirmDeleteDraft}
        title="Supprimer le brouillon ?"
        description="Tout ce que tu as saisi sera perdu."
        confirmLabel="Supprimer"
        cancelLabel="Garder"
        destructive
        onConfirm={() => {
          if (userId) clearDraft(userId)
          setDraft(null)
        }}
      />
    </div>
  )
}
