// BAR-1173 — G20 (revue de Charles, BAR-1170) : les données d'un compte quittent le navigateur à
// la déconnexion ; les réglages de l'appareil restent.
import { beforeEach, describe, expect, it } from 'vitest'
import {
  ACCOUNT_DEVICE_KEY_PREFIXES,
  ACCOUNT_DEVICE_KEYS,
  isAccountDeviceKey,
  purgeAccountDeviceData,
} from '../account-device-data'
import { DECISION_DRAFT_PREFIX, draftKey } from '../decision-draft'
import { publicationDraftKey } from '../publication-draft'
import { DRIVE_PICKER_LAST_FOLDER_KEY } from '@/hooks/useGoogleDrivePicker'
import { DEV_BAND_STORAGE_KEY } from '../bands'
import { THEME_STORAGE_KEY } from '../theme'

describe('purgeAccountDeviceData', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('les clés recopiées restent celles des modules qui les écrivent', () => {
    expect(ACCOUNT_DEVICE_KEY_PREFIXES).toContain(DECISION_DRAFT_PREFIX)
    expect(isAccountDeviceKey(draftKey('compte-a'))).toBe(true)
    expect(isAccountDeviceKey(publicationDraftKey('compte-a', 'new'))).toBe(true)
    expect(isAccountDeviceKey(publicationDraftKey('compte-a', 'decision-42'))).toBe(true)
    expect(ACCOUNT_DEVICE_KEYS).toContain(DRIVE_PICKER_LAST_FOLDER_KEY)
  })

  it('efface brouillons et dossier Drive de tous les comptes, garde les réglages de l’appareil', () => {
    localStorage.setItem(draftKey('compte-a'), '{"title":"A"}')
    localStorage.setItem(draftKey('compte-b'), '{"title":"B"}')
    localStorage.setItem(publicationDraftKey('compte-a', 'new'), '{}')
    localStorage.setItem(DRIVE_PICKER_LAST_FOLDER_KEY, 'dossier-du-groupe-a')
    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    localStorage.setItem(DEV_BAND_STORAGE_KEY, 'demo')
    localStorage.setItem('band_members:groupe-a', '["Alice"]')

    purgeAccountDeviceData()

    expect(Object.keys(localStorage).sort()).toEqual(['band_members:groupe-a', THEME_STORAGE_KEY, DEV_BAND_STORAGE_KEY].sort())
  })

  it('stockage indisponible : aucune erreur', () => {
    const broken = {
      get length(): number {
        throw new Error('SecurityError')
      },
      key: () => null,
      removeItem: () => undefined,
    }
    expect(() => purgeAccountDeviceData(broken)).not.toThrow()
    expect(() => purgeAccountDeviceData(null)).not.toThrow()
  })
})
