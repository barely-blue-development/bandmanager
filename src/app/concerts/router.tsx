import { Routes, Route, Navigate } from 'react-router-dom'
import { ConcertsPage } from './ConcertsPage'
import ConcertDetailPage from './[id]/page'

export default function ConcertsRouter() {
  return (
    <Routes>
      <Route index element={<ConcertsPage />} />
      <Route path=":id" element={<ConcertDetailPage />} />
      <Route path="*" element={<Navigate to="/concerts" replace />} />
    </Routes>
  )
}
