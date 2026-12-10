import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, ClipboardCheck, Plus, Search } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/hooks/use-toast'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { useAuth } from '@/contexts/AuthContext'
import { listActiveMembers, type ActiveMembersResult } from '@/lib/app-users'
import {
  computeParticipation,
  createDecision,
  groupDecisionsForUser,
  listAllDecisionVotes,
  listDecisions,
  TEMPLATE_CONFIG,
  type Decision,
  type DecisionTemplateType,
  type DecisionVoteSummary,
} from '@/lib/decisions'
import { messageErreurDecision } from '@/lib/decision-errors'
import { parisInputToIso } from '@/lib/paris-time'
import { cn } from '@/lib/utils'
import { CreateDecisionDialog, type DecisionDraft } from './CreateDecisionDialog'
import { DecisionCard } from './DecisionCard'

const TEMPLATE_OPTIONS: Array<{ value: 'all' | DecisionTemplateType; label: string }> = [
  { value: 'all', label: 'Tous les types' },
  ...Object.entries(TEMPLATE_CONFIG).map(([k, v]) => ({ value: k as DecisionTemplateType, label: v.label })),
]

export default function DecisionsPage() {
  const { user } = useAuth()
  const [decisions, setDecisions] = useState<Decision[]>([])
  const [votes, setVotes] = useState<DecisionVoteSummary[]>([])
  const [members, setMembers] = useState<ActiveMembersResult>({ members: [], identitiesComplete: false })
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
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
        if (cancelled) return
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
  }, [reloadKey])

  const filtered = useMemo(() => {
    const needle = debouncedSearch.trim().toLowerCase()
    return decisions
      .filter((d) => templateFilter === 'all' || d.template_type === templateFilter)
      .filter((d) => !needle || d.title.toLowerCase().includes(needle) || (d.description ?? '').toLowerCase().includes(needle))
  }, [decisions, debouncedSearch, templateFilter])

  const groups = useMemo(() => groupDecisionsForUser(filtered, votes, user?.id), [filtered, votes, user])

  const votesByDecision = useMemo(() => {
    const map = new Map<string, DecisionVoteSummary[]>()
    for (const v of votes) {
      const list = map.get(v.decision_id) ?? []
      list.push(v)
      map.set(v.decision_id, list)
    }
    return map
  }, [votes])

  const submitDecision = async (draft: DecisionDraft) => {
    if (!user) return
    setIsSaving(true)
    try {
      // Décision et première version en une seule transaction (BAR-107).
      await createDecision(
        {
          title: draft.title,
          description: draft.description || null,
          template_type: draft.template_type,
          // Heure de Paris → instant UTC (BAR-35).
          deadline: parisInputToIso(draft.deadline),
        },
        [{
          title: draft.version.title || null,
          description: draft.version.description || null,
          media_url: draft.version.media_url || null,
          google_drive_url: draft.version.google_drive_url || null,
          date_option: parisInputToIso(draft.version.date_option),
          drive_file_id: draft.version.drive_file_id || null,
          drive_file_name: draft.version.drive_file_name || null,
          drive_mime_type: draft.version.drive_mime_type || null,
          publication_date: parisInputToIso(draft.version.publication_date),
          content_urls: draft.version.content_files.length
            ? draft.version.content_files.map((f) => ({ drive_file_id: f.id, drive_file_name: f.name, drive_mime_type: f.mimeType }))
            : null,
          content_text: draft.version.content_text || null,
          music: draft.version.music || null,
          tags: draft.version.tags ? draft.version.tags.split(',').map((t) => t.trim()).filter(Boolean) : null,
          is_active: true,
        }]
      )

      toast({ title: 'Décision créée' })
      setIsCreateOpen(false)
      setReloadKey((k) => k + 1)
    } catch (e) {
      toast({ title: 'Erreur', description: messageErreurDecision(e), variant: 'destructive' })
    } finally {
      setIsSaving(false)
    }
  }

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

  const renderCard = (d: Decision, highlight = false) => {
    const p = computeParticipation(members.members, votesByDecision.get(d.id) ?? [], members.identitiesComplete)
    const mine = (votesByDecision.get(d.id) ?? []).find((v) => v.user_id === user?.id)?.vote ?? null
    return <DecisionCard key={d.id} decision={d} myVote={mine} voted={p.voted} total={p.total} highlight={highlight} />
  }

  const hasOpen = groups.toVote.length + groups.inProgress.length > 0

  return (
    <div className="space-y-6 py-2">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Décisions</h1>
        <Button onClick={() => setIsCreateOpen(true)} className="h-11 rounded-full px-6 font-semibold">
          <Plus className="mr-2 h-5 w-5" aria-hidden="true" />
          Nouvelle décision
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

      <CreateDecisionDialog
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        onSubmit={submitDecision}
        isSubmitting={isSaving}
      />
    </div>
  )
}
