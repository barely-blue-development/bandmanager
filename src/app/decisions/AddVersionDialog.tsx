import { useRef, useState } from 'react'
import { HardDrive, Music, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useGoogleDrivePicker, type DriveFile } from '@/hooks/useGoogleDrivePicker'
import { TEMPLATE_CONFIG, type DecisionTemplateType } from '@/lib/decisions'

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
  content_urls: { url: string; type: 'photo' | 'video' }[]
  content_text: string
  music: string
  tags: string
}

interface Props {
  open: boolean
  onOpenChange: (v: boolean) => void
  templateType: DecisionTemplateType
  versionNumber: number
  onSubmit: (draft: VersionDraft) => Promise<void>
  isSubmitting: boolean
}

const isSocial = (t: DecisionTemplateType) => t === 'story' || t === 'post' || t === 'reel'

export function AddVersionDialog({
  open,
  onOpenChange,
  templateType,
  versionNumber,
  onSubmit,
  isSubmitting,
}: Props) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [mediaUrl, setMediaUrl] = useState('')
  const [driveUrl, setDriveUrl] = useState('')
  const [date, setDate] = useState('')
  const [driveFile, setDriveFile] = useState<DriveFile | null>(null)
  const [publicationDate, setPublicationDate] = useState('')
  const [contentUrls, setContentUrls] = useState<{ url: string; type: 'photo' | 'video' }[]>([])
  const [contentText, setContentText] = useState('')
  const [music, setMusic] = useState('')
  const [tags, setTags] = useState('')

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
    setContentUrls([])
    setContentText('')
    setMusic('')
    setTags('')
  }

  const handleOpenChange = (v: boolean) => {
    if (!v && pickerActiveRef.current) return // keep dialog open while picker is active
    if (!v) reset()
    onOpenChange(v)
  }

  const handlePickerClick = () => {
    pickerActiveRef.current = true
    setDialogModal(false) // disable Radix focus trap so picker can receive interactions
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

  const addContentUrl = () => setContentUrls((prev) => [...prev, { url: '', type: 'photo' }])
  const updateContentUrl = (i: number, field: 'url' | 'type', value: string) => {
    setContentUrls((prev) => prev.map((item, idx) => idx === i ? { ...item, [field]: value } : item))
  }
  const removeContentUrl = (i: number) => setContentUrls((prev) => prev.filter((_, idx) => idx !== i))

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
      content_urls: contentUrls.filter((c) => c.url.trim()),
      content_text: contentText.trim(),
      music: music.trim(),
      tags: tags.trim(),
    })
    reset()
  }

  return (
    <Dialog open={open} modal={dialogModal} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg border-zinc-800 bg-zinc-950">
        <DialogHeader>
          <DialogTitle>
            Ajouter une version — V{versionNumber} ({TEMPLATE_CONFIG[templateType].label})
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Titre de la version (optionnel)</Label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={`Version ${versionNumber}`}
              className="border-zinc-800 bg-zinc-900/50"
            />
          </div>

          {(templateType === 'story' || templateType === 'post' || templateType === 'reel') && (
            <div className="space-y-2">
              <Label>URL du média (image / vidéo)</Label>
              <Input
                value={mediaUrl}
                onChange={(e) => setMediaUrl(e.target.value)}
                placeholder="https://…"
                className="border-zinc-800 bg-zinc-900/50"
              />
            </div>
          )}

          {templateType === 'google_drive' && (
            <div className="space-y-2">
              <Label>URL Google Drive</Label>
              <Input
                value={driveUrl}
                onChange={(e) => setDriveUrl(e.target.value)}
                placeholder="https://drive.google.com/…"
                className="border-zinc-800 bg-zinc-900/50"
              />
            </div>
          )}

          {templateType === 'date' && (
            <div className="space-y-2">
              <Label>Date proposée</Label>
              <Input
                type="datetime-local"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="border-zinc-800 bg-zinc-900/50"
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
                  className="border-zinc-800 bg-zinc-900/50"
                />
              </div>

              <div className="space-y-2">
                <Label>Liste de contenus</Label>
                {contentUrls.map((item, i) => (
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
                  value={contentText}
                  onChange={(e) => setContentText(e.target.value)}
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
                    value={music}
                    onChange={(e) => setMusic(e.target.value)}
                    placeholder="Artiste — Titre"
                    className="border-zinc-800 bg-zinc-900/50 pl-9"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label>Tags</Label>
                <Input
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder="rock, live, studio, …"
                  className="border-zinc-800 bg-zinc-900/50"
                />
              </div>
            </>
          )}

          {/* Drive file picker — available on all templates */}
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

          <div className="space-y-2">
            <Label>Description / notes (optionnel)</Label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Notes sur cette version…"
              rows={3}
              className="border-zinc-800 bg-zinc-900/50"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => handleOpenChange(false)}>
              Annuler
            </Button>
            <Button onClick={() => void handleSubmit()} disabled={isSubmitting}>
              {isSubmitting ? 'Ajout…' : 'Ajouter la version'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
