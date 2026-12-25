import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import vecteurs from '@/test/decisions-lot6/vecteurs.json'
import type { Json } from '@/types/supabase'
import { MESSAGE_BULLETIN_REFUSE, anonymousSendOutcome, messageErreurDecision } from '../decision-errors'
import {
  E2E_ANONYMOUS_IDS,
  E2E_DECISIONS_KEY,
  E2E_LOT6_IDS,
  E2E_NOMINATIVE_OPEN_ID,
  E2E_OVERDUE_DEADLINE,
  e2eAddVersion,
  e2eCastAnonymousBallot,
  e2eCastBallot,
  e2eCastNominativeVote,
  e2eCloseAnonymous,
  e2eClosePreference,
  e2eCreateDecision,
  e2eListParticipations,
  e2eListVoters,
  e2eReadableVotes,
  e2eRetractVote,
  readE2EDecisions,
  seedE2EDecisions,
  writeE2EDecisions,
  type E2EDecisionsDb,
} from '../e2e-decisions'

const ids = E2E_ANONYMOUS_IDS
const ANONYMES = new Set<string>(Object.values(ids))
/** Membre connecté du harnais (`getE2EUser`). */
const MOI = 'e2e@example.com'
const v1 = (id: string) => `${id}-v1`
/** Identifiant d'une option de la V1 amorcée (`<décision>-o<n>`). */
const o = (id: string, n: number) => `${id}-o${n}`

/** Erreur levée par `fn` (le test échoue si rien n'est levé). */
function thrown(fn: () => unknown): unknown {
  try {
    fn()
  } catch (e) {
    return e
  }
  throw new Error('aucune erreur levée')
}

/** Refus de la base simulée : errcode et message (le code seul, contrat BAR-410 §3.1). */
function refus(fn: () => unknown) {
  const e = thrown(fn) as { code?: unknown; message?: unknown }
  return { code: e.code, message: e.message }
}

const stockage = () => window.localStorage.getItem(E2E_DECISIONS_KEY)
const miennes = (id: string) => e2eListParticipations(id).filter((p) => p.voter_email === MOI)

let onLine: { mockRestore: () => void } | null = null
function horsLigne() {
  onLine = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
}
function enLigne() {
  onLine?.mockRestore()
  onLine = null
}

beforeEach(() => {
  window.localStorage.clear()
  window.__e2eAnonymousFault = undefined
  window.__e2eVotersFault = undefined
})

afterEach(() => {
  enLigne()
  // Relecture en échec restée armée (`lost_response_offline`, état du module) : purgée ici.
  try {
    e2eListParticipations()
  } catch {
    // relecture en échec consommée
  }
  window.__e2eAnonymousFault = undefined
  window.__e2eVotersFault = undefined
  window.localStorage.clear()
})

