import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { Eye, EyeOff, Info } from 'lucide-react'
import { Input } from '@/components/forms/Input'
import { Button } from '@/components/actions/Button'
import { useAuth } from '@/contexts/AuthContext'
import { isBackendConfigured } from '@/config/api'

const registerSchema = z
  .object({
    username: z
      .string()
      .trim()
      .min(3, 'Username must be at least 3 characters')
      .max(32, 'Username must be 32 characters or fewer')
      .regex(/^[a-zA-Z0-9._-]+$/, 'Use letters, numbers, dots, underscores, or hyphens'),
    email: z.string().trim().email('Enter a valid email address'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    confirmPassword: z.string().min(1, 'Confirm your password'),
    acknowledge: z.boolean().refine((val) => val, {
      message: 'Confirm that you accept the workspace terms',
    }),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })

type RegisterValues = z.infer<typeof registerSchema>

const Register: React.FC = () => {
  const navigate = useNavigate()
  const { register: registerUser } = useAuth()

  // Account creation requires a configured backend; without one the form stays
  // visible but disabled and no local account store exists.
  const backendReady = isBackendConfigured()

  const [formError, setFormError] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      username: '',
      email: '',
      password: '',
      confirmPassword: '',
      acknowledge: false,
    },
  })

  const onSubmit = async (values: RegisterValues) => {
    setFormError(null)
    try {
      const result = await registerUser({
        username: values.username,
        email: values.email,
        password: values.password,
      })
      if (result.success) {
        navigate('/login', {
          replace: true,
          state: { registered: true, username: values.username.trim() },
        })
        return
      }
      setFormError(result.error || 'Unable to create account')
    } catch {
      setFormError('Unable to create account right now. Please try again.')
    }
  }

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.025em] text-foreground">
          Create your account
        </h1>
        <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
          Create an operator account for your AccessGuard workspace.
        </p>
      </div>

      {!backendReady && (
        <div
          className="plate mb-5 flex items-start gap-2.5 px-3.5 py-3 text-xs leading-relaxed text-muted-foreground"
          role="status"
        >
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <p>
            The backend is not connected to this build, so account creation is disabled.
            No accounts are stored in this browser. Registration is enabled automatically
            once the FastAPI service is configured through VITE_API_BASE_URL.
          </p>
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
        <fieldset disabled={!backendReady} className="space-y-4">
        <Input
          label="Username"
          type="text"
          placeholder="security_engineer…"
          autoComplete="username"
          spellCheck={false}
          error={errors.username?.message}
          {...register('username')}
        />

        <Input
          label="Email"
          type="email"
          placeholder="Enter your email address"
          autoComplete="email"
          spellCheck={false}
          error={errors.email?.message}
          {...register('email')}
        />

        <Input
          label="Password"
          type={showPassword ? 'text' : 'password'}
          placeholder="At least 8 characters…"
          autoComplete="new-password"
          error={errors.password?.message}
          rightSlot={
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              className="inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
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

        <Input
          label="Confirm password"
          type={showConfirmPassword ? 'text' : 'password'}
          placeholder="Re-enter your password…"
          autoComplete="new-password"
          error={errors.confirmPassword?.message}
          rightSlot={
            <button
              type="button"
              onClick={() => setShowConfirmPassword((prev) => !prev)}
              className="inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
            >
              {showConfirmPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          }
          {...register('confirmPassword')}
        />

        <div className="space-y-1.5 pt-1">
          <label
            htmlFor="acknowledge"
            className="flex cursor-pointer items-start gap-2.5 text-xs leading-5 text-muted-foreground"
          >
            <input
              type="checkbox"
              id="acknowledge"
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-border-strong accent-emerald-600"
              aria-invalid={errors.acknowledge ? 'true' : 'false'}
              {...register('acknowledge')}
            />
            <span>
              I agree to the{' '}
              <Link
                to="/terms"
                className="font-medium text-accent-emerald-text underline-offset-4 hover:underline"
              >
                workspace terms
              </Link>{' '}
              and{' '}
              <Link
                to="/cookies"
                className="font-medium text-accent-emerald-text underline-offset-4 hover:underline"
              >
                Cookie Policy
              </Link>
              .
            </span>
          </label>
          {errors.acknowledge && (
            <p className="text-xs font-medium text-red-600 dark:text-red-400" role="alert">
              {errors.acknowledge.message}
            </p>
          )}
        </div>

        <Button
          type="submit"
          size="lg"
          className="mt-2 w-full"
          disabled={isSubmitting}
        >
          {isSubmitting ? 'Creating account…' : 'Create account'}
        </Button>
        </fieldset>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already have an account?{' '}
        <Link
          to="/login"
          className="font-medium text-accent-emerald-text underline-offset-4 transition-colors hover:underline"
        >
          Sign in
        </Link>
      </p>

      <p className="mt-4 text-center text-[11px] text-muted-foreground">
        <Link to="/terms" className="transition-colors hover:text-foreground">
          Terms &amp; Conditions
        </Link>
        <span className="mx-2 text-border-strong" aria-hidden="true">
          ·
        </span>
        <Link to="/cookies" className="transition-colors hover:text-foreground">
          Cookie Policy
        </Link>
      </p>
    </div>
  )
}

export default Register
