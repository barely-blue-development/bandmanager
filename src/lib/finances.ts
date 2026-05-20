import type { ConcertTransaction, TransactionPartyType } from '@/lib/concerts'

export type FinanceFlowRow = {
  key: string
  leftParty: string
  leftType: TransactionPartyType
  rightParty: string
  rightType: TransactionPartyType
  amount: number
}

export type FinanceMemberBalance = {
  member: string
  balance: number
}

export type FinanceSummary = {
  revenueTotal: number
  expensesTotal: number
  balance: number
  consolidatedFlows: FinanceFlowRow[]
  memberBalances: FinanceMemberBalance[]
}

function isExternalParty(type: TransactionPartyType) {
  return type === 'external'
}

function isInternalParty(type: TransactionPartyType) {
  return type === 'band' || type === 'member'
}

function normalizePartyName(name: string | null | undefined, type: TransactionPartyType, bandName: string) {
  const trimmed = (name ?? '').trim()
  if (type === 'band') return bandName
  if (trimmed) return trimmed
  if (type === 'member') return 'Membre'
  return 'Tiers'
}

export function getBandDisplayName() {
  if (typeof window === 'undefined') return 'Notre groupe'
  return localStorage.getItem('band_name') || 'Notre groupe'
}

function toExternalInternalFlow(transaction: ConcertTransaction, bandName: string): FinanceFlowRow | null {
  const payerIsExternal = isExternalParty(transaction.payer_type)
  const beneficiaryIsExternal = isExternalParty(transaction.beneficiary_type)
  const payerIsInternal = isInternalParty(transaction.payer_type)
  const beneficiaryIsInternal = isInternalParty(transaction.beneficiary_type)

  if (!(payerIsExternal && beneficiaryIsInternal) && !(payerIsInternal && beneficiaryIsExternal)) {
    return null
  }

  if (payerIsExternal) {
    const leftParty = normalizePartyName(transaction.payer, transaction.payer_type, bandName)
    const rightParty = normalizePartyName(transaction.beneficiary, transaction.beneficiary_type, bandName)
    return {
      key: `${transaction.payer_type}:${leftParty}=>${transaction.beneficiary_type}:${rightParty}`,
      leftParty,
      leftType: transaction.payer_type,
      rightParty,
      rightType: transaction.beneficiary_type,
      amount: Number(transaction.amount ?? 0),
    }
  }

  const leftParty = normalizePartyName(transaction.beneficiary, transaction.beneficiary_type, bandName)
  const rightParty = normalizePartyName(transaction.payer, transaction.payer_type, bandName)
  return {
    key: `${transaction.beneficiary_type}:${leftParty}=>${transaction.payer_type}:${rightParty}`,
    leftParty,
    leftType: transaction.beneficiary_type,
    rightParty,
    rightType: transaction.payer_type,
    amount: -Number(transaction.amount ?? 0),
  }
}

export function summarizeTransactions(transactions: ConcertTransaction[], bandName = getBandDisplayName()): FinanceSummary {
  const consolidated = new Map<string, FinanceFlowRow>()
  const memberBalances = new Map<string, number>()

  let revenueTotal = 0
  let expensesTotal = 0

  for (const transaction of transactions) {
    const flow = toExternalInternalFlow(transaction, bandName)
    if (!flow) continue

    if (flow.amount >= 0) {
      revenueTotal += flow.amount
    } else {
      expensesTotal += Math.abs(flow.amount)
    }

    const existing = consolidated.get(flow.key)
    if (existing) {
      existing.amount += flow.amount
    } else {
      consolidated.set(flow.key, { ...flow })
    }

    if (flow.rightType === 'member') {
      memberBalances.set(flow.rightParty, (memberBalances.get(flow.rightParty) ?? 0) - flow.amount)
    }
  }

  return {
    revenueTotal,
    expensesTotal,
    balance: revenueTotal - expensesTotal,
    consolidatedFlows: [...consolidated.values()]
      .filter((flow) => Math.abs(flow.amount) > 0)
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || a.leftParty.localeCompare(b.leftParty) || a.rightParty.localeCompare(b.rightParty)),
    memberBalances: [...memberBalances.entries()]
      .map(([member, balance]) => ({ member, balance }))
      .filter((entry) => Math.abs(entry.balance) > 0)
      .sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance) || a.member.localeCompare(b.member)),
  }
}

export function getTransactionDirection(transaction: ConcertTransaction) {
  const payerIsExternal = isExternalParty(transaction.payer_type)
  const beneficiaryIsExternal = isExternalParty(transaction.beneficiary_type)

  if (payerIsExternal && !beneficiaryIsExternal) return 'income'
  if (!payerIsExternal && beneficiaryIsExternal) return 'expense'
  return 'neutral'
}

export function getTransactionPartiesLabel(transaction: ConcertTransaction, bandName = getBandDisplayName()) {
  const payer = normalizePartyName(transaction.payer, transaction.payer_type, bandName)
  const beneficiary = normalizePartyName(transaction.beneficiary, transaction.beneficiary_type, bandName)
  return `${payer} -> ${beneficiary}`
}