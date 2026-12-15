import React from 'react'
import { Link } from 'react-router-dom'
import { Moon, Sun, Monitor, LogOut, User } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'
import { useAuth } from '@/contexts/AuthContext'

export const Header: React.FC = () => {
  const { themePreference, resolvedTheme, toggleTheme } = useTheme()
  const { logout, user } = useAuth()

  const themeIcons = {
    light: <Sun className="w-5 h-5" />,
    dark: <Moon className="w-5 h-5" />,
    system: <Monitor className="w-5 h-5" />,
  }

  const themeLabels = {
    light: 'Light',
    dark: 'Dark',
    system: 'System',
  }

  return (
    <header className="sticky top-0 z-40 border-b border-border-muted bg-background/95 backdrop-blur-sm">
      <div className="flex items-center justify-between px-4 md:px-6 h-16">
        <Link to="/dashboard" className="flex items-center gap-2 text-foreground hover:opacity-80 transition-opacity">
          <svg className="w-8 h-8 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
          </svg>
          <span className="font-semibold text-lg hidden sm:block">AccessGuard</span>
        </Link>

        <div className="flex items-center gap-3">
          <button
            onClick={toggleTheme}
            className="relative p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            aria-label={`Current theme: ${themeLabels[themePreference]}. Click to change.`}
          >
            {themeIcons[themePreference]}
          </button>

          <div className="hidden md:flex items-center gap-3">
            <button
              onClick={logout}
              className="flex items-center gap-2 p-2 rounded-lg text-muted-foreground hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
              aria-label="Sign out"
            >
              <LogOut className="w-5 h-5" />
              <span className="hidden sm:inline text-sm font-medium text-foreground">{user?.username || 'User'}</span>
            </button>
          </div>
        </div>
      </div>
    </header>
  )
}

const themeIcons = {
  light: <Sun className="w-5 h-5" />,
  dark: <Moon className="w-5 h-5" />,
  system: <Monitor className="w-5 h-5" />,
}

const themeLabels = {
  light: 'Light',
  dark: 'Dark',
  system: 'System',
}

export default Header