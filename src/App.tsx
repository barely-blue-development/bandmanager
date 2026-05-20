import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider } from './contexts/AuthContext'
import { ProtectedRoute } from './components/features/ProtectedRoute'
import { Layout } from './components/features/Layout'
import { LoginPage } from './app/login/LoginPage'
import { AccessDeniedPage } from './app/access-denied/AccessDeniedPage'
import ConcertsPage from './app/concerts/page'
import CalendarPage from './app/calendar/page'
import FinancesPage from './app/finances/page'
import MapPage from './app/map/page'
import StatsPage from './app/stats/page'
import { UsersPage } from './app/settings/users/UsersPage'
import ContactsPage from './app/contacts/page'
import EmailsPage from './app/emails/page'
import VenuesPage from './app/venues/page'
import EquipmentPage from './app/equipment/page'
import DecisionsPage from './app/decisions/page'
import { Toaster } from './components/ui/toaster'
import { GmailCallback } from './components/features/settings/SettingsGmail'

// Settings
import { SettingsLayout } from './app/settings/SettingsLayout'
import { SettingsProfilePage } from './app/settings/SettingsProfilePage'
import { SettingsNotificationsPage } from './app/settings/SettingsNotificationsPage'
import { SettingsLocalePage } from './app/settings/SettingsLocalePage'
import { SettingsThemePage } from './app/settings/SettingsThemePage'
import { SettingsDisplayPage } from './app/settings/SettingsDisplayPage'
import { SettingsRolesPage } from './app/settings/SettingsRolesPage'
import { SettingsIntegrationsPage } from './app/settings/SettingsIntegrationsPage'
import { SettingsDataPage } from './app/settings/SettingsDataPage'
import { SettingsAboutPage } from './app/settings/SettingsAboutPage'
import { SettingsGroupPage } from './app/settings/SettingsGroupPage'

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          {/* Public routes */}
          <Route path="/login" element={<LoginPage />} />
          <Route path="/access-denied" element={<AccessDeniedPage />} />

          {/* Protected routes */}
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <Layout />
              </ProtectedRoute>
            }
          >
            <Route index element={<Navigate to="/concerts" replace />} />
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
              <Route path="profile" element={<SettingsProfilePage />} />
              <Route path="group" element={<SettingsGroupPage />} />
              <Route path="notifications" element={<SettingsNotificationsPage />} />
              <Route path="locale" element={<SettingsLocalePage />} />
              <Route path="theme" element={<SettingsThemePage />} />
              <Route path="display" element={<SettingsDisplayPage />} />
              <Route path="roles" element={
                <ProtectedRoute requireAdmin>
                  <SettingsRolesPage />
                </ProtectedRoute>
              } />
              <Route path="users" element={
                <ProtectedRoute requireAdmin>
                  <UsersPage />
                </ProtectedRoute>
              } />
              <Route path="integrations" element={
                <ProtectedRoute requireAdmin>
                  <SettingsIntegrationsPage />
                </ProtectedRoute>
              } />
              <Route path="data" element={
                <ProtectedRoute requireAdmin>
                  <SettingsDataPage />
                </ProtectedRoute>
              } />
              <Route path="about" element={<SettingsAboutPage />} />
            </Route>

            <Route path="settings/gmail-callback" element={
              <ProtectedRoute requireAdmin>
                <GmailCallback />
              </ProtectedRoute>
            } />
          </Route>

          {/* Catch all */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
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
