"""BAC execution worker — a separate process from the API.

Run:  python -m app.bac.worker

Responsibilities:
- Claim pending test_runs with FOR UPDATE SKIP LOCKED (safe with
  multiple workers, never blocks the API).
- Re-validate authorization, scope, and configuration server-side; a run
  that fails validation becomes "failed" with a reason — the API's
  validation is advisory, this one is authoritative.
- Generate test cases, execute them with bounded concurrency and a
  per-run execution budget, honour cancellation, evaluate evidence,
  classify, persist findings.
- On startup, any run orphaned in validating/running by a previous
  worker is marked "failed" (restart-safe; history is never lost).

Long-running work never happens inside an HTTP handler: the API only
creates, reads, and requests cancellation.
"""

from __future__ import annotations

import asyncio
import logging
import os
import signal
import sys
import time
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.bac import analysis, credentials, evidence as evidence_mod
from app.bac.classification import classify_probe
from app.bac.execution import ExecutionResult, ScopedClient, gather_bounded
from app.bac.generation import generate_cases
from app.bac.scope import ScopeGate
from app.core.config import get_settings
from app.core.database import SessionLocal
from app.models.endpoint import Endpoint
from app.models.identity import TestIdentity
from app.models.ownership import ResourceOwnership
from app.models.policy import AuthorizationPolicy
from app.models.project import AuthorizedTarget
from app.models.test_run import TestCase, TestRun
from app.repositories import audit_repo

logger = logging.getLogger("accessguard.bac.worker")

_SHUTDOWN = False


def _handle_signal(signum, _frame) -> None:
    global _SHUTDOWN
    _SHUTDOWN = True
    logger.info("Shutdown signal received; finishing current run…")


# ── Run claiming ────────────────────────────────────────────────────────


def mark_orphaned_runs(db: Session) -> int:
    """Fail runs left mid-flight by a previous worker (restart-safe)."""
    orphans = list(
        db.execute(
            select(TestRun).where(
                TestRun.status.in_(["validating", "running"])
            )
        ).scalars()
    )
    for run in orphans:
        run.status = "failed"
        run.error = "Worker restarted while the run was in progress."
        run.finished_at = run.finished_at or _now()
        _finalize_retests(db, run)
    if orphans:
        db.commit()
        logger.warning("Marked %d orphaned run(s) as failed.", len(orphans))
    return len(orphans)


def _now():
    from datetime import datetime, timezone
    return datetime.now(timezone.utc)


def claim_run(db: Session) -> TestRun | None:
    """Atomically claim one pending run (SKIP LOCKED → multi-worker safe)."""
    run = db.execute(
        select(TestRun)
        .where(TestRun.status == "pending")
        .order_by(TestRun.created_at)
        .limit(1)
        .with_for_update(skip_locked=True)
    ).scalars().first()
    if run is None:
        return None
    if run.cancel_requested:
        # Cancelled before the worker ever picked it up: close it out
        # without executing anything.
        run.status = "cancelled"
        run.finished_at = _now()
        db.commit()
        return None
    run.status = "validating"
    run.started_at = _now()
    run.error = ""
    db.commit()
    db.refresh(run)
    return run


def _request_cancelled(db: Session, run_id: uuid.UUID) -> bool:
    db.expire_all()
    flag = db.execute(
        select(TestRun.cancel_requested).where(TestRun.id == run_id)
    ).scalar()
    return bool(flag)


def _set_status(db: Session, run: TestRun, status: str, error: str = "") -> None:
    run.status = status
    if error:
        run.error = error
    if status in ("completed", "completed_with_errors", "failed", "cancelled"):
        run.finished_at = _now()
    db.commit()
    if status in ("completed", "completed_with_errors", "failed", "cancelled"):
        # Phase 5: retest outcomes — committed separately so a
        # bookkeeping failure never rolls back the run status.
        _finalize_retests(db, run)


def _recount(db: Session, run: TestRun) -> dict:
    cases = list(
        db.execute(
            select(TestCase).where(TestCase.run_id == run.id)
        ).scalars()
    )
    counts = {
        "allowed": 0, "denied": 0, "confirmed": 0, "potential": 0,
        "inconclusive": 0, "errors": 0, "total": len(cases),
    }
    for case in cases:
        if case.outcome == "allowed":
            counts["allowed"] += 1
        elif case.outcome == "denied":
            counts["denied"] += 1
        elif case.outcome == "confirmed_violation":
            counts["confirmed"] += 1
        elif case.outcome == "potential_weakness":
            counts["potential"] += 1
        elif case.outcome == "execution_error":
            counts["errors"] += 1
        else:
            counts["inconclusive"] += 1
    run.counts = counts
    run.cases_total = len(cases)
    run.cases_completed = sum(
        1 for c in cases if c.status == "complete"
    )
    db.commit()
    return counts


