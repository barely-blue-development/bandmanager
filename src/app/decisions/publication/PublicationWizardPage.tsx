import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { History, Loader2, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useAuth } from '@/contexts/AuthContext'
import { toast } from '@/hooks/use-toast'
import { useGoogleDrivePicker } from '@/hooks/useGoogleDrivePicker'
import { usePublicationDraft } from '@/hooks/usePublicationDraft'
import { checkDriveFiles } from '@/lib/drive-media'
import { getDecision } from '@/lib/decisions'
import { MESSAGE_RESEAU, messageErreurDecision } from '@/lib/decision-errors'
import { parisInputToIso } from '@/lib/paris-time'
import { emptyPublicationDraft, publicationDraftKey, type PublicationDraft } from '@/lib/publication-draft'
import {
  contentFromElements,
  getPublicationState,
  listPublicationElements,
  mediaTypeFromMime,
  publicationSendIssue,
  publicationStepError,
  reelError,
  refreshDriveRevisions,
  savePublication,
  submitPublication,
  type PublicationContentDraft,
  type PublicationMediaDraft,
} from '@/lib/publications'
import { ConfirmDialog } from '../ConfirmDialog'
import { formatDeadline } from '../decision-ui'
import { DraftIndicator, MESSAGE_HORS_LIGNE } from '../new/DraftIndicator'
import { DateStep } from './DateStep'
import { MediaStep } from './MediaStep'
import { TextStep } from './TextStep'
import { noRevisionWarning } from './publication-ui'

const STEP_TITLES = { 1: 'Médias et format', 2: 'Texte', 3: 'Date et envoi' } as const

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false

/** Toast d'envoi plus long quand il porte un avertissement à lire (BAR-465). */
export const SENT_WARNING_TOAST_MS = 10000

/** Vérifie le partage des médias pas encore vérifiés (drive-media/check, BAR-211). */
async function withSharing(media: PublicationMediaDraft[]): Promise<PublicationMediaDraft[]> {
  const ids = media
    .filter((m) => m.drive_file_id && m.shared === undefined)
    .map((m) => m.drive_file_id as string)
  if (ids.length === 0) return media
  try {
    const results = await checkDriveFiles(ids)
    const byId = new Map(results.map((r) => [r.id, r.status]))
    return media.map((m) => {
      const status = m.drive_file_id ? byId.get(m.drive_file_id) : undefined
      if (!status || status === 'indisponible') return m
      return { ...m, shared: status === 'ok' || status === 'traitement_en_cours' }
    })
  } catch {
    // Service indisponible : on ne bloque pas, la vérification sera refaite.
    return media
  }
}

/**
 * Assistant de publication en 3 écrans plein écran (BAR-214 ; parcours Zoé BAR-209 §1,
 * maquettes Susan BAR-210). Brouillon sur le téléphone à chaque saisie et copie serveur
 * (save_publication) à chaque « Suivant ». `/decisions/:id/publication` = nouvelle
 * version préremplie d'une publication existante.
 */
