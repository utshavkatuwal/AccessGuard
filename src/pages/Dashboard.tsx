import React from 'react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { ServerOff, FolderKanban } from 'lucide-react'
import { useNavigate } from 'react-router-dom'

const Dashboard: React.FC = () => {
  const navigate = useNavigate()

  return (
    <div className="max-w-3xl mx-auto py-12">
      <Card className="p-8 text-center">
        <div className="w-20 h-20 mx-auto mb-6 flex items-center justify-center">
          <ServerOff className="w-8 h-8 text-emerald-400" />
        </div>

        <h2 className="text-2xl font-semibold text-foreground mb-3">No scans yet</h2>

        <p className="text-muted-foreground mb-8">
          Create a project and configure a target to begin security testing.
        </p>

        <div className="space-y-3">
          <Button
            variant="primary"
            size="lg"
            className="w-full sm:w-auto"
            onClick={() => navigate('/projects')}
          >
            <FolderKanban className="w-4 h-4 mr-2" />
            Create first project
          </Button>
          <Button variant="secondary" size="lg" className="w-full sm:w-auto" disabled>
            Import API spec
          </Button>
        </div>
      </Card>
    </div>
  )
}

export default Dashboard