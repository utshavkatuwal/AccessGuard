import React, { lazy } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { AuthProvider } from '@/contexts/AuthContext'
import { WorkspaceProvider } from '@/contexts/WorkspaceContext'
import { ToastProvider } from '@/components/feedback/Toast'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { AuthLayout } from '@/components/layout/AuthLayout'
import { AppLayout } from '@/components/layout/AppLayout'
import Login from '@/pages/Login'
import Register from '@/pages/Register'
import Terms from '@/pages/Terms'
import Cookies from '@/pages/Cookies'

const Dashboard = lazy(() => import('@/pages/Dashboard'))
const Projects = lazy(() => import('@/pages/Projects'))
const Endpoints = lazy(() => import('@/pages/Endpoints'))
const UsersRoles = lazy(() => import('@/pages/UsersRoles'))
const TestConfiguration = lazy(() => import('@/pages/TestConfiguration'))
const TestRuns = lazy(() => import('@/pages/TestRuns'))
const Findings = lazy(() => import('@/pages/Findings'))
const Reports = lazy(() => import('@/pages/Reports'))
const Settings = lazy(() => import('@/pages/Settings'))

export const AppRoutes: React.FC = () => (
  <Routes>
    {/* Auth routes - split-screen layout */}
    <Route element={<AuthLayout />}>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
    </Route>

    {/* Public legal routes — readable signed-in or signed-out */}
    <Route path="/terms" element={<Terms />} />
    <Route path="/cookies" element={<Cookies />} />

    {/* Authenticated app routes - sidebar/header shell */}
    <Route element={<AppLayout />}>
      <Route path="/dashboard" element={<Dashboard />} />
      <Route path="/projects" element={<Projects />} />
      <Route path="/endpoints" element={<Endpoints />} />
      <Route path="/users-roles" element={<UsersRoles />} />
      <Route path="/test-configuration" element={<TestConfiguration />} />
      <Route path="/test-runs" element={<TestRuns />} />
      <Route path="/findings" element={<Findings />} />
      <Route path="/reports" element={<Reports />} />
      <Route path="/settings" element={<Settings />} />
      <Route path="/" element={<Navigate to="/dashboard" replace />} />
    </Route>

    <Route path="*" element={<Navigate to="/dashboard" replace />} />
  </Routes>
)

const App: React.FC = () => {
  return (
    <ThemeProvider>
      <AuthProvider>
        <WorkspaceProvider>
          <ToastProvider>
            <BrowserRouter>
              <ErrorBoundary>
                <AppRoutes />
              </ErrorBoundary>
            </BrowserRouter>
          </ToastProvider>
        </WorkspaceProvider>
      </AuthProvider>
    </ThemeProvider>
  )
}

export default App
