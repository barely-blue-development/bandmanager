// BAR-843 : règles de la page Paramètres > Profil (spec BAR-838 révision 2).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const result = { data: [{ email: 'max@exemple.fr' }] as unknown, error: null as unknown }
  const chain: Record<string, ReturnType<typeof vi.fn>> = {}
  for (const method of ['update', 'eq', 'neq', 'select', 'order']) {
    chain[method] = vi.fn(() => chain)
  }
  // La chaîne se résout comme une requête PostgREST.
  ;(chain as unknown as PromiseLike<unknown>).then = ((resolve: (value: unknown) => unknown) =>
    Promise.resolve(result).then(resolve)) as PromiseLike<unknown>['then']
  return { result, chain, from: vi.fn(() => chain) }
})

vi.mock('@/lib/supabase', () => ({ supabase: { from: mocks.from } }))

import {
  DATA_REQUEST_SUBJECT,
  NAME_EMPTY_MESSAGE,
  OTHER_INSTRUMENT_EMPTY_MESSAGE,
  buildDataRequestMailto,
  buildInstruments,
  fetchPreviousLogin,
  formatInstruments,
  formatPreviousLogin,
  latestPreviousLogin,
  listOtherActiveAdmins,
  signInMethods,
  signInMethodsLabel,
  splitInstruments,
  updateOwnProfile,
  validateDisplayName,
} from '../profile'

const NBSP = '\u00a0'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.result.data = [{ email: 'max@exemple.fr' }]
  mocks.result.error = null
})

describe('validateDisplayName (écrans 07 et 08)', () => {
  it('retire les espaces de début et de fin', () => {
    expect(validateDisplayName('  Max  ')).toEqual({ ok: true, value: 'Max' })
  })

  it('refuse un nom vide ou fait d’espaces', () => {
    expect(validateDisplayName('')).toEqual({ ok: false, message: NAME_EMPTY_MESSAGE })
    expect(validateDisplayName('   ')).toEqual({ ok: false, message: 'Le nom ne peut pas être vide.' })
  })

  it('40 caractères au plus (contrainte SQL de BAR-842)', () => {
    expect(validateDisplayName('a'.repeat(40))).toEqual({ ok: true, value: 'a'.repeat(40) })
    expect(validateDisplayName('a'.repeat(41)).ok).toBe(false)
  })
})

describe('instruments (écrans 09 et 10)', () => {
  it('liste enregistrée → puces dans l’ordre de la maquette, et « Autre »', () => {
    expect(splitInstruments(['Guitare', 'Chant', 'Saxophone'])).toEqual({
      selected: ['Chant', 'Guitare'],
      other: 'Saxophone',
    })
    expect(splitInstruments(null)).toEqual({ selected: [], other: null })
  })

  it('un seul instrument libre : le premier remplit « Autre »', () => {
    expect(splitInstruments(['Kazoo', 'Banjo']).other).toBe('Kazoo')
  })

  it('puces + « Autre » → liste enregistrée, « Autre » en dernier', () => {
    expect(buildInstruments(['Guitare', 'Chant'], true, ' Saxophone ')).toEqual({
      ok: true,
      value: ['Chant', 'Guitare', 'Saxophone'],
    })
  })

  it('aucune sélection est permis', () => {
    expect(buildInstruments([], false, '')).toEqual({ ok: true, value: [] })
  })

  it('« Autre » coché mais vide : erreur', () => {
    expect(buildInstruments(['Basse'], true, '  ')).toEqual({ ok: false, message: OTHER_INSTRUMENT_EMPTY_MESSAGE })
    expect(OTHER_INSTRUMENT_EMPTY_MESSAGE).toBe(`Précisez l’instrument ou désélectionnez «${NBSP}Autre${NBSP}».`)
  })

  it('« Autre » décoché : le texte saisi est ignoré', () => {
    expect(buildInstruments(['Basse'], false, 'Saxophone')).toEqual({ ok: true, value: ['Basse'] })
  })

  it('« Autre » qui reprend un instrument proposé compte pour la puce', () => {
    expect(buildInstruments([], true, 'guitare')).toEqual({ ok: true, value: ['Guitare'] })
  })

  it('« Autre » : 30 caractères au plus (contrainte SQL de BAR-842)', () => {
    expect(buildInstruments([], true, 'a'.repeat(30)).ok).toBe(true)
    expect(buildInstruments([], true, 'a'.repeat(31)).ok).toBe(false)
  })

  it('affichage : joints par « , »', () => {
    expect(formatInstruments(['Guitare', 'Chant'])).toBe('Guitare, Chant')
    expect(formatInstruments([])).toBe('')
    expect(formatInstruments(undefined)).toBe('')
  })
})

