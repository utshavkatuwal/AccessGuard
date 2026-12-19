import React from 'react'
import { Link } from 'react-router-dom'
import { LegalLayout } from '@/components/layout/LegalLayout'

interface SectionProps {
  heading: string
  children: React.ReactNode
}

const Section: React.FC<SectionProps> = ({ heading, children }) => (
  <section>
    <h2 className="text-sm font-semibold text-foreground">{heading}</h2>
    <div className="mt-2 space-y-2.5 text-sm leading-relaxed text-muted-foreground">
      {children}
    </div>
  </section>
)

const Terms: React.FC = () => {
  return (
    <LegalLayout
      eyebrow="AccessGuard · Legal"
      title="Terms & Conditions"
      updated="19 December 2026"
    >
      <div className="plate px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        AccessGuard runs with a local FastAPI backend and PostgreSQL database.
        Accounts, sessions, and project data are handled server-side; no scanner
        exists yet and no outbound requests are sent to configured targets.
        These terms describe how this application may be used.
      </div>

      <Section heading="1. Acceptance of terms">
        <p>
          By accessing this workbench you agree to these Terms &amp; Conditions and to
          the{' '}
          <Link
            to="/cookies"
            className="font-medium text-accent-emerald-text underline-offset-4 hover:underline"
          >
            Cookie Policy
          </Link>
          . If you do not agree, do not use the application.
        </p>
      </Section>

      <Section heading="2. Accounts and sign-in">
        <p>
          Accounts are created through the registration form and validated by the
          backend. Passwords are hashed with Argon2id and are never stored or
          returned in readable form. Sign-in establishes a server-managed session
          held in an HttpOnly cookie; the session token is stored server-side only
          as a hash. This frontend never validates credentials itself, and no demo
          accounts, default usernames, or placeholder passwords exist.
        </p>
      </Section>

      <Section heading="3. Authorized testing only">
        <p>
          AccessGuard is designed to assess authorization boundaries on systems you own
          or have explicit written permission to test. You are responsible for ensuring
          that any target you configure is yours to assess. Misuse against third-party
          systems is prohibited and outside the scope of this tool.
        </p>
      </Section>

      <Section heading="4. Empty state and stored data">
        <p>
          This application ships with no projects, endpoints, identities, findings, or
          reports — every list starts empty and only fills with records you create
          yourself. Those records are stored in the local PostgreSQL database attached
          to your account and persist between sessions. Form examples use reserved{' '}
          <code className="rounded bg-plate px-1.5 py-0.5 font-mono text-[11px] text-foreground">
            .invalid
          </code>{' '}
          domains, no outbound requests are sent to targets, and no synthetic findings
          or reports are generated. Nothing in this build constitutes a real security
          assessment.
        </p>
      </Section>

      <Section heading="5. Acceptable use">
        <p>
          Do not attempt to disrupt the application, bypass its access controls, or use it
          to store real credentials or personal data of third parties. Test identities you
          create are identifiers only — never enter live passwords, tokens, or secrets.
        </p>
      </Section>

      <Section heading="6. No warranties">
        <p>
          The application is provided “as is”, without warranty of any kind, express or
          implied, including fitness for a particular purpose. This build provides the
          accounts and configuration foundation and should not be relied on for
          production security decisions.
        </p>
      </Section>

      <Section heading="7. Changes to these terms">
        <p>
          These terms may be updated as the product evolves. The “Last updated” date
          above reflects the current version. Continued use after a change constitutes
          acceptance of the revised terms.
        </p>
      </Section>
    </LegalLayout>
  )
}

export default Terms
