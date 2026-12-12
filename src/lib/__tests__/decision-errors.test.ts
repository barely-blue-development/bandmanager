import { describe, expect, it } from 'vitest'
import {
  MESSAGE_DECISION_CLOSE,
  MESSAGE_DROITS_DECISION,
  MESSAGE_ECHEANCE_PASSEE,
  MESSAGE_INCONNU,
  MESSAGE_RESEAU,
  MESSAGE_SESSION,
  DECISION_VOTE_REFUS,
  messageErreurDecision,
  refusDecision,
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
