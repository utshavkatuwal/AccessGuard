import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  ExternalLink,
  FolderKanban,
  Pencil,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Input } from '@/components/forms/Input'
import { Select } from '@/components/forms/Select'
import { Badge } from '@/components/data-display/Badge'
import { Drawer } from '@/components/display/Drawer'
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog'
import { useToast } from '@/components/feedback/Toast'
import { PageHeader } from '@/components/layout/PageHeader'
import {
  WorkspaceErrorPlate,
  WorkspaceLoading,
} from '@/components/feedback/WorkspaceStates'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import type { Project } from '@/types'

const projectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Project name must be at least 2 characters')
    .max(64, 'Project name must be 64 characters or fewer'),
  description: z.string().trim().max(240, 'Description must be 240 characters or fewer'),
  targetUrl: z
    .string()
    .trim()
    .refine(
      (val) => !val || /^https?:\/\/.+/i.test(val),
      'Target URL must begin with http:// or https://'
    ),
  environment: z.enum(['Development', 'Staging', 'Sandbox']),
  scopeSummary: z.string().trim().max(120, 'Scope summary must be 120 characters or fewer'),
})

type ProjectFormValues = z.infer<typeof projectSchema>

const formatDate = (iso: string) => {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

const Projects: React.FC = () => {
  const navigate = useNavigate()
  const { showToast } = useToast()
  const {
    projects,
    status,
    error,
    reload,
    createProject,
    updateProject,
    deleteProject,
    clearProjects,
  } = useWorkspace()

  const [editingProject, setEditingProject] = useState<Project | null>(null)
  const [selectedProject, setSelectedProject] = useState<Project | null>(null)
  const [confirmTarget, setConfirmTarget] = useState<
    { type: 'single'; project: Project } | { type: 'all' } | null
  >(null)

  const createForm = useForm<ProjectFormValues>({
    resolver: zodResolver(projectSchema),
    defaultValues: {
      name: '',
      description: '',
      targetUrl: '',
      environment: 'Sandbox',
      scopeSummary: '/api/*',
    },
  })

  const editForm = useForm<ProjectFormValues>({
    resolver: zodResolver(projectSchema),
    defaultValues: {
      name: '',
      description: '',
      targetUrl: '',
      environment: 'Sandbox',
      scopeSummary: '',
    },
  })

  const handleCreate = async (values: ProjectFormValues) => {
    try {
      const created = await createProject({
        name: values.name,
        description: values.description,
        targetUrl: values.targetUrl || null,
        environment: values.environment,
        scopeSummary: values.scopeSummary,
      })
      createForm.reset({
        name: '',
        description: '',
        targetUrl: '',
        environment: 'Sandbox',
        scopeSummary: '/api/*',
      })
      showToast(`Project "${created.name}" created`)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not create the project.',
        'error'
      )
    }
  }

  const startEdit = (project: Project) => {
    setEditingProject(project)
    editForm.reset({
      name: project.name,
      description: project.description,
      targetUrl: project.targetUrl ?? '',
      environment: project.environment,
      scopeSummary: project.scopeSummary,
    })
  }

  const handleSaveEdit = async (values: ProjectFormValues) => {
    if (!editingProject) return
    try {
      await updateProject(editingProject.id, {
        ...values,
        targetUrl: values.targetUrl || null,
      })
      showToast(`Project "${values.name}" updated`)
      setEditingProject(null)
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not save the changes.',
        'error'
      )
    }
  }

  const handleConfirmDelete = async () => {
    if (!confirmTarget) return
    try {
      if (confirmTarget.type === 'all') {
        await clearProjects()
        setEditingProject(null)
        setSelectedProject(null)
        showToast('All projects deleted', 'info')
      } else {
        await deleteProject(confirmTarget.project.id)
        if (editingProject?.id === confirmTarget.project.id) setEditingProject(null)
        if (selectedProject?.id === confirmTarget.project.id) setSelectedProject(null)
        showToast(`Project "${confirmTarget.project.name}" deleted`, 'info')
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not delete the project.',
        'error'
      )
    }
    setConfirmTarget(null)
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Projects"
        description="Manage authorized target applications and prepare future scan boundaries."
        actions={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setConfirmTarget({ type: 'all' })}
            disabled={projects.length === 0}
          >
            Clear all
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Project list */}
        <Card variant="titanium" className="p-5 sm:p-6 lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">
              Workspace Projects{' '}
              <span className="ml-1 font-mono text-xs font-normal tabular-nums text-muted-foreground">
                ({projects.length})
              </span>
            </h2>
          </div>

          {status === 'loading' ? (
            <WorkspaceLoading label="Loading projects…" />
          ) : status === 'error' && error ? (
            <WorkspaceErrorPlate error={error} onRetry={reload} />
          ) : projects.length === 0 ? (
            <div className="rounded-md border border-dashed border-border-strong px-6 py-10 text-center">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-md border border-border-muted bg-muted text-muted-foreground">
                <FolderKanban className="h-5 w-5" aria-hidden="true" />
              </div>
              <p className="mt-3 text-sm font-semibold text-foreground">
                No projects have been created.
              </p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
                Create a project to define an authorized target and its scope.
                Projects are stored in your AccessGuard account and persist
                between sessions.
              </p>
            </div>
          ) : (
            <ul className="space-y-3">
              {projects.map((project) => (
                <li
                  key={project.id}
                  className="rounded-md border border-border-muted bg-plate p-4 transition-colors hover:border-border-strong"
                >
                  {editingProject?.id === project.id ? (
                    <form
                      onSubmit={editForm.handleSubmit(handleSaveEdit)}
                      className="space-y-3"
                      noValidate
                    >
                      <Input
                        label="Project name"
                        error={editForm.formState.errors.name?.message}
                        {...editForm.register('name')}
                      />
                      <Input
                        label="Target URL (optional)"
                        placeholder="https://sandbox-api.example.invalid…"
                        spellCheck={false}
                        error={editForm.formState.errors.targetUrl?.message}
                        {...editForm.register('targetUrl')}
                      />
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <Select
                          label="Environment"
                          {...editForm.register('environment')}
                        >
                          <option value="Sandbox">Sandbox</option>
                          <option value="Development">Development</option>
                          <option value="Staging">Staging</option>
                        </Select>
                        <Input
                          label="Scope prefix"
                          placeholder="/api/v1/*…"
                          spellCheck={false}
                          error={editForm.formState.errors.scopeSummary?.message}
                          {...editForm.register('scopeSummary')}
                        />
                      </div>
                      <Input
                        label="Description"
                        error={editForm.formState.errors.description?.message}
                        {...editForm.register('description')}
                      />
                      <div className="flex items-center gap-2 pt-1">
                        <Button type="submit" size="sm" variant="primary">
                          Save changes
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setEditingProject(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedProject(project)}
                            className="truncate text-left text-sm font-semibold text-foreground underline-offset-4 transition-colors hover:text-accent-emerald-text hover:underline"
                          >
                            {project.name}
                          </button>
                          <Badge variant="slate">{project.environment}</Badge>
                        </div>

                        <p className="mt-1 break-words text-xs leading-relaxed text-muted-foreground">
                          {project.description || 'No description provided.'}
                        </p>

                        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-muted-foreground">
                          <span className="truncate">
                            Target: {project.targetUrl || 'Unconfigured'}
                          </span>
                          {project.scopeSummary && (
                            <span className="truncate">Scope: {project.scopeSummary}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedProject(project)}
                          className="icon-btn h-8 w-8"
                          aria-label={`Inspect ${project.name}`}
                          title="Inspect project details"
                        >
                          <ExternalLink className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(project)}
                          className="icon-btn h-8 w-8"
                          aria-label={`Edit ${project.name}`}
                          title="Edit project"
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmTarget({ type: 'single', project })}
                          className="icon-btn h-8 w-8 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30 dark:hover:text-red-400"
                          aria-label={`Delete ${project.name}`}
                          title="Delete project"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* Create project panel */}
        <Card className="h-fit p-5 sm:p-6 lg:col-span-5">
          <h2 className="text-sm font-semibold text-foreground">Create project</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Define an authorized target and its scope. Records are saved to
            your account immediately.
          </p>

          <form
            onSubmit={createForm.handleSubmit(handleCreate)}
            className="mt-5 space-y-4"
            noValidate
          >
            <Input
              label="Project name"
              placeholder="e.g. Customer Billing API…"
              error={createForm.formState.errors.name?.message}
              {...createForm.register('name')}
            />

            <Input
              label="Target URL (optional)"
              type="url"
              placeholder="https://sandbox.example.invalid…"
              spellCheck={false}
              hint="Stored as configuration only — no request is ever sent to it."
              error={createForm.formState.errors.targetUrl?.message}
              {...createForm.register('targetUrl')}
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Select label="Environment" {...createForm.register('environment')}>
                <option value="Sandbox">Sandbox</option>
                <option value="Development">Development</option>
                <option value="Staging">Staging</option>
              </Select>

              <Input
                label="Scope prefix"
                placeholder="/api/v1/*…"
                spellCheck={false}
                error={createForm.formState.errors.scopeSummary?.message}
                {...createForm.register('scopeSummary')}
              />
            </div>

            <Input
              label="Description"
              placeholder="Short notes on authorization scope…"
              error={createForm.formState.errors.description?.message}
              {...createForm.register('description')}
            />

            <Button type="submit" variant="primary" size="md" className="w-full">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Create project
            </Button>
          </form>
        </Card>
      </div>

      {/* Project Detail Drawer */}
      <Drawer
        open={selectedProject !== null}
        title={selectedProject?.name ?? 'Project details'}
        subtitle={selectedProject?.targetUrl || 'Target URL not configured'}
        onClose={() => setSelectedProject(null)}
      >
        {selectedProject && (
          <div className="space-y-5 text-sm">
            <div className="rounded-md border border-border-muted bg-muted/50 px-3.5 py-2.5 text-xs text-muted-foreground">
              Saved configuration — no scans or HTTP requests have been run
              against this target.
            </div>

            <dl className="space-y-3">
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Environment</dt>
                <dd className="mt-1">
                  <Badge variant="slate">{selectedProject.environment}</Badge>
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Target URL</dt>
                <dd className="mt-1 font-mono text-xs text-foreground">
                  {selectedProject.targetUrl || 'Not set'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Scope summary</dt>
                <dd className="mt-1 font-mono text-xs text-foreground">
                  {selectedProject.scopeSummary || 'Not specified'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Description</dt>
                <dd className="mt-1 text-xs leading-relaxed text-foreground">
                  {selectedProject.description || 'No description provided.'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Created</dt>
                <dd className="mt-1 text-xs tabular-nums text-foreground">
                  {formatDate(selectedProject.createdAt)}
                </dd>
              </div>
            </dl>

            <div className="border-t border-border-muted pt-4">
              <Button
                variant="primary"
                size="md"
                className="w-full"
                onClick={() => {
                  setSelectedProject(null)
                  navigate('/test-configuration')
                }}
              >
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                Configure Target Scope &amp; Policy
              </Button>
            </div>
          </div>
        )}
      </Drawer>

      <ConfirmDialog
        open={confirmTarget !== null}
        title={
          confirmTarget?.type === 'all'
            ? 'Delete all projects?'
            : `Delete "${confirmTarget?.project.name}"?`
        }
        description={
          confirmTarget?.type === 'all'
            ? 'This permanently deletes every project in your account, along with its targets, test identities, and roles.'
            : 'This permanently deletes the project and everything stored inside it. You can recreate it at any time.'
        }
        confirmLabel={confirmTarget?.type === 'all' ? 'Clear all' : 'Delete project'}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmTarget(null)}
      />
    </div>
  )
}

export default Projects
