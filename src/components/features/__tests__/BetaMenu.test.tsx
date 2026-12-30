// BAR-1186 : menu « Bêta » de l'en-tête, liens « Un problème, une idée ? » et « Conditions de la
// bêta » vers des pages externes, chacun affiché seulement si son adresse https est configurée.
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BetaMenu } from '../BetaMenu'

const FORM = 'https://forms.gle/AbC123exemple'
const TERMS = 'https://docs.google.com/document/d/e/exemple/pub'

beforeEach(() => {
  // Valeurs explicites : un .env local ne change pas le résultat des tests.
  vi.stubEnv('VITE_BETA_FEEDBACK_URL', '')
  vi.stubEnv('VITE_BETA_TERMS_URL', '')
})

async function openMenu() {
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Bêta' }))
  return screen.getByRole('menu')
}

describe('BetaMenu', () => {
  it('sans variable : ni bouton ni lien, aucun espace laissé', () => {
    const { container } = render(<BetaMenu />)
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByTestId('beta-menu-trigger')).not.toBeInTheDocument()
  })

  it('adresse https : « Un problème, une idée ? » ouvre le formulaire dans un nouvel onglet', async () => {
    vi.stubEnv('VITE_BETA_FEEDBACK_URL', FORM)
    render(<BetaMenu />)

    const trigger = screen.getByTestId('beta-menu-trigger')
    // Cible tactile de 44 px (Button : h-11 et touch-target).
    expect(trigger).toHaveClass('h-11', 'touch-target')
    // Fermé : le lien n'est pas encore dans la page.
    expect(screen.queryByTestId('beta-feedback-link')).not.toBeInTheDocument()

    await openMenu()
    const link = screen.getByTestId('beta-feedback-link')
    expect(link.tagName).toBe('A')
    expect(link).toHaveAttribute('href', FORM)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(link).toHaveAccessibleName('Un problème, une idée\u00a0? (nouvel onglet)')
    // Ligne de menu de 44 px minimum (DropdownMenuItem).
    expect(link).toHaveClass('min-h-11')
    // Adresse des conditions absente : un seul lien.
    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
    expect(screen.queryByTestId('beta-terms-link')).not.toBeInTheDocument()
  })

  it('deux adresses https : les deux liens, dans l’ordre', async () => {
    vi.stubEnv('VITE_BETA_FEEDBACK_URL', FORM)
    vi.stubEnv('VITE_BETA_TERMS_URL', TERMS)
    render(<BetaMenu />)

    await openMenu()
    const items = screen.getAllByRole('menuitem')
    expect(items.map((item) => item.getAttribute('data-testid'))).toEqual(['beta-feedback-link', 'beta-terms-link'])
    const terms = screen.getByTestId('beta-terms-link')
    expect(terms).toHaveAttribute('href', TERMS)
    expect(terms).toHaveAttribute('target', '_blank')
    expect(terms).toHaveAttribute('rel', 'noopener noreferrer')
    expect(terms).toHaveAccessibleName('Conditions de la bêta (nouvel onglet)')
  })

  it('seulement l’adresse des conditions : un seul lien, « Conditions de la bêta »', async () => {
    vi.stubEnv('VITE_BETA_TERMS_URL', TERMS)
    render(<BetaMenu />)

    await openMenu()
    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
    expect(screen.getByTestId('beta-terms-link')).toHaveAttribute('href', TERMS)
    expect(screen.queryByTestId('beta-feedback-link')).not.toBeInTheDocument()
  })

  it.each([
    ['http://forms.gle/AbC123exemple'],
    ['javascript:alert(1)'],
    ['forms.gle/AbC123exemple'],
    ['   '],
  ])('adresse non https (« %s ») : ni bouton ni lien', (value) => {
    vi.stubEnv('VITE_BETA_FEEDBACK_URL', value)
    vi.stubEnv('VITE_BETA_TERMS_URL', value)
    const { container } = render(<BetaMenu />)
    expect(container).toBeEmptyDOMElement()
  })

  it('une adresse valable, l’autre non : seul le lien valable est proposé', async () => {
    vi.stubEnv('VITE_BETA_FEEDBACK_URL', FORM)
    vi.stubEnv('VITE_BETA_TERMS_URL', 'http://exemple.org/conditions')
    render(<BetaMenu />)

    await openMenu()
    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
    expect(screen.getByTestId('beta-feedback-link')).toBeInTheDocument()
    expect(screen.queryByTestId('beta-terms-link')).not.toBeInTheDocument()
  })
})
