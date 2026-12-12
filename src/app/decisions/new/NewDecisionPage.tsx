import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Check,
  ChevronDown,
  CloudOff,
  HardDrive,
  History,
  Loader2,
  Music,
  Plus,
  Users,
  X,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/contexts/AuthContext'
import { toast } from '@/hooks/use-toast'
import { useDecisionDraft, type DraftSaveStatus } from '@/hooks/useDecisionDraft'
import { useGoogleDrivePicker, type DriveFile } from '@/hooks/useGoogleDrivePicker'
import { createDecision, TEMPLATE_CONFIG, type DecisionTemplateType } from '@/lib/decisions'
import {
  draftBlocker,
  draftSystem,
  draftToCreateInput,
  isDraftDeadlinePast,
  isDraftEmpty,
  suggestedSystem,
} from '@/lib/decision-draft'
import { isOptionSystem, optionSystemsAvailable } from '@/lib/decision-systems'
import { MESSAGE_RESEAU, messageErreurDecision } from '@/lib/decision-errors'
import { cn } from '@/lib/utils'
import { ConfirmDialog } from '../ConfirmDialog'
import { formatDeadline, SYSTEM_ORDER, TEMPLATE_ICON_COLOR, TEMPLATE_ICONS } from '../decision-ui'
import { HowComputed } from '../HowComputed'
import { DatesEditor, OptionsEditor } from './OptionsEditor'
import { SystemPicker } from './SystemPicker'
import { SystemWizard } from './SystemWizard'

const TEMPLATES = Object.entries(TEMPLATE_CONFIG) as [DecisionTemplateType, (typeof TEMPLATE_CONFIG)[DecisionTemplateType]][]
const isSocial = (t: DecisionTemplateType) => t === 'story' || t === 'post' || t === 'reel'

export const MESSAGE_HORS_LIGNE = 'Pas de connexion. Ton brouillon est gardé : réessaie quand le réseau revient.'

const FIELD = 'h-11 text-base'

/** Indicateur de brouillon de la barre du haut (spec visuelle lot 2 §1). */
function DraftIndicator({ status, onRetry }: { status: DraftSaveStatus; onRetry: () => void }) {
  return (
    <div aria-live="polite" className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground" data-testid="decision-draft-status">
      {status === 'saving' && (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span>Enregistrement…</span>
        </>
      )}
      {status === 'saved' && (
        <>
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            Brouillon<span className="hidden sm:inline"> enregistré</span>
          </span>
        </>
      )}
      {status === 'error' && (
        <>
          <CloudOff className="h-3.5 w-3.5 text-amber-800 dark:text-amber-400" aria-hidden="true" />
          <span className="text-amber-800 dark:text-amber-400">Non enregistré</span>
          <Button variant="link" size="sm" className="min-h-11 px-1" onClick={onRetry}>
            Réessayer
          </Button>
        </>
      )}
    </div>
  )
}

/**
 * Création d'une décision en plein écran, avec brouillon local (BAR-141).
 * Parcours : Zoé (BAR-138, §1) ; rendu : Susan (BAR-139, §1 et §4).
 */
