// src/services/specificationsService.ts — API specification import (Phase 3).
//
// Validate returns a preview without persisting anything; only a confirmed
// import writes the specification and its endpoints in one transaction.
// Parsing happens server-side — uploaded content is never executed.

import { apiFetch } from '@/config/api'
import type { ImportSummary, Page, SpecPreview, SpecificationRecord } from '@/types'

/** Validate pasted or read specification text. Persist-free preview. */
export async function validate(
  projectId: string,
  content: string,
  filename?: string
): Promise<SpecPreview> {
  return apiFetch<SpecPreview>(`/projects/${projectId}/specifications/validate`, {
    method: 'POST',
    body: JSON.stringify({ content, filename }),
  })
}

/** Confirm an import from pasted text. Transactional on the server. */
export async function importText(
  projectId: string,
  content: string,
  filename?: string
): Promise<ImportSummary> {
  return apiFetch<ImportSummary>(`/projects/${projectId}/specifications/text`, {
    method: 'POST',
    body: JSON.stringify({ content, filename }),
  })
}

/** Confirm an import by uploading the original file (multipart). */
export async function importFile(
  projectId: string,
  file: File
): Promise<ImportSummary> {
  const form = new FormData()
  form.append('file', file)
  return apiFetch<ImportSummary>(`/projects/${projectId}/specifications`, {
    method: 'POST',
    body: form,
  })
}

/** Import history for one project, newest first, with endpoint counts. */
export async function list(projectId: string): Promise<Page<SpecificationRecord>> {
  return apiFetch<Page<SpecificationRecord>>(
    `/projects/${projectId}/specifications`
  )
}

/** Remove a specification record. Discovered endpoints survive (SET NULL). */
export async function remove(specificationId: string): Promise<void> {
  await apiFetch<void>(`/specifications/${specificationId}`, {
    method: 'DELETE',
  })
}
