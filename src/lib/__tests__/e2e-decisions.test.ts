import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Json } from '@/types/supabase'
import { MESSAGE_BULLETIN_REFUSE, anonymousSendOutcome, messageErreurDecision } from '../decision-errors'
import {
  E2E_ANONYMOUS_IDS,
  E2E_DECISIONS_KEY,
  E2E_NOMINATIVE_OPEN_ID,
  E2E_OVERDUE_DEADLINE,
  e2eAddVersion,
  e2eCastAnonymousBallot,
  e2eCastBallot,
  e2eCastNominativeVote,
  e2eCloseAnonymous,
  e2eListParticipations,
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
