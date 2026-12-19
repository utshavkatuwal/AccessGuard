import React from 'react'
import { useNavigate } from 'react-router-dom'
import { Clock, Play, SlidersHorizontal } from 'lucide-react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Badge } from '@/components/data-display/Badge'
import { PageHeader } from '@/components/layout/PageHeader'

const TestRuns: React.FC = () => {
  const navigate = useNavigate()

  return (
    <div className="space-y-6">
      <PageHeader
        title="Test Runs"
        description="Execution queue, timestamps, target scopes, and run history for authorization assessments."
        badge={
          <Badge variant="slate" dot>
            Scanner not connected
          </Badge>
        }
        actions={
          <Button
            variant="secondary"
            size="md"
            disabled
            title="Scanner execution workers connect in Phase 2"
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            Start Test Run
          </Button>
        }
      />

      <Card variant="titanium" className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-muted/60">
              <tr className="border-b border-border-muted text-left text-xs font-medium text-muted-foreground">
                <th scope="col" className="px-4 py-3">
                  Run ID
                </th>
                <th scope="col" className="px-4 py-3">
                  Test Scope
                </th>
                <th scope="col" className="px-4 py-3">
                  Execution Status
                </th>
                <th scope="col" className="px-4 py-3">
                  Started
                </th>
                <th scope="col" className="px-4 py-3">
                  Completed
                </th>
                <th scope="col" className="px-4 py-3 text-right">
                  Results
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td colSpan={6} className="px-6 py-14 text-center">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-md border border-border-muted bg-muted text-muted-foreground">
                    <Clock className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h2 className="mt-4 text-base font-semibold text-foreground">
                    No test runs available.
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
                    Security test execution connects with the Phase 2 scanner worker.
                    Once connected, each run&apos;s scope, timestamps, execution status,
                    and linked findings will appear in this log.
                  </p>
                  <div className="mt-5 flex justify-center">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => navigate('/test-configuration')}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                      Review Test Configuration
                    </Button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}

export default TestRuns
