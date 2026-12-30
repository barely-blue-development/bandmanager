import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import type { AppUser } from '@/lib/app-users'
import type { ConcertEquipment } from '@/lib/concert-preparation'
import type { ConcertPreparationMemberChecklistStatus } from '@/lib/concert-preparation-members'
import type { Concert } from '@/lib/concerts'
import type { Equipment } from '@/lib/equipment'

// BAR-965 : la page Préparation ne tombe plus sur « Concert introuvable. » quand la fonction
// edge des statuts membres échoue ; seul le bloc « Checklist des membres » le dit.
const auth = {
  appUser: { email: 'ines@bandmanager.test', name: 'Inès' },
  user: { email: 'ines@bandmanager.test' },
  isAdmin: false,
}
const getConcert = vi.fn()
const listAllEquipment = vi.fn()
const listConcertEquipment = vi.fn()
const getConcertPreparation = vi.fn()
const updateConcertEquipment = vi.fn()
const deleteConcertEquipment = vi.fn()
const upsertConcertPreparation = vi.fn()
const listAppUsers = vi.fn()
const listConcertPreparationMemberStatuses = vi.fn()
const setConcertPreparationMemberChecklistStatus = vi.fn()
const toast = vi.fn()

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('@/hooks/use-toast', () => ({ toast: (...args: unknown[]) => toast(...args) }))
vi.mock('@/lib/concerts', () => ({ getConcert: (...args: unknown[]) => getConcert(...args) }))
vi.mock('@/lib/equipment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/equipment')>()),
  listAllEquipment: (...args: unknown[]) => listAllEquipment(...args),
}))
vi.mock('@/lib/app-users', () => ({ listAppUsers: (...args: unknown[]) => listAppUsers(...args) }))
vi.mock('@/lib/concert-preparation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/concert-preparation')>()),
  listConcertEquipment: (...args: unknown[]) => listConcertEquipment(...args),
  getConcertPreparation: (...args: unknown[]) => getConcertPreparation(...args),
  updateConcertEquipment: (...args: unknown[]) => updateConcertEquipment(...args),
  deleteConcertEquipment: (...args: unknown[]) => deleteConcertEquipment(...args),
  upsertConcertPreparation: (...args: unknown[]) => upsertConcertPreparation(...args),
}))
vi.mock('@/lib/concert-preparation-members', () => ({
  listConcertPreparationMemberStatuses: (...args: unknown[]) => listConcertPreparationMemberStatuses(...args),
  setConcertPreparationMemberChecklistStatus: (...args: unknown[]) => setConcertPreparationMemberChecklistStatus(...args),
}))

import ConcertPreparationPage from '@/app/concerts/[id]/preparation/page'

const concert: Concert = {
  id: 'c1',
  band_id: 'b1',
  date_start: '2030-06-21T20:30:00+02:00',
  date_end: null,
  doors_time: null,
  soundcheck_time: null,
  concert_start_time: null,
  status: 'accepted',
  venue_id: null,
  contact_id: null,
  cachet: null,
  expenses: null,
  notes: null,
  gmail_thread_id: null,
  setlist_id: null,
  created_at: '2026-12-01T10:00:00Z',
  created_by: null,
  updated_at: '2026-12-01T10:00:00Z',
}

const pedalboard = {
  id: 'eq1',
  name: 'Pedalboard',
  owner_type: 'personal',
  owner_id: 'ines@bandmanager.test',
  stored_at_user_id: 'ines@bandmanager.test',
  is_active: true,
} as Equipment

const pedalboardRow = {
  id: 'ce1',
  concert_id: 'c1',
  equipment_id: 'eq1',
  is_required: true,
  status: 'pending',
  checked_by: null,
  checked_at: null,
  notes: null,
} as ConcertEquipment

const ines: ConcertPreparationMemberChecklistStatus = {
  memberEmail: 'ines@bandmanager.test',
  memberName: 'Inès',
  isCompleted: false,
  completedAt: null,
}
const leo: ConcertPreparationMemberChecklistStatus = {
  memberEmail: 'leo@bandmanager.test',
  memberName: 'Léo',
  isCompleted: true,
  completedAt: '2026-12-24T18:00:00Z',
}

