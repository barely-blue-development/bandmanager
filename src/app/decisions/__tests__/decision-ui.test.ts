import { describe, expect, it } from 'vitest'
import { CircleHelp, EyeOff, ToggleLeft, Users } from 'lucide-react'

import {
  ANONYMOUS_LABELS,
  ANONYMOUS_NOTICE,
  ANONYMOUS_NOTICE_BODY,
  ANONYMOUS_NOTICE_LEAD,
  ANONYMOUS_OFFLINE_MESSAGE,
  AVAILABILITY_STYLES,
  CLOSING_LABELS,
  PRIVACY_STYLES,
  SYSTEM_CARDS,
  TEMPLATE_ICON_COLOR,
  VERDICT_STYLES,
  VOTE_STYLES,
  approveRejectVerdict,
  closeReasonLabel,
  closeWithheldDescription,
  decisionKindBadge,
  isDateDecision,
  isDeadlinePassed,
  isDeadlineSoon,
  withheldSummary,
  withheldVerdict,
} from '@/app/decisions/decision-ui'
import {
  MESSAGE_BULLETIN_REFUSE,
  MESSAGE_NOUVELLE_VERSION_ANONYME,
  messageErreurDecision,
} from '@/lib/decision-errors'
import type { DecisionVoteSystem } from '@/lib/decisions'

const MIN = 60 * 1000
const HOUR = 60 * MIN

/** `now` décalé de `ms` par rapport à l'échéance (négatif = avant l'échéance). */
function at(deadline: string, ms: number): Date {
  return new Date(new Date(deadline).getTime() + ms)
}

describe('isDeadlineSoon (BAR-112)', () => {
  const deadline = '2026-12-10T18:00:00+01:00' // 18 h, heure de Paris (hiver)

  it('affiche le bandeau juste avant l’échéance', () => {
    expect(isDeadlineSoon(deadline, at(deadline, -1))).toBe(true)
    expect(isDeadlineSoon(deadline, at(deadline, -30 * MIN))).toBe(true)
  })

  it('masque le bandeau pile à l’échéance', () => {
    expect(isDeadlineSoon(deadline, at(deadline, 0))).toBe(false)
  })

  it('masque le bandeau juste après l’échéance (plus de troncature à 0 h)', () => {
    expect(isDeadlineSoon(deadline, at(deadline, 1))).toBe(false)
    expect(isDeadlineSoon(deadline, at(deadline, 30 * MIN))).toBe(false)
    expect(isDeadlineSoon(deadline, at(deadline, 59 * MIN))).toBe(false)
  })

  it('borne haute : moins de 48 h oui, 48 h pile non', () => {
    expect(isDeadlineSoon(deadline, at(deadline, -48 * HOUR + 1))).toBe(true)
    expect(isDeadlineSoon(deadline, at(deadline, -48 * HOUR))).toBe(false)
    expect(isDeadlineSoon(deadline, at(deadline, -72 * HOUR))).toBe(false)
  })

  it('échéance à minuit de Paris (= 23 h UTC la veille)', () => {
    const midnight = '2026-12-11T00:00:00+01:00'
    expect(isDeadlineSoon(midnight, new Date('2026-12-10T22:59:59.999Z'))).toBe(true)
    expect(isDeadlineSoon(midnight, new Date('2026-12-10T23:00:00Z'))).toBe(false)
    expect(isDeadlineSoon(midnight, new Date('2026-12-10T23:30:00Z'))).toBe(false)
    // Même instant écrit en UTC (format renvoyé par Postgres) : même résultat.
    expect(isDeadlineSoon('2026-12-10T23:00:00+00:00', new Date('2026-12-10T22:30:00Z'))).toBe(true)
    expect(isDeadlineSoon('2026-12-10T23:00:00+00:00', new Date('2026-12-10T23:30:00Z'))).toBe(false)
  })

  it('passage à l’heure d’été (29 mars 2026, 2 h → 3 h)', () => {
    const deadline = '2026-03-29T03:00:00+02:00' // = 01:00 UTC, juste après le saut
    expect(isDeadlineSoon(deadline, new Date('2026-03-29T00:59:59Z'))).toBe(true) // 01:59:59 heure d'hiver
    expect(isDeadlineSoon(deadline, new Date('2026-03-29T01:00:00Z'))).toBe(false)
    expect(isDeadlineSoon(deadline, new Date('2026-03-29T01:30:00Z'))).toBe(false)
    // 48 h réelles avant l'échéance, de part et d'autre du saut d'heure.
    expect(isDeadlineSoon(deadline, new Date('2026-03-27T01:00:00Z'))).toBe(false)
    expect(isDeadlineSoon(deadline, new Date('2026-03-27T01:00:00.001Z'))).toBe(true)
  })

  it('passage à l’heure d’hiver (25 octobre 2026, 3 h → 2 h)', () => {
    const deadline = '2026-10-25T02:30:00+01:00' // second 02:30 (heure d'hiver) = 01:30 UTC
    // Le premier 02:30 (heure d'été) arrive une heure plus tôt : échéance pas encore atteinte.
    expect(isDeadlineSoon(deadline, new Date('2026-10-25T02:30:00+02:00'))).toBe(true)
    expect(isDeadlineSoon(deadline, new Date('2026-10-25T01:30:00Z'))).toBe(false)
    expect(isDeadlineSoon(deadline, new Date('2026-10-25T01:31:00Z'))).toBe(false)
  })

  it('sans échéance ou date invalide : pas de bandeau', () => {
    expect(isDeadlineSoon(null)).toBe(false)
    expect(isDeadlineSoon('pas-une-date')).toBe(false)
  })
})

