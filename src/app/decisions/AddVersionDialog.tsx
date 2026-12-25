import { useEffect, useRef, useState } from 'react'
import { HardDrive, Music, Plus, RotateCcw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useGoogleDrivePicker, type DriveFile } from '@/hooks/useGoogleDrivePicker'
import { TEMPLATE_CONFIG, type DecisionTemplateType } from '@/lib/decisions'
import type { DraftDateOption } from '@/lib/decision-draft'
import {
  isPreferenceSystem,
  MIN_OPTIONS,
  minOptions,
  parisDateParts,
  parisDateToIso,
  type BallotSystem,
  type DecisionOption,
  type DecisionOptionDraft,
} from '@/lib/decision-systems'
import { ConfirmDialog } from './ConfirmDialog'
import { DatesEditor, OptionsEditor } from './new/OptionsEditor'

export interface VersionDraft {
  title: string
  description: string
  media_url: string
  google_drive_url: string
  date_option: string
  drive_file_id: string
  drive_file_name: string
  drive_mime_type: string
  publication_date: string
  content_files: DriveFile[]
  content_text: string
  music: string
  tags: string
  /** Systèmes à options (lots 3 et 6) : dates ou options de la nouvelle version. */
  options?: DecisionOptionDraft[]
}

interface Props {
  open: boolean
  onOpenChange: (v: boolean) => void
  /** NULL pour une décision créée par sujet seul (BAR-198) : champs génériques. */
  templateType: DecisionTemplateType | null
  versionNumber: number
  onSubmit: (draft: VersionDraft) => Promise<void>
  isSubmitting: boolean
  /**
   * Votes déjà exprimés sur la version en cours : ils seront remis à zéro (BAR-141). `null` :
   * nombre inconnu (participation illisible, BAR-940) ; on prévient quand même, sans chiffre.
   */
  currentVotes?: number | null
  /**
   * Système à options de la décision (lot 3, ou Mentions, Classer, Élimination du lot 6), ou
   * null pour Pour / Contre.
   */
  optionSystem?: BallotSystem | null
  /** Options de la version en cours : point de départ de la nouvelle version. */
  currentOptions?: readonly DecisionOption[]
}

function toDates(options: readonly DecisionOption[]): DraftDateOption[] {
  const dates = options.filter((o) => o.date_at).map((o) => parisDateParts(o.date_at))
  while (dates.length < MIN_OPTIONS) dates.push({ date: '', time: '' })
  return dates
}

/** Libellés de départ, complétés de lignes vides jusqu'au minimum du système (3 au lot 6). */
function toLabels(options: readonly DecisionOption[], min: number): string[] {
  const labels = options.map((o) => o.label ?? '').filter(Boolean)
  while (labels.length < min) labels.push('')
  return labels
}

function votesLabel(n: number): string {
  return `${n} vote${n > 1 ? 's' : ''}`
}

/**
 * Nombre de votes inconnu (participation illisible) : on reste prudent, sans chiffre et sans
 * affirmer qu'il y a des votes (BAR-941, suite de BAR-940).
 */
const MAYBE_VOTES = 'Des votes ont peut-être déjà été enregistrés'

/** Phrase de l'encart : chiffrée si l'on connaît le nombre de votants (parcours Zoé §3). */
function revoteLine(currentVotes: number | null): string {
  if (currentVotes === null) return `${MAYBE_VOTES} : ceux qui ont voté devront revoter.`
  return currentVotes > 1 ? `Les ${currentVotes} membres qui ont voté devront revoter.` : 'Le membre qui a voté devra revoter.'
}

/** Texte de la confirmation : sans chiffre si le nombre est inconnu, au singulier pour un seul vote. */
function resetDescription(currentVotes: number | null, versionNumber: number): string {
  const erased =
    currentVotes === null
      ? `${MAYBE_VOTES} : ils seront effacés.`
      : currentVotes > 1
        ? `Les ${currentVotes} votes déjà exprimés seront effacés.`
        : 'Le vote déjà exprimé sera effacé.'
  return `${erased} Chacun devra revoter sur la version ${versionNumber}.`
}

const isSocial = (t: DecisionTemplateType | null) => t === 'story' || t === 'post' || t === 'reel'

