import React from 'react'
import { useNavigate } from 'react-router-dom'
import { FileText, Play } from 'lucide-react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Badge } from '@/components/data-display/Badge'

const Reports: React.FC = () => {
  const navigate = useNavigate()

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border-muted pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-[-0.02em] text-foreground">
              Reports
            </h1>
            <Badge variant="mock" dot>
              Unavailable in Phase 1
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Exportable authorization verification summaries and evidence packages.
          </p>
        </div>
      </div>

      <Card className="p-8 text-center sm:p-12">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-md border border-border-muted bg-muted text-muted-foreground">
          <FileText className="h-5 w-5" aria-hidden="true" />
        </div>

        <h2 className="mt-4 text-lg font-semibold text-foreground">
          Security reports are not available yet
        </h2>
        <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
          Reports will become available after actual authorization testing functionality is
          implemented and at least one verified test run completes. No synthetic reports or
          placeholder downloads are generated in Phase 1.
        </p>

        <div className="mt-6 flex justify-center">
          <Button
            variant="secondary"
            size="md"
            onClick={() => navigate('/test-runs')}
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            View Test Runs
          </Button>
        </div>
      </Card>
    </div>
  )
}

export default Reports
