import { Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider } from './contexts/AuthContext'
import { ProtectedRoute } from './components/features/ProtectedRoute'
import { Layout } from './components/features/Layout'
import { LoginPage } from './app/login/LoginPage'
import { AccessDeniedPage } from './app/access-denied/AccessDeniedPage'
import { Toaster } from './components/ui/toaster'
import { PageLoader } from './components/features/PageLoader'
import { lazyNamedPage, lazyPage } from './lib/lazy-page'
import { APP_HOME_PATH, RESET_PASSWORD_PATH } from './lib/auth-links'

// Pages chargées à la demande : chaque section produit son propre chunk JS
// (BAR-9). Login, Layout et ProtectedRoute restent dans le chunk initial.
const ConcertsPage = lazyPage(() => import('./app/concerts/page'))
const CalendarPage = lazyPage(() => import('./app/calendar/page'))
const FinancesPage = lazyPage(() => import('./app/finances/page'))
const MapPage = lazyPage(() => import('./app/map/page'))
const StatsPage = lazyPage(() => import('./app/stats/page'))
const ContactsPage = lazyPage(() => import('./app/contacts/page'))
const EmailsPage = lazyPage(() => import('./app/emails/page'))
const VenuesPage = lazyPage(() => import('./app/venues/page'))
const EquipmentPage = lazyPage(() => import('./app/equipment/page'))
const DecisionsPage = lazyPage(() => import('./app/decisions/page'))
const NewDecisionPage = lazyNamedPage(() => import('./app/decisions/new/NewDecisionPage'), 'NewDecisionPage')
// Lot 4 (BAR-214) : assistant de publication, chunk à part.
const PublicationWizardPage = lazyNamedPage(
  () => import('./app/decisions/publication/PublicationWizardPage'),
  'PublicationWizardPage'
)
const UsersPage = lazyNamedPage(() => import('./app/settings/users/UsersPage'), 'UsersPage')
// Écran du nouveau mot de passe, ouvert par le lien de l'e-mail « mot de passe oublié » (BAR-1182).
const ResetPasswordPage = lazyNamedPage(() => import('./app/reset-password/ResetPasswordPage'), 'ResetPasswordPage')
const GmailCallback = lazyNamedPage(
  () => import('./components/features/settings/SettingsGmail'),
  'GmailCallback'
)

