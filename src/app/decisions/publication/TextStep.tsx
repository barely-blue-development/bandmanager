import { useState } from 'react'
import { TriangleAlert, X } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  addTags,
  CAPTION_LIMIT,
  hashtagCount,
  HASHTAG_LIMIT,
  type PublicationContentDraft,
} from '@/lib/publications'
import { cn } from '@/lib/utils'

interface TextStepProps {
  content: PublicationContentDraft
  onChange: (patch: Partial<PublicationContentDraft>) => void
}

/** Écran 2 : légende, tags, musique (parcours Zoé BAR-209 §1, compteur §10). */
export function TextStep({ content, onChange }: TextStepProps) {
  const [tagInput, setTagInput] = useState('')
  const count = content.caption.length
  const over = count > CAPTION_LIMIT
  const hashtags = hashtagCount(content.tags)

  // Entrée, virgule ou espace crée l'étiquette ; un doublon est ignoré.
  const onTagInput = (value: string) => {
    if (/[,\s]$/.test(value)) {
      onChange({ tags: addTags(content.tags, value) })
      setTagInput('')
    } else setTagInput(value)
  }
  const commitTag = () => {
    if (!tagInput.trim()) return
    onChange({ tags: addTags(content.tags, tagInput) })
    setTagInput('')
  }

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Label htmlFor="publication-caption">Légende</Label>
        <Textarea
          id="publication-caption"
          value={content.caption}
          onChange={(e) => onChange({ caption: e.target.value })}
          rows={6}
          className="text-base"
          placeholder="Le texte de la publication…"
          aria-describedby="publication-caption-count"
          data-testid="publication-caption"
        />
        <p
          id="publication-caption-count"
          aria-live="polite"
          className={cn(
            'flex items-center gap-1 text-xs',
            over ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground'
          )}
          data-testid="publication-caption-count"
          data-over={over ? 'true' : 'false'}
        >
          {over && <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />}
          {count.toLocaleString('fr-FR')} / {CAPTION_LIMIT.toLocaleString('fr-FR')} caractères
          {over && ' — au-delà de la limite'}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="publication-tags">Tags</Label>
        {content.tags.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {content.tags.map((tag, i) => (
              <li key={tag}>
                <Badge
                  variant="outline"
                  className="gap-0 py-0 pl-2 pr-0 font-normal"
                  data-testid={`publication-tag-${i + 1}`}
                >
                  {tag}
                  <button
                    type="button"
                    className="flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={`Retirer ${tag}`}
                    onClick={() => onChange({ tags: content.tags.filter((t) => t !== tag) })}
                    data-testid={`publication-tag-${i + 1}-remove`}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </Badge>
              </li>
            ))}
          </ul>
        )}
        <Input
          id="publication-tags"
          value={tagInput}
          onChange={(e) => onTagInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commitTag()
            }
          }}
          onBlur={commitTag}
          placeholder="#live, @lasalle…"
          autoCapitalize="none"
          autoCorrect="off"
          enterKeyHint="done"
          className="h-11 text-base"
          data-testid="publication-tags-input"
        />
        <p
          className={cn(
            'text-xs',
            hashtags > HASHTAG_LIMIT ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground'
          )}
        >
          {hashtags} / {HASHTAG_LIMIT} hashtags. Virgule, espace ou Entrée pour valider.
        </p>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Musique (facultatif)</legend>
        <div className="space-y-1">
          <Label htmlFor="publication-music-title" className="text-xs text-muted-foreground">
            Titre
          </Label>
          <Input
            id="publication-music-title"
            value={content.music.title}
            onChange={(e) => onChange({ music: { ...content.music, title: e.target.value } })}
            enterKeyHint="next"
            className="h-11 text-base"
            data-testid="publication-music-title"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="publication-music-artist" className="text-xs text-muted-foreground">
            Artiste
          </Label>
          <Input
            id="publication-music-artist"
            value={content.music.artist}
            onChange={(e) => onChange({ music: { ...content.music, artist: e.target.value } })}
            enterKeyHint="next"
            className="h-11 text-base"
            data-testid="publication-music-artist"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="publication-music-url" className="text-xs text-muted-foreground">
            Lien (https://…)
          </Label>
          <Input
            id="publication-music-url"
            type="url"
            inputMode="url"
            value={content.music.url}
            onChange={(e) => onChange({ music: { ...content.music, url: e.target.value } })}
            enterKeyHint="next"
            className="h-11 text-base"
            data-testid="publication-music-url"
          />
        </div>
      </fieldset>
    </div>
  )
}
