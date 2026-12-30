import { describe, expect, it } from 'vitest'

import {
  addTags,
  compareVersions,
  contentFromElements,
  diffWords,
  elementDisplayState,
  elementKey,
  emptyPublicationContent,
  mediaDriveFileIds,
  publicationDateIso,
  publicationSendIssue,
  publicationStepError,
  sortElements,
  suggestedDeadlineIso,
  tallyLabel,
  toSavePayload,
  type PublicationElement,
} from '@/lib/publications'
import { formatParis } from '@/lib/paris-time'

function el(partial: Partial<PublicationElement>): PublicationElement {
  return {
    id: partial.id ?? `${partial.kind}-${partial.position ?? 1}`,
    band_id: 'b1',
    decision_id: 'd1',
    version_id: 'v1',
    kind: 'caption',
    position: 1,
    drive_file_id: null,
    drive_revision: null,
    file_name: null,
    mime_type: null,
    media_type: null,
    format: null,
    legacy_url: null,
    caption: null,
    tags: null,
    music_title: null,
    music_artist: null,
    music_url: null,
    publication_date: null,
    fingerprint: partial.fingerprint ?? `fp-${partial.id ?? partial.kind}`,
    created_at: '2026-12-13T10:00:00Z',
    ...partial,
  }
}

const media = (position: number, fileId: string, extra: Partial<PublicationElement> = {}) =>
  el({
    id: `m${position}`,
    kind: 'media',
    position,
    drive_file_id: fileId,
    file_name: `${fileId}.jpg`,
    media_type: 'photo',
    format: 'post',
    fingerprint: `media:${fileId}:post`,
    ...extra,
  })

describe('clés et ordre des éléments (contrat data-testid)', () => {
  it('media-n, puis les clés de l’enum', () => {
    expect(elementKey(media(2, 'abcdefghijk'))).toBe('media-2')
    expect(elementKey(el({ kind: 'publication_date' }))).toBe('publication_date')
  })

  it('trie médias (par position), légende, tags, musique, date', () => {
    const sorted = sortElements([
      el({ kind: 'publication_date' }),
      el({ kind: 'tags' }),
      media(2, 'bbbbbbbbbbb'),
      el({ kind: 'caption' }),
      media(1, 'aaaaaaaaaaa'),
      el({ kind: 'music' }),
    ])
    expect(sorted.map(elementKey)).toEqual([
      'media-1',
      'media-2',
      'caption',
      'tags',
      'music',
      'publication_date',
    ])
  })
})

describe('mediaDriveFileIds : médias à relire dans Drive (BAR-465)', () => {
  it('ids Drive des médias seulement, dans l’ordre ; ni ancien lien ni autre élément', () => {
    expect(
      mediaDriveFileIds([
        media(1, 'aaaaaaaaaaa'),
        el({ kind: 'caption', caption: 'Légende' }),
        media(2, 'bbbbbbbbbbb'),
        el({ id: 'legacy', kind: 'media', position: 3, legacy_url: 'https://example.com/x.jpg' }),
      ])
    ).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb'])
  })
})

describe('elementDisplayState : traduction de l’état serveur', () => {
  it('reprend blocked / changes_requested / validated sans recalcul', () => {
    expect(elementDisplayState({ status: 'blocked', my_vote: 'ok' }, { canVote: true })).toBe('blocked')
    expect(elementDisplayState({ status: 'changes_requested', my_vote: null }, { canVote: true })).toBe(
      'to_revise'
    )
    expect(elementDisplayState({ status: 'validated', my_vote: 'ok' }, { canVote: true })).toBe('validated')
  })

  it('fichier Drive modifié (BAR-465) : état propre, jamais « à modifier », même avec mon vote', () => {
    for (const my_vote of [null, 'ok', 'change'] as const)
      for (const canVote of [true, false])
        expect(elementDisplayState({ status: 'content_changed', my_vote }, { canVote })).toBe(
          'content_changed'
        )
  })

  it('en attente : « à voter » pour un votant sans vote, sinon « en cours »', () => {
    expect(elementDisplayState({ status: 'pending', my_vote: null }, { canVote: true })).toBe('to_vote')
    expect(elementDisplayState({ status: 'pending', my_vote: 'ok' }, { canVote: true })).toBe('in_progress')
    // Auteur ou votes fermés : jamais « à voter ».
    expect(elementDisplayState({ status: 'pending', my_vote: null }, { canVote: false })).toBe('in_progress')
  })

  it('pied de carte', () => {
    expect(tallyLabel({ ok: 4, change: 1, veto: 0, voters_expected: 6, pending: 1 })).toBe(
      '4 OK · 1 à modifier · 0 veto — 5/6 ont voté'
    )
  })
})

