import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  ArrowDown,
  ArrowUp,
  Eye,
  FileUp,
  Plus,
  Search,
  Trash2,
} from 'lucide-react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Input } from '@/components/forms/Input'
import { Select } from '@/components/forms/Select'
import { Badge } from '@/components/data-display/Badge'
import { Drawer } from '@/components/display/Drawer'
import { SpecImportDialog } from '@/components/display/SpecImportDialog'
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog'
import { useToast } from '@/components/feedback/Toast'
import {
  WorkspaceErrorPlate,
  WorkspaceLoading,
} from '@/components/feedback/WorkspaceStates'
import { PageHeader } from '@/components/layout/PageHeader'
import { ApiError } from '@/config/api'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import * as endpointsService from '@/services/endpointsService'
import type {
  AuthFilter,
  DiscoverySource,
  EndpointCategory,
  EndpointDetail,
  EndpointSortField,
  EndpointSummary,
  HttpMethod,
  SortOrder,
} from '@/types'

type SortKey = 'method' | 'path' | 'category'
type DataStatus = 'loading' | 'ready' | 'error'
interface DataError {
  kind: 'network' | 'server'
  message: string
}

const PAGE_SIZE = 25

const categoryLabels: Record<EndpointCategory, string> = {
  authentication: 'Authentication',
  user_management: 'User management',
  resource_management: 'Resource management',
  administrative: 'Administrative',
  file_operations: 'File operations',
  other: 'Other',
}

const methodColors: Record<HttpMethod, string> = {
  GET: 'text-emerald-700 dark:text-emerald-400',
  POST: 'text-sky-700 dark:text-sky-400',
  PUT: 'text-amber-700 dark:text-amber-400',
  PATCH: 'text-amber-700 dark:text-amber-400',
  DELETE: 'text-red-700 dark:text-red-400',
  OPTIONS: 'text-slate-600 dark:text-slate-400',
  HEAD: 'text-slate-600 dark:text-slate-400',
  TRACE: 'text-slate-600 dark:text-slate-400',
}

const categoryVariant: Record<EndpointCategory, 'emerald' | 'slate' | 'neutral' | 'amber'> = {
  authentication: 'emerald',
  user_management: 'slate',
  resource_management: 'neutral',
  administrative: 'amber',
  file_operations: 'neutral',
  other: 'neutral',
}

/** Human-readable authentication state from extracted security metadata. */
const authLabel = (security: EndpointSummary['security']): string => {
  if (security.required.length > 0) return `Required · ${security.required.join(', ')}`
  if (security.optional.length > 0) return `Optional · ${security.optional.join(', ')}`
  return 'None declared'
}

const endpointSchema = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
  path: z
    .string()
    .trim()
    .min(1, 'Enter an endpoint path')
    .refine((val) => val.startsWith('/'), 'Path must start with "/"')
    .refine((val) => !val.includes('..'), 'Path cannot contain ".."'),
  summary: z.string().trim().max(200, 'Keep the summary under 200 characters'),
  description: z.string().trim().max(4000, 'Keep notes under 4000 characters'),
})

type EndpointFormValues = z.infer<typeof endpointSchema>

