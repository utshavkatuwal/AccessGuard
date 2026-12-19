import React from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { Play, Save, ShieldAlert } from 'lucide-react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Input } from '@/components/forms/Input'
import { Select } from '@/components/forms/Select'
import { Textarea } from '@/components/forms/Textarea'
import { Badge } from '@/components/data-display/Badge'
import { PageHeader } from '@/components/layout/PageHeader'
import { useToast } from '@/components/feedback/Toast'
import {
  WorkspaceErrorPlate,
  WorkspaceLoading,
} from '@/components/feedback/WorkspaceStates'
import { useWorkspace } from '@/contexts/WorkspaceContext'

const testConfigSchema = z.object({
  projectId: z.string(),
  authorizedTargetUrl: z
    .string()
    .trim()
    .min(1, 'Enter an authorized target URL')
    .refine(
      (val) => /^https?:\/\/.+/i.test(val),
      'URL must start with http:// or https://'
    ),
  targetScope: z.enum(['Strict Host', 'Path Prefix', 'Explicit Allowlist']),
  allowedPaths: z.string().trim().min(1, 'Specify at least one allowed path pattern'),
  excludedPaths: z.string().trim(),
  selectedIdentityIds: z
    .array(z.string())
    .min(1, 'Select at least one test identity'),
  selectedRoleIds: z.array(z.string()).min(1, 'Select at least one role'),
  policyMode: z.enum([
    'Owner & Role Matrix',
    'IDOR / BOLA Focus',
    'Vertical Escalation',
  ]),
  requireExplicitConfirmation: z.boolean().refine((val) => val, {
    message: 'Confirm explicit authorization ownership before saving target config',
  }),
})

type TestConfigFormValues = z.infer<typeof testConfigSchema>