// Settings
const SettingsLayout = lazyNamedPage(() => import('./app/settings/SettingsLayout'), 'SettingsLayout')
// Profil (BAR-843) : la page et ses écrans d'édition dans un même chunk.
const loadProfile = () => import('./app/settings/profile')
const SettingsProfileRoutes = lazyNamedPage(loadProfile, 'ProfileRoutes')
const SettingsProfilePage = lazyNamedPage(loadProfile, 'ProfilePage')
const SettingsNotificationsPage = lazyNamedPage(
  () => import('./app/settings/SettingsNotificationsPage'),
  'SettingsNotificationsPage'
)
const SettingsLocalePage = lazyNamedPage(
  () => import('./app/settings/SettingsLocalePage'),
  'SettingsLocalePage'
)
const SettingsThemePage = lazyNamedPage(() => import('./app/settings/SettingsThemePage'), 'SettingsThemePage')
const SettingsDisplayPage = lazyNamedPage(
  () => import('./app/settings/SettingsDisplayPage'),
  'SettingsDisplayPage'
)
const SettingsRolesPage = lazyNamedPage(() => import('./app/settings/SettingsRolesPage'), 'SettingsRolesPage')
const SettingsIntegrationsPage = lazyNamedPage(
  () => import('./app/settings/SettingsIntegrationsPage'),
  'SettingsIntegrationsPage'
)
const SettingsDataPage = lazyNamedPage(() => import('./app/settings/SettingsDataPage'), 'SettingsDataPage')
const SettingsAboutPage = lazyNamedPage(() => import('./app/settings/SettingsAboutPage'), 'SettingsAboutPage')
const SettingsActivityPage = lazyNamedPage(
  () => import('./app/settings/activity/SettingsActivityPage'),
  'SettingsActivityPage'
)
const SettingsGroupPage = lazyNamedPage(() => import('./app/settings/SettingsGroupPage'), 'SettingsGroupPage')

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Suspense fallback={<PageLoader fullScreen />}>
          <Routes>
            {/* Public routes */}
            <Route path="/login" element={<LoginPage />} />
            <Route path={RESET_PASSWORD_PATH} element={<ResetPasswordPage />} />
            <Route path="/access-denied" element={<AccessDeniedPage />} />

            {/* Création d'une décision en plein écran, hors de l'en-tête et de la navigation (BAR-141) */}
            <Route
              path="/decisions/new"
              element={
                <ProtectedRoute>
                  <NewDecisionPage />
                </ProtectedRoute>
              }
            />

            {/* Assistant de publication (lot 4) : nouvelle publication ou nouvelle version, en plein écran */}
            <Route
              path="/decisions/new/publication"
              element={
                <ProtectedRoute>
                  <PublicationWizardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/decisions/:id/publication"
              element={
                <ProtectedRoute>
                  <PublicationWizardPage />
                </ProtectedRoute>
              }
            />

            {/* Protected routes */}
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <Layout />
                </ProtectedRoute>
              }
            >
              <Route index element={<Navigate to={APP_HOME_PATH} replace />} />
              <Route path="concerts/*" element={<ConcertsPage />} />
              <Route path="calendar" element={<CalendarPage />} />
              <Route path="map" element={<MapPage />} />
              <Route path="finances" element={<FinancesPage />} />
              <Route path="stats" element={<StatsPage />} />
              <Route path="contacts/*" element={<ContactsPage />} />
              <Route path="venues/*" element={<VenuesPage />} />
              <Route path="equipment/*" element={<EquipmentPage />} />
              <Route path="decisions/*" element={<DecisionsPage />} />
              <Route path="emails" element={<EmailsPage />} />

              {/* Settings with nested layout */}
              <Route path="settings" element={<SettingsLayout />}>
                {/* Default: on desktop, show profile. On mobile, the sidebar is the landing */}
                <Route index element={<SettingsDefaultRedirect />} />
                <Route path="profile/*" element={<SettingsProfileRoutes />} />
                <Route path="group" element={<SettingsGroupPage />} />
                <Route path="notifications" element={<SettingsNotificationsPage />} />
                <Route path="locale" element={<SettingsLocalePage />} />
                <Route path="theme" element={<SettingsThemePage />} />
                <Route path="display" element={<SettingsDisplayPage />} />
                <Route
                  path="roles"
                  element={
                    <ProtectedRoute requireAdmin>
                      <SettingsRolesPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="users"
                  element={
                    <ProtectedRoute requireAdmin>
                      <UsersPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="integrations"
                  element={
                    <ProtectedRoute requireAdmin>
                      <SettingsIntegrationsPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="data"
                  element={
                    <ProtectedRoute requireAdmin>
                      <SettingsDataPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="activity"
                  element={
                    <ProtectedRoute requireAdmin>
                      <SettingsActivityPage />
                    </ProtectedRoute>
                  }
                />
                <Route path="about" element={<SettingsAboutPage />} />
              </Route>

              <Route
                path="settings/gmail-callback"
                element={
                  <ProtectedRoute requireAdmin>
                    <GmailCallback />
                  </ProtectedRoute>
                }
              />
            </Route>

            {/* Catch all */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
        <Toaster />
      </AuthProvider>
    </BrowserRouter>
  )
}

/**
 * On desktop, redirect to profile by default.
 * On mobile, the SettingsLayout will show the sidebar/menu, so we render nothing.
 */
function SettingsDefaultRedirect() {
  return (
    <div className="hidden md:block">
      <SettingsProfilePage />
    </div>
  )
}