export function AddVersionDialog({
  open,
  onOpenChange,
  templateType,
  versionNumber,
  onSubmit,
  isSubmitting,
  currentVotes = 0,
  optionSystem = null,
  currentOptions = [],
}: Props) {
  const [confirmReset, setConfirmReset] = useState(false)
  // Nombre inconnu : avant une remise à zéro, mieux vaut prévenir pour rien que se taire (BAR-940).
  const mayResetVotes = currentVotes === null || currentVotes > 0
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [mediaUrl, setMediaUrl] = useState('')
  const [driveUrl, setDriveUrl] = useState('')
  const [date, setDate] = useState('')
  const [driveFile, setDriveFile] = useState<DriveFile | null>(null)
  const [publicationDate, setPublicationDate] = useState('')
  const [contentFiles, setContentFiles] = useState<DriveFile[]>([])
  const [contentText, setContentText] = useState('')
  const [music, setMusic] = useState('')
  const [tags, setTags] = useState('')
  const [dates, setDates] = useState<DraftDateOption[]>(() => toDates(currentOptions))
  const min = minOptions(optionSystem)
  const [labels, setLabels] = useState<string[]>(() => toLabels(currentOptions, min))

  // À chaque ouverture, on repart des dates / options de la version en cours (départage, BAR-163).
  useEffect(() => {
    if (!open) return
    setDates(toDates(currentOptions))
    setLabels(toLabels(currentOptions, min))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seulement à l'ouverture
  }, [open])

  const optionDrafts: DecisionOptionDraft[] =
    optionSystem === 'availability'
      ? dates
          .map((d) => parisDateToIso(d.date, d.time))
          .filter((iso): iso is string => iso !== null)
          .map((date_at) => ({ date_at }))
      : optionSystem
        ? labels.map((l) => l.trim()).filter(Boolean).map((label) => ({ label }))
        : []
  // Lot 6 (B4) : 3 options au moins ; la base refuse aussi (`decision_options_bounds`).
  const missingOptions = !!optionSystem && optionDrafts.length < min

  const { openPicker } = useGoogleDrivePicker()
  const pickerActiveRef = useRef(false)
  const [dialogModal, setDialogModal] = useState(true)

  const reset = () => {
    setTitle('')
    setDescription('')
    setMediaUrl('')
    setDriveUrl('')
    setDate('')
    setDriveFile(null)
    setPublicationDate('')
    setContentFiles([])
    setContentText('')
    setMusic('')
    setTags('')
  }

  const handleOpenChange = (v: boolean) => {
    if (!v && pickerActiveRef.current) return
    if (!v) reset()
    onOpenChange(v)
  }

  const openFilePicker = (onPick: (file: DriveFile) => void) => {
    pickerActiveRef.current = true
    setDialogModal(false)
    openPicker(
      (file) => {
        onPick(file)
        pickerActiveRef.current = false
        setDialogModal(true)
      },
      () => {
        pickerActiveRef.current = false
        setDialogModal(true)
      },
    )
  }

  const handlePickerClick = () => openFilePicker((file) => setDriveFile(file))
  const addContentFile = () => openFilePicker((file) => setContentFiles((prev) => [...prev, file]))
  const removeContentFile = (i: number) => setContentFiles((prev) => prev.filter((_, idx) => idx !== i))

  // Des votes existent : confirmation chiffrée avant de les remettre à zéro (parcours Zoé §3).
  const requestSubmit = () => {
    if (mayResetVotes) setConfirmReset(true)
    else void handleSubmit()
  }

  const handleSubmit = async () => {
    await onSubmit({
      title: title.trim(),
      description: description.trim(),
      media_url: mediaUrl.trim(),
      google_drive_url: driveUrl.trim(),
      date_option: date,
      drive_file_id: driveFile?.id ?? '',
      drive_file_name: driveFile?.name ?? '',
      drive_mime_type: driveFile?.mimeType ?? '',
      publication_date: publicationDate,
      content_files: contentFiles,
      content_text: contentText.trim(),
      music: music.trim(),
      tags: tags.trim(),
      ...(optionSystem ? { options: optionDrafts } : {}),
    })
    reset()
  }

  return (
    <Dialog open={open} modal={dialogModal} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg border-border bg-background">
        <DialogHeader>
          <DialogTitle>
            Ajouter une version — V{versionNumber}
            {templateType && ` (${TEMPLATE_CONFIG[templateType].label})`}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {mayResetVotes && (
            <div
              role="status"
              data-testid="version-votes-reset-warning"
              className="flex gap-2 rounded-lg border border-amber-600/40 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
            >
              <RotateCcw className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p>
                Publier une nouvelle version <strong>remet tous les votes à zéro</strong>. {revoteLine(currentVotes)}
              </p>
            </div>
          )}
          <div className="space-y-2">
            <Label>Titre de la version (optionnel)</Label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={`Version ${versionNumber}`}
              className="border-border bg-muted"
            />
          </div>

          {templateType === 'google_drive' && (
            <div className="space-y-2">
              <Label>URL Google Drive</Label>
              <Input
                value={driveUrl}
                onChange={(e) => setDriveUrl(e.target.value)}
                placeholder="https://drive.google.com/…"
                className="border-border bg-muted"
              />
            </div>
          )}

          {optionSystem === 'availability' && <DatesEditor dates={dates} onChange={setDates} />}
          {(optionSystem === 'choice' || optionSystem === 'rating' || isPreferenceSystem(optionSystem)) && (
            <OptionsEditor options={labels} onChange={setLabels} system={optionSystem} />
          )}

          {templateType === 'date' && optionSystem !== 'availability' && (
            <div className="space-y-2">
              <Label>Date proposée</Label>
              <Input
                type="datetime-local"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="border-border bg-muted"
              />
            </div>
          )}

          {/* Social-specific fields (story / post / reel) */}
          {isSocial(templateType) && (
            <>
              <div className="space-y-2">
                <Label>Date de publication</Label>
                <Input
                  type="datetime-local"
                  value={publicationDate}
                  onChange={(e) => setPublicationDate(e.target.value)}
                  className="border-border bg-muted"
                />
              </div>

              <div className="space-y-2">
                <Label>Liste de contenus</Label>
                {contentFiles.map((file, i) => (
                  <div key={i} className="flex items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2">
                    <HardDrive className="h-4 w-4 shrink-0 text-[#4285F4]" />
                    <span className="flex-1 truncate text-sm text-foreground">{file.name}</span>
                    <button
                      type="button"
                      onClick={() => removeContentFile(i)}
                      className="-my-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={`Retirer ${file.name}`}
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full border-border bg-muted hover:bg-accent"
                  onClick={addContentFile}
                >
                  <Plus className="h-3.5 w-3.5 text-[#4285F4]" />
                  Ajouter un fichier Drive
                </Button>
              </div>

              <div className="space-y-2">
                <Label>Texte / légende</Label>
                <Textarea
                  value={contentText}
                  onChange={(e) => setContentText(e.target.value)}
                  placeholder="Texte de la publication…"
                  rows={3}
                  className="border-border bg-muted"
                />
              </div>

              <div className="space-y-2">
                <Label>Musique</Label>
                <div className="relative">
                  <Music className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={music}
                    onChange={(e) => setMusic(e.target.value)}
                    placeholder="Artiste — Titre"
                    className="border-border bg-muted pl-9"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label>Tags</Label>
                <Input
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder="rock, live, studio, …"
                  className="border-border bg-muted"
                />
              </div>
            </>
          )}

          {!isSocial(templateType) && (
          <div className="space-y-2">
            <Label>Fichier Google Drive (optionnel)</Label>
            {driveFile ? (
              <div className="flex items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2">
                <HardDrive className="h-4 w-4 shrink-0 text-[#4285F4]" />
                <span className="flex-1 truncate text-sm text-foreground">{driveFile.name}</span>
                <button
                  type="button"
                  onClick={() => setDriveFile(null)}
                  className="-my-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={`Retirer ${driveFile.name}`}
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                className="w-full border-border bg-muted hover:bg-accent"
                onClick={handlePickerClick}
              >
                <HardDrive className="h-4 w-4 text-[#4285F4]" />
                Sélectionner depuis Google Drive
              </Button>
            )}
          </div>
          )}

          <div className="space-y-2">
            <Label>Description / notes (optionnel)</Label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Notes sur cette version…"
              rows={3}
              className="border-border bg-muted"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => handleOpenChange(false)}>
              Annuler
            </Button>
            <Button onClick={requestSubmit} disabled={isSubmitting || missingOptions} aria-busy={isSubmitting || undefined}>
              {isSubmitting ? 'Publication…' : `Publier la version ${versionNumber}`}
            </Button>
          </div>
        </div>
      </DialogContent>
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title={currentVotes === null ? 'Remettre les votes à zéro ?' : `Remettre ${votesLabel(currentVotes)} à zéro ?`}
        description={resetDescription(currentVotes, versionNumber)}
        confirmLabel="Publier et remettre à zéro"
        onConfirm={() => void handleSubmit()}
      />
    </Dialog>
  )
}
