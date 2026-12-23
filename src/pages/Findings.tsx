import React, { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { RefreshCw, ShieldAlert, SlidersHorizontal } from 'lucide-react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Badge } from '@/components/data-display/Badge'
import { Drawer } from '@/components/display/Drawer'
import { Select } from '@/components/forms/Select'
import { Textarea } from '@/components/forms/Textarea'
import { useToast } from '@/components/feedback/Toast'
import {
  WorkspaceErrorPlate,
  WorkspaceLoading,
} from '@/components/feedback/WorkspaceStates'
import { PageHeader } from '@/components/layout/PageHeader'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import * as bacService from '@/services/bacService'
import type { Finding, FindingStatus } from '@/types'

type DataStatus = 'loading' | 'ready' | 'error'
interface DataError {
  kind: 'network' | 'server'
  message: string
}

const severityVariant = (
  severity: string | null
): 'neutral' | 'emerald' | 'amber' | 'red' | 'slate' => {
  if (severity === 'critical' || severity === 'high') return 'red'
  if (severity === 'medium' || severity === 'low') return 'amber'
  return 'neutral'
}

const statusVariant = (
  status: FindingStatus
): 'neutral' | 'emerald' | 'amber' | 'red' | 'slate' => {
  if (status === 'open') return 'amber'
  if (status === 'confirmed') return 'red'
  if (status === 'resolved' || status === 'false_positive') return 'emerald'
  return 'slate'
}

const statusLabel: Record<FindingStatus, string> = {
  open: 'Open',
  confirmed: 'Confirmed',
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
}

const formatTimestamp = (value: string): string =>
  value ? new Date(value).toLocaleString() : '—'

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
  if (Array.isArray(comparison.sensitive_fields) &&
      (comparison.sensitive_fields as string[]).length > 0) {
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

const Findings: React.FC = () => {
  const navigate = useNavigate()
  const { showToast } = useToast()
  const { guard } = useWorkspace()

  const [status, setStatus] = useState<DataStatus>('loading')
  const [error, setError] = useState<DataError | null>(null)
  const [findings, setFindings] = useState<Finding[]>([])
  const [statusFilter, setStatusFilter] = useState<FindingStatus | ''>('')
  const [selected, setSelected] = useState<Finding | null>(null)
  const [nextStatus, setNextStatus] = useState<FindingStatus>('open')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    guard(() =>
      bacService.listFindings(statusFilter ? { status: statusFilter } : {})
    )
      .then((page) => {
        setFindings(page.items)
        setError(null)
        setStatus('ready')
      })
      .catch((err: unknown) => {
        setError({
          kind: 'server',
          message:
            err instanceof Error
              ? err.message
              : 'Could not load findings from the server.',
        })
        setStatus('error')
      })
  }, [guard, statusFilter, reloadToken])

  const openCount = useMemo(
    () => findings.filter((f) => f.status === 'open' || f.status === 'confirmed')
      .length,
    [findings]
  )

  const openDetail = (finding: Finding) => {
    setSelected(finding)
    setNextStatus(finding.status)
    setNote('')
  }

  const saveStatus = async () => {
    if (!selected) return
    if (nextStatus === selected.status && !note.trim()) {
      showToast('Pick a new status or add a triage note.', 'info')
      return
    }
    setSaving(true)
    try {
      const updated = await guard(() =>
        bacService.updateFindingStatus(selected.id, nextStatus, note.trim())
      )
      setSelected(updated)
      setNote('')
      showToast('Finding status updated — the change is recorded in the audit log.')
      setReloadToken((token) => token + 1)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not update the finding.',
        'error'
      )
    } finally {
      setSaving(false)
    }
  }

  if (status === 'loading') {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Findings"
          description="Verified Broken Access Control findings, HTTP evidence, and remediation guidance."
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
          description="Verified Broken Access Control findings, HTTP evidence, and remediation guidance."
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
        description="Verified Broken Access Control findings, HTTP evidence, and remediation guidance."
        badge={
          openCount > 0 ? (
            <Badge variant="red" dot>
              {openCount} needing triage
            </Badge>
          ) : (
            <Badge variant="slate" dot>
              No open findings
            </Badge>
          )
        }
        actions={
          <div className="flex items-center gap-2">
            <div className="w-44">
              <Select
                label="Status"
                aria-label="Filter findings by status"
                value={statusFilter}
                onChange={(event) =>
                  setStatusFilter(event.target.value as FindingStatus | '')
                }
              >
                <option value="">All statuses</option>
                {(Object.keys(statusLabel) as FindingStatus[]).map((value) => (
                  <option key={value} value={value}>
                    {statusLabel[value]}
                  </option>
                ))}
              </Select>
            </div>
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

      {findings.length === 0 ? (
        <Card variant="titanium" className="p-8 text-center sm:p-10">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-md border border-border-muted bg-muted text-muted-foreground">
            <ShieldAlert className="h-5 w-5" aria-hidden="true" />
          </div>

          <h2 className="mt-4 text-lg font-semibold text-foreground">
            {statusFilter
              ? `No findings with status “${statusLabel[statusFilter as FindingStatus]}”.`
              : 'No findings recorded.'}
          </h2>
          <p className="mx-auto mt-1.5 max-w-lg text-sm leading-relaxed text-muted-foreground">
            AccessGuard never fabricates vulnerabilities or severity ratings.
            Findings appear only after an authorization assessment confirms a
            violation with evidence beyond a status code — matched resource
            identity, exposed sensitive fields, a verified state change, or
            near-identical response to the owner&apos;s control.
          </p>

          <div className="mt-5 flex justify-center">
            <Button
              variant="secondary"
              size="md"
              onClick={() => navigate('/test-configuration')}
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              Configure Target &amp; Policy
            </Button>
          </div>
        </Card>
      ) : (
        <Card variant="titanium" className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-muted/60">
                <tr className="border-b border-border-muted text-left text-xs font-medium text-muted-foreground">
                  <th scope="col" className="px-4 py-3">
                    Severity
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Finding
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Affected Endpoint
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Last Observed
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {findings.map((finding) => (
                  <tr
                    key={finding.id}
                    className="border-b border-border-muted last:border-0"
                  >
                    <td className="px-4 py-3">
                      <Badge variant={severityVariant(finding.severity)}>
                        {finding.severity ?? 'unrated'}
                      </Badge>
                    </td>
                    <td className="max-w-[22rem] px-4 py-3">
                      <p className="font-medium text-foreground">
                        {finding.title}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {typeLabel[finding.findingType] ?? finding.findingType}
                        {' · '}
                        {finding.confidence}
                      </p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-foreground">
                      <span className="font-medium">{finding.method}</span>{' '}
                      {finding.path}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={statusVariant(finding.status)}>
                        {statusLabel[finding.status]}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {formatTimestamp(finding.lastObservedAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openDetail(finding)}
                      >
                        Review
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Finding review: evidence and audited triage */}
      <Drawer
        open={selected !== null}
        title={selected?.title ?? 'Finding'}
        subtitle={selected ? `${selected.method} ${selected.path}` : undefined}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={severityVariant(selected.severity)}>
                {selected.severity ?? 'unrated'}
              </Badge>
              <Badge variant={statusVariant(selected.status)}>
                {statusLabel[selected.status]}
              </Badge>
              <Badge variant="neutral">
                {typeLabel[selected.findingType] ?? selected.findingType}
              </Badge>
            </div>

            <p className="text-sm leading-relaxed text-foreground">
              {selected.description}
            </p>

            <div className="space-y-1.5 rounded-md border border-border-muted bg-muted/40 p-3 text-xs">
              <p className="text-muted-foreground">
                <span className="font-medium text-foreground">Expected:</span>{' '}
                {selected.expectedBehavior}
              </p>
              <p className="text-muted-foreground">
                <span className="font-medium text-foreground">Observed:</span>{' '}
                {selected.observedBehavior}
              </p>
            </div>

            <EvidenceBlock evidence={selected.evidence} />

            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold text-foreground">
                Remediation
              </h3>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {selected.remediation}
              </p>
            </div>

            <div className="space-y-3 border-t border-border-muted pt-4">
              <h3 className="text-xs font-semibold text-foreground">
                Triage (audited)
              </h3>
              <Select
                label="Status"
                value={nextStatus}
                onChange={(event) =>
                  setNextStatus(event.target.value as FindingStatus)
                }
              >
                {(Object.keys(statusLabel) as FindingStatus[]).map((value) => (
                  <option key={value} value={value}>
                    {statusLabel[value]}
                  </option>
                ))}
              </Select>
              <Textarea
                label="Triage note (optional)"
                rows={3}
                maxLength={500}
                placeholder="Why this is a false positive, accepted risk, or verified issue…"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
              <Button
                variant="primary"
                size="md"
                disabled={saving}
                onClick={() => void saveStatus()}
              >
                {saving ? 'Saving…' : 'Save Triage Decision'}
              </Button>
              <p className="text-[11px] text-muted-foreground">
                Status changes are recorded in the audit log with your note.
                Severity is set only by confirmed evidence, never by hand.
              </p>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  )
}

export default Findings
