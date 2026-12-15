import React from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { Home, FolderKanban, Globe, Settings, ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { useTheme } from '@/contexts/ThemeContext'

const navigation = [
  { path: '/dashboard', label: 'Dashboard', icon: Home },
  { path: '/projects', label: 'Projects', icon: FolderKanban },
  { path: '/endpoints', label: 'Endpoints', icon: Globe },
  { path: '/settings', label: 'Settings', icon: Settings },
]

export const Sidebar: React.FC = () => {
  const location = useLocation()
  const { themePreference } = useTheme()
  const [collapsed, setCollapsed] = useState(false)

  const isActive = (path: string) => location.pathname === path

  return (
    <aside
      className={`fixed left-0 top-16 bottom-0 z-30 border-r border-border-muted bg-card transition-all duration-200 flex flex-col ${collapsed ? 'w-16' : 'w-64'}`}
      style={{ height: 'calc(100vh - 4rem)' }}
      onMouseEnter={() => setCollapsed(false)}
      onMouseLeave={() => setCollapsed(true)}
    >
      <nav className="flex-1 p-2 space-y-1 overflow-y-auto">
        {navigation.map((item) => {
          const active = isActive(item.path)
          return (
            <NavLink
              key={item.path}
              to={item.path}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                active
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 text-emerald-300'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted'
              }`}
              aria-current={active ? 'page' : undefined}
            >
              <item.icon className="w-5 h-5 flex-shrink-0" aria-hidden="true" />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </NavLink>
          )
        })}
      </nav>

      <div className="p-2 border-t border-border-muted">
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="w-full flex items-center justify-center p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronRight className="w-5 h-5" /> : <ChevronLeft className="w-5 h-5" />}
        </button>
      </div>
    </aside>
  )
}

export default Sidebar