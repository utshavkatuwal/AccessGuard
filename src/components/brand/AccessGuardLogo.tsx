import React from 'react'

interface AccessGuardLogoProps {
  size?: 'sm' | 'md' | 'lg'
  showWordmark?: boolean
  inverted?: boolean
  className?: string
}

const sizeMap = {
  sm: { icon: 22, text: 'text-[15px]' },
  md: { icon: 26, text: 'text-base' },
  lg: { icon: 34, text: 'text-xl' },
} as const

/**
 * AccessGuard mark — a precision-chamfered boundary plate.
 *
 * The chamfered octagon is a machined plate: four cut corners, mitered
 * joins, no soft edges. An engraved channel runs from the left interior to
 * a single emerald gate seated at its end — access crosses the boundary
 * only through one controlled, explicit opening. Deliberately not a shield
 * or lock. The inner bevel hairline is rendered only at larger sizes so the
 * silhouette stays clean at 22px.
 */
export const AccessGuardMark: React.FC<{
  size?: number
  inverted?: boolean
  className?: string
}> = ({ size = 26, inverted = false, className = '' }) => {
  const frame = inverted ? '#F2F4F6' : 'currentColor'

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {/* Chamfered plate — the authorization boundary */}
      <path
        d="M10.6 3.4H21.4L28.6 10.6V21.4L21.4 28.6H10.6L3.4 21.4V10.6Z"
        stroke={frame}
        strokeWidth="2.4"
        strokeLinejoin="miter"
        strokeLinecap="square"
      />
      {/* Engraved access channel */}
      <path
        d="M7.4 16H19.6"
        stroke={frame}
        strokeWidth="1.8"
        strokeLinecap="square"
      />
      {/* Emerald gate seated at the end of the channel */}
      <rect x="21" y="13.4" width="5.4" height="5.2" rx="1" fill="#10B981" />
      {/* Inner bevel hairline — engraved depth, large sizes only */}
      {size >= 26 && (
        <path
          d="M12.3 6.6H19.7L25.4 12.3V19.7L19.7 25.4H12.3L6.6 19.7V12.3Z"
          stroke={frame}
          strokeWidth="1"
          strokeLinejoin="miter"
          opacity="0.28"
        />
      )}
    </svg>
  )
}

export const AccessGuardLogo: React.FC<AccessGuardLogoProps> = ({
  size = 'md',
  showWordmark = true,
  inverted = false,
  className = '',
}) => {
  const dims = sizeMap[size]

  return (
    <span
      className={`inline-flex select-none items-center gap-2 ${className}`}
      translate="no"
    >
      <AccessGuardMark
        size={dims.icon}
        inverted={inverted}
        className={inverted ? 'text-white' : 'text-foreground'}
      />
      {showWordmark && (
        <span
          className={`${dims.text} tracking-[-0.03em] ${
            inverted ? 'text-slate-400' : 'text-muted-foreground'
          }`}
        >
          <span className="font-medium">Access</span>
          <span className={`font-semibold ${inverted ? 'text-white' : 'text-foreground'}`}>
            Guard
          </span>
        </span>
      )}
    </span>
  )
}
