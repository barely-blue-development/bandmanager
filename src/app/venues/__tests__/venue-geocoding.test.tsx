// BAR-1247 (décision RGPD de BAR-1246) : enregistrement d'un lieu.
// - le formulaire ne charge pas Google à son ouverture ;
// - en modification, l'adresse ne repart chez Google que si elle a changé ou si les coordonnées manquent ;
// - un échec du géocodage n'empêche plus l'enregistrement : lieu sans coordonnées, et message.
// `loadGoogleMaps` et le géocodeur Google (google.maps.Geocoder) sont simulés ; l'écriture est espionnée.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  loadGoogleMaps: vi.fn(),
  geocode: vi.fn(),
  toast: vi.fn(),
  listVenues: vi.fn(),
  getVenue: vi.fn(),
  createVenue: vi.fn(),
  updateVenue: vi.fn(),
  listContacts: vi.fn(),
  listVenueContactsByVenue: vi.fn(),
}))

vi.mock('@/lib/google-maps-loader', () => ({ loadGoogleMaps: mocks.loadGoogleMaps }))
vi.mock('@/hooks/use-toast', () => ({ toast: mocks.toast }))
vi.mock('@/lib/venues', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/venues')>()),
  listVenues: mocks.listVenues,
  getVenue: mocks.getVenue,
  createVenue: mocks.createVenue,
  updateVenue: mocks.updateVenue,
  deleteVenue: vi.fn(),
}))
vi.mock('@/lib/contacts', () => ({ listContacts: mocks.listContacts }))
vi.mock('@/lib/venue-contacts', () => ({
  addVenueContact: vi.fn(),
  removeVenueContact: vi.fn(),
  listVenueContactsByVenue: mocks.listVenueContactsByVenue,
}))

import { GEOCODE_FAILED_MESSAGE } from '@/lib/google-maps'
import { VenueDetailsPage } from '../VenueDetailsPage'
import { VenuesPage } from '../VenuesPage'

const savedVenue = {
  id: 'v1',
  name: 'Le Bikini',
  type: 'salle',
  address: 'Rue Théodore Monod',
  postal_code: '31520',
  city: 'Ramonville-Saint-Agne',
  country: 'France',
  lat: 43.54,
  lng: 1.48,
  capacity: 1500,
  website: null,
  phone: null,
  email: null,
  instagram: null,
  notes: null,
}

const geocoded = (lat: number, lng: number) => ({ results: [{ geometry: { location: { lat: () => lat, lng: () => lng } } }] })

beforeEach(() => {
  window.sessionStorage.clear()
  window.history.pushState({}, '', '/venues')
  mocks.loadGoogleMaps.mockReset().mockResolvedValue(undefined)
  mocks.geocode.mockReset().mockResolvedValue(geocoded(43.6, 1.44))
  mocks.toast.mockReset()
  mocks.listVenues.mockReset().mockResolvedValue([])
  mocks.getVenue.mockReset().mockResolvedValue(savedVenue)
  mocks.createVenue.mockReset().mockImplementation(async (input: object) => ({ id: 'new', ...input }))
  mocks.updateVenue.mockReset().mockImplementation(async (id: string, patch: object) => ({ id, ...patch }))
  mocks.listContacts.mockReset().mockResolvedValue([])
  mocks.listVenueContactsByVenue.mockReset().mockResolvedValue([])
  class FakeGeocoder {
    geocode = mocks.geocode
  }
  window.google = { maps: { Geocoder: FakeGeocoder } } as unknown as typeof window.google
})

afterEach(() => {
  vi.restoreAllMocks()
  delete (window as { google?: unknown }).google
})

async function openCreateForm() {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <VenuesPage />
    </MemoryRouter>
  )
  await screen.findByText('Aucun lieu')
  await user.click(screen.getByTestId('venue-add'))
  await screen.findByRole('dialog')
  return user
}

async function openEditForm(venue: object = savedVenue) {
  mocks.getVenue.mockResolvedValue(venue)
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/venues/v1']}>
      <Routes>
        <Route path="/venues/:id" element={<VenueDetailsPage />} />
      </Routes>
    </MemoryRouter>
  )
  await user.click(await screen.findByTestId('venue-edit'))
  await screen.findByRole('dialog')
  return user
}