# ── Validation ──────────────────────────────────────────────────────────


class RunValidationError(Exception):
    pass


def _load_run_inputs(db: Session, run: TestRun):
    """Re-load and re-validate everything from the config snapshot."""
    snapshot = run.config_snapshot or {}
    target_id = snapshot.get("target_id")
    if not target_id:
        raise RunValidationError("Run has no target in its configuration.")
    target = db.get(AuthorizedTarget, uuid.UUID(str(target_id)))
    if target is None or target.project_id != run.project_id:
        raise RunValidationError("Authorized target no longer exists.")

    # Scope: static + DNS check at validation time (re-checked per
    # connection inside the transport during execution).
    settings = get_settings()
    gate = ScopeGate(settings, target)
    static = gate.check_base()
    if static.blocked:
        raise RunValidationError(
            f"Target URL is out of scope: {static.message}"
        )
    from urllib.parse import urlsplit
    parts = urlsplit(target.base_url)
    host = (parts.hostname or "").lower()
    port = parts.port or (443 if parts.scheme == "https" else 80)
    dynamic = gate.check_connection(host, port)
    if dynamic.blocked:
        raise RunValidationError(
            f"Target address rejected by scope enforcement: {dynamic.message}"
        )

    # Endpoint selection (endpoint ids validated against the project).
    endpoint_ids = [uuid.UUID(str(e)) for e in snapshot.get("endpoint_ids", [])]
    endpoints = list(
        db.execute(
            select(Endpoint).where(
                Endpoint.project_id == run.project_id,
                Endpoint.id.in_(endpoint_ids) if endpoint_ids else True,
            )
        ).scalars()
    ) if endpoint_ids else list(
        db.execute(
            select(Endpoint).where(Endpoint.project_id == run.project_id)
        ).scalars()
    )
    if not endpoints:
        raise RunValidationError(
            "No endpoints selected (or none exist in the project inventory)."
        )

    # Identities: every selected subject must exist in the project and
    # carry a configured credential (anonymous probes excepted).
    identity_ids = [uuid.UUID(str(i)) for i in snapshot.get("identity_ids", [])]
    identities = list(
        db.execute(
            select(TestIdentity)
            .options(selectinload(TestIdentity.credential))
            .where(
                TestIdentity.project_id == run.project_id,
                TestIdentity.id.in_(identity_ids) if identity_ids else True,
            )
        ).scalars()
    ) if identity_ids else list(
        db.execute(
            select(TestIdentity)
            .options(selectinload(TestIdentity.credential))
            .where(TestIdentity.project_id == run.project_id)
        ).scalars()
    )
    subjects = [i for i in identities if i.credential is not None]
    if not subjects:
        raise RunValidationError(
            "No selected test identity has a configured credential."
        )

    # Credential decryptability: refuse to start a run we cannot auth with.
    for identity in subjects:
        try:
            credentials.decrypt_payload(
                settings, identity.credential.encrypted_payload
            )
        except credentials.CredentialEncryptionUnavailable as exc:
            raise RunValidationError(str(exc)) from exc
        except credentials.CredentialDecryptionError as exc:
            raise RunValidationError(
                f"Credential for identity '{identity.name}' cannot be "
                "decrypted; re-enter it before running."
            ) from exc

    ownerships = list(
        db.execute(
            select(ResourceOwnership).where(
                ResourceOwnership.project_id == run.project_id
            )
        ).scalars()
    )
    policy_ids = [uuid.UUID(str(p)) for p in snapshot.get("policy_ids", [])]
    policies: list[AuthorizationPolicy] = []
    if policy_ids:
        policies = list(
            db.execute(
                select(AuthorizationPolicy)
                .options(selectinload(AuthorizationPolicy.rules))
                .where(
                    AuthorizationPolicy.project_id == run.project_id,
                    AuthorizationPolicy.id.in_(policy_ids),
                )
            ).scalars()
        )
    else:
        policies = list(
            db.execute(
                select(AuthorizationPolicy)
                .options(selectinload(AuthorizationPolicy.rules))
                .where(
                    AuthorizationPolicy.project_id == run.project_id,
                    AuthorizationPolicy.enabled.is_(True),
                )
            ).scalars()
        )

    return {
        "settings": settings,
        "target": target,
        "gate": gate,
        "endpoints": endpoints,
        "identities": identities,
        "ownerships": ownerships,
        "policies": policies,
        "identity_ids": identity_ids,
        "endpoint_ids": endpoint_ids,
        "modification_testing": bool(snapshot.get("modification_testing")),
    }


