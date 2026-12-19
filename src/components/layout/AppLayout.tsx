import React, { Suspense, useEffect, useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import Header from './Header'
import Sidebar from './Sidebar'
import { CookieConsent } from '@/components/feedback/CookieConsent'
import { useAuth } from '@/contexts/AuthContext'

const SIDEBAR_COLLAPSE_KEY = 'accessguard-sidebar-collapsed'

const readInitialCollapsed = (): boolean => {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === 'true'
  } catch {
    return false
  }
}

export const AppLayout: React.FC = () => {
  const { isAuthenticated, status } = useAuth()
  const { pathname } = useLocation()
  const [collapsed, setCollapsed] = useState<boolean>(readInitialCollapsed)
  const [mobileOpenPath, setMobileOpenPath] = useState<string | null>(null)
  const mobileOpen = mobileOpenPath === pathname

  useEffect(() => {
    if (!mobileOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpenPath(null)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [mobileOpen])

  const handleToggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSE_KEY, String(next))
      } catch {
        // Ignore storage restrictions
      }
      return next
    })
  }

  // Session restore is still in flight: hold the shell so an authenticated
  // reload doesn't flash the login page before /auth/me answers.
  if (status === 'checking') {
    return (
      <div
        className="flex min-h-screen items-center justify-center bg-background text-foreground"
        role="status"
        aria-live="polite"
      >
        <div className="flex flex-col items-center gap-3">
          <div
            className="h-6 w-6 animate-spin rounded-full border-2 border-border-strong border-t-accent-emerald-text"
            aria-hidden="true"
          />
          <p className="text-xs text-muted-foreground">Restoring session…</p>
        </div>
      </div>
    )
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />
  }

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-emerald-600 focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>

      <Header onOpenMobileMenu={() => setMobileOpenPath(pathname)} />

      <div className="flex min-w-0 flex-1">
        <Sidebar
          collapsed={collapsed}
          onToggleCollapse={handleToggleCollapse}
          mobileOpen={mobileOpen}
          onCloseMobile={() => setMobileOpenPath(null)}
        />

        <main id="main-content" className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-7">
          <div className="mx-auto w-full max-w-6xl">
            <Suspense
              fallback={
                <div className="py-12 text-center text-xs text-muted-foreground" role="status">
                  Loading view…
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>

      {/* First authenticated load: consent prompt blocks until a choice is made. */}
      <CookieConsent />
    </div>
  )
}

export default AppLayout