describe('Création d’un lieu (BAR-1247)', () => {
  it('ouverture du formulaire : aucun appel à Google', async () => {
    await openCreateForm()
    expect(screen.getByText('Suggestions d’adresse fournies par Google')).toBeInTheDocument()
    expect(mocks.loadGoogleMaps).not.toHaveBeenCalled()
  })

  it('ville saisie sans suggestion choisie : géocodée, lieu créé avec ses coordonnées', async () => {
    const user = await openCreateForm()
    await user.type(screen.getByTestId('venue-name'), 'Le Bikini')
    await user.type(screen.getByTestId('venue-city'), 'Toulouse')
    await user.click(screen.getByTestId('venue-submit'))

    await waitFor(() => expect(mocks.createVenue).toHaveBeenCalledTimes(1))
    expect(mocks.geocode).toHaveBeenCalledWith({ address: 'Toulouse' })
    expect(mocks.createVenue).toHaveBeenCalledWith(expect.objectContaining({ name: 'Le Bikini', lat: 43.6, lng: 1.44 }))
    expect(mocks.toast).toHaveBeenCalledWith({ title: 'Lieu créé' })
  })

  it('géocodage en échec : createVenue quand même appelé, sans coordonnées, avec le message', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.geocode.mockRejectedValue(new Error('REQUEST_DENIED'))
    const user = await openCreateForm()
    await user.type(screen.getByTestId('venue-name'), 'Le Bikini')
    await user.type(screen.getByTestId('venue-city'), 'Toulouse')
    await user.click(screen.getByTestId('venue-submit'))

    await waitFor(() => expect(mocks.createVenue).toHaveBeenCalledTimes(1))
    expect(mocks.createVenue).toHaveBeenCalledWith(expect.objectContaining({ city: 'Toulouse', lat: null, lng: null }))
    expect(mocks.toast).toHaveBeenCalledWith({ title: 'Lieu créé', description: GEOCODE_FAILED_MESSAGE })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})

describe('Modification d’un lieu (BAR-1247)', () => {
  it('sans changement d’adresse : aucun géocodage, coordonnées gardées', async () => {
    const user = await openEditForm()
    await user.type(screen.getByLabelText('Notes'), 'Accès artistes par la rue arrière')
    await user.click(screen.getByTestId('venue-submit'))

    await waitFor(() => expect(mocks.updateVenue).toHaveBeenCalledTimes(1))
    expect(mocks.geocode).not.toHaveBeenCalled()
    expect(mocks.loadGoogleMaps).not.toHaveBeenCalled()
    expect(mocks.updateVenue).toHaveBeenCalledWith(
      'v1',
      expect.objectContaining({ notes: 'Accès artistes par la rue arrière', lat: 43.54, lng: 1.48 })
    )
    expect(mocks.toast).toHaveBeenCalledWith({ title: 'Lieu modifié' })
  })

  it('ville modifiée : adresse complète géocodée une fois', async () => {
    const user = await openEditForm()
    await user.clear(screen.getByTestId('venue-city'))
    await user.type(screen.getByTestId('venue-city'), 'Toulouse')
    await user.click(screen.getByTestId('venue-submit'))

    await waitFor(() => expect(mocks.updateVenue).toHaveBeenCalledTimes(1))
    expect(mocks.geocode).toHaveBeenCalledTimes(1)
    expect(mocks.geocode).toHaveBeenCalledWith({ address: 'Rue Théodore Monod, 31520, Toulouse, France' })
    expect(mocks.updateVenue).toHaveBeenCalledWith('v1', expect.objectContaining({ city: 'Toulouse', lat: 43.6, lng: 1.44 }))
  })

  it('coordonnées manquantes : géocodage, même sans changement d’adresse', async () => {
    const user = await openEditForm({ ...savedVenue, lat: null, lng: null })
    await user.type(screen.getByLabelText('Notes'), 'RAS')
    await user.click(screen.getByTestId('venue-submit'))

    await waitFor(() => expect(mocks.updateVenue).toHaveBeenCalledTimes(1))
    expect(mocks.geocode).toHaveBeenCalledTimes(1)
    expect(mocks.updateVenue).toHaveBeenCalledWith('v1', expect.objectContaining({ lat: 43.6, lng: 1.44 }))
  })

  it('géocodage en échec : updateVenue quand même appelé, sans coordonnées, avec le message', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.geocode.mockRejectedValue(new Error('ZERO_RESULTS'))
    const user = await openEditForm()
    await user.clear(screen.getByTestId('venue-city'))
    await user.type(screen.getByTestId('venue-city'), 'Toulouse')
    await user.click(screen.getByTestId('venue-submit'))

    await waitFor(() => expect(mocks.updateVenue).toHaveBeenCalledTimes(1))
    // Les anciennes coordonnées ne correspondent plus à la nouvelle adresse : elles ne sont pas gardées.
    expect(mocks.updateVenue).toHaveBeenCalledWith('v1', expect.objectContaining({ city: 'Toulouse', lat: null, lng: null }))
    expect(mocks.toast).toHaveBeenCalledWith({ title: 'Lieu modifié', description: GEOCODE_FAILED_MESSAGE })
  })
})