// Échec réel constaté en recette (BAR-960) : CORS sur une préversion *.vercel.app.
const edgeFunctionError = () => new Error('Failed to send a request to the Edge Function')

// Promesse pilotée par le test, pour observer un état intermédiaire.
function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function renderPage() {
  render(
    <MemoryRouter initialEntries={['/concerts/c1/preparation']}>
      <Routes>
        <Route path="/concerts/:id/preparation" element={<ConcertPreparationPage />} />
        <Route path="/equipment" element={<p>Page inventaire</p>} />
      </Routes>
    </MemoryRouter>
  )
}

const membersBlock = () => screen.getByTestId('preparation-members')

beforeEach(() => {
  auth.isAdmin = false
  getConcert.mockReset().mockResolvedValue(concert)
  listAllEquipment.mockReset().mockResolvedValue([pedalboard])
  listConcertEquipment.mockReset().mockResolvedValue([pedalboardRow])
  getConcertPreparation.mockReset().mockResolvedValue(null)
  updateConcertEquipment.mockReset()
  deleteConcertEquipment.mockReset()
  upsertConcertPreparation.mockReset()
  listAppUsers.mockReset().mockResolvedValue([{ email: 'ines@bandmanager.test', name: 'Inès' } as AppUser])
  listConcertPreparationMemberStatuses.mockReset().mockResolvedValue([ines, leo])
  setConcertPreparationMemberChecklistStatus.mockReset()
  toast.mockReset()
  // Les échecs de lecture sont journalisés dans la console : on garde la sortie des tests lisible.
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Page Préparation — cas nominal', () => {
  it('affiche le concert, la checklist des membres et le matériel', async () => {
    renderPage()

    expect(await screen.findByTestId('concert-preparation')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /Préparation du concert/ })).toBeInTheDocument()
    expect(screen.getByTestId('preparation-status-badge')).toBeInTheDocument()
    expect(screen.getAllByTestId('preparation-item')).toHaveLength(1)
    expect(screen.getByText('Pedalboard')).toBeInTheDocument()

    const block = membersBlock()
    expect(within(block).getByText('Membres: 2')).toBeInTheDocument()
    expect(within(block).getByText('Checklist validée: 1')).toBeInTheDocument()
    expect(within(block).getByText('Léo')).toBeInTheDocument()
    expect(within(block).getByRole('button', { name: "J'ai rempli ma checklist" })).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(listConcertPreparationMemberStatuses).toHaveBeenCalledWith('c1')
  })

  it('« J’ai rempli ma checklist » coche la checklist du membre connecté', async () => {
    setConcertPreparationMemberChecklistStatus.mockResolvedValue({
      ...ines,
      isCompleted: true,
      completedAt: '2026-12-25T10:00:00Z',
    })
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId('concert-preparation')

    await user.click(within(membersBlock()).getByRole('button', { name: "J'ai rempli ma checklist" }))

    expect(setConcertPreparationMemberChecklistStatus).toHaveBeenCalledWith('c1', true)
    // Enregistrement terminé : « Remettre en attente » redevient actif.
    await waitFor(() =>
      expect(within(membersBlock()).getByRole('button', { name: 'Remettre en attente' })).toBeEnabled()
    )
    expect(within(membersBlock()).getByText('Checklist validée: 2')).toBeInTheDocument()
    expect(within(membersBlock()).getByRole('button', { name: "J'ai rempli ma checklist" })).toBeDisabled()
    expect(toast).toHaveBeenCalledWith({ title: 'Checklist marquée comme remplie' })
  })

  it('attend les statuts des membres avant d’afficher la page : le bloc ne grandit pas sous le pouce', async () => {
    const statuses = deferred<ConcertPreparationMemberChecklistStatus[]>()
    listConcertPreparationMemberStatuses.mockReturnValue(statuses.promise)
    renderPage()

    // Les lectures du concert aboutissent (promesses déjà résolues, vidées par le setTimeout),
    // celle des membres non : la page reste en chargement.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(getConcert).toHaveBeenCalledWith('c1')
    expect(screen.getByText('Chargement…')).toBeInTheDocument()
    expect(screen.queryByTestId('concert-preparation')).not.toBeInTheDocument()

    statuses.resolve([ines, leo])
    expect(await screen.findByTestId('concert-preparation')).toBeInTheDocument()
    expect(within(membersBlock()).getByText('Membres: 2')).toBeInTheDocument()
  })
})

