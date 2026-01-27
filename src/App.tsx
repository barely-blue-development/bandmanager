import { Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider } from './contexts/AuthContext'
import { ThemeProvider } from './contexts/ThemeContext'
import { Toaster } from './components/ui/toaster'
import MainLayout from './components/features/MainLayout'
import LoginPage from './app/login/page'
import AccessDeniedPage from './app/login/access-denied'
import ConcertsPage from './app/concerts/page'
import ConcertDetailPage from './app/concerts/[id]/page'
import VenuesPage from './app/venues/page'
import ContactsPage from './app/contacts/page'
import EquipmentPage from './app/equipment/page'
import PublicationsPage from './app/publications/page'
import CalendarPage from './app/calendar/page'
import MapPage from './app/map/page'
import StatsPage from './app/stats/page'
import SettingsPage from './app/settings/page'
import ProtectedRoute from './components/features/ProtectedRoute'

function App() {
  return (
    <ThemeProvider defaultTheme="dark" storageKey="bandmanager-theme">
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/access-denied" element={<AccessDeniedPage />} />
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <MainLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<Navigate to="/concerts" replace />} />
            <Route path="concerts" element={<ConcertsPage />} />
            <Route path="concerts/:id" element={<ConcertDetailPage />} />
            <Route path="venues" element={<VenuesPage />} />
            <Route path="contacts" element={<ContactsPage />} />
            <Route path="equipment" element={<EquipmentPage />} />
            <Route path="publications" element={<PublicationsPage />} />
            <Route path="calendar" element={<CalendarPage />} />
            <Route path="map" element={<MapPage />} />
            <Route path="stats" element={<StatsPage />} />
            <Route path="settings" element={<SettingsPage />} />
          </Route>
        </Routes>
        <Toaster />
      </AuthProvider>
    </ThemeProvider>
  )
}

export default App
