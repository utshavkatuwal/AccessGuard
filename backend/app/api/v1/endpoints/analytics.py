"""Analytics endpoints (Phase 5): summary, trends, run comparison.

All values are computed from persisted rows at request time — no cached
or fabricated metrics. Owner-scoped through the project (404 on foreign).
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Query

from app.core.dependencies import CurrentUserDep, DbDep
from app.reporting.schemas import (
    AnalyticsSummaryOut,
    ComparisonOut,
    TrendsOut,
)
from app.reporting.services import analytics

router = APIRouter(tags=["analytics"])


@router.get("/projects/{project_id}/analytics/summary",
            response_model=AnalyticsSummaryOut)
def summary(project_id: uuid.UUID, user_id: CurrentUserDep,
            db: DbDep) -> AnalyticsSummaryOut:
    return analytics.analytics_summary(db, user_id, project_id)


@router.get("/projects/{project_id}/analytics/trends",
            response_model=TrendsOut)
def trends(project_id: uuid.UUID, user_id: CurrentUserDep,
           db: DbDep) -> TrendsOut:
    return analytics.trends(db, user_id, project_id)


@router.get("/projects/{project_id}/analytics/comparison",
            response_model=ComparisonOut)
def comparison(
    project_id: uuid.UUID, user_id: CurrentUserDep, db: DbDep,
    run_a: uuid.UUID = Query(..., alias="runA"),
    run_b: uuid.UUID = Query(..., alias="runB"),
) -> ComparisonOut:
    return analytics.compare_runs(db, user_id, project_id, run_a, run_b)
