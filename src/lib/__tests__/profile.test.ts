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
  INSTRUMENT_OPTIONS,
  INSTRUMENTS_MAX,
  INSTRUMENTS_TOO_MANY_MESSAGE,
  NAME_EMPTY_MESSAGE,
  OTHER_INSTRUMENT_EMPTY_MESSAGE,
  PROFILE_NOT_UPDATED,
  PROFILE_SAVE_MESSAGES,
  buildDataRequestMailto,
  buildInstruments,
  classifyProfileSaveError,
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
  validateInstrumentList,
} from '../profile'
import { PHONE_ERROR_MESSAGE } from '../phone'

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

  it('toutes les puces et « Autre » restent sous le plafond de la base', () => {
    const all = buildInstruments(INSTRUMENT_OPTIONS, true, 'Saxophone')
    expect(all).toEqual({ ok: true, value: [...INSTRUMENT_OPTIONS, 'Saxophone'] })
    expect(all.ok && all.value.length).toBeLessThanOrEqual(INSTRUMENTS_MAX)
  })

  it('affichage : joints par « , »', () => {
    expect(formatInstruments(['Guitare', 'Chant'])).toBe('Guitare, Chant')
    expect(formatInstruments([])).toBe('')
    expect(formatInstruments(undefined)).toBe('')
  })
})

describe('validateInstrumentList : contrainte app_users_instruments_check (BAR-842)', () => {
  it('10 instruments de 30 caractères : accepté, valeurs limites de la base', () => {
    const list = Array.from({ length: 10 }, (_, index) => `${index}`.padEnd(30, 'a'))
    expect(validateInstrumentList(list)).toEqual({ ok: true, value: list })
    expect(validateInstrumentList([])).toEqual({ ok: true, value: [] })
  })

  it('11 instruments : refusé', () => {
    const list = Array.from({ length: 11 }, (_, index) => `Instrument ${index}`)
    expect(validateInstrumentList(list)).toEqual({ ok: false, message: INSTRUMENTS_TOO_MANY_MESSAGE })
    expect(INSTRUMENTS_TOO_MANY_MESSAGE).toBe('10 instruments au plus.')
  })

  it('un instrument de 31 caractères ou fait d’espaces : refusé', () => {
    expect(validateInstrumentList(['Basse', 'a'.repeat(31)])).toEqual({ ok: false, message: '30 caractères au plus.' })
    expect(validateInstrumentList(['Basse', '   '])).toEqual({ ok: false, message: OTHER_INSTRUMENT_EMPTY_MESSAGE })
  })
})

