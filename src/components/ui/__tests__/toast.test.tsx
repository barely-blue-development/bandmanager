// BAR-406 : sur téléphone, la notification s'affichait en haut et masquait l'en-tête et le
// bouton retour. Elle s'affiche désormais en bas, au-dessus de la navigation basse, et au-dessus
// d'une barre d'action fixée en bas quand il y en a une (--bottom-bar-h, revue B1).
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Toast, ToastProvider, ToastTitle, ToastViewport } from '../toast'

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
})
