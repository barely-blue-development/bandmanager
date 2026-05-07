import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { TEMPLATE_CONFIG, type DecisionTemplateType } from '@/lib/decisions'

export interface VersionDraft {
  title: string
  description: string
  media_url: string
  google_drive_url: string
  date_option: string
}

interface Props {
  open: boolean
  onOpenChange: (v: boolean) => void
  templateType: DecisionTemplateType
  versionNumber: number
  onSubmit: (draft: VersionDraft) => Promise<void>
  isSubmitting: boolean
}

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

  const reset = () => {
    setTitle('')
    setDescription('')
    setMediaUrl('')
    setDriveUrl('')
    setDate('')
  }

  const handleOpenChange = (v: boolean) => {
    if (!v) reset()
    onOpenChange(v)
  }

  const handleSubmit = async () => {
    await onSubmit({
      title: title.trim(),
      description: description.trim(),
      media_url: mediaUrl.trim(),
      google_drive_url: driveUrl.trim(),
      date_option: date,
    })
    reset()
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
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
