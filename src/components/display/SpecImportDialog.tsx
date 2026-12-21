// src/components/display/SpecImportDialog.tsx — API specification import.
//
// Three honest phases: validate (persist-free preview), confirm (one
// transactional write), summary (exact new/updated/unchanged/skipped counts).
// The dialog never guesses: what the server reports is what is displayed.

import React, { useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, FileUp, Loader2, X } from 'lucide-react'
import { Button } from '@/components/actions/Button'
import { Badge } from '@/components/data-display/Badge'
import { useToast } from '@/components/feedback/Toast'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import * as specificationsService from '@/services/specificationsService'
import type { ImportSummary, SpecPreview } from '@/types'

/** Mirrors the server's per-specification limit so a bad file fails fast. */
const MAX_SPEC_BYTES = 2 * 1024 * 1024
const ACCEPTED_EXTENSIONS = ['.json', '.yaml', '.yml']

interface SpecImportDialogProps {
  open: boolean
  projectId: string
  onClose: () => void
  /** Called once a confirmed import has been persisted, with its counts. */
  onImported: (summary: ImportSummary) => void
}

const sectionTitle = 'text-xs font-semibold uppercase tracking-wide text-muted-foreground'

export const SpecImportDialog: React.FC<SpecImportDialogProps> = ({
  open,
  projectId,
  onClose,
  onImported,
}) => {
  const { showToast } = useToast()
  const { guard } = useWorkspace()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [mode, setMode] = useState<'file' | 'text'>('file')
  const [filename, setFilename] = useState<string | undefined>()
  const [fileText, setFileText] = useState<string | null>(null)
  const [pastedText, setPastedText] = useState('')
  const [preview, setPreview] = useState<SpecPreview | null>(null)
  const [summary, setSummary] = useState<ImportSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reset = () => {
    setMode('file')
    setFilename(undefined)
    setFileText(null)
    setPastedText('')
    setPreview(null)
    setSummary(null)
    setBusy(false)
    setError(null)
  }

  const handleClose = () => {
    if (busy) return
    reset()
    onClose()
  }

  const runValidate = async (content: string, name?: string) => {
    setBusy(true)
    setError(null)
    try {
      const result = await guard(() =>
        specificationsService.validate(projectId, content, name)
      )
      setPreview(result)
      if (!result.valid && result.errors.length === 0) {
        setError('The specification could not be parsed.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Validation failed.')
      setPreview(null)
    } finally {
      setBusy(false)
    }
  }

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    const lower = file.name.toLowerCase()
    const hasAcceptedExtension = ACCEPTED_EXTENSIONS.some((ext) =>
      lower.endsWith(ext)
    )
    if (!hasAcceptedExtension) {
      setPreview(null)
      setError('Choose a .json, .yaml, or .yml specification file.')
      return
    }
    if (file.size > MAX_SPEC_BYTES) {
      setPreview(null)
      setError('The file exceeds the 2 MB specification limit.')
      return
    }
    setMode('file')
    setFilename(file.name)
    try {
      const text = await file.text()
      setFileText(text)
      await runValidate(text, file.name)
    } catch {
      setError('The file could not be read.')
    }
  }

  const handleConfirm = async () => {
    if (!preview?.valid) return
    setBusy(true)
    setError(null)
    try {
      const result =
        mode === 'file' && fileText !== null && filename
          ? // Upload the original bytes: the server re-validates extension,
            // MIME, size, and content in the same transactional path.
            await guard(() => specificationsService.importFile(
              projectId,
              new File([fileText], filename)
            ))
          : await guard(() =>
              specificationsService.importText(projectId, pastedText, filename)
            )
      setSummary(result)
      onImported(result)
      showToast(
        `Imported ${result.totalOperations} operations — ` +
          `${result.new} new, ${result.updated} updated, ` +
          `${result.unchanged} unchanged`
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.')
    } finally {
      setBusy(false)
    }
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/60 p-4 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="spec-import-title"
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-border-muted bg-card shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border-muted px-6 py-4">
          <div>
            <h2 id="spec-import-title" className="text-base font-semibold text-foreground">
              {summary ? 'Import summary' : preview?.valid ? 'Confirm import' : 'Import API specification'}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {summary
                ? 'Persisted to this project. Endpoints absent from the file were kept.'
                : 'OpenAPI 3.0 / 3.1 or Swagger 2.0, in JSON or YAML. Parsed only — nothing is executed or fetched.'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={busy}
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
            aria-label="Close import dialog"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="overflow-y-auto px-6 py-5">
          {/* ── Summary (after a confirmed import) ─────────────────────── */}
          {summary ? (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  { label: 'New', value: summary.new },
                  { label: 'Updated', value: summary.updated },
                  { label: 'Unchanged', value: summary.unchanged },
                  { label: 'Total operations', value: summary.totalOperations },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-md border border-border-muted bg-muted/50 px-3 py-2.5"
                  >
                    <p className="text-[11px] text-muted-foreground">{stat.label}</p>
                    <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-foreground">
                      {stat.value}
                    </p>
                  </div>
                ))}
              </div>

              <p className="text-xs text-muted-foreground">
                Source file:{' '}
                <span className="font-mono text-foreground">
                  {summary.specification.originalFilename || summary.specification.specTitle}
                </span>{' '}
                ({summary.specification.specFormat} {summary.specification.specVersion})
              </p>

              {summary.skipped.length > 0 && (
                <div>
                  <h3 className={sectionTitle}>Skipped operations</h3>
                  <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                    {summary.skipped.map((skip) => (
                      <li key={`${skip.method} ${skip.path}`}>
                        <span className="font-mono text-foreground">
                          {skip.method} {skip.path}
                        </span>{' '}
                        — {skip.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {summary.warnings.length > 0 && (
                <div>
                  <h3 className={sectionTitle}>Warnings</h3>
                  <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                    {summary.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : preview?.valid ? (
            /* ── Preview ──────────────────────────────────────────────── */
            <div className="space-y-4 text-sm">
              <div className="rounded-md border border-border-muted bg-muted/50 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-foreground">
                    {preview.title || 'Untitled specification'}
                  </span>
                  <Badge variant="slate" mono>
                    {preview.specFormat} {preview.specVersion}
                  </Badge>
                  {preview.duplicateContentHash && (
                    <Badge variant="amber">Already imported</Badge>
                  )}
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="text-muted-foreground">Paths</dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {preview.pathsCount}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Operations</dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {preview.operationsCount}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Document version</dt>
                    <dd className="font-mono font-semibold text-foreground">
                      {preview.documentVersion || '—'}
                    </dd>
                  </div>
                </dl>
              </div>

              <div>
                <h3 className={sectionTitle}>Methods</h3>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {preview.methods.map((method) => (
                    <Badge key={method} variant="neutral" mono>
                      {method}
                    </Badge>
                  ))}
                </div>
              </div>

              {preview.tags.length > 0 && (
                <div>
                  <h3 className={sectionTitle}>Tags</h3>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {preview.tags.map((tag) => (
                      <Badge key={tag} variant="slate">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {preview.securitySchemes.length > 0 && (
                <div>
                  <h3 className={sectionTitle}>Authentication schemes</h3>
                  <ul className="mt-2 space-y-1 text-xs">
                    {preview.securitySchemes.map((scheme) => (
                      <li key={scheme.key} className="text-muted-foreground">
                        <span className="font-mono text-foreground">{scheme.key}</span>
                        {' — '}
                        {scheme.type}
                        {scheme.scheme ? ` (${scheme.scheme})` : ''}
                        {scheme.location
                          ? `, ${scheme.location} “${scheme.parameterName}”`
                          : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {preview.skipped.length > 0 && (
                <div>
                  <h3 className={sectionTitle}>Skipped operations</h3>
                  <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                    {preview.skipped.map((skip) => (
                      <li key={`${skip.method} ${skip.path}`}>
                        <span className="font-mono text-foreground">
                          {skip.method} {skip.path}
                        </span>{' '}
                        — {skip.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {preview.warnings.length > 0 && (
                <div className="rounded-md border border-amber-600/25 bg-amber-50 px-3.5 py-2.5 dark:border-amber-500/25 dark:bg-amber-950/40">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                    Warnings
                  </h3>
                  <ul className="mt-1.5 space-y-1 text-xs text-amber-800/90 dark:text-amber-300/90">
                    {preview.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            /* ── Source selection ─────────────────────────────────────── */
            <div className="space-y-4 text-sm">
              <div className="flex gap-2" role="tablist" aria-label="Import source">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'file'}
                  onClick={() => setMode('file')}
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                    mode === 'file'
                      ? 'border-accent-emerald-text/40 bg-accent-emerald/10 text-accent-emerald-text'
                      : 'border-border-muted text-muted-foreground hover:bg-muted'
                  }`}
                >
                  Upload file
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'text'}
                  onClick={() => {
                    setMode('text')
                    setError(null)
                  }}
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                    mode === 'text'
                      ? 'border-accent-emerald-text/40 bg-accent-emerald/10 text-accent-emerald-text'
                      : 'border-border-muted text-muted-foreground hover:bg-muted'
                  }`}
                >
                  Paste text
                </button>
              </div>

              {mode === 'file' ? (
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,.yaml,.yml,application/json,application/yaml,application/x-yaml"
                    className="sr-only"
                    aria-label="Specification file"
                    onChange={(e) => {
                      void handleFile(e.target.files?.[0])
                      e.target.value = ''
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={busy}
                    className="flex w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border-strong bg-muted/40 px-6 py-8 text-center transition-colors hover:bg-muted disabled:opacity-60"
                  >
                    {busy ? (
                      <Loader2
                        className="h-5 w-5 animate-spin text-muted-foreground"
                        aria-hidden="true"
                      />
                    ) : (
                      <FileUp className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                    )}
                    <span className="text-xs font-medium text-foreground">
                      {filename ? filename : 'Choose a specification file'}
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      .json, .yaml, or .yml — up to 2 MB
                    </span>
                  </button>
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="spec-paste"
                    className="block text-[13px] font-medium text-foreground"
                  >
                    Specification document
                  </label>
                  <textarea
                    id="spec-paste"
                    rows={8}
                    value={pastedText}
                    onChange={(e) => setPastedText(e.target.value)}
                    placeholder={'{\n  "openapi": "3.1.0",\n  "info": { … },\n  "paths": { … }\n}'}
                    spellCheck={false}
                    className="field mt-1.5 h-auto resize-y font-mono text-xs"
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    JSON or YAML, up to 2 MB.
                  </p>
                </div>
              )}

              {preview && !preview.valid && (
                <div
                  className="rounded-md border border-red-600/25 bg-red-50 px-3.5 py-2.5 dark:border-red-500/25 dark:bg-red-950/40"
                  role="alert"
                >
                  <p className="text-xs font-semibold text-red-800 dark:text-red-300">
                    This specification cannot be imported
                  </p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-red-800/90 dark:text-red-300/90">
                    {preview.errors.map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                  </ul>
                </div>
              )}

              {error && (
                <div
                  className="rounded-md border border-red-600/25 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-500/25 dark:bg-red-950/40 dark:text-red-300"
                  role="alert"
                >
                  {error}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Actions ────────────────────────────────────────────────── */}
        <div className="flex items-center justify-end gap-2 border-t border-border-muted px-6 py-4">
          {summary ? (
            <Button type="button" variant="primary" size="md" onClick={handleClose}>
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Done
            </Button>
          ) : preview?.valid ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => setPreview(null)}
                disabled={busy}
              >
                Back
              </Button>
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={handleConfirm}
                loading={busy}
                disabled={busy}
              >
                {busy
                  ? 'Importing…'
                  : `Import ${preview.operationsCount} operations`}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={handleClose}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="md"
                onClick={() => {
                  if (mode === 'file') {
                    if (fileText !== null) void runValidate(fileText, filename)
                    else setError('Choose a specification file first.')
                  } else if (pastedText.trim()) {
                    void runValidate(pastedText)
                  } else {
                    setError('Paste a specification document first.')
                  }
                }}
                loading={busy}
                disabled={busy}
              >
                {busy ? 'Validating…' : 'Validate specification'}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default SpecImportDialog
