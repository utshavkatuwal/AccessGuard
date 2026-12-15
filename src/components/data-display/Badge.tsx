import React from 'react'

type BadgeVariant =
  | 'neutral'
  | 'emerald'
  | 'amber'
  | 'red'
  | 'slate'
  | 'mock'

interface BadgeProps {
  children: React.ReactNode
  variant?: BadgeVariant
  mono?: boolean
  dot?: boolean
  className?: string
}

const variantClasses: Record<BadgeVariant, string> = {
  neutral: 'border-border-muted bg-muted text-muted-foreground',
  emerald:
    'border-emerald-600/25 bg-emerald-50 text-emerald-800 dark:border-emerald-500/25 dark:bg-emerald-950/40 dark:text-emerald-300',
  amber:
    'border-amber-600/25 bg-amber-50 text-amber-800 dark:border-amber-500/25 dark:bg-amber-950/40 dark:text-amber-300',
  red: 'border-red-600/25 bg-red-50 text-red-800 dark:border-red-500/25 dark:bg-red-950/40 dark:text-red-300',
  slate:
    'border-slate-500/25 bg-slate-100 text-slate-700 dark:border-slate-600/60 dark:bg-slate-800/60 dark:text-slate-300',
  mock: 'border-border-strong bg-card text-muted-foreground',
}

export const Badge: React.FC<BadgeProps> = ({
  children,
  variant = 'neutral',
  mono = false,
  dot = false,
  className = '',
}) => {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-medium leading-4 ${
        mono ? 'font-mono' : ''
      } ${variantClasses[variant]} ${className}`}
    >
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />}
      {children}
    </span>
  )
}

export default Badge
