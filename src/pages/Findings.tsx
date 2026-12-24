import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { GitMerge, FileText, RefreshCw, Search, ShieldAlert } from 'lucide-react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Badge } from '@/components/data-display/Badge'
import { Drawer } from '@/components/display/Drawer'
import { Select } from '@/components/forms/Select'
import { Textarea } from '@/components/forms/Textarea'
import { Input } from '@/components/forms/Input'
import { useToast } from '@/components/feedback/Toast'
import {
  WorkspaceErrorPlate,
  WorkspaceLoading,
} from '@/components/feedback/WorkspaceStates'
import { PageHeader } from '@/components/layout/PageHeader'
import { useAuth } from '@/contexts/AuthContext'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import * as bacService from '@/services/bacService'
import type {
  CorrelationCandidate,
  Finding,
  FindingHistoryEvent,
  FindingStatus,
  RetestRecord,
} from '@/types'
import { effectiveSeverity } from '@/types'

type DataStatus = 'loading' | 'ready' | 'error'
interface DataError {
  kind: 'network' | 'server'
  message: string
}

const FINDING_PREFERENCES_KEY = 'accessguard-workspace-preferences'

interface FindingPreferences {
  findingsProjectId: string | null
}

const loadFindingPreferences = (): FindingPreferences => {
  try {
    const raw = localStorage.getItem(FINDING_PREFERENCES_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      return { findingsProjectId: parsed.findingsProjectId ?? null }
    }
  } catch {
    // Ignore malformed preferences.
  }
  return { findingsProjectId: null }
}

