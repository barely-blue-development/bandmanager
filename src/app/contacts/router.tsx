import { Routes, Route, Navigate } from 'react-router-dom'
import { ContactsPage } from './ContactsPage'
import { ContactDetailsPage } from './ContactDetailsPage'

export default function ContactsRouter() {
  return (
    <Routes>
      <Route index element={<ContactsPage />} />
      <Route path=":id" element={<ContactDetailsPage />} />
      <Route path="*" element={<Navigate to="/contacts" replace />} />
    </Routes>
  )
}
