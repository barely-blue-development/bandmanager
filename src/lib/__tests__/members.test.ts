// BAR-1191 : un admin ajoute lui-même les membres de son groupe (Paramètres › Utilisateurs).
// - l'adresse s'enregistre sans espaces et en minuscules ;
// - le front n'envoie jamais le groupe (G18) : la base prend `current_band_id()` ;
// - une adresse déjà inscrite, dans ce groupe ou dans un autre (G2), reçoit le même message neutre.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => {
  const single = vi.fn()
  const select = vi.fn(() => ({ single }))
  const insert = vi.fn(() => ({ select }))
  const eq = vi.fn()
  const update = vi.fn(() => ({ eq }))
  const from = vi.fn(() => ({ insert, update }))
  return { from, insert, select, single, update, eq }
})

vi.mock('@/lib/supabase', () => ({ supabase: { from: db.from } }))

import { E2E_MEMBERS_KEY, E2E_OTHER_BAND_EMAIL, E2E_PROFILE_KEY, getE2EAppUser, getE2EMembers } from '@/lib/e2e'
import { NAME_EMPTY_MESSAGE, PROFILE_SAVE_MESSAGES } from '@/lib/profile'
import {
  ADD_MEMBER_MESSAGES,
  addMember,
  classifyAddMemberError,
  normalizeMemberEmail,
  setMemberActive,
  setMemberColor,
  setMemberRole,
  validateMemberEmail,
  validateNewMember,
} from '../members'

const ADDED = {
  band_id: 'b1',
  email: 'max@exemple.fr',
  name: 'Max',
  role: 'member',
  is_active: true,
  color: null,
  instruments: [],
  phone: null,
  created_at: '2026-12-30T10:00:00Z',
  updated_at: '2026-12-30T10:00:00Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  db.eq.mockResolvedValue({ error: null })
})

describe('adresse du membre', () => {
  it('enregistrée sans aucun espace (début, fin, milieu, insécable, invisible) et en minuscules', () => {
    expect(normalizeMemberEmail('  Max@Exemple.FR ')).toBe('max@exemple.fr')
    expect(normalizeMemberEmail('max @ exemple.fr')).toBe('max@exemple.fr')
    expect(normalizeMemberEmail('\u00a0max@exemple.fr\u202f\t\n')).toBe('max@exemple.fr')
    expect(normalizeMemberEmail('\u200bmax@exemple.fr\ufeff')).toBe('max@exemple.fr')
  })

  it('vide, ou sans la forme d’une adresse : message sous le champ', () => {
    expect(validateMemberEmail('   ')).toEqual({ ok: false, message: ADD_MEMBER_MESSAGES.emailRequired })
    for (const raw of ['max', 'max@', '@exemple.fr', 'max@exemple', 'max@@exemple.fr', 'max@exemple.', 'max@.fr']) {
      expect(validateMemberEmail(raw)).toEqual({ ok: false, message: ADD_MEMBER_MESSAGES.emailInvalid })
    }
    expect(validateMemberEmail(`${'a'.repeat(250)}@x.fr`)).toEqual({ ok: false, message: ADD_MEMBER_MESSAGES.emailInvalid })
  })

  it('valide : l’adresse normalisée', () => {
    expect(validateMemberEmail(' Léa.Dupont+groupe@Exemple.co.uk ')).toEqual({ ok: true, value: 'léa.dupont+groupe@exemple.co.uk' })
  })
})

describe('validateNewMember', () => {
  it('nom sans espaces autour, adresse normalisée, rôle gardé', () => {
    expect(validateNewMember({ name: '  Max  ', email: ' MAX@exemple.fr', role: 'admin' })).toEqual({
      ok: true,
      value: { name: 'Max', email: 'max@exemple.fr', role: 'admin' },
    })
  })

  it('les deux champs en erreur à la fois', () => {
    expect(validateNewMember({ name: ' ', email: 'max', role: 'member' })).toEqual({
      ok: false,
      errors: { name: NAME_EMPTY_MESSAGE, email: ADD_MEMBER_MESSAGES.emailInvalid },
    })
  })
})

describe('addMember', () => {
  it('crée une fiche active sans jamais envoyer le groupe (G18)', async () => {
    db.single.mockResolvedValueOnce({ data: ADDED, error: null })

    const result = await addMember({ name: 'Max', email: 'max@exemple.fr', role: 'member' })

    expect(db.from).toHaveBeenCalledWith('app_users')
    expect(db.insert).toHaveBeenCalledWith({ email: 'max@exemple.fr', name: 'Max', role: 'member', is_active: true })
    const [payload] = db.insert.mock.calls[0] as unknown as [Record<string, unknown>]
    expect(Object.keys(payload)).not.toContain('band_id')
    expect(db.select).toHaveBeenCalledWith('*')
    expect(result).toEqual({ status: 'added', member: ADDED })
  })

  it('adresse déjà inscrite (23505), dans ce groupe ou dans un autre : même résultat, sans détail', async () => {
    const duplicate = { code: '23505', message: 'duplicate key value violates unique constraint "app_users_pkey"', details: 'Key (email)=(max@exemple.fr) already exists.' }
    db.single.mockResolvedValueOnce({ data: null, error: duplicate })

    await expect(addMember({ name: 'Max', email: 'max@exemple.fr', role: 'member' })).resolves.toEqual({ status: 'email_taken' })
  })

  it('tout autre refus de la base est levé tel quel', async () => {
    const denied = { code: '42501', message: 'new row violates row-level security policy for table "app_users"' }
    db.single.mockResolvedValueOnce({ data: null, error: denied })

    await expect(addMember({ name: 'Max', email: 'max@exemple.fr', role: 'member' })).rejects.toBe(denied)
  })
})

