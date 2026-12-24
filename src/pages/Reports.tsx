import React, { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Download,
  Eye,
  FileText,
  Plus,
  RefreshCw,
  RotateCw,
} from 'lucide-react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Badge } from '@/components/data-display/Badge'
import { Drawer } from '@/components/display/Drawer'
import { Input } from '@/components/forms/Input'
import { Select } from '@/components/forms/Select'
import { useToast } from '@/components/feedback/Toast'
import {
  WorkspaceErrorPlate,
  WorkspaceLoading,
} from '@/components/feedback/WorkspaceStates'
import { PageHeader } from '@/components/layout/PageHeader'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import * as bacService from '@/services/bacService'
import type {
  ReportFormat,
  ReportType,
  SecurityReport,
  SecurityReportDetail,
} from '@/types'

type DataStatus = 'loading' | 'ready' | 'error'
interface DataError {
  kind: 'network' | 'server'
  message: string
}

const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  full_assessment: 'Full Security Assessment',
  technical_vulnerability: 'Technical Vulnerability',
  executive_summary: 'Executive Summary',
  remediation_focus: 'Remediation-Focused',
  test_run: 'Test-Run Report',
}

const FORMAT_ORDER: ReportFormat[] = ['pdf', 'html', 'json']

const formatBytes = (bytes: number): string => {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

const statusVariant = (
  status: SecurityReport['status']
): 'neutral' | 'emerald' | 'red' | 'amber' => {
  if (status === 'generated') return 'emerald'
  if (status === 'failed') return 'red'
  return 'amber'
}

/** Severity chips from the immutable snapshot — real counts only. */
interface SnapshotRunView {
  id: string
  name: string
  status: string
}
interface SnapshotFindingView {
  id: string
  title: string
  severity: string | null
  status: string
  method: string
  path: string
}
interface ReportSnapshot {
  schemaVersion?: string
  summary?: { total?: number; bySeverity?: Record<string, number> }
  findings?: SnapshotFindingView[]
  assessments?: SnapshotRunView[]
  limitations?: string[]
}

const SnapshotSummary: React.FC<{ detail: SecurityReportDetail }> = ({
  detail,
}) => {
  const snapshot = detail.snapshot as ReportSnapshot
  const summary = snapshot.summary ?? {}
  const bySeverity = summary.bySeverity ?? {}
  const total = summary.total ?? 0
  const findings = snapshot.findings ?? []
  const assessments = snapshot.assessments ?? []
  const limitations = snapshot.limitations ?? []
  const severityOrder = ['critical', 'high', 'medium', 'low', 'informational', 'unrated']

  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">Generated</dt>
          <dd className="mt-0.5 font-mono text-foreground">
            {detail.generatedAt
              ? new Date(detail.generatedAt).toLocaleString()
              : 'unavailable'}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Schema version</dt>
          <dd className="mt-0.5 font-mono text-foreground">
            {String(snapshot?.schemaVersion ?? 'unavailable')}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Findings included</dt>
          <dd className="mt-0.5 font-mono tabular-nums text-foreground">
            {String(summary.total ?? 0)}
          </dd>
        </div>
      </dl>

      <div>
        <h3 className="text-xs font-semibold text-foreground">
          Severity distribution
        </h3>
        {total > 0 ? (
          <ul className="mt-2 space-y-1.5">
            {severityOrder
              .filter((sev) => (bySeverity[sev] ?? 0) > 0)
              .map((sev) => (
                <li key={sev} className="flex items-center gap-3 text-xs">
                  <span className="w-24 shrink-0 capitalize text-muted-foreground">
                    {sev}
                  </span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                    <span
                      className="block h-full rounded-full bg-accent-emerald"
                      style={{
                        width: `${Math.round(
                          ((bySeverity[sev] ?? 0) / (total || 1)) * 100
                        )}%`,
                      }}
                    />
                  </span>
                  <span className="w-8 shrink-0 text-right font-mono tabular-nums text-foreground">
                    {bySeverity[sev]}
                  </span>
                </li>
              ))}
          </ul>
        ) : (
          <p className="mt-1.5 text-xs text-muted-foreground">
            No findings were confirmed within the tested scope — this is not
            a statement that the application is secure.
          </p>
        )}
      </div>

      <div>
        <h3 className="text-xs font-semibold text-foreground">
          Included assessments
        </h3>
        <ul className="mt-1.5 space-y-1 text-xs text-muted-foreground">
          {assessments.map((run) => (
            <li key={run.id} className="font-mono">
              {run.name} · {run.status}
            </li>
          ))}
          {assessments.length === 0 && <li>None recorded.</li>}
        </ul>
      </div>

      <div>
        <h3 className="text-xs font-semibold text-foreground">
          Findings in this report
        </h3>
        <ul className="mt-1.5 space-y-1.5">
          {findings.map((finding, index) => (
            <li
              key={finding.id}
              className="rounded-md border border-border-muted bg-muted/30 px-3 py-2 text-xs"
            >
              <span className="font-medium text-foreground">
                {index + 1}. {finding.title}
              </span>
              <span className="ml-2 font-mono uppercase text-muted-foreground">
                {finding.severity ?? 'unrated'}
              </span>
              <p className="mt-0.5 text-muted-foreground">
                {finding.method} {finding.path} · status{' '}
                {finding.status.replace('_', ' ')}
              </p>
            </li>
          ))}
          {findings.length === 0 && (
            <li className="text-xs text-muted-foreground">
              No findings are included in this report.
            </li>
          )}
        </ul>
      </div>

      <div>
        <h3 className="text-xs font-semibold text-foreground">
          Documented limitations ({limitations.length})
        </h3>
        <ul className="mt-1.5 list-inside list-disc space-y-1 text-[11px] leading-relaxed text-muted-foreground">
          {limitations.map((item: string, index: number) => (
            <li key={index}>{item}</li>
          ))}
          {limitations.length === 0 && <li>None recorded.</li>}
        </ul>
      </div>
    </div>
  )
}