const saveFindingPreferences = (preferences: FindingPreferences) => {
  try {
    const raw = localStorage.getItem(FINDING_PREFERENCES_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    localStorage.setItem(
      FINDING_PREFERENCES_KEY,
      JSON.stringify({ ...parsed, ...preferences })
    )
  } catch {
    // Ignore storage failures (e.g. private mode).
  }
}

const STATUS_LABELS: Record<FindingStatus, string> = {
  open: 'Open',
  confirmed: 'Confirmed',
  in_remediation: 'In remediation',
  accepted_risk: 'Accepted risk',
  resolved: 'Resolved',
  false_positive: 'False positive',
}

const typeLabel: Record<string, string> = {
  bola_idor: 'IDOR / BOLA',
  horizontal_escalation: 'Horizontal escalation',
  vertical_escalation: 'Vertical escalation',
  missing_authorization: 'Missing authentication',
  modification: 'Unauthorized modification',
  function_level: 'Function-level access',
}

/** Renders the stored comparison evidence without inventing any values. */
const EvidenceBlock: React.FC<{ evidence: Record<string, unknown> }> = ({
  evidence,
}) => {
  const comparison = (evidence.comparison ?? {}) as Record<string, unknown>
  const reasons = Array.isArray(evidence.evidence_reasons)
    ? (evidence.evidence_reasons as string[])
    : []
  const rows: Array<[string, string]> = []
  if (comparison.probe_status !== undefined) {
    rows.push(['Probe status', String(comparison.probe_status)])
  }
  if (comparison.control_status !== undefined) {
    rows.push(['Owner control status', String(comparison.control_status)])
  }
  if (comparison.resource_identity_matched !== undefined) {
    rows.push([
      'Resource identity matched',
      comparison.resource_identity_matched ? 'Yes' : 'No',
    ])
  }
  if (comparison.similarity_to_control !== undefined) {
    rows.push([
      'Similarity to owner control',
      String(comparison.similarity_to_control),
    ])
  }
  if (comparison.state_changed !== undefined) {
    rows.push([
      'Verified state change',
      comparison.state_changed ? 'Yes' : 'No',
    ])
  }
  if (
    Array.isArray(comparison.sensitive_fields) &&
    (comparison.sensitive_fields as string[]).length > 0
  ) {
    rows.push([
      'Sensitive fields exposed',
      (comparison.sensitive_fields as string[]).join(', '),
    ])
  }

  if (rows.length === 0 && reasons.length === 0) return null
  return (
    <div className="space-y-2">
      <h3 className="text-xs font-semibold text-foreground">Evidence</h3>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-mono text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      {reasons.length > 0 && (
        <ul className="list-inside list-disc space-y-0.5 text-[11px] text-muted-foreground">
          {reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      {typeof evidence.owner_subject === 'string' &&
        evidence.owner_subject !== '' && (
          <p className="text-[11px] text-muted-foreground">
            Resource owner (masked):{' '}
            <span className="font-mono">{evidence.owner_subject}</span>
          </p>
        )}
    </div>
  )
}

const statusVariant = (
  status: FindingStatus
): 'neutral' | 'emerald' | 'red' | 'amber' | 'slate' => {
  if (status === 'resolved') return 'emerald'
  if (status === 'false_positive') return 'slate'
  if (status === 'accepted_risk') return 'amber'
  if (status === 'in_remediation') return 'neutral'
  if (status === 'confirmed') return 'red'
  return 'neutral'
}

const severityVariant = (
  severity: string
): 'neutral' | 'emerald' | 'red' | 'amber' | 'slate' => {
  if (severity === 'critical' || severity === 'high') return 'red'
  if (severity === 'medium') return 'amber'
  if (severity === 'low' || severity === 'informational') return 'slate'
  if (severity === 'unrated') return 'neutral'
  return 'neutral'
}

const outcomeVariant = (
  outcome: string | null
): 'neutral' | 'emerald' | 'red' | 'amber' | 'slate' => {
  if (outcome === 'fixed') return 'emerald'
  if (outcome === 'regressed' || outcome === 'still_present') return 'red'
  if (outcome === 'inconclusive') return 'amber'
  return 'neutral'
}

const historyEventLabel = (event: FindingHistoryEvent): string => {
  switch (event.eventType) {
    case 'status_change':
      return `${STATUS_LABELS[event.previousStatus as FindingStatus] ?? event.previousStatus} → ${
        STATUS_LABELS[event.newStatus as FindingStatus] ?? event.newStatus
      }`
    case 'assignment':
      return String(event.detail?.assignedToUsername ?? 'assignment updated')
    case 'severity':
      return `Severity override → ${String(
        event.detail?.newSeverity ?? 'unrated'
      )}`
    case 'note':
      return 'Note added'
    case 'correlation':
      return `Correlation ${String(event.detail?.decision ?? 'decision')}`
    case 'retest':
      return `Retest ${String(event.detail?.action ?? 'updated')}${
        event.detail?.outcome
          ? ` (${String(event.detail.outcome).replace('_', ' ')})`
          : ''
      }`
    default:
      return event.eventType
  }
}

const Findings: React.FC = () => {
  const navigate = useNavigate()
  const { showToast } = useToast()
  const { projects, guard } = useWorkspace()
  const { user } = useAuth()

  // Single-actor RBAC: the signed-in user owns their projects, so they are
  // the only valid assignment target (enforced server-side as well).
  const ownerId = user?.id ?? ''

  const [projectId, setProjectId] = useState<string>(
    loadFindingPreferences().findingsProjectId ?? ''
  )
  const [statusFilter, setStatusFilter] = useState<FindingStatus | ''>('')
  const [searchTerm, setSearchTerm] = useState('')
  const [selectedFinding, setSelectedFinding] = useState<Finding | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  // Loaded data is keyed by the project it belongs to, so switching projects
  // never briefly shows another project's rows (and effects stay async).
  const [findingsData, setFindingsData] = useState<{
    projectId: string
    items: Finding[]
  } | null>(null)
  const [findingsError, setFindingsError] = useState<{
    projectId: string
    error: DataError
  } | null>(null)
  const [correlationData, setCorrelationData] = useState<{
    projectId: string
    items: CorrelationCandidate[]
  } | null>(null)

  // Drawer sub-state (Phase 5 workflow)
  const [history, setHistory] = useState<FindingHistoryEvent[]>([])
  const [retests, setRetests] = useState<RetestRecord[]>([])
  const [nextStatus, setNextStatus] = useState<FindingStatus | ''>('')
  const [statusNote, setStatusNote] = useState('')
  const [noteText, setNoteText] = useState('')
  const [businessImpact, setBusinessImpact] = useState('')
  const [overrideSeverity, setOverrideSeverity] = useState('')
  const [overrideJustification, setOverrideJustification] = useState('')
  const [working, setWorking] = useState(false)

  const persistProject = useCallback((id: string) => {
    setProjectId(id)
    saveFindingPreferences({ findingsProjectId: id || null })
  }, [])

  // Stored preference when it still exists, otherwise the first owned
  // project — derived during render instead of via an effect.
  const effectiveProjectId =
    projectId && projects.some((p) => p.id === projectId)
      ? projectId
      : (projects[0]?.id ?? '')

  useEffect(() => {
    if (!effectiveProjectId) return
    let cancelled = false
    guard(() =>
      bacService.listFindings({ projectId: effectiveProjectId, pageSize: 200 })
    )
      .then((page) => {
        if (cancelled) return
        setFindingsData({ projectId: effectiveProjectId, items: page.items })
        setFindingsError(null)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setFindingsError({
          projectId: effectiveProjectId,
          error: {
            kind: 'server',
            message:
              err instanceof Error
                ? err.message
                : 'Could not load findings from the server.',
          },
        })
      })
    return () => {
      cancelled = true
    }
  }, [effectiveProjectId, reloadToken, guard])

  const activeFindings =
    findingsData && findingsData.projectId === effectiveProjectId
      ? findingsData
      : null
  const activeError =
    findingsError && findingsError.projectId === effectiveProjectId
      ? findingsError.error
      : null
  const status: DataStatus = activeError
    ? 'error'
    : !activeFindings && effectiveProjectId
      ? 'loading'
      : 'ready'
  const findings = useMemo(() => activeFindings?.items ?? [], [activeFindings])
  const error = activeError

  // Duplicate candidates are computed live and require a human decision.
  useEffect(() => {
    if (!effectiveProjectId) return
    let cancelled = false
    guard(() => bacService.correlationCandidates(effectiveProjectId))
      .then((candidates) => {
        if (cancelled) return
        setCorrelationData({
          projectId: effectiveProjectId,
          items: candidates,
        })
      })
      .catch(() => {
        if (cancelled) return
        setCorrelationData({ projectId: effectiveProjectId, items: [] })
      })
    return () => {
      cancelled = true
    }
  }, [effectiveProjectId, reloadToken, guard])

  const correlations =
    correlationData && correlationData.projectId === effectiveProjectId
      ? correlationData.items
      : []

  // Reset the drawer's drafts when a different finding is opened (event
  // handler, not an effect), then load its history and retests.
  const openFinding = useCallback((finding: Finding) => {
    setNextStatus('')
    setStatusNote('')
    setNoteText('')
    setBusinessImpact(finding.businessImpact ?? '')
    setOverrideSeverity('')
    setOverrideJustification('')
    setHistory([])
    setRetests([])
    setSelectedFinding(finding)
  }, [])

  // Reload drawer sub-data whenever the selected finding changes.
  useEffect(() => {
    if (!selectedFinding) return
    let cancelled = false
    Promise.all([
      guard(() => bacService.listFindingHistory(selectedFinding.id)),
      guard(() => bacService.listRetests(selectedFinding.id)),
    ])
      .then(([events, records]) => {
        if (cancelled) return
        setHistory(events)
        setRetests(records)
      })
      .catch(() => {
        if (cancelled) return
        setHistory([])
        setRetests([])
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFinding?.id])

  /** Keeps the loaded list in sync after a workflow edit. */
  const replaceLoadedFinding = useCallback(
    (updated: Finding) => {
      setFindingsData((prev) =>
        prev && prev.projectId === effectiveProjectId
          ? {
              ...prev,
              items: prev.items.map((item) =>
                item.id === updated.id ? updated : item
              ),
            }
          : prev
      )
    },
    [effectiveProjectId]
  )

  const filteredFindings = useMemo(() => {
    const term = searchTerm.trim().toLowerCase()
    return findings.filter((finding) => {
      if (statusFilter && finding.status !== statusFilter) return false
      if (!term) return true
      return (
        finding.title.toLowerCase().includes(term) ||
        finding.path.toLowerCase().includes(term) ||
        finding.method.toLowerCase().includes(term) ||
        finding.findingType.toLowerCase().includes(term) ||
        finding.resourceIdentifier.toLowerCase().includes(term)
      )
    })
  }, [findings, statusFilter, searchTerm])

  const applyStatus = async () => {
    if (!selectedFinding || !nextStatus || nextStatus === selectedFinding.status)
      return
    setWorking(true)
    try {
      const updated = await guard(() =>
        bacService.updateFindingStatus(
          selectedFinding.id,
          nextStatus,
          statusNote.trim()
        )
      )
      setSelectedFinding(updated)
      replaceLoadedFinding(updated)
      showToast(`Status updated to ${STATUS_LABELS[nextStatus]}.`)
      setNextStatus('')
      setStatusNote('')
      setReloadToken((token) => token + 1)
      const events = await guard(() =>
        bacService.listFindingHistory(selectedFinding.id)
      )
      setHistory(events)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Status update failed.',
        'error'
      )
    } finally {
      setWorking(false)
    }
  }

  const assign = async (assigneeId: string | null) => {
    if (!selectedFinding) return
    setWorking(true)
    try {
      const updated = await guard(() =>
        bacService.assignFinding(selectedFinding.id, assigneeId)
      )
      setSelectedFinding(updated)
      replaceLoadedFinding(updated)
      showToast(assigneeId ? 'Finding assigned.' : 'Assignment cleared.')
      const events = await guard(() =>
        bacService.listFindingHistory(selectedFinding.id)
      )
      setHistory(events)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Assignment failed.',
        'error'
      )
    } finally {
      setWorking(false)
    }
  }

  const addNote = async () => {
    if (!selectedFinding || !noteText.trim()) return
    setWorking(true)
    try {
      await guard(() => bacService.addFindingNote(selectedFinding.id, noteText.trim()))
      setNoteText('')
      const events = await guard(() =>
        bacService.listFindingHistory(selectedFinding.id)
      )
      setHistory(events)
      showToast('Note recorded in the workflow history.')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save note.', 'error')
    } finally {
      setWorking(false)
    }
  }

  const saveBusinessImpact = async () => {
    if (!selectedFinding) return
    setWorking(true)
    try {
      const updated = await guard(() =>
        bacService.setBusinessImpact(selectedFinding.id, businessImpact.trim())
      )
      setSelectedFinding(updated)
      replaceLoadedFinding(updated)
      showToast('Business impact saved.')
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not save business impact.',
        'error'
      )
    } finally {
      setWorking(false)
    }
  }

  const applySeverityOverride = async () => {
    if (!selectedFinding || !overrideSeverity) return
    if (overrideJustification.trim().length < 10) {
      showToast('A justification of at least 10 characters is required.', 'error')
      return
    }
    setWorking(true)
    try {
      const updated = await guard(() =>
        bacService.overrideFindingSeverity(
          selectedFinding.id,
          overrideSeverity,
          overrideJustification.trim()
        )
      )
      setSelectedFinding(updated)
      replaceLoadedFinding(updated)
      setOverrideSeverity('')
      setOverrideJustification('')
      showToast(
        `Severity override applied — machine value ${
          updated.severity ?? 'unrated'
        } preserved.`
      )
      const events = await guard(() =>
        bacService.listFindingHistory(selectedFinding.id)
      )
      setHistory(events)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Severity override failed.',
        'error'
      )
    } finally {
      setWorking(false)
    }
  }

  const triggerRetest = async () => {
    if (!selectedFinding) return
    setWorking(true)
    try {
      const record = await guard(() =>
        bacService.requestRetest(selectedFinding.id)
      )
      showToast(
        record.runId
          ? `Retest queued as run ${record.runId.slice(0, 8)}… — the worker will execute it.`
          : 'Retest queued — the worker will execute it.'
      )
      const records = await guard(() =>
        bacService.listRetests(selectedFinding.id)
      )
      setRetests(records)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not queue the retest.',
        'error'
      )
    } finally {
      setWorking(false)
    }
  }

  const decideCorrelation = async (
    candidate: CorrelationCandidate,
    decision: 'merge' | 'reject'
  ) => {
    if (!effectiveProjectId) return
    try {
      await guard(() =>
        bacService.decideCorrelation({
          projectId: effectiveProjectId,
          canonicalId: candidate.canonicalFinding.id,
          duplicateId: candidate.duplicateFinding.id,
          decision,
        })
      )
      showToast(
        decision === 'merge'
          ? 'Findings merged — both evidence sets remain attached.'
          : 'Pair rejected — the findings stay separate.'
      )
      setReloadToken((token) => token + 1)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Correlation decision failed.',
        'error'
      )
    }
  }

  const project = useMemo(
    () => projects.find((p) => p.id === projectId) ?? null,
    [projects, projectId]
  )

  if (status === 'loading') {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Findings"
          description="Authorization violations with complete paired-control evidence."
        />
        <WorkspaceLoading label="Loading findings…" />
      </div>
    )
  }

  if (status === 'error' && error) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Findings"
          description="Authorization violations with complete paired-control evidence."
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
        title="Findings"
        description="Authorization violations with complete paired-control evidence."
        badge={
          <Badge variant="slate" dot>
            {findings.length} confirmed finding{findings.length === 1 ? '' : 's'}
          </Badge>
        }
        actions={
          <div className="flex items-center gap-2">
            {projects.length > 1 && (
              <div className="w-52">
                <Select
                  label="Project"
                  aria-label="Select project for findings"
                  value={projectId}
                  onChange={(event) => persistProject(event.target.value)}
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

      {/* Duplicate candidates — computed live, merged only by review. */}
      {correlations.length > 0 && (
        <Card
          variant="titanium"
          className="border-l-4 border-l-amber-500 p-5 sm:p-6"
        >
          <div className="flex items-center gap-2">
            <GitMerge className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-foreground">
              Possible duplicates ({correlations.length})
            </h2>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Suggested by matching category and endpoint. Nothing is merged
            automatically — review each pair before deciding.
          </p>
          <ul className="mt-3 space-y-2">
            {correlations.map((candidate) => (
              <li
                key={`${candidate.canonicalFinding.id}-${candidate.duplicateFinding.id}`}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border-muted bg-muted/30 px-3 py-2.5 text-xs"
              >
                <span className="min-w-0">
                  <span className="font-medium text-foreground">
                    {candidate.canonicalFinding.title}
                  </span>
                  <span className="text-muted-foreground"> ↔ </span>
                  <span className="font-medium text-foreground">
                    {candidate.duplicateFinding.title}
                  </span>
                  <span className="ml-2 font-mono text-muted-foreground">
                    score {candidate.matchScore.toFixed(2)}
                  </span>
                </span>
                <span className="flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => decideCorrelation(candidate, 'merge')}
                  >
                    Merge
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => decideCorrelation(candidate, 'reject')}
                  >
                    Keep separate
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Search / filter toolbar */}
      <Card variant="titanium" className="p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Input
              label="Search"
              placeholder="Title, path, resource identifier…"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
            />
          </div>
          <div className="sm:w-52">
            <Select
              label="Status"
              value={statusFilter}
              onChange={(event) =>
                setStatusFilter(event.target.value as FindingStatus | '')
              }
            >
              <option value="">All statuses</option>
              {(Object.keys(STATUS_LABELS) as FindingStatus[]).map((value) => (
                <option key={value} value={value}>
                  {STATUS_LABELS[value]}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </Card>

      {filteredFindings.length === 0 ? (
        <Card variant="titanium" className="p-8 text-center sm:p-12">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-md border border-border-muted bg-muted text-muted-foreground">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </div>

          <h2 className="mt-4 text-lg font-semibold text-foreground">
            {findings.length === 0
              ? 'No confirmed findings.'
              : 'No findings match the current filters.'}
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
            {findings.length === 0
              ? 'Findings appear here only when an authorized assessment confirms a violation with paired control evidence. An empty list is not a statement that the application is secure.'
              : 'Adjust the status filter or search term to see more results.'}
          </p>

          {findings.length === 0 && (
            <div className="mt-6 flex justify-center gap-3">
              <Button
                variant="secondary"
                size="md"
                onClick={() => navigate('/test-runs')}
              >
                Open Test Runs
              </Button>
              <Button
                variant="ghost"
                size="md"
                onClick={() => navigate('/reports')}
              >
                <Search className="h-4 w-4" aria-hidden="true" />
                Reports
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
                    Finding
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Endpoint
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Severity
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Confidence
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3">
                    First detected
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredFindings.map((finding) => {
                  const severity = effectiveSeverity(finding)
                  return (
                    <tr
                      key={finding.id}
                      className="border-b border-border-muted transition-colors last:border-0 hover:bg-muted/30"
                    >
                      <td className="max-w-[22rem] px-4 py-3">
                        <button
                          type="button"
                          className="block w-full truncate text-left font-medium text-foreground hover:text-accent-emerald-text"
                          onClick={() => openFinding(finding)}
                        >
                          {finding.title}
                        </button>
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          {typeLabel[finding.findingType] ?? finding.findingType} ·{' '}
                          {finding.resourceClass} {finding.resourceIdentifier}
                          {finding.duplicateOf && ' · merged duplicate'}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-mono text-xs">
                          {finding.method} {finding.path}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="flex items-center gap-1.5">
                          <Badge variant={severityVariant(severity)}>
                            {severity}
                          </Badge>
                          {finding.severityOverride && (
                            <span
                              className="text-[10px] text-muted-foreground"
                              title={`Machine value preserved: ${finding.severity ?? 'unrated'}`}
                            >
                              overridden
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {finding.confidence}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={statusVariant(finding.status)}>
                          {STATUS_LABELS[finding.status]}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {new Date(finding.firstDetectedAt).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openFinding(finding)}
                            aria-label={`View details for ${finding.title}`}
                          >
                            <Search className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => navigate('/reports')}
                            aria-label={`Open reports for ${project?.name ?? 'project'}`}
                          >
                            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Detail drawer with the full Phase 5 workflow */}
      <Drawer
        open={selectedFinding !== null}
        title={selectedFinding?.title ?? 'Finding'}
        subtitle={
          selectedFinding
            ? `${selectedFinding.method} ${selectedFinding.path}`
            : undefined
        }
        onClose={() => setSelectedFinding(null)}
      >
        {selectedFinding && (
          <div className="flex-1 space-y-6 overflow-y-auto px-6 py-4">
            {/* Identity & status */}
            <section className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Badge variant={severityVariant(effectiveSeverity(selectedFinding))}>
                  {effectiveSeverity(selectedFinding)}
                </Badge>
                <Badge variant={statusVariant(selectedFinding.status)}>
                  {STATUS_LABELS[selectedFinding.status]}
                </Badge>
                <Badge variant="neutral">{selectedFinding.confidence}</Badge>
                <Badge variant="slate">
                  {typeLabel[selectedFinding.findingType] ??
                    selectedFinding.findingType}
                </Badge>
              </div>

              <p className="text-sm leading-relaxed text-muted-foreground">
                {selectedFinding.description}
              </p>

              <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">Expected</dt>
                  <dd className="mt-0.5 text-foreground">
                    {selectedFinding.expectedBehavior || 'unavailable'}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Observed</dt>
                  <dd className="mt-0.5 text-foreground">
                    {selectedFinding.observedBehavior || 'unavailable'}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Resource</dt>
                  <dd className="mt-0.5 font-mono text-foreground">
                    {selectedFinding.resourceClass}{' '}
                    {selectedFinding.resourceIdentifier || 'unavailable'}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">First detected</dt>
                  <dd className="mt-0.5 font-mono text-foreground">
                    {new Date(selectedFinding.firstDetectedAt).toLocaleString()}
                  </dd>
                </div>
              </dl>

              <EvidenceBlock evidence={selectedFinding.evidence} />
            </section>

            {/* Status transition */}
            <section className="space-y-2 border-t border-border-muted pt-4">
              <h3 className="text-xs font-semibold text-foreground">
                Status transition
              </h3>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-[11rem] flex-1">
                  <Select
                    aria-label="Next status"
                    value={nextStatus}
                    onChange={(event) =>
                      setNextStatus(event.target.value as FindingStatus | '')
                    }
                  >
                    <option value="">Select next status…</option>
                    {(Object.keys(STATUS_LABELS) as FindingStatus[])
                      .filter((value) => value !== selectedFinding.status)
                      .map((value) => (
                        <option key={value} value={value}>
                          {STATUS_LABELS[value]}
                        </option>
                      ))}
                  </Select>
                </div>
                <Button
                  variant="primary"
                  size="md"
                  disabled={!nextStatus || working}
                  onClick={() => void applyStatus()}
                >
                  Apply
                </Button>
              </div>
              <Textarea
                aria-label="Transition note (optional)"
                placeholder="Explanation recorded in the workflow history (optional)"
                rows={2}
                value={statusNote}
                onChange={(event) => setStatusNote(event.target.value)}
              />
              <p className="text-[11px] text-muted-foreground">
                Transitions are audited with previous status, new status, your
                account, and a timestamp. Execution evidence is never modified.
              </p>
            </section>

            {/* Assignment */}
            <section className="space-y-2 border-t border-border-muted pt-4">
              <h3 className="text-xs font-semibold text-foreground">
                Assignment
              </h3>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={working || !!selectedFinding.assignedTo}
                  onClick={() => void assign(ownerId)}
                >
                  Assign to project owner
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={working || !selectedFinding.assignedTo}
                  onClick={() => void assign(null)}
                >
                  Unassign
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {selectedFinding.assignedTo
                  ? `Assigned to ${selectedFinding.assignedTo}.`
                  : 'Unassigned.'}
              </p>
            </section>

            {/* Severity methodology & override */}
            <section className="space-y-2 border-t border-border-muted pt-4">
              <h3 className="text-xs font-semibold text-foreground">
                Severity
              </h3>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Machine classification:{' '}
                <span className="font-mono text-foreground">
                  {selectedFinding.severity ?? 'unrated'}
                </span>
                {selectedFinding.severityOverride && (
                  <>
                    {' · '}
                    override:{' '}
                    <span className="font-mono text-foreground">
                      {selectedFinding.severityOverride}
                    </span>
                    {' — '}
                    {selectedFinding.severityOverrideJustification}
                  </>
                )}
                {!selectedFinding.severityOverride && (
                  <> · no human override recorded.</>
                )}
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-[10rem]">
                  <Select
                    aria-label="Override severity"
                    value={overrideSeverity}
                    onChange={(event) => setOverrideSeverity(event.target.value)}
                  >
                    <option value="">Override severity…</option>
                    {['critical', 'high', 'medium', 'low', 'informational', 'unrated'].map(
                      (value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      )
                    )}
                  </Select>
                </div>
                <div className="min-w-[14rem] flex-1">
                  <Input
                    aria-label="Override justification"
                    placeholder="Justification (min 10 characters)"
                    value={overrideJustification}
                    onChange={(event) =>
                      setOverrideJustification(event.target.value)
                    }
                  />
                </div>
                <Button
                  variant="secondary"
                  size="md"
                  disabled={!overrideSeverity || working}
                  onClick={() => void applySeverityOverride()}
                >
                  Apply override
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Overrides never rewrite the machine-classified value; both are
                kept and the justification is recorded in history.
              </p>
            </section>

            {/* Business impact */}
            <section className="space-y-2 border-t border-border-muted pt-4">
              <h3 className="text-xs font-semibold text-foreground">
                Business impact
              </h3>
              <Textarea
                aria-label="Business impact"
                placeholder="Recorded from your organization's context — left empty when unavailable."
                rows={3}
                value={businessImpact}
                onChange={(event) => setBusinessImpact(event.target.value)}
              />
              <Button
                variant="secondary"
                size="sm"
                disabled={working}
                onClick={() => void saveBusinessImpact()}
              >
                Save impact
              </Button>
            </section>

            {/* Retest */}
            <section className="space-y-2 border-t border-border-muted pt-4">
              <h3 className="text-xs font-semibold text-foreground">
                Retest
              </h3>
              <div className="flex items-center gap-3">
                <Button
                  variant="primary"
                  size="md"
                  disabled={working}
                  onClick={() => void triggerRetest()}
                >
                  Queue retest
                </Button>
                <span className="text-[11px] text-muted-foreground">
                  Reuses the authorized engine scoped to this finding's
                  endpoint; originals are preserved.
                </span>
              </div>
              {retests.length > 0 && (
                <ul className="mt-2 space-y-1.5">
                  {retests.map((record) => (
                    <li
                      key={record.id}
                      className="flex items-center justify-between rounded-md border border-border-muted bg-muted/30 px-3 py-2 text-xs"
                    >
                      <span className="font-mono text-muted-foreground">
                        run {record.runId ? record.runId.slice(0, 8) : '—'}…
                      </span>
                      <span className="flex items-center gap-2">
                        <Badge variant={outcomeVariant(record.outcome)}>
                          {record.outcome?.replace('_', ' ') ?? 'pending'}
                        </Badge>
                        <span className="text-muted-foreground">
                          {new Date(record.createdAt).toLocaleString()}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Notes */}
            <section className="space-y-2 border-t border-border-muted pt-4">
              <h3 className="text-xs font-semibold text-foreground">
                Add note
              </h3>
              <Textarea
                aria-label="New note"
                placeholder="Context for the workflow history…"
                rows={2}
                value={noteText}
                onChange={(event) => setNoteText(event.target.value)}
              />
              <Button
                variant="secondary"
                size="sm"
                disabled={!noteText.trim() || working}
                onClick={() => void addNote()}
              >
                Record note
              </Button>
            </section>

            {/* History */}
            <section className="space-y-2 border-t border-border-muted pt-4">
              <h3 className="text-xs font-semibold text-foreground">
                Workflow history ({history.length})
              </h3>
              {history.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No workflow events yet — the first status change will start
                  the audit trail.
                </p>
              ) : (
                <ol className="space-y-2">
                  {history.map((event) => (
                    <li
                      key={event.id}
                      className="rounded-md border border-border-muted bg-muted/20 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-foreground">
                          {historyEventLabel(event)}
                        </span>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {new Date(event.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-0.5 text-muted-foreground">
                        {event.username ?? 'system'}
                        {typeof event.detail?.note === 'string' &&
                          event.detail.note && (
                            <> — {event.detail.note}</>
                          )}
                        {event.eventType === 'severity' && (
                          <>
                            {' '}
                            · machine value{' '}
                            {String(
                              event.detail?.machineSeverity ?? 'unrated'
                            )}{' '}
                            preserved
                          </>
                        )}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        )}
      </Drawer>
    </div>
  )
}

export default Findings
