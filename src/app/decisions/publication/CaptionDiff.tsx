import { diffWords } from '@/lib/publications'

/**
 * Légende d'une nouvelle version, différences surlignées (maquettes §4.5) : ajouts en
 * `<ins>` sur fond ambre, retraits en `<del>` barrés. Jamais la couleur seule.
 */
export function CaptionDiff({ before, after }: { before: string; after: string }) {
  const parts = diffWords(before, after)
  return (
    <p className="whitespace-pre-wrap break-words text-sm" data-testid="caption-diff">
      {parts.map((p, i) =>
        p.type === 'added' ? (
          <ins
            key={i}
            className="rounded-sm bg-amber-100 underline decoration-amber-600 dark:bg-amber-900/50"
            data-testid="diff-added"
          >
            {p.text}
          </ins>
        ) : p.type === 'removed' ? (
          <del key={i} className="text-muted-foreground line-through" data-testid="diff-removed">
            {p.text}
          </del>
        ) : (
          <span key={i}>{p.text}</span>
        )
      )}
    </p>
  )
}
