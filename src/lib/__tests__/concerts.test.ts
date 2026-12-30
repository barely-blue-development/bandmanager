import { beforeEach, describe, expect, it } from 'vitest'

import {
  buildConcertTimeline,
  createCaptationWithExpense,
  createConcert,
  getCaptation,
  getConcertBalance,
  getConcertTotalExpenses,
  getParking,
  listExpenses,
  listLineup,
  upsertParkingWithExpense,
  updateCaptationWithExpense,
  type Concert,
  type ConcertLineup,
} from '../concerts'

describe('concerts helpers', () => {
  it('computes total expenses and balance', () => {
    const total = getConcertTotalExpenses([{ amount: 10 }, { amount: 2.5 }, { amount: null }])
    expect(total).toBe(12.5)
    // getConcertBalance(expensesTotal, incomesTotal)
    expect(getConcertBalance(total, 100)).toBe(87.5)
    expect(getConcertBalance(total, 0)).toBe(-12.5)
  })

  it('builds a sorted timeline (doors/soundcheck/start + lineup)', () => {
    const timeline = buildConcertTimeline({
      concert: { doors_time: '19:00', soundcheck_time: '18:00', concert_start_time: '20:30' } satisfies Pick<
        Concert,
        'doors_time' | 'soundcheck_time' | 'concert_start_time'
      >,
      lineup: [
        {
          id: 'a',
          order_index: 1,
          artist_name: 'Support',
          is_our_band: false,
          slot_start: '20:30',
          slot_end: '21:00',
        },
        {
          id: 'b',
          order_index: 2,
          artist_name: 'Notre groupe',
          is_our_band: true,
          slot_start: '21:15',
          slot_end: '22:00',
        },
      ] satisfies Array<
        Pick<ConcertLineup, 'id' | 'order_index' | 'artist_name' | 'slot_start' | 'slot_end' | 'is_our_band'>
      >,
    })

    expect(timeline.map((t) => t.timeLabel)).toEqual(['18:00', '19:00', '20:30', '20:30', '21:00', '21:15', '22:00'])
    expect(timeline[0].title).toBe('Balance (soundcheck)')
    expect(timeline.some((t) => t.subtitle === 'Notre groupe')).toBe(true)
  })
})

describe('concerts sync (E2E mode)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    window.history.pushState({}, '', '/?__e2e')
  })

  // BAR-1173 : « notre groupe » de la programmation créée avec le concert = groupe du compte.
  it('creates the "our band" lineup row with the band name it is given', async () => {
    localStorage.setItem('band_name', 'Nom saisi sur cet appareil')
    const concert = await createConcert(
      {
        date_start: new Date('2030-01-01T20:00:00Z').toISOString(),
        date_end: null,
        doors_time: null,
        soundcheck_time: null,
        concert_start_time: null,
        status: 'accepted',
        venue_id: null,
        contact_id: null,
        cachet: 0,
        notes: null,
      },
      { bandName: 'Démo' }
    )

    const lineup = await listLineup(concert.id)
    expect(lineup).toHaveLength(1)
    expect(lineup[0]).toMatchObject({ artist_name: 'Démo', is_our_band: true, order_index: 0 })
  })

  it('without a band name, falls back to the name saved on this device', async () => {
    localStorage.setItem('band_name', 'Nom saisi sur cet appareil')
    const concert = await createConcert({
      date_start: new Date('2030-01-01T20:00:00Z').toISOString(),
      date_end: null,
      doors_time: null,
      soundcheck_time: null,
      concert_start_time: null,
      status: 'accepted',
      venue_id: null,
      contact_id: null,
      cachet: 0,
      notes: null,
    })

    const lineup = await listLineup(concert.id)
    expect(lineup[0]).toMatchObject({ artist_name: 'Nom saisi sur cet appareil', is_our_band: true })
  })

  it('syncs parking price with a transaction', async () => {
    const concert = await createConcert({
      date_start: new Date('2030-01-01T20:00:00Z').toISOString(),
      date_end: null,
      doors_time: '19:00',
      soundcheck_time: '18:00',
      concert_start_time: '20:30',
      status: 'accepted',
      venue_id: null,
      contact_id: null,
      cachet: 100,
      notes: null,
    })

    await upsertParkingWithExpense(concert.id, { status: 'reserved', price: 10, address: 'Parking test' })

    const parking = await getParking(concert.id)
    expect(parking?.transaction_id).toBeTruthy()

    const expenses = await listExpenses(concert.id)
    const parkingExpense = expenses.find((e) => e.source_table === 'concert_parking')
    expect(parkingExpense?.amount).toBe(10)
    expect(parkingExpense?.source_table).toBe('concert_parking')

    await upsertParkingWithExpense(concert.id, { price: 0 })

    const parkingAfter = await getParking(concert.id)
    expect(parkingAfter?.transaction_id).toBeNull()

    const expensesAfter = await listExpenses(concert.id)
    expect(expensesAfter.find((e) => e.source_table === 'concert_parking')).toBeUndefined()
  })

  it('parking : `lat`/`lng` à null effacent les coordonnées, absents les gardent (BAR-1247)', async () => {
    const concert = await createConcert({
      date_start: new Date('2030-01-01T20:00:00Z').toISOString(),
      date_end: null,
      doors_time: null,
      soundcheck_time: null,
      concert_start_time: null,
      status: 'accepted',
      venue_id: null,
      contact_id: null,
      cachet: null,
      notes: null,
    })

    await upsertParkingWithExpense(concert.id, { address: 'Parking A', lat: 45.1, lng: 4.2 })
    await upsertParkingWithExpense(concert.id, { notes: 'Badge à l’accueil' })
    expect(await getParking(concert.id)).toMatchObject({ address: 'Parking A', lat: 45.1, lng: 4.2 })

    // Nouvelle adresse dont le géocodage a échoué : enregistrée sans coordonnées.
    await upsertParkingWithExpense(concert.id, { address: 'Parking B', lat: null, lng: null })
    expect(await getParking(concert.id)).toMatchObject({ address: 'Parking B', lat: null, lng: null })
  })

  it('syncs paid captation with a transaction and removes it when unpaid', async () => {
    const concert = await createConcert({
      date_start: new Date('2030-01-01T20:00:00Z').toISOString(),
      date_end: null,
      doors_time: null,
      soundcheck_time: null,
      concert_start_time: null,
      status: 'accepted',
      venue_id: null,
      contact_id: null,
      cachet: 0,
      notes: null,
    })

    const captation = await createCaptationWithExpense({
      concert_id: concert.id,
      type: 'photo',
      contact_id: null,
      contact_name: 'Photographe',
      contact_email: null,
      contact_phone: null,
      is_paid: true,
      amount: 50,
      notes: null,
    })

    expect(captation.transaction_id).toBeTruthy()
    let expenses = await listExpenses(concert.id)
    expect(expenses.find((e) => e.source_table === 'concert_captation')?.amount).toBe(50)

    await updateCaptationWithExpense(captation.id, { amount: 70 })
    expenses = await listExpenses(concert.id)
    expect(expenses.find((e) => e.source_table === 'concert_captation')?.amount).toBe(70)

    await updateCaptationWithExpense(captation.id, { is_paid: false })
    expenses = await listExpenses(concert.id)
    expect(expenses.find((e) => e.source_table === 'concert_captation')).toBeUndefined()

    const capAfter = await getCaptation(captation.id)
    expect(capAfter?.transaction_id).toBeNull()
  })
})
