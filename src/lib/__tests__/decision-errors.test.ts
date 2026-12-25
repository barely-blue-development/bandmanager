import { describe, expect, it } from 'vitest'
import {
  MESSAGE_BULLETIN_REFUSE,
  MESSAGE_DECISION_CLOSE,
  MESSAGE_DROITS_DECISION,
  MESSAGE_ECHEANCE_PASSEE,
  MESSAGE_INCONNU,
  MESSAGE_NOUVELLE_VERSION_ANONYME,
  MESSAGE_RESEAU,
  MESSAGE_SESSION,
  DECISION_ANONYMOUS_VOTE_REFUS,
  DECISION_VOTE_REFUS,
  anonymousSendOutcome,
  messageErreurDecision,
  refusDecision,
  type AnonymousSendOutcome,
} from '../decision-errors'
import { DecisionRefusError } from '../decisions'

// Forme des erreurs renvoyées par supabase-js (PostgrestError).
const pg = (code: string, message: string) => ({ code, message, details: null, hint: null })

describe('messageErreurDecision (BAR-107)', () => {
  it('traduit un refus de droits RLS', () => {
    expect(
      messageErreurDecision(pg('42501', 'new row violates row-level security policy for table "decision_versions"'))
    ).toBe(MESSAGE_DROITS_DECISION)
    expect(messageErreurDecision(pg('42501', 'permission denied for function create_decision'))).toBe(
      MESSAGE_DROITS_DECISION
    )
  })

  it('traduit le refus silencieux (aucune ligne modifiée)', () => {
    expect(messageErreurDecision(new DecisionRefusError())).toBe(MESSAGE_DROITS_DECISION)
  })

  it('traduit une décision close', () => {
    expect(messageErreurDecision(pg('P0001', 'decision_closed'))).toBe(MESSAGE_DECISION_CLOSE)
  })

  it("traduit une échéance passée", () => {
    expect(messageErreurDecision(pg('P0001', 'decision_deadline_passed'))).toBe(MESSAGE_ECHEANCE_PASSEE)
  })

  it('reconnaît les gardes de la base avant le code générique 42501', () => {
    expect(messageErreurDecision(pg('42501', 'decision_created_by_immutable'))).toMatch(/créateur/)
    expect(messageErreurDecision(pg('42501', 'decision_version_immutable'))).toMatch(/version/)
    expect(messageErreurDecision(pg('42501', 'decision_version_locked'))).toMatch(/déjà reçu des votes/)
  })

  it('traduit les validations de create_decision', () => {
    expect(messageErreurDecision(pg('22023', 'decision_title_required'))).toBe(
      'Le titre de la décision est obligatoire.'
    )
    expect(messageErreurDecision(pg('22023', 'decision_requires_version'))).toBe(
      'Une décision doit avoir au moins une version.'
    )
    expect(messageErreurDecision(pg('22007', 'invalid input syntax for type timestamp with time zone: "x"'))).toMatch(
      /invalide/
    )
  })

  it('traduit les erreurs réseau et les délais dépassés', () => {
    expect(messageErreurDecision(new TypeError('Failed to fetch'))).toBe(MESSAGE_RESEAU)
    expect(messageErreurDecision(new TypeError('NetworkError when attempting to fetch resource.'))).toBe(MESSAGE_RESEAU)
    expect(messageErreurDecision(new TypeError('Load failed'))).toBe(MESSAGE_RESEAU)
    expect(messageErreurDecision(new Error('Supabase fetch timeout after 20000ms'))).toBe(MESSAGE_RESEAU)
  })

  it('traduit une session expirée', () => {
    expect(messageErreurDecision(pg('PGRST301', 'JWT expired'))).toBe(MESSAGE_SESSION)
  })

  it("n'affiche jamais un message inconnu tel quel", () => {
    const brut = 'duplicate key value violates something weird'
    expect(messageErreurDecision(pg('XX000', brut))).toBe(MESSAGE_INCONNU)
    expect(messageErreurDecision(new Error('boom'))).toBe(MESSAGE_INCONNU)
    expect(messageErreurDecision(undefined)).toBe(MESSAGE_INCONNU)
    expect(messageErreurDecision(null, 'Autre défaut')).toBe('Autre défaut')
  })

  it("ne confond pas un identifiant contenu dans un mot plus long", () => {
    expect(messageErreurDecision(pg('XX000', 'xdecision_closedx'))).toBe(MESSAGE_INCONNU)
  })
})

