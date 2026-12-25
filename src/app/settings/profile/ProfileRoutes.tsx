import { useEffect, useMemo, useRef } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { ProfileDataScreen } from './ProfileDataScreen'
import { ProfileInstrumentsScreen, ProfileNameScreen, ProfilePhoneScreen } from './ProfileEditScreens'
import { ProfilePage } from './ProfilePage'
import { ProfilePasswordScreen } from './ProfilePasswordScreen'
import { dismissRetryToast } from './profile-toasts'
import { PROFILE_PATH, ProfileReturnContext, type ProfileReturn, type ProfileReturnApi } from './profile-return'

/**
 * Route `/settings/profile/*` : la page Profil et ses écrans d'édition (spec BAR-838 § 1), dans
 * un seul chunk. Reste montée d'un écran à l'autre : elle garde la ligne touchée et la position
 * de défilement pour le retour sur la page.
 */
export function ProfileRoutes() {
  const pending = useRef<ProfileReturn | null>(null)
  const { pathname } = useLocation()
  // Changement d'écran ou sortie du profil : la notification « Réessayer » se ferme (BAR-966).
  useEffect(() => () => dismissRetryToast(), [pathname])
  const api = useMemo<ProfileReturnApi>(
    () => ({
      remember: (row) => {
        pending.current = { row, scrollY: window.scrollY }
      },
      consume: () => {
        const value = pending.current
        pending.current = null
        return value
      },
    }),
    []
  )

  return (
    <ProfileReturnContext.Provider value={api}>
      <Routes>
        <Route index element={<ProfilePage />} />
        <Route path="name" element={<ProfileNameScreen />} />
        <Route path="instruments" element={<ProfileInstrumentsScreen />} />
        <Route path="phone" element={<ProfilePhoneScreen />} />
        <Route path="password" element={<ProfilePasswordScreen />} />
        <Route path="data" element={<ProfileDataScreen />} />
        <Route path="*" element={<Navigate to={PROFILE_PATH} replace />} />
      </Routes>
    </ProfileReturnContext.Provider>
  )
}
