"""Pydantic contracts for the Phase 5 reporting subsystem.

CamelCase on the wire (matching every other AccessGuard schema). Nothing
here ever serializes artifact filesystem paths or credential material.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import Field

from app.schemas.bac import FindingOut
from app.schemas.common import CamelModel

ReportType = Literal[
    "full_assessment",
    "technical_vulnerability",
    "executive_summary",
    "remediation_focus",
    "test_run",
]

SeverityCategory = Literal[
    "critical", "high", "medium", "low", "informational", "unrated",
]

ArtifactFormat = Literal["pdf", "html", "json"]

REPORT_SCHEMA_VERSION = "1.0"


class ReportCreate(CamelModel):
    report_type: ReportType
    title: str = Field(default="", max_length=200)
    run_ids: list[uuid.UUID] = Field(min_length=1, max_length=25)
    # Optional subset of the selected runs' findings; None = all of them.
    finding_ids: list[uuid.UUID] | None = Field(default=None, max_length=500)


class ReportOut(CamelModel):
    id: uuid.UUID
    project_id: uuid.UUID
    report_type: str
    title: str
    status: str
    version: int
    parent_report_id: uuid.UUID | None
    run_ids: list
    # Which artifact formats exist + their sizes — never the file paths.
    formats: list[str] = Field(default_factory=list)
    artifact_sizes: dict[str, int] = Field(default_factory=dict)
    snapshot_bytes: int = 0
    error: str = ""
    generated_at: datetime | None
    created_by: uuid.UUID | None
    created_at: datetime
    updated_at: datetime


class ReportDetailOut(ReportOut):
    snapshot: dict = Field(default_factory=dict)


class FindingHistoryEventOut(CamelModel):
    id: uuid.UUID
    finding_id: uuid.UUID
    event_type: str
    previous_status: str | None
    new_status: str | None
    user_id: uuid.UUID | None
    username: str | None = None
    detail: dict = Field(default_factory=dict)
    created_at: datetime


class FindingAssignIn(CamelModel):
    # null unassigns; a value must be the project owner (single-actor app).
    assignee_id: uuid.UUID | None = None


class FindingNoteIn(CamelModel):
    note: str = Field(min_length=1, max_length=500)


class SeverityOverrideIn(CamelModel):
    severity: SeverityCategory
    justification: str = Field(min_length=10, max_length=500)


class FindingDetailIn(CamelModel):
    business_impact: str = Field(default="", max_length=2000)


class CorrelationCandidateOut(CamelModel):
    canonical_finding: FindingOut
    duplicate_finding: FindingOut
    match_score: float
    compared_attributes: dict = Field(default_factory=dict)


class CorrelationDecisionIn(CamelModel):
    canonical_id: uuid.UUID
    duplicate_id: uuid.UUID
    decision: Literal["merge", "reject"]
    note: str = Field(default="", max_length=500)


class CorrelationDecisionOut(CamelModel):
    id: uuid.UUID
    canonical_finding_id: uuid.UUID
    duplicate_finding_id: uuid.UUID
    state: str
    match_score: float
    compared_attributes: dict = Field(default_factory=dict)
    decided_at: datetime | None


class RetestOut(CamelModel):
    id: uuid.UUID
    finding_id: uuid.UUID
    run_id: uuid.UUID | None
    status: str
    outcome: str | None
    original_status: str
    comparison: dict = Field(default_factory=dict)
    created_by: uuid.UUID | None
    finalized_at: datetime | None
    created_at: datetime
    updated_at: datetime


class RecentRunOut(CamelModel):
    id: uuid.UUID
    name: str
    status: str
    cases_total: int
    cases_completed: int
    finished_at: datetime | None
    created_at: datetime


class RetestStatsOut(CamelModel):
    total: int = 0
    fixed: int = 0
    still_present: int = 0
    inconclusive: int = 0
    regressed: int = 0
    # null until at least one retest has a definite outcome — never 0%.
    success_rate: float | None = None


class AnalyticsSummaryOut(CamelModel):
    has_assessments: bool
    total_runs: int = 0
    total_findings: int = 0
    by_severity: dict[str, int] = Field(default_factory=dict)
    by_type: dict[str, int] = Field(default_factory=dict)
    by_status: dict[str, int] = Field(default_factory=dict)
    open_count: int = 0
    resolved_count: int = 0
    awaiting_remediation: int = 0
    recent_runs: list[RecentRunOut] = Field(default_factory=list)
    retest: RetestStatsOut = Field(default_factory=RetestStatsOut)
    last_assessment_at: datetime | None = None


class TrendPointOut(CamelModel):
    day: str
    new_findings: int


class RunTrendOut(CamelModel):
    run_id: uuid.UUID
    run_name: str
    finished_at: datetime | None
    new_findings: int


class TrendsOut(CamelModel):
    daily: list[TrendPointOut] = Field(default_factory=list)
    per_run: list[RunTrendOut] = Field(default_factory=list)


class ComparisonSideOut(CamelModel):
    id: uuid.UUID
    name: str
    status: str
    finished_at: datetime | None
    cases_total: int = 0
    findings_total: int = 0
    endpoints_covered: int = 0


class SeverityChangeOut(CamelModel):
    finding: FindingOut
    previous_severity: str | None
    new_severity: str | None


class ComparisonOut(CamelModel):
    run_a: ComparisonSideOut
    run_b: ComparisonSideOut
    new_findings: list[FindingOut] = Field(default_factory=list)
    resolved_findings: list[FindingOut] = Field(default_factory=list)
    persistent_findings: list[FindingOut] = Field(default_factory=list)
    reappearing_findings: list[FindingOut] = Field(default_factory=list)
    severity_changed: list[SeverityChangeOut] = Field(default_factory=list)
    endpoints_only_in_a: list[str] = Field(default_factory=list)
    endpoints_only_in_b: list[str] = Field(default_factory=list)
    endpoints_in_both: list[str] = Field(default_factory=list)
    # True when the two runs selected different endpoints/identities/
    # policies — coverage differences then caveat every row above.
    config_differs: bool = False
    config_differences: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