describe('messageErreurDecision — moteur de vote (BAR-140)', () => {
  it('distingue version dépassée, décision close et échéance passée', () => {
    expect(messageErreurDecision(pg('P0001', 'decision_version_outdated'))).toMatch(/nouvelle version/)
    expect(messageErreurDecision(pg('P0001', 'decision_closed'))).toBe(MESSAGE_DECISION_CLOSE)
    expect(messageErreurDecision(pg('P0001', 'decision_deadline_passed'))).toBe(MESSAGE_ECHEANCE_PASSEE)
  })

  it('ne confond pas decision_closed_final avec decision_closed', () => {
    expect(messageErreurDecision(pg('42501', 'decision_closed_final'))).toMatch(/rouverte/)
    expect(messageErreurDecision(new Error('decision_closed_final'))).toMatch(/rouverte/)
  })

  it('traduit les nouvelles gardes avant le code générique 42501', () => {
    expect(messageErreurDecision(pg('42501', 'decision_settings_locked'))).toMatch(/votes/)
    expect(messageErreurDecision(pg('42501', 'decision_close_forbidden'))).toBe(MESSAGE_DROITS_DECISION)
    expect(messageErreurDecision(pg('22023', 'decision_privacy_unavailable'))).toMatch(/anonyme/)
  })

  it('chaque code de refus de vote a son propre message, distinct du message générique', () => {
    const messages = DECISION_VOTE_REFUS.map((c) => messageErreurDecision(pg('P0001', c)))
    expect(new Set(messages).size).toBe(DECISION_VOTE_REFUS.length)
    for (const m of messages) expect(m).not.toBe(MESSAGE_INCONNU)
    expect(messageErreurDecision(pg('42501', 'decision_vote_not_member'))).toMatch(/membres actifs/)
  })

  it('BAR-168 : chaque refus de bulletin ou d’options du lot 3 a un message lisible, sans confusion de préfixe', () => {
    const codes = [
      'decision_choice_required',
      'decision_choice_unknown_option',
      'decision_choice_invalid_value',
      'decision_choice_incomplete',
      'decision_vote_system_locked',
      'decision_choice_single_only',
      'decision_rating_out_of_range',
      'decision_options_missing',
      'decision_options_invalid',
      'decision_options_required',
      'decision_options_too_many',
      'decision_options_duplicate',
      'decision_allow_multiple_invalid',
    ]
    const messages = codes.map((c) => messageErreurDecision(pg('22023', c)))
    expect(new Set(messages).size).toBe(codes.length)
    for (const m of messages) expect(m).not.toBe(MESSAGE_INCONNU)
    // decision_choice_invalid ne capte pas decision_choice_invalid_value (et inversement).
    expect(messageErreurDecision(pg('22023', 'decision_choice_invalid_value'))).toMatch(/Si besoin/)
    expect(messageErreurDecision(pg('22023', 'decision_choice_invalid'))).toMatch(/système de vote/)
  })
})

describe('codes de refus du lot 3 (BAR-168 §5, BAR-169)', () => {
  it('chaque code de bulletin a un message lisible, distinct du code générique', () => {
    const generique = messageErreurDecision({ code: '22023', message: 'decision_choice_invalid' })
    for (const code of [
      'decision_choice_required',
      'decision_choice_unknown_option',
      'decision_choice_invalid_value',
      'decision_choice_incomplete',
      'decision_choice_single_only',
      'decision_rating_out_of_range',
      'decision_options_missing',
      'decision_options_invalid',
      'decision_options_required',
      'decision_options_too_many',
      'decision_options_duplicate',
      'decision_allow_multiple_invalid',
    ]) {
      const message = messageErreurDecision({ code: '22023', message: code })
      expect(message, code).not.toBe(MESSAGE_INCONNU)
      expect(message, code).not.toBe(generique)
      expect(refusDecision({ code: '22023', message: code }), code).toBe(message)
    }
  })
})

