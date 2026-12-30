// BAR-1247 (décision RGPD de BAR-1246) : la page Carte n'appelle plus Google à l'ouverture. Elle
// attend « Afficher la carte », sauf si le membre a choisi « Toujours afficher la carte sur cet
// appareil » (localStorage). `loadGoogleMaps` et l'API Maps sont simulés.
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  loadGoogleMaps: vi.fn(),
  listConcerts: vi.fn(),
  listVenues: vi.fn(),
  toast: vi.fn(),
  mapConstructed: vi.fn(),
}))

vi.mock('@/lib/google-maps-loader', () => ({ loadGoogleMaps: mocks.loadGoogleMaps }))
vi.mock('@/lib/concerts', () => ({ listConcerts: mocks.listConcerts }))
vi.mock('@/lib/venues', () => ({ listVenues: mocks.listVenues }))
vi.mock('@/hooks/use-toast', () => ({ toast: mocks.toast }))

import MapPage from '../page'
import { MAP_AUTOLOAD_STORAGE_KEY } from '@/lib/map-autoload'

const NOTICE = 'La carte est fournie par Google Maps : l’adresse IP de votre appareil est transmise à Google.'
const inAWeek = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString()

function installFakeMaps() {
  class Map {
    constructor() {
      mocks.mapConstructed()
    }
    fitBounds = vi.fn()
    setZoom = vi.fn()
    setCenter = vi.fn()
  }
  class Marker {
    setMap = vi.fn()
    addListener = vi.fn()
  }
  class InfoWindow {
    setContent = vi.fn()
    open = vi.fn()
  }
  class LatLngBounds {
    extend = vi.fn()
  }
  window.google = {
    maps: { Map, Marker, InfoWindow, LatLngBounds, SymbolPath: { CIRCLE: 0 } },
  } as unknown as typeof window.google
}

function renderMap() {
  return render(
    <MemoryRouter>
      <MapPage />
    </MemoryRouter>
  )
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.pushState({}, '', '/map')
  mocks.loadGoogleMaps.mockReset().mockResolvedValue(undefined)
  mocks.mapConstructed.mockReset()
  mocks.toast.mockReset()
  mocks.listConcerts.mockReset().mockResolvedValue([
    { id: 'c1', venue_id: 'v1', status: 'accepted', date_start: inAWeek },
    { id: 'c2', venue_id: 'v2', status: 'contacted', date_start: inAWeek },
  ])
  mocks.listVenues.mockReset().mockResolvedValue([
    { id: 'v1', name: 'Le Bikini', lat: 43.56, lng: 1.48 },
    { id: 'v2', name: 'La Cigale', lat: null, lng: null },
  ])
  installFakeMaps()
})

afterEach(() => {
  delete (window as { google?: unknown }).google
})

describe('Page Carte : Google chargé à la demande (BAR-1247)', () => {
  it('ouverture : aucun appel à Google ; filtres et concerts sans coordonnées utilisables sans la carte', async () => {
    renderMap()

    expect(await screen.findByText('La Cigale')).toBeInTheDocument()
    expect(screen.getByText(NOTICE)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Afficher la carte' })).toBeInTheDocument()
    expect(screen.getByTestId('map-filter-status')).toBeInTheDocument()
    expect(screen.getByTestId('map-filter-period')).toBeInTheDocument()
    expect(screen.getByTestId('map-missing-venues')).toBeInTheDocument()
    expect(screen.queryByTestId('map-canvas')).not.toBeInTheDocument()
    expect(mocks.loadGoogleMaps).not.toHaveBeenCalled()
  })

  it('« Afficher la carte » : chargement une seule fois, puis la carte', async () => {
    const user = userEvent.setup()
    renderMap()

    await user.click(await screen.findByRole('button', { name: 'Afficher la carte' }))

    await waitFor(() => expect(mocks.mapConstructed).toHaveBeenCalledTimes(1))
    expect(mocks.loadGoogleMaps).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('map-canvas')).toBeInTheDocument()
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument()
    // Choix non mémorisé : pas de lien pour le retirer.
    expect(screen.queryByRole('button', { name: 'Ne plus charger la carte automatiquement' })).not.toBeInTheDocument()
    expect(window.localStorage.getItem(MAP_AUTOLOAD_STORAGE_KEY)).toBeNull()
  })

  it('« Toujours afficher la carte sur cet appareil » : chargement dès l’ouverture, jusqu’à « Ne plus charger… »', async () => {
    const user = userEvent.setup()
    const first = renderMap()

    await user.click(await screen.findByRole('checkbox', { name: 'Toujours afficher la carte sur cet appareil' }))
    await user.click(screen.getByRole('button', { name: 'Afficher la carte' }))
    await waitFor(() => expect(mocks.loadGoogleMaps).toHaveBeenCalledTimes(1))
    expect(window.localStorage.getItem(MAP_AUTOLOAD_STORAGE_KEY)).toBe('1')
    first.unmount()

    // Ouverture suivante : la carte se charge au montage, sans geste.
    mocks.loadGoogleMaps.mockClear()
    const second = renderMap()
    await waitFor(() => expect(mocks.loadGoogleMaps).toHaveBeenCalledTimes(1))
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Ne plus charger la carte automatiquement' }))
    expect(window.localStorage.getItem(MAP_AUTOLOAD_STORAGE_KEY)).toBeNull()
    expect(mocks.toast).toHaveBeenCalledWith({ title: 'La carte ne se chargera plus automatiquement' })
    // La carte affichée reste à l'écran.
    expect(screen.getByTestId('map-canvas')).toBeInTheDocument()
    second.unmount()

    // Option retirée : plus de chargement à l'ouverture.
    mocks.loadGoogleMaps.mockClear()
    renderMap()
    expect(await screen.findByText(NOTICE)).toBeInTheDocument()
    expect(await screen.findByText('La Cigale')).toBeInTheDocument()
    expect(mocks.loadGoogleMaps).not.toHaveBeenCalled()
  })

  it('chargement en échec : retour à l’encart avec l’erreur, et nouvel essai possible', async () => {
    const user = userEvent.setup()
    mocks.loadGoogleMaps.mockRejectedValueOnce(new Error('Chargement Google Maps impossible'))
    renderMap()

    await user.click(await screen.findByRole('button', { name: 'Afficher la carte' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Chargement Google Maps impossible')
    expect(screen.queryByTestId('map-canvas')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Afficher la carte' }))
    await waitFor(() => expect(mocks.mapConstructed).toHaveBeenCalledTimes(1))
    expect(mocks.loadGoogleMaps).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
