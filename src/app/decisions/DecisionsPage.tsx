import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Calendar, ClipboardCheck, Filter, Plus, Search } from 'lucide-react'
import { format, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { useAuth } from '@/contexts/AuthContext'
import {
  listDecisions,
  createDecision,
  createDecisionVersion,
  TEMPLATE_CONFIG,
  type Decision,
  type DecisionStatus,
  type DecisionTemplateType,
} from '@/lib/decisions'
import { CreateDecisionDialog, type DecisionDraft } from './CreateDecisionDialog'
import { cn } from '@/lib/utils'

const STATUS_OPTIONS: Array<{ value: 'all' | DecisionStatus; label: string }> = [
  { value: 'all',    label: 'Toutes' },
  { value: 'open',   label: 'En cours' },
  { value: 'closed', label: 'Clôturées' },
]

const TEMPLATE_OPTIONS: Array<{ value: 'all' | DecisionTemplateType; label: string }> = [
  { value: 'all', label: 'Tous les types' },
  ...Object.entries(TEMPLATE_CONFIG).map(([k, v]) => ({ value: k as DecisionTemplateType, label: v.label })),
]

function templateDot(type: DecisionTemplateType) {
  return TEMPLATE_CONFIG[type]?.color ?? 'bg-zinc-500'
}

function deadlineLabel(deadline: string | null): string | null {
  if (!deadline) return null
  try {
    return format(parseISO(deadline), "d MMM yyyy 'à' HH'h'mm", { locale: fr })
  } catch {
    return null
  }
}

export default function DecisionsPage() {
  const { user } = useAuth()
  const [decisions, setDecisions] = useState<Decision[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 250)
  const [statusFilter, setStatusFilter] = useState<'all' | DecisionStatus>('all')
  const [templateFilter, setTemplateFilter] = useState<'all' | DecisionTemplateType>('all')

  const load = async (silent = false) => {
    try {
      if (!silent) setIsLoading(true)
      const data = await listDecisions()
      setDecisions(data)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      try {
        if (!cancelled) setIsLoading(true)
        const data = await listDecisions()
        if (cancelled) return
        setDecisions(data)
      } catch (e) {
        if (!cancelled)
          toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    void run()
    return () => { cancelled = true }
  }, [])

  const filtered = useMemo(() => {
    const needle = debouncedSearch.trim().toLowerCase()
    return decisions
      .filter((d) => statusFilter === 'all' || d.status === statusFilter)
      .filter((d) => templateFilter === 'all' || d.template_type === templateFilter)
      .filter((d) => !needle || d.title.toLowerCase().includes(needle) || (d.description ?? '').toLowerCase().includes(needle))
  }, [decisions, debouncedSearch, statusFilter, templateFilter])

  const open = useMemo(() => filtered.filter((d) => d.status === 'open'), [filtered])
  const closed = useMemo(() => filtered.filter((d) => d.status === 'closed'), [filtered])

  const submitDecision = async (draft: DecisionDraft) => {
    if (!user) return
    setIsSaving(true)
    try {
      const decision = await createDecision({
        title: draft.title,
        description: draft.description || null,
        template_type: draft.template_type,
        status: 'open',
        created_by: user.id,
        deadline: draft.deadline || null,
      })

      await createDecisionVersion({
        decision_id: decision.id,
        version_number: 1,
        title: draft.version.title || null,
        description: draft.version.description || null,
        media_url: draft.version.media_url || null,
        google_drive_url: draft.version.google_drive_url || null,
        date_option: draft.version.date_option || null,
        drive_file_id: draft.version.drive_file_id || null,
        drive_file_name: draft.version.drive_file_name || null,
        drive_mime_type: draft.version.drive_mime_type || null,
        publication_date: draft.version.publication_date || null,
        content_urls: draft.version.content_files.length
          ? draft.version.content_files.map((f) => ({ drive_file_id: f.id, drive_file_name: f.name, drive_mime_type: f.mimeType }))
          : null,
        content_text: draft.version.content_text || null,
        music: draft.version.music || null,
        tags: draft.version.tags ? draft.version.tags.split(',').map((t) => t.trim()).filter(Boolean) : null,
        is_active: true,
        created_by: user.id,
      })

      toast({ title: 'Décision créée' })
      setIsCreateOpen(false)
      await load(true)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSaving(false)
    }
  }

  const renderCard = (d: Decision) => (
    <Card
      key={d.id}
      className="group border-zinc-800/50 bg-zinc-900/40 transition-all hover:bg-zinc-900/60 hover:shadow-lg active:scale-[0.98]"
    >
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to={`/decisions/${d.id}`}
                className="text-base font-bold tracking-tight hover:underline"
              >
                {d.title}
              </Link>
              <div className="flex items-center gap-1.5">
                <span className={cn('h-2 w-2 rounded-full', templateDot(d.template_type))} />
                <span className="text-xs text-zinc-400">{TEMPLATE_CONFIG[d.template_type].label}</span>
              </div>
              {d.status === 'closed' && (
                <Badge variant="secondary" className="text-[10px]">Clôturée</Badge>
              )}
            </div>
            {d.description && (
              <p className="text-sm text-zinc-400 line-clamp-2">{d.description}</p>
            )}
            {d.deadline && (
              <div className="flex items-center gap-1 text-xs text-zinc-500">
                <Calendar className="h-3 w-3" />
                <span>Échéance : {deadlineLabel(d.deadline)}</span>
              </div>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  )

  return (
    <div className="space-y-8 py-2">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Décisions</h1>
        </div>
        <Button
          onClick={() => setIsCreateOpen(true)}
          className="h-11 rounded-full bg-primary px-6 font-semibold shadow-[0_0_20px_rgba(37,99,235,0.3)] hover:shadow-[0_0_25px_rgba(37,99,235,0.5)] active:scale-95"
        >
          <Plus className="mr-2 h-5 w-5" />
          Nouvelle décision
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher…"
            className="h-11 border-zinc-800 bg-zinc-900/50 pl-10"
          />
        </div>
        <div className="relative">
          <Filter className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as 'all' | DecisionStatus)}>
            <SelectTrigger className="h-11 w-full border-zinc-800 bg-zinc-900/50 pl-10 sm:w-[160px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-zinc-800 bg-zinc-900">
              {STATUS_OPTIONS.map((s) => (
                <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Select value={templateFilter} onValueChange={(v) => setTemplateFilter(v as 'all' | DecisionTemplateType)}>
            <SelectTrigger className="h-11 w-full border-zinc-800 bg-zinc-900/50 sm:w-[180px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-zinc-800 bg-zinc-900">
              {TEMPLATE_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {isLoading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      ) : (
        <div className="space-y-10">
          <section className="space-y-4">
            <div className="flex items-center gap-2">
              <div className="h-2 w-2 rounded-full bg-primary" />
              <h2 className="text-xl font-bold tracking-tight">En cours</h2>
              <Badge variant="secondary" className="ml-auto bg-zinc-900 text-zinc-400">{open.length}</Badge>
            </div>
            {open.length === 0 ? (
              <Card className="border-dashed border-zinc-800 bg-transparent py-10">
                <CardContent className="flex flex-col items-center justify-center text-center">
                  <div className="mb-4 rounded-full bg-zinc-900/50 p-4">
                    <ClipboardCheck className="h-8 w-8 text-zinc-600" />
                  </div>
                  <h3 className="font-semibold text-zinc-300">Aucune décision en cours</h3>
                  <p className="mt-1 text-sm text-zinc-500">Créez une nouvelle décision pour commencer.</p>
                </CardContent>
              </Card>
            ) : (
              <div className="grid gap-4">{open.map(renderCard)}</div>
            )}
          </section>

          {closed.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center gap-2">
                <div className="h-2 w-2 rounded-full bg-zinc-500" />
                <h2 className="text-xl font-bold tracking-tight text-zinc-400">Clôturées</h2>
                <Badge variant="secondary" className="ml-auto bg-zinc-900 text-zinc-500">{closed.length}</Badge>
              </div>
              <div className="grid gap-3 opacity-70 transition-opacity hover:opacity-100">
                {closed.map(renderCard)}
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