interface SortableHeaderProps {
  label: string
  column: SortKey
  sortKey: EndpointSortField
  sortDirection: SortOrder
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

const toDataError = (error: unknown): DataError => {
  if (error instanceof ApiError) {
    return {
      kind: error.isNetworkError ? 'network' : 'server',
      message: error.message,
    }
  }
  return {
    kind: 'server',
    message: error instanceof Error ? error.message : 'The request failed.',
  }
}

const Endpoints: React.FC = () => {
  const { showToast } = useToast()
  const {
    status: workspaceStatus,
    error: workspaceError,
    reload: reloadWorkspace,
    projects,
    preferences,
    updatePreferences,
    guard,
    refreshEndpointCount,
  } = useWorkspace()

  const [projectId, setProjectId] = useState<string | null>(
    preferences.endpointsProjectId ?? null
  )
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [methodFilter, setMethodFilter] = useState<'ALL' | HttpMethod>('ALL')
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | EndpointCategory>('ALL')
  const [authFilter, setAuthFilter] = useState<'ALL' | AuthFilter>('ALL')
  const [sourceFilter, setSourceFilter] = useState<'ALL' | DiscoverySource>('ALL')
  const [sortKey, setSortKey] = useState<EndpointSortField>('path')
  const [sortDirection, setSortDirection] = useState<SortOrder>('asc')
  const [page, setPage] = useState(1)

  const [items, setItems] = useState<EndpointSummary[]>([])
  const [total, setTotal] = useState(0)
  const [dataError, setDataError] = useState<DataError | null>(null)
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  const [selected, setSelected] = useState<EndpointSummary | null>(null)
  const [detail, setDetail] = useState<EndpointDetail | null>(null)
  const [detailError, setDetailError] = useState<DataError | null>(null)
  const [detailLoadedKey, setDetailLoadedKey] = useState<string | null>(null)

  const [importOpen, setImportOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<EndpointSummary | null>(null)
  const [detailRetry, setDetailRetry] = useState(0)
  const requestId = useRef(0)
  const detailRequestId = useRef(0)

  // The remembered project may have been deleted — fall back to the first
  // project that still exists, and never assume an id from storage is valid.
  const activeProjectId = useMemo(() => {
    if (projectId && projects.some((project) => project.id === projectId)) {
      return projectId
    }
    return projects[0]?.id ?? null
  }, [projectId, projects])

  const selectProject = (id: string) => {
    setProjectId(id)
    setPage(1)
    updatePreferences({ endpointsProjectId: id })
  }

  // Debounce search so typing does not fire a request per keystroke.
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [query])

  // Server-side listing: pagination, search, filters, and sort all resolve
  // in one request. Status is derived from the last completed request key,
  // and stale responses are dropped by request id.
  const listKey = JSON.stringify([
    activeProjectId,
    debouncedQuery,
    methodFilter,
    categoryFilter,
    authFilter,
    sourceFilter,
    sortKey,
    sortDirection,
    page,
    reloadToken,
  ])

  useEffect(() => {
    if (workspaceStatus !== 'ready' || !activeProjectId) return
    const currentId = ++requestId.current
    guard(() =>
      endpointsService.list(activeProjectId, {
        q: debouncedQuery || undefined,
        method: methodFilter === 'ALL' ? undefined : methodFilter,
        category: categoryFilter === 'ALL' ? undefined : categoryFilter,
        auth: authFilter === 'ALL' ? undefined : authFilter,
        source: sourceFilter === 'ALL' ? undefined : sourceFilter,
        sort: sortKey,
        order: sortDirection,
        page,
        pageSize: PAGE_SIZE,
      })
    )
      .then((result) => {
        if (currentId !== requestId.current) return
        setItems(result.items)
        setTotal(result.total)
        setLoadedKey(listKey)
        setDataError(null)
      })
      .catch((err: unknown) => {
        if (currentId !== requestId.current) return
        setDataError(toDataError(err))
        setLoadedKey(listKey)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceStatus, activeProjectId, listKey, guard])

  const dataStatus: DataStatus = dataError
    ? 'error'
    : loadedKey === listKey
      ? 'ready'
      : 'loading'

  // Full detail (parameters, body, responses, security) on drawer open.
  const detailKey = selected ? `${selected.id}#${detailRetry}` : null

  useEffect(() => {
    if (!selected) return
    const currentId = ++detailRequestId.current
    guard(() => endpointsService.get(selected.id))
      .then((full) => {
        if (currentId !== detailRequestId.current) return
        setDetail(full)
        setDetailError(null)
        setDetailLoadedKey(`${selected.id}#${detailRetry}`)
      })
      .catch((err: unknown) => {
        if (currentId !== detailRequestId.current) return
        setDetailError(toDataError(err))
        setDetailLoadedKey(`${selected.id}#${detailRetry}`)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, detailRetry, guard])

  const detailStatus: DataStatus = detailError
    ? 'error'
    : detail && detailLoadedKey === detailKey
      ? 'ready'
      : 'loading'

  const reloadList = useCallback(() => {
    setDataError(null)
    setReloadToken((token) => token + 1)
  }, [])

  const hasActiveFilters =
    debouncedQuery !== '' ||
    methodFilter !== 'ALL' ||
    categoryFilter !== 'ALL' ||
    authFilter !== 'ALL' ||
    sourceFilter !== 'ALL'

  const handleSort = (column: SortKey) => {
    if (sortKey === column) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(column)
      setSortDirection('asc')
    }
    setPage(1)
  }

  const clearFilters = () => {
    setQuery('')
    setDebouncedQuery('')
    setMethodFilter('ALL')
    setCategoryFilter('ALL')
    setAuthFilter('ALL')
    setSourceFilter('ALL')
    setPage(1)
  }

  const form = useForm<EndpointFormValues>({
    resolver: zodResolver(endpointSchema),
    defaultValues: {
      method: 'GET',
      path: '',
      summary: '',
      description: '',
    },
  })

  const handleAddEndpoint = (values: EndpointFormValues) => {
    if (!activeProjectId) return
    guard(() =>
      endpointsService.create(activeProjectId, {
        method: values.method,
        path: values.path,
        summary: values.summary,
        description: values.description,
      })
    )
      .then(() => {
        form.reset({ method: 'GET', path: '', summary: '', description: '' })
        showToast(`Added endpoint ${values.method} ${values.path}`)
        reloadList()
        refreshEndpointCount().catch(() => undefined)
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.code === 'endpoint_exists') {
          showToast(
            `${values.method} ${values.path} already exists in this project.`,
            'error'
          )
        } else {
          showToast(toDataError(err).message, 'error')
        }
      })
  }

  const handleDelete = () => {
    if (!confirmDelete) return
    guard(() => endpointsService.remove(confirmDelete.id))
      .then(() => {
        showToast(`Removed ${confirmDelete.method} ${confirmDelete.path}`, 'info')
        if (selected?.id === confirmDelete.id) {
          setSelected(null)
          setDetail(null)
        }
        setConfirmDelete(null)
        reloadList()
        refreshEndpointCount().catch(() => undefined)
      })
      .catch((err: unknown) => {
        showToast(toDataError(err).message, 'error')
        setConfirmDelete(null)
      })
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1
  const rangeEnd = Math.min(page * PAGE_SIZE, total)
  const rowPad = preferences.compactTables ? 'py-2' : 'py-3'

  // Workspace-level states take precedence (the list depends on session).
  if (workspaceStatus === 'loading') {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Endpoints"
          description="Endpoint inventory with search, filtering, and inspection."
        />
        <WorkspaceLoading label="Loading endpoint inventory…" />
      </div>
    )
  }
  if (workspaceStatus === 'error' && workspaceError) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Endpoints"
          description="Endpoint inventory with search, filtering, and inspection."
        />
        <WorkspaceErrorPlate error={workspaceError} onRetry={reloadWorkspace} />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Endpoints"
        description="Endpoint inventory discovered from API specifications or recorded manually. Importing parses your specification and persists every operation — no requests are ever sent to the described targets."
        actions={
          <Button
            type="button"
            variant="primary"
            size="md"
            disabled={!activeProjectId}
            onClick={() => setImportOpen(true)}
          >
            <FileUp className="h-4 w-4" aria-hidden="true" />
            Import specification
          </Button>
        }
      />

      {projects.length === 0 ? (
        <Card className="p-6 text-center">
          <p className="text-sm font-semibold text-foreground">
            No projects have been created yet.
          </p>
          <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
            Endpoints belong to a project. Create a project first, then import
            an API specification or record endpoints manually.
          </p>
        </Card>
      ) : (
        <>
          {/* Project scope */}
          <div className="max-w-sm">
            <Select
              label="Project"
              value={activeProjectId ?? ''}
              onChange={(e) => selectProject(e.target.value)}
            >
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </Select>
          </div>

          <Card variant="titanium" className="overflow-hidden">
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
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setPage(1)
                  }}
                  placeholder="Search path, summary, or operation ID…"
                  aria-label="Search endpoints"
                  className="field pl-9"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2.5 sm:flex-nowrap">
                <select
                  value={methodFilter}
                  onChange={(e) => {
                    setMethodFilter(e.target.value as 'ALL' | HttpMethod)
                    setPage(1)
                  }}
                  aria-label="Filter by HTTP method"
                  className="field min-w-[130px]"
                >
                  <option value="ALL">All methods</option>
                  {(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as HttpMethod[]).map(
                    (method) => (
                      <option key={method} value={method}>
                        {method}
                      </option>
                    )
                  )}
                </select>

                <select
                  value={categoryFilter}
                  onChange={(e) => {
                    setCategoryFilter(e.target.value as 'ALL' | EndpointCategory)
                    setPage(1)
                  }}
                  aria-label="Filter by category"
                  className="field min-w-[150px]"
                >
                  <option value="ALL">All categories</option>
                  {(Object.keys(categoryLabels) as EndpointCategory[]).map(
                    (category) => (
                      <option key={category} value={category}>
                        {categoryLabels[category]}
                      </option>
                    )
                  )}
                </select>

                <select
                  value={authFilter}
                  onChange={(e) => {
                    setAuthFilter(e.target.value as 'ALL' | AuthFilter)
                    setPage(1)
                  }}
                  aria-label="Filter by authentication"
                  className="field min-w-[150px]"
                >
                  <option value="ALL">All authentication</option>
                  <option value="required">Auth required</option>
                  <option value="optional">Auth optional</option>
                  <option value="none">No auth declared</option>
                </select>

                <select
                  value={sourceFilter}
                  onChange={(e) => {
                    setSourceFilter(e.target.value as 'ALL' | DiscoverySource)
                    setPage(1)
                  }}
                  aria-label="Filter by discovery source"
                  className="field min-w-[150px]"
                >
                  <option value="ALL">All sources</option>
                  <option value="openapi_import">Specification import</option>
                  <option value="manual">Manual entry</option>
                </select>
              </div>
            </div>

            {/* Inventory table */}
            {dataStatus === 'loading' ? (
              <WorkspaceLoading label="Loading endpoints…" />
            ) : dataStatus === 'error' && dataError ? (
              <div className="p-4">
                <WorkspaceErrorPlate
                  error={dataError}
                  onRetry={() => reloadList()}
                />
              </div>
            ) : (
              <>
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
                          label="Category"
                          column="category"
                          sortKey={sortKey}
                          sortDirection={sortDirection}
                          onSort={handleSort}
                        />
                        <th
                          scope="col"
                          className="px-4 py-3 text-left text-xs font-medium text-muted-foreground"
                        >
                          Authentication
                        </th>
                        <th
                          scope="col"
                          className="px-4 py-3 text-left text-xs font-medium text-muted-foreground"
                        >
                          Source
                        </th>
                        <th
                          scope="col"
                          className="px-4 py-3 text-right text-xs font-medium text-muted-foreground"
                        >
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.length > 0 ? (
                        items.map((endpoint) => (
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
                                onClick={() => setSelected(endpoint)}
                                className="text-left font-mono text-xs text-foreground underline-offset-4 transition-colors hover:text-accent-emerald-text hover:underline"
                              >
                                {endpoint.path}
                              </button>
                              {endpoint.summary && (
                                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                                  {endpoint.summary}
                                </p>
                              )}
                            </td>
                            <td className={`whitespace-nowrap px-4 ${rowPad}`}>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge variant={categoryVariant[endpoint.category]}>
                                  {categoryLabels[endpoint.category]}
                                </Badge>
                                {endpoint.deprecated && (
                                  <Badge variant="amber" mono>
                                    deprecated
                                  </Badge>
                                )}
                              </div>
                            </td>
                            <td className={`px-4 text-xs text-muted-foreground ${rowPad}`}>
                              {authLabel(endpoint.security)}
                              {endpoint.security.inherited && (
                                <span className="ml-1.5 text-[10px]">(document level)</span>
                              )}
                            </td>
                            <td className={`whitespace-nowrap px-4 ${rowPad}`}>
                              <Badge
                                variant={endpoint.discoverySource === 'manual' ? 'neutral' : 'slate'}
                              >
                                {endpoint.discoverySource === 'manual'
                                  ? 'Manual'
                                  : 'Imported'}
                              </Badge>
                            </td>
                            <td className={`whitespace-nowrap px-4 text-right ${rowPad}`}>
                              <div className="inline-flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => setSelected(endpoint)}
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
                          <td colSpan={6} className="px-4 py-12 text-center">
                            <p className="text-sm font-semibold text-foreground">
                              {hasActiveFilters
                                ? 'No endpoints match these filters'
                                : 'No endpoints in this project yet.'}
                            </p>
                            <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
                              {hasActiveFilters
                                ? 'Adjust your search query or reset filters to view your endpoints.'
                                : 'Import an API specification to discover every operation, or add an endpoint manually below.'}
                            </p>
                            {hasActiveFilters && (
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

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-muted px-4 py-2.5 text-xs text-muted-foreground">
                  <span className="font-mono tabular-nums">
                    Showing {rangeStart}–{rangeEnd} of {total} endpoints
                  </span>
                  <div className="flex items-center gap-2">
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={clearFilters}
                        className="font-medium text-accent-emerald-text underline-offset-4 hover:underline"
                      >
                        Reset filters
                      </button>
                    )}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setPage((current) => Math.max(1, current - 1))}
                        disabled={page <= 1}
                        className="rounded border border-border-muted px-2 py-1 font-medium text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
                        aria-label="Previous page"
                      >
                        Previous
                      </button>
                      <span className="font-mono tabular-nums">
                        Page {page} of {totalPages}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setPage((current) => Math.min(totalPages, current + 1))
                        }
                        disabled={page >= totalPages}
                        className="rounded border border-border-muted px-2 py-1 font-medium text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
                        aria-label="Next page"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </Card>

          {/* Manual endpoint form */}
          <Card className="p-5 sm:p-6">
            <h2 className="text-sm font-semibold text-foreground">
              Add endpoint manually
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Recorded directly in this project&apos;s inventory for operations
              your specification does not describe.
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

                <Input
                  label="Summary"
                  placeholder="List orders…"
                  error={form.formState.errors.summary?.message}
                  {...form.register('summary')}
                />

                <Input
                  label="Notes (optional)"
                  placeholder="Candidate for ownership verification…"
                  error={form.formState.errors.description?.message}
                  {...form.register('description')}
                />
              </div>

              <Button type="submit" variant="primary" size="md">
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add endpoint
              </Button>
            </form>
          </Card>
        </>
      )}

      {/* Import dialog */}
      <SpecImportDialog
        open={importOpen}
        projectId={activeProjectId ?? ''}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          reloadList()
          refreshEndpointCount().catch(() => undefined)
        }}
      />

      {/* Endpoint Details Drawer */}
      <Drawer
        open={selected !== null}
        title={selected ? `${selected.method} ${selected.path}` : ''}
        subtitle="Endpoint specification"
        onClose={() => setSelected(null)}
      >
        {selected && (
          <div className="space-y-5 text-sm">
            {detailStatus === 'loading' ? (
              <WorkspaceLoading label="Loading endpoint detail…" />
            ) : detailStatus === 'error' && detailError ? (
              <WorkspaceErrorPlate
                error={detailError}
                onRetry={() => {
                  setDetailError(null)
                  setDetailRetry((token) => token + 1)
                }}
              />
            ) : detail ? (
              <>
                <div className="rounded-md border border-border-muted bg-muted/50 px-3.5 py-2.5 text-xs text-muted-foreground">
                  {detail.discoverySource === 'manual'
                    ? 'Manually recorded — not discovered from a specification document.'
                    : `Discovered by parsing ${detail.specificationId ? 'an imported specification' : 'a specification'} — metadata only, no requests were sent to this endpoint.`}
                </div>

                <dl className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">
                        HTTP Method
                      </dt>
                      <dd
                        className={`mt-1 font-mono text-xs font-semibold ${methodColors[detail.method]}`}
                      >
                        {detail.method}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">
                        Category
                      </dt>
                      <dd className="mt-1">
                        <Badge variant={categoryVariant[detail.category]}>
                          {categoryLabels[detail.category]}
                        </Badge>
                      </dd>
                    </div>
                  </div>

                  <div>
                    <dt className="text-xs font-medium text-muted-foreground">
                      Endpoint Path
                    </dt>
                    <dd className="mt-1 rounded border border-border-muted bg-muted/40 px-3 py-2 font-mono text-xs text-foreground">
                      {detail.path}
                    </dd>
                  </div>

                  {detail.operationId && (
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">
                        Operation ID
                      </dt>
                      <dd className="mt-1 font-mono text-xs text-foreground">
                        {detail.operationId}
                      </dd>
                    </div>
                  )}

                  <div>
                    <dt className="text-xs font-medium text-muted-foreground">Summary</dt>
                    <dd className="mt-1 text-xs text-foreground">
                      {detail.summary || 'Not described in the specification.'}
                    </dd>
                  </div>

                  {detail.description && (
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">
                        Description
                      </dt>
                      <dd className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {detail.description}
                      </dd>
                    </div>
                  )}

                  {detail.tags.length > 0 && (
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">Tags</dt>
                      <dd className="mt-1.5 flex flex-wrap gap-1.5">
                        {detail.tags.map((tag) => (
                          <Badge key={tag} variant="slate">
                            {tag}
                          </Badge>
                        ))}
                      </dd>
                    </div>
                  )}

                  {/* Security */}
                  <div>
                    <dt className="text-xs font-medium text-muted-foreground">
                      Security
                    </dt>
                    <dd className="mt-1.5 space-y-1.5 text-xs">
                      {detail.security.required.length === 0 &&
                      detail.security.optional.length === 0 ? (
                        <p className="text-muted-foreground">
                          No authentication declared for this operation.
                        </p>
                      ) : (
                        <>
                          {detail.security.required.map((scheme) => (
                            <div key={`req-${scheme}`} className="flex items-center gap-2">
                              <Badge variant="emerald">required</Badge>
                              <span className="font-mono text-foreground">{scheme}</span>
                            </div>
                          ))}
                          {detail.security.optional.map((scheme) => (
                            <div key={`opt-${scheme}`} className="flex items-center gap-2">
                              <Badge variant="slate">optional</Badge>
                              <span className="font-mono text-foreground">{scheme}</span>
                            </div>
                          ))}
                        </>
                      )}
                      {detail.security.inherited && (
                        <p className="text-muted-foreground">
                          Inherited from the document-level security requirement.
                        </p>
                      )}
                    </dd>
                  </div>

                  {/* Parameters */}
                  <div>
                    <dt className="text-xs font-medium text-muted-foreground">
                      Parameters ({detail.parameters.length})
                    </dt>
                    <dd className="mt-1.5">
                      {detail.parameters.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          No path, query, header, or cookie parameters declared.
                        </p>
                      ) : (
                        <ul className="space-y-2">
                          {detail.parameters.map((parameter) => (
                            <li
                              key={`${parameter.in}-${parameter.name}`}
                              className="rounded border border-border-muted bg-muted/40 px-3 py-2"
                            >
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="font-mono font-semibold text-foreground">
                                  {parameter.name}
                                </span>
                                <Badge variant="neutral" mono>
                                  {parameter.in}
                                </Badge>
                                {parameter.required && (
                                  <Badge variant="amber">required</Badge>
                                )}
                                {parameter.deprecated && (
                                  <Badge variant="amber">deprecated</Badge>
                                )}
                                {parameter.schema &&
                                  typeof parameter.schema === 'object' &&
                                  'type' in parameter.schema && (
                                    <span className="font-mono text-muted-foreground">
                                      {String(parameter.schema.type)}
                                    </span>
                                  )}
                              </div>
                              {parameter.description && (
                                <p className="mt-1 text-[11px] text-muted-foreground">
                                  {parameter.description}
                                </p>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </dd>
                  </div>

                  {/* Request body */}
                  <div>
                    <dt className="text-xs font-medium text-muted-foreground">
                      Request body
                    </dt>
                    <dd className="mt-1.5">
                      {!detail.requestBody ? (
                        <p className="text-xs text-muted-foreground">
                          This operation declares no request body.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          <p className="text-xs text-muted-foreground">
                            {detail.requestBody.required
                              ? 'Required body.'
                              : 'Optional body.'}
                          </p>
                          {Object.entries(detail.requestBody.content).map(
                            ([mediaType, schema]) => (
                              <div key={mediaType}>
                                <Badge variant="slate" mono>
                                  {mediaType}
                                </Badge>
                                <pre className="mt-1 overflow-x-auto rounded border border-border-muted bg-muted/40 px-3 py-2 text-[11px] leading-relaxed text-foreground">
                                  {JSON.stringify(schema, null, 2)}
                                </pre>
                              </div>
                            )
                          )}
                        </div>
                      )}
                    </dd>
                  </div>

                  {/* Responses */}
                  <div>
                    <dt className="text-xs font-medium text-muted-foreground">
                      Responses ({Object.keys(detail.responses).length})
                    </dt>
                    <dd className="mt-1.5 space-y-3">
                      {Object.keys(detail.responses).length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          No responses declared.
                        </p>
                      ) : (
                        Object.entries(detail.responses).map(([code, response]) => (
                          <div
                            key={code}
                            className="rounded border border-border-muted bg-muted/40 px-3 py-2"
                          >
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <Badge
                                variant={
                                  code.startsWith('2')
                                    ? 'emerald'
                                    : code.startsWith('4') ||
                                        code.startsWith('5')
                                      ? 'red'
                                      : 'slate'
                                }
                                mono
                              >
                                {code}
                              </Badge>
                              <span className="text-muted-foreground">
                                {response.description || 'No description'}
                              </span>
                            </div>
                            {response.content &&
                              Object.entries(response.content).map(
                                ([mediaType, schema]) => (
                                  <div key={mediaType} className="mt-2">
                                    <Badge variant="neutral" mono>
                                      {mediaType}
                                    </Badge>
                                    <pre className="mt-1 overflow-x-auto rounded border border-border-muted bg-card px-3 py-2 text-[11px] leading-relaxed text-foreground">
                                      {JSON.stringify(schema, null, 2)}
                                    </pre>
                                  </div>
                                )
                              )}
                          </div>
                        ))
                      )}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-xs font-medium text-muted-foreground">
                      Last updated
                    </dt>
                    <dd className="mt-1 text-xs text-muted-foreground">
                      {new Date(detail.updatedAt).toLocaleString()}
                    </dd>
                  </div>
                </dl>
              </>
            ) : null}
          </div>
        )}
      </Drawer>

      <ConfirmDialog
        open={confirmDelete !== null}
        title="Remove endpoint?"
        description={
          confirmDelete
            ? `Remove ${confirmDelete.method} ${confirmDelete.path} from this project's inventory?`
            : ''
        }
        confirmLabel="Remove endpoint"
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  )
}

export default Endpoints