export function PublicationWizardPage() {
  const { id: revisionOf } = useParams<{ id: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const { user } = useAuth()
  const initialTitle = (location.state as { title?: string } | null)?.title ?? ''
  const mode = revisionOf ? 'revision' : 'new'
  const key = user ? publicationDraftKey(user.id, revisionOf ?? 'new') : null

  const { draft, latest, updateContent, updateMeta, status, resumedAt, retrySave, reset, discard, flush } =
    usePublicationDraft(key, () => ({
      ...emptyPublicationDraft(initialTitle),
      decisionId: revisionOf ?? null,
    }))
  const { openPicker } = useGoogleDrivePicker()

  const [preparing, setPreparing] = useState(mode === 'revision' && !resumedAt)
  const [busy, setBusy] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [offlineSaved, setOfflineSaved] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [versionBase, setVersionBase] = useState<number | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  const { content, step } = draft
  // Étape 3 : toute erreur qui bloque l'envoi, y compris celle d'une étape précédente (BAR-276).
  const sendIssue = step === 3 ? publicationSendIssue(content) : null
  const stepError = step === 3 ? (sendIssue?.message ?? null) : publicationStepError(content, step)

  // Nouvelle version : préremplie avec la dernière version envoyée (sauf brouillon repris).
  useEffect(() => {
    if (mode !== 'revision' || !revisionOf) return
    let cancelled = false
    void (async () => {
      try {
        const [decision, state, elements] = await Promise.all([
          getDecision(revisionOf),
          getPublicationState(revisionOf),
          listPublicationElements(revisionOf),
        ])
        if (cancelled) return
        setVersionBase(state?.version_number ?? null)
        if (!resumedAt && decision) {
          const base = state?.draft_version_id ?? state?.version_id
          const prefilled = contentFromElements(
            decision.title,
            elements.filter((e) => e.version_id === base)
          )
          updateContent(prefilled)
        }
      } catch (e) {
        if (!cancelled) setServerError(messageErreurDecision(e))
      } finally {
        if (!cancelled) setPreparing(false)
      }
    })()
    return () => {
      cancelled = true
    }
    // Une seule fois, à l'ouverture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Reporte le résultat d'une vérification sur la liste *actuelle* (elle a pu changer entre-temps). */
  const checkSharing = useCallback(
    async (media: PublicationMediaDraft[]) => {
      const checked = await withSharing(media)
      const shared = new Map(
        checked
          .filter((m) => m.drive_file_id && m.shared !== undefined)
          .map((m) => [m.drive_file_id, m.shared])
      )
      if (shared.size === 0) return
      const currentMedia = latest.current.content.media
      if (
        !currentMedia.some(
          (m) => m.drive_file_id && shared.has(m.drive_file_id) && m.shared !== shared.get(m.drive_file_id)
        )
      )
        return
      updateContent({
        media: currentMedia.map((m) =>
          m.drive_file_id && shared.has(m.drive_file_id) ? { ...m, shared: shared.get(m.drive_file_id) } : m
        ),
      })
    },
    [latest, updateContent]
  )

  // Médias repris d'un brouillon ou d'une version : on revérifie leur partage.
  useEffect(() => {
    if (preparing) return
    void checkSharing(latest.current.content.media.map((m) => ({ ...m, shared: undefined })))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preparing])

  useEffect(() => {
    headingRef.current?.focus()
  }, [step])

  useEffect(() => {
    const root = document.documentElement
    const previous = root.style.scrollPaddingBottom
    root.style.scrollPaddingBottom = '8rem'
    return () => {
      root.style.scrollPaddingBottom = previous
    }
  }, [])

  const close = () => {
    flush()
    toast({ title: 'Brouillon gardé', description: 'Tu le retrouveras en rouvrant l’assistant.' })
    navigate(revisionOf ? `/decisions/${revisionOf}` : '/decisions')
  }

  const addMedia = () =>
    openPicker((file) => {
      const current = latest.current.content.media
      if (current.some((m) => m.drive_file_id === file.id)) {
        toast({ title: 'Déjà ajouté', description: 'Ce fichier est déjà dans la publication.' })
        return
      }
      const added: PublicationMediaDraft = {
        drive_file_id: file.id,
        name: file.name,
        mime_type: file.mimeType,
        media_type: mediaTypeFromMime(file.mimeType),
      }
      updateContent({ media: [...current, added] })
      void checkSharing([added])
    })

  /** Copie serveur du brouillon. Hors ligne : le brouillon reste sur le téléphone. */
  const saveOnServer = useCallback(async (): Promise<PublicationDraft | null> => {
    const d = latest.current
    if (isOffline()) {
      setOfflineSaved(true)
      return null
    }
    const saved = await savePublication({
      decisionId: d.decisionId,
      clientRequestId: d.clientRequestId,
      content: d.content,
    })
    setOfflineSaved(false)
    const next = { ...latest.current, decisionId: saved.decision_id, versionId: saved.version_id }
    updateMeta({ decisionId: saved.decision_id, versionId: saved.version_id })
    return next
  }, [latest, updateMeta])

  const goTo = async (next: 1 | 2 | 3) => {
    setServerError(null)
    if (next > step) {
      if (stepError) return
      setBusy(true)
      try {
        await saveOnServer()
      } catch (e) {
        const message = messageErreurDecision(e)
        // Un refus du serveur (contenu invalide) bloque ; un échec réseau non.
        if (message !== MESSAGE_RESEAU) {
          setServerError(message)
          setBusy(false)
          return
        }
        setOfflineSaved(true)
      }
      setBusy(false)
    }
    updateMeta({ step: next })
    flush()
  }

  const send = async () => {
    if (stepError || busy) return
    setServerError(null)
    if (isOffline()) {
      setServerError(MESSAGE_HORS_LIGNE)
      return
    }
    setBusy(true)
    try {
      // BAR-465 : médias relus juste avant l'envoi, et avant l'enregistrement, qui recrée les
      // éléments du brouillon avec la révision que la base connaît. Au mieux, sans bloquer.
      const media = latest.current.content.media
      const noRevision = await refreshDriveRevisions(
        media.flatMap((m) => (m.drive_file_id ? [m.drive_file_id] : []))
      )
      const saved = await saveOnServer()
      const d = saved ?? latest.current
      if (!d.decisionId || !d.versionId) throw new Error('save_publication: réponse incomplète')
      await submitPublication({
        decisionId: d.decisionId,
        versionId: d.versionId,
        deadlineIso: d.content.deadline ? parisInputToIso(d.content.deadline) : null,
      })
      discard()
      const sent = 'Les membres peuvent valider chaque élément.'
      const names = media
        .filter((m) => m.drive_file_id && noRevision.includes(m.drive_file_id))
        .map((m) => m.name)
      toast(
        names.length > 0
          ? {
              title: 'Envoyé au groupe',
              description: `${sent} ${noRevisionWarning(names)}`,
              duration: SENT_WARNING_TOAST_MS,
            }
          : { title: 'Envoyé au groupe', description: sent }
      )
      navigate(`/decisions/${d.decisionId}`, { replace: true })
    } catch (e) {
      const message = messageErreurDecision(e)
      setServerError(message === MESSAGE_RESEAU ? MESSAGE_HORS_LIGNE : message)
      setBusy(false)
    }
  }

  const onChange = (patch: Partial<PublicationContentDraft>) => {
    setServerError(null)
    updateContent(patch)
  }

  // L'erreur d'étape ne s'affiche qu'une fois l'étape entamée (pas sur un écran vide).
  const started = step > 1 || content.media.length > 0
  const sendError = step === 3 ? serverError : null
  // Étape 1 : l'erreur Reel est déjà affichée sous le sélecteur de format.
  const inlineError = step === 1 && stepError !== null && stepError === reelError(content)
  const error = step === 3 ? null : (serverError ?? (started && !inlineError ? stepError : null))
  // Étape 3 : affichée dans la barre fixe, au-dessus des boutons (visible sans défiler).
  const footerIssue = sendError ? null : sendIssue

  return (
    <div
      className="min-h-dvh bg-background text-foreground"
      data-testid="publication-wizard"
      data-step={step}
      data-mode={mode}
    >
      <header className="sticky top-0 z-10 border-b border-border bg-background/95 backdrop-blur">
        <div className="flex h-14 items-center gap-1 px-2">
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
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="min-w-0 flex-1 truncate text-base font-semibold focus:outline-none"
          >
            {mode === 'revision'
              ? `Nouvelle version${versionBase ? ` (v${versionBase + 1})` : ''}`
              : 'Valider un contenu'}
            <span
              className="block text-xs font-normal text-muted-foreground"
              data-testid="publication-wizard-progress"
            >
              Étape {step} sur 3 — {STEP_TITLES[step]}
            </span>
          </h1>
          {offlineSaved && status !== 'error' ? (
            <span
              className="shrink-0 text-xs text-muted-foreground"
              data-testid="decision-draft-status"
              aria-live="polite"
            >
              Hors ligne · sur le téléphone
            </span>
          ) : (
            <DraftIndicator status={status} onRetry={retrySave} />
          )}
        </div>
        <div className="h-1 bg-muted" aria-hidden="true">
          <div className="h-1 bg-primary transition-all" style={{ width: `${(step / 3) * 100}%` }} />
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-6 px-4 pb-40 pt-4">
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
            <Button
              variant="link"
              className="min-h-11 px-2"
              onClick={() => setConfirmReset(true)}
              data-testid="decision-draft-reset"
            >
              Recommencer à zéro
            </Button>
          </div>
        )}

        {preparing ? (
          <div
            className="flex justify-center py-12"
            role="status"
            aria-label="Préparation de la nouvelle version"
          >
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
          </div>
        ) : step === 1 ? (
          <div data-testid="publication-wizard-step-1">
            <MediaStep content={content} onChange={onChange} onAddMedia={addMedia} />
          </div>
        ) : step === 2 ? (
          <div data-testid="publication-wizard-step-2">
            <TextStep content={content} onChange={onChange} />
          </div>
        ) : (
          <div data-testid="publication-wizard-step-3">
            <DateStep content={content} onChange={onChange} />
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="text-sm text-red-700 dark:text-red-400"
            data-testid="publication-wizard-error"
          >
            {error}
          </p>
        )}
      </main>

      <footer className="fixed inset-x-0 bottom-0 border-t border-border bg-background/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        {sendError && (
          <p
            role="alert"
            className="mx-auto mb-2 max-w-2xl text-sm text-red-700 dark:text-red-400"
            data-testid="decision-publish-error"
          >
            {sendError}
          </p>
        )}
        <div aria-live="polite" className="mx-auto max-w-2xl">
          {footerIssue && (
            <div
              className="mb-2 flex flex-wrap items-center gap-x-2 text-sm text-red-700 dark:text-red-400"
              data-testid="publication-send-blocked"
              data-step={footerIssue.step}
            >
              <span className="min-w-0 flex-1">{footerIssue.message}</span>
              {footerIssue.step < 3 && (
                <Button
                  variant="link"
                  className="min-h-11 shrink-0 px-2"
                  onClick={() => void goTo(footerIssue.step)}
                  disabled={busy}
                  data-testid="publication-send-blocked-fix"
                >
                  Corriger à l’étape {footerIssue.step}
                </Button>
              )}
            </div>
          )}
        </div>
        <div className="mx-auto flex max-w-2xl gap-2">
          {step > 1 && (
            <Button
              variant="outline"
              className="min-h-12"
              onClick={() => void goTo((step - 1) as 1 | 2)}
              disabled={busy}
              data-testid="publication-wizard-back"
            >
              Retour
            </Button>
          )}
          {step < 3 ? (
            <Button
              className="min-h-12 flex-1"
              onClick={() => void goTo((step + 1) as 2 | 3)}
              disabled={!!stepError || busy || preparing}
              data-testid="publication-wizard-next"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Suivant
            </Button>
          ) : (
            <Button
              className="min-h-12 flex-1"
              onClick={() => void send()}
              disabled={!!stepError || busy}
              data-testid="decision-publish"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Envoyer au groupe pour validation
            </Button>
          )}
        </div>
      </footer>

      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title="Recommencer à zéro ?"
        description="Le brouillon enregistré sur ce téléphone sera effacé."
        confirmLabel="Recommencer"
        destructive
        onConfirm={() => {
          setConfirmReset(false)
          if (revisionOf) {
            // Nouvelle version : on repart de la dernière version envoyée.
            discard()
            window.location.reload()
            return
          }
          reset(emptyPublicationDraft())
        }}
      />
    </div>
  )
}
