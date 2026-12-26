# AccessGuard Security Testing Guide

This guide describes the security testing principles contributors should
follow when working on AccessGuard.

## 1. Authorization and Scope

- Only test applications and systems you own or have explicit permission to assess.
- Verify that every target is within the authorized scope.
- Never assume that a reachable endpoint is automatically authorized for testing.
- Do not attempt to bypass configured scope restrictions.

## 2. Authentication Testing

Verify that:

- Unauthenticated requests cannot access protected resources.
- Invalid or expired sessions are rejected.
- Session termination invalidates the associated session.
- Authentication failures do not expose sensitive information.

## 3. Broken Access Control Testing

Test for:

- Horizontal privilege escalation.
- Vertical privilege escalation.
- Insecure Direct Object References (IDOR).
- Broken Object Level Authorization (BOLA).
- Missing authorization checks.

Use separate test identities and controlled resources when validating access boundaries.

## 4. SSRF and Network Safety

- Validate target addresses before outbound requests.
- Re-check resolved addresses to reduce DNS rebinding risks.
- Reject destinations outside the authorized scope.
- Never use production infrastructure for uncontrolled testing.

## 5. Test Data and Secrets

- Never commit passwords, API tokens, session cookies, or private keys.
- Use synthetic credentials and isolated test environments.
- Redact sensitive values from logs and reports.
- Clean up temporary test data after testing.

## 6. Regression Testing

After security-related changes:

1. Run the relevant backend tests.
2. Run frontend unit tests when applicable.
3. Run integration tests for affected workflows.
4. Verify that existing security controls still work.
5. Document any remaining limitations.

## 7. Reporting Security Issues

Report vulnerabilities responsibly.

Include:

- Affected component.
- Reproduction conditions.
- Expected versus actual behavior.
- Relevant sanitized evidence.
- Suggested remediation where possible.

Do not publish sensitive exploit details or real user data.