describe('Page Préparation — fonction des statuts membres en échec (BAR-965)', () => {
  it('affiche le concert et le matériel ; l’erreur reste limitée au bloc membres', async () => {
    listConcertPreparationMemberStatuses.mockRejectedValue(edgeFunctionError())
    renderPage()

    expect(await screen.findByTestId('concert-preparation')).toBeInTheDocument()
    expect(screen.queryByText('Concert introuvable.')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /Préparation du concert/ })).toBeInTheDocument()
    expect(screen.getByTestId('preparation-status-badge')).toBeInTheDocument()
    // La checklist matériel reste utilisable.
    expect(screen.getAllByTestId('preparation-item')).toHaveLength(1)
    expect(screen.getByTestId('preparation-status-ready')).toBeEnabled()

    // Une seule erreur à l'écran, dans le bloc membres, et pas de notification.
    const block = membersBlock()
    expect(within(block).getByRole('heading', { name: 'Checklist des membres' })).toBeInTheDocument()
    expect(within(block).getByRole('alert')).toHaveTextContent('Impossible de charger la checklist des membres.')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(within(block).getByRole('button', { name: 'Réessayer' })).toBeEnabled()
    expect(toast).not.toHaveBeenCalled()
    // Sans statuts lisibles, pas de compteurs ni de validation qui feraient croire à une liste vide.
    expect(within(block).queryByText(/^Membres:/)).not.toBeInTheDocument()
    expect(within(block).queryByRole('button', { name: "J'ai rempli ma checklist" })).not.toBeInTheDocument()
  })

  it('« Réessayer » relit les statuts et affiche la checklist des membres', async () => {
    const retry = deferred<ConcertPreparationMemberChecklistStatus[]>()
    listConcertPreparationMemberStatuses.mockRejectedValueOnce(edgeFunctionError()).mockReturnValueOnce(retry.promise)
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId('concert-preparation')

    await user.click(within(membersBlock()).getByRole('button', { name: 'Réessayer' }))

    // Relecture en cours : le bloc reste en erreur, le bouton l'indique et ne relance pas.
    const busy = within(membersBlock()).getByRole('button', { name: 'Chargement…' })
    expect(busy).toBeDisabled()
    expect(busy).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByTestId('concert-preparation')).toBeInTheDocument()

    retry.resolve([ines, leo])
    expect(await within(membersBlock()).findByText('Membres: 2')).toBeInTheDocument()
    expect(within(membersBlock()).getByText('Léo')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(listConcertPreparationMemberStatuses).toHaveBeenCalledTimes(2)
    // Seul le bloc a été relu, pas la page.
    expect(getConcert).toHaveBeenCalledTimes(1)
  })

  it('« Réessayer » encore en échec : le bloc reste en erreur et le bouton redevient actif', async () => {
    listConcertPreparationMemberStatuses.mockRejectedValue(edgeFunctionError())
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId('concert-preparation')

    await user.click(within(membersBlock()).getByRole('button', { name: 'Réessayer' }))

    expect(await within(membersBlock()).findByRole('button', { name: 'Réessayer' })).toBeEnabled()
    expect(listConcertPreparationMemberStatuses).toHaveBeenCalledTimes(2)
    expect(within(membersBlock()).getByRole('alert')).toHaveTextContent('Impossible de charger la checklist des membres.')
    expect(screen.getByTestId('concert-preparation')).toBeInTheDocument()
  })
})

