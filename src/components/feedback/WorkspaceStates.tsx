// Shared loading / error plates for API-backed workspace views.
// Loading, connection failure, and server rejection are distinct states —
// there is never a silent fallback to local records.

import React from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/actions/Button'
import type { WorkspaceError } from '@/contexts/WorkspaceContext'

export const WorkspaceLoading: React.FC<{ label?: string }> = ({
  label = 'Loading workspace…',
}) => (
  <div
    className="rounded-md border border-border-muted bg-plate px-6 py-10 text-center"
    role="status"
    aria-live="polite"
  >
    <div
      className="mx-auto h-5 w-5 animate-spin rounded-full border-2 border-border-strong border-t-accent-emerald-text"
      aria-hidden="true"
    />
    <p className="mt-3 text-xs text-muted-foreground">{label}</p>
  </div>
)

export const WorkspaceErrorPlate: React.FC<{
  error: WorkspaceError
  onRetry: () => void
}> = ({ error, onRetry }) => {
  const title =
    error.kind === 'network'
      ? 'Cannot reach the AccessGuard backend'
      : error.kind === 'unauthorized'
        ? 'Session expired'
        : 'The request could not be completed'

  return (
    <div
      className="rounded-md border border-border-muted bg-plate px-6 py-10 text-center"
      role="alert"
    >
      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-md border border-border-muted bg-muted text-muted-foreground">
        <AlertTriangle className="h-5 w-5" aria-hidden="true" />
      </div>
      <p className="mt-3 text-sm font-semibold text-foreground">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
        {error.message}
      </p>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="mt-4"
        onClick={onRetry}
      >
        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
        Try again
      </Button>
    </div>
  )
}
