import React, { useId, useState } from 'react'

interface TooltipProps {
  label: string
  disabled?: boolean
  children: React.ReactElement<{
    'aria-describedby'?: string
  }>
}

export const Tooltip: React.FC<TooltipProps> = ({
  label,
  disabled = false,
  children,
}) => {
  const [visible, setVisible] = useState(false)
  const tooltipId = useId()

  if (disabled) {
    return children
  }

  return (
    <div
      className="relative flex items-center"
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocus={() => setVisible(true)}
      onBlur={() => setVisible(false)}
    >
      {React.cloneElement(children, {
        'aria-describedby': visible ? tooltipId : undefined,
      })}
      {visible && (
        <span
          id={tooltipId}
          role="tooltip"
          className="pointer-events-none absolute left-full top-1/2 z-50 ml-2.5 -translate-y-1/2 whitespace-nowrap rounded-md border border-border-strong bg-foreground px-2.5 py-1 text-xs font-medium text-background shadow-lg"
        >
          {label}
        </span>
      )}
    </div>
  )
}
