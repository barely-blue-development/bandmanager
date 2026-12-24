import { beforeEach, describe, expect, it, vi } from 'vitest'

// Faux client Supabase : rpc() et une requête from().select().eq() qu'on peut attendre.
const rpcMock = vi.hoisted(() => vi.fn())
const lecture = vi.hoisted(() => ({ current: { data: null as unknown, error: null as unknown } }))
const fromMock = vi.hoisted(() =>
  vi.fn(() => {
    const requete = {
      select: vi.fn(() => requete),
      eq: vi.fn(() => requete),
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve(lecture.current).then(resolve, reject),
    }
    return requete
  })
)
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: rpcMock, from: fromMock } }))

import {
  ANONYMOUS_RESULT_THRESHOLD,
  anonymousProgress,
  castAnonymousBallot,
  emptyAnonymousDraft,
  encodeAnonymousBallot,
  hasParticipated,
  lastParticipationAt,
  listAllDecisionParticipations,
  listDecisionParticipations,
  participationsAsVotes,
  toAnonymousBallot,
  type AnonymousBallot,
} from '../decision-participations'

beforeEach(() => {
  rpcMock.mockReset()
  fromMock.mockClear()
  lecture.current = { data: null, error: null }
})

/** Requête construite par le n-ième appel à `supabase.from()`. */
const requete = (n = 0) => fromMock.mock.results[n].value

describe('castAnonymousBallot (RPC cast_anonymous_ballot, BAR-413)', () => {
  it('envoie le bulletin complet en un seul appel POST, jamais `{ get: true }` (C9)', async () => {
    rpcMock.mockResolvedValue({ data: null, error: null })
    await castAnonymousBallot('d1', 'v2', { system: 'approve_reject', vote: 'approve' })
    expect(rpcMock).toHaveBeenCalledTimes(1)
    // Deux arguments seulement : pas d'options `{ get: true }`, qui ferait passer le bulletin dans l'URL.
    expect(rpcMock.mock.calls[0]).toHaveLength(2)
    expect(rpcMock).toHaveBeenCalledWith('cast_anonymous_ballot', {
      p_decision_id: 'd1',
      p_version_id: 'v2',
      p_ballot: { vote: 'approve' },
    })
  })

  it.each<[string, AnonymousBallot, unknown]>([
    ['Pour / Contre', { system: 'approve_reject', vote: 'reject' }, { vote: 'reject' }],
    [
      'Disponibilités',
      { system: 'availability', answers: { o1: 'yes', o2: 'maybe', o3: 'no' } },
      { availability: { o1: 'yes', o2: 'maybe', o3: 'no' } },
    ],
    ['Choisir une option', { system: 'choice', selected: ['o2', 'o3'] }, { options: ['o2', 'o3'] }],
    ['Noter', { system: 'rating', ratings: { o1: 4, o2: 5 } }, { ratings: { o1: 4, o2: 5 } }],
  ])('%s : une seule clé de premier niveau dans `p_ballot` (BAR-410 §3.1)', async (_nom, ballot, attendu) => {
    rpcMock.mockResolvedValue({ data: null, error: null })
    await castAnonymousBallot('d1', 'v2', ballot)
    const [, args] = rpcMock.mock.calls[0]
    expect(args.p_ballot).toEqual(attendu)
    expect(Object.keys(args.p_ballot)).toHaveLength(1)
  })

  it('relance tel quel le refus de la base', async () => {
    const refus = { code: 'P0001', message: 'decision_already_voted', details: null, hint: 'Participation déjà enregistrée.' }
    rpcMock.mockResolvedValue({ data: null, error: refus })
    await expect(castAnonymousBallot('d1', 'v2', { system: 'approve_reject', vote: 'abstain' })).rejects.toBe(refus)
  })

  it('ne garde rien : ni stockage du navigateur, ni console, pendant l’envoi (C9)', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const consoles = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m))
    try {
      rpcMock.mockResolvedValue({ data: null, error: null })
      await castAnonymousBallot('d1', 'v2', { system: 'choice', selected: ['opt-hors-saison'] })
      rpcMock.mockResolvedValue({ data: null, error: { code: '22023', message: 'decision_ballot_invalid' } })
      await expect(castAnonymousBallot('d1', 'v2', { system: 'rating', ratings: { o1: 3 } })).rejects.toBeTruthy()
      expect(setItem).not.toHaveBeenCalled()
      for (const spy of consoles) expect(spy).not.toHaveBeenCalled()
    } finally {
      setItem.mockRestore()
      for (const spy of consoles) spy.mockRestore()
    }
  })
})