describe('isDeadlinePassed (BAR-136)', () => {
  const deadline = '2026-12-10T18:00:00+01:00'

  it('faux sans échéance, avant ou pile à l’échéance (la base compare `now() > deadline`)', () => {
    expect(isDeadlinePassed(null)).toBe(false)
    expect(isDeadlinePassed(deadline, at(deadline, -1))).toBe(false)
    expect(isDeadlinePassed(deadline, at(deadline, 0))).toBe(false)
  })

  it('vrai dès que l’échéance est dépassée', () => {
    expect(isDeadlinePassed(deadline, at(deadline, 1))).toBe(true)
  })

  it('date invalide : jamais passée', () => {
    expect(isDeadlinePassed('pas-une-date', new Date())).toBe(false)
  })
})

describe('approveRejectVerdict (BAR-141)', () => {
  const tally = (approve: number, reject: number, abstain = 0) => ({ approve, reject, abstain })

  it('adoptée : issue et décompte', () => {
    expect(approveRejectVerdict({ verdict: 'adopted', tally: tally(3, 1, 1) })).toEqual({
      outcome: 'adopted',
      headline: 'Adoptée',
      summary: '3 pour, 1 contre, 1 abstention.',
    })
  })

  it('égalité : rejetée, avec la règle écrite', () => {
    const v = approveRejectVerdict({ verdict: 'rejected', tally: tally(2, 2) })
    expect(v.headline).toBe('Rejetée')
    expect(v.summary).toBe("Égalité 2 pour, 2 contre. En cas d'égalité, la proposition est rejetée.")
  })

  it('aucun vote, ou seulement des abstentions : rejetée et expliquée', () => {
    // BAR-154 : deux phrases, pas de deux-points.
    expect(approveRejectVerdict({ verdict: 'rejected', tally: tally(0, 0) }).summary).toBe(
      "Personne n'a voté. Sans vote Pour, la proposition est rejetée."
    )
    expect(approveRejectVerdict({ verdict: 'rejected', tally: tally(0, 0, 2) }).summary).toMatch(/2 abstentions/)
  })

  it("l'issue vient toujours du serveur, jamais du décompte", () => {
    expect(approveRejectVerdict({ verdict: 'rejected', tally: tally(3, 1) }).outcome).toBe('rejected')
    expect(approveRejectVerdict({ verdict: 'adopted', tally: tally(1, 3) }).outcome).toBe('adopted')
  })
})

describe('closeReasonLabel (BAR-141)', () => {
  it('mode de clôture', () => {
    expect(closeReasonLabel('auto_deadline', null)).toBe("clôture automatique à l'échéance")
    expect(closeReasonLabel('auto_all_voted', null)).toMatch(/tout le monde a voté/)
    expect(closeReasonLabel('manual', 'Paul')).toBe('clôturée par Paul')
    expect(closeReasonLabel('manual', null)).toBeNull()
  })
})

