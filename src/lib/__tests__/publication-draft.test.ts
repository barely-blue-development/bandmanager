import { describe, expect, it } from 'vitest'

import {
  emptyPublicationDraft,
  loadPublicationDraft,
  parsePublicationDraft,
  publicationDraftKey,
  savePublicationDraft,
} from '@/lib/publication-draft'

describe('brouillon de publication (BAR-214)', () => {
  const key = publicationDraftKey('uid', 'new')

  it('un brouillon vide n’est pas gardé', () => {
    window.localStorage.clear()
    expect(savePublicationDraft(key, emptyPublicationDraft('Titre seul'))).toBe(true)
    expect(loadPublicationDraft(key)).toBeNull()
  })

  it('aller-retour : médias dans l’ordre, format, étape et ids serveur', () => {
    window.localStorage.clear()
    const d = emptyPublicationDraft('Post')
    d.content.format = 'reel'
    d.content.media = [
      {
        drive_file_id: 'aaaaaaaaaaa',
        name: 'a.mp4',
        mime_type: 'video/mp4',
        media_type: 'video',
        shared: false,
      },
    ]
    d.step = 2
    d.decisionId = 'd1'
    savePublicationDraft(key, d)
    const back = loadPublicationDraft(key)
    expect(back).toMatchObject({ step: 2, decisionId: 'd1', clientRequestId: d.clientRequestId })
    expect(back?.content.format).toBe('reel')
    expect(back?.content.media[0]).toMatchObject({ drive_file_id: 'aaaaaaaaaaa', shared: false })
  })

  it('lecture tolérante : JSON abîmé ou champs inconnus ignorés', () => {
    expect(parsePublicationDraft('{pas du json')).toBeNull()
    const parsed = parsePublicationDraft(
      JSON.stringify({
        content: {
          format: 'tiktok',
          media: [{ url: 'https://x' }, { drive_file_id: 'bbbbbbbbbbb' }],
          tags: [1, '#ok'],
        },
        step: 9,
      })
    )
    expect(parsed?.content.format).toBe('post')
    expect(parsed?.content.media).toHaveLength(1)
    expect(parsed?.content.tags).toEqual(['#ok'])
    expect(parsed?.step).toBe(1)
  })
})
