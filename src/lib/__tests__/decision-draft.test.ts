import { beforeEach, describe, expect, it } from 'vitest'

import {
  clearDraft,
  draftBlocker,
  draftKey,
  draftPrivacy,
  draftSystem,
  draftToCreateInput,
  emptyDraft,
  isDraftDeadlinePast,
  suggestedDeadlineInput,
  isDraftEmpty,
  loadDraft,
  parseDraft,
  saveDraft,
  suggestedSystem,
} from '@/lib/decision-draft'
import { ANONYMOUS_SYSTEMS, type VoteSystem } from '@/lib/decision-systems'

const NOW = new Date('2026-12-11T10:00:00Z') // 11h00 à Paris

function filled() {
  const d = emptyDraft(NOW)
  return { ...d, template: 'binary' as const, title: 'Affiche de Nantes', description: 'Deux options' }
}

beforeEach(() => window.localStorage.clear())

describe('brouillon de décision (BAR-141)', () => {
  it('une clé par utilisateur', () => {
    expect(draftKey('uid-ines')).toBe('bm:decision-draft:uid-ines')
  })

  it('un formulaire vide n’est pas un brouillon', () => {
    const d = emptyDraft(NOW)
    expect(isDraftEmpty(d)).toBe(true)
    expect(isDraftEmpty({ ...d, title: '  ' })).toBe(true)
    expect(isDraftEmpty({ ...d, template: 'post' })).toBe(false)
    expect(isDraftEmpty({ ...d, version: { ...d.version, music: 'x' } })).toBe(false)
  })

  it('enregistre puis relit le brouillon, sans le mélanger entre utilisateurs', () => {
    const d = filled()
    expect(saveDraft('uid-ines', d)).toBe(true)
    expect(loadDraft('uid-ines')).toEqual(d)
    expect(loadDraft('uid-paul')).toBeNull()
  })

  it('garde le même identifiant de demande d’une reprise à l’autre (création idempotente)', () => {
    const d = filled()
    saveDraft('uid-ines', d)
    expect(loadDraft('uid-ines')?.clientRequestId).toBe(d.clientRequestId)
    expect(emptyDraft().clientRequestId).not.toBe(d.clientRequestId)
  })

  it('un brouillon vidé efface la clé ; clearDraft aussi', () => {
    saveDraft('uid-ines', filled())
    saveDraft('uid-ines', emptyDraft())
    expect(window.localStorage.getItem(draftKey('uid-ines'))).toBeNull()
    saveDraft('uid-ines', filled())
    clearDraft('uid-ines')
    expect(loadDraft('uid-ines')).toBeNull()
  })

  it('signale un stockage plein au lieu de lever une erreur', () => {
    const storage = {
      setItem: () => {
        throw new DOMException('quota', 'QuotaExceededError')
      },
      removeItem: () => {},
    } as unknown as Storage
    expect(saveDraft('uid-ines', filled(), storage)).toBe(false)
  })

  it('ignore un contenu illisible ou d’un autre format', () => {
    expect(parseDraft('{pas du json')).toBeNull()
    expect(parseDraft(JSON.stringify({ v: 99, clientRequestId: 'x' }))).toBeNull()
    expect(parseDraft(JSON.stringify({ v: 1 }))).toBeNull()
    const d = parseDraft(JSON.stringify({ v: 1, clientRequestId: 'abc', template: 'inconnu', title: 3, version: { content_files: [{ id: 'f1', name: 'a.png' }, null] } }))
    expect(d?.template).toBeNull()
    expect(d?.title).toBe('')
    expect(d?.version.content_files).toEqual([{ id: 'f1', name: 'a.png', mimeType: '' }])
  })

  it('échéance passée : comparaison d’instants à l’heure de Paris', () => {
    expect(isDraftDeadlinePast('', NOW)).toBe(false)
    expect(isDraftDeadlinePast('2026-12-11T10:59', NOW)).toBe(true) // 09h59Z
    expect(isDraftDeadlinePast('2026-12-11T11:01', NOW)).toBe(false) // 10h01Z
  })

  it('échéance proposée pour décaler : demain, même heure ronde, heure de Paris (BAR-271)', () => {
    expect(suggestedDeadlineInput(new Date('2026-12-14T15:42:00Z'))).toBe('2026-12-15T16:00')
    // 23h30 à Paris : demain se calcule sur la date de Paris, pas sur la date UTC.
    expect(suggestedDeadlineInput(new Date('2026-12-31T22:30:00Z'))).toBe('2027-01-01T23:00')
    // Veille du passage à l'heure d'été : même heure murale le lendemain.
    expect(suggestedDeadlineInput(new Date('2027-03-27T09:00:00Z'))).toBe('2027-03-28T10:00')
  })

  it('échéance future dont l’heure est antérieure à l’heure courante : acceptée (BAR-271)', () => {
    // NOW = 11 déc. 2026, 11h00 à Paris : demain 08h00 est bien dans le futur.
    expect(isDraftDeadlinePast('2026-12-12T08:00', NOW)).toBe(false)
  })

  it('motif visible quand la publication est bloquée', () => {
    expect(draftBlocker({ ...filled(), template: null }, NOW)).toBe('Choisis un sujet pour publier')
    expect(draftBlocker({ ...filled(), title: ' ' }, NOW)).toBe('Ajoute un titre pour publier')
    expect(draftBlocker({ ...filled(), deadline: '2026-12-10T20:00' }, NOW)).toMatch(/échéance est passée/)
    expect(draftBlocker(filled(), NOW)).toBeNull()
  })

  it('convertit le brouillon pour la RPC de création (heure de Paris → UTC)', () => {
    const d = filled()
    const input = draftToCreateInput({
      ...d,
      deadline: '2026-12-18T20:00',
      version: { ...d.version, tags: 'rock, , live ', drive_file: { id: 'f1', name: 'a.pdf', mimeType: 'application/pdf' } },
    })
    expect(input.decision).toEqual({
      title: 'Affiche de Nantes',
      description: 'Deux options',
      template_type: 'binary',
      deadline: '2026-12-18T19:00:00.000Z',
      client_request_id: d.clientRequestId,
    })
    expect(input.decision.client_request_id).toMatch(/.+/)
    expect(input.version).toMatchObject({
      title: null,
      tags: ['rock', 'live'],
      drive_file_id: 'f1',
      drive_file_name: 'a.pdf',
      content_urls: null,
      is_active: true,
    })
  })
})

