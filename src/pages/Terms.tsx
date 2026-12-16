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
      updated="16 December 2026"
    >
      <div className="plate px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        AccessGuard Phase 1 is a development build. It runs entirely in your browser with
        mock data and has no backend, no scanner service, and no real credential
        verification. These terms describe how this demo may be used.
      </div>

      <Section heading="1. Acceptance of terms">
        <p>
          By creating an account or signing in to this workbench you agree to these Terms
          &amp; Conditions and to the{' '}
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
          Authentication is mock-only. The built-in demo account uses the username{' '}
          <code className="rounded bg-plate px-1.5 py-0.5 font-mono text-[11px] text-foreground">
            admin
          </code>{' '}
          with any password; registered accounts exist only in this browser's memory and
          are lost when site data is cleared. The “Remember me” option stores a signed,
          30-day demo token locally so you stay signed in across browser restarts — it is
          tamper-evident, not a substitute for server-side sessions.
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

      <Section heading="4. Sample and mock data">
        <p>
          All projects, endpoints, identities, findings, and reports shown in Phase 1 are
          clearly labeled development fixtures. Sample hosts use reserved{' '}
          <code className="rounded bg-plate px-1.5 py-0.5 font-mono text-[11px] text-foreground">
            .invalid
          </code>{' '}
          domains, no outbound requests are sent, and no synthetic findings or reports are
          generated. Nothing in this build constitutes a real security assessment.
        </p>
      </Section>

      <Section heading="5. Acceptable use">
        <p>
          Do not attempt to disrupt the application, bypass its access controls, or use it
          to store real credentials or personal data of third parties. The demo stores
          only what you enter locally in your browser.
        </p>
      </Section>

      <Section heading="6. No warranties">
        <p>
          The application is provided “as is”, without warranty of any kind, express or
          implied, including fitness for a particular purpose. Phase 1 is a frontend
          foundation and should not be relied on for production security decisions.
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