describe('participation (table decision_participations, BAR-413)', () => {
  const ligne = { decision_id: 'd1', voter_email: 'leo@x.fr', created_at: '2026-12-02T09:00:00Z' }

  it('fiche : lit la table filtrée par décision (qui a voté, jamais quoi)', async () => {
    lecture.current = { data: [ligne], error: null }
    await expect(listDecisionParticipations('d1')).resolves.toEqual([ligne])
    expect(fromMock).toHaveBeenCalledWith('decision_participations')
    expect(requete().select).toHaveBeenCalledWith('decision_id, voter_email, created_at')
    expect(requete().eq).toHaveBeenCalledWith('decision_id', 'd1')
  })

  it('liste : toutes les participations visibles, sans filtre', async () => {
    lecture.current = { data: [{ decision_id: 'd1', voter_email: 'leo@x.fr' }], error: null }
    await expect(listAllDecisionParticipations()).resolves.toEqual([{ decision_id: 'd1', voter_email: 'leo@x.fr' }])
    expect(fromMock).toHaveBeenCalledWith('decision_participations')
    expect(requete().select).toHaveBeenCalledWith('decision_id, voter_email')
    expect(requete().eq).not.toHaveBeenCalled()
  })

  it('réponse vide : liste vide', async () => {
    lecture.current = { data: null, error: null }
    await expect(listDecisionParticipations('d1')).resolves.toEqual([])
    await expect(listAllDecisionParticipations()).resolves.toEqual([])
  })

  it('base sans la migration du lot 5 : liste vide, aucune décision ne peut être anonyme', async () => {
    for (const error of [
      { code: '42P01', message: 'relation "public.decision_participations" does not exist' },
      { code: 'PGRST205', message: "Could not find the table 'public.decision_participations' in the schema cache" },
    ]) {
      lecture.current = { data: null, error }
      await expect(listDecisionParticipations('d1')).resolves.toEqual([])
      await expect(listAllDecisionParticipations()).resolves.toEqual([])
    }
  })

  it('autre erreur : relancée (la fiche ne devine pas « tu n’as pas voté »)', async () => {
    const error = { code: '42501', message: 'permission denied for table decision_participations' }
    lecture.current = { data: null, error }
    await expect(listDecisionParticipations('d1')).rejects.toBe(error)
    await expect(listAllDecisionParticipations()).rejects.toBe(error)
  })

  it('« Tu as voté » : la ligne du membre connecté existe, reconnue par son e-mail de membre', () => {
    const rows = [{ voter_email: 'leo@x.fr' }, { voter_email: 'ines@x.fr' }]
    expect(hasParticipated(rows, 'ines@x.fr')).toBe(true)
    expect(hasParticipated(rows, 'max@x.fr')).toBe(false)
    expect(hasParticipated(rows, null)).toBe(false)
    expect(hasParticipated(rows, undefined)).toBe(false)
    expect(hasParticipated([{ voter_email: '' }], '')).toBe(false)
    expect(hasParticipated([], 'ines@x.fr')).toBe(false)
  })

  it('participation → ligne de « qui a voté » sans aucune valeur', () => {
    expect(participationsAsVotes([{ voter_email: 'leo@x.fr' }])).toEqual([{ user_id: '', voter_email: 'leo@x.fr', vote: null }])
  })

  it('seuil de publication : 3 votants (BAR-410 §6)', () => {
    expect(ANONYMOUS_RESULT_THRESHOLD).toBe(3)
  })
})

