import { Outlet } from 'react-router-dom'
import BottomNav from './BottomNav'
import Header from './Header'

export default function MainLayout() {
  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container mx-auto px-4 pb-content-safe pt-4 md:pb-8">
        <Outlet />
      </main>
      <BottomNav />
    </div>
  )
}
