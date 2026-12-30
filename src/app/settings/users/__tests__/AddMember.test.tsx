// BAR-1191 : « Ajouter un membre » sur Paramètres › Utilisateurs, admin seulement. Libellés fixés
// avec Léa pour le kit du testeur (BAR-326) : « Nom », « Adresse e-mail », « Rôle » (« Membre »
// par défaut, ou « Administrateur ») et « Ajouter ».
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const order = vi.fn()
  const single = vi.fn()
  const insert = vi.fn(() => ({ select: vi.fn(() => ({ single })) }))
  const eq = vi.fn()
  const update = vi.fn(() => ({ eq }))
  const from = vi.fn(() => ({ select: vi.fn(() => ({ order })), insert, update }))
  return { order, single, insert, eq, update, from, toast: vi.fn(), isAdmin: true }
})

vi.mock('@/lib/supabase', () => ({ supabase: { from: mocks.from } }))
vi.mock('@/hooks/use-toast', () => ({ toast: mocks.toast }))
vi.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ appUser: { email: 'claire@exemple.fr' }, isAdmin: mocks.isAdmin }),
}))

import { ADD_MEMBER_MESSAGES } from '@/lib/members'
import { NAME_EMPTY_MESSAGE } from '@/lib/profile'
import { UsersPage } from '../UsersPage'

const CLAIRE = {
  band_id: 'b1',
  email: 'claire@exemple.fr',
  name: 'Claire',
  role: 'admin',
  is_active: true,
  color: null,
  instruments: [],
  phone: null,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
}

const added = (row: { email: string; name: string; role: string }) => ({
  data: { ...CLAIRE, ...row, is_active: true, created_at: '2026-12-30T10:00:00Z', updated_at: '2026-12-30T10:00:00Z' },
  error: null,
})

