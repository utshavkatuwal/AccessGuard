import React from 'react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Moon, Sun, Monitor } from 'lucide-react'
import { useTheme } from '@/contexts/ThemeContext'

const Settings: React.FC = () => {
  const { themePreference, resolvedTheme, setThemePreference, toggleTheme } = useTheme()

  return (
    <div className="max-w-2xl mx-auto">
      <h2 className="text-xl font-semibold text-foreground mb-6">Settings</h2>

      <Card className="p-6">
        <h3 className="text-base font-medium text-muted-foreground mb-4">Appearance</h3>

        <div className="grid grid-cols-3 gap-3">
          {(['light', 'dark', 'system'] as const).map((theme) => (
            <button
              key={theme}
              onClick={() => {
                while (themePreference !== theme) {
                  toggleTheme()
                }
              }}
              className={`relative flex flex-col items-center gap-2 p-4 rounded-lg border-2 transition-colors ${
                themePreference === theme
                  ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-900/30'
                  : 'border-border-muted hover:border-emerald-300 hover:bg-muted'
              }`}
            >
              {theme === 'light' && <Sun className="w-6 h-6 text-emerald-600" />}
              {theme === 'dark' && <Moon className="w-6 h-6 text-emerald-600" />}
              {theme === 'system' && <Monitor className="w-6 h-6 text-emerald-600" />}
              <span className="text-sm font-medium capitalize text-foreground">
                {theme}
              </span>
              {themePreference === theme && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-emerald-500" />
              )}
            </button>
          ))}
        </div>
        <p className="mt-3 text-sm text-muted-foreground">
          Current: <span className="font-medium capitalize">{themePreference}</span>
        </p>
      </Card>

      <Card className="mt-6 p-6">
        <h3 className="text-base font-medium text-muted-foreground mb-4">About AccessGuard</h3>

        <p className="text-muted-foreground mb-4">
          Professional web application security testing platform for discovering API endpoints
          and identifying Broken Access Control vulnerabilities (IDOR/BOLA, horizontal/vertical
          privilege escalation testing).
        </p>

        <p className="text-xs text-muted-foreground">
          © 2026 AccessGuard. All rights reserved.
        </p>
      </Card>
    </div>
  )
}

export default Settings