describe('decisionKindBadge / isDateDecision (BAR-198)', () => {
  it('gabarit présent : libellé du gabarit', () => {
    expect(decisionKindBadge({ template_type: 'binary', subject: 'question', vote_system: 'approve_reject' })?.label).toBe('Oui / Non')
  })
  it('gabarit NULL : repli sur le sujet', () => {
    expect(decisionKindBadge({ template_type: null, subject: 'date', vote_system: 'availability' })?.label).toBe('Date')
    expect(decisionKindBadge({ template_type: null, subject: 'options', vote_system: 'choice' })?.label).toBe('Options')
  })
  it('ni gabarit ni sujet connu : pas de badge', () => {
    expect(decisionKindBadge({ template_type: null, subject: 'inconnu' as never, vote_system: 'approve_reject' })).toBeNull()
  })
  it('décision « date » : par le gabarit, ou par le sujet sans gabarit', () => {
    expect(isDateDecision({ template_type: 'date', subject: 'date' })).toBe(true)
    expect(isDateDecision({ template_type: null, subject: 'date' })).toBe(true)
    expect(isDateDecision({ template_type: 'binary', subject: 'date' })).toBe(false)
    expect(isDateDecision({ template_type: null, subject: 'options' })).toBe(false)
  })
})

describe('decisionKindBadge : « Oui / Non » réservé à Pour / Contre (BAR-807)', () => {
  // Sujet « Oui / Non » à la création : la base garde le gabarit `binary` (sujet `question`), quel que soit le système.
  const ouiNon = (vote_system: DecisionVoteSystem) => decisionKindBadge({ template_type: 'binary', subject: 'question', vote_system })

  it.each([
    ['choice', 'Choisir une option'],
    ['rating', 'Noter'],
    ['majority_judgment', 'Mentions'],
    ['ranking', 'Classer'],
    ['elimination', 'Élimination'],
    ['availability', 'Disponibilités'],
  ] as const)('gabarit « Oui / Non » + %s : libellé « %s » et icône du système', (system, label) => {
    expect(ouiNon(system)).toEqual({
      label,
      Icon: SYSTEM_CARDS[system].icon,
      // Couleur du sujet « Question », celle de l'ancien badge « Oui / Non ».
      iconColor: TEMPLATE_ICON_COLOR.binary,
    })
  })

  it('Pour / Contre : « Oui / Non » inchangé', () => {
    expect(ouiNon('approve_reject')).toEqual({ label: 'Oui / Non', Icon: ToggleLeft, iconColor: TEMPLATE_ICON_COLOR.binary })
  })

  it('système inconnu de l’écran : « Question », jamais « Oui / Non »', () => {
    expect(ouiNon('systeme_a_venir' as never)).toMatchObject({ label: 'Question', Icon: CircleHelp })
  })

  it('autres gabarits et décisions sans gabarit : inchangés, quel que soit le système', () => {
    expect(decisionKindBadge({ template_type: 'date', subject: 'date', vote_system: 'availability' })?.label).toBe('Choix de date')
    expect(decisionKindBadge({ template_type: 'story', subject: 'social_post', vote_system: 'choice' })?.label).toBe('Story')
    expect(decisionKindBadge({ template_type: 'google_drive', subject: 'document', vote_system: 'ranking' })?.label).toBe('Google Drive')
    expect(decisionKindBadge({ template_type: null, subject: 'options', vote_system: 'elimination' })?.label).toBe('Options')
    expect(decisionKindBadge({ template_type: null, subject: 'question', vote_system: 'rating' })?.label).toBe('Question')
    // Valider un contenu (lot 4) : pas de gabarit, système hors « Comment décider ? ».
    expect(decisionKindBadge({ template_type: null, subject: 'social_post', vote_system: 'element_review' })?.label).toBe('Publication')
  })
})

