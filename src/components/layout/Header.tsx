import React, { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ChevronDown, LogOut, Menu, Settings as SettingsIcon, User as UserIcon } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { AccessGuardLogo } from '@/components/brand/AccessGuardLogo'
import { ThemeToggle } from '@/components/layout/ThemeToggle'
import { getNavItemByPath } from '@/config/navigation'

interface HeaderProps {
  onOpenMobileMenu: () => void
}

export const Header: React.FC<HeaderProps> = ({ onOpenMobileMenu }) => {
  const { logout, user } = useAuth()
  const { pathname } = useLocation()
  const activeRoute = getNavItemByPath(pathname)

  const [menuOpenPath, setMenuOpenPath] = useState<string | null>(null)
  const menuOpen = menuOpenPath === pathname
  const menuContainerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const handleOutsideClick = (event: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(event.target as Node)) {
        setMenuOpenPath(null)
      }
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpenPath(null)
    }
    document.addEventListener('mousedown', handleOutsideClick)
    window.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick)
      window.removeEventListener('keydown', handleEscape)
    }
  }, [menuOpen])

  return (
    <header className="sticky top-0 z-40 h-14 border-b border-border-muted bg-surface bg-chrome">
      <div className="flex h-full items-center justify-between gap-3 px-4 md:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            className="icon-btn h-8 w-8 border border-border-muted bg-card md:hidden"
            aria-label="Open navigation menu"
          >
            <Menu className="h-4 w-4" aria-hidden="true" />
          </button>

          <Link
            to="/dashboard"
            className="flex shrink-0 items-center rounded-md py-1 focus-visible:outline-2"
            aria-label="AccessGuard home"
          >
            <AccessGuardLogo size="sm" />
          </Link>

          <span className="hidden h-4 w-px bg-border-muted sm:inline-block" aria-hidden="true" />

          <div className="hidden min-w-0 items-center gap-2 text-xs sm:flex">
            <span className="text-muted-foreground">{activeRoute.section}</span>
            <span className="text-border-strong" aria-hidden="true">
              /
            </span>
            <span className="truncate font-medium text-foreground">{activeRoute.label}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <ThemeToggle />

          <div className="relative" ref={menuContainerRef}>
            <button
              type="button"
              onClick={() => setMenuOpenPath((prev) => (prev === pathname ? null : pathname))}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              className="inline-flex h-8 items-center gap-2 rounded-md border border-border-muted bg-card pl-1.5 pr-2 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border-strong hover:bg-muted"
            >
              <span
                className="flex h-5 w-5 items-center justify-center rounded bg-plate font-mono text-[11px] font-semibold text-foreground ring-1 ring-border-muted"
                aria-hidden="true"
              >
                {(user?.username?.[0] ?? 'U').toUpperCase()}
              </span>
              <span className="sr-only sm:not-sr-only sm:inline max-w-[9rem] truncate">
                {user?.username ?? 'User'}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                aria-label="User menu"
                className="absolute right-0 mt-1.5 w-60 rounded-lg border border-border-muted bg-elevated p-1.5 shadow-[var(--shadow-pop)]"
              >
                <div className="border-b border-border-muted px-2.5 pb-2.5 pt-1.5">
                  <div className="flex items-center gap-2">
                    <UserIcon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    <span className="truncate text-xs font-semibold text-foreground">
                      {user?.username ?? 'User'}
                    </span>
                  </div>
                  {user?.email && (
                    <p className="mt-0.5 truncate pl-5 text-[11px] text-muted-foreground">
                      {user.email}
                    </p>
                  )}
                </div>

                <div className="pt-1">
                  <Link
                    to="/settings"
                    role="menuitem"
                    onClick={() => setMenuOpenPath(null)}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-muted"
                  >
                    <SettingsIcon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    Settings
                  </Link>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpenPath(null)
                      // Server-side revocation; AppLayout redirects once the
                      // session state clears.
                      void logout()
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-xs font-medium text-red-600 transition-colors duration-150 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    Sign out
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  )
}

export default Header
