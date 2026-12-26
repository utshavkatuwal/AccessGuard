# AccessGuard API Reference

## Overview

AccessGuard provides a versioned REST API powered by FastAPI.

| Property | Value |
|---|---|
| API version | v1 |
| Application version | 0.2.0 |
| API prefix | `/api/v1` |
| Health endpoint | `GET /health` |
| Interactive API documentation | `/docs` |
| OpenAPI specification | `/openapi.json` |

The interactive documentation and OpenAPI specification are disabled in production.

## API Modules

The v1 API router registers the following modules:

| Module | Responsibility |
|---|---|
| Authentication | User authentication and session management |
| Projects | Project management |
| Targets | Target configuration |
| Test identities | Test identity management |
| Roles | Role management |
| Specifications | API specification validation and import |
| Inventory | Endpoint inventory management |
| Credentials | Credential management |
| Ownership | Ownership configuration |
| Policies | Access-control policy management |
| Test runs | Security test execution |
| Findings | Finding management and retesting |
| Reports | Report generation and downloads |
| Analytics | Project analytics |

## Verified Endpoints

All paths below are relative to the API prefix `/api/v1`.

### Authentication

| Method | Path |
|---|---|
| POST | `/login` |
| POST | `/logout` |
| GET | `/me` |

### Projects

| Method | Path |
|---|---|
| GET | `/projects` |
| POST | `/projects` |
| GET | `/projects/{project_id}` |
| PATCH | `/projects/{project_id}` |
| DELETE | `/projects/{project_id}` |

### Analytics

| Method | Path |
|---|---|
| GET | `/projects/{project_id}/analytics/summary` |
| GET | `/projects/{project_id}/analytics/trends` |
| GET | `/projects/{project_id}/analytics/comparison` |

### Endpoint Inventory

| Method | Path |
|---|---|
| GET | `/projects/{project_id}/endpoints` |
| POST | `/projects/{project_id}/endpoints` |
| GET | `/endpoints/summary` |
| GET | `/endpoints/{endpoint_id}` |
| PATCH | `/endpoints/{endpoint_id}` |
| DELETE | `/endpoints/{endpoint_id}` |

### Findings

| Method | Path |
|---|---|
| GET | `/findings` |
| GET | `/findings/correlations` |
| POST | `/findings/correlations/decision` |
| GET | `/findings/{finding_id}` |
| GET | `/findings/{finding_id}/history` |
| PATCH | `/findings/{finding_id}` |
| PUT | `/findings/{finding_id}/assign` |
| POST | `/findings/{finding_id}/notes` |
| PUT | `/findings/{finding_id}/severity-override` |
| PUT | `/findings/{finding_id}/business-impact` |
| POST | `/findings/{finding_id}/retest` |
| GET | `/findings/{finding_id}/retests` |
| GET | `/retests/{retest_id}` |

### Reports

| Method | Path |
|---|---|
| GET | `/projects/{project_id}/reports` |
| POST | `/projects/{project_id}/reports` |
| GET | `/reports/{report_id}` |
| POST | `/reports/{report_id}/regenerate` |
| GET | `/reports/{report_id}/download` |

### Specifications

| Method | Path |
|---|---|
| POST | `/projects/{project_id}/specifications/validate` |
| POST | `/projects/{project_id}/specifications/text` |
| POST | `/projects/{project_id}/specifications` |
| GET | `/projects/{project_id}/specifications` |
| GET | `/specifications/{specification_id}` |
| DELETE | `/specifications/{specification_id}` |

### Test Runs

| Method | Path |
|---|---|
| GET | `/test-runs` |
| POST | `/test-runs` |
| GET | `/test-runs/{run_id}` |
| POST | `/test-runs/{run_id}/cancel` |

## Additional Resource Modules

The following modules are also registered in the v1 router:

- Targets
- Test identities
- Roles
- Credentials
- Ownership
- Policies

Their complete endpoint paths and request/response schemas should be consulted in the generated OpenAPI specification.

## Security Considerations

- The application configures CORS using explicit allowed origins.
- Cross-origin credentials are enabled only with configured origins.
- CSRF middleware is installed.
- Security headers middleware is installed.
- The API uses centralized exception handlers.
- API documentation and the OpenAPI specification are disabled in production.

Clients should follow the authentication and CSRF requirements implemented by the application.

## Discovering the API Schema

In non-production environments, the following resources are available:

- Swagger UI: `/docs`
- OpenAPI JSON: `/openapi.json`

These resources provide the authoritative operation definitions, parameter requirements, and request/response schemas.

## Notes

This document is an API overview, not a replacement for the generated OpenAPI specification.

Endpoint availability, authentication requirements, validation rules, and response schemas should always be verified against the running application.
