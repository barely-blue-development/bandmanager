import { describe, expect, it } from 'vitest'

import { buildActiveMembers, type ActiveMember } from '@/lib/app-users'
import {
  AUTO_CLOSE_GRACE_MS,
  computeParticipation,
  groupDecisionsForUser,
  isAutoCloseOverdue,
  isOwnVote,
  needsVoterList,
  type Decision,
} from '@/lib/decisions'

const paul: ActiveMember = { email: 'paul@x.fr', name: 'Paul', authUids: ['uid-paul'] }
const lea: ActiveMember = { email: 'lea@x.fr', name: 'Léa', authUids: ['uid-lea'] }
const ines: ActiveMember = { email: 'ines@x.fr', name: 'Inès', authUids: ['uid-ines'] }

function decision(id: string, status: Decision['status'] = 'open'): Decision {
  return {
    id,
    title: `Décision ${id}`,
    description: null,
    template_type: 'binary',
    status,
    created_by: 'uid-paul',
    deadline: null,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  } as Decision
}

describe('computeParticipation', () => {
  it('prend les membres actifs comme dénominateur et liste les absents en premier', () => {
    const p = computeParticipation([paul, lea, ines], [{ user_id: 'uid-ines', vote: 'approve' }], true)
    expect(p.voted).toBe(1)
    expect(p.total).toBe(3)
    expect(p.pendingNames).toEqual(['Léa', 'Paul'])
    expect(p.members.map((m) => [m.member.name, m.status])).toEqual([
      ['Léa', 'pending'],
      ['Paul', 'pending'],
      ['Inès', 'voted'],
    ])
    expect(p.members[2].vote).toBe('approve')
  })

  it("ignore le vote d'une personne qui n'est plus membre active", () => {
    const p = computeParticipation(
      [paul, lea],
      [
        { user_id: 'uid-paul', vote: 'reject' },
        { user_id: 'uid-ancien-membre', vote: 'approve' },
      ],
      true
    )
    expect(p.voted).toBe(1)
    expect(p.total).toBe(2)
  })

  it('reconnaît un membre qui a plusieurs identités de connexion', () => {
    const multi: ActiveMember = { ...paul, authUids: ['uid-google', 'uid-mail'] }
    const p = computeParticipation([multi], [{ user_id: 'uid-mail', vote: 'abstain' }], true)
    expect(p.voted).toBe(1)
    expect(p.pendingNames).toEqual([])
  })

  it('état vide : personne n’a voté', () => {
    const p = computeParticipation([paul, lea], [], true)
    expect(p.voted).toBe(0)
    expect(p.total).toBe(2)
    expect(p.pendingNames).toEqual(['Léa', 'Paul'])
  })

  it("sans la correspondance complète (BAR-109), ne désigne pas d'absent à tort", () => {
    // Seul le membre courant (Inès) est identifiable ; deux votes reçus, dont un d'un autre membre.
    const visible: ActiveMember[] = [paul, lea, ines].map((m) => (m === ines ? m : { ...m, authUids: [] }))
    const p = computeParticipation(
      visible,
      [
        { user_id: 'uid-ines', vote: 'approve' },
        { user_id: 'uid-inconnu', vote: 'reject' },
      ],
      false
    )
    expect(p.voted).toBe(2)
    expect(p.total).toBe(3)
    expect(p.pendingNames).toEqual([])
    expect(p.complete).toBe(false)
    expect(p.members.find((m) => m.member.name === 'Inès')?.status).toBe('voted')
    expect(p.members.filter((m) => m.status === 'unknown')).toHaveLength(2)
  })
})

describe('groupDecisionsForUser (« À toi de voter »)', () => {
  const decisions = [decision('a'), decision('b'), decision('c', 'closed'), decision('d')]
  const votes = [
    { decision_id: 'b', user_id: 'uid-ines' },
    { decision_id: 'c', user_id: 'uid-ines' },
    { decision_id: 'd', user_id: 'uid-paul' },
  ]

  it("place en tête les décisions ouvertes où je n'ai pas voté", () => {
    const g = groupDecisionsForUser(decisions, votes, 'uid-ines')
    expect(g.toVote.map((d) => d.id)).toEqual(['a', 'd'])
    expect(g.inProgress.map((d) => d.id)).toEqual(['b'])
    expect(g.closed.map((d) => d.id)).toEqual(['c'])
  })

  it('sans utilisateur, toutes les décisions ouvertes sont à voter', () => {
    const g = groupDecisionsForUser(decisions, votes, undefined)
    expect(g.toVote.map((d) => d.id)).toEqual(['a', 'b', 'd'])
  })

  it("échéance atteinte sans clôture : la décision n'est plus « à voter » (BAR-141)", () => {
    const now = new Date('2026-12-11T12:00:00Z')
    const due = { ...decision('e'), deadline: '2026-12-11T11:59:00Z' }
    const later = { ...decision('f'), deadline: '2026-12-11T12:01:00Z' }
    const g = groupDecisionsForUser([due, later], [], 'uid-ines', { now })
    expect(g.toVote.map((d) => d.id)).toEqual(['f'])
    expect(g.inProgress.map((d) => d.id)).toEqual(['e'])
  })
})

