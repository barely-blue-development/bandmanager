// BAR-843 : notifications du profil (écrans 06 et 16) : variante `default`, icône, « Réessayer ».
// BAR-966 : les notifications « Réessayer » restent affichées et se ferment avec leur écran.
import { render, renderHook, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

// Une fermeture distincte par notification : on vérifie laquelle est fermée.
const toastMock = vi.hoisted(() => vi.fn((_args: unknown) => ({ id: '1', dismiss: vi.fn(), update: vi.fn() })))
vi.mock('@/hooks/use-toast', () => ({ toast: toastMock }))

import { OFFLINE_INPUT_KEPT, SAVE_FAILED_INPUT_KEPT, showSavedToast, useRetryToast } from '../profile-toasts'

type ToastArgs = {
  title: ReactElement
  action?: ReactElement<{ onClick: () => void; altText: string; className?: string }>
  variant?: string
  duration?: number
  className?: string
}
const lastToast = () => toastMock.mock.calls.at(-1)?.[0] as ToastArgs
/** Fermeture de la notification affichée par le n-ième appel à `toast` (0 : la première). */
const dismissOf = (call: number) => toastMock.mock.results[call]?.value.dismiss as Mock

/** Le hook d'un écran du profil, démontable comme lui. */
const retryToasts = () => renderHook(() => useRetryToast())

beforeEach(() => toastMock.mockClear())

describe('Notifications du profil', () => {
  it('« Enregistré » : variante par défaut (jamais `destructive`), icône de réussite', () => {
    showSavedToast()
    const { title, variant, action } = lastToast()
    expect(variant).toBeUndefined()
    expect(action).toBeUndefined()
    const { container } = render(title)
    expect(screen.getByText('Enregistré')).toBeInTheDocument()
    expect(container.querySelector('svg')).toHaveClass('text-green-700', 'dark:text-green-400')
  })

  it('titre personnalisé (« Mot de passe changé »)', () => {
    showSavedToast('Mot de passe changé')
    render(lastToast().title)
    expect(screen.getByText('Mot de passe changé')).toBeInTheDocument()
  })

  it('hors connexion : message de l’écran 16 et action « Réessayer » qui relance', () => {
    const retry = vi.fn()
    retryToasts().result.current.showRetryToast(OFFLINE_INPUT_KEPT, retry)
    const { title, action, variant } = lastToast()
    expect(variant).toBeUndefined()
    render(title)
    expect(screen.getByText('Pas de connexion. Votre saisie est gardée.')).toBeInTheDocument()
    expect(action?.props.altText).toBe('Réessayer')
    action?.props.onClick()
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('échec d’enregistrement hors ligne avéré : « Pas de connexion », icône WifiOff', () => {
    const retry = vi.fn()
    retryToasts().result.current.showSaveFailedToast(true, retry)
    const { title, action, variant } = lastToast()
    expect(variant).toBeUndefined()
    const { container } = render(title)
    expect(screen.getByText(OFFLINE_INPUT_KEPT)).toBeInTheDocument()
    expect(container.querySelector('svg')).toHaveClass('lucide-wifi-off', 'text-muted-foreground')
    action?.props.onClick()
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('autre échec (serveur, délai, inconnu) : « n’a pas abouti », icône CloudOff (Zoé et Susan)', () => {
    const retry = vi.fn()
    retryToasts().result.current.showSaveFailedToast(false, retry)
    const { title, action, variant } = lastToast()
    expect(variant).toBeUndefined()
    const { container } = render(title)
    expect(screen.getByText('L’enregistrement n’a pas abouti. Votre saisie est gardée.')).toBeInTheDocument()
    expect(SAVE_FAILED_INPUT_KEPT).not.toMatch(/connexion/)
    expect(container.querySelector('svg')).toHaveClass('lucide-cloud-off', 'text-muted-foreground')
    expect(action?.props.altText).toBe('Réessayer')
    action?.props.onClick()
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('« Réessayer » reste affichée jusqu’à une action, croix visible, bouton sous le texte (BAR-966)', () => {
    retryToasts().result.current.showRetryToast(OFFLINE_INPUT_KEPT, vi.fn())
    const { duration, className, action } = lastToast()
    expect(duration).toBe(Infinity)
    expect(className).toContain('persistent')
    expect(className).toContain('flex-col')
    expect(action?.props.className).toContain('!ml-8')
  })

  it('« Enregistré » garde la durée par défaut', () => {
    showSavedToast()
    expect(lastToast().duration).toBeUndefined()
  })
})

describe('Notification « Réessayer » liée à son écran (BAR-966)', () => {
  it('se ferme quand l’écran ou le formulaire qui l’a affichée disparaît, une seule fois', () => {
    const { result, unmount } = retryToasts()
    result.current.showSaveFailedToast(true, vi.fn())
    expect(dismissOf(0)).not.toHaveBeenCalled()

    unmount()
    expect(dismissOf(0)).toHaveBeenCalledTimes(1)
  })

  it('ne ferme pas la notification affichée par un autre composant', () => {
    const form = retryToasts()
    const signOut = retryToasts()
    form.result.current.showSaveFailedToast(false, vi.fn())
    signOut.result.current.showRetryToast('La déconnexion n’a pas abouti.', vi.fn())

    form.unmount()
    expect(dismissOf(1)).not.toHaveBeenCalled()
    signOut.unmount()
    expect(dismissOf(1)).toHaveBeenCalledTimes(1)
  })

  it('un nouvel échec remplace la notification : c’est la dernière qui se ferme', () => {
    const { result, unmount } = retryToasts()
    result.current.showSaveFailedToast(true, vi.fn())
    result.current.showSaveFailedToast(false, vi.fn())

    unmount()
    expect(dismissOf(1)).toHaveBeenCalledTimes(1)
  })
})
