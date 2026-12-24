import React, { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  Check,
  FolderKanban,
  Minus,
  SlidersHorizontal,
  Upload,
  Users,
} from 'lucide-react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Badge } from '@/components/data-display/Badge'
import { Select } from '@/components/forms/Select'
import { PageHeader } from '@/components/layout/PageHeader'
import { isBackendConfigured } from '@/config/api'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import * as bacService from '@/services/bacService'
import type { AnalyticsSummary } from '@/types'

const SEVERITY_ORDER = [
  'critical',
  'high',
  'medium',
  'low',
  'informational',
  'unrated',
] as const

const SEVERITY_BAR_CLASS: Record<string, string> = {
  critical: 'bg-red-500',
  high: 'bg-red-400',
  medium: 'bg-amber-400',
  low: 'bg-slate-400',
  informational: 'bg-slate-300',
  unrated: 'bg-border-strong',
}

/** CSS bar meter over real severity counts — no chart library, no fake data. */
const SeverityMeter: React.FC<{ bySeverity: Record<string, number>; total: number }> = ({
  bySeverity,
  total,
}) => (
  <ul className="space-y-1.5">
    {SEVERITY_ORDER.filter((sev) => (bySeverity[sev] ?? 0) > 0).map((sev) => {
      const count = bySeverity[sev] ?? 0
      const percent = Math.round((count / (total || 1)) * 100)
      return (
        <li key={sev} className="flex items-center gap-2.5 text-xs">
          <span className="w-24 shrink-0 capitalize text-muted-foreground">{sev}</span>
          <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
            <span
              className={`block h-full rounded-full ${SEVERITY_BAR_CLASS[sev] ?? 'bg-accent-emerald'}`}
              style={{ width: `${percent}%` }}
              role="img"
              aria-label={`${count} ${sev} findings`}
            />
          </span>
          <span className="w-6 shrink-0 text-right font-mono tabular-nums text-foreground">
            {count}
          </span>
        </li>
      )
    })}
  </ul>
)

const setupSequence = [
  {
    step: '01',
    title: 'Define Target Project',
    description: 'Register an authorized application target and document its scope boundaries.',
    to: '/projects',
    actionLabel: 'Open Projects',
    icon: FolderKanban,
  },
  {
    step: '02',
    title: 'Configure Test Identities',
    description: 'Model non-privileged peers and admin roles for BOLA and escalation checks.',
    to: '/users-roles',
    actionLabel: 'Manage Identities',
    icon: Users,
  },
  {
    step: '03',
    title: 'Set Authorization Policy',
    description: 'Specify allowed paths, excluded routes, and object-ownership boundaries.',
    to: '/test-configuration',
    actionLabel: 'Configure Policy',
    icon: SlidersHorizontal,
  },
] as const

// Honest scope — what this build actually does today (Phases 1–5).
const phaseScope = [
  { capability: 'Accounts and server-managed sessions', available: true },
  { capability: 'Project, target, and identity configuration', available: true },
  { capability: 'Authorization policy and scope definition', available: true },
  { capability: 'API specification import and endpoint inventory', available: true },
  { capability: 'Authorization test execution', available: true },
  { capability: 'Findings, evidence, and report export', available: true },
  { capability: 'Finding triage, retesting, and comparison analytics', available: true },
] as const

