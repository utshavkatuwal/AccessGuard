import { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react'

type ThemePreference = 'light' | 'dark' | 'system'
type ResolvedTheme = 'light' | 'dark'

const STORAGE_KEY = 'accessguard-theme-preference'

interface ThemeContextValue {
  themePreference: ThemePreference
  resolvedTheme: ResolvedTheme
  setThemePreference: (theme: ThemePreference) => void
  toggleTheme: () => void
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined)

export const useTheme = () => {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider')
  return ctx
}

const getStoredPreference = (): ThemePreference => {
  if (typeof window === 'undefined') return 'system'
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (stored === 'light' || stored === 'dark' || stored === 'system') {
      return stored
    }
  } catch {
    // Storage can be unavailable in privacy-restricted contexts.
  }
  return 'system'
}

const getSystemPrefersDark = (): boolean => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

const persistPreference = (theme: ThemePreference) => {
  try {
    window.localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    // Ignore storage failures; the in-memory preference still applies.
  }
}

const applyResolvedTheme = (theme: ResolvedTheme) => {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.setAttribute('data-theme', theme)
  root.style.colorScheme = theme
  const metaTheme = document.querySelector('meta[name="theme-color"]')
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'dark' ? '#0c0e11' : '#f5f6f7')
  }
}

export const ThemeProvider = ({ children }: { children: ReactNode }) => {
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(getStoredPreference)
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(getSystemPrefersDark)

  // Only resolve the OS preference; never overwrite the user's saved preference.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
    const handleChange = (event: MediaQueryListEvent) => setSystemPrefersDark(event.matches)

    mediaQuery.addEventListener('change', handleChange)
    return () => mediaQuery.removeEventListener('change', handleChange)
  }, [])

  const resolvedTheme: ResolvedTheme =
    themePreference === 'system' ? (systemPrefersDark ? 'dark' : 'light') : themePreference

  useEffect(() => {
    applyResolvedTheme(resolvedTheme)
  }, [resolvedTheme])

  const setThemePreference = useCallback((theme: ThemePreference) => {
    setThemePreferenceState(theme)
    persistPreference(theme)
  }, [])

  // light -> dark -> system -> light
  const toggleTheme = useCallback(() => {
    setThemePreferenceState((previous) => {
      const next: ThemePreference =
        previous === 'light' ? 'dark' : previous === 'dark' ? 'system' : 'light'
      persistPreference(next)
      return next
    })
  }, [])

  return (
    <ThemeContext.Provider
      value={{ themePreference, resolvedTheme, setThemePreference, toggleTheme }}
    >
      {children}
    </ThemeContext.Provider>
  )
}