describe('suggestedDeadlineIso : la veille à 18:00, heure de Paris', () => {
  const now = new Date('2027-10-01T12:00:00Z')

  it('nuit du passage à l’heure d’hiver : 31 oct. 00:30 → 30 oct. 18:00', () => {
    const pub = publicationDateIso({ date: '2027-10-31', time: '00:30' })
    const deadline = suggestedDeadlineIso(pub, now)
    expect(deadline).toBe('2027-10-30T16:00:00.000Z')
    expect(formatParis(new Date(deadline!), 'dayMonthTime')).toBe('30 oct. à 18h00')
  })

  it('jour du passage à l’heure d’été (28 mars 2027) : 18:00 en UTC+2', () => {
    const pub = publicationDateIso({ date: '2027-03-29', time: '19:00' })
    expect(suggestedDeadlineIso(pub, new Date('2027-03-01T00:00:00Z'))).toBe('2027-03-28T16:00:00.000Z')
  })

  it('moins de 24 h avant : 2 h avant la publication', () => {
    const pub = '2027-10-01T20:00:00.000Z'
    expect(suggestedDeadlineIso(pub, now)).toBe('2027-10-01T18:00:00.000Z')
  })

  it('date incomplète : pas de proposition', () => {
    expect(publicationDateIso({ date: '', time: '18:00' })).toBeNull()
    expect(suggestedDeadlineIso(null, now)).toBeNull()
  })
})

describe('tags', () => {
  it('ajoute le #, refuse les doublons sans tenir compte de la casse', () => {
    expect(addTags([], 'live, @lasalle Rock')).toEqual(['#live', '@lasalle', '#Rock'])
    expect(addTags(['#live'], '#LIVE,')).toEqual(['#live'])
  })
})

describe('publicationStepError', () => {
  const now = new Date('2026-12-13T12:00:00Z')
  const base = {
    ...emptyPublicationContent('Post du concert'),
    media: [
      {
        drive_file_id: 'aaaaaaaaaaa',
        name: 'a.jpg',
        mime_type: 'image/jpeg',
        media_type: 'photo' as const,
        shared: true,
      },
    ],
  }

  it('étape 1 : titre, au moins un média, Reel = une vidéo, média non partagé bloquant', () => {
    expect(publicationStepError(base, 1, now)).toBeNull()
    expect(publicationStepError({ ...base, title: ' ' }, 1, now)).toMatch(/titre/)
    expect(publicationStepError({ ...base, media: [] }, 1, now)).toMatch(/au moins un média/)
    // Reel : vérifié là où on choisit le format (BAR-276).
    expect(publicationStepError({ ...base, format: 'reel' }, 1, now)).toBe(
      'Un Reel contient une seule vidéo : garde une vidéo ou choisis Post/Story.'
    )
    const video = { ...base.media[0], media_type: 'video' as const, mime_type: 'video/mp4' }
    expect(publicationStepError({ ...base, format: 'reel', media: [video] }, 1, now)).toBeNull()
    expect(publicationStepError({ ...base, format: 'reel', media: [video, video] }, 1, now)).toMatch(/Reel/)
    expect(publicationStepError({ ...base, media: [{ ...base.media[0], shared: false }] }, 1, now)).toMatch(
      /pas partagé/
    )
  })

  it('étape 2 : légende au-delà de 2 200 caractères, lien de musique https', () => {
    expect(publicationStepError({ ...base, caption: 'x'.repeat(2201) }, 2, now)).toMatch(/2/)
    expect(
      publicationStepError({ ...base, music: { title: 'T', artist: '', url: 'http://x' } }, 2, now)
    ).toMatch(/https/)
    expect(publicationStepError({ ...base, music: { title: '', artist: 'A', url: '' } }, 2, now)).toMatch(
      /titre/
    )
  })

  it('étape 3 : date future obligatoire, échéance avant la publication', () => {
    expect(publicationStepError(base, 3, now)).toMatch(/date/)
    const dated = { ...base, date: '2026-12-20', time: '18:00' }
    expect(publicationStepError(dated, 3, now)).toBeNull()
    expect(publicationStepError({ ...dated, date: '2026-12-01' }, 3, now)).toMatch(/futur/)
    expect(publicationStepError({ ...dated, deadline: '2026-12-21T10:00' }, 3, now)).toMatch(/précéder/)
  })
})