describe('codes du lot 6 (BAR-877, note de conception §7)', () => {
  it('chaque refus de Mentions, Classer et Élimination a un message lisible et distinct', () => {
    const codes = [
      'decision_mention_out_of_range',
      'decision_ranking_duplicate',
      'decision_options_bounds',
      'decision_choice_incomplete',
    ]
    const messages = codes.map((c) => messageErreurDecision(pg('22023', c)))
    for (const m of messages) {
      expect(m).not.toBe(MESSAGE_INCONNU)
      expect(m).not.toMatch(/decision_/)
      // Guillemets insécables : jamais « seul en fin de ligne ni » seul en début (BAR-952).
      expect(m).not.toMatch(/«(?!\u00a0)|(?<!\u00a0)»/)
    }
    expect(new Set(messages).size).toBe(codes.length)
    expect(messageErreurDecision(pg('22023', 'decision_options_bounds'))).toBe(
      'Ce système de vote demande de 3 à 10 options.',
    )
  })
})

describe('bulletin incomplet selon le système de vote (BAR-941)', () => {
  const incomplet = pg('22023', 'decision_choice_incomplete')
  const lot3 = 'Ton vote est incomplet : réponds pour chaque date ou chaque option.'

  it('Mentions : « donne une mention à chaque option »', () => {
    expect(refusDecision(incomplet, 'majority_judgment')).toBe('Ton vote est incomplet : donne une mention à chaque option.')
  })

  it('Classer et Élimination : « classe toutes les options »', () => {
    for (const system of ['ranking', 'elimination']) {
      expect(refusDecision(incomplet, system), system).toBe('Ton vote est incomplet : classe toutes les options.')
    }
  })

  it('lots 2-3, Pour / Contre ou système absent : texte du lot 3, inchangé', () => {
    expect(messageErreurDecision(incomplet)).toBe(lot3)
    for (const system of ['availability', 'rating', 'choice', 'approve_reject', null, undefined]) {
      expect(refusDecision(incomplet, system), String(system)).toBe(lot3)
    }
  })

  it('les autres refus et les échecs réseau ne dépendent pas du système', () => {
    const doublon = pg('22023', 'decision_ranking_duplicate')
    expect(refusDecision(doublon, 'ranking')).toBe(messageErreurDecision(doublon))
    expect(refusDecision(pg('P0001', 'decision_closed'), 'majority_judgment')).toBe(MESSAGE_DECISION_CLOSE)
    expect(refusDecision(new TypeError('Failed to fetch'), 'majority_judgment')).toBeNull()
  })
})

describe('BAR-185 : bulletin en double sur (version_id, user_id)', () => {
  const err = pg('23505', 'duplicate key value violates unique constraint "decision_votes_version_id_user_id_key"')

  it('message dédié, et refus définitif (réessayer ne sert à rien)', () => {
    expect(messageErreurDecision(err)).toMatch(/déjà voté sur cette version au nom d’un autre membre/)
    expect(refusDecision(err)).toBe(messageErreurDecision(err))
  })

  it('les autres doublons gardent le message générique', () => {
    expect(messageErreurDecision(pg('23505', 'duplicate key value violates unique constraint "x_key"'))).toMatch(
      /conflit avec une modification récente/
    )
  })
})