describe('classifyProfileSaveError : refus de la base, messages lisibles (BAR-842)', () => {
  const refusal = (code: string) => ({
    code,
    message: 'new row for relation "app_users" violates check constraint',
    details: 'Failing row contains (max@exemple.fr, Max, …)',
    hint: null,
  })

  it('23514 sur le nom : message sous le champ, qui redit la règle', () => {
    expect(classifyProfileSaveError(refusal('23514'), 'name')).toEqual({
      kind: 'field',
      message: PROFILE_SAVE_MESSAGES.invalid.name,
    })
    // Une seule contrainte pour « vide » et « trop long » : un seul texte (Zoé, BAR-948).
    expect(PROFILE_SAVE_MESSAGES.invalid.name).toBe('Le nom doit faire de 1 à 40 caractères.')
  })

  it('23514 sur le téléphone : le message du format, sous le champ', () => {
    expect(classifyProfileSaveError(refusal('23514'), 'phone')).toEqual({ kind: 'field', message: PHONE_ERROR_MESSAGE })
  })

  it('23514 sur les instruments : message général, faute de champ unique', () => {
    expect(classifyProfileSaveError(refusal('23514'), 'instruments')).toEqual({
      kind: 'form',
      message: `Liste refusée${NBSP}: 10 instruments au plus, de 1 à 30 caractères chacun.`,
    })
  })

  it('23502 (nom absent) : traité comme une contrainte', () => {
    expect(classifyProfileSaveError(refusal('23502'), 'name')).toEqual({
      kind: 'field',
      message: PROFILE_SAVE_MESSAGES.invalid.name,
    })
  })

  it('42501 (droit refusé) : message général, quel que soit le champ', () => {
    for (const field of ['name', 'instruments', 'phone'] as const) {
      expect(classifyProfileSaveError(refusal('42501'), field)).toEqual({
        kind: 'form',
        message: PROFILE_SAVE_MESSAGES.forbidden,
      })
    }
  })

  it('aucune ligne modifiée : même message que le droit refusé', () => {
    expect(classifyProfileSaveError({ code: PROFILE_NOT_UPDATED }, 'name')).toEqual({
      kind: 'form',
      message: PROFILE_SAVE_MESSAGES.forbidden,
    })
  })

  it('hors ligne avéré : notification « Réessayer », « Pas de connexion »', () => {
    expect(classifyProfileSaveError(new TypeError('Failed to fetch'), 'name')).toEqual({ kind: 'retry', offline: true })
    // Forme de postgrest-js quand fetch est rejeté : une erreur sans code, le rejet recopié.
    expect(classifyProfileSaveError({ code: '', message: 'TypeError: Failed to fetch' }, 'phone')).toEqual({
      kind: 'retry',
      offline: true,
    })
  })

  it('serveur, délai dépassé ou code inconnu : « Réessayer », sans parler de connexion', () => {
    expect(classifyProfileSaveError({ code: 'PGRST301', message: 'JWT expired' }, 'phone')).toEqual({
      kind: 'retry',
      offline: false,
    })
    expect(classifyProfileSaveError({ code: '', message: 'AbortError: signal is aborted without reason' }, 'name')).toEqual({
      kind: 'retry',
      offline: false,
    })
    expect(classifyProfileSaveError({ code: '500', message: 'Internal Server Error' }, 'name')).toEqual({
      kind: 'retry',
      offline: false,
    })
    expect(classifyProfileSaveError(null, 'instruments')).toEqual({ kind: 'retry', offline: false })
  })

  it('aucun message ne montre de code brut', () => {
    const messages = [...Object.values(PROFILE_SAVE_MESSAGES.invalid), PROFILE_SAVE_MESSAGES.forbidden]
    for (const message of messages) {
      expect(message).not.toMatch(/\b(23514|23502|42501|PGRST\w*)\b|profile_not_updated/)
    }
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

  it('lit la seule colonne utile des identités du membre, par son e-mail', async () => {
    mocks.result.data = [{ previous_login_at: '2026-12-21T10:00:00Z' }, { previous_login_at: '2026-12-23T10:00:00Z' }]
    await expect(fetchPreviousLogin('max@exemple.fr')).resolves.toBe('2026-12-23T10:00:00Z')
    expect(mocks.from).toHaveBeenCalledWith('app_user_identities')
    expect(mocks.chain.select).toHaveBeenCalledWith('previous_login_at')
    expect(mocks.chain.eq).toHaveBeenCalledWith('email', 'max@exemple.fr')
  })

  it('aucune identité : null (la page affiche « Aucune »)', async () => {
    mocks.result.data = []
    await expect(fetchPreviousLogin('max@exemple.fr')).resolves.toBeNull()
  })

  it('lecture refusée par la base : l’erreur remonte (la page affiche « Indisponible »)', async () => {
    mocks.result.error = { code: '42703', message: 'column app_user_identities.previous_login_at does not exist' }
    await expect(fetchPreviousLogin('max@exemple.fr')).rejects.toMatchObject({ code: '42703' })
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

  it('lève si aucune ligne n’est modifiée (droits), avec un code reconnu par le formulaire', async () => {
    mocks.result.data = []
    await expect(updateOwnProfile('max@exemple.fr', { name: 'Max' })).rejects.toMatchObject({ code: PROFILE_NOT_UPDATED })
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
