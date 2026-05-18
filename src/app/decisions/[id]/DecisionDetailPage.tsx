import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Film,
  FileText,
  Image,
  Lock,
  MessageSquare,
  MinusCircle,
  Music,
  Plus,
  Smartphone,
  ToggleLeft,
  Trash2,
  XCircle,
} from 'lucide-react'
import { format, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Textarea } from '@/components/ui/textarea'
import { toast } from '@/hooks/use-toast'
import { useAuth } from '@/contexts/AuthContext'
import { listAppUsersWithAuthUid, type AppUserWithAuthUid } from '@/lib/app-users'
import { cn } from '@/lib/utils'
import {
  getDecision,
  listDecisionVersions,
  listDecisionVotes,
  listDecisionComments,
  createDecisionVersion,
  deleteDecisionVersion,
  updateDecision,
  deleteDecision,
  upsertDecisionVote,
  deleteDecisionVote,
  createDecisionComment,
  deleteDecisionComment,
  TEMPLATE_CONFIG,
  VOTE_CONFIG,
  type Decision,
  type DecisionVersion,
  type DecisionVote,
  type DecisionComment,
  type DecisionVoteValue,
  type DecisionTemplateType,
} from '@/lib/decisions'
import { AddVersionDialog, type VersionDraft } from '../AddVersionDialog'

const TEMPLATE_ICONS: Record<DecisionTemplateType, React.ElementType> = {
  story:        Smartphone,
  post:         Image,
  reel:         Film,
  date:         Calendar,
  binary:       ToggleLeft,
  google_drive: FileText,
}

const VOTE_ICONS: Record<DecisionVoteValue, React.ElementType> = {
  approve: CheckCircle2,
  reject:  XCircle,
  abstain: MinusCircle,
}

function fmtDate(iso: string | null): string {
  if (!iso) return '—'
  try {
    return format(parseISO(iso), "d MMMM yyyy 'à' HH'h'mm", { locale: fr })
  } catch {
    return iso
  }
}

function fmtShortDate(iso: string): string {
  try {
    return format(parseISO(iso), 'd MMM yyyy', { locale: fr })
  } catch {
    return iso
  }
}

