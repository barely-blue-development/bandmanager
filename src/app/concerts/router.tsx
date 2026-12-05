import { Routes, Route, Navigate } from 'react-router-dom'
import ConcertsPage from './ConcertsPage'
import { lazyPage } from '@/lib/lazy-page'

// La liste (page d'accueil) reste dans le chunk de la section ; le détail
// (~1 200 lignes) et la préparation ne sont chargés qu'à l'ouverture d'un concert.
const ConcertDetailPage = lazyPage(() => import('./[id]/page'))
const ConcertPreparationPage = lazyPage(() => import('./[id]/preparation/page'))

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
