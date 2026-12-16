import React from 'react'
import { Link } from 'react-router-dom'
import { Monitor, Moon, Sun } from 'lucide-react'
import { Card } from '@/components/panels/Card'
import { PageHeader } from '@/components/layout/PageHeader'
import { useTheme } from '@/contexts/ThemeContext'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import packageInfo from '../../package.json'

const themeOptions = [
  {
    value: 'light',
    label: 'Light',
    description: 'Bright, high-contrast surfaces',
    icon: Sun,
  },
  {
    value: 'dark',
    label: 'Dark',
    description: 'Low-glare graphite surfaces',
    icon: Moon,
  },
  {
    value: 'system',
    label: 'System',
    description: 'Match operating system setting',
    icon: Monitor,
  },
] as const

const Settings: React.FC = () => {
  const { themePreference, resolvedTheme, setThemePreference } = useTheme()
  const { preferences, updatePreferences } = useWorkspace()

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Settings"
        description="Theme preferences, interface density, and platform metadata."
      />

      {/* Theme Preference */}
      <Card className="p-5 sm:p-6">
        <h2 className="text-sm font-semibold text-foreground">Appearance</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Choose how AccessGuard renders across sessions. Preferences persist locally in
          your browser.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {themeOptions.map((option) => {
            const Icon = option.icon
            const isActive = themePreference === option.value
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => setThemePreference(option.value)}
                aria-pressed={isActive}
                className={`group flex items-start gap-3 rounded-md border p-3.5 text-left transition-[border-color,background-color] duration-150 sm:flex-col ${
                  isActive
                    ? 'border-accent-emerald/50 bg-accent-emerald/[0.06]'
                    : 'border-border-muted hover:border-border-strong hover:bg-muted/60'
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <Icon
                    className={`h-4 w-4 ${
                      isActive ? 'text-accent-emerald-text' : 'text-muted-foreground'
                    }`}
                    aria-hidden="true"
                  />
                  {isActive && (
                    <span
                      className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-accent-emerald-text"
                      aria-hidden="true"
                    >
                      Active
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <span className="block text-sm font-medium text-foreground">
                    {option.label}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    {option.description}
                  </span>
                </div>
              </button>
            )
          })}
        </div>

        <p className="mt-4 border-t border-border-muted pt-3.5 text-xs text-muted-foreground">
          Selected preference:{' '}
          <span className="font-mono font-medium text-foreground">{themePreference}</span>
          {' · '}
          Resolved theme:{' '}
          <span className="font-mono font-medium text-foreground">{resolvedTheme}</span>
        </p>
      </Card>

      {/* Interface Preferences */}
      <Card className="p-5 sm:p-6">
        <h2 className="text-sm font-semibold text-foreground">Interface Preferences</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Local workspace display options saved in browser storage.
        </p>

        <div className="mt-4 divide-y divide-border-muted overflow-hidden rounded-md border border-border-muted">
          <label
            htmlFor="pref-compact-tables"
            className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-plate"
          >
            <div>
              <span className="block text-sm font-medium text-foreground">
                Compact table rows
              </span>
              <span className="block text-xs text-muted-foreground">
                Reduce vertical padding in the Endpoints inventory table.
              </span>
            </div>
            <input
              id="pref-compact-tables"
              type="checkbox"
              checked={preferences.compactTables}
              onChange={(e) => updatePreferences({ compactTables: e.target.checked })}
              className="h-4 w-4 shrink-0 rounded border-border-strong accent-emerald-600"
            />
          </label>

          <label
            htmlFor="pref-mock-badges"
            className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-plate"
          >
            <div>
              <span className="block text-sm font-medium text-foreground">
                Show development mock indicators
              </span>
              <span className="block text-xs text-muted-foreground">
                Display explicit badges next to Phase 1 sample records.
              </span>
            </div>
            <input
              id="pref-mock-badges"
              type="checkbox"
              checked={preferences.showMockBadges}
              onChange={(e) => updatePreferences({ showMockBadges: e.target.checked })}
              className="h-4 w-4 shrink-0 rounded border-border-strong accent-emerald-600"
            />
          </label>
        </div>
      </Card>

      {/* About AccessGuard */}
      <Card className="p-5 sm:p-6">
        <h2 className="text-sm font-semibold text-foreground">About AccessGuard</h2>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          AccessGuard is a web application security testing platform focused on API
          endpoint discovery and Broken Access Control verification (IDOR/BOLA,
          horizontal and vertical privilege escalation). This Phase 1 release provides the
          authenticated frontend foundation without an active backend scanner.
        </p>

        <dl className="mt-4 border-t border-border-muted pt-1">
          <div className="spec-row">
            <dt>Product</dt>
            <dd>AccessGuard</dd>
          </div>
          <div className="spec-row">
            <dt>Package version</dt>
            <dd>{packageInfo.version}</dd>
          </div>
          <div className="spec-row">
            <dt>Backend integration</dt>
            <dd>Phase 1 · Mock adapter</dd>
          </div>
          <div className="spec-row">
            <dt>Legal</dt>
            <dd className="flex gap-3">
              <Link
                to="/terms"
                className="font-medium text-accent-emerald-text underline-offset-4 hover:underline"
              >
                Terms &amp; Conditions
              </Link>
              <Link
                to="/cookies"
                className="font-medium text-accent-emerald-text underline-offset-4 hover:underline"
              >
                Cookie Policy
              </Link>
            </dd>
          </div>
        </dl>
      </Card>
    </div>
  )
}

export default Settings