# ── Execution ───────────────────────────────────────────────────────────


class RunExecutor:
    """Executes one run's cases against one target."""

    def __init__(self, db: Session, run: TestRun, inputs: dict) -> None:
        self.db = db
        self.run = run
        self.inputs = inputs
        self.settings = inputs["settings"]
        self.gate: ScopeGate = inputs["gate"]
        self.client = ScopedClient(gate=self.gate, settings=self.settings)
        self.base_url = inputs["target"].base_url.rstrip("/")
        self.auth_cache: dict[uuid.UUID, dict[str, str]] = {}
        # Baseline results from control cases, keyed by endpoint id.
        self.control_results: dict[uuid.UUID, ExecutionResult] = {}
        self.control_outcomes: dict[tuple, str] = {}
        self.executions_used = 0
        self.max_executions = self.settings.bac_max_executions_per_run

    # ── request building ──────────────────────────────────────────────

    def _headers_for(self, identity: TestIdentity | None) -> dict[str, str]:
        if identity is None:
            return {}
        if identity.id in self.auth_cache:
            return dict(self.auth_cache[identity.id])
        if identity.credential is None:
            return {}
        payload = credentials.decrypt_payload(
            self.settings, identity.credential.encrypted_payload
        )
        auth_type = identity.credential.auth_type
        headers, _note = credentials.build_auth_material(auth_type, payload)
        self.auth_cache[identity.id] = headers
        # NOTE: never logged, never persisted — only held in memory for
        # the duration of this run.
        return dict(headers)

    def _url(self, case: TestCase) -> str:
        path = case.path if case.path.startswith("/") else "/" + case.path
        return f"{self.base_url}{path}"

    # ── single case execution ─────────────────────────────────────────

    async def _send(
        self, case: TestCase, identity: TestIdentity | None,
        step: str, body: bytes | None = None,
        method: str | None = None,
    ) -> ExecutionResult:
        if self.executions_used >= self.max_executions:
            return ExecutionResult(
                ok=False, error_code="budget_exhausted",
                error="Per-run execution budget exhausted.",
                method=(method or case.method), url=self._url(case),
            )
        self.executions_used += 1
        headers = self._headers_for(identity)
        if body is not None:
            headers.setdefault("Content-Type", "application/json")
        return await self.client.execute(
            method or case.method, self._url(case),
            headers=headers, body=body,
        )

    async def _execute_case(self, case: TestCase) -> None:
        subject = self._identity(case.subject_identity_id)
        result: ExecutionResult
        pre: ExecutionResult | None = None
        post: ExecutionResult | None = None

        if case.case_type == "missing_auth" and case.subject_identity_id is None:
            # Anonymous probe: deliberately no auth headers.
            result = await self._send(case, None, "probe")
        elif case.case_type == "modification":
            # Reversible modification: read the resource before and after
            # (GET) so a confirmed finding requires a verified state
            # change, not merely a 2xx on the write.
            pre = await self._send(case, subject, "pre_check", method="GET")
            result = await self._send(
                case, subject, "probe", body=b"{}"
            )
            post = await self._send(case, subject, "post_check", method="GET")
        else:
            result = await self._send(case, subject, "probe")

        case.status = "complete"
        self.db.flush()

        execution = evidence_mod.record_execution(
            self.db, case, result, subject_identity_id=case.subject_identity_id
        )
        if pre is not None:
            evidence_mod.record_execution(
                self.db, case, pre, step="pre_check",
                subject_identity_id=case.subject_identity_id,
            )
        if post is not None:
            evidence_mod.record_execution(
                self.db, case, post, step="post_check",
                subject_identity_id=case.subject_identity_id,
            )

        # Pair with the matching control for this case type/endpoint.
        control_exec = self.control_results.get(case.endpoint_id)
        control_passed = self._control_passed(case)

        comparison = analysis.compare(
            probe=result,
            control=control_exec,
            expected=case.expected,
            resource_identifier=case.resource_identifier,
            owner_subject=self._owner_subject(case),
        )
        if case.case_type == "modification" and pre is not None and post is not None:
            comparison.update(analysis.state_change_evidence(pre, post))

        classification = classify_probe(
            case_type=case.case_type,
            expected=case.expected,
            comparison=comparison,
            control_passed=control_passed,
            method=case.method,
            path=case.path,
        )
        case.outcome = classification.outcome
        case.detail = {
            **(case.detail or {}),
            "classification": classification.detail,
            "status": result.status,
        }

        evidence_row = evidence_mod.record_evidence(
            self.db, case, execution, case.expected, classification, comparison
        )
        if classification.create_finding and not case.control:
            evidence_mod.upsert_finding(
                self.db,
                case=case,
                project_id=self.run.project_id,
                run_id=self.run.id,
                classification=classification,
                comparison=comparison,
                evidence=evidence_row,
                subject_label=self._subject_label(case),
                owner_label=self._owner_subject(case),
            )
        self.db.commit()

    def _identity(self, identity_id: uuid.UUID | None) -> TestIdentity | None:
        if identity_id is None:
            return None
        for identity in self.inputs["identities"]:
            if identity.id == identity_id:
                return identity
        return None

    def _owner_subject(self, case: TestCase) -> str:
        peer = self._identity(case.peer_identity_id)
        return peer.subject_identifier if peer else ""

    def _subject_label(self, case: TestCase) -> str:
        subject = self._identity(case.subject_identity_id)
        if subject is None:
            return "anonymous"
        role = getattr(subject, "role", None)
        role_name = role.name if role is not None else ""
        return f"{subject.name}" + (f" ({role_name})" if role_name else "")

    def _control_passed(self, case: TestCase) -> bool | None:
        """True/False when a control ran for this endpoint, else None."""
        key = (case.endpoint_id, case.case_type)
        if key in self.control_outcomes:
            outcome = self.control_outcomes[key]
            return outcome == "allowed"
        # Fall back to any control for this endpoint (object-level
        # control covers horizontal/modification probes too).
        for (endpoint_id, _type), outcome in self.control_outcomes.items():
            if endpoint_id == case.endpoint_id:
                return outcome == "allowed"
        return None

    # ── run orchestration ─────────────────────────────────────────────

    async def run_all(self, cases: list[TestCase]) -> str:
        """Execute controls first, then probes. Returns final status."""
        controls = [c for c in cases if c.control]
        probes = [c for c in cases if not c.control]

        # Phase 1: controls (establish baselines; bounded concurrency).
        if _request_cancelled(self.db, self.run.id):
            return "cancelled"
        await self._run_batch(controls)

        # Phase 2: probes.
        if _request_cancelled(self.db, self.run.id):
            return "cancelled"
        await self._run_batch(probes)

        if _request_cancelled(self.db, self.run.id):
            return "cancelled"
        counts = _recount(self.db, self.run)
        if counts["errors"] > 0:
            return "completed_with_errors"
        return "completed"

    async def _run_batch(self, batch: list[TestCase]) -> None:
        if not batch:
            return
        sem = asyncio.Semaphore(max(1, self.settings.bac_max_concurrency))

        async def one(case: TestCase) -> None:
            if _SHUTDOWN or _request_cancelled(self.db, self.run.id):
                return
            if self.executions_used >= self.max_executions:
                case.status = "skipped"
                case.outcome = "inconclusive"
                case.detail = {**(case.detail or {}),
                               "reason": "execution budget exhausted"}
                self.db.commit()
                return
            async with sem:
                try:
                    await self._execute_case(case)
                except Exception as exc:  # keep the run alive
                    logger.exception("Case %s failed", case.id)
                    case.status = "complete"
                    case.outcome = "execution_error"
                    case.detail = {**(case.detail or {}),
                                   "error": f"{type(exc).__name__}: {exc}"[:500]}
                    self.db.commit()

        # Controls run first-in-batch; probes use results established above.
        for chunk_start in range(0, len(batch), 8):
            chunk = batch[chunk_start:chunk_start + 8]
            await gather_bounded([one(c) for c in chunk], 8)
            # Record control outcomes for pairing.
            for case in chunk:
                if case.control:
                    self.control_outcomes[
                        (case.endpoint_id, case.case_type)
                    ] = case.outcome
                    if case.endpoint_id not in self.control_results:
                        exec_row = next(
                            (e for e in case.executions
                             if e.step in ("probe", "control_baseline")), None
                        )
                        if exec_row is not None:
                            self.control_results[case.endpoint_id] = \
                                ExecutionResult(
                                    ok=True,
                                    status=exec_row.response_status,
                                    body_excerpt=exec_row.response_excerpt,
                                    url=exec_row.request_url,
                                    method=exec_row.request_method,
                                )
            # Persist progress so the UI can show live counts.
            _recount(self.db, self.run)