describe('bulletin anonyme en cours de saisie (BAR-413)', () => {
  const ids = ['o1', 'o2', 'o3']

  it('saisie vide pour chaque système', () => {
    expect(emptyAnonymousDraft('approve_reject')).toEqual({ system: 'approve_reject', vote: null })
    expect(emptyAnonymousDraft('availability')).toEqual({ system: 'availability', answers: {} })
    expect(emptyAnonymousDraft('choice')).toEqual({ system: 'choice', selected: [] })
    expect(emptyAnonymousDraft('rating')).toEqual({ system: 'rating', ratings: {} })
  })

  it('Pour / Contre : un choix suffit, sans compteur', () => {
    expect(anonymousProgress({ system: 'approve_reject', vote: null }, [], false)).toEqual({ complete: false, label: null })
    expect(anonymousProgress({ system: 'approve_reject', vote: 'abstain' }, [], false)).toEqual({ complete: true, label: null })
  })

  it('Disponibilités : au moins une date, bulletin partiel accepté (BAR-410 §3.1)', () => {
    expect(anonymousProgress({ system: 'availability', answers: {} }, ids, false).complete).toBe(false)
    const une = anonymousProgress({ system: 'availability', answers: { o2: 'no' } }, ids, false)
    expect(une).toEqual({ complete: true, label: '1 date sur 3 remplie' })
    expect(anonymousProgress({ system: 'availability', answers: { o1: 'yes', o2: 'maybe', o3: 'no' } }, ids, false).complete).toBe(true)
  })

  it('Choisir une option : comme au lot 3, une réponse ou plusieurs', () => {
    expect(anonymousProgress({ system: 'choice', selected: [] }, ids, false).complete).toBe(false)
    expect(anonymousProgress({ system: 'choice', selected: ['o1'] }, ids, false)).toEqual({ complete: true, label: '1 option choisie' })
    expect(anonymousProgress({ system: 'choice', selected: ['o1', 'o2'] }, ids, false).complete).toBe(false)
    expect(anonymousProgress({ system: 'choice', selected: ['o1', 'o2'] }, ids, true)).toEqual({
      complete: true,
      label: '2 options cochées',
    })
    // Une option d'une autre version ne compte pas.
    expect(anonymousProgress({ system: 'choice', selected: ['ancienne'] }, ids, false).complete).toBe(false)
  })

  it('Noter : toutes les options doivent être notées (condition S3 de Charles)', () => {
    const partiel = anonymousProgress({ system: 'rating', ratings: { o1: 4, o2: 5 } }, ids, false)
    expect(partiel).toEqual({ complete: false, label: '2 options sur 3 notées' })
    expect(anonymousProgress({ system: 'rating', ratings: { o1: 4, o2: 5, o3: 1 } }, ids, false)).toEqual({
      complete: true,
      label: '3 options sur 3 notées',
    })
    // Une note sur une option inconnue ne complète pas le bulletin.
    expect(anonymousProgress({ system: 'rating', ratings: { o1: 4, o2: 5, autre: 3 } }, ids, false).complete).toBe(false)
    expect(anonymousProgress({ system: 'rating', ratings: {} }, [], false).complete).toBe(false)
  })

  it('saisie → bulletin envoyable', () => {
    expect(toAnonymousBallot({ system: 'approve_reject', vote: null })).toBeNull()
    expect(toAnonymousBallot({ system: 'approve_reject', vote: 'approve' })).toEqual({ system: 'approve_reject', vote: 'approve' })
    const choix = { system: 'choice' as const, selected: ['o3'] }
    expect(toAnonymousBallot(choix)).toBe(choix)
  })

  it('bulletin → `p_ballot`, pour les 4 systèmes', () => {
    expect(encodeAnonymousBallot({ system: 'approve_reject', vote: 'approve' })).toEqual({ vote: 'approve' })
    expect(encodeAnonymousBallot({ system: 'availability', answers: { o1: 'maybe' } })).toEqual({ availability: { o1: 'maybe' } })
    expect(encodeAnonymousBallot({ system: 'choice', selected: ['o1'] })).toEqual({ options: ['o1'] })
    expect(encodeAnonymousBallot({ system: 'rating', ratings: { o1: 2 } })).toEqual({ ratings: { o1: 2 } })
  })
})

describe('lastParticipationAt (BAR-478)', () => {
  const row = (voter_email: string, created_at: string) => ({ voter_email, created_at })

  it('heure de la dernière participation d’un membre actif', () => {
    const rows = [
      row('leo@x.fr', '2026-12-18T09:00:00Z'),
      row('max@x.fr', '2026-12-18T09:30:00+01:00'),
      row('nina@x.fr', '2026-12-18T08:45:00Z'),
    ]
    expect(lastParticipationAt(rows, ['leo@x.fr', 'max@x.fr', 'nina@x.fr'])).toBe(Date.parse('2026-12-18T09:00:00Z'))
  })

  it('ignore les anciens membres et les dates illisibles ; `null` sans participation datée', () => {
    const rows = [row('leo@x.fr', '2026-12-18T09:00:00Z'), row('ancien@x.fr', '2026-12-19T09:00:00Z'), row('max@x.fr', '')]
    expect(lastParticipationAt(rows, ['leo@x.fr', 'max@x.fr'])).toBe(Date.parse('2026-12-18T09:00:00Z'))
    expect(lastParticipationAt(rows, ['max@x.fr'])).toBeNull()
    expect(lastParticipationAt([], ['leo@x.fr'])).toBeNull()
  })
})
