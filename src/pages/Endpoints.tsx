import React, { useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { ArrowDown, ArrowUp, Eye, Plus, Search, Trash2 } from 'lucide-react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Input } from '@/components/forms/Input'
import { Select } from '@/components/forms/Select'
import { Badge } from '@/components/data-display/Badge'
import { Drawer } from '@/components/display/Drawer'
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog'
import { useToast } from '@/components/feedback/Toast'
import { PageHeader } from '@/components/layout/PageHeader'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import type { Endpoint, HttpMethod, RiskLevel } from '@/types'

type SortKey = 'method' | 'path' | 'risk' | 'auth'
type SortDirection = 'asc' | 'desc'

const riskOrder: Record<RiskLevel, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 }

const riskBadgeVariant: Record<RiskLevel, 'emerald' | 'amber' | 'red'> = {
  LOW: 'emerald',
  MEDIUM: 'amber',
  HIGH: 'red',
}

const methodColors: Record<HttpMethod, string> = {
  GET: 'text-emerald-700 dark:text-emerald-400',
  POST: 'text-sky-700 dark:text-sky-400',
  PUT: 'text-amber-700 dark:text-amber-400',
  PATCH: 'text-amber-700 dark:text-amber-400',
  DELETE: 'text-red-700 dark:text-red-400',
}

const endpointSchema = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z
    .string()
    .trim()
    .min(1, 'Enter an endpoint path')
    .refine((val) => val.startsWith('/'), 'Path must start with "/"'),
  risk: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  auth: z.string().trim().min(1, 'Enter an authentication requirement'),
  ownershipRule: z.string().trim().max(120, 'Keep policy rule under 120 characters'),
  description: z.string().trim().max(240, 'Keep description under 240 characters'),
})

type EndpointFormValues = z.infer<typeof endpointSchema>

interface SortableHeaderProps {
  label: string
  column: SortKey
  sortKey: SortKey
  sortDirection: SortDirection
  onSort: (column: SortKey) => void
}

const SortableHeader: React.FC<SortableHeaderProps> = ({
  label,
  column,
  sortKey,
  sortDirection,
  onSort,
}) => {
  const active = sortKey === column
  return (
    <th
      scope="col"
      className="px-4 py-3 text-left text-xs font-medium text-muted-foreground"
      aria-sort={
        active ? (sortDirection === 'asc' ? 'ascending' : 'descending') : undefined
      }
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className="inline-flex items-center gap-1 font-medium transition-colors hover:text-foreground"
      >
        {label}
        {active &&
          (sortDirection === 'asc' ? (
            <ArrowUp className="h-3 w-3" aria-hidden="true" />
          ) : (
            <ArrowDown className="h-3 w-3" aria-hidden="true" />
          ))}
      </button>
    </th>
  )
}

