import { Suspense } from 'react'
import { Outlet } from 'react-router-dom'
import { Header } from './Header'
import { DesktopNav } from './DesktopNav'
import { MobileNav } from './MobileNav'
import { PageLoader } from './PageLoader'

export function Layout() {
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <div className="flex flex-1">
        <DesktopNav />
        <main className="min-w-0 flex-1 pb-20 md:pb-0">
          <div className="container mx-auto max-w-4xl px-4 py-4">
            {/* Header et navigation restent visibles pendant le chargement d'une page */}
            <Suspense fallback={<PageLoader />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
      <MobileNav />
    </div>
  )
}