describe('lot 3 : système de vote dans le brouillon (BAR-169)', () => {
  it("relit un brouillon du lot 2 sans les champs du lot 3", () => {
    const lot2 = {
      v: 1,
      clientRequestId: 'req-1',
      template: 'date',
      title: 'Release party',
      description: '',
      deadline: '',
      version: { date_option: '2026-12-19T20:00' },
      updatedAt: NOW.toISOString(),
    }
    const draft = parseDraft(JSON.stringify(lot2))!
    expect(draft).not.toBeNull()
    expect(draft.title).toBe('Release party')
    expect(draft.version.date_option).toBe('2026-12-19T20:00')
    expect(draft.system).toBeNull()
    expect(draft.allowMultiple).toBe(false)
    expect(draft.options).toEqual(['', ''])
    expect(draft.dates).toEqual([
      { date: '', time: '' },
      { date: '', time: '' },
    ])
  })

  it('propose le système d’après le sujet tant qu’aucune carte n’est touchée', () => {
    expect(draftSystem({ system: null, template: 'date' })).toBe('availability')
    expect(draftSystem({ system: null, template: 'binary' })).toBe('approve_reject')
    expect(draftSystem({ system: 'rating', template: 'date' })).toBe('rating')
    // Base sans la migration du lot 3 : retour à Pour / Contre.
    expect(draftSystem({ system: 'choice', template: 'binary' }, false)).toBe('approve_reject')
  })

  it('garde système, options et dates à l’aller-retour', () => {
    const d = { ...filled(), system: 'choice' as const, allowMultiple: true, options: ['Noir', 'Blanc', 'Gris'] }
    const back = parseDraft(JSON.stringify(d))!
    expect(back.system).toBe('choice')
    expect(back.allowMultiple).toBe(true)
    expect(back.options).toEqual(['Noir', 'Blanc', 'Gris'])
  })

  it('n’est pas vide dès qu’une option est saisie', () => {
    expect(isDraftEmpty({ ...emptyDraft(NOW), options: ['Noir', ''] })).toBe(false)
    expect(isDraftEmpty({ ...emptyDraft(NOW), dates: [{ date: '2026-12-12', time: '' }, { date: '', time: '' }] })).toBe(false)
  })

  it('bloque la publication sans 2 dates ou options distinctes', () => {
    const base = { ...filled(), template: 'date' as const }
    expect(draftBlocker(base, NOW)).toBe('Ajoute au moins 2 dates pour publier')
    const twice = { ...base, dates: [{ date: '2026-12-12', time: '20:00' }, { date: '2026-12-12', time: '20:00' }] }
    expect(draftBlocker(twice, NOW)).toBe('Deux dates sont identiques : corrige-les pour publier')
    const ok = { ...base, dates: [{ date: '2026-12-12', time: '20:00' }, { date: '2026-12-12', time: '' }] }
    expect(draftBlocker(ok, NOW)).toBeNull()
    const choice = { ...filled(), system: 'choice' as const, options: ['Noir', ' noir '] }
    expect(draftBlocker(choice, NOW)).toBe('Deux options sont identiques : corrige-les pour publier')
  })

  it('Disponibilités : dates à l’heure de Paris dans les options de la version', () => {
    const d = {
      ...filled(),
      template: 'date' as const,
      dates: [{ date: '2026-12-12', time: '20:00' }, { date: '2026-12-13', time: '' }],
      version: { ...filled().version, date_option: '2026-12-01T10:00' },
    }
    const input = draftToCreateInput(d)
    expect(input.decision).toMatchObject({ vote_system: 'availability', allow_multiple: false })
    expect(input.version.options).toEqual([
      { date_at: '2026-12-12T19:00:00.000Z' },
      { date_at: '2026-12-12T23:00:00.000Z' },
    ])
    // L'ancienne date unique n'est pas envoyée.
    expect(input.version.date_option).toBeNull()
  })

  it('Choisir une option : plusieurs réponses et libellés nettoyés', () => {
    const d = { ...filled(), system: 'choice' as const, allowMultiple: true, options: [' Noir ', '', 'Blanc'] }
    const input = draftToCreateInput(d)
    expect(input.decision).toMatchObject({ vote_system: 'choice', allow_multiple: true })
    expect(input.version.options).toEqual([{ label: 'Noir' }, { label: 'Blanc' }])
  })

  it('Pour / Contre : aucun champ du lot 3 envoyé (base avant ou après la migration)', () => {
    const input = draftToCreateInput({ ...filled(), allowMultiple: true, options: ['A', 'B'] })
    expect(input.decision).not.toHaveProperty('vote_system')
    expect(input.decision).not.toHaveProperty('allow_multiple')
    expect(input.version).not.toHaveProperty('options')
  })
})