# ── Run processing ──────────────────────────────────────────────────────


async def process_run(run_id: uuid.UUID) -> None:
    db = SessionLocal()
    try:
        run = db.get(TestRun, run_id)
        if run is None:
            return
        if run.cancel_requested:
            # Cancelled before processing began: never send anything.
            _set_status(db, run, "cancelled")
            audit_repo.record(
                db, user_id=run.created_by, action="run.cancelled",
                entity_type="test_run", entity_id=str(run.id),
                payload={"phase": "before_execution"},
            )
            db.commit()
            return
        try:
            inputs = _load_run_inputs(db, run)
        except RunValidationError as exc:
            _set_status(db, run, "failed", str(exc))
            audit_repo.record(
                db, user_id=run.created_by, action="run.failed",
                entity_type="test_run", entity_id=str(run.id),
                payload={"reason": str(exc)},
            )
            db.commit()
            return

        # Generate cases (explicit expectations only).
        cases = generate_cases(
            run_id=run.id,
            endpoints=inputs["endpoints"],
            identities=inputs["identities"],
            ownerships=inputs["ownerships"],
            policies=inputs["policies"],
            selected_identity_ids=inputs["identity_ids"],
            endpoint_ids=inputs["endpoint_ids"],
            modification_testing=inputs["modification_testing"],
        )
        if not cases:
            _set_status(
                db, run, "failed",
                "No test cases could be generated from the current "
                "configuration (select identities with credentials, "
                "ownership records, or role-gated policies).",
            )
            return
        for case in cases:
            db.add(case)
        db.commit()
        _recount(db, run)

        run.status = "running"
        db.commit()

        executor = RunExecutor(db, run, inputs)
        final_status = await executor.run_all(cases)

        if final_status == "cancelled":
            # Skip anything still pending; history is preserved.
            for case in cases:
                if case.status == "pending":
                    case.status = "skipped"
            db.commit()
            _recount(db, run)
            _set_status(db, run, "cancelled")
        else:
            _set_status(db, run, final_status)
        audit_repo.record(
            db, user_id=run.created_by, action=f"run.{final_status}",
            entity_type="test_run", entity_id=str(run.id),
            payload={"counts": run.counts},
        )
        db.commit()
    finally:
        db.close()