const Reports: React.FC = () => {
  const navigate = useNavigate()
  const { showToast } = useToast()
  const { projects, guard } = useWorkspace()

  const [projectId, setProjectId] = useState<string>('')
  const [selectedRunIds, setSelectedRunIds] = useState<string[]>([])
  const [reportType, setReportType] = useState<ReportType>('full_assessment')
  const [title, setTitle] = useState('')
  const [creating, setCreating] = useState(false)
  const [preview, setPreview] = useState<SecurityReportDetail | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  // Loaded lists are keyed by project so a switch never shows stale rows,
  // and the fetching effect only ever updates state asynchronously.
  const [listData, setListData] = useState<{
    projectId: string
    reports: SecurityReport[]
    runs: Array<{
      id: string
      name: string
      status: string
      finishedAt: string | null
    }>
  } | null>(null)
  const [listError, setListError] = useState<{
    projectId: string
    error: DataError
  } | null>(null)

  // Stored selection when it still exists, otherwise the first project.
  const effectiveProjectId =
    projectId && projects.some((p) => p.id === projectId)
      ? projectId
      : (projects[0]?.id ?? '')

  useEffect(() => {
    if (!effectiveProjectId) return
    let cancelled = false
    Promise.all([
      guard(() => bacService.listReports(effectiveProjectId)),
      guard(() => bacService.listRuns(effectiveProjectId)),
    ])
      .then(([reportPage, runPage]) => {
        if (cancelled) return
        setListData({
          projectId: effectiveProjectId,
          reports: reportPage.items,
          runs: runPage.items
            .filter((run) =>
              ['completed', 'completed_with_errors'].includes(run.status)
            )
            .map((run) => ({
              id: run.id,
              name: run.name,
              status: run.status,
              finishedAt: run.finishedAt,
            })),
        })
        setListError(null)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setListError({
          projectId: effectiveProjectId,
          error: {
            kind: 'server',
            message:
              err instanceof Error
                ? err.message
                : 'Could not load reports from the server.',
          },
        })
      })
    return () => {
      cancelled = true
    }
  }, [effectiveProjectId, reloadToken, guard])

  const activeList =
    listData && listData.projectId === effectiveProjectId ? listData : null
  const activeError =
    listError && listError.projectId === effectiveProjectId
      ? listError.error
      : null
  const status: DataStatus = activeError
    ? 'error'
    : !activeList && effectiveProjectId
      ? 'loading'
      : 'ready'
  const error = activeError
  const reports = activeList?.reports ?? []
  const runs = activeList?.runs ?? []

  const toggleRun = (runId: string) => {
    setSelectedRunIds((ids) =>
      ids.includes(runId) ? ids.filter((id) => id !== runId) : [...ids, runId]
    )
  }

  const needsSingleRun = reportType === 'test_run'
  const selectionValid =
    selectedRunIds.length > 0 &&
    (!needsSingleRun || selectedRunIds.length === 1)

  const generate = async () => {
    if (!effectiveProjectId || !selectionValid) return
    setCreating(true)
    try {
      const report = await guard(() =>
        bacService.createReport(effectiveProjectId, {
          reportType,
          title: title.trim() || undefined,
          runIds: selectedRunIds,
        })
      )
      if (report.status === 'generated') {
        showToast(
          `Report generated — ${report.formats.join(', ').toUpperCase()} ready to download.`
        )
      } else {
        showToast(
          report.error || 'Report generation failed on the server.',
          'error'
        )
      }
      setTitle('')
      setSelectedRunIds([])
      setReloadToken((token) => token + 1)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not generate the report.',
        'error'
      )
    } finally {
      setCreating(false)
    }
  }

  const download = async (report: SecurityReport, format: ReportFormat) => {
    try {
      await guard(() => bacService.downloadReport(report.id, format))
      showToast(`${format.toUpperCase()} download started.`)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Download failed.',
        'error'
      )
    }
  }

  const regenerate = async (report: SecurityReport) => {
    try {
      const child = await guard(() => bacService.regenerateReport(report.id))
      showToast(`Regenerated as version ${child.version}.`)
      setReloadToken((token) => token + 1)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Regeneration failed.',
        'error'
      )
    }
  }

  const openPreview = async (report: SecurityReport) => {
    try {
      const detail = await guard(() => bacService.getReport(report.id))
      setPreview(detail)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not load the preview.',
        'error'
      )
    }
  }

  const project = useMemo(
    () => projects.find((p) => p.id === effectiveProjectId) ?? null,
    [projects, effectiveProjectId]
  )

  const emptyHeadline =
    projects.length === 0
      ? 'No projects yet.'
      : runs.length === 0
        ? 'No completed assessments to report on.'
        : 'No reports generated.'

  const emptyDetail = useMemo(() => {
    if (projects.length === 0) {
      return (
        <>
          Reports are generated from persisted assessment data. Create a
          project and run an authorized assessment first — AccessGuard never
          produces synthetic or placeholder reports.
        </>
      )
    }
    if (runs.length === 0) {
      return (
        <>
          Complete at least one authorization assessment for this project,
          then generate a report from its real findings and evidence. No
          fabricated content is ever exported.
        </>
      )
    }
    return (
      <>
        Select one or more completed assessments and a report type above.
        Reports are snapshots: later finding edits never change a generated
        document.
      </>
    )
  }, [projects.length, runs.length])

  if (status === 'loading') {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Reports"
          description="Snapshot reports generated from persisted assessment data."
        />
        <WorkspaceLoading label="Loading reports…" />
      </div>
    )
  }

  if (status === 'error' && error) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Reports"
          description="Snapshot reports generated from persisted assessment data."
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
        title="Reports"
        description="Snapshot reports generated from persisted assessment data."
        badge={
          <Badge variant="slate" dot>
            {reports.length} report{reports.length === 1 ? '' : 's'}
          </Badge>
        }
        actions={
          <div className="flex items-center gap-2">
            {projects.length > 1 && (
              <div className="w-52">
                <Select
                  label="Project"
                  aria-label="Select project for reports"
                  value={effectiveProjectId}
                  onChange={(event) => {
                    setProjectId(event.target.value)
                    setSelectedRunIds([])
                  }}
                >
                  {projects.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <Button
              variant="secondary"
              size="md"
              onClick={() => setReloadToken((token) => token + 1)}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Refresh
            </Button>
          </div>
        }
      />

      {/* Generation controls */}
      {project && (
        <Card variant="titanium" className="p-5 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">
              Generate Report
            </h2>
            <span className="text-xs text-muted-foreground">
              From completed assessments of {project.name}
            </span>
          </div>

          {runs.length === 0 ? (
            <div className="mt-4 rounded-md border border-border-muted bg-muted/40 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
              No completed assessments yet.{' '}
              <button
                type="button"
                className="font-medium text-accent-emerald-text underline-offset-2 hover:underline"
                onClick={() => navigate('/test-runs')}
              >
                Open Test Runs
              </button>{' '}
              to execute an authorized assessment — reports are only built
              from real, finished runs.
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              <div>
                <span className="text-xs font-medium text-muted-foreground">
                  Completed assessments
                </span>
                <ul className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {runs.map((run) => (
                    <li key={run.id}>
                      <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border-muted bg-card px-3 py-2.5 text-xs transition-colors hover:border-border-strong">
                        <input
                          type="checkbox"
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-accent-emerald"
                          checked={selectedRunIds.includes(run.id)}
                          onChange={() => toggleRun(run.id)}
                          aria-label={`Select assessment ${run.name}`}
                        />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-foreground">
                            {run.name}
                          </span>
                          <span className="mt-0.5 block text-muted-foreground">
                            {run.status}
                            {run.finishedAt
                              ? ` · ${new Date(run.finishedAt).toLocaleString()}`
                              : ''}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Select
                  label="Report type"
                  value={reportType}
                  onChange={(event) =>
                    setReportType(event.target.value as ReportType)
                  }
                >
                  {(Object.keys(REPORT_TYPE_LABELS) as ReportType[]).map(
                    (value) => (
                      <option key={value} value={value}>
                        {REPORT_TYPE_LABELS[value]}
                      </option>
                    )
                  )}
                </Select>
                <Input
                  label="Title (optional)"
                  placeholder="Generated from project metadata when left empty"
                  maxLength={200}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </div>

              {needsSingleRun && selectedRunIds.length > 1 && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  A test-run report includes exactly one assessment — deselect
                  extras.
                </p>
              )}

              <div className="flex items-center gap-3">
                <Button
                  variant="primary"
                  size="md"
                  disabled={!selectionValid || creating}
                  onClick={() => void generate()}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {creating ? 'Generating…' : 'Generate Report'}
                </Button>
                <span className="text-[11px] text-muted-foreground">
                  PDF, HTML, and JSON are produced from an immutable snapshot;
                  secrets are redacted and no credentials are exported.
                </span>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Report list / honest empty state */}
      {reports.length === 0 ? (
        <Card variant="titanium" className="p-8 text-center sm:p-12">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-md border border-border-muted bg-muted text-muted-foreground">
            <FileText className="h-5 w-5" aria-hidden="true" />
          </div>

          <h2 className="mt-4 text-lg font-semibold text-foreground">
            {emptyHeadline}
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
            {emptyDetail}
          </p>

          {projects.length === 0 && (
            <div className="mt-6 flex justify-center">
              <Button
                variant="secondary"
                size="md"
                onClick={() => navigate('/projects')}
              >
                Create Project
              </Button>
            </div>
          )}
        </Card>
      ) : (
        <Card variant="titanium" className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-muted/60">
                <tr className="border-b border-border-muted text-left text-xs font-medium text-muted-foreground">
                  <th scope="col" className="px-4 py-3">
                    Report
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Type
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Version
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Downloads
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Created
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {reports.map((report) => (
                  <tr
                    key={report.id}
                    className="border-b border-border-muted last:border-0"
                  >
                    <td className="max-w-[20rem] px-4 py-3">
                      <p className="truncate font-medium text-foreground">
                        {report.title}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {report.runIds.length} assessment
                        {report.runIds.length === 1 ? '' : 's'} ·{' '}
                        {report.snapshotBytes > 0
                          ? formatBytes(report.snapshotBytes)
                          : 'snapshot pending'}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {REPORT_TYPE_LABELS[report.reportType]}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs tabular-nums text-foreground">
                      v{report.version}
                      {report.parentReportId && (
                        <span className="ml-1 text-muted-foreground" title="Regenerated from an earlier report">
                          ↻
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={statusVariant(report.status)}>
                        {report.status}
                      </Badge>
                      {report.error && (
                        <p className="mt-1 max-w-[14rem] text-[11px] text-red-600 dark:text-red-400">
                          {report.error}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {FORMAT_ORDER.filter((fmt) =>
                          report.formats.includes(fmt)
                        ).map((fmt) => (
                          <Button
                            key={fmt}
                            variant="ghost"
                            size="sm"
                            onClick={() => void download(report, fmt)}
                            aria-label={`Download ${fmt.toUpperCase()} for ${report.title}`}
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="font-mono uppercase">{fmt}</span>
                          </Button>
                        ))}
                        {report.formats.length === 0 && (
                          <span className="text-[11px] text-muted-foreground">
                            {report.status === 'failed'
                              ? 'unavailable'
                              : 'building…'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {new Date(report.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void openPreview(report)}
                          aria-label={`Preview ${report.title}`}
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void regenerate(report)}
                          aria-label={`Regenerate ${report.title}`}
                          title="Generate a new version from current data"
                        >
                          <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Preview drawer: the immutable snapshot a document was rendered from */}
      <Drawer
        open={preview !== null}
        title={preview?.title ?? 'Report preview'}
        subtitle={
          preview
            ? `${REPORT_TYPE_LABELS[preview.reportType]} · v${preview.version}`
            : undefined
        }
        onClose={() => setPreview(null)}
      >
        {preview && (
          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-4">
            <div className="flex flex-wrap gap-2">
              <Badge variant={statusVariant(preview.status)}>
                {preview.status}
              </Badge>
              <Badge variant="neutral">
                {REPORT_TYPE_LABELS[preview.reportType]}
              </Badge>
              <Badge variant="slate">v{preview.version}</Badge>
            </div>

            <SnapshotSummary detail={preview} />

            <div className="space-y-2 border-t border-border-muted pt-4">
              <h3 className="text-xs font-semibold text-foreground">
                Download
              </h3>
              <div className="flex flex-wrap gap-2">
                {FORMAT_ORDER.filter((fmt) => preview.formats.includes(fmt)).map(
                  (fmt) => (
                    <Button
                      key={fmt}
                      variant="secondary"
                      size="sm"
                      onClick={() => void download(preview, fmt)}
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      {fmt.toUpperCase()}
                      {preview.artifactSizes[fmt]
                        ? ` · ${formatBytes(preview.artifactSizes[fmt])}`
                        : ''}
                    </Button>
                  )
                )}
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Downloads go through the authenticated API — reports are never
                served from a public directory.
              </p>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  )
}

export default Reports
