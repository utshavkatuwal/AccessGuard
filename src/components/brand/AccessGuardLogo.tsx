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
 * AccessGuard mark — a precision-machined boundary plate.
 *
 * A closed perimeter represents the authorization boundary around a protected
 * resource. A single machined recess on the right edge is the only way in, and
 * an emerald access block is seated in that opening: access is possible, but
 * only through a controlled, explicit gate. Deliberately not a shield or lock.
 */
export const AccessGuardMark: React.FC<{
  size?: number
  inverted?: boolean
  className?: string
}> = ({ size = 26, inverted = false, className = '' }) => {
  const frame = inverted ? '#F9FAFB' : 'currentColor'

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
      {/* Boundary plate with a single controlled access recess */}
      <path
        d="M6 6H26V11H18V21H26V26H6Z"
        stroke={frame}
        strokeWidth="2.4"
        strokeLinejoin="miter"
        strokeLinecap="square"
      />
      {/* Authorized access block seated in the gate */}
      <rect x="20" y="13" width="5.6" height="6" rx="1" fill="#10B981" />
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
            inverted ? 'text-gray-50' : 'text-foreground'
          }`}
        >
          <span className="font-medium">Access</span>
          <span className="font-semibold">Guard</span>
        </span>
      )}
    </span>
  )
}