// Radix Select amène l'option choisie dans la vue : jsdom n'a pas scrollIntoView.
const nativeScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
beforeAll(() => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: vi.fn() })
})
afterAll(() => {
  if (nativeScrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', nativeScrollIntoView)
  else delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.isAdmin = true
  mocks.order.mockResolvedValue({ data: [CLAIRE], error: null })
  mocks.eq.mockResolvedValue({ error: null })
})

async function openForm(user: ReturnType<typeof userEvent.setup>) {
  render(<UsersPage />)
  await user.click(await screen.findByRole('button', { name: 'Ajouter un membre' }))
  return screen.findByRole('dialog', { name: 'Ajouter un membre' })
}

describe('Utilisateurs — « Ajouter un membre » (BAR-1191)', () => {
  it('admin : le bouton est là, cible de 44 px', async () => {
    render(<UsersPage />)

    const button = await screen.findByRole('button', { name: 'Ajouter un membre' })
    expect(button).toHaveClass('h-11')
    expect(button).toHaveAttribute('data-testid', 'users-add-member')
  })

  it('membre (pas admin) : pas de bouton', async () => {
    mocks.isAdmin = false
    render(<UsersPage />)

    await screen.findByTestId('user-card-claire@exemple.fr')
    expect(screen.queryByRole('button', { name: 'Ajouter un membre' })).not.toBeInTheDocument()
  })

  it('formulaire : « Nom » (qui prend le focus), « Adresse e-mail », « Rôle » sur « Membre », « Ajouter »', async () => {
    const user = userEvent.setup()
    const dialog = await openForm(user)

    const name = within(dialog).getByLabelText('Nom')
    await waitFor(() => expect(name).toHaveFocus())
    expect(within(dialog).getByLabelText('Adresse e-mail')).toHaveAttribute('type', 'email')
    expect(within(dialog).getByRole('combobox', { name: 'Rôle' })).toHaveTextContent('Membre')
    expect(within(dialog).getByRole('button', { name: 'Ajouter' })).toBeInTheDocument()
    // Pas d'invitation : la description, annoncée avec le titre, le dit.
    expect(dialog).toHaveAccessibleDescription(/Aucune invitation n’est envoyée/)
    // La croix de 16 px du Dialog (dernier bouton enfant direct) est masquée au profit d'un ✕ de 44 px.
    expect(dialog).toHaveClass('[&>button:last-child]:hidden')
    expect(within(dialog).getByTestId('add-member-close')).toHaveClass('h-11', 'w-11')
    expect(within(dialog).getByTestId('add-member-close')).toHaveAccessibleName('Fermer')
  })

  it('champs vides : les erreurs sous les champs, le focus sur le premier, rien n’est envoyé', async () => {
    const user = userEvent.setup()
    const dialog = await openForm(user)

    await user.click(within(dialog).getByRole('button', { name: 'Ajouter' }))

    expect(within(dialog).getByText(NAME_EMPTY_MESSAGE)).toBeInTheDocument()
    expect(within(dialog).getByText(ADD_MEMBER_MESSAGES.emailRequired)).toBeInTheDocument()
    const name = within(dialog).getByLabelText('Nom')
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(name).toHaveFocus()
    expect(within(dialog).getByLabelText('Adresse e-mail')).toHaveAccessibleDescription(ADD_MEMBER_MESSAGES.emailRequired)
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  it('adresse saisie avec espaces et majuscules : enregistrée sans espaces et en minuscules, la fiche rejoint la liste', async () => {
    const user = userEvent.setup()
    mocks.single.mockResolvedValueOnce(added({ email: 'max@exemple.fr', name: 'Max', role: 'member' }))
    const dialog = await openForm(user)

    await user.type(within(dialog).getByLabelText('Nom'), '  Max ')
    await user.type(within(dialog).getByLabelText('Adresse e-mail'), '  Max@Exemple.FR ')
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter' }))

    expect(mocks.insert).toHaveBeenCalledWith({ email: 'max@exemple.fr', name: 'Max', role: 'member', is_active: true })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByTestId('user-card-max@exemple.fr')).toHaveTextContent('Max')
    expect(mocks.toast).toHaveBeenCalledWith({
      title: 'Membre ajouté',
      description: 'Max peut se connecter avec max@exemple.fr, par Google ou par e-mail.',
    })
  })

  it('rôle « Administrateur » : la fiche est créée avec ce rôle', async () => {
    const user = userEvent.setup()
    mocks.single.mockResolvedValueOnce(added({ email: 'nina@exemple.fr', name: 'Nina', role: 'admin' }))
    const dialog = await openForm(user)

    await user.type(within(dialog).getByLabelText('Nom'), 'Nina')
    await user.type(within(dialog).getByLabelText('Adresse e-mail'), 'nina@exemple.fr')
    await user.click(within(dialog).getByRole('combobox', { name: 'Rôle' }))
    await user.click(await screen.findByRole('option', { name: 'Administrateur' }))
    expect(within(dialog).getByRole('combobox', { name: 'Rôle' })).toHaveTextContent('Administrateur')
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter' }))

    expect(mocks.insert).toHaveBeenCalledWith({ email: 'nina@exemple.fr', name: 'Nina', role: 'admin', is_active: true })
  })

  it('adresse déjà inscrite (ici ou ailleurs) : message neutre sous le champ, la saisie reste', async () => {
    const user = userEvent.setup()
    mocks.single.mockResolvedValueOnce({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "app_users_pkey"' } })
    const dialog = await openForm(user)

    await user.type(within(dialog).getByLabelText('Nom'), 'Léo')
    await user.type(within(dialog).getByLabelText('Adresse e-mail'), 'Leo@Exemple.fr')
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter' }))

    const email = within(dialog).getByLabelText('Adresse e-mail')
    expect(await within(dialog).findByText(ADD_MEMBER_MESSAGES.emailTaken)).toBeInTheDocument()
    expect(email).toHaveFocus()
    expect(email).toHaveValue('leo@exemple.fr')
    expect(within(dialog).getByLabelText('Nom')).toHaveValue('Léo')
    // Rien ne dit qu'un autre groupe existe.
    expect(ADD_MEMBER_MESSAGES.emailTaken).not.toMatch(/groupe/i)
    expect(dialog).not.toHaveTextContent(/autre groupe|déjà membre|existe/i)
    expect(screen.queryByTestId('user-card-leo@exemple.fr')).not.toBeInTheDocument()
  })

  it('droits refusés par la base : message général, le formulaire reste ouvert', async () => {
    const user = userEvent.setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.single.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'new row violates row-level security policy' } })
    const dialog = await openForm(user)

    await user.type(within(dialog).getByLabelText('Nom'), 'Max')
    await user.type(within(dialog).getByLabelText('Adresse e-mail'), 'max@exemple.fr')
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter' }))

    expect((await within(dialog).findByTestId('add-member-alert')).textContent).toBe(ADD_MEMBER_MESSAGES.forbidden)
    expect(screen.getByRole('dialog', { name: 'Ajouter un membre' })).toBeInTheDocument()
  })

  // Les deux contraintes répondent 23514 : seul le nom de la contrainte, dans le message de la
  // base, dit quel champ est refusé. Celle de l'adresse vient de BAR-1316.
  async function submitRefusedByCheck(constraint: string) {
    const user = userEvent.setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.single.mockResolvedValueOnce({
      data: null,
      error: { code: '23514', message: `new row for relation "app_users" violates check constraint "${constraint}"` },
    })
    const dialog = await openForm(user)
    await user.type(within(dialog).getByLabelText('Nom'), 'Max')
    await user.type(within(dialog).getByLabelText('Adresse e-mail'), 'max@exemple.fr')
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter' }))
    return dialog
  }

  async function expectOnlyFieldRefused(dialog: HTMLElement, field: 'Nom' | 'Adresse e-mail', message: string) {
    const input = within(dialog).getByLabelText(field)
    await waitFor(() => expect(input).toHaveAccessibleDescription(message))
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveFocus()
    expect(within(dialog).getByLabelText(field === 'Nom' ? 'Adresse e-mail' : 'Nom')).not.toHaveAttribute('aria-invalid')
    expect(within(dialog).queryByTestId('add-member-alert')).not.toBeInTheDocument()
    expect(within(dialog).getByLabelText('Nom')).toHaveValue('Max')
    expect(within(dialog).getByLabelText('Adresse e-mail')).toHaveValue('max@exemple.fr')
  }

  it('adresse refusée par sa contrainte en base (BAR-1316) : message sous « Adresse e-mail », qui prend le focus, la saisie reste', async () => {
    const dialog = await submitRefusedByCheck('app_users_email_normalisee')
    await expectOnlyFieldRefused(dialog, 'Adresse e-mail', ADD_MEMBER_MESSAGES.emailInvalid)
  })

  it('nom refusé par sa contrainte en base : message sous « Nom », qui prend le focus, la saisie reste', async () => {
    const dialog = await submitRefusedByCheck('app_users_name_check')
    await expectOnlyFieldRefused(dialog, 'Nom', ADD_MEMBER_MESSAGES.nameRejected)
  })

  it('pendant l’envoi : « Ajout… », boutons inactifs, et Échap ne ferme pas', async () => {
    const user = userEvent.setup()
    let answer: ((value: unknown) => void) | undefined
    mocks.single.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const dialog = await openForm(user)

    await user.type(within(dialog).getByLabelText('Nom'), 'Max')
    await user.type(within(dialog).getByLabelText('Adresse e-mail'), 'max@exemple.fr')
    await user.click(within(dialog).getByRole('button', { name: 'Ajouter' }))

    const pending = within(dialog).getByTestId('add-member-submit')
    expect(pending).toHaveTextContent('Ajout…')
    expect(pending).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: 'Annuler' })).toBeDisabled()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog', { name: 'Ajouter un membre' })).toBeInTheDocument()

    answer?.(added({ email: 'max@exemple.fr', name: 'Max', role: 'member' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByTestId('user-card-max@exemple.fr')).toBeInTheDocument()
  })

  it('« Annuler » ferme sans rien envoyer, et une nouvelle ouverture repart d’un formulaire vide', async () => {
    const user = userEvent.setup()
    const dialog = await openForm(user)

    await user.type(within(dialog).getByLabelText('Nom'), 'Max')
    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Ajouter un membre' }))
    const reopened = await screen.findByRole('dialog', { name: 'Ajouter un membre' })
    expect(within(reopened).getByLabelText('Nom')).toHaveValue('')
    expect(mocks.insert).not.toHaveBeenCalled()
  })
})