describe('lot 5 : Nominatif / Anonyme dans le brouillon (BAR-413)', () => {
  it('nominatif par défaut, et pour un brouillon enregistré avant le lot 5', () => {
    expect(emptyDraft(NOW).privacy).toBe('nominative')
    const avantLot5: Record<string, unknown> = { ...filled() }
    delete avantLot5.privacy
    expect(parseDraft(JSON.stringify(avantLot5))?.privacy).toBe('nominative')
    expect(parseDraft(JSON.stringify({ ...filled(), privacy: 'secret' }))?.privacy).toBe('nominative')
  })

  it('garde le mode à l’aller-retour (c’est un réglage, pas un vote)', () => {
    saveDraft('uid-ines', { ...filled(), privacy: 'anonymous' })
    expect(loadDraft('uid-ines')?.privacy).toBe('anonymous')
  })

  it('anonyme envoyé pour les 4 systèmes qui l’acceptent', () => {
    for (const system of ['approve_reject', 'availability', 'choice', 'rating'] as const) {
      expect(draftPrivacy({ privacy: 'anonymous' }, system)).toBe('anonymous')
    }
    const input = draftToCreateInput({ ...filled(), privacy: 'anonymous' })
    expect(input.decision).toMatchObject({ privacy: 'anonymous' })
    const rating = draftToCreateInput({ ...filled(), system: 'rating', options: ['A', 'B'], privacy: 'anonymous' })
    expect(rating.decision).toMatchObject({ vote_system: 'rating', privacy: 'anonymous' })
  })

  it('jamais anonyme pour un autre système (Valider un contenu)', () => {
    expect(draftPrivacy({ privacy: 'anonymous' }, 'element_review' as never)).toBe('nominative')
  })

  it('nominatif : aucun champ du lot 5 envoyé, comme avant', () => {
    expect(draftToCreateInput(filled()).decision).not.toHaveProperty('privacy')
  })

  it('base sans le lot 3 (donc sans le lot 5) : jamais anonyme', () => {
    expect(draftToCreateInput({ ...filled(), privacy: 'anonymous' }, false).decision).not.toHaveProperty('privacy')
  })
})