const Dashboard: React.FC = () => {
  const navigate = useNavigate()
  const { projects, endpointCount, identities, guard } = useWorkspace()

  // Real analytics for one project at a time (selected explicitly when the
  // account owns several). Empty states stay honest — never a fake 0%.
  const [metricProjectId, setMetricProjectId] = useState('')
  const [summaryData, setSummaryData] = useState<{
    projectId: string
    data: AnalyticsSummary
  } | null>(null)
  const [summaryErrorData, setSummaryErrorData] = useState<{
    projectId: string
    message: string
  } | null>(null)

  // Stored selection when it still exists, otherwise the first project —
  // derived during render rather than synced through an effect.
  const effectiveMetricId =
    metricProjectId && projects.some((p) => p.id === metricProjectId)
      ? metricProjectId
      : (projects[0]?.id ?? '')

  useEffect(() => {
    if (!effectiveMetricId) return
    let cancelled = false
    guard(() => bacService.analyticsSummary(effectiveMetricId))
      .then((result) => {
        if (cancelled) return
        setSummaryData({ projectId: effectiveMetricId, data: result })
        setSummaryErrorData(null)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setSummaryErrorData({
          projectId: effectiveMetricId,
          message:
            err instanceof Error ? err.message : 'Metrics are unavailable.',
        })
      })
    return () => {
      cancelled = true
    }
  }, [effectiveMetricId, guard])

  const summary =
    summaryData && summaryData.projectId === effectiveMetricId
      ? summaryData.data
      : null
  const summaryError =
    summaryErrorData && summaryErrorData.projectId === effectiveMetricId
      ? summaryErrorData.message
      : null

  const activeProject = useMemo(
    () => projects.find((p) => p.id === effectiveMetricId) ?? null,
    [projects, effectiveMetricId]
  )

  const hasRuns = (summary?.totalRuns ?? 0) > 0
  const totalFindings = summary?.totalFindings ?? 0

  const headline = !summary
    ? projects.length > 0
      ? 'Loading assessment metrics…'
      : 'No scans have been run yet.'
    : !hasRuns
      ? 'No scans have been run yet.'
      : totalFindings > 0
        ? `${totalFindings} confirmed finding${totalFindings === 1 ? '' : 's'} across ${summary.totalRuns} assessment${summary.totalRuns === 1 ? '' : 's'}.`
        : `No confirmed findings in ${summary.totalRuns} completed assessment${summary.totalRuns === 1 ? '' : 's'}.`

  const subhead = !summary
    ? projects.length > 0
      ? 'Fetching persisted run and finding counts from the server.'
      : 'Create a project and configure an authorized target to begin assessing application access controls.'
    : !hasRuns
      ? 'Create a project and run an authorized assessment — this workspace only reports what the engine actually observed.'
      : totalFindings === 0
        ? 'Zero confirmed findings within the tested scope is not a statement that the application is secure; see the report limitations for coverage details.'
        : 'Counts come from persisted findings and run records; severity reflects the effective value after any recorded override.'

  return (
    <div className="space-y-8">
      <PageHeader
        title="Dashboard"
        description="Authorization assessment workspace and configuration readiness."
        badge={
          <Badge variant="slate" dot>
            {isBackendConfigured() ? 'API connected' : 'Backend not connected'}
          </Badge>
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Primary empty state */}
        <Card variant="titanium" className="relative overflow-hidden lg:col-span-8">
          <div className="bg-brushed pointer-events-none absolute inset-x-0 top-0 h-32" aria-hidden="true" />

          <div className="relative px-6 pb-6 pt-7 sm:px-8 sm:pb-7 sm:pt-8">
            <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
              Scan history
            </span>

            <h2 className="mt-3 text-[22px] font-semibold leading-tight tracking-[-0.025em] text-foreground">
              {headline}
            </h2>

            <p className="mt-2.5 max-w-xl text-sm leading-relaxed text-muted-foreground">
              {subhead}
            </p>

            {summaryError && (
              <p className="mt-2 max-w-xl text-xs text-amber-600 dark:text-amber-400">
                {summaryError}
              </p>
            )}

            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              <Button variant="primary" size="lg" onClick={() => navigate('/projects')}>
                <FolderKanban className="h-4 w-4" aria-hidden="true" />
                Create Project
              </Button>

              <Button variant="secondary" size="lg" onClick={() => navigate('/test-runs')}>
                View Test Runs
              </Button>

              <Button
                variant="ghost"
                size="lg"
                onClick={() => navigate('/endpoints')}
                title="Import an OpenAPI specification on the Endpoints page"
              >
                <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Import API Specification</span>
              </Button>
            </div>
          </div>

          <dl className="relative grid grid-cols-1 border-t border-border-muted bg-plate/60 text-xs sm:grid-cols-3">
            {[
              [
                'Last assessment',
                summary?.lastAssessmentAt
                  ? new Date(summary.lastAssessmentAt).toLocaleString()
                  : '—',
              ],
              [
                'Findings recorded',
                summary ? String(summary.totalFindings) : '—',
              ],
              [
                'Open / awaiting remediation',
                summary
                  ? `${summary.openCount} / ${summary.awaitingRemediation}`
                  : '—',
              ],
            ].map(([label, value], index) => (
              <div
                key={label}
                className={`px-6 py-3.5 sm:px-8 ${
                  index > 0 ? 'border-t border-border-muted sm:border-l sm:border-t-0' : ''
                }`}
              >
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="mt-0.5 font-mono text-[13px] tabular-nums text-foreground">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </Card>

        {/* Local workspace inventory */}
        <Card className="flex flex-col p-5 sm:p-6 lg:col-span-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[13px] font-semibold text-foreground">
              Workspace Inventory
            </h2>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            Configuration objects saved to your account — nothing is seeded and
            no HTTP requests are sent to any target system.
          </p>

          <dl className="mt-4 flex-1">
            <div className="spec-row">
              <dt>Configured projects</dt>
              <dd className="text-sm font-semibold">{projects.length}</dd>
            </div>
            <div className="spec-row">
              <dt>Endpoints</dt>
              <dd className="text-sm font-semibold">{endpointCount}</dd>
            </div>
            <div className="spec-row">
              <dt>Test identities</dt>
              <dd className="text-sm font-semibold">{identities.length}</dd>
            </div>
          </dl>

          <p className="mt-4 border-t border-border-muted pt-3.5 text-[11px] leading-relaxed text-muted-foreground">
            Projects, identities, and roles persist in your AccessGuard account.
            No HTTP requests are sent to any target system.
          </p>
        </Card>
      </div>

      {/* Assessment intelligence — real persisted metrics */}
      {projects.length > 0 && (
        <section aria-labelledby="intelligence-heading">
          <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2
              id="intelligence-heading"
              className="text-sm font-semibold text-foreground"
            >
              Assessment Intelligence
            </h2>
            <span className="text-xs text-muted-foreground">
              Persisted run and finding records — zero findings ≠ secure
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {/* Severity distribution */}
            <Card className="p-5">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-[13px] font-semibold text-foreground">
                  Severity distribution
                </h3>
                {projects.length > 1 && (
                  <div className="w-40">
                    <Select
                      aria-label="Select project for dashboard metrics"
                      value={effectiveMetricId}
                      onChange={(event) => setMetricProjectId(event.target.value)}
                    >
                      {projects.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                )}
              </div>
              {activeProject && (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Project: {activeProject.name}
                </p>
              )}
              <div className="mt-3">
                {!summary ? (
                  <p className="text-xs text-muted-foreground">
                    {summaryError ?? 'Loading…'}
                  </p>
                ) : summary.totalFindings === 0 ? (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    No confirmed findings recorded. This reflects the tested
                    scope only — it is not a statement that the application is
                    secure.
                  </p>
                ) : (
                  <SeverityMeter
                    bySeverity={summary.bySeverity}
                    total={summary.totalFindings}
                  />
                )}
              </div>
            </Card>

            {/* Retest outcomes */}
            <Card className="p-5">
              <h3 className="text-[13px] font-semibold text-foreground">
                Retest outcomes
              </h3>
              <div className="mt-3">
                {!summary ? (
                  <p className="text-xs text-muted-foreground">
                    {summaryError ?? 'Loading…'}
                  </p>
                ) : summary.retest.total === 0 ? (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    No retests have been finalized yet. Queue one from a
                    finding's detail drawer to revalidate a fix.
                  </p>
                ) : (
                  <dl className="space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <dt className="text-muted-foreground">Success rate</dt>
                      <dd className="font-mono tabular-nums text-foreground">
                        {summary.retest.successRate === null
                          ? 'no definite outcome yet'
                          : `${summary.retest.successRate}%`}
                      </dd>
                    </div>
                    {(
                      [
                        ['Fixed', summary.retest.fixed],
                        ['Still present', summary.retest.stillPresent],
                        ['Regressed', summary.retest.regressed],
                        ['Inconclusive', summary.retest.inconclusive],
                      ] as const
                    ).map(([label, count]) => (
                      <div
                        key={label}
                        className="flex items-center justify-between"
                      >
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="font-mono tabular-nums text-foreground">
                          {count}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            </Card>

            {/* Recent runs */}
            <Card className="p-5">
              <h3 className="text-[13px] font-semibold text-foreground">
                Recent assessments
              </h3>
              <div className="mt-3">
                {!summary ? (
                  <p className="text-xs text-muted-foreground">
                    {summaryError ?? 'Loading…'}
                  </p>
                ) : summary.recentRuns.length === 0 ? (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    No runs recorded for this project yet.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {summary.recentRuns.map((run) => (
                      <li
                        key={run.id}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="min-w-0 truncate font-medium text-foreground">
                          {run.name}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                          {run.casesCompleted}/{run.casesTotal} · {run.status}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="mt-4 border-t border-border-muted pt-3">
                <Link
                  to="/findings"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-accent-emerald-text transition-opacity hover:opacity-80"
                >
                  Open Findings
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </Card>
          </div>
        </section>
      )}

      {/* Assessment preparation workflow */}
      <section aria-labelledby="preparation-heading">
        <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="preparation-heading" className="text-sm font-semibold text-foreground">
            Preparation Workflow
          </h2>
          <span className="text-xs text-muted-foreground">
            Required foundation before test execution
          </span>
        </div>

        <ol className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {setupSequence.map((item) => {
            const Icon = item.icon
            return (
              <li key={item.step} className="h-full">
                <Card className="flex h-full flex-col p-5">
                  <div className="flex items-center gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-border-muted bg-plate font-mono text-[11px] font-semibold tabular-nums text-muted-foreground">
                      {item.step}
                    </span>
                    <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  </div>

                  <h3 className="mt-3.5 text-sm font-semibold text-foreground">{item.title}</h3>
                  <p className="mt-1.5 flex-1 text-xs leading-relaxed text-muted-foreground">
                    {item.description}
                  </p>

                  <div className="mt-4 border-t border-border-muted pt-3">
                    <Link
                      to={item.to}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-accent-emerald-text transition-opacity hover:opacity-80"
                    >
                      {item.actionLabel}
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                </Card>
              </li>
            )
          })}
        </ol>
      </section>

      {/* Build capability scope — honest status of this build */}
      <section aria-labelledby="scope-heading">
        <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="scope-heading" className="text-sm font-semibold text-foreground">
            Current Scope
          </h2>
          <span className="text-xs text-muted-foreground">
            What this workbench does today
          </span>
        </div>

        <Card className="p-5 sm:p-6">
          <ul className="grid grid-cols-1 gap-x-10 sm:grid-cols-2">
            {phaseScope.map((item) => (
              <li
                key={item.capability}
                className="flex items-center justify-between gap-4 border-b border-border-muted py-2.5 last:border-b-0 sm:[&:nth-last-child(2)]:border-b-0"
              >
                <span className="min-w-0 text-[13px] text-foreground">{item.capability}</span>
                <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                  {item.available ? (
                    <Check className="h-3.5 w-3.5 text-accent-emerald-text" aria-hidden="true" />
                  ) : (
                    <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {item.available ? 'Available' : 'Not connected'}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </section>
    </div>
  )
}

export default Dashboard
