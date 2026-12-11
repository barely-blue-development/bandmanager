import { beforeEach, describe, expect, it } from 'vitest'

import {
  clearDraft,
  draftBlocker,
  draftKey,
  draftToCreateInput,
  emptyDraft,
  isDraftDeadlinePast,
  isDraftEmpty,
  loadDraft,
  parseDraft,
  saveDraft,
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
