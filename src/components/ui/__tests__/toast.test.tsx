// BAR-406 : sur téléphone, la notification s'affichait en haut et masquait l'en-tête et le
// bouton retour. Elle s'affiche désormais en bas, au-dessus de la navigation basse, et au-dessus
// d'une barre d'action fixée en bas quand il y en a une (--bottom-bar-h, revue B1).
// BAR-432 : relief en thème sombre (Susan) et glissement quand la barre d'action bouge (S4).
// BAR-462 : bouton d'action à 44 px de haut, quel que soit l'écran qui l'utilise (Susan, BAR-461).
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Toast, ToastAction, ToastProvider, ToastTitle, ToastViewport } from '../toast'

describe('ToastViewport', () => {
  it('téléphone : en bas, au-dessus de la navigation (4rem + zone sûre) et de la barre d’action ; bureau : en bas à droite', () => {
    const { container } = render(
      <ToastProvider>
        <Toast open>
          <ToastTitle>Marquée comme publiée</ToastTitle>
        </Toast>
        <ToastViewport />
      </ToastProvider>
    )
    const viewport = container.ownerDocument.querySelector('ol')
    expect(viewport).not.toBeNull()
    expect(viewport).toHaveClass(
      'fixed',
      'bottom-[calc(4rem+env(safe-area-inset-bottom)+var(--bottom-bar-h,0px))]',
      'md:bottom-[var(--bottom-bar-h,0px)]'
    )
    expect(viewport).not.toHaveClass('top-0')
    const toast = container.ownerDocument.querySelector('li')
    expect(toast).toHaveClass('data-[state=open]:slide-in-from-bottom-full')
    expect(toast).not.toHaveClass('data-[state=open]:slide-in-from-top-full')
  })

  it('glisse quand une barre d’action apparaît ou disparaît, sauf en mouvement réduit (S4)', () => {
    const { container } = render(
      <ToastProvider>
        <ToastViewport />
      </ToastProvider>
    )
    const viewport = container.ownerDocument.querySelector('ol')
    expect(viewport).toHaveClass('transition-[bottom]', 'duration-200', 'motion-reduce:transition-none')
  })
})

describe('Toast — thème sombre (BAR-432)', () => {
  function renderToast(variant: 'default' | 'destructive') {
    render(
      <ToastProvider>
        <Toast open variant={variant} data-testid="toast">
          <ToastTitle>Vote retiré</ToastTitle>
          <ToastAction altText="Annuler le retrait du vote">Annuler</ToastAction>
        </Toast>
        <ToastViewport />
      </ToastProvider>
    )
    return { toast: screen.getByTestId('toast'), action: screen.getByRole('button', { name: 'Annuler' }) }
  }

  it('notification au premier plan : fond et bordure distincts de la page, clair inchangé', () => {
    const { toast, action } = renderToast('default')
    expect(toast).toHaveClass('bg-background', 'dark:bg-secondary', 'dark:border-muted-foreground/30')
    // Le bouton garde un contour visible sur ce fond (sa bordure par défaut est aussi `secondary`).
    expect(action).toHaveClass('dark:border-muted-foreground/30', 'dark:hover:bg-muted-foreground/20')
  })

  it('« Annuler » : cible tactile de 44 px dans toutes les notifications (Susan, BAR-461)', () => {
    const { action } = renderToast('default')
    expect(action).toHaveClass('min-h-11')
    expect(action).not.toHaveClass('h-8')
  })

  it('variante destructive inchangée', () => {
    const { toast } = renderToast('destructive')
    expect(toast).toHaveClass('bg-destructive')
    expect(toast).not.toHaveClass('dark:bg-secondary')
  })
})