describe('vote anonyme : suite d’un envoi refusé (BAR-413, contrat BAR-410 §3.1)', () => {
  type CodeAnonyme = (typeof DECISION_ANONYMOUS_VOTE_REFUS)[number]
  // Errcode de chaque code de `cast_anonymous_ballot`, et suite attendue à l'écran.
  const SUITES: Record<CodeAnonyme, [errcode: string, suite: AnonymousSendOutcome]> = {
    // Refus définitifs : renvoyer le même bulletin échouerait toujours, donc pas de « Réessayer ».
    decision_vote_not_member: [
      '42501',
      { kind: 'refused', message: 'Seuls les membres actifs du groupe peuvent voter.', retry: false },
    ],
    decision_not_found: [
      'P0002',
      { kind: 'refused', message: "Cette décision n'existe plus ou n'est plus accessible.", retry: false },
    ],
    decision_not_anonymous: [
      '22023',
      { kind: 'refused', message: "Cette décision n'est pas en vote anonyme. Recharge la page.", retry: false },
    ],
    decision_closed: ['P0001', { kind: 'closed' }],
    decision_deadline_passed: ['P0001', { kind: 'closed' }],
    decision_version_outdated: ['P0001', { kind: 'outdated', message: MESSAGE_NOUVELLE_VERSION_ANONYME }],
    decision_ballot_invalid: ['22023', { kind: 'outdated', message: MESSAGE_BULLETIN_REFUSE }],
    decision_already_voted: ['P0001', { kind: 'already_voted' }],
  }

  it('la liste fermée compte exactement les 8 codes du contrat', () => {
    expect([...DECISION_ANONYMOUS_VOTE_REFUS].sort()).toEqual(Object.keys(SUITES).sort())
  })

  it.each(
    DECISION_ANONYMOUS_VOTE_REFUS.map((code): [string, string, AnonymousSendOutcome] => [code, ...SUITES[code]])
  )('%s (%s) : suite prévue, jamais « réponse inconnue »', (code, errcode, attendu) => {
    expect(anonymousSendOutcome(pg(errcode, code))).toEqual(attendu)
  })

  it('« déjà voté » levé comme une Error portant un code (harnais E2E) : « Tu as voté. »', () => {
    const err = Object.assign(new Error('decision_already_voted'), { code: 'P0001', details: null, hint: null })
    expect(anonymousSendOutcome(err)).toEqual({ kind: 'already_voted' })
  })

  it('réseau coupé ou réponse perdue : réponse inconnue, cause réseau (on relit la participation)', () => {
    for (const err of [
      new TypeError('Failed to fetch'),
      new TypeError('Load failed'),
      new TypeError('NetworkError when attempting to fetch resource.'),
      new Error('Supabase fetch timeout after 20000ms'),
    ]) {
      expect(anonymousSendOutcome(err), err.message).toEqual({ kind: 'unknown', network: true })
    }
  })

  it('réponse illisible : réponse inconnue, sans cause réseau', () => {
    expect(anonymousSendOutcome(new Error('boom'))).toEqual({ kind: 'unknown', network: false })
    expect(anonymousSendOutcome(pg('XX000', 'internal error'))).toEqual({ kind: 'unknown', network: false })
    expect(anonymousSendOutcome(undefined)).toEqual({ kind: 'unknown', network: false })
  })

  it('autre refus de la base (session, droits) : message lisible, « Réessayer » proposé', () => {
    expect(anonymousSendOutcome(pg('PGRST301', 'JWT expired'))).toEqual({
      kind: 'refused',
      message: MESSAGE_SESSION,
      retry: true,
    })
    expect(anonymousSendOutcome(pg('42501', 'permission denied for function cast_anonymous_ballot'))).toEqual({
      kind: 'refused',
      message: MESSAGE_DROITS_DECISION,
      retry: true,
    })
  })

  it('envoi concurrent (decision_privacy_busy) : refus passager, « Réessayer » proposé', () => {
    expect(anonymousSendOutcome(pg('55P03', 'decision_privacy_busy'))).toEqual({
      kind: 'refused',
      message: 'Un vote est en cours d’envoi : réessaie dans un instant.',
      retry: true,
    })
  })

  it('ne confond pas un code plus long (decision_closed_final) avec une décision close', () => {
    expect(anonymousSendOutcome(pg('42501', 'decision_closed_final')).kind).toBe('refused')
    expect(anonymousSendOutcome(pg('P0001', 'xdecision_already_votedx')).kind).not.toBe('already_voted')
  })
})

