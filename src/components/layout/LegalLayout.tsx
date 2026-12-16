import React, { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { AccessGuardLogo } from '@/components/brand/AccessGuardLogo'
import { ThemeToggle } from '@/components/layout/ThemeToggle'
import { useAuth } from '@/contexts/AuthContext'

interface LegalLayoutProps {
  eyebrow: string
  title: string
  updated: string
  children: ReactNode
}

/**
 * Public chrome for policy pages (/terms, /cookies). Available signed-in or
 * signed-out; the back link points at the right place for the current session.
 */
export const LegalLayout: React.FC<LegalLayoutProps> = ({ eyebrow, title, updated, children }) => {
  const { isAuthenticated } = useAuth()
  const backTo = isAuthenticated ? '/dashboard' : '/login'
  const backLabel = isAuthenticated ? 'Back to dashboard' : 'Back to sign in'

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border-muted bg-surface">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-5 sm:px-6">
          <Link
            to={backTo}
            aria-label={`AccessGuard — ${backLabel}`}
            className="rounded-md py-1 focus-visible:outline-2"
          >
            <AccessGuardLogo size="sm" />
          </Link>
          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 py-10 sm:px-6 sm:py-14">
        <Link
          to={backTo}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {backLabel}
        </Link>

        <p className="mt-6 font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
          {eyebrow}
        </p>
        <h1 className="mt-2 text-[26px] font-semibold leading-tight tracking-[-0.025em] text-foreground">
          {title}
        </h1>
        <p className="mt-2 text-xs text-muted-foreground">Last updated {updated}</p>

        <div className="mt-8 space-y-8">{children}</div>

        <footer className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-border-muted pt-6 text-xs text-muted-foreground">
          <span className="font-mono text-[11px]">Phase 1 · Development build</span>
          <span className="flex gap-4">
            <Link
              to="/terms"
              className="font-medium transition-colors hover:text-foreground"
            >
              Terms &amp; Conditions
            </Link>
            <Link
              to="/cookies"
              className="font-medium transition-colors hover:text-foreground"
            >
              Cookie Policy
            </Link>
          </span>
        </footer>
      </main>
    </div>
  )
}

export default LegalLayout
