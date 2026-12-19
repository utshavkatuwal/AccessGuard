import React from 'react'
import { Navigate, Outlet } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { AccessGuardLogo } from '@/components/brand/AccessGuardLogo'
import { AuthBoundaryDiagram } from '@/components/brand/AuthBoundaryDiagram'
import { ThemeToggle } from '@/components/layout/ThemeToggle'

export const AuthLayout: React.FC = () => {
  const { isAuthenticated } = useAuth()

  if (isAuthenticated) {
    return <Navigate to="/dashboard" replace />
  }

  return (
    <div className="grid min-h-screen grid-cols-1 bg-background text-foreground lg:grid-cols-12">
      {/* Brand & authorization-boundary panel — brushed graphite under
          controlled studio light */}
      <aside className="relative hidden flex-col justify-between overflow-hidden border-r border-white/[0.1] bg-[var(--auth-panel)] px-10 py-10 text-slate-100 lg:col-span-7 lg:flex xl:px-14 xl:py-12">
        <div className="bg-brushed-on-dark pointer-events-none absolute inset-0" aria-hidden="true" />
        <div className="bg-machined-light pointer-events-none absolute inset-0" aria-hidden="true" />

        <div className="relative z-10 flex items-center justify-between gap-4">
          <AccessGuardLogo size="lg" inverted />
          <span className="rounded border border-white/[0.12] bg-white/[0.035] px-2.5 py-1 font-mono text-[11px] text-slate-400 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]">
            BAC · IDOR · BOLA
          </span>
        </div>

        <div className="relative z-10 my-auto max-w-xl py-10">
          <h1 className="text-[40px] font-semibold leading-[1.06] tracking-[-0.035em] text-[#eef1f4] xl:text-[46px]">
            Know who can access what.
          </h1>
          <p className="mt-5 max-w-md text-[15px] leading-relaxed text-slate-400">
            Discover API endpoints, validate authorization boundaries, and identify broken
            access control before attackers do.
          </p>

          <div className="mt-9">
            <AuthBoundaryDiagram />
          </div>
        </div>

        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.09] pt-5 text-xs text-slate-400">
          <span>Discover endpoints. Test permissions. Secure applications.</span>
          <span className="font-mono text-[11px] text-slate-400">Phase 1 Workbench</span>
        </div>
      </aside>

      {/* Authentication surface — satin metal under the form */}
      <div className="flex min-h-screen flex-col bg-[linear-gradient(180deg,var(--auth-form-hi),var(--auth-form-lo))] lg:col-span-5">
        {/* Compact brand header on mobile/tablet */}
        <header className="flex items-center justify-between border-b border-border-muted bg-surface px-5 py-3.5 lg:hidden">
          <AccessGuardLogo size="sm" />
          <ThemeToggle compact />
        </header>

        <header className="hidden items-center justify-end px-8 pt-6 lg:flex">
          <ThemeToggle />
        </header>

        <main
          id="main-content"
          className="flex flex-1 items-center justify-center px-5 py-10 sm:px-8 lg:px-12"
        >
          <div className="w-full max-w-[408px]">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}

export default AuthLayout
