// BAR-1247 (décision RGPD de BAR-1246) : l'API Google des suggestions ne se charge qu'à la première
// saisie d'au moins 3 caractères, après le délai de frappe ; jamais à l'ouverture du formulaire.
// `loadGoogleMaps` et les services Places sont simulés.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ loadGoogleMaps: vi.fn(), getPlacePredictions: vi.fn() }))

vi.mock('@/lib/google-maps-loader', () => ({ loadGoogleMaps: mocks.loadGoogleMaps }))

import { PlaceAutocomplete } from '../place-autocomplete'

const NOTICE = 'Suggestions d’adresse fournies par Google'

function installFakePlaces() {
  class AutocompleteService {
    getPlacePredictions = mocks.getPlacePredictions
  }
  class PlacesService {
    getDetails = vi.fn()
  }
  window.google = { maps: { places: { AutocompleteService, PlacesService } } } as unknown as typeof window.google
}

function Field() {
  const [value, setValue] = useState('')
  return (
    <PlaceAutocomplete
      aria-label="Nom"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onPlaceSelect={() => {}}
    />
  )
}

function setup() {
  const view = render(<Field />)
  const input = screen.getByRole('textbox', { name: 'Nom' })
  /** Saisie du membre : chaque valeur est une frappe (le champ est contrôlé). */
  const type = (...values: string[]) => values.forEach((value) => fireEvent.change(input, { target: { value } }))
  return { input, type, ...view }
}

/** Fin du délai de frappe (300 ms), puis du chargement simulé et des suggestions. */
async function afterDebounce() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300)
  })
  await act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve()
  })
}

beforeEach(() => {
  // Horloge entièrement simulée : le délai de frappe ne s'écoule que dans `afterDebounce()`.
  vi.useFakeTimers()
  mocks.loadGoogleMaps.mockReset().mockResolvedValue(undefined)
  mocks.getPlacePredictions.mockReset().mockImplementation((request: { input: string }, callback) =>
    callback(
      [
        {
          description: `${request.input}, Toulouse`,
          place_id: 'p1',
          structured_formatting: { main_text: 'Le Bikini', secondary_text: 'Ramonville-Saint-Agne' },
          matched_substrings: [],
        },
      ],
      'OK'
    )
  )
  installFakePlaces()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (window as { google?: unknown }).google
})

describe('PlaceAutocomplete : chargement de Google à la demande (BAR-1247)', () => {
  it('montage du champ : aucun chargement, mention discrète liée au champ', async () => {
    const { input } = setup()
    await afterDebounce()

    expect(mocks.loadGoogleMaps).not.toHaveBeenCalled()
    const notice = screen.getByText(NOTICE)
    expect(input).toHaveAttribute('aria-describedby', expect.stringContaining(notice.id))
  })

  it('moins de 3 caractères : toujours rien', async () => {
    const { type } = setup()
    type('B', 'Bi', 'Bi  ')
    await afterDebounce()

    expect(mocks.loadGoogleMaps).not.toHaveBeenCalled()
    expect(mocks.getPlacePredictions).not.toHaveBeenCalled()
  })

  it('première saisie de 3 caractères : chargement après le délai de frappe, une seule fois', async () => {
    const { type } = setup()
    type('B', 'Bi', 'Bik')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(299)
    })
    expect(mocks.loadGoogleMaps).not.toHaveBeenCalled()

    await afterDebounce()
    expect(mocks.loadGoogleMaps).toHaveBeenCalledTimes(1)
    expect(mocks.getPlacePredictions).toHaveBeenLastCalledWith({ input: 'Bik' }, expect.any(Function))
    expect(screen.getByRole('option', { name: /Le Bikini/ })).toBeInTheDocument()

    type('Biki', 'Bikin', 'Bikini')
    await afterDebounce()
    expect(mocks.loadGoogleMaps).toHaveBeenCalledTimes(1)
    expect(mocks.getPlacePredictions).toHaveBeenLastCalledWith({ input: 'Bikini' }, expect.any(Function))
  })

  it('chargement en échec : champ texte normal, sans erreur ni nouvel essai', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.loadGoogleMaps.mockRejectedValue(new Error('Chargement Google Maps impossible'))
    const { input, type } = setup()

    type('Bikini')
    await afterDebounce()
    type('Bikini Toulouse')
    await afterDebounce()

    expect(input).toHaveValue('Bikini Toulouse')
    expect(mocks.loadGoogleMaps).toHaveBeenCalledTimes(1)
    expect(mocks.getPlacePredictions).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('formulaire fermé pendant le délai de frappe : aucun chargement après coup', async () => {
    const { type, unmount } = setup()
    type('Bik')
    unmount()
    await afterDebounce()

    expect(mocks.loadGoogleMaps).not.toHaveBeenCalled()
  })
})