function DriveEmbed({ fileId, fileName, mimeType }: { fileId: string; fileName: string; mimeType: string }) {
  const isImage = mimeType.startsWith('image/')
  const driveUrl = `https://drive.google.com/file/d/${fileId}/view`
  const previewUrl = `https://drive.google.com/file/d/${fileId}/preview`

  return (
    <div className="overflow-hidden rounded-xl border border-zinc-800">
      <div className="flex items-center gap-2 border-b border-zinc-800 bg-zinc-900 px-3 py-2">
        <FileText className="h-4 w-4 shrink-0 text-[#4285F4]" />
        <span className="flex-1 truncate text-sm text-zinc-200">{fileName}</span>
        <a href={driveUrl} target="_blank" rel="noreferrer" className="shrink-0 text-zinc-400 hover:text-white">
          <ExternalLink className="h-4 w-4" />
        </a>
      </div>
      {isImage ? (
        <img
          src={`https://drive.google.com/thumbnail?id=${fileId}&sz=w1200`}
          alt={fileName}
          className="max-h-96 w-full object-contain bg-zinc-950"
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
        className="w-full bg-zinc-950"
        style={{
          height: '24rem',
          display: isImage ? 'none' : 'block',
          border: 'none',
        }}
      />
    </div>
  )
}

function VersionContent({ version, templateType }: { version: DecisionVersion; templateType: DecisionTemplateType }) {
  const isMedia = templateType === 'story' || templateType === 'post' || templateType === 'reel'

  return (
    <div className="space-y-4">
      {isMedia && version.media_url && (
        <div className="overflow-hidden rounded-xl border border-zinc-800">
          <img
            src={version.media_url}
            alt="Média"
            className="max-h-96 w-full object-contain bg-zinc-900"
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
        <div className="space-y-2">
          {version.content_urls.map((item, i) => (
            <div key={i} className="overflow-hidden rounded-xl border border-zinc-800">
              {item.type === 'photo' ? (
                <img
                  src={item.url}
                  alt={`Contenu ${i + 1}`}
                  className="max-h-96 w-full object-contain bg-zinc-900"
                  onError={(e) => {
                    const el = e.currentTarget
                    el.style.display = 'none'
                    el.nextElementSibling?.removeAttribute('hidden')
                  }}
                />
              ) : null}
              <a
                href={item.url}
                target="_blank"
                rel="noreferrer"
                className={item.type === 'video' ? 'flex items-center gap-2 p-3 text-sm text-primary hover:underline' : 'hidden flex items-center gap-2 p-3 text-sm text-primary hover:underline'}
              >
                <ExternalLink className="h-4 w-4" />
                {item.type === 'video' ? 'Voir la vidéo' : 'Ouvrir la photo'}
              </a>
            </div>
          ))}
        </div>
      )}

      {isMedia && version.publication_date && (
        <div className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3">
          <Calendar className="h-4 w-4 text-primary shrink-0" />
          <span className="text-sm text-zinc-300">Publication : <strong>{fmtDate(version.publication_date)}</strong></span>
        </div>
      )}

      {isMedia && version.content_text && (
        <p className="whitespace-pre-wrap text-sm text-zinc-300 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3">{version.content_text}</p>
      )}

      {isMedia && version.music && (
        <div className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3">
          <Music className="h-4 w-4 text-primary shrink-0" />
          <span className="text-sm text-zinc-300">{version.music}</span>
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
          className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 text-sm text-primary hover:bg-zinc-900 transition-colors"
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

      {templateType === 'date' && (
        <div className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
          <Calendar className="h-5 w-5 text-primary shrink-0" />
          {version.date_option
            ? <span className="text-base font-semibold">{fmtDate(version.date_option)}</span>
            : <span className="text-sm text-zinc-500 italic">Aucune date renseignée</span>
          }
        </div>
      )}

      {templateType === 'binary' && (
        <div className="flex items-center gap-3 rounded-xl border border-amber-500/20 bg-amber-500/5 p-4">
          <ToggleLeft className="h-5 w-5 text-amber-500 shrink-0" />
          <span className="text-sm text-zinc-300">Répondez par <strong>Oui</strong> (Approuver) ou <strong>Non</strong> (Refuser) ci-dessous.</span>
        </div>
      )}

      {version.description && (
        <p className="whitespace-pre-wrap text-sm text-zinc-300">{version.description}</p>
      )}
    </div>
  )
}

export default function DecisionDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { user } = useAuth()

  const [isLoading, setIsLoading] = useState(true)
  const [decision, setDecision] = useState<Decision | null>(null)
  const [versions, setVersions] = useState<DecisionVersion[]>([])
  const [votes, setVotes] = useState<DecisionVote[]>([])
  const [comments, setComments] = useState<DecisionComment[]>([])
  const [users, setUsers] = useState<AppUserWithAuthUid[]>([])

  const [activeVersionId, setActiveVersionId] = useState<string | null>(null)
  const [isAddVersionOpen, setIsAddVersionOpen] = useState(false)
  const [isSavingVersion, setIsSavingVersion] = useState(false)
  const [newComment, setNewComment] = useState('')
  const [isSavingComment, setIsSavingComment] = useState(false)

  const isCreator = !!user && decision?.created_by === user.id

  const load = async (silent = false) => {
    if (!id) return
    try {
      if (!silent) setIsLoading(true)
      const [d, v, vt, cm, u] = await Promise.all([
        getDecision(id),
        listDecisionVersions(id),
        listDecisionVotes(id),
        listDecisionComments(id),
        listAppUsersWithAuthUid(),
      ])
      setDecision(d)
      setVersions(v)
      setVotes(vt)
      setComments(cm)
      setUsers(u)
      if (v.length > 0 && !activeVersionId) {
        const active = v.find((x) => x.is_active) ?? v[v.length - 1]
        setActiveVersionId(active.id)
      }
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      if (!id) return
      try {
        if (!cancelled) setIsLoading(true)
        const [d, v, vt, cm, u] = await Promise.all([
          getDecision(id),
          listDecisionVersions(id),
          listDecisionVotes(id),
          listDecisionComments(id),
          listAppUsersWithAuthUid(),
        ])
        if (cancelled) return
        setDecision(d)
        setVersions(v)
        setVotes(vt)
        setComments(cm)
        setUsers(u)
        if (v.length > 0) {
          const active = v.find((x) => x.is_active) ?? v[v.length - 1]
          setActiveVersionId(active.id)
        }
      } catch (e) {
        if (!cancelled)
          toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    void run()
    return () => { cancelled = true }
  }, [id])

  const userById = useMemo(() => new Map(users.map((u) => [u.auth_uid, u])), [users])
  const myVote = useMemo(() => votes.find((v) => v.user_id === user?.id)?.vote ?? null, [votes, user])
  const activeVersion = useMemo(
    () => versions.find((v) => v.id === activeVersionId) ?? versions[versions.length - 1] ?? null,
    [versions, activeVersionId]
  )

  const voteCounts = useMemo(() => {
    const counts = { approve: 0, reject: 0, abstain: 0 } as Record<DecisionVoteValue, number>
    for (const v of votes) counts[v.vote]++
    return counts
  }, [votes])

  const totalVotes = useMemo(() => Object.values(voteCounts).reduce((a, b) => a + b, 0), [voteCounts])

  const onVote = async (vote: DecisionVoteValue) => {
    if (!id || !user || decision?.status === 'closed') return
    try {
      if (myVote === vote) {
        await deleteDecisionVote(id, user.id)
      } else {
        await upsertDecisionVote(id, user.id, vote, activeVersionId)
      }
      await load(true)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const onToggleStatus = async () => {
    if (!id || !decision) return
    const newStatus = decision.status === 'open' ? 'closed' : 'open'
    try {
      await updateDecision(id, { status: newStatus })
      toast({ title: newStatus === 'closed' ? 'Décision clôturée' : 'Décision rouverte' })
      await load(true)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const onDelete = async () => {
    if (!id || !window.confirm('Supprimer cette décision et toutes ses données ?')) return
    try {
      await deleteDecision(id)
      toast({ title: 'Décision supprimée' })
      navigate('/decisions')
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const submitVersion = async (draft: VersionDraft) => {
    if (!id || !user) return
    setIsSavingVersion(true)
    try {
      const newVersion = await createDecisionVersion({
        decision_id: id,
        version_number: versions.length + 1,
        title: draft.title || null,
        description: draft.description || null,
        media_url: draft.media_url || null,
        google_drive_url: draft.google_drive_url || null,
        date_option: draft.date_option || null,
        drive_file_id: draft.drive_file_id || null,
        drive_file_name: draft.drive_file_name || null,
        drive_mime_type: draft.drive_mime_type || null,
        publication_date: draft.publication_date || null,
        content_urls: draft.content_urls.length ? draft.content_urls : null,
        content_text: draft.content_text || null,
        music: draft.music || null,
        tags: draft.tags ? draft.tags.split(',').map((t) => t.trim()).filter(Boolean) : null,
        is_active: false,
        created_by: user.id,
      })
      toast({ title: 'Version ajoutée' })
      setIsAddVersionOpen(false)
      setActiveVersionId(newVersion.id)
      await load(true)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSavingVersion(false)
    }
  }

  const onDeleteVersion = async (versionId: string) => {
    if (versions.length <= 1) {
      toast({ title: 'Impossible', description: 'La décision doit avoir au moins une version.', variant: 'destructive' })
      return
    }
    if (!window.confirm('Supprimer cette version ?')) return
    try {
      await deleteDecisionVersion(versionId)
      const remaining = versions.filter((v) => v.id !== versionId)
      setActiveVersionId(remaining[remaining.length - 1]?.id ?? null)
      await load(true)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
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
      await load(true)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSavingComment(false)
    }
  }

  const onDeleteComment = async (commentId: string) => {
    if (!window.confirm('Supprimer ce commentaire ?')) return
    try {
      await deleteDecisionComment(commentId)
      await load(true)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  if (isLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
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

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <Button variant="ghost" className="-ml-2" onClick={() => navigate('/decisions')}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Retour
        </Button>
        {isCreator && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void onToggleStatus()}
              className={isClosed ? 'border-emerald-600/30 text-emerald-500 hover:bg-emerald-500/10' : ''}
            >
              <Lock className="mr-2 h-4 w-4" />
              {isClosed ? 'Rouvrir' : 'Clôturer'}
            </Button>
            <Button variant="outline" size="sm" onClick={() => void onDelete()}>
              <Trash2 className="mr-2 h-4 w-4" />
              Supprimer
            </Button>
          </div>
        )}
      </div>

      {/* Title card */}
      <Card className="border-primary/20 bg-primary/5">
        <CardHeader className="pb-3">
          <CardTitle className="space-y-3">
            <div className="flex flex-wrap items-start gap-3">
              <div className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white', config.color)}>
                <TemplateIcon className="h-5 w-5" />
              </div>
              <div className="flex-1 space-y-1">
                <h2 className="text-2xl font-bold leading-tight">{decision.title}</h2>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge variant="secondary">{config.label}</Badge>
                  {isClosed && <Badge variant="secondary" className="bg-zinc-800">Clôturée</Badge>}
                </div>
              </div>
            </div>
            {decision.description && (
              <p className="text-sm text-muted-foreground whitespace-pre-wrap">{decision.description}</p>
            )}
            {decision.deadline && (
              <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                <Calendar className="h-3.5 w-3.5" />
                <span>Échéance : {fmtDate(decision.deadline)}</span>
              </div>
            )}
          </CardTitle>
        </CardHeader>
      </Card>

      {/* Versions */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold">Versions</h3>
          {isCreator && !isClosed && (
            <Button size="sm" variant="outline" onClick={() => setIsAddVersionOpen(true)}>
              <Plus className="mr-2 h-4 w-4" />
              Ajouter une version
            </Button>
          )}
        </div>

        {/* Version tabs */}
        {versions.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {versions.map((v) => (
              <button
                key={v.id}
                onClick={() => setActiveVersionId(v.id)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
                  activeVersionId === v.id
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-zinc-800 bg-zinc-900/50 text-zinc-400 hover:border-zinc-600'
                )}
              >
                {decision.template_type === 'date' && v.date_option
                  ? fmtShortDate(v.date_option)
                  : `V${v.version_number}${v.title ? ` — ${v.title}` : ''}`}
              </button>
            ))}
          </div>
        )}

        {activeVersion && (
          <Card className="border-zinc-800 bg-zinc-900/40">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center justify-between text-base">
                <span>
                  {decision.template_type === 'date' && activeVersion.date_option
                    ? fmtShortDate(activeVersion.date_option)
                    : `V${activeVersion.version_number}${activeVersion.title ? ` — ${activeVersion.title}` : ''}`}
                </span>
                {isCreator && versions.length > 1 && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-zinc-500 hover:text-destructive"
                    onClick={() => void onDeleteVersion(activeVersion.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </CardTitle>
              <p className="text-xs text-zinc-500">
                Ajoutée le {fmtShortDate(activeVersion.created_at)}
              </p>
            </CardHeader>
            <CardContent>
              <VersionContent version={activeVersion} templateType={decision.template_type} />
            </CardContent>
          </Card>
        )}
      </section>

      {/* Votes */}
      <section className="space-y-4">
        <h3 className="text-lg font-bold">Votes</h3>

        {/* Vote buttons */}
        {!isClosed && (
          <div className="grid grid-cols-3 gap-3">
            {(['approve', 'abstain', 'reject'] as DecisionVoteValue[]).map((v) => {
              const cfg = VOTE_CONFIG[v]
              const isActive = myVote === v
              return (
                <button
                  key={v}
                  onClick={() => void onVote(v)}
                  className={cn(
                    'flex w-full items-center justify-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold whitespace-nowrap transition-all',
                    isActive
                      ? v === 'approve' ? 'border-emerald-500 bg-emerald-500/15 text-emerald-400'
                        : v === 'reject' ? 'border-red-500 bg-red-500/15 text-red-400'
                        : 'border-zinc-400 bg-zinc-700/40 text-zinc-300'
                      : 'border-zinc-800 bg-zinc-900/50 text-zinc-400 hover:border-zinc-600'
                  )}
                >
                  {cfg.label}
                </button>
              )
            })}
          </div>
        )}

        {/* Vote bar */}
        {totalVotes > 0 && (
          <Card className="border-zinc-800 bg-zinc-900/40">
            <CardContent className="pt-4 space-y-3">
              <div className="flex gap-1 rounded-full overflow-hidden h-3">
                {voteCounts.approve > 0 && (
                  <div
                    className="bg-emerald-500 transition-all"
                    style={{ width: `${(voteCounts.approve / totalVotes) * 100}%` }}
                  />
                )}
                {voteCounts.abstain > 0 && (
                  <div
                    className="bg-zinc-500 transition-all"
                    style={{ width: `${(voteCounts.abstain / totalVotes) * 100}%` }}
                  />
                )}
                {voteCounts.reject > 0 && (
                  <div
                    className="bg-red-500 transition-all"
                    style={{ width: `${(voteCounts.reject / totalVotes) * 100}%` }}
                  />
                )}
              </div>
              <div className="grid grid-cols-3 text-center">
                <div className="flex flex-col items-center gap-0.5">
                  <span className="text-base font-bold text-emerald-400">{voteCounts.approve}</span>
                  <span className="text-xs text-emerald-400/80">approbation{voteCounts.approve > 1 ? 's' : ''}</span>
                </div>
                <div className="flex flex-col items-center gap-0.5">
                  <span className="text-base font-bold text-zinc-400">{voteCounts.abstain}</span>
                  <span className="text-xs text-zinc-400/80">abstention{voteCounts.abstain > 1 ? 's' : ''}</span>
                </div>
                <div className="flex flex-col items-center gap-0.5">
                  <span className="text-base font-bold text-red-400">{voteCounts.reject}</span>
                  <span className="text-xs text-red-400/80">refus</span>
                </div>
              </div>

              {/* Who voted */}
              <div className="flex flex-wrap gap-2 pt-1">
                {votes.map((v) => {
                  const u = userById.get(v.user_id)
                  const VIcon = VOTE_ICONS[v.vote]
                  return (
                    <div
                      key={v.id}
                      className="flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/50 px-2.5 py-1 text-xs"
                    >
                      <VIcon className={cn('h-3 w-3', VOTE_CONFIG[v.vote].color)} />
                      <span className="text-zinc-300">{u?.name ?? 'Membre'}</span>
                    </div>
                  )
                })}
              </div>
            </CardContent>
          </Card>
        )}

        {isClosed && totalVotes === 0 && (
          <p className="text-sm text-zinc-500">Aucun vote enregistré.</p>
        )}
      </section>

      {/* Comments */}
      <section className="space-y-4">
        <h3 className="flex items-center gap-2 text-lg font-bold">
          <MessageSquare className="h-5 w-5" />
          Commentaires
          {comments.length > 0 && (
            <Badge variant="secondary" className="bg-zinc-900 text-zinc-400">{comments.length}</Badge>
          )}
        </h3>

        <div className="space-y-3">
          {comments.map((c) => {
            const author = userById.get(c.user_id)
            const isOwn = c.user_id === user?.id
            const vNum = c.version_id
              ? versions.find((v) => v.id === c.version_id)?.version_number
              : null
            return (
              <div key={c.id} className="flex gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-xs font-bold text-zinc-300">
                  {(author?.name ?? '?')[0].toUpperCase()}
                </div>
                <div className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900/40 p-3">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-zinc-300">{author?.name ?? 'Membre'}</span>
                      {vNum && (
                        <Badge variant="outline" className="h-4 px-1 text-[10px]">V{vNum}</Badge>
                      )}
                      <span className="text-[10px] text-zinc-500">{fmtShortDate(c.created_at)}</span>
                    </div>
                    {isOwn && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6 text-zinc-600 hover:text-destructive"
                        onClick={() => void onDeleteComment(c.id)}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap text-sm text-zinc-200">{c.content}</p>
                </div>
              </div>
            )
          })}
          {comments.length === 0 && (
            <p className="text-sm text-zinc-500">Aucun commentaire. Soyez le premier !</p>
          )}
        </div>

        {!isClosed && (
          <div className="space-y-2">
            <Textarea
              value={newComment}
              onChange={(e) => setNewComment(e.target.value)}
              placeholder="Ajouter un commentaire…"
              rows={3}
              className="border-zinc-800 bg-zinc-900/50"
            />
            <div className="flex justify-end">
              <Button
                size="sm"
                disabled={!newComment.trim() || isSavingComment}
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
    </div>
  )
}
