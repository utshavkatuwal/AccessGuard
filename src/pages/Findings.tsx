import React from 'react'
import { useNavigate } from 'react-router-dom'
import { ShieldAlert, SlidersHorizontal } from 'lucide-react'
import { Card } from '@/components/panels/Card'
import { Button } from '@/components/actions/Button'
import { Badge } from '@/components/data-display/Badge'

const findingSchemaFields = [
  {
    field: 'Finding Title',
    detail: 'Concise summary of the verified access control failure.',
  },
  {
    field: 'Affected Endpoint',
    detail: 'HTTP method, normalized route path, and object parameter tested.',
  },
  {
    field: 'Vulnerability Category',
    detail: 'IDOR / BOLA, Horizontal Escalation, Vertical Escalation, or Missing Auth.',
  },
  {
    field: 'Evidence',
    detail: 'Sanitized HTTP request/response pairs comparing expected vs observed status.',
  },
  {
    field: 'Description',
    detail: 'Authorization boundary gap and affected subject roles.',
  },
  {
    field: 'Remediation',
    detail: 'Actionable object-ownership or role-enforcement guidance.',
  },
] as const

const Findings: React.FC = () => {
  const navigate = useNavigate()

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border-muted pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-[-0.02em] text-foreground">
              Findings
            </h1>
            <Badge variant="mock" dot>
              Unavailable in Phase 1
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Verified Broken Access Control findings, HTTP evidence, and remediation
            guidance.
          </p>
        </div>
      </div>

      <Card className="p-8 text-center sm:p-10">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-md border border-border-muted bg-muted text-muted-foreground">
          <ShieldAlert className="h-5 w-5" aria-hidden="true" />
        </div>

        <h2 className="mt-4 text-lg font-semibold text-foreground">
          No security findings recorded
        </h2>
        <p className="mx-auto mt-1.5 max-w-lg text-sm leading-relaxed text-muted-foreground">
          AccessGuard never fabricates vulnerabilities or severity ratings. Findings will
          populate here only after real authorization assessments execute against an
          authorized target.
        </p>

        <div className="mt-5 flex justify-center">
          <Button
            variant="secondary"
            size="md"
            onClick={() => navigate('/test-configuration')}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            Configure Target &amp; Policy
          </Button>
        </div>
      </Card>

      <section aria-labelledby="finding-schema-heading">
        <h2 id="finding-schema-heading" className="mb-3 text-sm font-semibold text-foreground">
          Finding Record Structure (Phase 2 Preview)
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {findingSchemaFields.map((item) => (
            <Card key={item.field} className="p-4">
              <p className="text-xs font-semibold text-foreground">{item.field}</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {item.detail}
              </p>
            </Card>
          ))}
        </div>
      </section>
    </div>
  )
}

export default Findings
