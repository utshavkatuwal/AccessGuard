import React from 'react'

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      loading = false,
      className = '',
      type = 'button',
      disabled,
      children,
      ...props
    },
    ref
  ) => {
    const baseStyles =
      'inline-flex items-center justify-center gap-2 rounded-md font-medium tracking-[-0.005em] transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-emerald disabled:cursor-not-allowed disabled:opacity-50 active:translate-y-px'

    const variantStyles = {
      primary:
        'bg-accent-emerald-dark text-white shadow-[0_1px_2px_0_rgba(4,120,87,0.35)] hover:bg-accent-emerald active:bg-[#046c4e] dark:bg-[#059669] dark:hover:bg-[#10b981] dark:active:bg-[#047857] dark:text-white',
      secondary:
        'border border-border-strong bg-card text-foreground hover:bg-muted active:bg-muted',
      ghost:
        'bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground',
      danger:
        'bg-red-600 text-white shadow-[0_1px_2px_0_rgba(153,27,27,0.35)] hover:bg-red-700 active:bg-red-800',
    }

    const sizeStyles = {
      sm: 'h-8 px-3 text-[13px]',
      md: 'h-9 px-3.5 text-sm',
      lg: 'h-10 px-4 text-sm',
    }

    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        className={`${baseStyles} ${variantStyles[variant]} ${sizeStyles[size]} ${className}`}
        {...props}
      >
        {children}
      </button>
    )
  }
)

Button.displayName = 'Button'

export default Button
