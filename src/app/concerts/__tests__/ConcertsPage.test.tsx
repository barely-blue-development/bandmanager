// BAR-1231 : en thème clair, la page Concerts affichait des fonds gris (recherche, filtre, cartes,
// cercles des listes vides) et une date illisible, à cause de gris du thème sombre codés en dur.
// Ses couleurs viennent désormais du thème, comme sur les autres pages.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Concert } from '@/lib/concerts'
import type { Venue } from '@/lib/venues'

const listConcerts = vi.fn()
const listVenues = vi.fn()
const listContacts = vi.fn()

vi.mock('@/lib/concerts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/concerts')>()),
  listConcerts: () => listConcerts(),
  createConcert: vi.fn(),
}))
vi.mock('@/lib/venues', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/venues')>()),
  listVenues: () => listVenues(),
}))
vi.mock('@/lib/contacts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/contacts')>()),
  listContacts: () => listContacts(),
}))
vi.mock('@/hooks/useBandName', () => ({ useBandName: () => 'Barely Blue' }))

import ConcertsPage from '../ConcertsPage'

/** Gris de la palette Tailwind (zinc, slate…) : ils ne suivent pas le thème clair / sombre. */
const PALETTE_GREY = /\b(?:zinc|slate|gray|neutral|stone)-\d{2,3}\b/

function hardCodedGreys(root: ParentNode): string[] {
  return Array.from(root.querySelectorAll('*')).flatMap((el) =>
    Array.from(el.classList).filter((c) => PALETTE_GREY.test(c))
  )
}

const venue = (id: string, name: string, city: string) => ({ id, name, city }) as unknown as Venue
const concert = (id: string, venueId: string, dateStart: string, status: Concert['status']) =>
  ({ id, venue_id: venueId, date_start: dateStart, date_end: null, status }) as unknown as Concert

function renderPage() {
  return render(
    <MemoryRouter>
      <ConcertsPage />
    </MemoryRouter>
  )
}

// Journal de chargement de la page (`console.debug`), sans intérêt ici. Seul cet espion est
// restauré : `vi.restoreAllMocks()` casserait les faux `ResizeObserver` de src/test/setup.ts.
let consoleDebug: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  consoleDebug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-30T12:00:00'))
  listConcerts.mockResolvedValue([])
  listVenues.mockResolvedValue([])
  listContacts.mockResolvedValue([])
})

afterEach(() => {
  vi.useRealTimers()
  consoleDebug.mockRestore()
})

describe('ConcertsPage — couleurs du thème (BAR-1231)', () => {
  it('listes vides : aucun gris codé en dur, recherche et filtre aux couleurs du thème', async () => {
    const { container } = renderPage()
    expect(await screen.findByText('Aucun concert à venir')).toBeInTheDocument()
    expect(screen.getByText('Vos concerts passés apparaîtront ici.')).toBeInTheDocument()

    expect(hardCodedGreys(container)).toEqual([])
    for (const field of [screen.getByTestId('concert-search'), screen.getByTestId('concert-status-filter')]) {
      // Bordure du thème (celle des champs de l'appli) et fond qui suit le thème.
      expect(field).toHaveClass('border-input', 'bg-muted/25')
    }
  })

  it('concerts à venir et passés : cartes, date et compteurs aux couleurs du thème', async () => {
    listVenues.mockResolvedValue([venue('v1', 'Le Molodoï', 'Strasbourg'), venue('v2', 'Le Hangar', 'Nantes')])
    listConcerts.mockResolvedValue([
      concert('c1', 'v1', '2027-02-13T20:30:00', 'accepted'),
      concert('c2', 'v2', '2026-11-21T20:00:00', 'cancelled'),
    ])
    const { container } = renderPage()

    const cards = await screen.findAllByTestId('concert-card')
    expect(cards).toHaveLength(2)
    expect(hardCodedGreys(container)).toEqual([])

    // La date et la ville étaient illisibles en clair (gris clair sur fond gris).
    const date = within(cards[0]).getByText(/13 févr\. 2027/)
    expect(date.parentElement).toHaveClass('text-muted-foreground')
    expect(within(cards[0]).getByText('Strasbourg')).toBeInTheDocument()

    // Compteurs « À venir » et « Passés » : pastille `muted` du thème, plus de fond noir en clair.
    const upcoming = screen.getByRole('heading', { name: 'À venir' }).parentElement!
    const past = screen.getByRole('heading', { name: 'Passés' }).parentElement!
    expect(within(upcoming).getByText('1')).toHaveClass('bg-muted', 'text-muted-foreground')
    expect(within(past).getByText('1')).toHaveClass('bg-muted', 'text-muted-foreground')
  })

  it('liste du filtre : fond et survol des listes de l’appli, sans gris codé en dur', async () => {
    // jsdom n'a pas scrollIntoView, que Radix appelle à l'ouverture de la liste : posé le temps du test.
    const nativeScrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: vi.fn() })
    try {
      renderPage()
      await screen.findByText('Aucun concert à venir')
      await userEvent.click(screen.getByTestId('concert-status-filter'))

      const listbox = await screen.findByRole('listbox')
      expect(listbox).toHaveClass('bg-popover')
      expect(hardCodedGreys(listbox.parentElement!)).toEqual([])
      const options = within(listbox).getAllByRole('option')
      expect(options).toHaveLength(7)
      options.forEach((option) => expect(option).toHaveClass('focus:bg-accent'))
    } finally {
      if (nativeScrollIntoView) Object.defineProperty(Element.prototype, 'scrollIntoView', nativeScrollIntoView)
      else delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it('data-testid inchangés pour les specs E2E', async () => {
    renderPage()
    await screen.findByText('Aucun concert à venir')
    for (const id of ['concert-add', 'concert-search', 'concert-status-filter']) {
      expect(screen.getByTestId(id)).toBeInTheDocument()
    }
  })
})
