import { useRef, useState } from 'react'
import { Calendar, Film, FileText, HardDrive, Image, Music, Plus, Smartphone, ToggleLeft, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useGoogleDrivePicker, type DriveFile } from '@/hooks/useGoogleDrivePicker'
import {
  TEMPLATE_CONFIG,
  type DecisionTemplateType,
  type DecisionVersion,
  type Decision,
} from '@/lib/decisions'

const TEMPLATE_ICONS: Record<DecisionTemplateType, React.ElementType> = {
  story:        Smartphone,
  post:         Image,
  reel:         Film,
  date:         Calendar,
  binary:       ToggleLeft,
  google_drive: FileText,
}

const TEMPLATES = Object.entries(TEMPLATE_CONFIG) as [DecisionTemplateType, (typeof TEMPLATE_CONFIG)[DecisionTemplateType]][]

const isSocial = (t: DecisionTemplateType) => t === 'story' || t === 'post' || t === 'reel'

export interface DecisionDraft {
  title: string
  description: string
  template_type: DecisionTemplateType
  deadline: string
  version: {
    title: string
    description: string
    media_url: string
    google_drive_url: string
    date_option: string
    drive_file_id: string
    drive_file_name: string
    drive_mime_type: string
    publication_date: string
    content_urls: { url: string; type: 'photo' | 'video' }[]
    content_text: string
    music: string
    tags: string
  }
}

interface Props {
  open: boolean
  onOpenChange: (v: boolean) => void
  onSubmit: (draft: DecisionDraft) => Promise<void>
  isSubmitting: boolean
}

