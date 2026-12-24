import { useLayoutEffect, useRef, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import type { AnonymousDraft } from '@/lib/decision-participations'
import type { DecisionOption } from '@/lib/decision-systems'
import { cn } from '@/lib/utils'
import { ANONYMOUS_LABELS, MENTION_DOT } from '../../decision-ui'
import { recapRanking, recapRows } from './recap'

interface AnonymousConfirmSheetProps {
  draft: AnonymousDraft
  /** Options de la dernière version (celle du bulletin). */
  options: readonly DecisionOption[]
  sending: boolean
  onSend: () => void
  /** « Revenir » ou Échap : rien n'est envoyé. */
  onCancel: () => void
  onCloseAutoFocus: (event: Event) => void
}

/**
 * Feuille « Envoyer ton vote ? » (spec Susan BAR-409 §4.3) : ancrée en bas sur téléphone,
 * centrée à partir de `sm`. Focus initial sur « Revenir » (comportement de Radix).
 *
 * Elle est **démontée** dès sa fermeture (rendu conditionnel par le parent, sans animation de
 * sortie) : après l'envoi, aucun nœud ne garde le récapitulatif (C9, C12).
 */
export function AnonymousConfirmSheet({ draft, options, sending, onSend, onCancel, onCloseAutoFocus }: AnonymousConfirmSheetProps) {
  const rows = recapRows(draft, options)
  // Classer et Élimination : le classement en liste numérotée (spec Susan BAR-876 §3.4).
  const ranking = recapRanking(draft, options)
  const listRef = useRef<HTMLDListElement & HTMLOListElement>(null)
  const [overflowing, setOverflowing] = useState(false)

  // La boîte du récapitulatif n'est focalisable (clavier) que si elle défile.
  useLayoutEffect(() => {
    const list = listRef.current
    if (list) setOverflowing(list.scrollHeight > list.clientHeight)
  }, [rows.length])

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !sending) onCancel()
      }}
    >
      <AlertDialogContent
        data-testid="anonymous-confirm-sheet"
        aria-busy={sending || undefined}
        onCloseAutoFocus={onCloseAutoFocus}
        className="bottom-0 left-0 top-auto w-full max-w-none translate-x-0 translate-y-0 rounded-b-none rounded-t-xl border-x-0 border-b-0 pb-[max(1rem,env(safe-area-inset-bottom))] sm:bottom-auto sm:left-[50%] sm:top-[50%] sm:w-[calc(100vw-2rem)] sm:max-w-md sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-lg sm:border sm:pb-6"
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{ANONYMOUS_LABELS.confirmTitle}</AlertDialogTitle>
        </AlertDialogHeader>
        {ranking ? (
          <ol
            ref={listRef}
            // `list-none` retire le rôle de liste dans Safari : on le remet.
            role="list"
            aria-label="Récapitulatif de ton vote"
            tabIndex={overflowing ? 0 : undefined}
            className="max-h-[40vh] list-none overflow-y-auto rounded-md border border-border p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {ranking.map((label, i) => (
              <li key={i} className="flex items-baseline gap-2 py-1.5 [&+&]:border-t [&+&]:border-border">
                <span className="w-6 shrink-0 text-right font-semibold tabular-nums">{i + 1}.</span>
                <span className="min-w-0 break-words text-foreground">{label}</span>
              </li>
            ))}
          </ol>
        ) : (
          <dl
            ref={listRef}
            aria-label="Récapitulatif de ton vote"
            tabIndex={overflowing ? 0 : undefined}
            className="max-h-[40vh] overflow-y-auto rounded-md border border-border p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {rows.map((row) => (
              <div key={row.key} className="flex items-baseline justify-between gap-3 py-1.5 [&+&]:border-t [&+&]:border-border">
                <dt className="min-w-0 break-words text-foreground">{row.label}</dt>
                {row.chosen ? (
                  <dd className="shrink-0 self-center">
                    <Check className="h-4 w-4" aria-hidden="true" />
                    <span className="sr-only">choisie</span>
                  </dd>
                ) : row.value === null ? (
                  <dd className="shrink-0 text-right font-normal italic text-muted-foreground">{ANONYMOUS_LABELS.noAnswer}</dd>
                ) : (
                  <dd className="flex shrink-0 items-center gap-1.5 text-right font-semibold">
                    {row.icon && <row.icon className="h-4 w-4 self-center" aria-hidden="true" />}
                    {row.mention && <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', MENTION_DOT[row.mention])} aria-hidden="true" />}
                    {row.value}
                  </dd>
                )}
              </div>
            ))}
          </dl>
        )}
        <AlertDialogDescription className="text-foreground">{ANONYMOUS_LABELS.confirmDescription}</AlertDialogDescription>
        <AlertDialogFooter>
          {/* Pendant l'envoi, boutons inactifs sans `disabled` : le focus reste dans la feuille. */}
          <AlertDialogCancel className={cn('min-h-11', sending && 'pointer-events-none opacity-50')} aria-disabled={sending || undefined}>
            {ANONYMOUS_LABELS.confirmBack}
          </AlertDialogCancel>
          <AlertDialogAction
            className="min-h-11"
            data-testid="ballot-confirm-send"
            aria-disabled={sending || undefined}
            aria-busy={sending || undefined}
            onClick={(event) => {
              // La feuille ne se ferme qu'après la réponse du serveur (spec §4.3).
              event.preventDefault()
              if (!sending) onSend()
            }}
          >
            {sending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {sending ? ANONYMOUS_LABELS.sending : ANONYMOUS_LABELS.confirmSend}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