describe('vote anonyme : textes imposés (C10, BAR-413)', () => {
  // Cadrage BAR-407 (A7), recopié mot pour mot : toute retouche repasse par Charles.
  const TEXTE_BAR_407 =
    "Vote anonyme : personne ne voit votre choix dans l'application, administrateurs compris. Seuls la participation et le résultat final sont affichés, après la clôture. Les commentaires restent signés."
  const PROSCRITS = /totalement anonyme|impossible à retrouver/i

  it('bandeau : texte de BAR-407 mot pour mot, vouvoiement compris', () => {
    expect(ANONYMOUS_NOTICE).toBe(TEXTE_BAR_407)
  })

  it('bandeau : le découpage pour la mise en gras redonne le texte exact', () => {
    expect(ANONYMOUS_NOTICE_LEAD + ' ' + ANONYMOUS_NOTICE_BODY).toBe(ANONYMOUS_NOTICE)
    expect(ANONYMOUS_NOTICE_LEAD).toBe('Vote anonyme :')
  })

  it('hors ligne : texte de Charles, avec exactement deux espaces insécables', () => {
    expect(ANONYMOUS_OFFLINE_MESSAGE).toBe(
      "Pas de connexion\u00a0: ton vote n'a peut-être pas été reçu. Reste sur cet écran et réessaie quand le réseau revient\u00a0: il ne comptera qu'une fois."
    )
    expect(ANONYMOUS_OFFLINE_MESSAGE.match(/\u00a0/g)).toHaveLength(2)
    // Chaque « : » suit une espace insécable : jamais seul en début de ligne.
    expect(ANONYMOUS_OFFLINE_MESSAGE).not.toMatch(/[^\u00a0]:/)
  })

  it('ligne d’aide sur l’unanimité : texte de Charles (BAR-426 §3, C10) mot pour mot, insécable compris (BAR-497)', () => {
    expect(ANONYMOUS_LABELS.unanimityHint).toBe('Le résultat est un décompte\u00a0: si tout le monde vote pareil, chacun le verra.')
    expect(ANONYMOUS_LABELS.unanimityHint.replace(/\u00a0/g, ' ')).toBe(
      'Le résultat est un décompte : si tout le monde vote pareil, chacun le verra.'
    )
    expect(ANONYMOUS_LABELS.unanimityHint).not.toMatch(/[^\u00a0]:/)
  })

  it('clôture automatique en retard : texte validé par Charles (BAR-479 §3.2), fixe, insécables compris', () => {
    expect(CLOSING_LABELS.autoCloseFailed).toBe(
      "La clôture automatique n'a pas abouti\u00a0: clôture à la main dans le menu\u00a0⋯"
    )
    // Mot pour mot le texte validé, aux espaces insécables près (ni « : » ni « ⋯ » seul en début de ligne).
    expect(CLOSING_LABELS.autoCloseFailed.replace(/\u00a0/g, ' ')).toBe(
      "La clôture automatique n'a pas abouti : clôture à la main dans le menu ⋯"
    )
    // Pour tous, « résultat en cours de calcul » (validé en C10) ; jamais « Échéance » quand tous ont voté.
    expect(CLOSING_LABELS.deadline).toBe('Échéance atteinte — résultat en cours de calcul')
    expect(CLOSING_LABELS.allVoted).toMatch(/— résultat en cours de calcul$/)
    expect(CLOSING_LABELS.allVoted).not.toMatch(/Échéance/)
  })

  it('aucune expression proscrite dans les textes, libellés et messages du vote anonyme', () => {
    // Le filtre lui-même attrape bien les deux expressions, quelle que soit la casse.
    expect('Vote TOTALEMENT anonyme').toMatch(PROSCRITS)
    expect('Votre choix est impossible à retrouver.').toMatch(PROSCRITS)

    const textes = [
      ANONYMOUS_NOTICE,
      ANONYMOUS_OFFLINE_MESSAGE,
      ...Object.values(ANONYMOUS_LABELS),
      ...Object.values(CLOSING_LABELS),
      withheldSummary(2, 5),
      closeWithheldDescription(1, 5),
      withheldVerdict({ voters_count: 2, active_members_count: 5 }).headline,
      MESSAGE_NOUVELLE_VERSION_ANONYME,
      MESSAGE_BULLETIN_REFUSE,
      ...[
        'decision_already_voted',
        'decision_not_anonymous',
        'decision_anonymous_ballot_required',
        'decision_anonymous_version_locked',
        'decision_privacy_locked',
        'decision_privacy_system_unavailable',
        'decision_privacy_busy',
        'decision_participation_immutable',
        'decision_result_before_close',
      ].map((code) => messageErreurDecision({ code: 'P0001', message: code })),
    ]
    expect(textes.length).toBeGreaterThan(30)
    for (const texte of textes) {
      expect(texte).not.toMatch(PROSCRITS)
      // Parcours de Zoé (BAR-408 §8) : aucune mention de l'outil technique.
      expect(texte).not.toMatch(/supabase|postgres/i)
    }
  })
})

