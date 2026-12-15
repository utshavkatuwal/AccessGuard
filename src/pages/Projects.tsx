import React, { useState } from 'react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Input } from '@/components/forms/Input'
import { Plus, Trash2 } from 'lucide-react'

const Projects: React.FC = () => {
  const [projects, setProjects] = useState<
    { id: number; name: string; description: string }[]
  >([
    {
      id: 1,
      name: 'Production API',
      description: 'Main production API endpoint',
    },
  ])

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')

  const handleDelete = (id: number) => {
    setProjects(projects.filter((p) => p.id !== id))
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    setProjects([
      ...projects,
      { id: Date.now(), name: name.trim(), description: description.trim() },
    ])
    setName('')
    setDescription('')
  }

  return (
    <div className="max-w-3xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-xl font-semibold text-foreground">Projects</h2>
        <Button variant="ghost" size="sm" onClick={() => setProjects([])}>
          Clear all
        </Button>
      </div>

      <Card className="p-6">
        {projects.length === 0 ? (
          <p className="text-muted-foreground mb-6">
            No projects found. Create your first project to begin security testing.
          </p>
        ) : (
          <ul className="space-y-3">
            {projects.map((project) => (
              <li
                key={project.id}
                className="flex items-center justify-between p-4 rounded-lg border border-border-muted hover:bg-muted transition-colors"
              >
                <div>
                  <p className="font-medium text-foreground">{project.name}</p>
                  {project.description && (
                    <p className="text-sm text-muted-foreground">{project.description}</p>
                  )}
                </div>
                <button
                  onClick={() => handleDelete(project.id)}
                  className="p-2 rounded-lg text-muted-foreground hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                  aria-label={`Delete ${project.name}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-6 pt-6 border-t border-border-muted">
          <h3 className="text-base font-medium text-foreground mb-3">Create project</h3>
          <form onSubmit={handleSubmit} className="space-y-3">
            <Input
              label="Project name"
              type="text"
              placeholder="Project name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
            <Input
              label="Description"
              type="text"
              placeholder="Description (optional)"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <Button type="submit" variant="primary" size="sm">
              <Plus className="w-4 h-4 mr-2" />
              Create project
            </Button>
          </form>
        </div>
      </Card>
    </div>
  )
}

export default Projects