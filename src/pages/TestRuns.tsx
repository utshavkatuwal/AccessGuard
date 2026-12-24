import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Ban, Clock, Eye, Play, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Badge } from '@/components/data-display/Badge'
import { Drawer } from '@/components/display/Drawer'
import { Select } from '@/components/forms/Select'
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog'
import { useToast } from '@/components/feedback/Toast'
import {
  WorkspaceErrorPlate,
  WorkspaceLoading,
} from '@/components/feedback/WorkspaceStates'
import { PageHeader } from '@/components/layout/PageHeader'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import * as bacService from '@/services/bacService'
import type { RunComparison, TestRun, TestRunDetail, TestRunStatus } from '@/types'

type DataStatus = 'loading' | 'ready' | 'error'
interface DataError {
  kind: 'network' | 'server'
  message: string
}

const REFRESH_MS = 3000

const statusVariant: Record<
  TestRunStatus,
  'neutral' | 'emerald' | 'amber' | 'red' | 'slate'
> = {
  pending: 'slate',
  validating: 'amber',
  running: 'amber',
  completed: 'emerald',
  completed_with_errors: 'amber',
  failed: 'red',
  cancelled: 'slate',
}

const statusLabel: Record<TestRunStatus, string> = {
  pending: 'Pending',
  validating: 'Validating',
  running: 'Running',
  completed: 'Completed',
  completed_with_errors: 'Completed with errors',
  failed: 'Failed',
  cancelled: 'Cancelled',
}

const caseTypeLabel: Record<string, string> = {
  object_level: 'Object level (BOLA/IDOR)',
  horizontal: 'Horizontal escalation',
  vertical: 'Vertical escalation',
  modification: 'Modification',
  missing_auth: 'Missing authentication',
}

const outcomeVariant = (
  outcome: string
): 'neutral' | 'emerald' | 'amber' | 'red' | 'slate' => {
  if (outcome === 'confirmed_violation') return 'red'
  if (outcome === 'potential_weakness') return 'amber'
  if (outcome === 'allowed' || outcome === 'denied') return 'emerald'
  return 'slate'
}

const formatTimestamp = (value: string | null): string =>
  value ? new Date(value).toLocaleString() : '—'