describe('formatPreviousLogin (A1), sans dépendre de la date du jour', () => {
  // 24/12/2026 10:00 à Paris (UTC+1 en hiver).
  const now = new Date('2026-12-24T09:00:00Z')

  it('le jour même : « Aujourd’hui, 9 h 05 »', () => {
    expect(formatPreviousLogin('2026-12-24T08:05:00Z', now)).toBe(`Aujourd’hui, 9${NBSP}h${NBSP}05`)
  })

  it('la veille : « Hier, 22 h 14 »', () => {
    expect(formatPreviousLogin('2026-12-23T21:14:00Z', now)).toBe(`Hier, 22${NBSP}h${NBSP}14`)
  })

  it('plus ancien : « 12 déc., 18 h 30 »', () => {
    expect(formatPreviousLogin('2026-12-12T17:30:00Z', now)).toBe(`12 déc., 18${NBSP}h${NBSP}30`)
  })

  it('une autre année : l’année est ajoutée', () => {
    expect(formatPreviousLogin('2025-12-23T17:30:00Z', now)).toBe(`23 déc. 2025, 18${NBSP}h${NBSP}30`)
  })

  it('le jour se lit à l’heure de Paris, pas en UTC', () => {
    // 23:30 UTC le 23/12 = 00:30 le 24/12 à Paris : « Aujourd’hui ».
    expect(formatPreviousLogin('2026-12-23T23:30:00Z', now)).toBe(`Aujourd’hui, 0${NBSP}h${NBSP}30`)
    // En été (UTC+2) : 22:30 UTC le 14/07 = 00:30 le 15/07 à Paris.
    expect(formatPreviousLogin('2026-07-14T22:30:00Z', new Date('2026-07-15T10:00:00Z'))).toBe(
      `Aujourd’hui, 0${NBSP}h${NBSP}30`
    )
  })

  it('« Hier » franchit le changement de mois et d’année', () => {
    expect(formatPreviousLogin('2026-12-31T20:00:00Z', new Date('2027-01-01T10:00:00Z'))).toBe(
      `Hier, 21${NBSP}h${NBSP}00`
    )
  })

  it('sans valeur : « Aucune »', () => {
    expect(formatPreviousLogin(null, now)).toBe('Aucune')
    expect(formatPreviousLogin(undefined, now)).toBe('Aucune')
    expect(formatPreviousLogin('pas une date', now)).toBe('Aucune')
  })
})

describe('connexion précédente : plusieurs identités', () => {
  it('prend la plus récente des valeurs précédentes', () => {
    expect(
      latestPreviousLogin([
        { previous_login_at: '2026-12-20T10:00:00Z' },
        { previous_login_at: null },
        { previous_login_at: '2026-12-22T10:00:00Z' },
        {},
      ])
    ).toBe('2026-12-22T10:00:00Z')
    expect(latestPreviousLogin([{ previous_login_at: null }])).toBeNull()
  })

  it('lit les identités du membre par son e-mail', async () => {
    mocks.result.data = [
      { auth_uid: 'a', email: 'max@exemple.fr', previous_login_at: '2026-12-21T10:00:00Z' },
      { auth_uid: 'b', email: 'max@exemple.fr', previous_login_at: '2026-12-23T10:00:00Z' },
    ]
    await expect(fetchPreviousLogin('max@exemple.fr')).resolves.toBe('2026-12-23T10:00:00Z')
    expect(mocks.from).toHaveBeenCalledWith('app_user_identities')
    expect(mocks.chain.eq).toHaveBeenCalledWith('email', 'max@exemple.fr')
  })

  it('colonne absente (migration BAR-842 pas encore appliquée) : « Aucune », pas d’erreur', async () => {
    mocks.result.data = [{ auth_uid: 'a', email: 'max@exemple.fr', last_login_at: '2026-12-24T09:00:00Z' }]
    await expect(fetchPreviousLogin('max@exemple.fr')).resolves.toBeNull()
  })
})