describe('vote anonyme : résultat non publié sous 3 votants (withheld, BAR-413)', () => {
  it('phrase « Moins de 3 personnes… », chiffres lus dans le résultat figé', () => {
    expect(withheldSummary(2, 5)).toBe(
      "Moins de 3 personnes ont voté (2 sur 5) : le résultat d'un vote anonyme n'est publié qu'à partir de 3 votants."
    )
    expect(withheldSummary(0, 4)).toContain('(0 sur 4)')
  })

  it('confirmation de clôture sans résultat : singulier pour un vote, pluriel au-delà', () => {
    expect(closeWithheldDescription(1, 5)).toBe(
      'Seulement 1 vote sur 5 : aucun résultat ne sera publié, et la clôture est définitive.'
    )
    expect(closeWithheldDescription(2, 5)).toBe(
      'Seulement 2 votes sur 5 : aucun résultat ne sera publié, et la clôture est définitive.'
    )
    expect(closeWithheldDescription(0, 5)).toMatch(/^Seulement 0 vote sur 5 :/)
  })

  it('verdict de la fiche : titre neutre et phrase avec les chiffres du serveur', () => {
    expect(withheldVerdict({ voters_count: 2, active_members_count: 5 })).toEqual({
      outcome: 'withheld',
      headline: 'Pas de résultat publié',
      summary: withheldSummary(2, 5),
    })
  })

  it('Pour / Contre sans résultat publié : jamais « Rejetée », même avec un décompte vide', () => {
    // Sous le seuil, la base ne publie que `{ system, voters }` (BAR-410 §6).
    for (const tally of [{ system: 'approve_reject', voters: 2 } as never, { approve: 0, reject: 0, abstain: 0 }]) {
      const v = approveRejectVerdict({ verdict: 'withheld', tally })
      expect(v.outcome).toBe('withheld')
      expect(v.headline).toBe('Pas de résultat publié')
      expect(`${v.headline} ${v.summary}`).not.toMatch(/rejet|adopt|égalité/i)
    }
  })

  it('style neutre : ni vert ni rouge, icône œil barré', () => {
    const s = VERDICT_STYLES.withheld
    expect(s.icon).toBe(EyeOff)
    expect(s.border).toBe('border-l-muted-foreground/40')
    expect(s.text).toBe('text-foreground')
    expect(`${s.border} ${s.text}`).not.toMatch(/emerald|green|red/)
    expect(s.icon).not.toBe(VERDICT_STYLES.rejected.icon)
    expect(s.icon).not.toBe(VERDICT_STYLES.no_result.icon)
  })
})

describe('vote anonyme : couleurs du mode (spec Susan BAR-409 §0.1, BAR-413)', () => {
  it('violet pour l’icône, le badge et le bandeau du mode anonyme, en clair et en sombre', () => {
    const a = PRIVACY_STYLES.anonymous
    expect(a.icon).toBe(EyeOff)
    for (const classes of [a.iconColor, a.badge, a.notice]) {
      expect(classes).toMatch(/(^| )text-violet-\d/)
      expect(classes).toMatch(/(^| )dark:text-violet-\d/)
    }
  })

  it('nominatif : aucune couleur, icône neutre (mode par défaut)', () => {
    expect(PRIVACY_STYLES.nominative).toEqual({ icon: Users, iconColor: 'text-muted-foreground', badge: '', notice: '' })
  })

  it('le violet n’apparaît dans aucun autre style des décisions', () => {
    const autres = [
      PRIVACY_STYLES.nominative.iconColor,
      ...Object.values(VERDICT_STYLES).flatMap((s) => [s.border, s.text]),
      ...Object.values(VOTE_STYLES).flatMap((s) => [s.text, s.selected, s.bar]),
      ...Object.values(AVAILABILITY_STYLES).flatMap((s) => [s.selected, s.bar]),
      ...Object.values(TEMPLATE_ICON_COLOR),
    ]
    for (const classes of autres) expect(classes).not.toMatch(/violet/)
  })

  it('bandeau : jamais text-muted-foreground sur bg-violet-50 (contraste 4,34:1)', () => {
    const { notice, badge } = PRIVACY_STYLES.anonymous
    expect(notice).not.toMatch(/text-muted-foreground/)
    expect(badge).not.toMatch(/text-muted-foreground/)
    expect(notice.split(' ')).toEqual(expect.arrayContaining(['bg-violet-50', 'text-violet-950', 'dark:text-violet-100']))
  })
})
