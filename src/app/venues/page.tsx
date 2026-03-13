import { Routes, Route, Navigate } from 'react-router-dom'
import { VenuesPage } from './VenuesPage'
import { VenueDetailsPage } from './VenueDetailsPage'

export default function VenuesRouter() {
  return (
    <Routes>
      <Route index element={<VenuesPage />} />
      <Route path=":id" element={<VenueDetailsPage />} />
      <Route path="*" element={<Navigate to="/venues" replace />} />
    </Routes>
  )
}