describe('buildActiveMembers', () => {
  const users = [
    { email: 'paul@x.fr', name: 'Paul', is_active: true },
    { email: 'lea@x.fr', name: '', is_active: true },
    { email: 'old@x.fr', name: 'Ancien', is_active: false },
  ]

  it('ne garde que les membres actifs et affiche la partie locale de l’e-mail à défaut de nom', () => {
    const r = buildActiveMembers(users, [
      { auth_uid: 'u1', email: 'paul@x.fr' },
      { auth_uid: 'u2', email: 'lea@x.fr' },
    ])
    expect(r.members.map((m) => m.name)).toEqual(['Paul', 'lea'])
    expect(r.identitiesComplete).toBe(true)
  })

  it("signale une correspondance incomplète quand seule sa propre identité est lisible", () => {
    const r = buildActiveMembers(users, [{ auth_uid: 'u1', email: 'paul@x.fr' }])
    expect(r.identitiesComplete).toBe(false)
    expect(r.members.find((m) => m.email === 'lea@x.fr')?.authUids).toEqual([])
  })
})

describe('BAR-185 : bulletin rattaché au membre par voter_email', () => {
  it('un bulletin déposé par un ancien compte compte pour le membre', () => {
    const p = computeParticipation(
      [paul, lea],
      [{ user_id: 'uid-paul-ancien', voter_email: 'paul@x.fr', vote: 'reject' }],
      true
    )
    expect(p.voted).toBe(1)
    expect(p.members.map((m) => [m.member.name, m.status, m.vote])).toEqual([
      ['Léa', 'pending', null],
      ['Paul', 'voted', 'reject'],
    ])
  })

  it('correspondance partielle : votants comptés par personne', () => {
    const p = computeParticipation(
      [paul, lea],
      [
        { user_id: 'uid-paul', voter_email: 'paul@x.fr', vote: 'approve' },
        { user_id: 'uid-lea-ancien', voter_email: 'lea@x.fr', vote: 'reject' },
      ],
      false
    )
    expect(p.voted).toBe(2)
  })

  it('« À toi de voter » : mon bulletin déposé depuis un autre compte me place dans « En cours »', () => {
    const g = groupDecisionsForUser(
      [decision('a'), decision('b')],
      [{ decision_id: 'b', user_id: 'uid-ines-ancien', voter_email: 'ines@x.fr' }],
      'uid-ines',
      { memberEmail: 'ines@x.fr' }
    )
    expect(g.toVote.map((d) => d.id)).toEqual(['a'])
    expect(g.inProgress.map((d) => d.id)).toEqual(['b'])
  })

  it('isOwnVote : même compte ou même e-mail membre, jamais un autre membre', () => {
    expect(isOwnVote({ user_id: 'u1', voter_email: 'a@x.fr' }, 'u1', null)).toBe(true)
    expect(isOwnVote({ user_id: 'u0', voter_email: 'a@x.fr' }, 'u1', 'a@x.fr')).toBe(true)
    expect(isOwnVote({ user_id: 'u0', voter_email: 'b@x.fr' }, 'u1', 'a@x.fr')).toBe(false)
    expect(isOwnVote({ user_id: 'u0', voter_email: null }, undefined, null)).toBe(false)
  })

  // Revue PR #86 : le compte uid-a a voté au nom de A, puis il est rattaché à D.
  describe('compte rattaché depuis à un autre membre (uaDevientD)', () => {
    const ancien = { user_id: 'uid-a', voter_email: 'a@x.fr', vote: 'approve' as const }
    const a: ActiveMember = { email: 'a@x.fr', name: 'A', authUids: ['uid-a2'] }
    const dMembre: ActiveMember = { email: 'd@x.fr', name: 'D', authUids: ['uid-a'] }

    it('computeParticipation : le bulletin compte pour A seulement, pas aussi pour D', () => {
      const p = computeParticipation([a, dMembre], [ancien], true)
      expect(p.voted).toBe(1)
      expect(p.pendingNames).toEqual(['D'])
      expect(p.members.find((r) => r.member.name === 'A')?.status).toBe('voted')
    })

    it('isOwnVote : côté D, le bulletin de A n’est pas le sien ; l’e-mail fait foi', () => {
      expect(isOwnVote(ancien, 'uid-a', 'd@x.fr')).toBe(false)
      expect(isOwnVote(ancien, 'uid-a2', 'a@x.fr')).toBe(true)
      // Secours sur le compte tant que l'e-mail membre n'est pas chargé, ou pour un bulletin sans e-mail.
      expect(isOwnVote(ancien, 'uid-a', null)).toBe(true)
      expect(isOwnVote({ user_id: 'uid-a', voter_email: null }, 'uid-a', 'd@x.fr')).toBe(true)
    })

    it('groupDecisionsForUser : côté D, la décision reste « À toi de voter »', () => {
      const g = groupDecisionsForUser([decision('x')], [{ decision_id: 'x', ...ancien }], 'uid-a', {
        memberEmail: 'd@x.fr',
      })
      expect(g.toVote.map((d) => d.id)).toEqual(['x'])
    })
  })
})

