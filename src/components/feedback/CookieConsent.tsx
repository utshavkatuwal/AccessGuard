import React, { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Cookie } from 'lucide-react'
import { Button } from '@/components/actions/Button'

// DEMO-ONLY consent record: remembers the choice in this browser so the prompt
// appears once, on the first authenticated load. No consent data leaves the device.
const CONSENT_KEY = 'accessguard_cookie_consent'
const CONSENT_VERSION = 1

export type CookieChoice = 'all' | 'essential'

interface ConsentRecord {
  version: number
  choice: CookieChoice
  at: number
}

const readConsent = (): ConsentRecord | null => {
  try {
    const raw = window.localStorage.getItem(CONSENT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as ConsentRecord
    if (parsed?.version !== CONSENT_VERSION) return null
    if (parsed.choice !== 'all' && parsed.choice !== 'essential') return null
    return parsed
  } catch {
    return null
  }
}

/**
 * First-login cookie consent dialog. Blocks the app shell until the user picks
 * an option; the choice persists in localStorage and the dialog never reappears.
 */
export const CookieConsent: React.FC = () => {
  const [visible, setVisible] = useState<boolean>(() => readConsent() === null)
  const acceptRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (visible) acceptRef.current?.focus()
  }, [visible])

  if (!visible) return null

  const decide = (choice: CookieChoice) => {
    try {
      const record: ConsentRecord = { version: CONSENT_VERSION, choice, at: Date.now() }
      window.localStorage.setItem(CONSENT_KEY, JSON.stringify(record))
    } catch {
      // Storage is optional; the dialog simply shows again next session.
    }
    setVisible(false)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cookie-consent-title"
        aria-describedby="cookie-consent-description"
        className="panel w-full max-w-lg p-5 sm:p-6"
      >
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border-muted bg-plate">
            <Cookie className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          </span>
          <h2
            id="cookie-consent-title"
            className="text-sm font-semibold tracking-[-0.01em] text-foreground"
          >
            Accept cookies
          </h2>
        </div>

        <p
          id="cookie-consent-description"
          className="mt-3 text-xs leading-relaxed text-muted-foreground"
        >
          AccessGuard keeps your sign-in session, theme, and workspace preferences in
          this browser so the workbench works the way you configured it. Sign-in uses
          two cookies on the AccessGuard origin — no tracking or advertising cookies,
          no third-party scripts, and no analytics.
        </p>

        <ul className="mt-3 space-y-1.5 border-t border-border-muted pt-3 text-[11px] leading-relaxed text-muted-foreground">
          <li className="flex items-baseline gap-2">
            <span className="font-mono text-[10px] text-foreground">Essential</span>
            <span>Session, security, theme, and interface preferences — always on.</span>
          </li>
          <li className="flex items-baseline gap-2">
            <span className="font-mono text-[10px] text-foreground">Optional</span>
            <span>
              Nothing else — no analytics, advertising, or session-replay identifiers.
            </span>
          </li>
        </ul>

        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={() => decide('essential')}>
            Use essential only
          </Button>
          <Button ref={acceptRef} onClick={() => decide('all')}>
            Accept all cookies
          </Button>
        </div>

        <p className="mt-3 text-[11px] text-muted-foreground">
          Read the{' '}
          <Link
            to="/cookies"
            className="font-medium text-accent-emerald-text underline-offset-4 hover:underline"
          >
            Cookie Policy
          </Link>{' '}
          for the full list of stored keys.
        </p>
      </div>
    </div>
  )
}

export default CookieConsent
