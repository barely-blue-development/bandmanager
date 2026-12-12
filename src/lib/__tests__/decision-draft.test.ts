import { beforeEach, describe, expect, it } from 'vitest'

import {
  clearDraft,
  draftBlocker,
  draftKey,
  draftSystem,
  draftToCreateInput,
  emptyDraft,
  isDraftDeadlinePast,
  isDraftEmpty,
  loadDraft,
  parseDraft,
  saveDraft,
  suggestedSystem,
} from '@/lib/decision-draft'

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

  it('propose le système d’après le titre, sans écraser une carte touchée (BAR-207)', () => {
    expect(draftSystem({ system: null, template: 'binary', title: 'Quel bar après le concert ?' })).toBe('choice')
    expect(draftSystem({ system: 'approve_reject', template: 'binary', title: 'Quel bar après le concert ?' })).toBe(
      'approve_reject'
    )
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

describe('suggestedSystem (parcours lot 3 §1, BAR-207)', () => {
  it.each([
    ['Quand fait-on la répét ?', 'availability'],
    ["Quelle date pour la répét' ?", 'availability'],
    ['Tes dispos pour janvier', 'availability'],
    ['Disponibilités semaine 3', 'availability'],
    ['Répétition générale', 'availability'],
    ['Concert le 12/03 ?', 'availability'],
    ['Résidence du 1er déc.', 'availability'],
    ['Notez les 4 morceaux candidats', 'rating'],
    ['Vos morceaux préférés', 'rating'],
    ['NOTER les visuels', 'rating'],
    ['Quel t-shirt pour le merch ?', 'choice'],
    ['Lequel des deux devis ?', 'choice'],
    ['Choisir la salle', 'choice'],
    ['Entre Lyon et Grenoble', 'choice'],
    ['On accepte le concert à Lyon ?', 'approve_reject'],
    ['', 'approve_reject'],
  ] as const)('« %s » → %s', (title, expected) => {
    expect(suggestedSystem('binary', title)).toBe(expected)
  })

  it('ne se laisse pas piéger par des mots proches', () => {
    expect(suggestedSystem('binary', 'Disposition de la scène')).toBe('approve_reject')
    expect(suggestedSystem('binary', "L'entrée est payante ?")).toBe('approve_reject')
    expect(suggestedSystem('binary', 'Notre nouveau logo ?')).toBe('approve_reject')
  })

  it('tient compte du sujet', () => {
    expect(suggestedSystem('date')).toBe('availability')
    expect(suggestedSystem('date', 'Concert à Lyon')).toBe('availability')
    expect(suggestedSystem(null)).toBe('approve_reject')
    // Le titre l'emporte sur le sujet.
    expect(suggestedSystem('date', 'Notez les salles')).toBe('rating')
    // Sujet de contenu : une date dans le titre est une date de publication.
    expect(suggestedSystem('post', 'Post du 15 mai')).toBe('approve_reject')
    expect(suggestedSystem('binary', 'Post du 15 mai')).toBe('availability')
    expect(suggestedSystem('reel', 'Quel reel pour le 15 mai ?')).toBe('choice')
  })
})
