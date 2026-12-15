import React from 'react'

interface ErrorBoundaryState {
  hasError: boolean
  error: Error | null
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode; fallback?: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode; fallback?: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('Error caught by boundary:', error, errorInfo)
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback
      }
      return (
        <div className="mx-auto max-w-lg p-8 text-center">
          <h2 className="mb-3 text-xl font-semibold text-red-600 dark:text-red-400">
            Something went wrong
          </h2>
          <pre className="overflow-auto rounded-md border border-border-muted bg-muted p-4 text-left font-mono text-xs text-foreground">
            {this.state.error?.message}
          </pre>
        </div>
      )
    }
    return this.props.children
  }
}
