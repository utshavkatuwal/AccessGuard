import React from 'react'

type CardVariant = 'gunmetal' | 'titanium'

interface CardProps {
  children: React.ReactNode
  className?: string
  /**
   * Material hierarchy: `gunmetal` (default) for supporting panels,
   * `titanium` for the single hero surface on a screen.
   */
  variant?: CardVariant
}

export const Card: React.FC<CardProps> = ({ children, className = '', variant = 'gunmetal' }) => {
  const variantClass = variant === 'titanium' ? 'panel-titanium' : ''
  return <div className={`panel ${variantClass} ${className}`}>{children}</div>
}

export default Card
