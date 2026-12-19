import React, { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { Info, Pencil, Plus, Shield, Trash2, Users } from 'lucide-react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Input } from '@/components/forms/Input'
import { Select } from '@/components/forms/Select'
import { Badge } from '@/components/data-display/Badge'
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog'
import { useToast } from '@/components/feedback/Toast'
import { PageHeader } from '@/components/layout/PageHeader'
import {
  WorkspaceErrorPlate,
  WorkspaceLoading,
} from '@/components/feedback/WorkspaceStates'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import type { TestIdentity } from '@/types'

const identitySchema = z.object({
  projectId: z.string().min(1, 'Select a project'),
  name: z
    .string()
    .trim()
    .min(2, 'Identity name must be at least 2 characters')
    .max(48, 'Identity name must be 48 characters or fewer'),
  email: z.string().trim().email('Enter a valid identifier email'),
  roleId: z.string().min(1, 'Select a role'),
  authHeaderType: z.enum(['Bearer JWT', 'Session Cookie', 'API Key']),
  subjectIdentifier: z
    .string()
    .trim()
    .min(2, 'Enter a subject ID (e.g. usr_subject_101)')
    .max(48, 'Keep subject ID under 48 characters'),
  notes: z.string().trim().max(200, 'Keep notes under 200 characters'),
})

type IdentityFormValues = z.infer<typeof identitySchema>

const privilegeBadgeVariant: Record<
  'Low' | 'Standard' | 'Elevated' | 'Admin',
  'neutral' | 'slate' | 'amber' | 'emerald'
> = {
  Low: 'neutral',
  Standard: 'slate',
  Elevated: 'amber',
  Admin: 'emerald',
}

const UsersRoles: React.FC = () => {
  const { showToast } = useToast()
  const {
    identities,
    roles,
    projects,
    status,
    error,
    reload,
    addIdentity,
    updateIdentity,
    deleteIdentity,
  } = useWorkspace()

  const [editingIdentity, setEditingIdentity] = useState<TestIdentity | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<TestIdentity | null>(null)

  const createForm = useForm<IdentityFormValues>({
    resolver: zodResolver(identitySchema),
    defaultValues: {
      projectId: '',
      name: '',
      email: '',
      roleId: '',
      authHeaderType: 'Bearer JWT',
      subjectIdentifier: '',
      notes: '',
    },
  })

  const editForm = useForm<IdentityFormValues>({
    resolver: zodResolver(identitySchema),
    defaultValues: {
      projectId: '',
      name: '',
      email: '',
      roleId: '',
      authHeaderType: 'Bearer JWT',
      subjectIdentifier: '',
      notes: '',
    },
  })

  // Identities are project-scoped: the role list follows the selected project.
  const watchedProjectId = useWatch({ control: createForm.control, name: 'projectId' }) ?? ''
  const createRoles = roles.filter((role) => role.projectId === watchedProjectId)
  const roleMap = new Map(roles.map((role) => [role.id, role]))
  const projectMap = new Map(projects.map((project) => [project.id, project]))

  const handleCreate = async (values: IdentityFormValues) => {
    try {
      const created = await addIdentity(values.projectId, {
        name: values.name,
        email: values.email,
        roleId: values.roleId,
        authHeaderType: values.authHeaderType,
        subjectIdentifier: values.subjectIdentifier,
        notes: values.notes,
      })
      createForm.reset({
        projectId: values.projectId,
        name: '',
        email: '',
        roleId: '',
        authHeaderType: 'Bearer JWT',
        subjectIdentifier: '',
        notes: '',
      })
      showToast(`Test identity "${created.name}" added`)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not add the test identity.',
        'error'
      )
    }
  }

  const startEdit = (identity: TestIdentity) => {
    setEditingIdentity(identity)
    editForm.reset({
      projectId: identity.projectId,
      name: identity.name,
      email: identity.email,
      roleId: identity.roleId,
      authHeaderType: identity.authHeaderType,
      subjectIdentifier: identity.subjectIdentifier,
      notes: identity.notes,
    })
  }

  const handleSaveEdit = async (values: IdentityFormValues) => {
    if (!editingIdentity) return
    try {
      await updateIdentity(editingIdentity.id, {
        name: values.name,
        email: values.email,
        roleId: values.roleId,
        authHeaderType: values.authHeaderType,
        subjectIdentifier: values.subjectIdentifier,
        notes: values.notes,
      })
      setEditingIdentity(null)
      showToast(`Test identity "${values.name}" updated`)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not save the changes.',
        'error'
      )
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users &amp; Roles"
        description="Prepare test subjects and authorization roles for future horizontal and vertical access control checks."
      />

      <div className="plate flex items-start gap-2.5 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent-emerald-text" aria-hidden="true" />
        <p>
          Test identities and roles are saved to your account per project. They
          describe accounts in the application under test — no permission
          testing or token replay runs until the scanner service ships.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Test Identities List */}
        <div className="space-y-6 lg:col-span-7">
          <Card variant="titanium" className="p-5 sm:p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">
                Test Identities{' '}
                <span className="ml-1 font-mono text-xs font-normal tabular-nums text-muted-foreground">
                  ({identities.length})
                </span>
              </h2>
            </div>

            {status === 'loading' ? (
              <WorkspaceLoading label="Loading test identities…" />
            ) : status === 'error' && error ? (
              <WorkspaceErrorPlate error={error} onRetry={reload} />
            ) : projects.length === 0 ? (
              <div className="rounded-md border border-dashed border-border-strong px-6 py-10 text-center">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-md border border-border-muted bg-muted text-muted-foreground">
                  <Users className="h-5 w-5" aria-hidden="true" />
                </div>
                <p className="mt-3 text-sm font-semibold text-foreground">
                  Create a project first.
                </p>
                <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">
                  Test identities belong to a project. Add one on the Projects
                  page, then return here to define its test subjects.
                </p>
              </div>
            ) : identities.length === 0 ? (
              <div className="rounded-md border border-dashed border-border-strong px-6 py-10 text-center">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-md border border-border-muted bg-muted text-muted-foreground">
                  <Users className="h-5 w-5" aria-hidden="true" />
                </div>
                <p className="mt-3 text-sm font-semibold text-foreground">
                  No test identities configured.
                </p>
                <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">
                  Add peer and elevated test identities to prepare cross-account
                  authorization tests.
                </p>
              </div>
            ) : (
              <ul className="space-y-3">
                {identities.map((identity) => {
                  const role = roleMap.get(identity.roleId)
                  return (
                    <li
                      key={identity.id}
                      className="rounded-md border border-border-muted bg-plate p-4"
                    >
                      {editingIdentity?.id === identity.id ? (
                        <form
                          onSubmit={editForm.handleSubmit(handleSaveEdit)}
                          className="space-y-3"
                          noValidate
                        >
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <Input
                              label="Identity name"
                              error={editForm.formState.errors.name?.message}
                              {...editForm.register('name')}
                            />
                            <Input
                              label="Email identifier"
                              type="email"
                              spellCheck={false}
                              error={editForm.formState.errors.email?.message}
                              {...editForm.register('email')}
                            />
                          </div>
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                            <Select
                              label="Role"
                              error={editForm.formState.errors.roleId?.message}
                              {...editForm.register('roleId')}
                            >
                              {roles
                                .filter((r) => r.projectId === identity.projectId)
                                .map((r) => (
                                  <option key={r.id} value={r.id}>
                                    {r.name}
                                  </option>
                                ))}
                            </Select>
                            <Select
                              label="Credential Type"
                              {...editForm.register('authHeaderType')}
                            >
                              <option value="Bearer JWT">Bearer JWT</option>
                              <option value="Session Cookie">Session Cookie</option>
                              <option value="API Key">API Key</option>
                            </Select>
                            <Input
                              label="Subject ID"
                              spellCheck={false}
                              className="font-mono text-xs"
                              error={editForm.formState.errors.subjectIdentifier?.message}
                              {...editForm.register('subjectIdentifier')}
                            />
                          </div>
                          <Input
                            label="Notes"
                            error={editForm.formState.errors.notes?.message}
                            {...editForm.register('notes')}
                          />
                          <div className="flex items-center gap-2 pt-1">
                            <Button type="submit" size="sm" variant="primary">
                              Save changes
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setEditingIdentity(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-foreground">
                                {identity.name}
                              </span>
                              <Badge
                                variant={
                                  role ? privilegeBadgeVariant[role.privilegeLevel] : 'slate'
                                }
                              >
                                {role?.name ?? 'Unassigned'}
                              </Badge>
                            </div>

                            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-muted-foreground">
                              <span>{projectMap.get(identity.projectId)?.name ?? 'Unknown project'}</span>
                              <span>{identity.email}</span>
                              <span>id: {identity.subjectIdentifier}</span>
                              <span>{identity.authHeaderType}</span>
                            </div>

                            {identity.notes && (
                              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                                {identity.notes}
                              </p>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => startEdit(identity)}
                              className="icon-btn h-8 w-8"
                              aria-label={`Edit ${identity.name}`}
                              title="Edit identity"
                            >
                              <Pencil className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(identity)}
                              className="icon-btn h-8 w-8 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30 dark:hover:text-red-400"
                              aria-label={`Delete ${identity.name}`}
                              title="Remove identity"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </Card>

          {/* Role Definitions Reference */}
          <Card className="p-5 sm:p-6">
            <div className="mb-4 flex items-center gap-2">
              <Shield className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-foreground">Role Definitions</h2>
            </div>

            <div className="divide-y divide-border-muted rounded-md border border-border-muted">
              {roles.length === 0 ? (
                <p className="p-3.5 text-xs text-muted-foreground">
                  No roles yet. Roles are seeded automatically when you create
                  a project.
                </p>
              ) : (
                roles.map((role) => (
                  <div key={role.id} className="p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">
                        {role.name}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {projectMap.get(role.projectId)?.name ?? 'Project'}
                        </span>
                        <Badge variant={privilegeBadgeVariant[role.privilegeLevel]}>
                          {role.privilegeLevel} Privilege
                        </Badge>
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{role.description}</p>
                    <p className="mt-2 font-mono text-[11px] text-foreground">
                      Scopes: {role.permissionsSummary}
                    </p>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>

        {/* Add Test Identity Panel */}
        <Card className="h-fit p-5 sm:p-6 lg:col-span-5">
          <h2 className="text-sm font-semibold text-foreground">Add test identity</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Define an isolated test subject for a project. Do not enter real
            user credentials — identifiers only.
          </p>

          <form
            onSubmit={createForm.handleSubmit(handleCreate)}
            className="mt-5 space-y-4"
            noValidate
          >
            <Select
              label="Project"
              error={createForm.formState.errors.projectId?.message}
              {...createForm.register('projectId')}
            >
              <option value="">Select a project…</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </Select>

            <Input
              label="Identity name"
              placeholder="e.g. Billing reader…"
              error={createForm.formState.errors.name?.message}
              {...createForm.register('name')}
            />

            <Input
              label="Email identifier"
              type="email"
              placeholder="name@example.invalid…"
              spellCheck={false}
              error={createForm.formState.errors.email?.message}
              {...createForm.register('email')}
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Select
                label="Assigned role"
                error={createForm.formState.errors.roleId?.message}
                {...createForm.register('roleId')}
              >
                <option value="">
                  {watchedProjectId ? 'Select a role…' : 'Select a project first…'}
                </option>
                {createRoles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name}
                  </option>
                ))}
              </Select>

              <Select
                label="Auth header type"
                {...createForm.register('authHeaderType')}
              >
                <option value="Bearer JWT">Bearer JWT</option>
                <option value="Session Cookie">Session Cookie</option>
                <option value="API Key">API Key</option>
              </Select>
            </div>

            <Input
              label="Subject identifier"
              placeholder="usr_subject_101…"
              spellCheck={false}
              className="font-mono text-xs"
              error={createForm.formState.errors.subjectIdentifier?.message}
              {...createForm.register('subjectIdentifier')}
            />

            <Input
              label="Authorization test notes (optional)"
              placeholder="Peer identity to verify tenant isolation…"
              error={createForm.formState.errors.notes?.message}
              {...createForm.register('notes')}
            />

            <Button type="submit" variant="primary" size="md" className="w-full">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add test identity
            </Button>
          </form>
        </Card>
      </div>

      <ConfirmDialog
        open={confirmDelete !== null}
        title={`Remove test identity "${confirmDelete?.name}"?`}
        description="This permanently deletes the test identity from its project."
        confirmLabel="Remove identity"
        onConfirm={() => {
          if (!confirmDelete) return
          const target = confirmDelete
          deleteIdentity(target.id)
            .then(() => {
              showToast(`Removed test identity "${target.name}"`, 'info')
            })
            .catch((err: unknown) => {
              showToast(
                err instanceof Error ? err.message : 'Could not remove the identity.',
                'error'
              )
            })
            .finally(() => {
              if (editingIdentity?.id === target.id) setEditingIdentity(null)
              setConfirmDelete(null)
            })
        }}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  )
}

export default UsersRoles
