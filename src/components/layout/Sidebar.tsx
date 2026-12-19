import React from 'react'
import { NavLink } from 'react-router-dom'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { primaryNavigation } from '@/config/navigation'
import { Tooltip } from '@/components/display/Tooltip'
import { AccessGuardLogo } from '@/components/brand/AccessGuardLogo'

interface SidebarProps {
  collapsed: boolean
  onToggleCollapse: () => void
  mobileOpen: boolean
  onCloseMobile: () => void
}

const navItemClasses = (isCollapsed: boolean, isActive: boolean) =>
  [
    'group relative flex h-9 items-center gap-3 rounded-md text-[13px] transition-[background-color,color,box-shadow] duration-150 ease-out',
    isCollapsed ? 'justify-center px-0' : 'px-3',
    isActive
      ? 'bg-[var(--nav-active)] font-medium text-foreground shadow-[var(--nav-active-ring)]'
      : 'text-muted-foreground hover:bg-[var(--nav-hover)] hover:text-foreground',
  ].join(' ')

const renderNavLinks = (
  isCollapsed: boolean,
  onItemClick?: () => void
): React.ReactNode => (
  <nav
    className="flex-1 space-y-0.5 overflow-y-auto px-2.5 py-3"
    aria-label="Main navigation"
  >
    {primaryNavigation.map((item) => {
      const Icon = item.icon
      return (
        <Tooltip key={item.path} label={item.label} disabled={!isCollapsed}>
          <NavLink
            to={item.path}
            end={item.path === '/dashboard'}
            aria-label={isCollapsed ? item.label : undefined}
            onClick={onItemClick}
            className={({ isActive }) => navItemClasses(isCollapsed, isActive)}
          >
            {({ isActive }) => (
              <>
                {isActive && (
                  <span
                    className="absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-accent-emerald"
                    aria-hidden="true"
                  />
                )}
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive
                      ? 'text-foreground'
                      : 'text-muted-foreground group-hover:text-foreground'
                  }`}
                  aria-hidden="true"
                />
                {!isCollapsed && (
                  <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                    <span className="truncate">{item.label}</span>
                    {item.phase1State === 'unavailable' && (
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full border border-border-strong"
                        title="Available once the scanner backend connects"
                        aria-hidden="true"
                      />
                    )}
                  </span>
                )}
              </>
            )}
          </NavLink>
        </Tooltip>
      )
    })}
  </nav>
)

export const Sidebar: React.FC<SidebarProps> = ({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}) => {
  return (
    <>
      {/* Desktop collapsible sidebar */}
      <aside
        className={`sticky top-14 z-30 hidden h-[calc(100vh-3.5rem)] shrink-0 flex-col border-r border-border-muted bg-surface bg-chrome seam-v transition-[width] duration-200 ease-out md:flex ${
          collapsed ? 'w-[64px]' : 'w-60'
        }`}
        aria-label="Sidebar"
      >
        {renderNavLinks(collapsed)}

        <div className="border-t border-border-muted p-2.5">
          <Tooltip label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} disabled={!collapsed}>
            <button
              type="button"
              onClick={onToggleCollapse}
              className={`flex h-9 w-full items-center rounded-md text-xs font-medium text-muted-foreground transition-[background-color,color] duration-150 ease-out hover:bg-muted hover:text-foreground ${
                collapsed ? 'justify-center px-0' : 'justify-between px-3'
              }`}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
            >
              {!collapsed && <span>Collapse</span>}
              {collapsed ? (
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </Tooltip>
        </div>
      </aside>

      {/* Mobile slide-over navigation drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex md:hidden"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) onCloseMobile()
          }}
        >
          <div
            className="fixed inset-0 bg-black/60"
            aria-hidden="true"
            onClick={onCloseMobile}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Mobile navigation"
            className="relative z-10 flex h-full w-72 max-w-[82vw] flex-col overscroll-contain border-r border-border-muted bg-surface bg-chrome seam-v shadow-[var(--shadow-overlay)]"
          >
            <div className="flex h-14 items-center justify-between border-b border-border-muted px-4">
              <AccessGuardLogo size="sm" />
              <button
                type="button"
                onClick={onCloseMobile}
                className="icon-btn h-8 w-8"
                aria-label="Close navigation menu"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {renderNavLinks(false, onCloseMobile)}
            <div className="border-t border-border-muted px-4 py-3 font-mono text-[11px] text-muted-foreground">
              Phase 1 · Frontend foundation
            </div>
          </aside>
        </div>
      )}
    </>
  )
}

export default Sidebar
