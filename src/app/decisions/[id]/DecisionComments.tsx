import { MessageSquare, Trash2 } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { AppUserWithAuthUid } from '@/lib/app-users'
import type { DecisionComment, DecisionVersion } from '@/lib/decisions'
import { ANONYMOUS_LABELS, formatShortDate } from '../decision-ui'

interface DecisionCommentsProps {
  comments: DecisionComment[]
  versions: DecisionVersion[]
  userById: Map<string, AppUserWithAuthUid>
  currentUserId: string | undefined
  isClosed: boolean
  /** Vote anonyme : rappel, sous le champ, que les commentaires restent signés (spec Susan BAR-409 §6). */
  anonymous?: boolean
  newComment: string
  onNewCommentChange: (value: string) => void
  isSaving: boolean
  onSubmit: () => void
  onDelete: (commentId: string) => void
}

/** Fil de commentaires et zone de saisie (fermée une fois la décision close). */
export function DecisionComments({
  comments,
  versions,
  userById,
  currentUserId,
  isClosed,
  anonymous = false,
  newComment,
  onNewCommentChange,
  isSaving,
  onSubmit,
  onDelete,
}: DecisionCommentsProps) {
  return (
    <section className="space-y-3 pt-2">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <MessageSquare className="h-5 w-5" aria-hidden="true" />
        Commentaires
        {comments.length > 0 && <Badge variant="secondary">{comments.length}</Badge>}
      </h2>

      <div className="space-y-3">
        {comments.map((c) => {
          const author = userById.get(c.user_id)
          const authorName = author?.name ?? 'Membre'
          const isOwn = c.user_id === currentUserId
          const vNum = c.version_id ? versions.find((v) => v.id === c.version_id)?.version_number : null
          return (
            <div key={c.id} className="flex gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold text-muted-foreground">
                {(authorName[0] ?? '?').toUpperCase()}
              </div>
              <div className="flex-1 rounded-lg border border-border bg-card p-3">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold">{authorName}</span>
                    {vNum && (
                      <Badge variant="outline" className="px-1.5 py-0 text-xs">
                        V{vNum}
                      </Badge>
                    )}
                    <span className="text-xs text-muted-foreground">{formatShortDate(c.created_at)}</span>
                  </div>
                  {isOwn && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="-my-2 -mr-2 h-11 w-11 shrink-0 text-muted-foreground hover:text-destructive"
                      aria-label={`Supprimer ton commentaire du ${formatShortDate(c.created_at)}`}
                      onClick={() => onDelete(c.id)}
                    >
                      <Trash2 className="h-5 w-5" aria-hidden="true" />
                    </Button>
                  )}
                </div>
                <p className="whitespace-pre-wrap text-sm">{c.content}</p>
              </div>
            </div>
          )
        })}
        {comments.length === 0 && <p className="text-sm text-muted-foreground">Aucun commentaire pour l&apos;instant.</p>}
      </div>

      {!isClosed && (
        <div className="space-y-2">
          <div>
            <Textarea
              value={newComment}
              onChange={(e) => onNewCommentChange(e.target.value)}
              placeholder="Ajouter un commentaire…"
              aria-label="Ajouter un commentaire"
              aria-describedby={anonymous ? 'comment-anonymous-hint' : undefined}
              rows={3}
            />
            {anonymous && (
              <p id="comment-anonymous-hint" className="mt-1.5 text-xs text-muted-foreground" data-testid="comment-anonymous-hint">
                {ANONYMOUS_LABELS.commentsSigned}
              </p>
            )}
          </div>
          <div className="flex justify-end">
            <Button
              className="min-h-11"
              disabled={!newComment.trim() || isSaving}
              aria-busy={isSaving || undefined}
              onClick={onSubmit}
            >
              {isSaving ? 'Envoi…' : 'Commenter'}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
