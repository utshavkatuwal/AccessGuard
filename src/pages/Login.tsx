import React, { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { Eye, EyeOff, Info } from 'lucide-react'
import { Input } from '@/components/forms/Input'
import { Button } from '@/components/actions/Button'
import { useAuth } from '@/contexts/AuthContext'

const loginSchema = z.object({
  username: z.string().trim().min(1, 'Enter your username or email address'),
  password: z.string().min(1, 'Enter your password'),
})

type LoginValues = z.infer<typeof loginSchema>

const Login: React.FC = () => {
  const location = useLocation()
  const navigate = useNavigate()
  const { login } = useAuth()
  const locationState = location.state as { registered?: boolean; username?: string } | null

  const [formError, setFormError] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      username: locationState?.username ?? '',
      password: '',
    },
  })

  const onSubmit = async (values: LoginValues) => {
    setFormError(null)
    try {
      const result = await login(values)
      if (result.success) {
        navigate('/dashboard', { replace: true })
        return
      }
      setFormError(result.error || 'Invalid username or password')
    } catch {
      setFormError('Unable to sign in right now. Please try again.')
    }
  }

  return (
    <div>
      <div className="mb-7">
        <h2 className="text-[26px] font-semibold leading-tight tracking-[-0.025em] text-foreground">
          Sign in to AccessGuard
        </h2>
        <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
          Enter your workspace credentials to manage targets and authorization tests.
        </p>
      </div>

      {locationState?.registered && (
        <div
          className="mb-5 rounded-md border border-emerald-600/25 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800 dark:border-emerald-500/25 dark:bg-emerald-950/30 dark:text-emerald-300"
          role="status"
        >
          Account created in the local mock store. Sign in to continue.
        </div>
      )}

      {formError && (
        <div
          className="mb-5 rounded-md border border-red-600/25 bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:border-red-500/25 dark:bg-red-950/40 dark:text-red-300"
          role="alert"
        >
          {formError}
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <Input
          label="Username or email"
          type="text"
          placeholder="admin or name@company.com…"
          autoComplete="username"
          spellCheck={false}
          error={errors.username?.message}
          {...register('username')}
        />

        <Input
          label="Password"
          type={showPassword ? 'text' : 'password'}
          placeholder="Enter your password…"
          autoComplete="current-password"
          error={errors.password?.message}
          rightSlot={
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              className="icon-btn h-8 w-8"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          }
          {...register('password')}
        />

        <Button type="submit" size="lg" className="mt-1.5 w-full" disabled={isSubmitting}>
          {isSubmitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>

      <div className="plate mt-6 px-3.5 py-3 text-xs leading-relaxed text-muted-foreground">
        <div className="flex items-start gap-2.5">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <p>
            Development-only mock authentication — no backend session is created. Use
            username <code className="rounded bg-card px-1.5 py-0.5 font-mono text-[11px] text-foreground">admin</code>{' '}
            with any password.
          </p>
        </div>
      </div>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        Don&apos;t have an account?{' '}
        <Link
          to="/register"
          className="font-medium text-accent-emerald-text underline-offset-4 transition-colors hover:underline"
        >
          Create account
        </Link>
      </p>
    </div>
  )
}

export default Login
