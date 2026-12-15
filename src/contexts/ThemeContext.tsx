import { createContext, useContext, useState, useEffect, ReactNode } from 'react'

type ThemePreference = 'light' | 'dark' | 'system'
type ResolvedTheme = 'light' | 'dark'

const ThemeContext = createContext<{
  themePreference: ThemePreference
  resolvedTheme: ResolvedTheme
  setThemePreference: (theme: ThemePreference) => void
  toggleTheme: () => void
} | undefined>(undefined)

export const useTheme = () => {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider')
  return ctx
}

// Synchronously set the html theme attribute before React renders
const setInitialTheme = (theme: ThemePreference) => {
  const html = document.documentElement
  const prefersDark = typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
  const resolvedTheme = theme === 'system' ? (prefersDark ? 'dark' : 'light') : theme

  html.setAttribute('data-theme', resolvedTheme)
  html.setAttribute('color-scheme', resolvedTheme === 'dark' ? 'dark light' : 'light')
}

// ThemeProvider — two-value pattern: themePreference | resolvedTheme
export const ThemeProvider = ({ children }: { children: ReactNode }) => {
  // 1. Persisted preference (light | dark | system)
  const storedPref = localStorage.getItem('accessguard-theme-preference') as ThemePreference | null

  // 2. System preference detection
  const prefersDark = typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches

  // 3. Initial resolution
  const initialPref: ThemePreference = storedPref || 'system'

  // 4. resolvedTheme: always light or dark (never "system" on <html>)
  const resolveTheme = (pref: ThemePreference): ResolvedTheme => {
    if (pref === 'system') return prefersDark ? 'dark' : 'light'
    return pref
  }

  const [themePreference, setThemePreference] = useState<ThemePreference>(initialPref)
  const resolvedTheme = resolveTheme(themePreference)

  // 5. Synchronous initialization — set html attributes BEFORE React mounts
  useEffect(() => {
    setInitialTheme(themePreference)
  }, [themePreference])

  // 6. Listen for OS theme changes — ONLY when system mode is active
  // Never changes the user's stored preference
  useEffect(() => {
    if (themePreference !== 'system') return

    const mq = window.matchMedia('(prefers-color-scheme: dark)')

    const handler = (e: MediaQueryListEvent) => {
      setThemePreference(e.matches ? 'dark' : 'light')
    }

    mq.addEventListener?.('change', handler)
    return () => mq.removeEventListener?.('change', handler)
  }, [themePreference])

  // 7. Toggle cycles: light → dark → system → light
  const toggleTheme = () => {
    setThemePreference(prev => {
      if (prev === 'system') return 'light'
      if (prev === 'dark') return 'system'
      return 'dark'
    })
  }

  const setThemePreferenceDirect = (theme: ThemePreference) => {
    setThemePreference(theme)
    localStorage.setItem('accessguard-theme-preference', theme)
  }

  const value = { themePreference, resolvedTheme, setThemePreference: setThemePreferenceDirect, toggleTheme }

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  )
}