describe('lot 6 : Mentions, Classer, Élimination dans le brouillon (BAR-879)', () => {
  const LOT6 = ['majority_judgment', 'ranking', 'elimination'] as const

  it('garde le système du lot 6 à l’aller-retour ; un système inconnu est ignoré', () => {
    for (const system of LOT6) {
      expect(parseDraft(JSON.stringify({ ...filled(), system }))?.system).toBe(system)
    }
    expect(parseDraft(JSON.stringify({ ...filled(), system: 'borda' }))?.system).toBeNull()
  })

  it('un titre qui parle d’ordre propose Classer (mot entier), jamais Mentions ni Élimination', () => {
    for (const title of ['Ordre de la setlist', "L'ordre de passage", 'Setlist du 12', 'Classer les morceaux', 'Classement final']) {
      expect(suggestedSystem('binary', title, true)).toBe('ranking')
    }
    for (const title of ['Désordre au local', 'On ordonne ?', 'Nouveau nom']) {
      expect(suggestedSystem('binary', title, true)).toBe('approve_reject')
    }
    // Le sujet Date garde la priorité ; sans les systèmes du lot 6, aucune suggestion de Classer.
    expect(suggestedSystem('date', 'Ordre des dates', true)).toBe('availability')
    expect(suggestedSystem('binary', 'Ordre de la setlist', false)).toBe('approve_reject')
    expect(suggestedSystem('binary', 'Ordre de la setlist')).toBe('approve_reject')
  })

  it('draftSystem : suggestion par le titre, et repli sur une base sans le lot 6 ou sans le lot 3', () => {
    expect(draftSystem({ system: null, template: 'binary', title: 'Setlist de Nantes' })).toBe('ranking')
    expect(draftSystem({ system: 'rating', template: 'binary', title: 'Setlist de Nantes' })).toBe('rating')
    expect(draftSystem({ system: 'elimination', template: 'date' })).toBe('elimination')
    expect(draftSystem({ system: 'elimination', template: 'date' }, true, false)).toBe('availability')
    expect(draftSystem({ system: 'majority_judgment', template: 'binary' }, true, false)).toBe('approve_reject')
    expect(draftSystem({ system: null, template: 'binary', title: 'Setlist de Nantes' }, true, false)).toBe('approve_reject')
    expect(draftSystem({ system: 'ranking', template: 'binary' }, false)).toBe('approve_reject')
  })

  it('bloque la publication sous 3 options, avec le texte du parcours', () => {
    for (const system of LOT6) {
      const d = { ...filled(), system, options: ['Le Ferrailleur', 'La Cave', ' '] }
      expect(draftBlocker(d, NOW)).toBe('Ajoute au moins 3 options pour ce système.')
      expect(draftBlocker({ ...d, options: ['Le Ferrailleur', 'La Cave', 'Le Petit Bain'] }, NOW)).toBeNull()
      expect(draftBlocker({ ...d, options: ['A', 'B', ' a '] }, NOW)).toBe('Deux options sont identiques : corrige-les pour publier')
      const eleven = Array.from({ length: 11 }, (_, i) => `Option ${i + 1}`)
      expect(draftBlocker({ ...d, options: eleven }, NOW)).toBe('10 options au plus pour ce système.')
    }
    // Lot 3 inchangé : 2 options suffisent.
    expect(draftBlocker({ ...filled(), system: 'choice', options: ['A', 'B'] }, NOW)).toBeNull()
  })

  it('draftToCreateInput : système du lot 6, libellés nettoyés, jamais « Plusieurs réponses »', () => {
    for (const system of LOT6) {
      const input = draftToCreateInput({ ...filled(), system, allowMultiple: true, options: [' A ', '', 'B', 'C'] })
      expect(input.decision).toMatchObject({ vote_system: system, allow_multiple: false })
      expect(input.version.options).toEqual([{ label: 'A' }, { label: 'B' }, { label: 'C' }])
    }
  })

  it('base sans le lot 6 : rien du lot 6 n’est envoyé', () => {
    const input = draftToCreateInput({ ...filled(), system: 'ranking', options: ['A', 'B', 'C'] }, true, false)
    expect(input.decision).not.toHaveProperty('vote_system')
    expect(input.version).not.toHaveProperty('options')
  })

  it('anonyme accepté pour les trois systèmes du lot 6', () => {
    for (const system of LOT6) {
      const input = draftToCreateInput({ ...filled(), system, options: ['A', 'B', 'C'], privacy: 'anonymous' })
      expect(input.decision).toMatchObject({ vote_system: system, privacy: 'anonymous' })
    }
  })

  it('n’envoie jamais `anonymous` avec un système absent de ANONYMOUS_SYSTEMS (plan de test BAR-880 §5.6, point 5)', () => {
    const forged = ['element_review', 'borda', 'condorcet', '']
    const systems = [...ANONYMOUS_SYSTEMS, ...forged] as VoteSystem[]
    for (const system of systems) {
      for (const [optionSystems, preferenceSystems] of [
        [true, true],
        [true, false],
        [false, false],
      ]) {
        const draft = { ...filled(), system, options: ['A', 'B', 'C'], privacy: 'anonymous' as const }
        const { decision } = draftToCreateInput(draft, optionSystems, preferenceSystems)
        if (!('privacy' in decision)) continue
        expect(decision.privacy).toBe('anonymous')
        const sent = ('vote_system' in decision ? decision.vote_system : undefined) ?? 'approve_reject'
        expect(ANONYMOUS_SYSTEMS).toContain(sent)
        // Le système envoyé est bien celui du brouillon, ou Pour / Contre par défaut.
        expect([system, 'approve_reject']).toContain(sent)
      }
    }
    // Un système forgé ne part jamais en anonyme.
    for (const system of forged) {
      expect(draftToCreateInput({ ...filled(), system: system as VoteSystem, privacy: 'anonymous' }).decision).not.toHaveProperty('privacy')
    }
  })
})
