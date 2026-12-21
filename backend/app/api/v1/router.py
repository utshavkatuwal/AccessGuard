"""Versioned API router — all v1 endpoints mounted here."""

from fastapi import APIRouter

from app.api.v1.endpoints import (
    auth,
    inventory,
    projects,
    roles,
    specifications,
    targets,
    test_identities,
)

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(projects.router)
api_router.include_router(targets.router)
api_router.include_router(test_identities.router)
api_router.include_router(roles.router)
api_router.include_router(specifications.router)
api_router.include_router(inventory.router)
