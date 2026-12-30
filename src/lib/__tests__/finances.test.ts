import { describe, expect, it } from 'vitest'

import type { ConcertTransaction } from '../concerts'
import { getTransactionDirection, summarizeTransactions } from '../finances'

function makeTransaction(overrides: Partial<ConcertTransaction>): ConcertTransaction {
  return {
    id: overrides.id ?? crypto.randomUUID(),
    band_id: 'b1',
    concert_id: overrides.concert_id ?? 'concert-1',
    payer: overrides.payer ?? 'Tiers',
    payer_type: overrides.payer_type ?? 'external',
    beneficiary: overrides.beneficiary ?? 'Notre groupe',
    beneficiary_type: overrides.beneficiary_type ?? 'band',
    amount: overrides.amount ?? 0,
    reimbursable: overrides.reimbursable ?? false,
    description: overrides.description ?? null,
    source_id: overrides.source_id ?? null,
    source_table: overrides.source_table ?? null,
    created_at: overrides.created_at ?? null,
    created_by: overrides.created_by ?? null,
    updated_at: overrides.updated_at ?? null,
  }
}

describe('finance helpers', () => {
  it('computes tricount-like totals and consolidated flows', () => {
    const transactions = [
      makeTransaction({ payer: 'Public', beneficiary: 'Barely Blue', amount: 411 }),
      makeTransaction({ payer: 'Public', beneficiary: 'Barely Blue', amount: 380 }),
      makeTransaction({ payer: 'Le Klub', beneficiary: 'Barely Blue', amount: 88 }),
      makeTransaction({ payer: 'Public', beneficiary: 'Barely Blue', amount: 75 }),
      makeTransaction({ payer: 'DD', payer_type: 'member', beneficiary: 'Le Klub', beneficiary_type: 'external', amount: 180, reimbursable: true }),
      makeTransaction({ payer: 'Barely Blue', payer_type: 'band', beneficiary: 'Le Klub', beneficiary_type: 'external', amount: 180 }),
      makeTransaction({ payer: 'Barely Blue', payer_type: 'band', beneficiary: 'Le Klub', beneficiary_type: 'external', amount: 40 }),
      makeTransaction({ payer: 'Barely Blue', payer_type: 'band', beneficiary: 'Parking', beneficiary_type: 'external', amount: 19 }),
      makeTransaction({ payer: 'Barely Blue', payer_type: 'band', beneficiary: 'Veys', beneficiary_type: 'external', amount: 100 }),
      makeTransaction({ payer: 'Barely Blue', payer_type: 'band', beneficiary: 'Laces', beneficiary_type: 'external', amount: 118.65 }),
    ]

    const summary = summarizeTransactions(transactions, 'Barely Blue')

    expect(summary.revenueTotal).toBe(954)
    expect(summary.expensesTotal).toBe(637.65)
    expect(summary.balance).toBeCloseTo(316.35, 2)

    expect(Object.fromEntries(summary.consolidatedFlows.map((flow) => [`${flow.leftParty}|${flow.rightParty}`, flow.amount]))).toEqual({
      'Public|Barely Blue': 866,
      'Le Klub|Barely Blue': -132,
      'Le Klub|DD': -180,
      'Parking|Barely Blue': -19,
      'Veys|Barely Blue': -100,
      'Laces|Barely Blue': -118.65,
    })

    expect(summary.memberBalances).toEqual([{ member: 'DD', balance: 180 }])
  })

  it('classifies only flows crossing the group boundary', () => {
    expect(
      getTransactionDirection(
        makeTransaction({ payer: 'Public', payer_type: 'external', beneficiary: 'Barely Blue', beneficiary_type: 'band', amount: 10 })
      )
    ).toBe('income')

    expect(
      getTransactionDirection(
        makeTransaction({ payer: 'Barely Blue', payer_type: 'band', beneficiary: 'Le Klub', beneficiary_type: 'external', amount: 10 })
      )
    ).toBe('expense')

    expect(
      getTransactionDirection(
        makeTransaction({ payer: 'Barely Blue', payer_type: 'band', beneficiary: 'DD', beneficiary_type: 'member', amount: 10 })
      )
    ).toBe('neutral')
  })
})