"""Versioned API router — all v1 endpoints mounted here."""

from fastapi import APIRouter

from app.api.v1.endpoints import (
    analytics,
    auth,
    credentials,
    findings,
    inventory,
    ownership,
    policies,
    projects,
    reports,
    roles,
    specifications,
    targets,
    test_identities,
    test_runs,
)

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(projects.router)
api_router.include_router(targets.router)
api_router.include_router(test_identities.router)
api_router.include_router(roles.router)
api_router.include_router(specifications.router)
api_router.include_router(inventory.router)
api_router.include_router(credentials.router)
api_router.include_router(ownership.router)
api_router.include_router(policies.router)
api_router.include_router(test_runs.router)
api_router.include_router(findings.router)
api_router.include_router(reports.router)
api_router.include_router(analytics.router)