describe('harnais E2E : amorce des votes anonymes (BAR-413)', () => {
  it('identifiants stables, cités par les specs de Rached et la PR', () => {
    expect(E2E_ANONYMOUS_IDS).toEqual({
      open: 'e2e-anon-pour',
      openAvailability: 'e2e-anon-dispo',
      openChoice: 'e2e-anon-choix',
      openRating: 'e2e-anon-note',
      voted: 'e2e-anon-vote',
      closed: 'e2e-anon-close',
      withheld: 'e2e-anon-close-2',
      twoVotes: 'e2e-anon-2votes',
      threeVotes: 'e2e-anon-3votes',
      overdueDeadline: 'e2e-anon-retard',
      overdueAllVoted: 'e2e-anon-tous-retard',
    })
    const db = seedE2EDecisions()
    for (const id of ANONYMES) {
      expect(db.decisions.find((d) => d.id === id)?.privacy, id).toBe('anonymous')
      expect(db.versions.filter((v) => v.decision_id === id).map((v) => v.id), id).toEqual([v1(id)])
    }
  })

  it('S1 ouverte sans mon vote, S2 votée par moi : qui a voté, jamais quoi', () => {
    const db = seedE2EDecisions()
    const qui = (id: string) => (db.participations ?? []).filter((p) => p.decision_id === id).map((p) => p.voter_email)
    expect(qui(ids.open)).toEqual(['leo@example.com'])
    for (const id of [ids.openAvailability, ids.openChoice, ids.openRating]) expect(qui(id), id).toEqual([])
    expect(qui(ids.voted)).toEqual([MOI, 'max@example.com'])
    expect(qui(ids.twoVotes)).toEqual(['leo@example.com', 'nina@example.com'])
    expect(qui(ids.threeVotes)).toEqual(['leo@example.com', 'max@example.com', 'nina@example.com'])
    // Une participation ne porte que qui et quand.
    for (const p of db.participations ?? []) expect(Object.keys(p).sort()).toEqual(['created_at', 'decision_id', 'voter_email'])
    // Aucun bulletin nominatif sur une décision anonyme ; aucun résultat avant la clôture.
    expect(db.votes.filter((v) => ANONYMES.has(v.decision_id))).toEqual([])
    const ouvertes = db.decisions.filter((d) => ANONYMES.has(d.id) && d.status === 'open')
    expect(ouvertes.map((d) => d.id).sort()).toEqual(
      [
        ids.open,
        ids.openAvailability,
        ids.openChoice,
        ids.openRating,
        ids.voted,
        ids.twoVotes,
        ids.threeVotes,
        ids.overdueDeadline,
        ids.overdueAllVoted,
      ].sort()
    )
    expect(db.results.filter((r) => ouvertes.some((d) => d.id === r.decision_id))).toEqual([])
    // Pas d'échéance, ou une échéance fixe déjà passée : l'état ne dépend pas du jour où la spec tourne (BAR-215).
    for (const d of ouvertes) expect(d.deadline, d.id).toBe(d.id === ids.overdueDeadline ? E2E_OVERDUE_DEADLINE : null)
  })

  it('clôture automatique en retard (BAR-478) : dates fixes et passées, décisions toujours ouvertes', () => {
    const db = seedE2EDecisions()
    const qui = (id: string) => (db.participations ?? []).filter((p) => p.decision_id === id)
    // Échéance dépassée depuis le 10/12 : la base aurait dû clore, rien n'est publié.
    expect(db.decisions.find((d) => d.id === ids.overdueDeadline)).toMatchObject({
      status: 'open',
      privacy: 'anonymous',
      deadline: '2026-12-10T18:00:00.000Z',
    })
    expect(qui(ids.overdueDeadline).map((p) => p.voter_email)).toEqual(['leo@example.com', 'max@example.com', 'nina@example.com'])
    // Tous ont voté (les 5 membres actifs du harnais, moi compris), clôture « tous ont voté » attendue.
    expect(db.decisions.find((d) => d.id === ids.overdueAllVoted)).toMatchObject({
      status: 'open',
      privacy: 'anonymous',
      auto_close_when_all_voted: true,
      deadline: null,
    })
    expect(qui(ids.overdueAllVoted).map((p) => p.voter_email)).toEqual([
      MOI,
      'leo@example.com',
      'max@example.com',
      'nina@example.com',
      'sam@example.com',
    ])
    // Heures fixes, toutes avant l'échéance la plus ancienne : rien ne dépend de `Date.now()`.
    for (const p of [...qui(ids.overdueDeadline), ...qui(ids.overdueAllVoted)]) {
      expect(new Date(p.created_at).getTime()).toBeLessThan(new Date(E2E_OVERDUE_DEADLINE).getTime())
    }
    expect(db.results.filter((r) => r.decision_id === ids.overdueDeadline || r.decision_id === ids.overdueAllVoted)).toEqual([])
  })

  it('S3 close : 3 participations, résultat publié en agrégat seul (aucune répartition)', () => {
    const db = seedE2EDecisions()
    expect(db.decisions.find((d) => d.id === ids.closed)).toMatchObject({ status: 'closed', vote_system: 'availability' })
    expect((db.participations ?? []).filter((p) => p.decision_id === ids.closed)).toHaveLength(3)
    const r = db.results.find((x) => x.decision_id === ids.closed)
    expect(r).toMatchObject({ verdict: 'selected', voters_count: 3, active_members_count: 5, non_voters_count: 2, privacy: 'anonymous' })
    const tally = r?.tally as unknown as { voters: number; options: Record<string, unknown>[]; top_option_ids: string[] }
    expect(tally.voters).toBe(3)
    expect(tally.top_option_ids).toEqual([o(ids.closed, 1)])
    for (const option of tally.options) {
      expect(Object.keys(option).sort()).toEqual(['available', 'date_at', 'label', 'option_id', 'position'])
    }
  })

  it('S4 close sous le seuil : withheld, décompte réduit à { system, voters }', () => {
    const db = seedE2EDecisions()
    expect(db.decisions.find((d) => d.id === ids.withheld)).toMatchObject({ status: 'closed', vote_system: 'approve_reject' })
    const r = db.results.find((x) => x.decision_id === ids.withheld)
    expect(r).toMatchObject({ verdict: 'withheld', voters_count: 2, active_members_count: 5, non_voters_count: 3, privacy: 'anonymous' })
    expect(r?.tally).toEqual({ system: 'approve_reject', voters: 2 })
    expect((db.participations ?? []).filter((p) => p.decision_id === ids.withheld)).toHaveLength(2)
  })

  it('dates fixes : deux amorçages à des jours différents donnent les mêmes votes anonymes', () => {
    const extrait = (db: E2EDecisionsDb) => ({
      decisions: db.decisions.filter((d) => ANONYMES.has(d.id)),
      versions: db.versions.filter((v) => ANONYMES.has(v.decision_id)),
      options: db.options.filter((x) => ANONYMES.has(x.decision_id)),
      results: db.results.filter((r) => ANONYMES.has(r.decision_id)),
      participations: db.participations,
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-17T08:00:00.000Z'))
      const avant = extrait(seedE2EDecisions())
      vi.setSystemTime(new Date('2027-06-21T22:30:00.000Z'))
      expect(extrait(seedE2EDecisions())).toEqual(avant)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('harnais E2E : cast_anonymous_ballot (BAR-413)', () => {
  const noteComplete: Json = { ratings: { [o(ids.openRating, 1)]: 4, [o(ids.openRating, 2)]: 5, [o(ids.openRating, 3)]: 1 } }

  it('un vote écrit une seule participation, et rien d’autre', () => {
    const avant = readE2EDecisions()
    e2eCastAnonymousBallot(ids.openChoice, v1(ids.openChoice), { options: [o(ids.openChoice, 2)] })
    const apres = readE2EDecisions()
    expect(apres.participations).toHaveLength((avant.participations ?? []).length + 1)
    const lignes = e2eListParticipations(ids.openChoice)
    expect(lignes).toHaveLength(1)
    expect(lignes[0]).toMatchObject({ decision_id: ids.openChoice, voter_email: MOI })
    expect(Object.keys(lignes[0]).sort()).toEqual(['created_at', 'decision_id', 'voter_email'])
    // Ni bulletin, ni compteur, ni résultat : tout le reste est identique.
    expect(Object.keys(apres).sort()).toEqual(Object.keys(avant).sort())
    for (const k of Object.keys(avant) as (keyof E2EDecisionsDb)[]) {
      if (k !== 'participations') expect(apres[k], k).toEqual(avant[k])
    }
  })

  it('aucune trace du choix : deux choix différents laissent exactement le même état (C9)', () => {
    const etatApres = (id: string, ballot: Json) => {
      window.localStorage.clear()
      e2eCastAnonymousBallot(id, v1(id), ballot)
      return stockage()
    }
    const cas: Array<[string, Json, Json]> = [
      [ids.open, { vote: 'approve' }, { vote: 'reject' }],
      [
        ids.openAvailability,
        { availability: { [o(ids.openAvailability, 1)]: 'yes' } },
        { availability: { [o(ids.openAvailability, 1)]: 'no', [o(ids.openAvailability, 3)]: 'maybe' } },
      ],
      [ids.openChoice, { options: [o(ids.openChoice, 1)] }, { options: [o(ids.openChoice, 3)] }],
      [
        ids.openRating,
        noteComplete,
        { ratings: { [o(ids.openRating, 1)]: 1, [o(ids.openRating, 2)]: 2, [o(ids.openRating, 3)]: 5 } },
      ],
    ]
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-17T20:00:00.000Z'))
      for (const [id, a, b] of cas) expect(etatApres(id, b), id).toBe(etatApres(id, a))
    } finally {
      vi.useRealTimers()
    }
  })

  it('second envoi : « déjà voté », toujours une seule participation', () => {
    e2eCastAnonymousBallot(ids.open, v1(ids.open), { vote: 'approve' })
    const err = thrown(() => e2eCastAnonymousBallot(ids.open, v1(ids.open), { vote: 'reject' }))
    expect(refus(() => e2eCastAnonymousBallot(ids.open, v1(ids.open), { vote: 'abstain' }))).toEqual({
      code: 'P0001',
      message: 'decision_already_voted',
    })
    expect(anonymousSendOutcome(err)).toEqual({ kind: 'already_voted' })
    expect(miennes(ids.open)).toHaveLength(1)
    // S2 : déjà voté dès l'amorce.
    expect(refus(() => e2eCastAnonymousBallot(ids.voted, v1(ids.voted), { vote: 'approve' }))).toEqual({
      code: 'P0001',
      message: 'decision_already_voted',
    })
  })

  it('hors ligne : échec réseau avant tout contrôle, rien n’est écrit', () => {
    readE2EDecisions()
    const avant = stockage()
    horsLigne()
    const err = thrown(() => e2eCastAnonymousBallot(ids.open, v1(ids.open), { vote: 'approve' }))
    expect(err).toBeInstanceOf(TypeError)
    expect((err as Error).message).toBe('Failed to fetch')
    expect(anonymousSendOutcome(err)).toEqual({ kind: 'unknown', network: true })
    // Même pour une décision inconnue : le réseau échoue avant la base.
    expect(thrown(() => e2eCastAnonymousBallot('inconnue', 'inconnue-v1', { vote: 'approve' }))).toBeInstanceOf(TypeError)
    expect(stockage()).toBe(avant)

    // Le réseau revient : le même envoi passe, une seule fois.
    enLigne()
    e2eCastAnonymousBallot(ids.open, v1(ids.open), { vote: 'approve' })
    expect(miennes(ids.open)).toHaveLength(1)
  })

  it('hors ligne : la panne préparée n’est pas consommée', () => {
    window.__e2eAnonymousFault = 'already_voted'
    horsLigne()
    expect(thrown(() => e2eCastAnonymousBallot(ids.open, v1(ids.open), { vote: 'approve' }))).toBeInstanceOf(TypeError)
    expect(window.__e2eAnonymousFault).toBe('already_voted')
  })

  it('envoi refusé (bulletin invalide) : la panne préparée n’est pas consommée, l’envoi suivant la subit', () => {
    window.__e2eAnonymousFault = 'lost_response'
    expect(refus(() => e2eCastAnonymousBallot(ids.open, v1(ids.open), { vote: 'peut-être' }))).toEqual({
      code: '22023',
      message: 'decision_ballot_invalid',
    })
    expect(window.__e2eAnonymousFault).toBe('lost_response')
    expect(thrown(() => e2eCastAnonymousBallot(ids.open, v1(ids.open), { vote: 'approve' }))).toBeInstanceOf(TypeError)
    expect(window.__e2eAnonymousFault).toBeUndefined()
    expect(miennes(ids.open)).toHaveLength(1)
  })

  it('panne lost_response : vote enregistré, réponse perdue, la relecture le retrouve ; la panne ne sert qu’une fois', () => {
    window.__e2eAnonymousFault = 'lost_response'
    const err = thrown(() => e2eCastAnonymousBallot(ids.open, v1(ids.open), { vote: 'approve' }))
    expect(err).toBeInstanceOf(TypeError)
    expect(anonymousSendOutcome(err)).toEqual({ kind: 'unknown', network: true })
    expect(window.__e2eAnonymousFault).toBeUndefined()
    expect(miennes(ids.open)).toHaveLength(1)
    // Nouvel envoi : la vraie réponse de la base, « déjà voté ».
    expect(refus(() => e2eCastAnonymousBallot(ids.open, v1(ids.open), { vote: 'approve' }))).toEqual({
      code: 'P0001',
      message: 'decision_already_voted',
    })
  })

  it('panne lost_response_offline : vote enregistré, la relecture suivante échoue une seule fois', () => {
    window.__e2eAnonymousFault = 'lost_response_offline'
    expect(
      thrown(() => e2eCastAnonymousBallot(ids.openChoice, v1(ids.openChoice), { options: [o(ids.openChoice, 1)] }))
    ).toBeInstanceOf(TypeError)
    expect(window.__e2eAnonymousFault).toBeUndefined()
    const relecture = thrown(() => e2eListParticipations(ids.openChoice))
    expect(relecture).toBeInstanceOf(TypeError)
    expect(anonymousSendOutcome(relecture)).toEqual({ kind: 'unknown', network: true })
    // « Réessayer » : la relecture suivante voit la participation.
    expect(e2eListParticipations(ids.openChoice).map((p) => p.voter_email)).toEqual([MOI])
  })

  it('panne not_member : refus définitif avant tout contrôle, rien n’est écrit ; la panne ne sert qu’une fois', () => {
    readE2EDecisions()
    const avant = stockage()
    window.__e2eAnonymousFault = 'not_member'
    const err = thrown(() => e2eCastAnonymousBallot(ids.open, v1(ids.open), { vote: 'reject' }))
    expect(err).toMatchObject({ code: '42501', message: 'decision_vote_not_member' })
    expect(anonymousSendOutcome(err)).toEqual({
      kind: 'refused',
      message: 'Seuls les membres actifs du groupe peuvent voter.',
      retry: false,
    })
    expect(window.__e2eAnonymousFault).toBeUndefined()
    expect(stockage()).toBe(avant)
    expect(miennes(ids.open)).toHaveLength(0)
    // Panne consommée : l'envoi suivant passe.
    e2eCastAnonymousBallot(ids.open, v1(ids.open), { vote: 'reject' })
    expect(miennes(ids.open)).toHaveLength(1)
  })

  it('panne already_voted : la base répond « déjà voté », la participation existe une fois', () => {
    window.__e2eAnonymousFault = 'already_voted'
    const err = thrown(() => e2eCastAnonymousBallot(ids.openRating, v1(ids.openRating), noteComplete))
    expect(anonymousSendOutcome(err)).toEqual({ kind: 'already_voted' })
    expect(window.__e2eAnonymousFault).toBeUndefined()
    expect(e2eListParticipations(ids.openRating).map((p) => p.voter_email)).toEqual([MOI])
  })

  it('Noter incomplet : decision_ballot_invalid, rien n’est écrit ; complet : accepté', () => {
    readE2EDecisions()
    const avant = stockage()
    const incomplet = { ratings: { [o(ids.openRating, 1)]: 4, [o(ids.openRating, 2)]: 5 } }
    const err = thrown(() => e2eCastAnonymousBallot(ids.openRating, v1(ids.openRating), incomplet))
    expect(refus(() => e2eCastAnonymousBallot(ids.openRating, v1(ids.openRating), incomplet))).toEqual({
      code: '22023',
      message: 'decision_ballot_invalid',
    })
    expect(anonymousSendOutcome(err)).toEqual({ kind: 'outdated', message: MESSAGE_BULLETIN_REFUSE })
    expect(stockage()).toBe(avant)

    e2eCastAnonymousBallot(ids.openRating, v1(ids.openRating), noteComplete)
    expect(miennes(ids.openRating)).toHaveLength(1)
  })

  it.each<[string, string, Json]>([
    ['Pour / Contre : valeur inconnue', ids.open, { vote: 'maybe' }],
    ['Pour / Contre : deux clés', ids.open, { vote: 'approve', extra: 1 }],
    ['Pour / Contre : bulletin vide', ids.open, {}],
    ['Pour / Contre : tableau', ids.open, ['approve']],
    ['Disponibilités : aucune date', ids.openAvailability, { availability: {} }],
    ['Disponibilités : date inconnue', ids.openAvailability, { availability: { autre: 'yes' } }],
    ['Disponibilités : valeur inconnue', ids.openAvailability, { availability: { [o(ids.openAvailability, 1)]: 'peut-être' } }],
    ['Choisir : aucune option', ids.openChoice, { options: [] }],
    ['Choisir : deux options sans « plusieurs réponses »', ids.openChoice, { options: [o(ids.openChoice, 1), o(ids.openChoice, 2)] }],
    ['Choisir : doublon', ids.openChoice, { options: [o(ids.openChoice, 1), o(ids.openChoice, 1)] }],
    ['Choisir : option d’une autre décision', ids.openChoice, { options: [o(ids.openRating, 1)] }],
    ['Noter : note 0', ids.openRating, { ratings: { [o(ids.openRating, 1)]: 0, [o(ids.openRating, 2)]: 5, [o(ids.openRating, 3)]: 1 } }],
    ['Noter : note 6', ids.openRating, { ratings: { [o(ids.openRating, 1)]: 6, [o(ids.openRating, 2)]: 5, [o(ids.openRating, 3)]: 1 } }],
    ['Noter : note décimale', ids.openRating, { ratings: { [o(ids.openRating, 1)]: 4.5, [o(ids.openRating, 2)]: 5, [o(ids.openRating, 3)]: 1 } }],
    ['Noter : mauvaise clé', ids.openRating, { options: [o(ids.openRating, 1)] }],
  ])('bulletin refusé (%s) : decision_ballot_invalid, rien n’est écrit', (_cas, id, ballot) => {
    readE2EDecisions()
    const avant = stockage()
    expect(refus(() => e2eCastAnonymousBallot(id, v1(id), ballot))).toEqual({ code: '22023', message: 'decision_ballot_invalid' })
    expect(stockage()).toBe(avant)
  })

  it('codes de la base : décision inconnue, nominative, close, échéance passée', () => {
    expect(refus(() => e2eCastAnonymousBallot('inconnue', 'inconnue-v1', { vote: 'approve' }))).toEqual({
      code: 'P0002',
      message: 'decision_not_found',
    })
    expect(refus(() => e2eCastAnonymousBallot('e2e-choix', v1('e2e-choix'), { options: [o('e2e-choix', 1)] }))).toEqual({
      code: '22023',
      message: 'decision_not_anonymous',
    })
    expect(refus(() => e2eCastAnonymousBallot(ids.withheld, v1(ids.withheld), { vote: 'approve' }))).toEqual({
      code: 'P0001',
      message: 'decision_closed',
    })
    const db = readE2EDecisions()
    writeE2EDecisions({
      ...db,
      decisions: db.decisions.map((d) => (d.id === ids.open ? { ...d, deadline: '2026-01-01T09:00:00.000Z' } : d)),
    })
    expect(refus(() => e2eCastAnonymousBallot(ids.open, v1(ids.open), { vote: 'approve' }))).toEqual({
      code: 'P0001',
      message: 'decision_deadline_passed',
    })
    expect(miennes(ids.open)).toEqual([])
  })
})

describe('harnais E2E : add_decision_version en vote anonyme (BAR-413)', () => {
  it('refusée dès la première participation (decision_anonymous_version_locked), rien n’est écrit', () => {
    readE2EDecisions()
    const avant = stockage()
    const err = thrown(() => e2eAddVersion(ids.open, { title: 'V2' }))
    expect(refus(() => e2eAddVersion(ids.open, { title: 'V2' }))).toEqual({
      code: 'P0001',
      message: 'decision_anonymous_version_locked',
    })
    expect(messageErreurDecision(err)).toBe(
      'Vote anonyme en cours : pour changer le contenu, clôture cette décision et crée-en une nouvelle.'
    )
    expect(stockage()).toBe(avant)
  })

  it('acceptée avant tout vote : le vote sur l’ancienne version devient périmé', () => {
    const v2 = e2eAddVersion(ids.openChoice, { title: 'Nom de la tournée (V2)', options: [{ label: 'Hors Saison' }, { label: 'Marée Basse' }] })
    expect(v2).toMatchObject({ id: `${ids.openChoice}-v2`, version_number: 2, is_active: false })
    expect(readE2EDecisions().options.filter((x) => x.version_id === v2.id).map((x) => x.id)).toEqual([
      `${v2.id}-o1`,
      `${v2.id}-o2`,
    ])
    expect(refus(() => e2eCastAnonymousBallot(ids.openChoice, v1(ids.openChoice), { options: [o(ids.openChoice, 1)] }))).toEqual({
      code: 'P0001',
      message: 'decision_version_outdated',
    })
    // Sur la dernière version, avec ses options : accepté.
    e2eCastAnonymousBallot(ids.openChoice, v2.id, { options: [`${v2.id}-o2`] })
    expect(miennes(ids.openChoice)).toHaveLength(1)
    // Après ce premier vote : plus de nouvelle version.
    expect(refus(() => e2eAddVersion(ids.openChoice, { title: 'V3' }))).toEqual({
      code: 'P0001',
      message: 'decision_anonymous_version_locked',
    })
  })

  it('décision close : decision_closed', () => {
    expect(refus(() => e2eAddVersion(ids.withheld, { title: 'V2' }))).toEqual({ code: 'P0001', message: 'decision_closed' })
  })
})

describe('harnais E2E : close_decision anonyme (BAR-412)', () => {
  it('sous le seuil : décision close, résultat `withheld` avec le seul nombre de votants', () => {
    const row = e2eCloseAnonymous(ids.twoVotes)
    expect(row).toMatchObject({ decision_id: ids.twoVotes, voters_count: 2, close_reason: 'manual', privacy: 'anonymous' })
    expect(JSON.stringify(row)).toContain('withheld')
    const db = readE2EDecisions()
    expect(db.decisions.find((d) => d.id === ids.twoVotes)?.status).toBe('closed')
    expect(db.results.filter((r) => r.decision_id === ids.twoVotes)).toEqual([row])
  })

  it('à 3 votants ou plus : refuse plutôt que d’inventer un verdict, rien n’est écrit', () => {
    readE2EDecisions() // amorce écrite d'abord : on compare ensuite le stockage à l'octet près
    const avant = stockage()
    expect(avant).not.toBeNull()
    expect(() => e2eCloseAnonymous(ids.threeVotes)).toThrow(/verdict anonyme non simulé \(3 votants\)/)
    expect(stockage()).toBe(avant)
  })

  it('décision déjà close : decision_closed', () => {
    expect(refus(() => e2eCloseAnonymous(ids.withheld))).toEqual({ code: 'P0001', message: 'decision_closed' })
  })

  it('décision inconnue : decision_not_found', () => {
    expect(refus(() => e2eCloseAnonymous('inconnue'))).toEqual({ code: 'P0002', message: 'decision_not_found' })
  })
})

describe('harnais E2E : Pour / Contre nominatif (BAR-1003)', () => {
  const id = E2E_NOMINATIVE_OPEN_ID
  const TITRE = 'On achète un nouvel ampli ?'
  /** Mes bulletins sur une décision, dans la forme lue par l'écran (`listDecisionVotes`). */
  const mesBulletins = (decisionId = id) =>
    readE2EDecisions()
      .votes.filter((v) => v.decision_id === decisionId)
      .map(({ voter_email, user_id, version_id, vote, choice }) => ({ voter_email, user_id, version_id, vote, choice }))
  /** Ligne attendue pour le membre connecté du harnais (`getE2EUser`), sur la V1. */
  const bulletin = (vote: string | null, choice: Json | null, decisionId = id) => ({
    voter_email: MOI,
    user_id: '00000000-0000-0000-0000-000000000001',
    version_id: v1(decisionId),
    vote,
    choice,
  })

  it('amorce : une décision ouverte, nominative, sans échéance ni vote, au titre unique', () => {
    const db = seedE2EDecisions()
    expect(db.decisions.find((x) => x.id === id)).toMatchObject({
      id: 'e2e-pour',
      title: TITRE,
      vote_system: 'approve_reject',
      privacy: 'nominative',
      subject: 'question',
      status: 'open',
      // Pas d'échéance : l'état ne dépend pas du jour où la spec tourne (BAR-215).
      deadline: null,
    })
    expect(db.versions.filter((v) => v.decision_id === id).map((v) => v.id)).toEqual([v1(id)])
    for (const rows of [db.options, db.votes, db.results, db.participations ?? []]) {
      expect(rows.filter((r) => r.decision_id === id)).toEqual([])
    }
    // Les specs retrouvent une carte par son titre (correspondance partielle) : aucun autre titre
    // amorcé ne contient celui-ci, et il n'en contient aucun.
    for (const other of db.decisions.filter((x) => x.id !== id)) {
      expect(other.title.includes(TITRE) || TITRE.includes(other.title), other.id).toBe(false)
    }
  })

  it('e2eCastNominativeVote : un bulletin par membre, le changement de vote remplace la ligne', () => {
    e2eCastNominativeVote(id, v1(id), 'approve')
    expect(mesBulletins()).toEqual([bulletin('approve', null)])
    e2eCastNominativeVote(id, v1(id), 'reject')
    expect(mesBulletins()).toEqual([bulletin('reject', null)])
  })

  it('retrait (e2eRetractVote) puis nouveau vote : la ligne revient, les autres décisions sont intactes', () => {
    const choix = { options: [o('e2e-choix', 2)] }
    e2eCastBallot('e2e-choix', v1('e2e-choix'), choix)
    e2eCastNominativeVote(id, v1(id), 'abstain')
    e2eRetractVote(id)
    expect(mesBulletins()).toEqual([])
    e2eCastNominativeVote(id, v1(id), 'approve')
    expect(mesBulletins()).toEqual([bulletin('approve', null)])
    expect(mesBulletins('e2e-choix')).toEqual([bulletin(null, choix, 'e2e-choix')])
  })

  it('e2eCastBallot (lot 3) inchangé : bulletin sans valeur Pour / Contre, remplacé d’un coup', () => {
    e2eCastBallot('e2e-choix', v1('e2e-choix'), { options: [o('e2e-choix', 1)] })
    e2eCastBallot('e2e-choix', v1('e2e-choix'), { options: [o('e2e-choix', 3)] })
    expect(mesBulletins('e2e-choix')).toEqual([bulletin(null, { options: [o('e2e-choix', 3)] }, 'e2e-choix')])
  })
})

// ---------------------------------------------------------------------------
// Lot 6 (BAR-879) : Mentions, Classer, Élimination
// ---------------------------------------------------------------------------

const l6 = E2E_LOT6_IDS
type Lot6Cle = keyof typeof E2E_LOT6_IDS
type Lot6Systeme = 'majority_judgment' | 'ranking' | 'elimination'
const LOT6_SYSTEMES: readonly Lot6Systeme[] = ['majority_judgment', 'ranking', 'elimination']
const LETTRES = 'ABCDEFGHIJ'
/** Votants des décisions closes amorcées, dans l'ordre des bulletins du vecteur. */
const VOTANTS = ['leo@example.com', 'max@example.com', 'nina@example.com', 'sam@example.com', MOI]
/** Mentions du vecteur, de 0 (À rejeter) à 5 (Très bien). */
const MENTIONS_VECTEUR = ['À rejeter', 'Insuffisant', 'Passable', 'Assez bien', 'Bien', 'Très bien']
type CasVecteur = { id: string; options: string[]; mentions?: Record<string, string[]>; bulletins?: string[][] }
const CAS = [...vecteurs.mentions, ...vecteurs.classer, ...vecteurs.elimination] as unknown as CasVecteur[]
/** Décisions closes nominatives qui rejouent un vecteur de Rached (clé `m1` → cas `M1`). */
const REJOUEES = (Object.keys(l6) as Lot6Cle[]).filter((k) => /^[mce]\d+$/.test(k))
const anonyme = (id: string) => id.startsWith('e2e-l6-anon-')
type Brouillon = Parameters<typeof e2eCreateDecision>[0]
type OptionsBrouillon = NonNullable<Parameters<typeof e2eCreateDecision>[1][number]['options']>

/** Options de la V1, dans l'ordre de l'auteur. */
const optionsDe = (db: E2EDecisionsDb, id: string) =>
  db.options.filter((x) => x.version_id === v1(id)).sort((a, b) => a.position - b.position)

/** Identifiants et libellés des options de la V1 → lettre (A = 1re option). */
function lettresDe(db: E2EDecisionsDb, id: string): Map<string, string> {
  const lettres = new Map<string, string>()
  optionsDe(db, id).forEach((x, i) => {
    lettres.set(x.id, LETTRES[i])
    if (x.label) lettres.set(x.label, LETTRES[i])
  })
  return lettres
}

/** Remplace identifiants et libellés d'options par leur lettre, comme dans `LOT6_SERVER_TALLIES`. */
function enLettres(value: unknown, lettres: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') return lettres.get(value) ?? value
  if (Array.isArray(value)) return value.map((x) => enLettres(x, lettres))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, enLettres(v, lettres)]))
  }
  return value
}

const brouillon = (vote_system: Brouillon['vote_system'], privacy: Brouillon['privacy'] = 'nominative'): Brouillon => ({
  title: 'Décision de test',
  description: null,
  template_type: 'binary',
  deadline: null,
  subject: 'options',
  vote_system,
  privacy,
})
const libelles = (n: number): OptionsBrouillon => Array.from({ length: n }, (_, i) => ({ label: `Option ${i + 1}` }))

/** Décision ouverte créée dans le harnais avec exactement les options données (libellé = lettre). */
function decisionDeTest(vote_system: Lot6Systeme, lettres: readonly string[], privacy: Brouillon['privacy'] = 'nominative') {
  const d = e2eCreateDecision(brouillon(vote_system, privacy), [{ options: lettres.map((label) => ({ label })) }])
  const version = v1(d.id)
  const opts = optionsDe(readE2EDecisions(), d.id)
  // Lettre hors des options (Z, ou D sur 3 options) : identifiant inconnu de la base.
  const idDe = (lettre: string) => opts.find((x) => x.label === lettre)?.id ?? `${d.id}-${lettre}`
  return { id: d.id, version, idDe }
}

describe('harnais E2E : amorce du lot 6 (BAR-879)', () => {
  it('identifiants stables, cités par les specs E2E et la PR', () => {
    expect(E2E_LOT6_IDS).toEqual({
      mentionsOpen: 'e2e-l6-mentions',
      mentionsOpen10: 'e2e-l6-mentions-10',
      mentionsVoted: 'e2e-l6-mentions-vote',
      rankingOpen: 'e2e-l6-classer',
      rankingOpen8: 'e2e-l6-classer-8',
      rankingVoted: 'e2e-l6-classer-vote',
      eliminationOpen: 'e2e-l6-elimination',
      anonMentionsOpen: 'e2e-l6-anon-mentions',
      anonRankingOpen: 'e2e-l6-anon-classer',
      anonEliminationOpen: 'e2e-l6-anon-elimination',
      m1: 'e2e-l6-m1',
      m3: 'e2e-l6-m3',
      m4: 'e2e-l6-m4',
      m8: 'e2e-l6-m8',
      m9: 'e2e-l6-m9',
      c1: 'e2e-l6-c1',
      c2: 'e2e-l6-c2',
      c3: 'e2e-l6-c3',
      c5: 'e2e-l6-c5',
      e1: 'e2e-l6-e1',
      e3: 'e2e-l6-e3',
      e4: 'e2e-l6-e4',
      e8: 'e2e-l6-e8',
      noVote: 'e2e-l6-sans-vote',
      anonM1: 'e2e-l6-anon-m1',
      anonC1: 'e2e-l6-anon-c1',
      anonC2: 'e2e-l6-anon-c2',
      anonE1: 'e2e-l6-anon-e1',
      anonE9: 'e2e-l6-anon-e9',
      anonWithheld: 'e2e-l6-anon-withheld',
    })
    const db = seedE2EDecisions()
    expect(new Set(Object.values(l6)).size).toBe(Object.keys(l6).length)
    for (const id of Object.values(l6)) {
      const d = db.decisions.find((x) => x.id === id)
      expect(d, id).toBeDefined()
      expect(LOT6_SYSTEMES, id).toContain(d!.vote_system)
      expect(d!.subject, id).toBe('options')
      // BAR-215 : ni échéance ni date du jour.
      expect(d!.deadline, id).toBeNull()
      expect(d!.privacy, id).toBe(anonyme(id) ? 'anonymous' : 'nominative')
      // Bornes B4 : de 3 à 10 options, chacune avec un libellé.
      const opts = optionsDe(db, id)
      expect(opts.length, id).toBeGreaterThanOrEqual(3)
      expect(opts.length, id).toBeLessThanOrEqual(10)
      expect(opts.every((x) => !!x.label?.trim()), id).toBe(true)
    }
    // Captures 375 px : 10 options en Mentions, 8 en Classer dont un libellé de 40 caractères.
    expect(optionsDe(db, l6.mentionsOpen10)).toHaveLength(10)
    expect(optionsDe(db, l6.rankingOpen8).map((x) => x.label!.length)).toContain(40)
  })

  it('décisions closes : verdict et décompte de la base, au mot près (vecteurs rejoués par les RPC de BAR-877)', () => {
    const db = seedE2EDecisions()
    const closes = (Object.keys(l6) as Lot6Cle[]).filter((k) => db.decisions.find((d) => d.id === l6[k])?.status === 'closed')
    expect(closes.sort()).toEqual(Object.keys(LOT6_SERVER_TALLIES).sort())
    for (const [key, attendu] of Object.entries(LOT6_SERVER_TALLIES)) {
      const id = l6[key as Lot6Cle]
      const r = db.results.find((x) => x.decision_id === id)
      expect(r, key).toBeDefined()
      const tally = attendu.tally as { system: string; voters: number }
      expect(r!.verdict, key).toBe(attendu.verdict)
      expect(enLettres(r!.tally, lettresDe(db, id)), key).toEqual(attendu.tally)
      expect(r!.vote_system, key).toBe(tally.system)
      expect(r!.voters_count, key).toBe(tally.voters)
      expect(r!.voters_count + r!.non_voters_count, key).toBe(r!.active_members_count)
      expect(r!.privacy, key).toBe(anonyme(id) ? 'anonymous' : 'nominative')
      expect(r!.version_id, key).toBe(v1(id))
    }
  })

  it('closes nominatives : les bulletins sont ceux du vecteur, dans l’ordre des votants (« Voir le vote de chacun »)', () => {
    const db = seedE2EDecisions()
    expect(REJOUEES).toHaveLength(13)
    for (const key of REJOUEES) {
      const id = l6[key]
      const cas = CAS.find((c) => c.id === key.toUpperCase())
      expect(cas, key).toBeDefined()
      const opts = optionsDe(db, id)
      const idDe = (lettre: string) => opts[LETTRES.indexOf(lettre)].id
      const mentions = cas!.mentions
      const attendus = mentions
        ? mentions[cas!.options[0]].map((_, v) => ({
            mentions: Object.fromEntries(cas!.options.map((l) => [idDe(l), MENTIONS_VECTEUR.indexOf(mentions[l][v])])),
          }))
        : cas!.bulletins!.map((b) => ({ ranking: b.map(idDe) }))
      const votes = db.votes.filter((v) => v.decision_id === id)
      expect(votes.map((v) => v.choice), key).toEqual(attendus)
      expect(votes.map((v) => v.voter_email), key).toEqual(VOTANTS.slice(0, attendus.length))
      expect(votes.every((v) => v.version_id === v1(id) && v.vote === null), key).toBe(true)
    }
    expect(db.votes.filter((v) => v.decision_id === l6.noVote)).toEqual([])
  })

  it('anonymes : participations seulement, ni bulletin ni compteur', () => {
    const db = seedE2EDecisions()
    expect(db.votes.filter((v) => anonyme(v.decision_id))).toEqual([])
    const qui = (id: string) => (db.participations ?? []).filter((p) => p.decision_id === id).map((p) => p.voter_email)
    expect(qui(l6.anonMentionsOpen)).toEqual(['leo@example.com'])
    expect(qui(l6.anonRankingOpen)).toEqual([])
    expect(qui(l6.anonEliminationOpen)).toEqual(['leo@example.com', 'nina@example.com'])
    for (const [key, { tally }] of Object.entries(LOT6_SERVER_TALLIES)) {
      const id = l6[key as Lot6Cle]
      if (anonyme(id)) expect(qui(id), key).toEqual(VOTANTS.slice(0, (tally as { voters: number }).voters))
    }
  })

  it('ouvertes : qui a voté (decision_voters, trié comme la base), sans résultat', () => {
    expect(e2eListVoters(l6.mentionsOpen)).toEqual(['leo@example.com', 'max@example.com'])
    expect(e2eListVoters(l6.mentionsOpen10)).toEqual([])
    expect(e2eListVoters(l6.mentionsVoted)).toEqual([MOI, 'max@example.com'])
    expect(e2eListVoters(l6.rankingOpen)).toEqual(['leo@example.com'])
    expect(e2eListVoters(l6.rankingOpen8)).toEqual([])
    expect(e2eListVoters(l6.rankingVoted)).toEqual([MOI, 'leo@example.com'])
    expect(e2eListVoters(l6.eliminationOpen)).toEqual(['nina@example.com'])
    // Panne simulée de decision_voters (BAR-940) : échec réseau tant qu'elle est posée.
    window.__e2eVotersFault = true
    expect(() => e2eListVoters(l6.rankingVoted)).toThrow('Failed to fetch')
    window.__e2eVotersFault = undefined
    expect(e2eListVoters(l6.rankingVoted)).toEqual([MOI, 'leo@example.com'])
    const db = readE2EDecisions()
    const ouvertes = (Object.values(l6) as string[]).filter((id) => db.decisions.find((d) => d.id === id)?.status === 'open')
    expect(ouvertes).toHaveLength(10)
    expect(db.results.filter((r) => ouvertes.includes(r.decision_id))).toEqual([])
    // Bulletins des décisions ouvertes : complets (B3), donc acceptés par le contrôle de la base.
    for (const v of db.votes.filter((x) => ouvertes.includes(x.decision_id))) {
      const d = db.decisions.find((x) => x.id === v.decision_id)!
      const ids = optionsDe(db, d.id).map((x) => x.id)
      if (d.vote_system === 'majority_judgment') expect(Object.keys((v.choice as { mentions: object }).mentions).sort(), d.id).toEqual([...ids].sort())
      else expect([...(v.choice as { ranking: string[] }).ranking].sort(), d.id).toEqual([...ids].sort())
    }
  })

  it('bulletins lisibles : son seul bulletin tant qu’une décision du lot 6 est ouverte (L6-9), tous une fois close', () => {
    expect(e2eReadableVotes(l6.mentionsOpen)).toEqual([])
    expect(e2eReadableVotes(l6.mentionsVoted).map((v) => v.voter_email)).toEqual([MOI])
    expect(e2eReadableVotes(l6.rankingVoted).map((v) => v.voter_email)).toEqual([MOI])
    expect(e2eReadableVotes(l6.m1).map((v) => v.voter_email)).toEqual(VOTANTS)
    // Autres systèmes : inchangé (résultat provisoire visible de tous).
    const db = readE2EDecisions()
    const leo = db.votes.find((v) => v.decision_id === l6.rankingOpen)!
    db.votes.push({ ...leo, id: 'vote-leo-choix', decision_id: 'e2e-choix', version_id: v1('e2e-choix'), choice: { options: [o('e2e-choix', 1)] } })
    writeE2EDecisions(db)
    expect(e2eReadableVotes('e2e-choix').map((v) => v.voter_email)).toEqual(['leo@example.com'])
    // Liste (sans décision) : aucun bulletin d'un autre membre sur une décision du lot 6 ouverte.
    const ouvertes = new Set(db.decisions.filter((d) => d.id.startsWith('e2e-l6-') && d.status === 'open').map((d) => d.id))
    const lisibles = e2eReadableVotes()
    expect(lisibles.filter((v) => ouvertes.has(v.decision_id) && v.voter_email !== MOI)).toEqual([])
    expect(lisibles.filter((v) => ouvertes.has(v.decision_id)).map((v) => v.decision_id).sort()).toEqual(
      [l6.mentionsVoted, l6.rankingVoted].sort()
    )
    expect(lisibles.filter((v) => v.decision_id === l6.m1)).toHaveLength(5)
  })

  it('dates fixes : deux amorçages à des jours différents donnent le même lot 6 (BAR-215)', () => {
    const extrait = (db: E2EDecisionsDb) => {
      const lot6 = (id: string) => id.startsWith('e2e-l6-')
      return {
        decisions: db.decisions.filter((d) => lot6(d.id)),
        versions: db.versions.filter((v) => lot6(v.decision_id)),
        options: db.options.filter((x) => lot6(x.decision_id)),
        votes: db.votes.filter((v) => lot6(v.decision_id)),
        results: db.results.filter((r) => lot6(r.decision_id)),
        participations: (db.participations ?? []).filter((p) => lot6(p.decision_id)),
      }
    }
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-17T08:00:00.000Z'))
      const avant = extrait(seedE2EDecisions())
      vi.setSystemTime(new Date('2027-06-21T22:30:00.000Z'))
      expect(extrait(seedE2EDecisions())).toEqual(avant)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('harnais E2E : bulletins du lot 6, contrôlés comme la base (BAR-877)', () => {
  const mentionsPour = (id: string, valeur: (i: number) => unknown): Json => ({
    mentions: Object.fromEntries(optionsDe(readE2EDecisions(), id).map((x, i) => [x.id, valeur(i) as Json])),
  })
  const classement = (id: string, ordre: number[]): Json => ({ ranking: ordre.map((n) => o(id, n)) })

  it.each<[string, string, () => Json, string]>([
    ['Mentions incomplètes', l6.mentionsOpen10, () => ({ mentions: { [o(l6.mentionsOpen10, 1)]: 4 } }), 'decision_choice_incomplete'],
    ['Mentions vides', l6.mentionsOpen10, () => ({ mentions: {} }), 'decision_choice_required'],
    ['mention 6', l6.mentionsOpen10, () => mentionsPour(l6.mentionsOpen10, (i) => (i === 0 ? 6 : 3)), 'decision_mention_out_of_range'],
    ['mention −1', l6.mentionsOpen10, () => mentionsPour(l6.mentionsOpen10, (i) => (i === 9 ? -1 : 3)), 'decision_mention_out_of_range'],
    ['mention décimale', l6.mentionsOpen10, () => mentionsPour(l6.mentionsOpen10, (i) => (i === 0 ? 2.5 : 3)), 'decision_mention_out_of_range'],
    ['mention en texte', l6.mentionsOpen10, () => mentionsPour(l6.mentionsOpen10, () => '4'), 'decision_mention_out_of_range'],
    ['option inconnue', l6.rankingOpen, () => ({ ranking: [o(l6.rankingOpen, 1), o(l6.rankingOpen, 2), o(l6.rankingOpen, 3), 'autre'] }), 'decision_choice_unknown_option'],
    ['classement incomplet', l6.rankingOpen, () => classement(l6.rankingOpen, [2, 1, 3]), 'decision_choice_incomplete'],
    ['classement en double', l6.rankingOpen, () => classement(l6.rankingOpen, [1, 1, 2, 3]), 'decision_ranking_duplicate'],
    ['classement vide', l6.eliminationOpen, () => ({ ranking: [] }), 'decision_choice_required'],
    ['bulletin d’un autre système', l6.eliminationOpen, () => ({ options: [o(l6.eliminationOpen, 1)] }), 'decision_choice_invalid'],
    ['deux clés', l6.rankingOpen, () => ({ ranking: [1, 2, 3, 4].map((n) => o(l6.rankingOpen, n)), extra: 1 }), 'decision_choice_invalid'],
    ['bulletin absent', l6.rankingOpen, () => null, 'decision_choice_required'],
    ['liste au lieu d’un objet', l6.mentionsOpen, () => [o(l6.mentionsOpen, 1)], 'decision_choice_required'],
  ])('nominatif, %s : refus de la base, rien n’est écrit', (_cas, id, bulletin, code) => {
    readE2EDecisions()
    const avant = stockage()
    expect(refus(() => e2eCastBallot(id, v1(id), bulletin()))).toEqual({ code: '22023', message: code })
    expect(stockage()).toBe(avant)
  })

  it('nominatif : bulletin complet accepté, remplacé au renvoi, puis compté dans decision_voters', () => {
    readE2EDecisions()
    e2eCastBallot(l6.rankingOpen, v1(l6.rankingOpen), classement(l6.rankingOpen, [4, 3, 2, 1]))
    e2eCastBallot(l6.rankingOpen, v1(l6.rankingOpen), classement(l6.rankingOpen, [1, 2, 3, 4]))
    const miens = readE2EDecisions().votes.filter((v) => v.decision_id === l6.rankingOpen && v.voter_email === MOI)
    expect(miens.map((v) => v.choice)).toEqual([classement(l6.rankingOpen, [1, 2, 3, 4])])
    expect(e2eListVoters(l6.rankingOpen)).toEqual([MOI, 'leo@example.com'])
    e2eCastBallot(l6.mentionsOpen10, v1(l6.mentionsOpen10), mentionsPour(l6.mentionsOpen10, (i) => i % 6))
    expect(e2eListVoters(l6.mentionsOpen10)).toEqual([MOI])
  })

  it('anonyme : bulletin incomplet refusé (decision_ballot_invalid), complet accepté une seule fois', () => {
    readE2EDecisions()
    const avant = stockage()
    const invalide = { code: '22023', message: 'decision_ballot_invalid' }
    expect(refus(() => e2eCastAnonymousBallot(l6.anonRankingOpen, v1(l6.anonRankingOpen), classement(l6.anonRankingOpen, [1, 2, 3, 4])))).toEqual(invalide)
    expect(refus(() => e2eCastAnonymousBallot(l6.anonMentionsOpen, v1(l6.anonMentionsOpen), { mentions: {} }))).toEqual(invalide)
    expect(stockage()).toBe(avant)
    e2eCastAnonymousBallot(l6.anonRankingOpen, v1(l6.anonRankingOpen), classement(l6.anonRankingOpen, [5, 4, 3, 2, 1]))
    e2eCastAnonymousBallot(l6.anonMentionsOpen, v1(l6.anonMentionsOpen), mentionsPour(l6.anonMentionsOpen, () => 0))
    expect(miennes(l6.anonRankingOpen)).toHaveLength(1)
    expect(miennes(l6.anonMentionsOpen)).toHaveLength(1)
    expect(refus(() => e2eCastAnonymousBallot(l6.anonRankingOpen, v1(l6.anonRankingOpen), classement(l6.anonRankingOpen, [1, 2, 3, 4, 5])))).toEqual({
      code: 'P0001',
      message: 'decision_already_voted',
    })
    // Aucune trace du choix : ni bulletin nominatif, ni compteur.
    expect(readE2EDecisions().votes.filter((v) => anonyme(v.decision_id))).toEqual([])
  })
})

describe('harnais E2E : bulletins refusés des vecteurs (B3, BAR-880), rejoués dans les deux modes', () => {
  const refuses = vecteurs.bulletinsRefuses
  /** Code de `decision_choice_error` attendu en nominatif, par cas du vecteur ; en anonyme, refus générique. */
  const CODES: Record<string, string> = {
    vide: 'decision_choice_required',
    'partiel (2 sur 3)': 'decision_choice_incomplete',
    doublon: 'decision_ranking_duplicate',
    'option étrangère': 'decision_choice_unknown_option',
    'option en trop': 'decision_choice_unknown_option',
    'même option partout': 'decision_ranking_duplicate',
    absent: 'decision_choice_invalid',
    "texte au lieu d'une liste": 'decision_choice_invalid',
    '9 options classées sur 10': 'decision_choice_incomplete',
    'mention manquante': 'decision_choice_incomplete',
    'mention absente': 'decision_mention_out_of_range',
    'mention inconnue': 'decision_mention_out_of_range',
    'bulletin vide': 'decision_choice_required',
  }
  const INVALIDE = { code: '22023', message: 'decision_ballot_invalid' }
  const classement = (idDe: (l: string) => string, bulletin: unknown): Json => ({
    ranking: Array.isArray(bulletin) ? bulletin.map((l) => idDe(l as string)) : (bulletin as Json),
  })
  const mentions = (idDe: (l: string) => string, bulletin: Record<string, unknown>): Json => ({
    mentions: Object.fromEntries(
      Object.entries(bulletin).map(([l, m]) => [idDe(l), (MENTIONS_VECTEUR.includes(m as string) ? MENTIONS_VECTEUR.indexOf(m as string) : m) as Json])
    ),
  })

  for (const systeme of ['ranking', 'elimination'] as const) {
    it(`${systeme} : chaque classement du vecteur est refusé, rien n’est écrit ; le classement complet passe`, () => {
      const nom = decisionDeTest(systeme, refuses.classementOptions)
      const anon = decisionDeTest(systeme, refuses.classementOptions, 'anonymous')
      const dix = decisionDeTest(systeme, refuses.classement10.options)
      const avant = stockage()
      for (const { cas, bulletin } of refuses.classement) {
        expect(refus(() => e2eCastBallot(nom.id, nom.version, classement(nom.idDe, bulletin))), cas).toEqual({ code: '22023', message: CODES[cas] })
        expect(refus(() => e2eCastAnonymousBallot(anon.id, anon.version, classement(anon.idDe, bulletin))), cas).toEqual(INVALIDE)
      }
      const { cas, bulletin } = refuses.classement10
      expect(refus(() => e2eCastBallot(dix.id, dix.version, classement(dix.idDe, bulletin))), cas).toEqual({ code: '22023', message: CODES[cas] })
      expect(stockage()).toBe(avant)
      e2eCastBallot(nom.id, nom.version, classement(nom.idDe, ['C', 'A', 'B']))
      e2eCastBallot(dix.id, dix.version, classement(dix.idDe, refuses.classement10.options))
      e2eCastAnonymousBallot(anon.id, anon.version, classement(anon.idDe, ['C', 'A', 'B']))
      expect(e2eListVoters(nom.id)).toEqual([MOI])
      expect(e2eListVoters(dix.id)).toEqual([MOI])
      expect(miennes(anon.id)).toHaveLength(1)
    })
  }

  it('majority_judgment : chaque bulletin de Mentions du vecteur est refusé, rien n’est écrit ; le bulletin complet passe', () => {
    const nom = decisionDeTest('majority_judgment', refuses.mentionsOptions)
    const anon = decisionDeTest('majority_judgment', refuses.mentionsOptions, 'anonymous')
    const avant = stockage()
    for (const { cas, bulletin } of refuses.mentions) {
      const b = bulletin as Record<string, unknown>
      expect(refus(() => e2eCastBallot(nom.id, nom.version, mentions(nom.idDe, b))), cas).toEqual({ code: '22023', message: CODES[cas] })
      expect(refus(() => e2eCastAnonymousBallot(anon.id, anon.version, mentions(anon.idDe, b))), cas).toEqual(INVALIDE)
    }
    expect(stockage()).toBe(avant)
    e2eCastBallot(nom.id, nom.version, mentions(nom.idDe, { A: 'Très bien', B: 'À rejeter', C: 'Passable' }))
    e2eCastAnonymousBallot(anon.id, anon.version, mentions(anon.idDe, { A: 'Bien', B: 'Bien', C: 'Bien' }))
    expect(e2eListVoters(nom.id)).toEqual([MOI])
    expect(miennes(anon.id)).toHaveLength(1)
  })
})

describe('harnais E2E : bornes B4 du lot 6 à la création et à la nouvelle version (BAR-877)', () => {
  it.each<[string, OptionsBrouillon, string]>([
    ['2 options', libelles(2), 'decision_options_bounds'],
    ['11 options', libelles(11), 'decision_options_bounds'],
    ['aucune option', [], 'decision_options_bounds'],
    ['une date sans libellé', [...libelles(2), { date_at: '2027-01-15T19:00:00.000Z' }], 'decision_options_invalid'],
    ['un libellé vide', [...libelles(2), { label: '  ' }], 'decision_options_invalid'],
  ])('création refusée (%s), rien n’est écrit', (_cas, options, code) => {
    readE2EDecisions()
    const avant = stockage()
    for (const systeme of LOT6_SYSTEMES) {
      expect(refus(() => e2eCreateDecision(brouillon(systeme), [{ options }])), systeme).toEqual({ code: '22023', message: code })
    }
    expect(stockage()).toBe(avant)
  })

  it('3 et 10 options acceptées ; les autres systèmes gardent leurs règles', () => {
    expect(e2eCreateDecision(brouillon('ranking'), [{ options: libelles(3) }]).vote_system).toBe('ranking')
    expect(e2eCreateDecision(brouillon('majority_judgment', 'anonymous'), [{ options: libelles(10) }]).privacy).toBe('anonymous')
    expect(e2eCreateDecision(brouillon('choice'), [{ options: libelles(2) }]).vote_system).toBe('choice')
  })

  it('nouvelle version d’une décision du lot 6 : mêmes bornes', () => {
    readE2EDecisions()
    const avant = stockage()
    expect(refus(() => e2eAddVersion(l6.rankingOpen8, { options: libelles(11) }))).toEqual({ code: '22023', message: 'decision_options_bounds' })
    expect(refus(() => e2eAddVersion(l6.mentionsOpen10, { options: libelles(2) }))).toEqual({ code: '22023', message: 'decision_options_bounds' })
    expect(stockage()).toBe(avant)
    expect(e2eAddVersion(l6.rankingOpen8, { options: libelles(4) }).version_number).toBe(2)
  })
})

describe('harnais E2E : clôture d’une décision du lot 6', () => {
  it.each(LOT6_SYSTEMES)('%s nominatif sans votant : no_result, décompte vide identique à celui de la base', (systeme) => {
    const attendu = LOT6_EMPTY_TALLIES[systeme]
    const d = decisionDeTest(systeme, LETTRES.slice(0, attendu.tally.options.length).split(''))
    const r = e2eClosePreference(d.id)
    expect(r).toMatchObject({ verdict: 'no_result', vote_system: systeme, voters_count: 0, privacy: 'nominative', close_reason: 'manual' })
    const db = readE2EDecisions()
    expect(enLettres(r.tally, lettresDe(db, d.id))).toEqual(attendu.tally)
    expect(db.decisions.find((x) => x.id === d.id)?.status).toBe('closed')
    expect(db.results.filter((x) => x.decision_id === d.id)).toEqual([r])
    expect(refus(() => e2eClosePreference(d.id))).toEqual({ code: 'P0001', message: 'decision_closed' })
  })

  it('amorcée sans votant (8 options) : no_result', () => {
    expect(e2eClosePreference(l6.rankingOpen8)).toMatchObject({ verdict: 'no_result', voters_count: 0, non_voters_count: 5 })
  })

  it('avec des votants : le harnais refuse d’inventer un verdict, rien n’est écrit', () => {
    readE2EDecisions()
    const avant = stockage()
    expect(() => e2eClosePreference(l6.eliminationOpen)).toThrow(/non simulé \(1 votants\)/)
    expect(() => e2eClosePreference(l6.mentionsOpen)).toThrow(/non simulé \(2 votants\)/)
    expect(stockage()).toBe(avant)
  })

  it('anonyme sous le seuil : withheld, décompte réduit à { system, voters }, comme la base', () => {
    readE2EDecisions()
    const r = e2eCloseAnonymous(l6.anonEliminationOpen)
    expect(r).toMatchObject({ verdict: 'withheld', voters_count: 2, privacy: 'anonymous' })
    expect(r.tally).toEqual({ system: 'elimination', voters: 2 })
  })

  it('décision inconnue, close ou hors lot 6', () => {
    readE2EDecisions()
    expect(refus(() => e2eClosePreference('inconnue'))).toEqual({ code: 'P0002', message: 'decision_not_found' })
    expect(refus(() => e2eClosePreference(l6.m1))).toEqual({ code: 'P0001', message: 'decision_closed' })
    expect(() => e2eClosePreference('e2e-choix')).toThrow(/lot 6/)
  })
})

/** Décomptes réels des décisions closes amorcées (PGlite + migrations BAR-877, vecteurs de Rached), options nommées par lettre (A = 1re option). */
const LOT6_SERVER_TALLIES: Record<string, { verdict: string; tally: unknown }> = {
  m1: { verdict: 'selected', tally: { system: 'majority_judgment', voters: 5, options: [{ rank: 1, label: 'B', date_at: null, profile: [0, 1, 0, 1, 1, 2], position: 2, option_id: 'B', majority_mention: 4 }, { rank: 2, label: 'A', date_at: null, profile: [1, 0, 1, 0, 2, 1], position: 1, option_id: 'A', majority_mention: 4 }, { rank: 3, label: 'C', date_at: null, profile: [0, 0, 2, 2, 1, 0], position: 3, option_id: 'C', majority_mention: 3 }], best_mention: 4, top_option_ids: ['B'], winner_support: 3, best_option_ids: ['B'] } },
  m3: { verdict: 'rejected', tally: { system: 'majority_judgment', voters: 3, options: [{ rank: 1, label: 'A', date_at: null, profile: [1, 2, 0, 0, 0, 0], position: 1, option_id: 'A', majority_mention: 1 }, { rank: 2, label: 'B', date_at: null, profile: [2, 0, 0, 0, 0, 1], position: 2, option_id: 'B', majority_mention: 0 }, { rank: 3, label: 'C', date_at: null, profile: [3, 0, 0, 0, 0, 0], position: 3, option_id: 'C', majority_mention: 0 }], best_mention: 1, top_option_ids: [], winner_support: null, best_option_ids: ['A'] } },
  m4: { verdict: 'tie', tally: { system: 'majority_judgment', voters: 3, options: [{ rank: 1, label: 'A', date_at: null, profile: [0, 1, 1, 0, 1, 0], position: 1, option_id: 'A', majority_mention: 2 }, { rank: 1, label: 'B', date_at: null, profile: [0, 1, 1, 0, 1, 0], position: 2, option_id: 'B', majority_mention: 2 }, { rank: 3, label: 'C', date_at: null, profile: [0, 3, 0, 0, 0, 0], position: 3, option_id: 'C', majority_mention: 1 }], best_mention: 2, top_option_ids: ['A', 'B'], winner_support: null, best_option_ids: ['A', 'B'] } },
  m8: { verdict: 'selected', tally: { system: 'majority_judgment', voters: 3, options: [{ rank: 1, label: 'A', date_at: null, profile: [0, 1, 2, 0, 0, 0], position: 1, option_id: 'A', majority_mention: 2 }, { rank: 2, label: 'B', date_at: null, profile: [0, 2, 0, 0, 0, 1], position: 2, option_id: 'B', majority_mention: 1 }, { rank: 3, label: 'C', date_at: null, profile: [3, 0, 0, 0, 0, 0], position: 3, option_id: 'C', majority_mention: 0 }], best_mention: 2, top_option_ids: ['A'], winner_support: 2, best_option_ids: ['A'] } },
  m9: { verdict: 'rejected', tally: { system: 'majority_judgment', voters: 3, options: [{ rank: 1, label: 'A', date_at: null, profile: [0, 2, 0, 0, 1, 0], position: 1, option_id: 'A', majority_mention: 1 }, { rank: 1, label: 'B', date_at: null, profile: [0, 2, 0, 0, 1, 0], position: 2, option_id: 'B', majority_mention: 1 }, { rank: 3, label: 'C', date_at: null, profile: [3, 0, 0, 0, 0, 0], position: 3, option_id: 'C', majority_mention: 0 }], best_mention: 1, top_option_ids: [], winner_support: null, best_option_ids: ['A', 'B'] } },
  c1: { verdict: 'selected', tally: { system: 'ranking', voters: 5, options: [{ rank: 1, label: 'A', points: 11, date_at: null, position: 1, option_id: 'A', first_places: 2 }, { rank: 2, label: 'B', points: 10, date_at: null, position: 2, option_id: 'B', first_places: 2 }, { rank: 3, label: 'C', points: 8, date_at: null, position: 3, option_id: 'C', first_places: 1 }, { rank: 4, label: 'D', points: 1, date_at: null, position: 4, option_id: 'D', first_places: 0 }], max_points: 15, top_option_ids: ['A'], first_places_tiebreak: false } },
  c2: { verdict: 'selected', tally: { system: 'ranking', voters: 4, options: [{ rank: 1, label: 'A', points: 4, date_at: null, position: 1, option_id: 'A', first_places: 2 }, { rank: 2, label: 'B', points: 4, date_at: null, position: 2, option_id: 'B', first_places: 1 }, { rank: 2, label: 'C', points: 4, date_at: null, position: 3, option_id: 'C', first_places: 1 }], max_points: 8, top_option_ids: ['A'], first_places_tiebreak: true } },
  c3: { verdict: 'tie', tally: { system: 'ranking', voters: 3, options: [{ rank: 1, label: 'A', points: 3, date_at: null, position: 1, option_id: 'A', first_places: 1 }, { rank: 1, label: 'B', points: 3, date_at: null, position: 2, option_id: 'B', first_places: 1 }, { rank: 1, label: 'C', points: 3, date_at: null, position: 3, option_id: 'C', first_places: 1 }], max_points: 6, top_option_ids: ['A', 'B', 'C'], first_places_tiebreak: false } },
  c5: { verdict: 'selected', tally: { system: 'ranking', voters: 2, options: [{ rank: 1, label: 'A', points: 6, date_at: null, position: 1, option_id: 'A', first_places: 2 }, { rank: 2, label: 'B', points: 3, date_at: null, position: 2, option_id: 'B', first_places: 0 }, { rank: 2, label: 'C', points: 3, date_at: null, position: 3, option_id: 'C', first_places: 0 }, { rank: 4, label: 'D', points: 0, date_at: null, position: 4, option_id: 'D', first_places: 0 }], max_points: 6, top_option_ids: ['A'], first_places_tiebreak: false } },
  e1: { verdict: 'selected', tally: { rounds: [{ duel: null, round: 1, points: [{ points: 11, option_id: 'A' }, { points: 10, option_id: 'B' }, { points: 8, option_id: 'C' }, { points: 1, option_id: 'D' }], reason: 'fewest_points', eliminated_option_ids: ['D'] }, { duel: null, round: 2, points: [{ points: 6, option_id: 'A' }, { points: 5, option_id: 'B' }, { points: 4, option_id: 'C' }], reason: 'fewest_points', eliminated_option_ids: ['C'] }, { duel: null, round: 3, points: [{ points: 3, option_id: 'A' }, { points: 2, option_id: 'B' }], reason: 'final_duel', eliminated_option_ids: ['B'] }], system: 'elimination', voters: 5, options: [{ label: 'A', date_at: null, position: 1, option_id: 'A' }, { label: 'B', date_at: null, position: 2, option_id: 'B' }, { label: 'C', date_at: null, position: 3, option_id: 'C' }, { label: 'D', date_at: null, position: 4, option_id: 'D' }], final_duel: { for: 3, against: 2, option_id: 'A', opponent_option_id: 'B' }, final_round: 3, top_option_ids: ['A'] } },
  e3: { verdict: 'selected', tally: { rounds: [{ duel: [{ votes: 2, option_id: 'B' }, { votes: 1, option_id: 'C' }], round: 1, points: [{ points: 5, option_id: 'A' }, { points: 2, option_id: 'B' }, { points: 2, option_id: 'C' }], reason: 'lost_duel', eliminated_option_ids: ['C'] }, { duel: null, round: 2, points: [{ points: 3, option_id: 'A' }, { points: 0, option_id: 'B' }], reason: 'final_duel', eliminated_option_ids: ['B'] }], system: 'elimination', voters: 3, options: [{ label: 'A', date_at: null, position: 1, option_id: 'A' }, { label: 'B', date_at: null, position: 2, option_id: 'B' }, { label: 'C', date_at: null, position: 3, option_id: 'C' }], final_duel: { for: 3, against: 0, option_id: 'A', opponent_option_id: 'B' }, final_round: 2, top_option_ids: ['A'] } },
  e4: { verdict: 'selected', tally: { rounds: [{ duel: [{ votes: 2, option_id: 'A' }, { votes: 2, option_id: 'C' }], round: 1, points: [{ points: 3, option_id: 'A' }, { points: 6, option_id: 'B' }, { points: 3, option_id: 'C' }], reason: 'tied_duel', eliminated_option_ids: ['A', 'C'] }], system: 'elimination', voters: 4, options: [{ label: 'A', date_at: null, position: 1, option_id: 'A' }, { label: 'B', date_at: null, position: 2, option_id: 'B' }, { label: 'C', date_at: null, position: 3, option_id: 'C' }], final_duel: null, final_round: 1, top_option_ids: ['B'] } },
  e8: { verdict: 'tie', tally: { rounds: [{ duel: null, round: 1, points: [{ points: 6, option_id: 'A' }, { points: 6, option_id: 'B' }, { points: 0, option_id: 'C' }], reason: 'fewest_points', eliminated_option_ids: ['C'] }, { duel: null, round: 2, points: [{ points: 2, option_id: 'A' }, { points: 2, option_id: 'B' }], reason: 'tie', eliminated_option_ids: [] }], system: 'elimination', voters: 4, options: [{ label: 'A', date_at: null, position: 1, option_id: 'A' }, { label: 'B', date_at: null, position: 2, option_id: 'B' }, { label: 'C', date_at: null, position: 3, option_id: 'C' }], final_duel: null, final_round: 2, top_option_ids: ['A', 'B'] } },
  anonM1: { verdict: 'selected', tally: { system: 'majority_judgment', voters: 5, options: [{ rank: 1, label: 'B', date_at: null, profile: [0, 1, 0, 1, 1, 2], position: 2, option_id: 'B', majority_mention: 4 }, { rank: 2, label: 'A', date_at: null, profile: [1, 0, 1, 0, 2, 1], position: 1, option_id: 'A', majority_mention: 4 }, { rank: 3, label: 'C', date_at: null, profile: [0, 0, 2, 2, 1, 0], position: 3, option_id: 'C', majority_mention: 3 }], best_mention: 4, top_option_ids: ['B'], winner_support: 3, best_option_ids: ['B'] } },
  anonC1: { verdict: 'selected', tally: { system: 'ranking', voters: 5, options: [{ rank: 1, label: 'A', points: 11, date_at: null, position: 1, option_id: 'A', first_places: null }, { rank: 2, label: 'B', points: 10, date_at: null, position: 2, option_id: 'B', first_places: null }, { rank: 3, label: 'C', points: 8, date_at: null, position: 3, option_id: 'C', first_places: null }, { rank: 4, label: 'D', points: 1, date_at: null, position: 4, option_id: 'D', first_places: null }], max_points: 15, top_option_ids: ['A'], first_places_tiebreak: false } },
  anonC2: { verdict: 'selected', tally: { system: 'ranking', voters: 4, options: [{ rank: 1, label: 'A', points: 4, date_at: null, position: 1, option_id: 'A', first_places: 2 }, { rank: 2, label: 'B', points: 4, date_at: null, position: 2, option_id: 'B', first_places: 1 }, { rank: 2, label: 'C', points: 4, date_at: null, position: 3, option_id: 'C', first_places: 1 }], max_points: 8, top_option_ids: ['A'], first_places_tiebreak: true } },
  anonE1: { verdict: 'selected', tally: { rounds: [{ duel: null, round: 1, points: [{ points: 11, option_id: 'A' }, { points: 10, option_id: 'B' }, { points: 8, option_id: 'C' }, { points: 1, option_id: 'D' }], reason: 'fewest_points', eliminated_option_ids: ['D'] }, { duel: null, round: 2, points: [{ points: 6, option_id: 'A' }, { points: 5, option_id: 'B' }, { points: 4, option_id: 'C' }], reason: 'fewest_points', eliminated_option_ids: ['C'] }, { duel: null, round: 3, points: [{ points: 3, option_id: 'A' }, { points: 2, option_id: 'B' }], reason: 'final_duel', eliminated_option_ids: ['B'] }], system: 'elimination', voters: 5, options: [{ label: 'A', date_at: null, position: 1, option_id: 'A' }, { label: 'B', date_at: null, position: 2, option_id: 'B' }, { label: 'C', date_at: null, position: 3, option_id: 'C' }, { label: 'D', date_at: null, position: 4, option_id: 'D' }], final_duel: { for: 3, against: 2, option_id: 'A', opponent_option_id: 'B' }, final_round: 3, top_option_ids: ['A'] } },
  anonE9: { verdict: 'selected', tally: { rounds: [{ duel: null, round: 1, points: [{ points: 26, option_id: 'A' }, { points: 24, option_id: 'B' }, { points: 22, option_id: 'C' }, { points: 18, option_id: 'D' }, { points: 15, option_id: 'E' }, { points: 12, option_id: 'F' }, { points: 9, option_id: 'G' }, { points: 6, option_id: 'H' }, { points: 3, option_id: 'I' }, { points: 0, option_id: 'J' }], reason: 'fewest_points', eliminated_option_ids: ['J'] }, { duel: null, round: 2, points: [{ points: 23, option_id: 'A' }, { points: 21, option_id: 'B' }, { points: 19, option_id: 'C' }, { points: 15, option_id: 'D' }, { points: 12, option_id: 'E' }, { points: 9, option_id: 'F' }, { points: 6, option_id: 'G' }, { points: 3, option_id: 'H' }, { points: 0, option_id: 'I' }], reason: 'fewest_points', eliminated_option_ids: ['I'] }, { duel: null, round: 3, points: [{ points: 20, option_id: 'A' }, { points: 18, option_id: 'B' }, { points: 16, option_id: 'C' }, { points: 12, option_id: 'D' }, { points: 9, option_id: 'E' }, { points: 6, option_id: 'F' }, { points: 3, option_id: 'G' }, { points: 0, option_id: 'H' }], reason: 'fewest_points', eliminated_option_ids: ['H'] }, { duel: null, round: 4, points: [{ points: 17, option_id: 'A' }, { points: 15, option_id: 'B' }, { points: 13, option_id: 'C' }, { points: 9, option_id: 'D' }, { points: 6, option_id: 'E' }, { points: 3, option_id: 'F' }, { points: 0, option_id: 'G' }], reason: 'fewest_points', eliminated_option_ids: ['G'] }, { duel: null, round: 5, points: [{ points: 14, option_id: 'A' }, { points: 12, option_id: 'B' }, { points: 10, option_id: 'C' }, { points: 6, option_id: 'D' }, { points: 3, option_id: 'E' }, { points: 0, option_id: 'F' }], reason: 'fewest_points', eliminated_option_ids: ['F'] }, { duel: null, round: 6, points: [{ points: 11, option_id: 'A' }, { points: 9, option_id: 'B' }, { points: 7, option_id: 'C' }, { points: 3, option_id: 'D' }, { points: 0, option_id: 'E' }], reason: 'fewest_points', eliminated_option_ids: ['E'] }, { duel: null, round: 7, points: [{ points: 8, option_id: 'A' }, { points: 6, option_id: 'B' }, { points: 4, option_id: 'C' }, { points: 0, option_id: 'D' }], reason: 'fewest_points', eliminated_option_ids: ['D'] }, { duel: null, round: 8, points: [{ points: 5, option_id: 'A' }, { points: 3, option_id: 'B' }, { points: 1, option_id: 'C' }], reason: 'fewest_points', eliminated_option_ids: ['C'] }, { duel: null, round: 9, points: [{ points: 2, option_id: 'A' }, { points: 1, option_id: 'B' }], reason: 'final_duel', eliminated_option_ids: ['B'] }], system: 'elimination', voters: 3, options: [{ label: 'A', date_at: null, position: 1, option_id: 'A' }, { label: 'B', date_at: null, position: 2, option_id: 'B' }, { label: 'C', date_at: null, position: 3, option_id: 'C' }, { label: 'D', date_at: null, position: 4, option_id: 'D' }, { label: 'E', date_at: null, position: 5, option_id: 'E' }, { label: 'F', date_at: null, position: 6, option_id: 'F' }, { label: 'G', date_at: null, position: 7, option_id: 'G' }, { label: 'H', date_at: null, position: 8, option_id: 'H' }, { label: 'I', date_at: null, position: 9, option_id: 'I' }, { label: 'J', date_at: null, position: 10, option_id: 'J' }], final_duel: { for: 2, against: 1, option_id: 'A', opponent_option_id: 'B' }, final_round: 9, top_option_ids: ['A'] } },
  anonWithheld: { verdict: 'withheld', tally: { system: 'ranking', voters: 2 } },
  noVote: { verdict: 'no_result', tally: { system: 'ranking', voters: 0, options: [{ rank: null, label: 'A', points: 0, date_at: null, position: 1, option_id: 'A', first_places: 0 }, { rank: null, label: 'B', points: 0, date_at: null, position: 2, option_id: 'B', first_places: 0 }, { rank: null, label: 'C', points: 0, date_at: null, position: 3, option_id: 'C', first_places: 0 }, { rank: null, label: 'D', points: 0, date_at: null, position: 4, option_id: 'D', first_places: 0 }], max_points: 0, top_option_ids: [], first_places_tiebreak: false } },
}

/** Clôture sans votant par la base (`no_result`, B6), options nommées par lettre. */
const LOT6_EMPTY_TALLIES: Record<Lot6Systeme, { verdict: string; tally: { system: string; options: unknown[] } & Record<string, unknown> }> = {
  majority_judgment: { verdict: 'no_result', tally: { system: 'majority_judgment', voters: 0, options: [{ rank: null, label: 'A', date_at: null, profile: [0, 0, 0, 0, 0, 0], position: 1, option_id: 'A', majority_mention: null }, { rank: null, label: 'B', date_at: null, profile: [0, 0, 0, 0, 0, 0], position: 2, option_id: 'B', majority_mention: null }, { rank: null, label: 'C', date_at: null, profile: [0, 0, 0, 0, 0, 0], position: 3, option_id: 'C', majority_mention: null }], best_mention: null, top_option_ids: [], winner_support: null, best_option_ids: [] } },
  ranking: { verdict: 'no_result', tally: { system: 'ranking', voters: 0, options: [{ rank: null, label: 'A', points: 0, date_at: null, position: 1, option_id: 'A', first_places: 0 }, { rank: null, label: 'B', points: 0, date_at: null, position: 2, option_id: 'B', first_places: 0 }, { rank: null, label: 'C', points: 0, date_at: null, position: 3, option_id: 'C', first_places: 0 }, { rank: null, label: 'D', points: 0, date_at: null, position: 4, option_id: 'D', first_places: 0 }], max_points: 0, top_option_ids: [], first_places_tiebreak: false } },
  elimination: { verdict: 'no_result', tally: { rounds: [], system: 'elimination', voters: 0, options: [{ label: 'A', date_at: null, position: 1, option_id: 'A' }, { label: 'B', date_at: null, position: 2, option_id: 'B' }, { label: 'C', date_at: null, position: 3, option_id: 'C' }, { label: 'D', date_at: null, position: 4, option_id: 'D' }], final_duel: null, final_round: null, top_option_ids: [] } },
}
