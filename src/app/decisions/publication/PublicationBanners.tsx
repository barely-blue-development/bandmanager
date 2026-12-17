import { RefreshCw } from 'lucide-react'

import { elementKey, elementLabel, type PublicationElement, type PublicationState } from '@/lib/publications'

/**
 * Bandeau d'état (maquettes §4.4) : « 3 validés sur 7 · 1 bloqué · 3 à voter », barre
 * segmentée décorative (le texte porte l'information). Compteurs du serveur. Un média dont
 * le fichier Drive a changé (BAR-465) est compté à part, jamais « en attente ».
 */
export function ElementStatusBanner({
  state,
  blockingElements,
}: {
  state: PublicationState
  blockingElements: PublicationElement[]
}) {
  const total = state.elements_count
  const changed = state.content_changed_count
  const remaining = Math.max(
    total - state.validated_count - state.blocked_count - state.changes_count - changed,
    0
  )
  const pct = (n: number) => (total ? `${(n / total) * 100}%` : '0%')
  const parts = [
    `${state.validated_count} validé${state.validated_count > 1 ? 's' : ''} sur ${total}`,
    state.blocked_count > 0 && `${state.blocked_count} bloqué${state.blocked_count > 1 ? 's' : ''}`,
    state.changes_count > 0 && `${state.changes_count} à modifier`,
    changed > 0 && `${changed} fichier${changed > 1 ? 's' : ''} modifié${changed > 1 ? 's' : ''}`,
    remaining > 0 && `${remaining} en attente`,
    state.my_remaining_count
      ? `il te reste ${state.my_remaining_count} élément${state.my_remaining_count > 1 ? 's' : ''} à voter`
      : null,
  ].filter(Boolean)

  return (
    <div
      className="space-y-2 rounded-md border border-border p-3 text-sm"
      aria-live="polite"
      data-testid="element-status-banner"
      data-validated={state.validated_count}
      data-blocked={state.blocked_count}
      data-to-revise={state.changes_count}
      data-content-changed={changed}
      data-remaining={remaining}
      data-total={total}
    >
      <div className="flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <span className="bg-emerald-600 dark:bg-emerald-500" style={{ width: pct(state.validated_count) }} />
        <span className="bg-amber-500" style={{ width: pct(state.changes_count) }} />
        <span className="bg-amber-500" style={{ width: pct(changed) }} />
        <span className="bg-red-600 dark:bg-red-500" style={{ width: pct(state.blocked_count) }} />
      </div>
      <p>{parts.join(' · ')}</p>
      {blockingElements.length > 0 && (
        <p className="text-red-700 dark:text-red-400" data-testid="element-blocking">
          La publication est bloquée tant que{' '}
          {blockingElements.map((el, i) => (
            <span key={el.id}>
              {i > 0 && (i === blockingElements.length - 1 ? ' et ' : ', ')}
              <a
                href={`#element-${elementKey(el)}`}
                className="inline-flex min-h-11 items-center font-medium underline underline-offset-2"
                onClick={(e) => {
                  e.preventDefault()
                  document
                    .getElementById(`element-${elementKey(el)}`)
                    ?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
                }}
                data-testid={`element-blocking-link-${elementKey(el)}`}
              >
                « {elementLabel(el)} »
              </a>
            </span>
          ))}{' '}
          {blockingElements.length > 1 ? 'ne sont pas corrigés ou retirés.' : 'n’est pas corrigé ou retiré.'}
        </p>
      )}
    </div>
  )
}

/** « Version 2 — 2 éléments modifiés repartent à zéro, 5 gardent leurs votes. » */
export function VersionBanner({
  versionNumber,
  resetCount,
  keptCount,
  removedCount,
}: {
  versionNumber: number
  resetCount: number
  keptCount: number
  removedCount: number
}) {
  const s = (n: number) => (n > 1 ? 's' : '')
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-md border border-border bg-card p-3 text-sm"
      data-testid="version-banner"
      data-version={versionNumber}
      data-reset-count={resetCount}
      data-kept-count={keptCount}
    >
      <RefreshCw className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p>
        Version {versionNumber} — {resetCount} élément{s(resetCount)} modifié{s(resetCount)}{' '}
        {resetCount > 1 ? 'repartent' : 'repart'} à zéro, {keptCount}{' '}
        {keptCount > 1 ? 'gardent leurs' : 'garde ses'} votes
        {removedCount > 0 && `, ${removedCount} retiré${s(removedCount)}`}.
      </p>
    </div>
  )
}
