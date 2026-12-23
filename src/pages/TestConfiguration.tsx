import React, { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { KeyRound, Play, Plus, Save, ShieldAlert, Trash2 } from 'lucide-react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Input } from '@/components/forms/Input'
import { Select } from '@/components/forms/Select'
import { Textarea } from '@/components/forms/Textarea'
import { Badge } from '@/components/data-display/Badge'
import { Drawer } from '@/components/display/Drawer'
import { PageHeader } from '@/components/layout/PageHeader'
import { useToast } from '@/components/feedback/Toast'
import {
  WorkspaceErrorPlate,
  WorkspaceLoading,
} from '@/components/feedback/WorkspaceStates'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import * as bacService from '@/services/bacService'
import * as endpointsService from '@/services/endpointsService'
import * as targetsService from '@/services/targetsService'
import type {
  CredentialAuthType,
  CredentialInput,
  CredentialStatus,
  EndpointSummary,
} from '@/types'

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
  selectedEndpointIds: z
    .array(z.string())
    .min(1, 'Select at least one endpoint to test'),
  policyMode: z.enum([
    'Owner & Role Matrix',
    'IDOR / BOLA Focus',
    'Vertical Escalation',
  ]),
  modificationTesting: z.boolean(),
  localTargetApproval: z.boolean(),
  requireExplicitConfirmation: z.boolean().refine((val) => val, {
    message: 'Confirm explicit authorization ownership before saving target config',
  }),
})

type TestConfigFormValues = z.infer<typeof testConfigSchema>

/** True for loopback / intranet hosts: those need the two-layer approval. */
const isLocalHost = (url: string): boolean => {
  try {
    const host = new URL(url).hostname.toLowerCase()
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      // Single-label names (e.g. compose service names) are intranet hosts.
      !host.includes('.')
    )
  } catch {
    return false
  }
}

interface CredentialDrawerState {
  identityId: string
  identityName: string
}

