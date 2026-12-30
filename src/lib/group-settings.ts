import { ROOT_BAND_SLUG, type Band } from '@/lib/bands'

const BAND_NAME_KEY = 'band_name'
const BAND_MEMBERS_KEY = 'band_members'

/** Groupe du compte connecté (`useAuth().band`), ou `null` tant qu'il n'est pas lisible. */
export type GroupRef = Pick<Band, 'id' | 'slug'>

/**
 * Liste des membres saisie sur cet appareil (page Groupe). Depuis le multi-groupe, elle est
 * rangée par groupe (G20, BAR-1170 ; BAR-1173) : un compte d'un autre groupe, connecté ensuite
 * dans le même navigateur, ne la voit pas. Sans groupe lisible : l'ancienne clé, commune à
 * l'appareil, comme avant le multi-groupe.
 */
export function bandMembersKey(band?: GroupRef | null): string {
  return band ? `${BAND_MEMBERS_KEY}:${band.id}` : BAND_MEMBERS_KEY
}

export const DEFAULT_BAND_NAME = 'Notre groupe'

export type GroupProfile = {
  bandName: string
  members: string[]
}

function uniqueNonEmpty(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))]
}

export function parseBandMembersInput(input: string) {
  return uniqueNonEmpty(input.split(/\r?\n|,/))
}

export function stringifyBandMembers(members: string[]) {
  return uniqueNonEmpty(members).join('\n')
}

/**
 * Nom du groupe tel qu'enregistré sur cet appareil (page Groupe), sans valeur par défaut :
 * `null` s'il n'a jamais été saisi ici. La page Profil affiche alors « Non renseigné » (A6 :
 * le nom vit dans le localStorage, il est vide sur un autre appareil jusqu'au lot 2).
 */
export function getStoredBandName(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return localStorage.getItem(BAND_NAME_KEY)?.trim() || null
  } catch {
    return null
  }
}

export function getBandDisplayName() {
  if (typeof window === 'undefined') return DEFAULT_BAND_NAME
  return localStorage.getItem(BAND_NAME_KEY)?.trim() || DEFAULT_BAND_NAME
}

export function getBandMemberNames(band?: GroupRef | null) {
  if (typeof window === 'undefined') return []

  let raw = localStorage.getItem(bandMembersKey(band))
  // Liste saisie avant le multi-groupe : celle de Barely Blue, le seul groupe d'alors.
  if (raw === null && band?.slug === ROOT_BAND_SLUG) raw = localStorage.getItem(BAND_MEMBERS_KEY)
  if (!raw) return []

  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return uniqueNonEmpty(parsed.filter((value): value is string => typeof value === 'string'))
  } catch {
    return []
  }
}

/**
 * Profil saisi sur cet appareil (page Groupe) : nom de l'appareil, et liste des membres du groupe
 * du compte s'il est connu. Le nom du groupe du compte, lui, vient de `bands.name`.
 */
export function getGroupProfile(band?: GroupRef | null): GroupProfile {
  return {
    bandName: getBandDisplayName(),
    members: getBandMemberNames(band),
  }
}

/**
 * Enregistre le profil saisi sur la page Groupe. Avec le groupe du compte, seule la liste des
 * membres est gardée, sous la clé de ce groupe : le nom vient de `bands.name` (BAR-1173).
 */
export function saveGroupProfile(profile: GroupProfile, band?: GroupRef | null) {
  if (typeof window === 'undefined') return

  const members = uniqueNonEmpty(profile.members)
  if (band) {
    localStorage.setItem(bandMembersKey(band), JSON.stringify(members))
    return
  }

  const bandName = profile.bandName.trim() || DEFAULT_BAND_NAME
  localStorage.setItem(BAND_NAME_KEY, bandName)
  localStorage.setItem(BAND_MEMBERS_KEY, JSON.stringify(members))
}