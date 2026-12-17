// BAR-406 : sur téléphone, la notification s'affichait en haut et masquait l'en-tête et le
// bouton retour. Elle s'affiche désormais en bas, au-dessus de la navigation basse.
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Toast, ToastProvider, ToastTitle, ToastViewport } from '../toast'

describe('ToastViewport', () => {
  it('téléphone : en bas, au-dessus de la barre de navigation (4rem + zone sûre) ; bureau : en bas à droite', () => {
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
    expect(viewport).toHaveClass('fixed', 'bottom-[calc(4rem+env(safe-area-inset-bottom))]', 'md:bottom-0')
    expect(viewport).not.toHaveClass('top-0')
    const toast = container.ownerDocument.querySelector('li')
    expect(toast).toHaveClass('data-[state=open]:slide-in-from-bottom-full')
    expect(toast).not.toHaveClass('data-[state=open]:slide-in-from-top-full')
  })
})