describe('isAutoCloseOverdue (BAR-410 §5.4, BAR-478)', () => {
  const DEADLINE = '2026-12-20T18:00:00Z'
  const at = (iso: string, deltaMs: number) => new Date(new Date(iso).getTime() + deltaMs)
  const MIN = 60 * 1000
  const anonyme = (patch: Partial<Decision> = {}) =>
    ({ status: 'open', privacy: 'anonymous', deadline: DEADLINE, ...patch }) as Pick<Decision, 'status' | 'privacy' | 'deadline'>

  it('délai de 5 min : rien avant, ni à 5 min pile ; signal au-delà', () => {
    expect(AUTO_CLOSE_GRACE_MS).toBe(5 * MIN)
    expect(isAutoCloseOverdue(anonyme(), null, at(DEADLINE, -MIN))).toBe(false)
    expect(isAutoCloseOverdue(anonyme(), null, at(DEADLINE, MIN))).toBe(false)
    expect(isAutoCloseOverdue(anonyme(), null, at(DEADLINE, 5 * MIN))).toBe(false)
    expect(isAutoCloseOverdue(anonyme(), null, at(DEADLINE, 5 * MIN + 1000))).toBe(true)
  })

  it('tous ont voté : 5 min après la dernière participation, même sans échéance ou avant elle', () => {
    const last = new Date('2026-12-18T09:00:00Z').getTime()
    const now = (deltaMs: number) => new Date(last + deltaMs)
    expect(isAutoCloseOverdue(anonyme({ deadline: null }), last, now(4 * MIN))).toBe(false)
    expect(isAutoCloseOverdue(anonyme({ deadline: null }), last, now(6 * MIN))).toBe(true)
    // Échéance encore loin : c'est le dernier vote qui compte.
    expect(isAutoCloseOverdue(anonyme(), last, now(6 * MIN))).toBe(true)
  })

  it('aucun signal en nominatif, ni une fois la décision close, ni sans clôture attendue', () => {
    const late = at(DEADLINE, 60 * MIN)
    expect(isAutoCloseOverdue(anonyme({ privacy: 'nominative' }), null, late)).toBe(false)
    expect(isAutoCloseOverdue(anonyme({ status: 'closed' }), null, late)).toBe(false)
    expect(isAutoCloseOverdue(anonyme({ deadline: null }), null, late)).toBe(false)
    expect(isAutoCloseOverdue(anonyme({ deadline: 'pas une date' }), null, late)).toBe(false)
  })
})

describe('needsVoterList (lot 6, L6-9 ; BAR-940)', () => {
  const lot6 = (patch: Partial<Decision>) =>
    ({ ...decision('d'), privacy: 'nominative', vote_system: 'ranking', ...patch }) as Decision

  it('Mentions, Classer, Élimination en nominatif, pas encore close : participation par la liste des votants', () => {
    expect(needsVoterList(lot6({ vote_system: 'majority_judgment' }))).toBe(true)
    expect(needsVoterList(lot6({ vote_system: 'ranking' }))).toBe(true)
    expect(needsVoterList(lot6({ vote_system: 'elimination' }))).toBe(true)
  })

  it('close, anonyme ou autre système : les bulletins (ou les participations) suffisent', () => {
    expect(needsVoterList(lot6({ status: 'closed' }))).toBe(false)
    expect(needsVoterList(lot6({ privacy: 'anonymous' }))).toBe(false)
    expect(needsVoterList(lot6({ vote_system: 'approve_reject' }))).toBe(false)
    expect(needsVoterList(lot6({ vote_system: 'availability' }))).toBe(false)
    expect(needsVoterList(null)).toBe(false)
  })
})