const TestConfiguration: React.FC = () => {
  const navigate = useNavigate()
  const { showToast } = useToast()
  const {
    projects,
    identities,
    roles,
    testConfig,
    updateTestConfig,
    status,
    error,
    reload,
    guard,
  } = useWorkspace()

  const [endpoints, setEndpoints] = useState<EndpointSummary[] | null>(null)
  const [endpointsProjectId, setEndpointsProjectId] = useState<string | null>(null)
  const [credentialStatuses, setCredentialStatuses] = useState<
    Record<string, CredentialStatus | null>
  >({})
  const [credentialDrawer, setCredentialDrawer] =
    useState<CredentialDrawerState | null>(null)
  const [credAuthType, setCredAuthType] = useState<CredentialAuthType>('bearer')
  const [credToken, setCredToken] = useState('')
  const [credName, setCredName] = useState('')
  const [credValue, setCredValue] = useState('')
  const [credUsername, setCredUsername] = useState('')
  const [credPassword, setCredPassword] = useState('')
  const [credSaving, setCredSaving] = useState(false)
  const [running, setRunning] = useState(false)

  // ── Resource ownership & expected authorization rules ─────────────────
  const [ownership, setOwnership] = useState<
    bacService.OwnershipRecord[] | null
  >(null)
  const [ownershipProjectId, setOwnershipProjectId] = useState<string | null>(
    null
  )
  const [policies, setPolicies] = useState<
    bacService.AuthorizationPolicy[] | null
  >(null)
  const [policiesProjectId, setPoliciesProjectId] = useState<string | null>(null)
  const [ownClass, setOwnClass] = useState('')
  const [ownIdentifier, setOwnIdentifier] = useState('')
  const [ownOwner, setOwnOwner] = useState('')
  const [ownParam, setOwnParam] = useState('')
  const [ownModify, setOwnModify] = useState(false)
  const [ownSaving, setOwnSaving] = useState(false)
  const [ruleKind, setRuleKind] = useState<bacService.RuleKind>('object_access')
  const [ruleEffect, setRuleEffect] = useState<'allow' | 'deny'>('allow')
  const [ruleRole, setRuleRole] = useState('')
  const [ruleMethod, setRuleMethod] = useState('GET')
  const [rulePath, setRulePath] = useState('')
  const [ruleResourceClass, setRuleResourceClass] = useState('')
  const [ruleSaving, setRuleSaving] = useState(false)

  const {
    register,
    control,
    handleSubmit,
    getValues,
    setValue,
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
      selectedEndpointIds: testConfig.selectedEndpointIds,
      policyMode: testConfig.policyMode,
      modificationTesting: false,
      localTargetApproval: false,
      requireExplicitConfirmation: testConfig.requireExplicitConfirmation,
    },
  })

  // Identity/role pickers follow the selected project.
  const selectedProjectId = useWatch({ control, name: 'projectId' })
  const watchedTargetUrl = useWatch({ control, name: 'authorizedTargetUrl' }) ?? ''
  const scopedIdentities = useMemo(
    () =>
      selectedProjectId
        ? identities.filter((identity) => identity.projectId === selectedProjectId)
        : identities,
    [identities, selectedProjectId]
  )
  const scopedRoles = useMemo(
    () =>
      selectedProjectId
        ? roles.filter((role) => role.projectId === selectedProjectId)
        : roles,
    [roles, selectedProjectId]
  )

  // Endpoint picker: server-side inventory for the selected project.
  const endpointsLoading =
    Boolean(selectedProjectId) && endpointsProjectId !== selectedProjectId
  const scopedEndpoints =
    endpointsProjectId === selectedProjectId && endpoints !== null
      ? endpoints
      : []
  useEffect(() => {
    if (!selectedProjectId) return
    const projectId = selectedProjectId
    guard(() => endpointsService.list(projectId, { pageSize: 100 }))
      .then((page) => {
        setEndpoints(page.items)
        setEndpointsProjectId(projectId)
        // Drop selections that no longer exist in this project.
        const current = getValues('selectedEndpointIds')
        setValue(
          'selectedEndpointIds',
          current.filter((id) => page.items.some((item) => item.id === id))
        )
      })
      .catch(() => {
        setEndpoints([])
        setEndpointsProjectId(projectId)
      })
  }, [selectedProjectId, guard, getValues, setValue])

  // Credential state for the visible identities (values are never returned).
  useEffect(() => {
    if (scopedIdentities.length === 0) return
    let cancelled = false
    void Promise.all(
      scopedIdentities.map((identity) =>
        guard(() => bacService.getCredential(identity.id))
          .then((value) => [identity.id, value] as const)
          .catch(() => [identity.id, null] as const)
      )
    ).then((entries) => {
      if (cancelled) return
      setCredentialStatuses(Object.fromEntries(entries))
    })
    return () => {
      cancelled = true
    }
  }, [scopedIdentities, guard])

  const configuredCount = scopedIdentities.filter(
    (identity) => credentialStatuses[identity.id]?.configured
  ).length

  // Declared ownership for the selected project (explicit — never inferred).
  useEffect(() => {
    if (!selectedProjectId) return
    const projectId = selectedProjectId
    guard(() => bacService.listOwnership(projectId))
      .then((page) => {
        setOwnership(page.items)
        setOwnershipProjectId(projectId)
      })
      .catch(() => {
        setOwnership([])
        setOwnershipProjectId(projectId)
      })
  }, [selectedProjectId, guard])

  // Expected authorization policies and their rules.
  useEffect(() => {
    if (!selectedProjectId) return
    const projectId = selectedProjectId
    guard(() => bacService.listPolicies(projectId))
      .then((page) => {
        setPolicies(page.items)
        setPoliciesProjectId(projectId)
      })
      .catch(() => {
        setPolicies([])
        setPoliciesProjectId(projectId)
      })
  }, [selectedProjectId, guard])

  const ownershipLoading =
    Boolean(selectedProjectId) && ownershipProjectId !== selectedProjectId
  const policiesLoading =
    Boolean(selectedProjectId) && policiesProjectId !== selectedProjectId
  const ownershipRecords =
    ownershipProjectId === selectedProjectId && ownership !== null
      ? ownership
      : []
  const activePolicies =
    policiesProjectId === selectedProjectId && policies !== null
      ? policies
      : []
  const ruleEntries = activePolicies.flatMap((policy) =>
    policy.rules.map((rule) => ({ policy, rule }))
  )

  const identityName = (id: string): string =>
    identities.find((identity) => identity.id === id)?.name ??
    'unknown identity'
  const roleName = (id: string): string =>
    roles.find((role) => role.id === id)?.name ?? 'unknown role'
  const ruleDescription = (rule: bacService.PolicyRule): string => {
    if (rule.ruleKind === 'function_access') {
      return `${rule.method} ${rule.pathPattern} · requires ${roleName(
        rule.requiredRoleId ?? ''
      )}`
    }
    const effect = rule.effect === 'allow' ? 'Allow' : 'Deny'
    const subject = roleName(rule.subjectId ?? '')
    const object = rule.resourceClass ? `any ${rule.resourceClass}` : 'any object'
    return `${effect} ${subject} · ${object}`
  }

  // ── Credential drawer (write-only) ─────────────────────────────────────

  const openCredentialDrawer = (identityId: string, identityName: string) => {
    const existing = credentialStatuses[identityId]
    const known: CredentialAuthType[] = [
      'bearer', 'cookie', 'basic', 'custom_header',
    ]
    // An unconfigured identity comes back with an empty auth type — fall
    // back to bearer (||, not ??) so a blank value never hides the inputs.
    const previous = existing?.authType
    setCredAuthType(
      previous && (known as string[]).includes(previous)
        ? (previous as CredentialAuthType)
        : 'bearer'
    )
    setCredToken('')
    setCredName('')
    setCredValue('')
    setCredUsername('')
    setCredPassword('')
    setCredentialDrawer({ identityId, identityName })
  }

  const saveCredential = async () => {
    if (!credentialDrawer) return
    setCredSaving(true)
    try {
      const input: CredentialInput = { authType: credAuthType }
      if (credAuthType === 'bearer') input.token = credToken
      else if (credAuthType === 'basic') {
        input.username = credUsername
        input.password = credPassword
      } else {
        input.name = credName
        input.value = credValue
      }
      const saved = await guard(() =>
        bacService.setCredential(credentialDrawer.identityId, input)
      )
      setCredentialStatuses((prev) => ({
        ...prev,
        [credentialDrawer.identityId]: saved,
      }))
      showToast(
        'Credential encrypted and stored. It is never displayed again and never leaves the server unencrypted.'
      )
      setCredentialDrawer(null)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not store the credential.',
        'error'
      )
    } finally {
      setCredSaving(false)
    }
  }

  const deleteCredential = async () => {
    if (!credentialDrawer) return
    setCredSaving(true)
    try {
      await guard(() => bacService.removeCredential(credentialDrawer.identityId))
      setCredentialStatuses((prev) => ({
        ...prev,
        [credentialDrawer.identityId]: null,
      }))
      showToast('Credential removed from this identity.')
      setCredentialDrawer(null)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not remove the credential.',
        'error'
      )
    } finally {
      setCredSaving(false)
    }
  }

  // ── Ownership & expected rules ─────────────────────────────────────────

  const submitOwnership = async () => {
    if (!selectedProjectId) {
      showToast('Select a project before declaring ownership.', 'error')
      return
    }
    if (!ownClass.trim() || !ownIdentifier.trim() || !ownOwner) {
      showToast('Resource class, identifier, and owner are required.', 'error')
      return
    }
    setOwnSaving(true)
    try {
      const created = await guard(() =>
        bacService.createOwnership(selectedProjectId, {
          resourceClass: ownClass.trim(),
          resourceIdentifier: ownIdentifier.trim(),
          ownerIdentityId: ownOwner,
          parameterName: ownParam.trim(),
          allowModification: ownModify,
        })
      )
      setOwnership((prev) => [...(prev ?? []), created])
      setOwnClass('')
      setOwnIdentifier('')
      setOwnParam('')
      setOwnModify(false)
      showToast(
        'Ownership declared — endpoints bound to this parameter now generate object-level cases.'
      )
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not declare ownership.',
        'error'
      )
    } finally {
      setOwnSaving(false)
    }
  }

  const deleteOwnershipRecord = async (record: bacService.OwnershipRecord) => {
    try {
      await guard(() => bacService.removeOwnership(record.id))
      setOwnership((prev) =>
        (prev ?? []).filter((entry) => entry.id !== record.id)
      )
      showToast('Ownership declaration removed.')
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not remove ownership.',
        'error'
      )
    }
  }

  const submitRule = async () => {
    if (!selectedProjectId) {
      showToast('Select a project before adding a rule.', 'error')
      return
    }
    if (!ruleRole) {
      showToast('Select the role this rule applies to.', 'error')
      return
    }
    if (ruleKind === 'function_access' && !rulePath.trim()) {
      showToast('Enter the path pattern the rule applies to.', 'error')
      return
    }
    setRuleSaving(true)
    try {
      // Reuse the first enabled policy; create the model policy on demand.
      let policy = activePolicies.find((entry) => entry.enabled)
      if (!policy) {
        const created = await guard(() =>
          bacService.createPolicy(selectedProjectId, {
            name: 'Expected authorization model',
            mode: getValues('policyMode'),
          })
        )
        policy = created
        setPolicies((prev) => [...(prev ?? []), created])
      }
      const targetPolicyId = policy.id
      const input: bacService.RuleInput =
        ruleKind === 'function_access'
          ? {
              ruleKind,
              subjectType: 'any',
              requiredRoleId: ruleRole,
              effect: ruleEffect,
              method: ruleMethod,
              pathPattern: rulePath.trim(),
              priority: 5,
            }
          : {
              ruleKind,
              subjectType: 'role',
              subjectId: ruleRole,
              effect: ruleEffect,
              resourceClass: ruleResourceClass.trim(),
              priority: 10,
            }
      const rule = await guard(() => bacService.addRule(targetPolicyId, input))
      setPolicies((prev) =>
        (prev ?? []).map((entry) =>
          entry.id === targetPolicyId
            ? { ...entry, rules: [...entry.rules, rule] }
            : entry
        )
      )
      setRulePath('')
      setRuleResourceClass('')
      showToast(
        'Rule added — expected behavior is now explicit for the next run.'
      )
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not add the rule.',
        'error'
      )
    } finally {
      setRuleSaving(false)
    }
  }

  const deleteRule = async (ruleId: string) => {
    try {
      await guard(() => bacService.removeRule(ruleId))
      setPolicies((prev) =>
        (prev ?? []).map((entry) => ({
          ...entry,
          rules: entry.rules.filter((rule) => rule.id !== ruleId),
        }))
      )
      showToast('Rule removed.')
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not remove the rule.',
        'error'
      )
    }
  }

  // ── Save / run ─────────────────────────────────────────────────────────

  const persistLocalConfig = (values: TestConfigFormValues) => {
    updateTestConfig({
      projectId: values.projectId || null,
      authorizedTargetUrl: values.authorizedTargetUrl,
      targetScope: values.targetScope,
      allowedPaths: values.allowedPaths,
      excludedPaths: values.excludedPaths,
      selectedIdentityIds: values.selectedIdentityIds,
      selectedRoleIds: values.selectedRoleIds,
      selectedEndpointIds: values.selectedEndpointIds,
      policyMode: values.policyMode,
      requireExplicitConfirmation: values.requireExplicitConfirmation,
      updatedAt: new Date().toISOString(),
    })
  }

  const targetPayload = (values: TestConfigFormValues) => {
    const project = projects.find((p) => p.id === values.projectId)
    const payload: targetsService.TargetInput = {
      targetName: project ? `${project.name} target` : 'Target',
      baseUrl: values.authorizedTargetUrl,
      targetScope: values.targetScope,
      allowedPaths: values.allowedPaths,
      excludedPaths: values.excludedPaths,
    }
    // Only a local host needs (or can revoke) the per-target approval;
    // omitting the key never revokes an existing approval.
    if (isLocalHost(values.authorizedTargetUrl)) {
      payload.localTargetApproved = values.localTargetApproval
    }
    return payload
  }

  const onSave = async (values: TestConfigFormValues) => {
    persistLocalConfig(values)

    if (!values.projectId) {
      showToast(
        'Policy selections saved locally — select a project to store the target configuration.',
        'info'
      )
      return
    }

    try {
      await guard(() =>
        targetsService.upsert(values.projectId, targetPayload(values))
      )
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

  const onRun = async (values: TestConfigFormValues) => {
    persistLocalConfig(values)

    if (!values.projectId) {
      showToast('Select a project before starting a test run.', 'error')
      return
    }

    setRunning(true)
    try {
      // 1. Persist the target scope the run will be bound to.
      const target = await guard(() =>
        targetsService.upsert(values.projectId, targetPayload(values))
      )
      // 2. Enqueue the run — validation and execution happen server-side
      //    in the worker process, never in this request.
      const run = await guard(() =>
        bacService.createRun(values.projectId, {
          targetId: target.id,
          endpointIds: values.selectedEndpointIds,
          identityIds: values.selectedIdentityIds,
          policyMode: values.policyMode,
          modificationTesting: values.modificationTesting,
        })
      )
      showToast(`Test run “${run.name}” queued for execution.`)
      navigate('/test-runs')
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Could not start the test run.',
        'error'
      )
    } finally {
      setRunning(false)
    }
  }

  if (status === 'loading') {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Test Configuration"
          description="Define authorized target allowlists, path exclusions, and authorization policy inputs for security runs."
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
          description="Define authorized target allowlists, path exclusions, and authorization policy inputs for security runs."
        />
        <WorkspaceErrorPlate error={error} onRetry={reload} />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Test Configuration"
        description="Define authorized target allowlists, path exclusions, and authorization policy inputs for security runs."
        badge={
          <Badge variant={configuredCount > 0 ? 'emerald' : 'slate'} dot>
            {configuredCount}/{scopedIdentities.length} identities credentialed
          </Badge>
        }
      />

      <div className="rounded-md border border-amber-600/30 bg-amber-50/70 px-4 py-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-200">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            Runs send requests only to the target you configure, and every
            request is checked against host, path, and address scope first —
            private and loopback addresses are refused unless explicitly
            approved. Test credentials are encrypted at rest and never
            displayed, logged, or stored in evidence. DELETE requests are never
            sent. Only configure systems you own or have explicit written
            permission to assess.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit(onSave)} className="space-y-6" noValidate>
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
              hint="Every outbound request is re-validated against this origin at connection time; redirects are never followed."
              error={errors.authorizedTargetUrl?.message}
              {...register('authorizedTargetUrl')}
            />

            {isLocalHost(watchedTargetUrl) && (
              <Controller
                name="localTargetApproval"
                control={control}
                render={({ field }) => (
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border-muted bg-background/40 p-3 text-xs leading-5 text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={field.value}
                      onChange={field.onChange}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-border-strong accent-emerald-600"
                    />
                    <span>
                      This target resolves to a loopback or private address. I
                      approve testing it locally — this flag is recorded in the
                      audit log, and requests still require the operator{' '}
                      <span className="font-mono">LOCAL_TARGET_ALLOWLIST</span>{' '}
                      entry before any connection is allowed.
                    </span>
                  </label>
                )}
              />
            )}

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
              <div className="flex items-center justify-between">
                <p className="text-[13px] font-medium text-foreground">
                  Test Identities
                </p>
                <span className="text-[11px] text-muted-foreground">
                  {configuredCount} credentialed
                </span>
              </div>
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
                        const credential = credentialStatuses[identity.id]
                        return (
                          <div
                            key={identity.id}
                            className="flex items-center justify-between gap-2"
                          >
                            <label className="flex cursor-pointer items-center gap-2 text-xs">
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
                              <span className="font-mono text-[11px] text-muted-foreground">
                                {identity.subjectIdentifier}
                              </span>
                            </label>
                            <div className="flex items-center gap-2">
                              {credential?.configured ? (
                                <Badge variant="emerald">Credentialed</Badge>
                              ) : (
                                <Badge variant="amber">No credential</Badge>
                              )}
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() =>
                                  openCredentialDrawer(identity.id, identity.name)
                                }
                              >
                                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                                {credential?.configured ? 'Edit' : 'Set'}
                              </Button>
                            </div>
                          </div>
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

        {/* Endpoint selection */}
        <Card variant="titanium" className="space-y-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Endpoint Selection
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Only the selected endpoints generate test cases. Path parameters
                are bound to declared resource ownership before any request is
                prepared — an unbound parameter produces no cases at all.
              </p>
            </div>
            {!selectedProjectId && (
              <Badge variant="slate">Select a project first</Badge>
            )}
          </div>

          <Controller
            name="selectedEndpointIds"
            control={control}
            render={({ field }) => (
              <div className="space-y-2 rounded-md border border-border-muted bg-background/40 p-3">
                {endpointsLoading ? (
                  <p className="text-xs text-muted-foreground">
                    Loading endpoints…
                  </p>
                ) : scopedEndpoints.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {selectedProjectId
                      ? 'No endpoints in this project yet — import a specification or add endpoints on the Endpoints page.'
                      : 'Select a project to see its endpoint inventory.'}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                    {scopedEndpoints.map((endpoint) => {
                      const checked = field.value.includes(endpoint.id)
                      return (
                        <label
                          key={endpoint.id}
                          className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-muted/60"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                field.onChange([...field.value, endpoint.id])
                              } else {
                                field.onChange(
                                  field.value.filter((id) => id !== endpoint.id)
                                )
                              }
                            }}
                            className="h-4 w-4 rounded border-border-strong accent-emerald-600"
                          />
                          <span className="font-mono font-medium text-foreground">
                            {endpoint.method}
                          </span>
                          <span className="truncate font-mono text-foreground">
                            {endpoint.path}
                          </span>
                        </label>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
          />
          {errors.selectedEndpointIds && (
            <p className="text-xs font-medium text-red-600 dark:text-red-400" role="alert">
              {errors.selectedEndpointIds.message}
            </p>
          )}

          <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-5 text-muted-foreground">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-border-strong accent-emerald-600"
              {...register('modificationTesting')}
            />
            <span>
              Enable reversible modification testing: PUT/PATCH probes verify a
              state change with before/after reads. DELETE is never generated or
              sent. Leave off unless the target can tolerate write attempts.
            </span>
          </label>
        </Card>

        {/* Resource ownership & expected authorization rules */}
        <Card variant="titanium" className="space-y-4 p-5 sm:p-6">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Resource Ownership &amp; Expected Rules
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              The engine never infers who owns a resource or who may call a
              function — declare it explicitly. Path-parameter endpoints
              generate no object-level cases until their parameter is bound to
              an ownership record, and vertical checks stay inconclusive
              without a rule.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* ── Declared ownership ─────────────────────────────── */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[13px] font-medium text-foreground">
                  Declared ownership
                </h3>
                {ownershipLoading ? (
                  <Badge variant="slate">Loading…</Badge>
                ) : (
                  <Badge
                    variant={ownershipRecords.length > 0 ? 'emerald' : 'slate'}
                  >
                    {ownershipRecords.length} declared
                  </Badge>
                )}
              </div>

              <div className="space-y-2 rounded-md border border-border-muted bg-background/40 p-3">
                {ownershipRecords.length === 0 ? (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {selectedProjectId
                      ? 'No ownership declared yet — for example: resource class “user”, identifier “2”, parameter “user_id”, owner “bob”.'
                      : 'Select a project to declare ownership.'}
                  </p>
                ) : (
                  ownershipRecords.map((record) => (
                    <div
                      key={record.id}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="min-w-0">
                        <span className="font-mono font-medium text-foreground">
                          {record.resourceClass}/{record.resourceIdentifier}
                        </span>{' '}
                        <span className="text-muted-foreground">
                          · owner {identityName(record.ownerIdentityId)} ·
                          param{' '}
                          <span className="font-mono">
                            {record.parameterName || '—'}
                          </span>
                          {record.allowModification ? ' · modifiable' : ''}
                        </span>
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove ownership ${record.resourceClass}/${record.resourceIdentifier}`}
                        onClick={() => void deleteOwnershipRecord(record)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-3 rounded-md border border-dashed border-border-strong p-3">
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    label="Resource class"
                    placeholder="user"
                    spellCheck={false}
                    autoComplete="off"
                    className="font-mono text-xs"
                    value={ownClass}
                    onChange={(event) => setOwnClass(event.target.value)}
                  />
                  <Input
                    label="Resource identifier"
                    placeholder="2"
                    spellCheck={false}
                    autoComplete="off"
                    className="font-mono text-xs"
                    value={ownIdentifier}
                    onChange={(event) => setOwnIdentifier(event.target.value)}
                  />
                  <Select
                    label="Owner identity"
                    value={ownOwner}
                    onChange={(event) => setOwnOwner(event.target.value)}
                  >
                    <option value="">Choose…</option>
                    {scopedIdentities.map((identity) => (
                      <option key={identity.id} value={identity.id}>
                        {identity.name}
                      </option>
                    ))}
                  </Select>
                  <Input
                    label="Parameter name"
                    placeholder="user_id"
                    spellCheck={false}
                    autoComplete="off"
                    className="font-mono text-xs"
                    value={ownParam}
                    onChange={(event) => setOwnParam(event.target.value)}
                  />
                </div>
                <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-5 text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={ownModify}
                    onChange={(event) => setOwnModify(event.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-border-strong accent-emerald-600"
                  />
                  <span>
                    Allow reversible modification (PUT/PATCH) on this resource
                    — required for modification test cases.
                  </span>
                </label>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={ownSaving || scopedIdentities.length === 0}
                  onClick={() => void submitOwnership()}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {ownSaving ? 'Declaring…' : 'Declare ownership'}
                </Button>
              </div>
            </div>

            {/* ── Expected authorization rules ────────────────────── */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[13px] font-medium text-foreground">
                  Expected authorization rules
                </h3>
                {policiesLoading ? (
                  <Badge variant="slate">Loading…</Badge>
                ) : (
                  <Badge variant={ruleEntries.length > 0 ? 'emerald' : 'slate'}>
                    {ruleEntries.length} {ruleEntries.length === 1 ? 'rule' : 'rules'}
                  </Badge>
                )}
              </div>

              <div className="space-y-2 rounded-md border border-border-muted bg-background/40 p-3">
                {ruleEntries.length === 0 ? (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {selectedProjectId
                      ? 'No rules yet — declare what “correct” looks like, e.g. “GET /api/admin/stats requires the Administrator role” or “Administrators may access any object”.'
                      : 'Select a project to add expected-behavior rules.'}
                  </p>
                ) : (
                  ruleEntries.map(({ policy, rule }) => (
                    <div
                      key={rule.id}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="min-w-0">
                        <span className="font-medium text-foreground">
                          {rule.ruleKind === 'function_access'
                            ? 'Function'
                            : 'Object'}
                        </span>{' '}
                        <span className="text-muted-foreground">
                          · {ruleDescription(rule)}
                        </span>
                        {activePolicies.length > 1 && (
                          <span className="text-[11px] text-muted-foreground">
                            {' '}
                            ({policy.name})
                          </span>
                        )}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`Remove rule: ${ruleDescription(rule)}`}
                        onClick={() => void deleteRule(rule.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-3 rounded-md border border-dashed border-border-strong p-3">
                <div className="grid grid-cols-2 gap-3">
                  <Select
                    label="Rule kind"
                    value={ruleKind}
                    onChange={(event) => {
                      const kind = event.target.value as bacService.RuleKind
                      setRuleKind(kind)
                      setRuleEffect(kind === 'object_access' ? 'allow' : 'deny')
                    }}
                  >
                    <option value="object_access">
                      Object access — who may read/modify objects
                    </option>
                    <option value="function_access">
                      Function access — who may call an endpoint
                    </option>
                  </Select>
                  <Select
                    label={ruleKind === 'function_access' ? 'Required role' : 'Subject role'}
                    value={ruleRole}
                    onChange={(event) => setRuleRole(event.target.value)}
                  >
                    <option value="">Choose…</option>
                    {scopedRoles.map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.name}
                      </option>
                    ))}
                  </Select>
                </div>

                {ruleKind === 'function_access' ? (
                  <div className="grid grid-cols-2 gap-3">
                    <Select
                      label="Method"
                      value={ruleMethod}
                      onChange={(event) => setRuleMethod(event.target.value)}
                    >
                      <option value="GET">GET</option>
                      <option value="POST">POST</option>
                      <option value="PUT">PUT</option>
                      <option value="PATCH">PATCH</option>
                    </Select>
                    <Input
                      label="Path pattern"
                      placeholder="/api/admin/stats"
                      spellCheck={false}
                      autoComplete="off"
                      className="font-mono text-xs"
                      value={rulePath}
                      onChange={(event) => setRulePath(event.target.value)}
                    />
                  </div>
                ) : (
                  <Input
                    label="Resource class (optional)"
                    placeholder="user — leave empty for any object"
                    spellCheck={false}
                    autoComplete="off"
                    className="font-mono text-xs"
                    value={ruleResourceClass}
                    onChange={(event) => setRuleResourceClass(event.target.value)}
                  />
                )}

                <div className="grid grid-cols-2 gap-3">
                  <Select
                    label="Effect"
                    value={ruleEffect}
                    onChange={(event) =>
                      setRuleEffect(event.target.value as 'allow' | 'deny')
                    }
                  >
                    <option value="allow">Allow</option>
                    <option value="deny">Deny</option>
                  </Select>
                </div>

                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={ruleSaving || scopedRoles.length === 0}
                  onClick={() => void submitRule()}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {ruleSaving ? 'Adding…' : 'Add rule'}
                </Button>
              </div>
            </div>
          </div>
        </Card>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-muted bg-card px-5 py-4">
          <p className="text-xs text-muted-foreground">
            Saving stores the target scope on your account. Starting a run
            enqueues server-side validation and executes in the background
            worker — this page never sends test traffic itself.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              variant="secondary"
              size="md"
              disabled={isSubmitting}
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {isSubmitting ? 'Saving…' : 'Save Configuration'}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={running}
              onClick={() => void handleSubmit(onRun)()}
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              {running ? 'Queuing…' : 'Run Assessment'}
            </Button>
          </div>
        </div>
      </form>

      {/* Credential drawer — write-only, value never returned */}
      <Drawer
        open={credentialDrawer !== null}
        title={
          credentialDrawer
            ? `Credential · ${credentialDrawer.identityName}`
            : 'Credential'
        }
        subtitle="Encrypted at rest · never displayed after submission"
        onClose={() => setCredentialDrawer(null)}
      >
        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
          <p className="text-xs leading-relaxed text-muted-foreground">
            This credential authenticates as the target application&apos;s
            account during a run. It is encrypted with Fernet before storage,
            never returned by any API, never written to logs or evidence, and
            never sent to the target until a run starts.
          </p>

          <Select
            label="Credential type"
            value={credAuthType}
            onChange={(event) =>
              setCredAuthType(event.target.value as CredentialAuthType)
            }
          >
            <option value="bearer">Bearer token</option>
            <option value="cookie">Cookie</option>
            <option value="basic">Basic auth</option>
            <option value="custom_header">Custom header</option>
          </Select>

          {credAuthType === 'bearer' && (
            <Input
              label="Bearer token"
              type="password"
              autoComplete="off"
              spellCheck={false}
              className="font-mono text-xs"
              placeholder="Paste the token"
              value={credToken}
              onChange={(event) => setCredToken(event.target.value)}
              hint="Stored encrypted; the value is never shown again."
            />
          )}

          {(credAuthType === 'cookie' || credAuthType === 'custom_header') && (
            <div className="space-y-4">
              <Input
                label={credAuthType === 'cookie' ? 'Cookie name' : 'Header name'}
                autoComplete="off"
                spellCheck={false}
                className="font-mono text-xs"
                placeholder={credAuthType === 'cookie' ? 'sid' : 'X-Api-Key'}
                value={credName}
                onChange={(event) => setCredName(event.target.value)}
              />
              <Input
                label={credAuthType === 'cookie' ? 'Cookie value' : 'Header value'}
                type="password"
                autoComplete="off"
                spellCheck={false}
                className="font-mono text-xs"
                value={credValue}
                onChange={(event) => setCredValue(event.target.value)}
                hint="Stored encrypted; the value is never shown again."
              />
            </div>
          )}

          {credAuthType === 'basic' && (
            <div className="space-y-4">
              <Input
                label="Username"
                autoComplete="off"
                spellCheck={false}
                value={credUsername}
                onChange={(event) => setCredUsername(event.target.value)}
              />
              <Input
                label="Password"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={credPassword}
                onChange={(event) => setCredPassword(event.target.value)}
                hint="Stored encrypted; the value is never shown again."
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-muted pt-4">
            <div className="flex items-center gap-2">
              {credentialStatuses[credentialDrawer?.identityId ?? '']
                ?.configured && (
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={credSaving}
                  onClick={() => void deleteCredential()}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Remove
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => setCredentialDrawer(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="md"
                disabled={credSaving}
                onClick={() => void saveCredential()}
              >
                {credSaving ? 'Storing…' : 'Encrypt & Store'}
              </Button>
            </div>
          </div>
        </div>
      </Drawer>
    </div>
  )
}

export default TestConfiguration