// BAR-1033 : un inventaire vide (nouveau groupe) n'est pas « tout le matériel est déjà associé ».
describe('Page Préparation — carte « Associer du matériel »', () => {
  const allAssociated = 'Tout le matériel actif est déjà associé.'
  const emptyInventory = "Aucun matériel actif dans l'inventaire."

  it('inventaire sans matériel actif : le dit et mène à l’inventaire, sans « Tout le matériel actif est déjà associé. »', async () => {
    listAllEquipment.mockResolvedValue([])
    listConcertEquipment.mockResolvedValue([])
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId('concert-preparation')

    expect(screen.getByText(emptyInventory)).toBeInTheDocument()
    expect(screen.queryByText(allAssociated)).not.toBeInTheDocument()
    // Rien à associer : ni liste de choix ni « Ajouter » grisé à côté du lien.
    expect(screen.queryByTestId('preparation-equipment-select')).not.toBeInTheDocument()
    expect(screen.queryByTestId('preparation-add')).not.toBeInTheDocument()
    expect(screen.getByText('Aucun matériel associé à ce concert.')).toBeInTheDocument()

    // Lien pour tous (ici un membre, pas un administrateur) : chacun ajoute son matériel personnel.
    const link = screen.getByRole('link', { name: 'Ajouter du matériel' })
    expect(link).toHaveAttribute('href', '/equipment')
    await user.click(link)
    expect(await screen.findByText('Page inventaire')).toBeInTheDocument()
  })

  it('tout le matériel actif déjà associé : message inchangé, pas de lien vers l’inventaire', async () => {
    // Cas par défaut : le seul matériel actif (Pedalboard) est associé au concert.
    renderPage()
    await screen.findByTestId('concert-preparation')

    expect(screen.getByText(allAssociated)).toBeInTheDocument()
    expect(screen.queryByText(emptyInventory)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Ajouter du matériel' })).not.toBeInTheDocument()
    expect(screen.getByTestId('preparation-add')).toBeDisabled()
    expect(screen.getAllByTestId('preparation-item')).toHaveLength(1)
  })

  it('matériel actif encore à associer : liste de choix et « Ajouter », sans message', async () => {
    listConcertEquipment.mockResolvedValue([])
    renderPage()
    await screen.findByTestId('concert-preparation')

    expect(screen.getByTestId('preparation-equipment-select')).toBeInTheDocument()
    expect(screen.getByTestId('preparation-add')).toBeDisabled()
    expect(screen.queryByText(allAssociated)).not.toBeInTheDocument()
    expect(screen.queryByText(emptyInventory)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Ajouter du matériel' })).not.toBeInTheDocument()
  })
})

// BAR-1040 : un matériel désactivé dans l'inventaire après son association au concert reste
// compté ; sa ligne doit donc rester visible, et l'administrateur doit pouvoir la retirer.
describe('Page Préparation — matériel désactivé encore associé (BAR-1040)', () => {
  // Matériel partagé, stocké chez Léo, désactivé après son association.
  const retiredAmp = {
    id: 'eq2',
    name: 'Ampli Orange',
    owner_type: 'shared',
    owner_id: null,
    stored_at_user_id: 'leo@bandmanager.test',
    is_active: false,
  } as Equipment
  const retiredAmpRow = { ...pedalboardRow, id: 'ce2', equipment_id: 'eq2' } as ConcertEquipment
  const readyPedalboardRow = { ...pedalboardRow, status: 'ready' } as ConcertEquipment
  const genericLabel = "Matériel retiré de l'inventaire"

  // La base renvoie la préparation enregistrée : la page affiche ce statut.
  const echoPreparation = async (input: Record<string, unknown>) => ({
    id: 'prep1',
    reminder_sent_3_days: false,
    reminder_sent_1_day: false,
    created_at: '2026-12-25T10:00:00Z',
    updated_at: '2026-12-25T10:00:00Z',
    ...input,
  })

  // `rows` : le matériel que la RLS laisse lire à l'utilisateur. Comme `listAllEquipment`, le
  // matériel désactivé n'est renvoyé qu'avec `includeInactive`.
  const readableEquipment = (rows: Equipment[]) =>
    listAllEquipment.mockImplementation(async (params?: { includeInactive?: boolean }) =>
      params?.includeInactive ? rows : rows.filter((row) => row.is_active === true)
    )

  const summaryCounters = () => screen.getByTestId('preparation-summary')
  const preparationRow = (name: string) => {
    const row = screen.getAllByTestId('preparation-item').find((item) => within(item).queryByText(name))
    if (!row) throw new Error(`Ligne « ${name} » absente`)
    return row
  }

  it('administrateur : ligne « Désactivé » comptée, la corbeille la retire et la préparation devient complète', async () => {
    auth.isAdmin = true
    // L'administrateur lit tout le matériel, désactivé compris (RLS).
    readableEquipment([pedalboard, retiredAmp])
    listConcertEquipment.mockResolvedValue([readyPedalboardRow, retiredAmpRow])
    deleteConcertEquipment.mockResolvedValue(undefined)
    upsertConcertPreparation.mockImplementation(echoPreparation)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId('concert-preparation')

    expect(listAllEquipment).toHaveBeenCalledWith({ includeInactive: true })
    // Les compteurs correspondent aux lignes affichées.
    expect(screen.getAllByTestId('preparation-item')).toHaveLength(2)
    expect(within(summaryCounters()).getByText('Obligatoires: 2')).toBeInTheDocument()
    expect(within(summaryCounters()).getByText('Prêts: 1')).toBeInTheDocument()
    expect(within(summaryCounters()).getByText('En attente: 1')).toBeInTheDocument()
    expect(screen.getByTestId('preparation-status-badge')).toHaveTextContent('Préparation en cours')

    const ampRow = preparationRow('Ampli Orange')
    expect(within(ampRow).getByTestId('preparation-item-inactive')).toHaveTextContent('Désactivé')
    expect(within(preparationRow('Pedalboard')).queryByTestId('preparation-item-inactive')).not.toBeInTheDocument()
    // Le matériel désactivé n'est pas proposé à l'association.
    expect(screen.getByText('Tout le matériel actif est déjà associé.')).toBeInTheDocument()

    await user.click(within(ampRow).getByRole('button', { name: 'Retirer du concert' }))

    expect(confirm).toHaveBeenCalledWith('Retirer ce matériel du concert ?')
    expect(deleteConcertEquipment).toHaveBeenCalledWith('ce2')
    await waitFor(() =>
      expect(screen.getByTestId('preparation-status-badge')).toHaveTextContent('Préparation complète')
    )
    expect(upsertConcertPreparation).toHaveBeenCalledWith(
      expect.objectContaining({ concert_id: 'c1', status: 'completed', completed_at: expect.any(String) })
    )
    expect(screen.getAllByTestId('preparation-item')).toHaveLength(1)
    expect(screen.queryByText('Ampli Orange')).not.toBeInTheDocument()
    expect(within(summaryCounters()).getByText('Obligatoires: 1')).toBeInTheDocument()
    expect(within(summaryCounters()).getByText('En attente: 0')).toBeInTheDocument()
  })

  it('membre : un matériel partagé désactivé, illisible pour lui, reste compté et affiché sous un libellé générique', async () => {
    // RLS : un membre ne lit pas le matériel partagé désactivé, même avec `includeInactive`.
    readableEquipment([pedalboard])
    listConcertEquipment.mockResolvedValue([readyPedalboardRow, retiredAmpRow])
    renderPage()
    await screen.findByTestId('concert-preparation')

    expect(screen.getAllByTestId('preparation-item')).toHaveLength(2)
    expect(within(summaryCounters()).getByText('Obligatoires: 2')).toBeInTheDocument()
    expect(within(summaryCounters()).getByText('Prêts: 1')).toBeInTheDocument()
    expect(within(summaryCounters()).getByText('En attente: 1')).toBeInTheDocument()
    expect(screen.getByTestId('preparation-status-badge')).toHaveTextContent('Préparation en cours')

    const row = preparationRow(genericLabel)
    expect(within(row).getByTestId('preparation-item-inactive')).toHaveTextContent('Désactivé')
    expect(within(row).getByText('Seul un administrateur peut le retirer du concert.')).toBeInTheDocument()
    // Comme la RLS de `concert_equipment` : ni validation ni retrait pour lui.
    expect(within(row).getByText('Validation restreinte')).toBeInTheDocument()
    for (const name of ['Prêt', 'Problème', 'Manquant', 'En attente']) {
      expect(within(row).getByRole('button', { name })).toBeDisabled()
    }
    expect(screen.queryByRole('button', { name: 'Retirer du concert' })).not.toBeInTheDocument()
  })

  it('membre : son matériel personnel désactivé garde son nom et se valide encore, même sans matériel actif', async () => {
    // RLS : le propriétaire lit son matériel personnel désactivé. C'était le seul matériel actif.
    readableEquipment([{ ...pedalboard, is_active: false }])
    updateConcertEquipment.mockImplementation(async (id: string, patch: Partial<ConcertEquipment>) => ({
      ...pedalboardRow,
      id,
      ...patch,
    }))
    upsertConcertPreparation.mockImplementation(echoPreparation)
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId('concert-preparation')

    // Carte « Associer du matériel » : plus de matériel actif, mais la ligne associée reste visible.
    expect(screen.getByText("Aucun matériel actif dans l'inventaire.")).toBeInTheDocument()
    expect(screen.queryByText('Aucun matériel associé à ce concert.')).not.toBeInTheDocument()
    const row = screen.getByTestId('preparation-item')
    expect(within(row).getByText('Pedalboard')).toBeInTheDocument()
    expect(within(row).queryByText(genericLabel)).not.toBeInTheDocument()
    expect(within(row).getByTestId('preparation-item-inactive')).toHaveTextContent('Désactivé')
    expect(within(row).queryByText('Validation restreinte')).not.toBeInTheDocument()

    await user.click(within(row).getByRole('button', { name: 'Prêt' }))

    expect(updateConcertEquipment).toHaveBeenCalledWith(
      'ce1',
      expect.objectContaining({ status: 'ready', checked_by: 'ines@bandmanager.test' })
    )
    await waitFor(() =>
      expect(screen.getByTestId('preparation-status-badge')).toHaveTextContent('Préparation complète')
    )
    expect(within(summaryCounters()).getByText('Prêts: 1')).toBeInTheDocument()
  })

  // L'administrateur lit aussi le matériel désactivé : il ne doit pas pour autant être proposé.
  it('administrateur : un matériel désactivé non associé n’est pas proposé dans « Associer du matériel »', async () => {
    auth.isAdmin = true
    readableEquipment([pedalboard, retiredAmp])
    renderPage()
    await screen.findByTestId('concert-preparation')

    // Pedalboard est associé, l'ampli désactivé ne compte pas comme matériel à associer.
    expect(screen.getByText('Tout le matériel actif est déjà associé.')).toBeInTheDocument()
    expect(screen.queryByTestId('preparation-equipment-select')).not.toBeInTheDocument()
    expect(screen.getAllByTestId('preparation-item')).toHaveLength(1)
    expect(screen.queryByText('Ampli Orange')).not.toBeInTheDocument()
  })

  it('administrateur : un inventaire où tout est désactivé est un inventaire sans matériel actif', async () => {
    auth.isAdmin = true
    readableEquipment([retiredAmp])
    listConcertEquipment.mockResolvedValue([])
    renderPage()
    await screen.findByTestId('concert-preparation')

    expect(screen.getByText("Aucun matériel actif dans l'inventaire.")).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ajouter du matériel' })).toHaveAttribute('href', '/equipment')
    expect(screen.queryByTestId('preparation-equipment-select')).not.toBeInTheDocument()
    expect(screen.getByText('Aucun matériel associé à ce concert.')).toBeInTheDocument()
  })
})

describe('Page Préparation — « Concert introuvable. » réservé au concert', () => {
  it('concert introuvable ou illisible : « Concert introuvable. »', async () => {
    getConcert.mockRejectedValue(Object.assign(new Error('JSON object requested, multiple (or no) rows returned'), { code: 'PGRST116' }))
    renderPage()

    expect(await screen.findByText('Concert introuvable.')).toBeInTheDocument()
    expect(screen.queryByTestId('concert-preparation')).not.toBeInTheDocument()
    expect(screen.queryByTestId('preparation-members')).not.toBeInTheDocument()
  })

  it('matériel illisible : message de chargement et « Réessayer », jamais « Concert introuvable. »', async () => {
    listAllEquipment.mockRejectedValueOnce(new Error('Failed to fetch'))
    const user = userEvent.setup()
    renderPage()

    const error = await screen.findByTestId('preparation-load-error')
    expect(within(error).getByRole('alert')).toHaveTextContent('Impossible de charger la préparation.')
    expect(screen.queryByText('Concert introuvable.')).not.toBeInTheDocument()

    await user.click(within(error).getByRole('button', { name: 'Réessayer' }))

    expect(await screen.findByTestId('concert-preparation')).toBeInTheDocument()
    expect(screen.getAllByTestId('preparation-item')).toHaveLength(1)
    expect(screen.queryByTestId('preparation-load-error')).not.toBeInTheDocument()
  })
})