describe('vote anonyme : messages hors vote (BAR-413, contrat BAR-410 §3.2 et §7)', () => {
  const HORS_VOTE: Array<[string, string]> = [
    ['decision_anonymous_ballot_required', 'Cette décision est en vote anonyme. Recharge la page pour voter.'],
    [
      'decision_anonymous_version_locked',
      'Vote anonyme en cours : pour changer le contenu, clôture cette décision et crée-en une nouvelle.',
    ],
    ['decision_privacy_locked', 'Une décision anonyme ne peut pas repasser en nominatif.'],
    ['decision_privacy_system_unavailable', 'Ce système de vote est toujours nominatif.'],
    ['decision_privacy_busy', 'Un vote est en cours d’envoi : réessaie dans un instant.'],
  ]

  it.each(HORS_VOTE)('%s : message dédié, avant le code générique 42501', (code, attendu) => {
    for (const errcode of ['P0001', '42501', '22023']) {
      expect(messageErreurDecision(pg(errcode, code)), errcode).toBe(attendu)
    }
  })

  it('les 5 messages sont distincts entre eux et du message générique', () => {
    const messages = HORS_VOTE.map(([code]) => messageErreurDecision(pg('42501', code)))
    expect(new Set(messages).size).toBe(HORS_VOTE.length)
    for (const m of messages) {
      expect(m).not.toBe(MESSAGE_INCONNU)
      expect(m).not.toBe(MESSAGE_DROITS_DECISION)
    }
  })

  it('ne confond pas la version verrouillée du vote anonyme avec celle du vote nominatif', () => {
    expect(messageErreurDecision(pg('42501', 'decision_anonymous_version_locked'))).toMatch(/^Vote anonyme en cours/)
    expect(messageErreurDecision(pg('42501', 'decision_version_locked'))).toMatch(/déjà reçu des votes/)
  })

  it('participation et résultat protégés : messages lisibles', () => {
    expect(messageErreurDecision(pg('42501', 'decision_participation_immutable'))).toBe(
      'Une participation ne peut être ni modifiée ni supprimée.'
    )
    expect(messageErreurDecision(pg('42501', 'decision_result_before_close'))).toBe('Le résultat n’est publié qu’à la clôture.')
  })
})

describe('vote anonyme : aucune valeur du bulletin dans un message affiché (C9, BAR-413)', () => {
  // Valeurs qu'un bulletin ou une ligne pourrait porter : libellé et identifiant d'option, choix, clé, e-mail.
  const VALEURS = ['Hors Saison', 'e2e-anon-choix-o2', 'reject', '"ratings"', 'leo@example.com']
  const fuites = (texte: string) => VALEURS.filter((v) => texte.includes(v))
  const avecValeurs = (message: string, code = 'P0001') => ({
    code,
    message,
    details: `Bulletin ${VALEURS.join(' ')}`,
    hint: `Valeurs : ${VALEURS.join(', ')}`,
  })
  const CODES = [
    ...DECISION_ANONYMOUS_VOTE_REFUS,
    'decision_anonymous_ballot_required',
    'decision_anonymous_version_locked',
    'decision_privacy_locked',
    'decision_privacy_system_unavailable',
    'decision_privacy_busy',
  ]

  it('ni `details` ni `hint` ne passent dans le message, pour chaque code', () => {
    for (const code of CODES) {
      const err = avecValeurs(code)
      expect(fuites(messageErreurDecision(err)), code).toEqual([])
      const suite = anonymousSendOutcome(err)
      expect(fuites('message' in suite ? suite.message : ''), code).toEqual([])
    }
  })

  it('un message brut inconnu n’est jamais affiché, même s’il cite une valeur', () => {
    const err = avecValeurs('invalid input syntax: {"vote":"reject"} pour Hors Saison', 'XX000')
    expect(messageErreurDecision(err)).toBe(MESSAGE_INCONNU)
    expect(anonymousSendOutcome(err)).toEqual({ kind: 'unknown', network: false })
  })
})

describe('BAR-466 : fichier Drive qui n’est ni une photo ni une vidéo', () => {
  it('message dédié, sans confusion avec publication_media_invalid', () => {
    const type = messageErreurDecision(pg('22023', 'publication_media_type_invalid'))
    const invalide = messageErreurDecision(pg('22023', 'publication_media_invalid'))
    expect(type).toMatch(/photos et les vidéos/)
    expect(type).not.toBe(invalide)
    expect(type).not.toBe(MESSAGE_INCONNU)
    expect(messageErreurDecision(pg('P0001', 'publication_media_type_invalid'))).toBe(type)
  })
})

describe('BAR-490 : média Drive dont le serveur n’a jamais lu le type', () => {
  it('invite à ouvrir l’aperçu puis à réessayer', () => {
    const m = messageErreurDecision(pg('P0001', 'publication_media_unverified'))
    expect(m).toBe('Ouvre l’aperçu de chaque média pour qu’il soit vérifié, puis réessaie.')
    expect(m).not.toBe(messageErreurDecision(pg('P0001', 'publication_media_type_invalid')))
    expect(refusDecision(pg('P0001', 'publication_media_unverified'))).toBe(m)
  })
})
