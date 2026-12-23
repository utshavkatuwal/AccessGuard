"""Phase 5 reporting subsystem — snapshot-first report generation.

Separation of concerns:
  services/    data preparation (snapshots), orchestration, analytics,
               correlation, retest, severity methodology
  generators/  document rendering (PDF / HTML / JSON) — reads snapshots only
  templates/   Jinja2 HTML template (autoescaped)
  schemas.py   Pydantic contracts
"""
