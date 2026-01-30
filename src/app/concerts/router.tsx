import { Routes, Route, Navigate } from 'react-router-dom'
import { ConcertsPage } from './ConcertsPage'
import ConcertDetailPage from './[id]/page'
import ConcertPreparationPage from './[id]/preparation/page'

export default function ConcertsRouter() {
  return (
    <Routes>
      <Route index element={<ConcertsPage />} />
      <Route path=":id" element={<ConcertDetailPage />} />
      <Route path=":id/preparation" element={<ConcertPreparationPage />} />
      <Route path="*" element={<Navigate to="/concerts" replace />} />
    </Routes>
  )
}
