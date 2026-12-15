import React from 'react'
import { Link } from 'react-router-dom'
import { LogOut, Monitor, Moon, ShieldCheck, Sun } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { useAuth } from '@/contexts/AuthContext'

export const Header: React.FC = () => {
  const { themePreference, toggleTheme } = useTheme()
  const { logout, user } = useAuth()

  const themeIcon =
    themePreference === 'light' ? (
      <Sun className="h-4 w-4" aria-hidden="true" />
    ) : themePreference === 'dark' ? (
      <Moon className="h-4 w-4" aria-hidden="true" />
    ) : (
      <Monitor className="h-4 w-4" aria-hidden="true" />
    )

  const themeLabel =
    themePreference === 'light' ? 'Light' : themePreference === 'dark' ? 'Dark' : 'System'

  return (
    <header className="sticky top-0 z-40 border-b border-border-muted bg-background/95 backdrop-blur-sm">
      <div className="flex h-14 items-center justify-between px-4 md:px-6">
        <Link
          to="/dashboard"
          className="flex items-center gap-2 text-foreground transition-colors hover:text-emerald-700 dark:hover:text-emerald-400"
        >
          <ShieldCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <span className="text-base font-semibold tracking-tight">AccessGuard</span>
        </Link>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex h-9 items-center gap-2 rounded-md px-2.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label={`Theme: ${themeLabel}. Click to change.`}
            title={`Theme: ${themeLabel}`}
          >
            {themeIcon}
            <span className="hidden text-xs font-medium sm:inline">{themeLabel}</span>
          </button>

          <span className="mx-1 hidden h-5 w-px bg-border-muted sm:block" aria-hidden="true" />

          <span className="hidden max-w-[12rem] truncate px-2 text-sm text-muted-foreground md:inline">
            {user?.username ?? 'User'}
          </span>

          <button
            type="button"
            onClick={logout}
            className="inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span className="hidden text-xs font-medium sm:inline">Sign out</span>
          </button>
        </div>
      </div>
    </header>
  )
}

export default Header
