// Aller-retour entre la page Profil et ses écrans d'édition (spec BAR-838 § 1 et A7) : la
// position de défilement est conservée et le focus revient sur la ligne touchée.
import { createContext, useCallback, useContext, useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

export const PROFILE_PATH = '/settings/profile'

export type ProfileRowKey = 'name' | 'instruments' | 'phone' | 'password' | 'data'

export interface ProfileReturn {
  row: ProfileRowKey
  scrollY: number
}

export interface ProfileReturnApi {
  /** À l'ouverture d'un écran d'édition : ligne touchée et position de défilement. */
  remember: (row: ProfileRowKey) => void
  /** Au retour sur la page (une seule fois). */
  consume: () => ProfileReturn | null
}

export const ProfileReturnContext = createContext<ProfileReturnApi | null>(null)

/** `null` hors des routes du profil (page affichée par défaut sur `/settings` au bureau). */
export function useProfileReturn(): ProfileReturnApi | null {
  return useContext(ProfileReturnContext)
}

/** État de navigation posé par les lignes de la page : l'écran sait qu'il peut revenir en arrière. */
export const FROM_PROFILE_STATE = { fromProfile: true } as const

/**
 * Retour à la page Profil après un enregistrement. Arrivé depuis une ligne, on revient en
 * arrière dans l'historique : pas de doublon « Profil » au bouton retour du téléphone.
 * Sinon (lien direct), on remplace l'écran par la page.
 */
export function useReturnToProfile(): () => void {
  const navigate = useNavigate()
  const location = useLocation()
  const fromProfile = (location.state as { fromProfile?: unknown } | null)?.fromProfile === true
  return useCallback(() => {
    if (fromProfile) navigate(-1)
    else navigate(PROFILE_PATH, { replace: true })
  }, [fromProfile, navigate])
}

/**
 * Un écran d'édition s'ouvre en haut : la page Profil, plus longue, pouvait être défilée
 * jusqu'à la ligne touchée, et le navigateur garde la position d'une route à l'autre.
 */
export function useScrollToTopOnMount() {
  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [])
}