const TestRuns: React.FC = () => {
  const navigate = useNavigate()
  const { showToast } = useToast()
  const { guard } = useWorkspace()

  const [status, setStatus] = useState<DataStatus>('loading')
  const [error, setError] = useState<DataError | null>(null)
  const [runs, setRuns] = useState<TestRun[]>([])
  const [selected, setSelected] = useState<TestRunDetail | null>(null)
  const [cancelTarget, setCancelTarget] = useState<TestRun | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const loadId = useRef(0)

  // Phase 5: live assessment comparison (computed from persisted records).
  const [compareRunA, setCompareRunA] = useState('')
  const [compareRunB, setCompareRunB] = useState('')
  const [comparison, setComparison] = useState<RunComparison | null>(null)
  const [compareBusy, setCompareBusy] = useState(false)
  const [compareError, setCompareError] = useState<string | null>(null)

  const completedRuns = useMemo(
    () =>
      runs.filter(
        (run) =>
          run.status === 'completed' || run.status === 'completed_with_errors'
      ),
    [runs]
  )

  const activeRuns = useMemo(
    () => runs.filter((run) => bacService.isActiveRun(run.status)),
    [runs]
  )

  useEffect(() => {
    const currentId = ++loadId.current
    guard(() => bacService.listRuns())
      .then((page) => {
        if (currentId !== loadId.current) return
        setRuns(page.items)
        setError(null)
        setStatus('ready')
      })
      .catch((err: unknown) => {
        if (currentId !== loadId.current) return
        setError({
          kind: 'server',
          message:
            err instanceof Error
              ? err.message
              : 'Could not load test runs from the server.',
        })
        setStatus('error')
      })
  }, [guard, reloadToken])

  // Poll while anything is queued or executing so progress is live; stop
  // when the queue drains (no background work on an idle page).
  useEffect(() => {
    if (activeRuns.length === 0) return
    const timer = window.setInterval(() => {
      setReloadToken((token) => token + 1)
    }, REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [activeRuns.length])

  // Keep an open detail drawer in sync with polling refreshes.
  useEffect(() => {
    if (!selected) return
    const summary = runs.find((run) => run.id === selected.id)
    if (!summary || summary.casesCompleted === selected.casesCompleted) return
    let cancelled = false
    void guard(() => bacService.getRun(selected.id))
      .then((detail) => {
        if (!cancelled) setSelected(detail)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [runs, selected, guard])

  const openDetail = async (run: TestRun) => {
    try {
      const detail = await guard(() => bacService.getRun(run.id))
      setSelected(detail)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not load the run detail.',
        'error'
      )
    }
  }

  const confirmCancel = async () => {
    if (!cancelTarget) return
    try {
      await guard(() => bacService.cancelRun(cancelTarget.id))
      showToast('Cancellation requested — the run stops at the next checkpoint.')
      setCancelTarget(null)
      setReloadToken((token) => token + 1)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not cancel the run.',
        'error'
      )
    }
  }

  const runComparison = async () => {
    if (!compareRunA || !compareRunB) return
    const base = runs.find((run) => run.id === compareRunA)
    if (!base) return
    setCompareBusy(true)
    setCompareError(null)
    try {
      const result = await guard(() =>
        bacService.runComparison(base.projectId, compareRunA, compareRunB)
      )
      setComparison(result)
    } catch (err) {
      setComparison(null)
      setCompareError(
        err instanceof Error ? err.message : 'Comparison failed.'
      )
    } finally {
      setCompareBusy(false)
    }
  }

  if (status === 'loading') {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Test Runs"
          description="Execution queue, timestamps, target scopes, and run history for authorization assessments."
        />
        <WorkspaceLoading label="Loading test runs…" />
      </div>
    )
  }

  if (status === 'error' && error) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Test Runs"
          description="Execution queue, timestamps, target scopes, and run history for authorization assessments."
        />
        <WorkspaceErrorPlate
          error={error}
          onRetry={() => setReloadToken((token) => token + 1)}
        />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Test Runs"
        description="Execution queue, timestamps, target scopes, and run history for authorization assessments."
        badge={
          activeRuns.length > 0 ? (
            <Badge variant="amber" dot>
              {activeRuns.length} active
            </Badge>
          ) : (
            <Badge variant="slate" dot>
              Queue empty
            </Badge>
          )
        }
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="md"
              onClick={() => setReloadToken((token) => token + 1)}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Refresh
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={() => navigate('/test-configuration')}
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              Start Test Run
            </Button>
          </div>
        }
      />

      <Card variant="titanium" className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-muted/60">
              <tr className="border-b border-border-muted text-left text-xs font-medium text-muted-foreground">
                <th scope="col" className="px-4 py-3">
                  Run
                </th>
                <th scope="col" className="px-4 py-3">
                  Target
                </th>
                <th scope="col" className="px-4 py-3">
                  Execution Status
                </th>
                <th scope="col" className="px-4 py-3">
                  Results
                </th>
                <th scope="col" className="px-4 py-3">
                  Started
                </th>
                <th scope="col" className="px-4 py-3">
                  Completed
                </th>
                <th scope="col" className="px-4 py-3 text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {runs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-14 text-center">
                    <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-md border border-border-muted bg-muted text-muted-foreground">
                      <Clock className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <h2 className="mt-4 text-base font-semibold text-foreground">
                      No test runs yet.
                    </h2>
                    <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
                      Runs execute against an authorized target only after the
                      target, test identities with credentials, and endpoint
                      selection are configured. Each run enforces scope on
                      every outbound request.
                    </p>
                    <div className="mt-5 flex justify-center">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => navigate('/test-configuration')}
                      >
                        <SlidersHorizontal
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                        Review Test Configuration
                      </Button>
                    </div>
                  </td>
                </tr>
              ) : (
                runs.map((run) => (
                  <tr
                    key={run.id}
                    className="border-b border-border-muted last:border-0"
                  >
                    <td className="px-4 py-3">
                      <p className="font-medium text-foreground">{run.name}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        {run.id.slice(0, 8)}
                        {run.configSnapshot.modificationTesting
                          ? ' · modification testing'
                          : ''}
                      </p>
                    </td>
                    <td className="max-w-[14rem] truncate px-4 py-3 font-mono text-xs text-muted-foreground">
                      {run.configSnapshot.targetBaseUrl ?? '—'}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={statusVariant[run.status]} dot>
                        {statusLabel[run.status]}
                      </Badge>
                      {run.error && (
                        <p className="mt-1 max-w-[16rem] truncate text-[11px] text-red-600 dark:text-red-400">
                          {run.error}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-xs text-foreground">
                        {run.casesCompleted} / {run.casesTotal} cases
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {run.counts.confirmed ? (
                          <Badge variant="red">
                            {run.counts.confirmed} confirmed
                          </Badge>
                        ) : null}
                        {run.counts.denied ? (
                          <Badge variant="emerald">
                            {run.counts.denied} denied
                          </Badge>
                        ) : null}
                        {run.counts.inconclusive ? (
                          <Badge variant="slate">
                            {run.counts.inconclusive} inconclusive
                          </Badge>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {formatTimestamp(run.startedAt)}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {formatTimestamp(run.finishedAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void openDetail(run)}
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          Details
                        </Button>
                        {bacService.isActiveRun(run.status) && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setCancelTarget(run)}
                          >
                            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                            Cancel
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Assessment comparison — live classification from persisted records */}
      {completedRuns.length >= 2 ? (
        <section aria-labelledby="comparison-heading">
          <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2
              id="comparison-heading"
              className="text-sm font-semibold text-foreground"
            >
              Compare Assessments
            </h2>
            <span className="text-xs text-muted-foreground">
              New, resolved, persistent, and reappearing findings between two
              completed runs
            </span>
          </div>

          <Card variant="titanium" className="p-5 sm:p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="sm:flex-1">
                <Select
                  label="Baseline (A)"
                  value={compareRunA}
                  onChange={(event) => {
                    setCompareRunA(event.target.value)
                    setComparison(null)
                  }}
                >
                  <option value="">Select a completed run…</option>
                  {completedRuns.map((run) => (
                    <option key={run.id} value={run.id}>
                      {run.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="sm:flex-1">
                <Select
                  label="Follow-up (B)"
                  value={compareRunB}
                  onChange={(event) => {
                    setCompareRunB(event.target.value)
                    setComparison(null)
                  }}
                >
                  <option value="">Select a completed run…</option>
                  {completedRuns.map((run) => (
                    <option key={run.id} value={run.id}>
                      {run.name}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                variant="primary"
                size="md"
                disabled={
                  !compareRunA ||
                  !compareRunB ||
                  compareRunA === compareRunB ||
                  compareBusy
                }
                onClick={() => void runComparison()}
              >
                {compareBusy ? 'Comparing…' : 'Compare'}
              </Button>
            </div>

            {compareRunA && compareRunA === compareRunB && (
              <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
                Pick two different runs to compare.
              </p>
            )}
            {compareError && (
              <p className="mt-2 text-xs text-red-600 dark:text-red-400">
                {compareError}
              </p>
            )}

            {comparison && (
              <div className="mt-5 space-y-4 border-t border-border-muted pt-4">
                {/* Run sides */}
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
                  <div>
                    <dt className="text-muted-foreground">Baseline findings</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-foreground">
                      {comparison.runA.findingsTotal} ·{' '}
                      {comparison.runA.endpointsCovered} endpoints
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Follow-up findings</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-foreground">
                      {comparison.runB.findingsTotal} ·{' '}
                      {comparison.runB.endpointsCovered} endpoints
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Coverage overlap</dt>
                    <dd className="mt-0.5 font-mono tabular-nums text-foreground">
                      {comparison.endpointsInBoth.length} shared
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Configuration</dt>
                    <dd className="mt-0.5 font-mono text-foreground">
                      {comparison.configDiffers
                        ? `${comparison.configDifferences.length} difference(s)`
                        : 'identical'}
                    </dd>
                  </div>
                </dl>

                {/* Classification buckets */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {(
                    [
                      ['New in B', comparison.newFindings, 'red'],
                      ['Resolved since A', comparison.resolvedFindings, 'emerald'],
                      ['Persistent', comparison.persistentFindings, 'amber'],
                      ['Reappearing', comparison.reappearingFindings, 'red'],
                    ] as const
                  ).map(([label, items, tone]) => (
                    <div
                      key={label}
                      className="rounded-md border border-border-muted bg-muted/30 px-3 py-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-foreground">
                          {label}
                        </span>
                        <Badge variant={tone}>{items.length}</Badge>
                      </div>
                      {items.length === 0 ? (
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          None recorded.
                        </p>
                      ) : (
                        <ul className="mt-1.5 space-y-1">
                          {items.map((finding) => (
                            <li
                              key={finding.id}
                              className="truncate text-[11px] text-muted-foreground"
                              title={`${finding.method} ${finding.path}`}
                            >
                              {finding.title} · {finding.method} {finding.path}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>

                {comparison.severityChanged.length > 0 && (
                  <div className="rounded-md border border-border-muted bg-muted/30 px-3 py-2.5">
                    <span className="text-xs font-semibold text-foreground">
                      Severity changes ({comparison.severityChanged.length})
                    </span>
                    <ul className="mt-1.5 space-y-1">
                      {comparison.severityChanged.map((entry) => (
                        <li
                          key={entry.finding.id}
                          className="text-[11px] text-muted-foreground"
                        >
                          {entry.finding.title}:{' '}
                          <span className="font-mono">
                            {entry.previousSeverity ?? 'unrated'} →{' '}
                            {entry.newSeverity ?? 'unrated'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Honest limitations */}
                {comparison.limitations.length > 0 && (
                  <div className="rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2.5 dark:border-amber-500/40 dark:bg-amber-950/30">
                    <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                      Comparison limitations
                    </span>
                    <ul className="mt-1.5 list-inside list-disc space-y-0.5">
                      {comparison.limitations.map((item, index) => (
                        <li
                          key={index}
                          className="text-[11px] leading-relaxed text-amber-800/90 dark:text-amber-300/90"
                        >
                          {item}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </Card>
        </section>
      ) : (
        <Card
          variant="titanium"
          className="p-5 text-xs text-muted-foreground sm:p-6"
        >
          <h2 className="text-sm font-semibold text-foreground">
            Compare Assessments
          </h2>
          <p className="mt-1.5 leading-relaxed">
            {completedRuns.length === 0
              ? 'Complete two authorization assessments to compare them. Classifications are computed live from persisted run and finding records.'
              : 'One completed assessment so far — complete a second one to compare coverage and findings.'}
          </p>
        </Card>
      )}

      {/* Run detail: cases and their classifications */}
      <Drawer
        open={selected !== null}
        title={selected?.name ?? 'Test run'}
        subtitle={selected ? selected.id.slice(0, 8) : undefined}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={statusVariant[selected.status]} dot>
                {statusLabel[selected.status]}
              </Badge>
              <span className="text-xs text-muted-foreground">
                {selected.casesCompleted} / {selected.casesTotal} cases
                completed
              </span>
            </div>

            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
              <div>
                <dt className="text-muted-foreground">Target</dt>
                <dd className="font-mono text-foreground">
                  {selected.configSnapshot.targetBaseUrl ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Policy mode</dt>
                <dd className="text-foreground">{selected.policyMode}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Started</dt>
                <dd className="text-foreground">
                  {formatTimestamp(selected.startedAt)}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Finished</dt>
                <dd className="text-foreground">
                  {formatTimestamp(selected.finishedAt)}
                </dd>
              </div>
            </dl>

            <div className="flex flex-wrap gap-1.5">
              {selected.counts.confirmed ? (
                <Badge variant="red">{selected.counts.confirmed} confirmed</Badge>
              ) : null}
              {selected.counts.potential ? (
                <Badge variant="amber">{selected.counts.potential} potential</Badge>
              ) : null}
              {selected.counts.allowed ? (
                <Badge variant="emerald">{selected.counts.allowed} allowed</Badge>
              ) : null}
              {selected.counts.denied ? (
                <Badge variant="emerald">{selected.counts.denied} denied</Badge>
              ) : null}
              {selected.counts.inconclusive ? (
                <Badge variant="slate">
                  {selected.counts.inconclusive} inconclusive
                </Badge>
              ) : null}
              {selected.counts.errors ? (
                <Badge variant="amber">{selected.counts.errors} errors</Badge>
              ) : null}
            </div>

            <div className="overflow-x-auto rounded-md border border-border-muted">
              <table className="w-full border-collapse text-xs">
                <thead className="bg-muted/60">
                  <tr className="border-b border-border-muted text-left text-muted-foreground">
                    <th scope="col" className="px-3 py-2">
                      Case
                    </th>
                    <th scope="col" className="px-3 py-2">
                      Type
                    </th>
                    <th scope="col" className="px-3 py-2">
                      Expected
                    </th>
                    <th scope="col" className="px-3 py-2">
                      Outcome
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {selected.cases.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="px-3 py-6 text-center text-muted-foreground"
                      >
                        No cases generated yet — the run has not started
                        executing.
                      </td>
                    </tr>
                  ) : (
                    selected.cases.map((testCase) => (
                      <tr
                        key={testCase.id}
                        className="border-b border-border-muted last:border-0"
                      >
                        <td className="px-3 py-2">
                          <span className="font-mono font-medium text-foreground">
                            {testCase.method}
                          </span>{' '}
                          <span className="font-mono text-foreground">
                            {testCase.path}
                          </span>
                          {testCase.control && (
                            <span className="ml-1.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                              control
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {caseTypeLabel[testCase.caseType] ?? testCase.caseType}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {testCase.expected}
                        </td>
                        <td className="px-3 py-2">
                          {testCase.outcome ? (
                            <Badge variant={outcomeVariant(testCase.outcome)}>
                              {String(testCase.outcome).replace(/_/g, ' ')}
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Drawer>

      <ConfirmDialog
        open={cancelTarget !== null}
        title="Cancel this test run?"
        description={
          cancelTarget
            ? `“${cancelTarget.name}” stops at the next checkpoint. Completed cases and their evidence stay available in the run history.`
            : ''
        }
        confirmLabel="Cancel run"
        cancelLabel="Keep running"
        variant="danger"
        onConfirm={() => void confirmCancel()}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  )
}

export default TestRuns