const Endpoints: React.FC = () => {
  const { showToast } = useToast()
  const { endpoints, projects, preferences, addEndpoint, deleteEndpoint } = useWorkspace()

  const [query, setQuery] = useState('')
  const [methodFilter, setMethodFilter] = useState<'ALL' | HttpMethod>('ALL')
  const [riskFilter, setRiskFilter] = useState<'ALL' | RiskLevel>('ALL')
  const [sortKey, setSortKey] = useState<SortKey>('path')
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc')
  const [selectedEndpoint, setSelectedEndpoint] = useState<Endpoint | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<Endpoint | null>(null)

  const form = useForm<EndpointFormValues>({
    resolver: zodResolver(endpointSchema),
    defaultValues: {
      method: 'GET',
      path: '',
      risk: 'MEDIUM',
      auth: 'Bearer JWT',
      ownershipRule: '',
      description: '',
    },
  })

  const filteredAndSorted = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase()

    const filtered = endpoints.filter((endpoint) => {
      const matchesQuery =
        !normalizedQuery ||
        endpoint.path.toLowerCase().includes(normalizedQuery) ||
        endpoint.method.toLowerCase().includes(normalizedQuery) ||
        endpoint.auth.toLowerCase().includes(normalizedQuery)
      const matchesMethod = methodFilter === 'ALL' || endpoint.method === methodFilter
      const matchesRisk = riskFilter === 'ALL' || endpoint.risk === riskFilter
      return matchesQuery && matchesMethod && matchesRisk
    })

    const direction = sortDirection === 'asc' ? 1 : -1
    return [...filtered].sort((a, b) => {
      if (sortKey === 'risk') {
        return (riskOrder[a.risk] - riskOrder[b.risk]) * direction
      }
      return a[sortKey].localeCompare(b[sortKey]) * direction
    })
  }, [endpoints, query, methodFilter, riskFilter, sortKey, sortDirection])

  const hasActiveFilters =
    query.trim() !== '' || methodFilter !== 'ALL' || riskFilter !== 'ALL'

  const handleSort = (column: SortKey) => {
    if (sortKey === column) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(column)
      setSortDirection('asc')
    }
  }

  const clearFilters = () => {
    setQuery('')
    setMethodFilter('ALL')
    setRiskFilter('ALL')
  }

  const handleAddEndpoint = (values: EndpointFormValues) => {
    const created = addEndpoint({
      projectId: projects[0]?.id ?? 1,
      method: values.method,
      path: values.path,
      risk: values.risk,
      auth: values.auth,
      ownershipRule: values.ownershipRule || 'Not specified',
      description:
        values.description ||
        'Manual Phase 1 sample endpoint — not discovered by automated crawling.',
    })
    form.reset({
      method: 'GET',
      path: '',
      risk: 'MEDIUM',
      auth: 'Bearer JWT',
      ownershipRule: '',
      description: '',
    })
    showToast(`Added sample endpoint ${created.method} ${created.path}`)
  }

  const rowPad = preferences.compactTables ? 'py-2' : 'py-3'

  return (
    <div className="space-y-6">
      <PageHeader
        title="Endpoints"
        description="Sample endpoint inventory for testing search, filtering, and inspection. Endpoints shown here have not been discovered by live crawling."
        badge={
          preferences.showMockBadges ? (
            <Badge variant="mock" dot>
              Development Sample Data
            </Badge>
          ) : undefined
        }
      />

      <Card className="overflow-hidden">
        {/* Filter bar */}
        <div className="flex flex-col gap-3 border-b border-border-muted p-4 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search path, method, or authentication…"
              aria-label="Search endpoints"
              className="field pl-9"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:flex-nowrap">
            <select
              value={methodFilter}
              onChange={(e) => setMethodFilter(e.target.value as 'ALL' | HttpMethod)}
              aria-label="Filter by HTTP method"
              className="field min-w-[140px]"
            >
              <option value="ALL">All methods</option>
              <option value="GET">GET</option>
              <option value="POST">POST</option>
              <option value="PUT">PUT</option>
              <option value="PATCH">PATCH</option>
              <option value="DELETE">DELETE</option>
            </select>

            <select
              value={riskFilter}
              onChange={(e) => setRiskFilter(e.target.value as 'ALL' | RiskLevel)}
              aria-label="Filter by risk level"
              className="field min-w-[130px]"
            >
              <option value="ALL">All risks</option>
              <option value="LOW">Low</option>
              <option value="MEDIUM">Medium</option>
              <option value="HIGH">High</option>
            </select>
          </div>
        </div>

        {/* Accessible endpoint table */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-muted/60">
              <tr className="border-b border-border-muted">
                <SortableHeader
                  label="HTTP Method"
                  column="method"
                  sortKey={sortKey}
                  sortDirection={sortDirection}
                  onSort={handleSort}
                />
                <SortableHeader
                  label="Endpoint Path"
                  column="path"
                  sortKey={sortKey}
                  sortDirection={sortDirection}
                  onSort={handleSort}
                />
                <SortableHeader
                  label="Risk Level"
                  column="risk"
                  sortKey={sortKey}
                  sortDirection={sortDirection}
                  onSort={handleSort}
                />
                <SortableHeader
                  label="Authentication Status"
                  column="auth"
                  sortKey={sortKey}
                  sortDirection={sortDirection}
                  onSort={handleSort}
                />
                <th
                  scope="col"
                  className="px-4 py-3 text-right text-xs font-medium text-muted-foreground"
                >
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredAndSorted.length > 0 ? (
                filteredAndSorted.map((endpoint) => (
                  <tr
                    key={endpoint.id}
                    className="border-b border-border-muted last:border-b-0 hover:bg-muted/40"
                  >
                    <td className={`whitespace-nowrap px-4 ${rowPad}`}>
                      <span
                        className={`font-mono text-xs font-semibold ${methodColors[endpoint.method]}`}
                      >
                        {endpoint.method}
                      </span>
                    </td>
                    <td className={`px-4 ${rowPad}`}>
                      <button
                        type="button"
                        onClick={() => setSelectedEndpoint(endpoint)}
                        className="text-left font-mono text-xs text-foreground underline-offset-4 transition-colors hover:text-accent-emerald-text hover:underline"
                      >
                        {endpoint.path}
                      </button>
                    </td>
                    <td className={`whitespace-nowrap px-4 ${rowPad}`}>
                      <Badge variant={riskBadgeVariant[endpoint.risk]} mono dot>
                        {endpoint.risk}
                      </Badge>
                    </td>
                    <td className={`px-4 text-xs text-muted-foreground ${rowPad}`}>
                      <span className="inline-flex items-center gap-2">
                        <span>{endpoint.auth}</span>
                        {preferences.showMockBadges && (
                          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                            Mock
                          </span>
                        )}
                      </span>
                    </td>
                    <td className={`whitespace-nowrap px-4 text-right ${rowPad}`}>
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedEndpoint(endpoint)}
                          className="icon-btn h-8 w-8"
                          aria-label={`Inspect ${endpoint.method} ${endpoint.path}`}
                          title="View endpoint details"
                        >
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(endpoint)}
                          className="icon-btn h-8 w-8 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30 dark:hover:text-red-400"
                          aria-label={`Delete ${endpoint.method} ${endpoint.path}`}
                          title="Remove endpoint"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={5} className="px-4 py-12 text-center">
                    <p className="text-sm font-semibold text-foreground">
                      {endpoints.length === 0
                        ? 'No endpoints in workspace'
                        : 'No endpoints match these filters'}
                    </p>
                    <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
                      {endpoints.length === 0
                        ? 'Add a sample endpoint manually below. Automated discovery and API specification import are not available in Phase 1.'
                        : 'Adjust your search query or reset filters to view sample endpoints.'}
                    </p>
                    {hasActiveFilters && endpoints.length > 0 && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="mt-3"
                        onClick={clearFilters}
                      >
                        Clear filters
                      </Button>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-t border-border-muted px-4 py-2.5 text-xs text-muted-foreground">
          <span className="font-mono tabular-nums">
            Showing {filteredAndSorted.length} of {endpoints.length} sample endpoints
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="font-medium text-accent-emerald-text underline-offset-4 hover:underline"
            >
              Reset filters
            </button>
          )}
        </div>
      </Card>

      {/* Manual endpoint form */}
      <Card className="p-5 sm:p-6">
        <h2 className="text-sm font-semibold text-foreground">
          Add sample endpoint manually
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Entries are saved in local session memory only for Phase 1 UI testing.
        </p>

        <form
          onSubmit={form.handleSubmit(handleAddEndpoint)}
          className="mt-4 space-y-4"
          noValidate
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Select label="HTTP Method" {...form.register('method')}>
              <option value="GET">GET</option>
              <option value="POST">POST</option>
              <option value="PUT">PUT</option>
              <option value="PATCH">PATCH</option>
              <option value="DELETE">DELETE</option>
            </Select>

            <Input
              label="Endpoint Path"
              placeholder="/api/v1/orders/{id}…"
              spellCheck={false}
              className="font-mono text-xs"
              error={form.formState.errors.path?.message}
              {...form.register('path')}
            />

            <Select label="Sample Risk Level" {...form.register('risk')}>
              <option value="LOW">Low</option>
              <option value="MEDIUM">Medium</option>
              <option value="HIGH">High</option>
            </Select>

            <Input
              label="Authentication Status"
              placeholder="Bearer JWT…"
              error={form.formState.errors.auth?.message}
              {...form.register('auth')}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Expected Ownership / Policy Rule (optional)"
              placeholder="order.owner_id === subject.id…"
              spellCheck={false}
              className="font-mono text-xs"
              error={form.formState.errors.ownershipRule?.message}
              {...form.register('ownershipRule')}
            />
            <Input
              label="Notes (optional)"
              placeholder="Candidate for horizontal IDOR verification…"
              error={form.formState.errors.description?.message}
              {...form.register('description')}
            />
          </div>

          <Button type="submit" variant="primary" size="md">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add sample endpoint
          </Button>
        </form>
      </Card>

      {/* Endpoint Details Drawer */}
      <Drawer
        open={selectedEndpoint !== null}
        title={selectedEndpoint ? `${selectedEndpoint.method} ${selectedEndpoint.path}` : ''}
        subtitle="Sample Endpoint Specification"
        onClose={() => setSelectedEndpoint(null)}
      >
        {selectedEndpoint && (
          <div className="space-y-5 text-sm">
            <div className="rounded-md border border-border-muted bg-muted/50 px-3.5 py-2.5 text-xs text-muted-foreground">
              Development mock record — not discovered from live traffic or verified by a
              scanner run.
            </div>

            <dl className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <dt className="text-xs font-medium text-muted-foreground">HTTP Method</dt>
                  <dd
                    className={`mt-1 font-mono text-xs font-semibold ${methodColors[selectedEndpoint.method]}`}
                  >
                    {selectedEndpoint.method}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-muted-foreground">
                    Sample Risk Label
                  </dt>
                  <dd className="mt-1">
                    <Badge variant={riskBadgeVariant[selectedEndpoint.risk]} mono dot>
                      {selectedEndpoint.risk}
                    </Badge>
                  </dd>
                </div>
              </div>

              <div>
                <dt className="text-xs font-medium text-muted-foreground">Endpoint Path</dt>
                <dd className="mt-1 rounded border border-border-muted bg-muted/40 px-3 py-2 font-mono text-xs text-foreground">
                  {selectedEndpoint.path}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-medium text-muted-foreground">
                  Authentication Requirement
                </dt>
                <dd className="mt-1 text-xs text-foreground">{selectedEndpoint.auth}</dd>
              </div>

              <div>
                <dt className="text-xs font-medium text-muted-foreground">
                  Expected Authorization Rule
                </dt>
                <dd className="mt-1 rounded border border-border-muted bg-muted/40 px-3 py-2 font-mono text-xs text-foreground">
                  {selectedEndpoint.ownershipRule || 'Not specified'}
                </dd>
              </div>

              <div>
                <dt className="text-xs font-medium text-muted-foreground">Description</dt>
                <dd className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {selectedEndpoint.description}
                </dd>
              </div>
            </dl>
          </div>
        )}
      </Drawer>

      <ConfirmDialog
        open={confirmDelete !== null}
        title="Remove sample endpoint?"
        description={
          confirmDelete
            ? `Remove ${confirmDelete.method} ${confirmDelete.path} from your Phase 1 session inventory?`
            : ''
        }
        confirmLabel="Remove endpoint"
        onConfirm={() => {
          if (confirmDelete) {
            deleteEndpoint(confirmDelete.id)
            if (selectedEndpoint?.id === confirmDelete.id) setSelectedEndpoint(null)
            showToast(
              `Removed ${confirmDelete.method} ${confirmDelete.path}`,
              'info'
            )
            setConfirmDelete(null)
          }
        }}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  )
}

export default Endpoints
