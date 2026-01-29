import { Routes, Route, Navigate } from 'react-router-dom'
import { EquipmentInventoryPage } from './EquipmentInventoryPage'
import { EquipmentDistributionPage } from './EquipmentDistributionPage'
import EquipmentDetailPage from './[id]/page'

export default function EquipmentRouter() {
  return (
    <Routes>
      <Route index element={<EquipmentInventoryPage />} />
      <Route path="distribution" element={<EquipmentDistributionPage />} />
      <Route path=":id" element={<EquipmentDetailPage />} />
      <Route path="*" element={<Navigate to="/equipment" replace />} />
    </Routes>
  )
}
