import React from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'

interface ThemeToggleProps {
  compact?: boolean
}

export const ThemeToggle: React.FC<ThemeToggleProps> = ({ compact = false }) => {
  const { themePreference, toggleTheme } = useTheme()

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
    <button
      type="button"
      onClick={toggleTheme}
      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-muted bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:border-border-strong hover:bg-muted hover:text-foreground"
      aria-label={`Switch theme (currently ${themeLabel})`}
      title={`Theme: ${themeLabel}`}
    >
      {themeIcon}
      {!compact && <span className="hidden sm:inline">{themeLabel}</span>}
    </button>
  )
}

export default ThemeToggle
