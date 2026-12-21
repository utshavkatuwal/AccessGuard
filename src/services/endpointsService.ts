// src/services/endpointsService.ts — Endpoint inventory boundary (Phase 3).
//
// Every list call is server-side paginated, filtered, and sorted within one
// project; the browser never holds the full inventory. Ownership is enforced
// by the backend — a project id from the UI is a request, not a grant.

import { apiFetch } from '@/config/api'
import type {
  AuthFilter,
  DiscoverySource,
  EndpointCategory,
  EndpointDetail,
  EndpointInventorySummary,
  EndpointSortField,
  EndpointSummary,
  HttpMethod,
  Page,
  SortOrder,
} from '@/types'

export interface ListParams {
  q?: string
  method?: HttpMethod
  category?: EndpointCategory
  tag?: string
  auth?: AuthFilter
  source?: DiscoverySource
  sort?: EndpointSortField
  order?: SortOrder
  page?: number
  pageSize?: number
}

export type EndpointCreateInput = {
  method: HttpMethod
  path: string
  summary?: string
  description?: string
  tags?: string[]
  category?: EndpointCategory
}

export type EndpointUpdateInput = {
  category?: EndpointCategory
  summary?: string
  description?: string
  tags?: string[]
}

/** Project-scoped inventory page. Empty params return the default view. */
export async function list(
  projectId: string,
  params: ListParams = {}
): Promise<Page<EndpointSummary>> {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, String(value))
    }
  }
  const suffix = query.toString()
  return apiFetch<Page<EndpointSummary>>(
    `/projects/${projectId}/endpoints${suffix ? `?${suffix}` : ''}`
  )
}

/** Full detail (parameters, request body, responses, security) by id. */
export async function get(endpointId: string): Promise<EndpointDetail> {
  return apiFetch<EndpointDetail>(`/endpoints/${endpointId}`)
}

/** Manually recorded endpoint. 409 when method+path already exists. */
export async function create(
  projectId: string,
  input: EndpointCreateInput
): Promise<EndpointDetail> {
  return apiFetch<EndpointDetail>(`/projects/${projectId}/endpoints`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

/** Metadata-only edit — method and path are identity, never editable. */
export async function update(
  endpointId: string,
  input: EndpointUpdateInput
): Promise<EndpointDetail> {
  return apiFetch<EndpointDetail>(`/endpoints/${endpointId}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

export async function remove(endpointId: string): Promise<void> {
  await apiFetch<void>(`/endpoints/${endpointId}`, { method: 'DELETE' })
}

/** Real counts for the dashboard — no client-side aggregation. */
export async function summary(): Promise<EndpointInventorySummary> {
  return apiFetch<EndpointInventorySummary>('/endpoints/summary')
}
