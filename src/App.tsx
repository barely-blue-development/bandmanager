import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider } from './contexts/AuthContext'
import { ProtectedRoute } from './components/features/ProtectedRoute'
import { Layout } from './components/features/Layout'
import { LoginPage } from './app/login/LoginPage'
import { AccessDeniedPage } from './app/access-denied/AccessDeniedPage'
import ConcertsPage from './app/concerts/page'
import CalendarPage from './app/calendar/page'
import MapPage from './app/map/page'
import StatsPage from './app/stats/page'
import { SettingsPage } from './app/settings/SettingsPage'
import { UsersPage } from './app/settings/users/UsersPage'
import ContactsPage from './app/contacts/page'
import EmailsPage from './app/emails/page'
import VenuesPage from './app/venues/page'
import EquipmentPage from './app/equipment/page'
import { Toaster } from './components/ui/toaster'
import { GmailCallback } from './components/features/settings/SettingsGmail'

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
            <Route path="stats" element={<StatsPage />} />
            <Route path="contacts/*" element={<ContactsPage />} />
            <Route path="venues/*" element={<VenuesPage />} />
            <Route path="equipment/*" element={<EquipmentPage />} />
            <Route path="emails" element={<EmailsPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="settings/users" element={
              <ProtectedRoute requireAdmin>
                <UsersPage />
              </ProtectedRoute>
            }
            />
            <Route path="settings/notifications" element={<PlaceholderPage title="Notifications" />} />
            <Route path="settings/appearance" element={<PlaceholderPage title="Apparence" />} />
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

function PlaceholderPage({ title }: { title: string }) {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="text-muted-foreground">Cette page sera implémentée dans une phase ultérieure.</p>
    </div>
  )
}
