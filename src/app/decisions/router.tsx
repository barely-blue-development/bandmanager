import { Routes, Route, Navigate } from 'react-router-dom'
import DecisionsPage from './DecisionsPage'
import DecisionDetailPage from './[id]/page'

export default function DecisionsRouter() {
  return (
    <Routes>
      <Route index element={<DecisionsPage />} />
      <Route path=":id" element={<DecisionDetailPage />} />
      <Route path="*" element={<Navigate to="/decisions" replace />} />
    </Routes>
  )
}
