// src/services/projectsService.ts — Typed project CRUD against the FastAPI backend.

import { apiFetch } from '@/config/api'
import type { Project } from '@/types'

export type ProjectInput = {
  name: string
  description: string
  targetUrl: string | null
  environment: Project['environment']
  scopeSummary: string
}

type Page<T> = { items: T[]; total: number }

export async function list(): Promise<Project[]> {
  const page = await apiFetch<Page<Project>>('/projects')
  return page.items
}

export async function create(input: ProjectInput): Promise<Project> {
  return apiFetch<Project>('/projects', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function update(
  id: string,
  input: Partial<ProjectInput>
): Promise<Project> {
  return apiFetch<Project>(`/projects/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

export async function remove(id: string): Promise<void> {
  await apiFetch<void>(`/projects/${id}`, { method: 'DELETE' })
}