const TestConfiguration: React.FC = () => {
  const { showToast } = useToast()
  const {
    projects,
    identities,
    roles,
    testConfig,
    updateTestConfig,
    saveTargetConfig,
    status,
    error,
    reload,
  } = useWorkspace()

  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<TestConfigFormValues>({
    resolver: zodResolver(testConfigSchema),
    defaultValues: {
      projectId: testConfig.projectId ?? '',
      authorizedTargetUrl: testConfig.authorizedTargetUrl,
      targetScope: testConfig.targetScope,
      allowedPaths: testConfig.allowedPaths,
      excludedPaths: testConfig.excludedPaths,
      selectedIdentityIds: testConfig.selectedIdentityIds,
      selectedRoleIds: testConfig.selectedRoleIds,
      policyMode: testConfig.policyMode,
      requireExplicitConfirmation: testConfig.requireExplicitConfirmation,
    },
  })

  // Identity/role pickers follow the selected project.
  const selectedProjectId = useWatch({ control, name: 'projectId' })
  const scopedIdentities = selectedProjectId
    ? identities.filter((identity) => identity.projectId === selectedProjectId)
    : identities
  const scopedRoles = selectedProjectId
    ? roles.filter((role) => role.projectId === selectedProjectId)
    : roles

  const onSubmit = async (values: TestConfigFormValues) => {
    // Policy selections belong to the future test-run record and stay in this
    // browser; the target scope persists to the project's target config.
    updateTestConfig({
      projectId: values.projectId || null,
      authorizedTargetUrl: values.authorizedTargetUrl,
      targetScope: values.targetScope,
      allowedPaths: values.allowedPaths,
      excludedPaths: values.excludedPaths,
      selectedIdentityIds: values.selectedIdentityIds,
      selectedRoleIds: values.selectedRoleIds,
      policyMode: values.policyMode,
      requireExplicitConfirmation: values.requireExplicitConfirmation,
      updatedAt: new Date().toISOString(),
    })

    if (!values.projectId) {
      showToast(
        'Policy selections saved locally — select a project to store the target configuration.',
        'info'
      )
      return
    }

    try {
      const project = projects.find((p) => p.id === values.projectId)
      await saveTargetConfig(values.projectId, {
        targetName: project ? `${project.name} target` : 'Target',
        baseUrl: values.authorizedTargetUrl,
        targetScope: values.targetScope,
        allowedPaths: values.allowedPaths,
        excludedPaths: values.excludedPaths,
      })
      showToast('Target configuration saved to your account')
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Could not save the target configuration.',
        'error'
      )
    }
  }

  if (status === 'loading') {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Test Configuration"
          description="Define authorized target allowlists, path exclusions, and authorization policy inputs for future security runs."
        />
        <WorkspaceLoading label="Loading configuration…" />
      </div>
    )
  }

  if (status === 'error' && error) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Test Configuration"
          description="Define authorized target allowlists, path exclusions, and authorization policy inputs for future security runs."
        />
        <WorkspaceErrorPlate error={error} onRetry={reload} />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Test Configuration"
        description="Define authorized target allowlists, path exclusions, and authorization policy inputs for future security runs."
        badge={
          <Badge variant="slate" dot>
            Execution not connected
          </Badge>
        }
      />

      <div className="rounded-md border border-amber-600/30 bg-amber-50/70 px-4 py-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-200">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            Configuration foundation only — AccessGuard does not send outbound requests,
            crawl endpoints, or run active security tests in this build. Test execution
            arrives with the future scanner service. Only configure systems you own or
            have explicit written permission to assess.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Target & Scope Configuration */}
          <Card variant="titanium" className="space-y-4 p-5 sm:p-6 lg:col-span-7">
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Target &amp; Scope Boundaries
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Explicitly bind the assessment to a single authorized target host and
                allowed route boundaries.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Select label="Workspace Project" {...register('projectId')}>
                <option value="">Unassigned</option>
                {projects.map((project) => (
                  <option key={project.id} value={String(project.id)}>
                    {project.name}
                  </option>
                ))}
              </Select>

              <Select label="Scope Enforcement" {...register('targetScope')}>
                <option value="Strict Host">Strict Host</option>
                <option value="Path Prefix">Path Prefix</option>
                <option value="Explicit Allowlist">Explicit Allowlist</option>
              </Select>
            </div>

            <Input
              label="Authorized Target URL"
              type="url"
              placeholder="https://sandbox-api.example.invalid…"
              spellCheck={false}
              className="font-mono text-xs"
              hint="Future scanner workers will enforce strict SSRF and host allowlist checks on this origin."
              error={errors.authorizedTargetUrl?.message}
              {...register('authorizedTargetUrl')}
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Textarea
                label="Allowed Paths (one per line)"
                rows={4}
                spellCheck={false}
                className="font-mono text-xs"
                error={errors.allowedPaths?.message}
                {...register('allowedPaths')}
              />

              <Textarea
                label="Excluded Paths (one per line)"
                rows={4}
                spellCheck={false}
                className="font-mono text-xs"
                error={errors.excludedPaths?.message}
                {...register('excludedPaths')}
              />
            </div>
          </Card>

          {/* Policy, Identities & Roles */}
          <Card className="space-y-5 p-5 sm:p-6 lg:col-span-5">
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Authorization Policy &amp; Subjects
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Select which test identities and roles will be evaluated against the target
                endpoints.
              </p>
            </div>

            <Select label="Authorization Policy Mode" {...register('policyMode')}>
              <option value="Owner & Role Matrix">Owner &amp; Role Matrix</option>
              <option value="IDOR / BOLA Focus">IDOR / BOLA Focus</option>
              <option value="Vertical Escalation">Vertical Escalation</option>
            </Select>

            <div className="space-y-2">
              <p className="text-[13px] font-medium text-foreground">Test Identities</p>
              <Controller
                name="selectedIdentityIds"
                control={control}
                render={({ field }) => (
                  <div className="space-y-2 rounded-md border border-border-muted bg-background/40 p-3">
                    {scopedIdentities.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        {selectedProjectId
                          ? 'No test identities in this project yet. Add them under Users & Roles.'
                          : 'No test identities available. Add identities under Users & Roles.'}
                      </p>
                    ) : (
                      scopedIdentities.map((identity) => {
                        const checked = field.value.includes(identity.id)
                        return (
                          <label
                            key={identity.id}
                            className="flex cursor-pointer items-center justify-between gap-2 text-xs"
                          >
                            <span className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    field.onChange([...field.value, identity.id])
                                  } else {
                                    field.onChange(
                                      field.value.filter((id) => id !== identity.id)
                                    )
                                  }
                                }}
                                className="h-4 w-4 rounded border-border-strong accent-emerald-600"
                              />
                              <span className="font-medium text-foreground">
                                {identity.name}
                              </span>
                            </span>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {identity.subjectIdentifier}
                            </span>
                          </label>
                        )
                      })
                    )}
                  </div>
                )}
              />
              {errors.selectedIdentityIds && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400" role="alert">
                  {errors.selectedIdentityIds.message}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-[13px] font-medium text-foreground">Role Selection</p>
              <Controller
                name="selectedRoleIds"
                control={control}
                render={({ field }) => (
                  <div className="space-y-2 rounded-md border border-border-muted bg-background/40 p-3">
                    {scopedRoles.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        {selectedProjectId
                          ? 'No roles in this project yet — they are seeded when a project is created.'
                          : 'Select a project to see its roles.'}
                      </p>
                    ) : (
                      scopedRoles.map((role) => {
                      const checked = field.value.includes(role.id)
                      return (
                        <label
                          key={role.id}
                          className="flex cursor-pointer items-center justify-between gap-2 text-xs"
                        >
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  field.onChange([...field.value, role.id])
                                } else {
                                  field.onChange(
                                    field.value.filter((id) => id !== role.id)
                                  )
                                }
                              }}
                              className="h-4 w-4 rounded border-border-strong accent-emerald-600"
                            />
                            <span className="font-medium text-foreground">{role.name}</span>
                          </span>
                          <span className="text-[11px] text-muted-foreground">
                            {role.privilegeLevel}
                          </span>
                        </label>
                      )
                    }))}
                  </div>
                )}
              />
              {errors.selectedRoleIds && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400" role="alert">
                  {errors.selectedRoleIds.message}
                </p>
              )}
            </div>

            <div className="space-y-1.5 border-t border-border-muted pt-3">
              <label
                htmlFor="requireExplicitConfirmation"
                className="flex cursor-pointer items-start gap-2.5 text-xs leading-5 text-muted-foreground"
              >
                <input
                  type="checkbox"
                  id="requireExplicitConfirmation"
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-border-strong accent-emerald-600"
                  {...register('requireExplicitConfirmation')}
                />
                <span>
                  I confirm I own or have explicit authorization to test the configured
                  target URL and scope.
                </span>
              </label>
              {errors.requireExplicitConfirmation && (
                <p className="text-xs font-medium text-red-600 dark:text-red-400" role="alert">
                  {errors.requireExplicitConfirmation.message}
                </p>
              )}
            </div>
          </Card>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-muted bg-card px-5 py-4">
          <p className="text-xs text-muted-foreground">
            Target scope and paths save to your account when a project is
            selected. Policy selections stay in this browser until test runs
            ship.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled
              title="Security test execution ships with the scanner service"
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              Run Assessment (coming soon)
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={isSubmitting}
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {isSubmitting ? 'Saving…' : 'Save Configuration'}
            </Button>
          </div>
        </div>
      </form>
    </div>
  )
}

export default TestConfiguration