describe('classifyAddMemberError', () => {
  it('hors ligne avéré : message général « Pas de connexion »', () => {
    expect(classifyAddMemberError(new TypeError('Failed to fetch'))).toEqual({ field: 'form', message: ADD_MEMBER_MESSAGES.offline })
  })

  it('nom refusé par la base (23514, 23502) : sous le champ « Nom »', () => {
    const nameCheck = { code: '23514', message: 'new row for relation "app_users" violates check constraint "app_users_name_check"' }
    expect(classifyAddMemberError(nameCheck)).toEqual({ field: 'name', message: PROFILE_SAVE_MESSAGES.invalid.name })
    expect(classifyAddMemberError({ code: '23514' })).toEqual({ field: 'name', message: PROFILE_SAVE_MESSAGES.invalid.name })
    expect(classifyAddMemberError({ code: '23502' })).toEqual({ field: 'name', message: PROFILE_SAVE_MESSAGES.invalid.name })
  })

  it('adresse refusée par sa contrainte en base (23514 sur `app_users_email_normalisee`, BAR-1316) : sous le champ « Adresse e-mail »', () => {
    const emailCheck = {
      code: '23514',
      message: 'new row for relation "app_users" violates check constraint "app_users_email_normalisee"',
    }
    expect(classifyAddMemberError(emailCheck)).toEqual({ field: 'email', message: ADD_MEMBER_MESSAGES.emailInvalid })
  })

  it('droits refusés (42501) : message général, sans parler de la base', () => {
    expect(classifyAddMemberError({ code: '42501' })).toEqual({ field: 'form', message: ADD_MEMBER_MESSAGES.forbidden })
  })

  it('tout autre échec : « L’ajout n’a pas abouti »', () => {
    expect(classifyAddMemberError({ code: 'PGRST301' })).toEqual({ field: 'form', message: ADD_MEMBER_MESSAGES.unavailable })
    expect(classifyAddMemberError(new Error('boom'))).toEqual({ field: 'form', message: ADD_MEMBER_MESSAGES.unavailable })
  })
})

describe('statut, rôle et couleur d’un membre', () => {
  it('met à jour la fiche désignée par son adresse, avec la date de modification', async () => {
    await setMemberActive('max@exemple.fr', false)
    await setMemberRole('max@exemple.fr', 'admin')
    await setMemberColor('max@exemple.fr', '#3b82f6')

    expect(db.update.mock.calls).toEqual([
      [{ is_active: false, updated_at: expect.any(String) }],
      [{ role: 'admin', updated_at: expect.any(String) }],
      [{ color: '#3b82f6', updated_at: expect.any(String) }],
    ])
    expect(db.eq).toHaveBeenCalledTimes(3)
    expect(db.eq).toHaveBeenCalledWith('email', 'max@exemple.fr')
  })

  it('lève l’erreur de la base', async () => {
    const denied = { code: '42501', message: 'denied' }
    db.eq.mockResolvedValueOnce({ error: denied })

    await expect(setMemberRole('max@exemple.fr', 'admin')).rejects.toBe(denied)
  })
})

describe('harnais E2E (`?__e2e`)', () => {
  beforeEach(() => {
    window.sessionStorage.setItem('bm_e2e', '1')
    window.localStorage.clear()
  })

  afterEach(() => {
    window.sessionStorage.clear()
    window.localStorage.clear()
  })

  it('ajoute la fiche au stockage local, dans le groupe du harnais, sans appeler la base', async () => {
    const result = await addMember({ name: 'Max', email: 'max@exemple.fr', role: 'admin' })

    expect(db.from).not.toHaveBeenCalled()
    expect(result).toEqual({
      status: 'added',
      member: expect.objectContaining({ email: 'max@exemple.fr', name: 'Max', role: 'admin', is_active: true }),
    })
    expect(getE2EMembers()).toEqual([expect.objectContaining({ email: 'max@exemple.fr', band_id: getE2EAppUser().band_id })])
  })

  it('adresse du groupe ou d’un autre groupe : le même refus neutre', async () => {
    await addMember({ name: 'Max', email: 'max@exemple.fr', role: 'member' })

    await expect(addMember({ name: 'Max', email: 'max@exemple.fr', role: 'member' })).resolves.toEqual({ status: 'email_taken' })
    await expect(addMember({ name: 'E2E', email: getE2EAppUser().email, role: 'member' })).resolves.toEqual({ status: 'email_taken' })
    await expect(addMember({ name: 'Ailleurs', email: E2E_OTHER_BAND_EMAIL, role: 'member' })).resolves.toEqual({
      status: 'email_taken',
    })
    expect(getE2EMembers()).toHaveLength(1)
  })

  it('statut d’un membre ajouté, et couleur du compte connecté (profil simulé)', async () => {
    await addMember({ name: 'Max', email: 'max@exemple.fr', role: 'member' })

    await setMemberActive('max@exemple.fr', false)
    await setMemberColor(getE2EAppUser().email, '#3b82f6')

    expect(getE2EMembers()[0]).toMatchObject({ email: 'max@exemple.fr', is_active: false })
    expect(JSON.parse(window.localStorage.getItem(E2E_PROFILE_KEY) ?? '{}')).toEqual({ color: '#3b82f6' })
    expect(getE2EAppUser().color).toBe('#3b82f6')
    expect(window.localStorage.getItem(E2E_MEMBERS_KEY)).not.toContain('#3b82f6')
    expect(db.from).not.toHaveBeenCalled()
  })
})
