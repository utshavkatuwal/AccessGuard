import type { LucideIcon } from 'lucide-react'
import {
  FileText,
  FolderKanban,
  Globe,
  LayoutDashboard,
  Play,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Users,
} from 'lucide-react'

export interface NavItem {
  path: string
  label: string
  section: string
  description: string
  icon: LucideIcon
  phase1State?: 'unavailable'
}

export const primaryNavigation: NavItem[] = [
  {
    path: '/dashboard',
    label: 'Dashboard',
    section: 'Overview',
    description: 'Workspace status and assessment entry points',
    icon: LayoutDashboard,
  },
  {
    path: '/projects',
    label: 'Projects',
    section: 'Workspace',
    description: 'Target applications and authorized scope boundaries',
    icon: FolderKanban,
  },
  {
    path: '/endpoints',
    label: 'Endpoints',
    section: 'Attack Surface',
    description: 'API endpoint inventory, methods, and authorization metadata',
    icon: Globe,
  },
  {
    path: '/users-roles',
    label: 'Users & Roles',
    section: 'Identities',
    description: 'Test identities and role definitions for permission checks',
    icon: Users,
  },
  {
    path: '/test-configuration',
    label: 'Test Configuration',
    section: 'Assessment',
    description: 'Target URL allowlists, path rules, and authorization policy setup',
    icon: SlidersHorizontal,
  },
  {
    path: '/test-runs',
    label: 'Test Runs',
    section: 'Execution',
    description: 'Assessment execution queue and historical run logs',
    icon: Play,
    phase1State: 'unavailable',
  },
  {
    path: '/findings',
    label: 'Findings',
    section: 'Results',
    description: 'Detected Broken Access Control, IDOR, and BOLA evidence',
    icon: ShieldAlert,
    phase1State: 'unavailable',
  },
  {
    path: '/reports',
    label: 'Reports',
    section: 'Deliverables',
    description: 'Exportable security verification reports',
    icon: FileText,
    phase1State: 'unavailable',
  },
  {
    path: '/settings',
    label: 'Settings',
    section: 'System',
    description: 'Theme preferences, workspace behavior, and product info',
    icon: Settings,
  },
]

export const getNavItemByPath = (pathname: string): NavItem => {
  return (
    primaryNavigation.find((item) => pathname === item.path || pathname.startsWith(`${item.path}/`)) ??
    primaryNavigation[0]
  )
}