describe('updateOwnProfile', () => {
  it('met à jour sa propre fiche, par son e-mail', async () => {
    await updateOwnProfile('max@exemple.fr', { phone: '+33612345678' })
    expect(mocks.from).toHaveBeenCalledWith('app_users')
    expect(mocks.chain.update).toHaveBeenCalledWith({ phone: '+33612345678' })
    expect(mocks.chain.eq).toHaveBeenCalledWith('email', 'max@exemple.fr')
  })

  it('lève si la base refuse', async () => {
    mocks.result.error = { code: '23514', message: 'check constraint' }
    await expect(updateOwnProfile('max@exemple.fr', { name: 'Max' })).rejects.toMatchObject({ code: '23514' })
  })

  it('lève si aucune ligne n’est modifiée (droits)', async () => {
    mocks.result.data = []
    await expect(updateOwnProfile('max@exemple.fr', { name: 'Max' })).rejects.toThrow()
  })
})

describe('moyens de connexion', () => {
  const identities = (...providers: string[]) =>
    ({ identities: providers.map((provider) => ({ provider })), app_metadata: {} }) as unknown as Parameters<
      typeof signInMethods
    >[0]

  it.each([
    [['email'], { google: false, email: true }, 'E-mail et mot de passe'],
    [['google'], { google: true, email: false }, 'Google'],
    [['google', 'email'], { google: true, email: true }, 'Google · E-mail'],
  ])('%j', (providers, methods, label) => {
    expect(signInMethods(identities(...providers))).toEqual(methods)
    expect(signInMethodsLabel(methods)).toBe(label)
  })

  it('sans identités chargées : repli sur app_metadata.providers', () => {
    expect(
      signInMethods({ identities: undefined, app_metadata: { providers: ['google'] } } as unknown as Parameters<
        typeof signInMethods
      >[0])
    ).toEqual({ google: true, email: false })
  })

  it('rien de connu : pas de libellé', () => {
    expect(signInMethodsLabel({ google: false, email: false })).toBeNull()
  })
})

describe('Mes données (écrans 18 et 18 bis)', () => {
  it('liste les admins actifs, hors soi-même', async () => {
    mocks.result.data = [{ email: 'claire@exemple.fr', name: 'Claire' }]
    await expect(listOtherActiveAdmins('max@exemple.fr')).resolves.toEqual([{ email: 'claire@exemple.fr', name: 'Claire' }])
    expect(mocks.chain.eq).toHaveBeenCalledWith('role', 'admin')
    expect(mocks.chain.eq).toHaveBeenCalledWith('is_active', true)
    expect(mocks.chain.neq).toHaveBeenCalledWith('email', 'max@exemple.fr')
  })

  it('mailto prérempli : objet, prénom de l’admin, corps en \\r\\n', () => {
    const href = buildDataRequestMailto(
      { email: 'claire@exemple.fr', name: 'Claire Martin' },
      { name: 'Max', email: 'max@exemple.fr' }
    )
    const url = new URL(href)
    expect(url.protocol).toBe('mailto:')
    expect(url.pathname).toBe('claire@exemple.fr')
    expect(url.searchParams.get('subject')).toBe(DATA_REQUEST_SUBJECT)
    expect(DATA_REQUEST_SUBJECT).toBe('BandManager — demande concernant mes données')
    expect(url.searchParams.get('body')).toBe(
      [
        'Bonjour Claire,',
        '',
        'Je souhaite recevoir une copie de mes données BandManager / la suppression de mes données BandManager (rayez la mention inutile).',
        '',
        'Max — max@exemple.fr',
      ].join('\r\n')
    )
    // Objet et corps encodés avec encodeURIComponent (espaces en %20, pas en +).
    expect(href).toContain('subject=BandManager%20%E2%80%94%20demande')
  })

  it('admin sans nom : « Bonjour, »', () => {
    const href = buildDataRequestMailto({ email: 'a@exemple.fr', name: null }, { name: 'Max', email: 'max@exemple.fr' })
    expect(new URL(href).searchParams.get('body')?.startsWith('Bonjour,\r\n')).toBe(true)
  })
})