describe('publicationSendIssue', () => {
  const now = new Date('2026-12-13T12:00:00Z')
  const photo = {
    drive_file_id: 'aaaaaaaaaaa',
    name: 'a.jpg',
    mime_type: 'image/jpeg',
    media_type: 'photo' as const,
    shared: true,
  }
  const ok = { ...emptyPublicationContent('Post'), media: [photo], date: '2026-12-20', time: '18:00' }

  it('renvoie l’étape où corriger la première erreur bloquante', () => {
    expect(publicationSendIssue(ok, now)).toBeNull()
    expect(publicationSendIssue({ ...ok, format: 'reel', media: [photo, photo] }, now)).toEqual({
      step: 1,
      message: 'Un Reel contient une seule vidéo : garde une vidéo ou choisis Post/Story.',
    })
    expect(publicationSendIssue({ ...ok, media: [{ ...photo, shared: false }] }, now)?.step).toBe(1)
    expect(publicationSendIssue({ ...ok, caption: 'x'.repeat(2201) }, now)?.step).toBe(2)
    expect(publicationSendIssue({ ...ok, date: '' }, now)?.step).toBe(3)
  })
})

describe('toSavePayload / contentFromElements', () => {
  it('n’envoie jamais d’URL de média et fixe le format sur chaque média', () => {
    const payload = toSavePayload({
      ...emptyPublicationContent('T'),
      format: 'story',
      media: [
        {
          drive_file_id: 'aaaaaaaaaaa',
          name: 'a.mp4',
          mime_type: 'video/mp4',
          media_type: 'video',
          shared: true,
        },
      ],
      tags: ['#live'],
      date: '2026-12-20',
      time: '18:00',
    }) as Record<string, unknown>
    expect(JSON.stringify(payload)).not.toMatch(/url"?:\s*"http|thumbnail|link/i)
    expect(payload.media).toEqual([
      {
        drive_file_id: 'aaaaaaaaaaa',
        name: 'a.mp4',
        mime_type: 'video/mp4',
        media_type: 'video',
        format: 'story',
      },
    ])
    expect(payload.caption).toBeNull()
    expect(payload.music).toBeNull()
    expect(payload.publication_date).toBe('2026-12-20T17:00:00.000Z')
  })

  it('préremplit l’assistant depuis une version envoyée (date en heure de Paris)', () => {
    const c = contentFromElements('Post', [
      el({ kind: 'publication_date', publication_date: '2026-12-20T17:00:00Z' }),
      media(2, 'bbbbbbbbbbb', { format: 'story' }),
      media(1, 'aaaaaaaaaaa', { format: 'story' }),
      el({ kind: 'caption', caption: 'Bonjour' }),
      el({ kind: 'music', music_title: 'Titre', music_artist: null }),
    ])
    expect(c.format).toBe('story')
    expect(c.media.map((m) => m.drive_file_id)).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb'])
    expect(c.caption).toBe('Bonjour')
    expect(c.music).toEqual({ title: 'Titre', artist: '', url: '' })
    expect([c.date, c.time]).toEqual(['2026-12-20', '18:00'])
  })
})

describe('diffWords : différences de la légende', () => {
  it('reconstitue les deux textes et isole ajouts et retraits', () => {
    const before = 'On joue samedi au Rex'
    const after = 'On joue samedi 20h au Rex !'
    const parts = diffWords(before, after)
    expect(
      parts
        .filter((p) => p.type !== 'added')
        .map((p) => p.text)
        .join('')
    ).toBe(before)
    expect(
      parts
        .filter((p) => p.type !== 'removed')
        .map((p) => p.text)
        .join('')
    ).toBe(after)
    expect(parts.filter((p) => p.type === 'added').map((p) => p.text.trim())).toEqual(['20h', '!'])
    expect(parts.some((p) => p.type === 'removed')).toBe(false)
  })

  it('texte identique : une seule partie inchangée', () => {
    expect(diffWords('abc def', 'abc def')).toEqual([{ type: 'same', text: 'abc def' }])
  })
})

describe('compareVersions : empreinte serveur', () => {
  it('ordre changé : rien ne repart à zéro ; média retiré signalé', () => {
    const prev = [
      media(1, 'aaaaaaaaaaa'),
      media(2, 'bbbbbbbbbbb'),
      media(3, 'ccccccccccc'),
      el({ id: 'c0', kind: 'caption', fingerprint: 'cap' }),
    ]
    const next = [
      media(1, 'bbbbbbbbbbb', { id: 'n1' }),
      media(2, 'aaaaaaaaaaa', { id: 'n2' }),
      el({ id: 'c1', kind: 'caption', caption: 'nouveau', fingerprint: 'cap2' }),
    ]
    const cmp = compareVersions(next, prev)
    expect(cmp.status.get('n1')).toBe('unchanged')
    expect(cmp.status.get('n2')).toBe('unchanged')
    expect(cmp.status.get('c1')).toBe('changed')
    expect(cmp.previousOf.get('c1')?.id).toBe('c0')
    expect(cmp.removed.map((e) => e.drive_file_id)).toEqual(['ccccccccccc'])
  })
})
