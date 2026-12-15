import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Link } from 'react-router-dom'
import { Input } from '@/components/forms/Input'
import { Button } from '@/components/actions/Button'
import { mockLogin as login } from '@/mock/auth'
import { Eye, EyeOff, Shield } from 'lucide-react'

const Login: React.FC = () => {
  const [credentials, setCredentials] = useState({ username: '', password: '' })
  const [error, setError] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe] = useState(false)
  const navigate = useNavigate()

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value, type } = e.target
    if (type === 'checkbox') {
      setRememberMe(e.target.checked)
    } else {
      setCredentials({ ...credentials, [name]: value })
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    const result = await login(credentials)

    if (result.success && result.user) {
      if (rememberMe) {
        localStorage.setItem('accessguard_remember', 'true')
      }
      navigate('/dashboard', { replace: true })
    } else {
      setError(result.error || 'Invalid credentials')
    }
  }

  return (
    <div className="w-full max-w-md mx-auto">
      <div className="text-center mb-10">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-xl bg-emerald-100 dark:bg-emerald-900/30 mb-6">
          <Shield className="w-8 h-8 text-emerald-600 dark:text-emerald-400" />
        </div>
        <h1 className="text-3xl font-semibold text-foreground mb-2">AccessGuard</h1>
        <p className="text-muted-foreground text-sm">
          API security testing platform
        </p>
      </div>

      <div className="bg-card rounded-xl border border-border-muted p-8 shadow-sm">
        {error && (
          <div className="mb-6 p-4 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <Input
            label="Username or email"
            type="text"
            name="username"
            placeholder="Enter your username or email"
            value={credentials.username}
            onChange={handleChange}
            required
            autoComplete="username"
          />

          <div className="relative">
            <Input
              label="Password"
              type={showPassword ? 'text' : 'password'}
              name="password"
              placeholder="Enter your password"
              value={credentials.password}
              onChange={handleChange}
              required
              autoComplete="current-password"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute right-3 top-[38px] text-muted-foreground hover:text-foreground transition-colors"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
            </button>
          </div>

          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="w-4 h-4 rounded border-border-muted text-emerald-600 focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2"
              />
              <span className="text-sm text-muted-foreground">Remember me</span>
            </label>
            <Link
              to="#"
              className="text-sm text-emerald-600 hover:text-emerald-500 font-medium"
            >
              Forgot password?
            </Link>
          </div>

          <Button type="submit" className="w-full py-3" size="lg">
            Sign in
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-muted-foreground">
          Don't have an account?{' '}
          <Link to="/register" className="text-emerald-600 hover:text-emerald-500 font-medium">
            Create one
          </Link>
        </p>
      </div>

      <p className="mt-6 text-center text-xs text-muted-foreground">
        Demo: <code className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">admin</code> / any password
      </p>
    </div>
  )
}

export default Login