export function NewDecisionPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const { draft, update, status, resumedAt, retrySave, reset, discard, flush } = useDecisionDraft(user?.id)
  const { openPicker } = useGoogleDrivePicker()

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [publishError, setPublishError] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [optionsOpen, setOptionsOpen] = useState(false)
  // Lot 3 : les systèmes à options n'apparaissent que si la base les connaît (BAR-166).
  const [optionSystems, setOptionSystems] = useState(true)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const submittingRef = useRef(false)

  const template = draft.template
  const v = draft.version
  const system = draftSystem(draft, optionSystems)
  const systems = optionSystems ? SYSTEM_ORDER : SYSTEM_ORDER.filter((s) => !isOptionSystem(s))
  const blocker = draftBlocker(draft, undefined, optionSystems)
  const deadlinePast = isDraftDeadlinePast(draft.deadline)

  useEffect(() => {
    let cancelled = false
    void optionSystemsAvailable().then((ok) => {
      if (!cancelled) setOptionSystems(ok)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Focus sur le titre de l'écran (pas sur un champ : le clavier masquerait tout), §6.
  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  // Le pied collant ne doit pas masquer le champ focalisé (WCAG 2.4.11).
  useEffect(() => {
    const root = document.documentElement
    const previous = root.style.scrollPaddingBottom
    root.style.scrollPaddingBottom = '10rem'
    return () => {
      root.style.scrollPaddingBottom = previous
    }
  }, [])

  const close = () => {
    const saved = flush()
    if (!isDraftEmpty(draft)) {
      toast(
        saved
          ? { title: 'Brouillon gardé', description: 'Tu le retrouveras dans « Nouvelle décision ».' }
          : {
              variant: 'destructive',
              title: 'Brouillon non enregistré',
              description: "L'appareil a refusé l'enregistrement : tes dernières modifications n'ont pas été gardées.",
            }
      )
    }
    navigate('/decisions')
  }

  // Bureau : Échap = fermer, avec la même logique de brouillon.
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || confirmReset) return
      if (document.querySelector('[role="alertdialog"], [role="dialog"]')) return
      closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [confirmReset])

  const pickDriveFile = (onPick: (file: DriveFile) => void) =>
    openPicker((file) => onPick({ id: file.id, name: file.name, mimeType: file.mimeType }), () => {})

  const publish = async () => {
    if (blocker || submittingRef.current || !user) return
    setPublishError(null)
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setPublishError(MESSAGE_HORS_LIGNE)
      return
    }
    submittingRef.current = true
    setIsSubmitting(true)
    flush()
    try {
      const input = draftToCreateInput(draft, optionSystems)
      // Décision et première version en une seule transaction (BAR-107). Le
      // client_request_id du brouillon rend le renvoi idempotent (BAR-140).
      const created = await createDecision(input.decision, [input.version])
      discard()
      toast({ title: 'Décision publiée', description: 'Les membres peuvent voter.' })
      navigate(`/decisions/${created.id}`, { replace: true })
    } catch (e) {
      const message = messageErreurDecision(e)
      setPublishError(message === MESSAGE_RESEAU ? MESSAGE_HORS_LIGNE : message)
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="sticky top-0 z-10 flex h-14 items-center gap-1 border-b border-border bg-background/95 px-2 backdrop-blur">
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11 shrink-0"
          aria-label="Fermer (le brouillon est conservé)"
          onClick={close}
          data-testid="decision-new-close"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </Button>
        <h1 ref={headingRef} tabIndex={-1} className="min-w-0 flex-1 truncate text-base font-semibold focus:outline-none">
          Nouvelle décision
        </h1>
        <DraftIndicator status={status} onRetry={retrySave} />
      </header>

      <main className="mx-auto max-w-2xl space-y-6 px-4 pb-44 pt-4 md:pb-8">
        {resumedAt && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-x-2 rounded-lg border border-border bg-muted/50 py-1 pl-3 pr-1 text-sm"
            data-testid="decision-draft-resumed"
          >
            <span className="flex items-center gap-2">
              <History className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              Brouillon repris du {formatDeadline(resumedAt, 'dayMonthTime')}
            </span>
            <Button variant="link" className="min-h-11 px-2" onClick={() => setConfirmReset(true)} data-testid="decision-draft-reset">
              Recommencer à zéro
            </Button>
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="decision-title">Titre *</Label>
          <Input
            id="decision-title"
            value={draft.title}
            onChange={(e) => update({ title: e.target.value })}
            placeholder="Ex : Valider la story du 15 mai"
            enterKeyHint="next"
            className={FIELD}
            data-testid="decision-new-title"
          />
        </div>

        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">Sujet *</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {TEMPLATES.map(([type, config]) => {
              const Icon = TEMPLATE_ICONS[type]
              const selected = template === type
              return (
                <button
                  key={type}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => update({ template: type })}
                  data-testid={`decision-template-${type}`}
                  className={cn(
                    'relative flex min-h-16 flex-col items-start gap-1 rounded-lg border border-border p-3 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    selected && 'border-primary bg-primary/5 ring-1 ring-primary'
                  )}
                >
                  <Icon className={cn('h-5 w-5', TEMPLATE_ICON_COLOR[type])} aria-hidden="true" />
                  <span className="text-sm font-medium">{config.label}</span>
                  {selected && <Check className="absolute right-2 top-2 h-4 w-4 text-primary" aria-hidden="true" />}
                </button>
              )
            })}
          </div>
        </fieldset>

        {systems.length > 1 && (
          <div>
            <SystemPicker
              value={system}
              suggested={suggestedSystem(template, draft.title)}
              systems={systems}
              // Toucher une carte fige le choix : changer le sujet ou le titre ne le modifie plus (maquettes §1).
              onChange={(next) => update({ system: next })}
            />
            <SystemWizard
              onUse={({ system: next, allowMultiple }) =>
                update(allowMultiple === undefined ? { system: next } : { system: next, allowMultiple })
              }
            />
          </div>
        )}

        {system === 'availability' && <DatesEditor dates={draft.dates} onChange={(dates) => update({ dates })} />}
        {(system === 'choice' || system === 'rating') && (
          <OptionsEditor
            options={draft.options}
            onChange={(options) => update({ options })}
            allowMultiple={draft.allowMultiple}
            onAllowMultipleChange={system === 'choice' ? (allowMultiple) => update({ allowMultiple }) : undefined}
          />
        )}
        {isOptionSystem(system) && <HowComputed system={system} allowMultiple={system === 'choice' && draft.allowMultiple} />}

        <div className="space-y-2">
          <Label htmlFor="decision-description">Contexte</Label>
          <Textarea
            id="decision-description"
            value={draft.description}
            onChange={(e) => update({ description: e.target.value })}
            placeholder="Explique la décision à prendre…"
            rows={3}
            className="text-base"
          />
        </div>

        {template && (
          <section aria-labelledby="decision-content-title" className="space-y-4 rounded-lg border border-border p-4">
            <h2 id="decision-content-title" className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
              Première version — {TEMPLATE_CONFIG[template].label}
            </h2>

            <div className="space-y-2">
              <Label htmlFor="version-title">Titre de la version (optionnel)</Label>
              <Input
                id="version-title"
                value={v.title}
                onChange={(e) => update({ version: { title: e.target.value } })}
                placeholder="Version 1"
                enterKeyHint="next"
                className={FIELD}
              />
            </div>

            {template === 'google_drive' && (
              <div className="space-y-2">
                <Label htmlFor="version-drive-url">URL Google Drive</Label>
                <Input
                  id="version-drive-url"
                  type="url"
                  inputMode="url"
                  value={v.google_drive_url}
                  onChange={(e) => update({ version: { google_drive_url: e.target.value } })}
                  placeholder="https://drive.google.com/…"
                  enterKeyHint="next"
                  className={FIELD}
                />
              </div>
            )}

            {template === 'date' && system !== 'availability' && (
              <div className="space-y-2">
                <Label htmlFor="version-date">Date proposée</Label>
                <Input
                  id="version-date"
                  type="datetime-local"
                  value={v.date_option}
                  onChange={(e) => update({ version: { date_option: e.target.value } })}
                  className={FIELD}
                />
              </div>
            )}

            {isSocial(template) && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="version-publication">Date de publication</Label>
                  <Input
                    id="version-publication"
                    type="datetime-local"
                    value={v.publication_date}
                    onChange={(e) => update({ version: { publication_date: e.target.value } })}
                    className={FIELD}
                  />
                </div>

                <div className="space-y-2">
                  <p className="text-sm font-medium">Liste de contenus</p>
                  {v.content_files.map((file, i) => (
                    <div key={`${file.id}-${i}`} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
                      <HardDrive className="h-4 w-4 shrink-0 text-[#4285F4]" aria-hidden="true" />
                      <span className="flex-1 truncate text-sm">{file.name}</span>
                      <button
                        type="button"
                        onClick={() => update({ version: { content_files: v.content_files.filter((_, idx) => idx !== i) } })}
                        className="-my-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label={`Retirer ${file.name}`}
                      >
                        <X className="h-5 w-5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 w-full"
                    onClick={() => pickDriveFile((file) => update({ version: { content_files: [...v.content_files, file] } }))}
                  >
                    <Plus className="mr-1.5 h-4 w-4 text-[#4285F4]" aria-hidden="true" />
                    Ajouter un fichier Drive
                  </Button>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="version-text">Texte / légende</Label>
                  <Textarea
                    id="version-text"
                    value={v.content_text}
                    onChange={(e) => update({ version: { content_text: e.target.value } })}
                    placeholder="Texte de la publication…"
                    rows={3}
                    className="text-base"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="version-music">Musique</Label>
                  <div className="relative">
                    <Music className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <Input
                      id="version-music"
                      value={v.music}
                      onChange={(e) => update({ version: { music: e.target.value } })}
                      placeholder="Artiste — Titre"
                      enterKeyHint="next"
                      className={cn(FIELD, 'pl-9')}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="version-tags">Tags</Label>
                  <Input
                    id="version-tags"
                    value={v.tags}
                    onChange={(e) => update({ version: { tags: e.target.value } })}
                    placeholder="rock, live, studio, …"
                    enterKeyHint="next"
                    className={FIELD}
                  />
                </div>
              </>
            )}

            {template !== 'date' && !isSocial(template) && (
              <div className="space-y-2">
                <p className="text-sm font-medium">Fichier Google Drive (optionnel)</p>
                {v.drive_file ? (
                  <div className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
                    <HardDrive className="h-4 w-4 shrink-0 text-[#4285F4]" aria-hidden="true" />
                    <span className="flex-1 truncate text-sm">{v.drive_file.name}</span>
                    <button
                      type="button"
                      onClick={() => update({ version: { drive_file: null } })}
                      className="-my-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={`Retirer ${v.drive_file.name}`}
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 w-full"
                    onClick={() => pickDriveFile((file) => update({ version: { drive_file: file } }))}
                  >
                    <HardDrive className="mr-2 h-4 w-4 text-[#4285F4]" aria-hidden="true" />
                    Sélectionner depuis Google Drive
                  </Button>
                )}
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="version-description">Description de la version (optionnel)</Label>
              <Textarea
                id="version-description"
                value={v.description}
                onChange={(e) => update({ version: { description: e.target.value } })}
                placeholder="Notes, détails sur cette version…"
                rows={2}
                className="text-base"
              />
            </div>
          </section>
        )}

        <div className="space-y-2">
          <Label htmlFor="decision-deadline">Échéance (optionnel)</Label>
          <Input
            id="decision-deadline"
            type="datetime-local"
            value={draft.deadline}
            onChange={(e) => update({ deadline: e.target.value })}
            aria-invalid={deadlinePast || undefined}
            aria-describedby="decision-deadline-help"
            className={FIELD}
            data-testid="decision-new-deadline"
          />
          <p
            id="decision-deadline-help"
            className={cn('text-xs', deadlinePast ? 'text-destructive' : 'text-muted-foreground')}
          >
            {deadlinePast
              ? 'Cette échéance est passée.'
              : draft.deadline
                ? 'Heure de Paris. Le vote se clôt automatiquement à cette échéance.'
                : 'Sans échéance, la décision est clôturée à la main par son auteur ou un admin.'}
          </p>
        </div>

        <section className="rounded-lg border border-border">
          <h2>
            <button
              type="button"
              aria-expanded={optionsOpen}
              aria-controls="decision-vote-options"
              onClick={() => setOptionsOpen((o) => !o)}
              className="flex min-h-11 w-full items-center justify-between rounded-lg px-4 text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Options de vote
              <ChevronDown
                className={cn('h-4 w-4 text-muted-foreground transition-transform', optionsOpen && 'rotate-180')}
                aria-hidden="true"
              />
            </button>
          </h2>
          <div id="decision-vote-options" hidden={!optionsOpen} className="divide-y divide-border border-t border-border px-4">
            {/* Le système se choisit dans les cartes « Comment décider ? » (lot 3). */}
            {/* Emplacement du choix Nominatif / Anonyme (lot 5) : simple texte au lot 2. */}
            <div className="flex min-h-11 items-center justify-between gap-2 text-sm" data-testid="decision-new-privacy">
              <span>Confidentialité</span>
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <Users className="h-4 w-4" aria-hidden="true" />
                Nominatif
              </span>
            </div>
          </div>
        </section>
      </main>

      <footer className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-background px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 md:static md:border-t-0 md:bg-transparent">
        <div className="mx-auto max-w-2xl space-y-2 md:flex md:flex-col md:items-end">
          {blocker && !publishError && (
            <p id="decision-publish-help" className="text-xs text-muted-foreground" data-testid="decision-publish-help">
              {blocker}
            </p>
          )}
          {publishError && (
            <p role="alert" className="text-sm text-destructive" data-testid="decision-publish-error">
              {publishError}
            </p>
          )}
          <Button
            className="min-h-11 w-full md:w-auto"
            onClick={() => void publish()}
            disabled={!!blocker || isSubmitting}
            aria-describedby={blocker ? 'decision-publish-help' : undefined}
            data-testid="decision-publish"
          >
            {isSubmitting ? 'Publication…' : publishError ? 'Réessayer' : 'Publier'}
          </Button>
        </div>
      </footer>

      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title="Effacer ce brouillon ?"
        description="Tout ce que tu as saisi sera perdu."
        confirmLabel="Effacer"
        cancelLabel="Garder"
        destructive
        onConfirm={() => {
          reset()
          setPublishError(null)
          headingRef.current?.focus()
        }}
      />
    </div>
  )
}
