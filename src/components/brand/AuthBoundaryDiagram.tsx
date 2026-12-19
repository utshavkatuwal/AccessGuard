import React, { useState } from 'react'
import { Check, Minus } from 'lucide-react'

type DiagramMode = 'bola' | 'vertical'

const scenarios: Record<
  DiagramMode,
  {
    tab: string
    policyLabel: string
    endpoint: string
    method: string
    rows: Array<{
      subject: string
      role: string
      expected: string
      status: 'allowed' | 'blocked'
      note: string
    }>
  }
> = {
  bola: {
    tab: 'Object ownership',
    policyLabel: 'owner_id === subject.id',
    method: 'GET',
    endpoint: '/api/v1/orders/ord_412',
    rows: [
      {
        subject: 'usr_1041',
        role: 'customer · owner',
        expected: '200 OK',
        status: 'allowed',
        note: 'Resource owner match',
      },
      {
        subject: 'usr_1042',
        role: 'customer · non-owner',
        expected: '403 Forbidden',
        status: 'blocked',
        note: 'Cross-tenant boundary held',
      },
    ],
  },
  vertical: {
    tab: 'Role escalation',
    policyLabel: 'subject.role === "admin"',
    method: 'DELETE',
    endpoint: '/api/v1/admin/users/usr_18',
    rows: [
      {
        subject: 'usr_0007',
        role: 'security_admin',
        expected: '200 OK',
        status: 'allowed',
        note: 'Privileged role verified',
      },
      {
        subject: 'usr_1041',
        role: 'customer',
        expected: '403 Forbidden',
        status: 'blocked',
        note: 'Escalation attempt refused',
      },
    ],
  },
}

/**
 * Product illustration for the auth screens: a live authorization check rendered
 * as an inspection readout — request, policy, and two subject verdicts.
 */
export const AuthBoundaryDiagram: React.FC = () => {
  const [mode, setMode] = useState<DiagramMode>('bola')
  const current = scenarios[mode]

  return (
    <div className="overflow-hidden rounded-md border border-white/[0.1] bg-[#0d0f12] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05),inset_0_-1px_0_0_rgba(0,0,0,0.5)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3">
        <span className="font-mono text-[11px] tracking-[0.02em] text-slate-400">
          Authorization Boundary
        </span>

        <div
          className="inline-flex rounded-md border border-white/[0.09] bg-black/30 p-0.5 shadow-[inset_0_1px_2px_0_rgba(0,0,0,0.4)]"
          role="tablist"
          aria-label="Authorization model examples"
        >
          {(['bola', 'vertical'] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={mode === key}
              onClick={() => setMode(key)}
              className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors duration-150 ${
                mode === key
                  ? 'bg-white/[0.11] text-gray-50 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.12)]'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {scenarios[key].tab}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-3 px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 items-center gap-2.5 font-mono text-xs">
            <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-300">
              {current.method}
            </span>
            <span className="truncate text-slate-100">{current.endpoint}</span>
          </div>
          <code className="shrink-0 font-mono text-[11px] text-slate-400">
            {current.policyLabel}
          </code>
        </div>

        <div className="divide-y divide-white/[0.06] overflow-hidden rounded-md border border-white/[0.07] bg-black/20 shadow-[inset_0_1px_2px_0_rgba(0,0,0,0.35)]">
          {current.rows.map((row) => (
            <div
              key={row.subject}
              className="flex items-center justify-between gap-3 px-3.5 py-3"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded border ${
                    row.status === 'allowed'
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : 'border-white/10 bg-white/[0.04] text-slate-400'
                  }`}
                  aria-hidden="true"
                >
                  {row.status === 'allowed' ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Minus className="h-3.5 w-3.5" />
                  )}
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-mono text-xs font-medium text-slate-100">
                      {row.subject}
                    </span>
                    <span className="truncate text-[11px] text-slate-400">{row.role}</span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-slate-400">{row.note}</p>
                </div>
              </div>

              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums ${
                  row.status === 'allowed'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                }`}
              >
                {row.expected}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export default AuthBoundaryDiagram
