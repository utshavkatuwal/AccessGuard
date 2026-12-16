import React from 'react'
import { LegalLayout } from '@/components/layout/LegalLayout'

interface Row {
  key: string
  where: string
  purpose: string
  duration: string
}

const storageRows: Row[] = [
  {
    key: 'accessguard_mock_user',
    where: 'Session storage',
    purpose: 'Keeps you signed in to the mock session for this browser tab.',
    duration: 'Until the tab closes or you sign out',
  },
  {
    key: 'accessguard_remember_me',
    where: 'Local storage',
    purpose:
      'Signed, expiring demo token used only when “Remember me” is selected at sign-in. Re-verified on every load; tampered or expired tokens are discarded.',
    duration: '30 days or until sign out',
  },
  {
    key: 'accessguard_cookie_consent',
    where: 'Local storage',
    purpose: 'Remembers the cookie choice made in the consent prompt so it appears once.',
    duration: 'Until site data is cleared',
  },
  {
    key: 'accessguard_terms_accepted',
    where: 'Local storage',
    purpose: 'Records that the Terms & Conditions were accepted at sign-in.',
    duration: 'Until site data is cleared',
  },
  {
    key: 'accessguard-theme-preference',
    where: 'Local storage',
    purpose: 'Light, dark, or system theme selection.',
    duration: 'Until changed or site data is cleared',
  },
  {
    key: 'accessguard-sidebar-collapsed',
    where: 'Local storage',
    purpose: 'Sidebar collapsed/expanded state.',
    duration: 'Until changed or site data is cleared',
  },
  {
    key: 'accessguard-workspace-preferences',
    where: 'Local storage',
    purpose: 'Interface preferences such as compact table rows and mock-data badges.',
    duration: 'Until changed or site data is cleared',
  },
]

const Cookies: React.FC = () => {
  return (
    <LegalLayout
      eyebrow="AccessGuard · Legal"
      title="Cookie Policy"
      updated="16 December 2026"
    >
      <div className="plate px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        This Phase 1 demo does not use tracking, advertising, or analytics cookies. It
        loads no third-party scripts and makes no network requests to any target or
        telemetry service. Everything below is stored locally in your browser.
      </div>

      <section>
        <h2 className="text-sm font-semibold text-foreground">1. What we store</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Browsers distinguish HTTP cookies from local and session storage. This
          application uses only the storage entries listed here — collectively referred
          to as “cookies” in this policy.
        </p>

        <div className="panel mt-4 overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border-muted bg-plate">
                <th scope="col" className="px-4 py-2.5 font-medium text-foreground">
                  Key
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium text-foreground">
                  Where
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium text-foreground">
                  Purpose
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium text-foreground">
                  Duration
                </th>
              </tr>
            </thead>
            <tbody>
              {storageRows.map((row) => (
                <tr key={row.key} className="border-b border-border-muted last:border-b-0">
                  <td className="whitespace-nowrap px-4 py-3 align-top font-mono text-[11px] text-foreground">
                    {row.key}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 align-top text-muted-foreground">
                    {row.where}
                  </td>
                  <td className="px-4 py-3 align-top leading-relaxed text-muted-foreground">
                    {row.purpose}
                  </td>
                  <td className="px-4 py-3 align-top text-muted-foreground">
                    {row.duration}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="text-sm font-semibold text-foreground">2. What we never store</h2>
        <ul className="mt-2 space-y-2 text-sm leading-relaxed text-muted-foreground">
          <li className="flex gap-2.5">
            <span aria-hidden="true" className="text-foreground">
              —
            </span>
            <span>No analytics, advertising, or session-replay identifiers.</span>
          </li>
          <li className="flex gap-2.5">
            <span aria-hidden="true" className="text-foreground">
              —
            </span>
            <span>No third-party or cross-site tracking cookies.</span>
          </li>
          <li className="flex gap-2.5">
            <span aria-hidden="true" className="text-foreground">
              —
            </span>
            <span>
              No real credentials — the demo accepts any password for the built-in
              account, and passwords are never persisted.
            </span>
          </li>
        </ul>
      </section>

      <section>
        <h2 className="text-sm font-semibold text-foreground">3. Your choices</h2>
        <div className="mt-2 space-y-2.5 text-sm leading-relaxed text-muted-foreground">
          <p>
            The consent prompt shown on first sign-in lets you accept all storage or keep
            essential storage only. Both options keep the essential entries listed above
            — sign-in, theming, and preferences cannot function without them — and record
            your preference so future versions of the app can honor it. The optional
            “Remember me” token is created only if you select it at sign-in.
          </p>
          <p>
            You can clear these entries at any time through your browser's site-data
            settings. Doing so signs you out and resets preferences to their defaults.
          </p>
        </div>
      </section>

      <section>
        <h2 className="text-sm font-semibold text-foreground">4. Updates</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          If Phase 1 introduces new storage entries, the consent prompt and this policy
          will be updated before those entries are used.
        </p>
      </section>
    </LegalLayout>
  )
}

export default Cookies