export function CreateDecisionDialog({ open, onOpenChange, onSubmit, isSubmitting }: Props) {
  const [step, setStep] = useState<1 | 2>(1)
  const [template, setTemplate] = useState<DecisionTemplateType | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [deadline, setDeadline] = useState('')
  const [vTitle, setVTitle] = useState('')
  const [vDescription, setVDescription] = useState('')
  const [vMediaUrl, setVMediaUrl] = useState('')
  const [vDriveUrl, setVDriveUrl] = useState('')
  const [vDate, setVDate] = useState('')
  const [driveFile, setDriveFile] = useState<DriveFile | null>(null)
  const [vPublicationDate, setVPublicationDate] = useState('')
  const [vContentUrls, setVContentUrls] = useState<{ url: string; type: 'photo' | 'video' }[]>([])
  const [vContentText, setVContentText] = useState('')
  const [vMusic, setVMusic] = useState('')
  const [vTags, setVTags] = useState('')

  const { openPicker } = useGoogleDrivePicker()
  const pickerActiveRef = useRef(false)
  const [dialogModal, setDialogModal] = useState(true)

  const reset = () => {
    setStep(1)
    setTemplate(null)
    setTitle('')
    setDescription('')
    setDeadline('')
    setVTitle('')
    setVDescription('')
    setVMediaUrl('')
    setVDriveUrl('')
    setVDate('')
    setDriveFile(null)
    setVPublicationDate('')
    setVContentUrls([])
    setVContentText('')
    setVMusic('')
    setVTags('')
  }

  const handleOpenChange = (v: boolean) => {
    if (!v && pickerActiveRef.current) return // keep state while picker is open
    if (!v) reset()
    onOpenChange(v)
  }

  const handlePickerClick = () => {
    pickerActiveRef.current = true
    setDialogModal(false)
    openPicker(
      (file) => {
        setDriveFile(file)
        pickerActiveRef.current = false
        setDialogModal(true)
      },
      () => {
        pickerActiveRef.current = false
        setDialogModal(true)
      },
    )
  }

  const addContentUrl = () => setVContentUrls((prev) => [...prev, { url: '', type: 'photo' }])
  const updateContentUrl = (i: number, field: 'url' | 'type', value: string) => {
    setVContentUrls((prev) => prev.map((item, idx) => idx === i ? { ...item, [field]: value } : item))
  }
  const removeContentUrl = (i: number) => setVContentUrls((prev) => prev.filter((_, idx) => idx !== i))

  const handleSubmit = async () => {
    if (!template || !title.trim()) return
    await onSubmit({
      title: title.trim(),
      description: description.trim(),
      template_type: template,
      deadline,
      version: {
        title: vTitle.trim(),
        description: vDescription.trim(),
        media_url: vMediaUrl.trim(),
        google_drive_url: vDriveUrl.trim(),
        date_option: vDate,
        drive_file_id: driveFile?.id ?? '',
        drive_file_name: driveFile?.name ?? '',
        drive_mime_type: driveFile?.mimeType ?? '',
        publication_date: vPublicationDate,
        content_urls: vContentUrls.filter((c) => c.url.trim()),
        content_text: vContentText.trim(),
        music: vMusic.trim(),
        tags: vTags.trim(),
      },
    })
    reset()
  }

  return (
    <Dialog open={open} modal={dialogModal} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg border-zinc-800 bg-zinc-950">
        <DialogHeader>
          <DialogTitle>
            {step === 1 ? 'Nouvelle décision — Choisir un template' : 'Nouvelle décision — Détails'}
          </DialogTitle>
        </DialogHeader>

        {step === 1 && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              {TEMPLATES.map(([type, config]) => {
                const Icon = TEMPLATE_ICONS[type]
                return (
                  <button
                    key={type}
                    onClick={() => setTemplate(type)}
                    className={cn(
                      'flex flex-col items-start gap-2 rounded-xl border p-4 text-left transition-all',
                      template === type
                        ? 'border-primary bg-primary/10'
                        : 'border-zinc-800 bg-zinc-900/50 hover:border-zinc-600 hover:bg-zinc-900'
                    )}
                  >
                    <div className={cn('flex h-8 w-8 items-center justify-center rounded-lg text-white', config.color)}>
                      <Icon className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold">{config.label}</p>
                      <p className="text-xs text-zinc-400">{config.description}</p>
                    </div>
                  </button>
                )
              })}
            </div>
            <div className="flex justify-end">
              <Button disabled={!template} onClick={() => setStep(2)}>
                Suivant
              </Button>
            </div>
          </div>
        )}

        {step === 2 && template && (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Titre *</Label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex : Valider la story du 15 mai"
                className="border-zinc-800 bg-zinc-900/50"
              />
            </div>

            <div className="space-y-2">
              <Label>Description / contexte</Label>
              <Textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Expliquez la décision à prendre…"
                rows={3}
                className="border-zinc-800 bg-zinc-900/50"
              />
            </div>

            <div className="space-y-2">
              <Label>Date limite (optionnel)</Label>
              <Input
                type="datetime-local"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className="border-zinc-800 bg-zinc-900/50"
              />
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/30 p-4 space-y-4">
              <p className="text-xs font-semibold uppercase tracking-widest text-zinc-400">
                Première version — {TEMPLATE_CONFIG[template].label}
              </p>

              <div className="space-y-2">
                <Label>Titre de la version (optionnel)</Label>
                <Input
                  value={vTitle}
                  onChange={(e) => setVTitle(e.target.value)}
                  placeholder="Version 1"
                  className="border-zinc-800 bg-zinc-900/50"
                />
              </div>

              {(template === 'story' || template === 'post' || template === 'reel') && (
                <div className="space-y-2">
                  <Label>URL du média (image / vidéo)</Label>
                  <Input
                    value={vMediaUrl}
                    onChange={(e) => setVMediaUrl(e.target.value)}
                    placeholder="https://…"
                    className="border-zinc-800 bg-zinc-900/50"
                  />
                </div>
              )}

              {template === 'google_drive' && (
                <div className="space-y-2">
                  <Label>URL Google Drive</Label>
                  <Input
                    value={vDriveUrl}
                    onChange={(e) => setVDriveUrl(e.target.value)}
                    placeholder="https://drive.google.com/…"
                    className="border-zinc-800 bg-zinc-900/50"
                  />
                </div>
              )}

              {template === 'date' && (
                <div className="space-y-2">
                  <Label>Date proposée</Label>
                  <Input
                    type="datetime-local"
                    value={vDate}
                    onChange={(e) => setVDate(e.target.value)}
                    className="border-zinc-800 bg-zinc-900/50"
                  />
                </div>
              )}

              {/* Social-specific fields (story / post / reel) */}
              {isSocial(template) && (
                <>
                  <div className="space-y-2">
                    <Label>Date de publication</Label>
                    <Input
                      type="datetime-local"
                      value={vPublicationDate}
                      onChange={(e) => setVPublicationDate(e.target.value)}
                      className="border-zinc-800 bg-zinc-900/50"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label>Liste de contenus</Label>
                    {vContentUrls.map((item, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <Input
                          value={item.url}
                          onChange={(e) => updateContentUrl(i, 'url', e.target.value)}
                          placeholder="https://…"
                          className="flex-1 border-zinc-800 bg-zinc-900/50"
                        />
                        <button
                          type="button"
                          onClick={() => updateContentUrl(i, 'type', item.type === 'photo' ? 'video' : 'photo')}
                          className="shrink-0 rounded border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
                        >
                          {item.type === 'photo' ? 'Photo' : 'Vidéo'}
                        </button>
                        <button
                          type="button"
                          onClick={() => removeContentUrl(i)}
                          className="shrink-0 text-zinc-400 hover:text-zinc-200"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="border-zinc-700 bg-zinc-900/50 hover:bg-zinc-800"
                      onClick={addContentUrl}
                    >
                      <Plus className="mr-1.5 h-3.5 w-3.5" />
                      Ajouter un média
                    </Button>
                  </div>

                  <div className="space-y-2">
                    <Label>Texte / légende</Label>
                    <Textarea
                      value={vContentText}
                      onChange={(e) => setVContentText(e.target.value)}
                      placeholder="Texte de la publication…"
                      rows={3}
                      className="border-zinc-800 bg-zinc-900/50"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label>Musique</Label>
                    <div className="relative">
                      <Music className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                      <Input
                        value={vMusic}
                        onChange={(e) => setVMusic(e.target.value)}
                        placeholder="Artiste — Titre"
                        className="border-zinc-800 bg-zinc-900/50 pl-9"
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label>Tags</Label>
                    <Input
                      value={vTags}
                      onChange={(e) => setVTags(e.target.value)}
                      placeholder="rock, live, studio, …"
                      className="border-zinc-800 bg-zinc-900/50"
                    />
                  </div>
                </>
              )}

              {/* Drive picker — all templates except date */}
              {template !== 'date' && (
                <div className="space-y-2">
                  <Label>Fichier Google Drive (optionnel)</Label>
                  {driveFile ? (
                    <div className="flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900/50 px-3 py-2">
                      <HardDrive className="h-4 w-4 shrink-0 text-[#4285F4]" />
                      <span className="flex-1 truncate text-sm text-zinc-200">{driveFile.name}</span>
                      <button
                        type="button"
                        onClick={() => setDriveFile(null)}
                        className="shrink-0 text-zinc-400 hover:text-zinc-200"
                        aria-label="Retirer le fichier"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full border-zinc-700 bg-zinc-900/50 hover:bg-zinc-800"
                      onClick={handlePickerClick}
                    >
                      <HardDrive className="mr-2 h-4 w-4 text-[#4285F4]" />
                      Sélectionner depuis Google Drive
                    </Button>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <Label>Description de la version (optionnel)</Label>
                <Textarea
                  value={vDescription}
                  onChange={(e) => setVDescription(e.target.value)}
                  placeholder="Notes, détails sur cette version…"
                  rows={2}
                  className="border-zinc-800 bg-zinc-900/50"
                />
              </div>
            </div>

            <div className="flex justify-between gap-2">
              <Button variant="outline" onClick={() => setStep(1)}>
                Retour
              </Button>
              <Button onClick={() => void handleSubmit()} disabled={!title.trim() || isSubmitting}>
                {isSubmitting ? 'Création…' : 'Créer la décision'}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

// Re-export helper type used by the parent
export type { DecisionVersion, Decision }