def _finalize_retests(db: Session, run: TestRun) -> None:
    """Phase 5: compute retest outcomes for a terminal run.

    Bookkeeping only — a failure here must never fail the run itself.
    """
    try:
        from app.reporting.services import retest as retest_service

        retest_service.finalize_for_run(db, run)
        db.commit()
    except Exception:  # noqa: BLE001 — defensive isolation
        logger.exception("Retest finalization failed for run %s", run.id)
        db.rollback()


# ── Main loop ──────────────────────────────────────────────────────────


def main() -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(name)s %(levelname)s %(message)s",
        stream=sys.stdout,
    )
    signal.signal(signal.SIGTERM, _handle_signal)
    signal.signal(signal.SIGINT, _handle_signal)
    settings = get_settings()

    if not settings.credentials_encryption_key:
        logger.warning(
            "CREDENTIALS_ENCRYPTION_KEY is not set: runs that need "
            "credentials will fail validation (no plaintext fallback)."
        )

    db = SessionLocal()
    try:
        mark_orphaned_runs(db)
    finally:
        db.close()

    logger.info(
        "BAC worker started (concurrency=%d, budget=%d, poll=%.1fs).",
        settings.bac_max_concurrency,
        settings.bac_max_executions_per_run,
        settings.bac_worker_poll_seconds,
    )

    while not _SHUTDOWN:
        db = SessionLocal()
        try:
            run = claim_run(db)
        finally:
            db.close()
        if run is None:
            time.sleep(settings.bac_worker_poll_seconds)
            continue
        logger.info("Claimed run %s (%s)", run.id, run.name)
        try:
            asyncio.run(process_run(run.id))
        except Exception:
            logger.exception("Run %s crashed", run.id)
            db = SessionLocal()
            try:
                crashed = db.get(TestRun, run.id)
                if crashed is not None and crashed.status in (
                    "validating", "running"
                ):
                    _set_status(
                        db, crashed, "failed",
                        "Worker error while executing the run.",
                    )
                    _finalize_retests(db, crashed)
            finally:
                db.close()

    logger.info("BAC worker stopped.")
    return 0


if __name__ == "__main__":
    # Ensure app modules resolve when run as `python -m app.bac.worker`.
    sys.path.insert(0, os.path.dirname(os.path.dirname(
        os.path.dirname(os.path.abspath(__file__))
    )))
    raise SystemExit(main())
