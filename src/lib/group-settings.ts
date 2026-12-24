const BAND_NAME_KEY = 'band_name'
const BAND_MEMBERS_KEY = 'band_members'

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

export function getBandMemberNames() {
  if (typeof window === 'undefined') return []

  const raw = localStorage.getItem(BAND_MEMBERS_KEY)
  if (!raw) return []

  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return uniqueNonEmpty(parsed.filter((value): value is string => typeof value === 'string'))
  } catch {
    return []
  }
}

export function getGroupProfile(): GroupProfile {
  return {
    bandName: getBandDisplayName(),
    members: getBandMemberNames(),
  }
}

export function saveGroupProfile(profile: GroupProfile) {
  if (typeof window === 'undefined') return

  const bandName = profile.bandName.trim() || DEFAULT_BAND_NAME
  const members = uniqueNonEmpty(profile.members)

  localStorage.setItem(BAND_NAME_KEY, bandName)
  localStorage.setItem(BAND_MEMBERS_KEY, JSON.stringify(members))
}