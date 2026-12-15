import React from 'react'

interface CardProps {
  children: React.ReactNode
  className?: string
}

export const Card: React.FC<CardProps> = ({ children, className = '' }) => {
  return (
    <div className={`bg-card rounded-lg border border-border-muted shadow-sm ${className}`}>
      {children}
    </div>
  )
}