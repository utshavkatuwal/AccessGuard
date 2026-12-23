"""Professional PDF report rendering (Phase 5, ReportLab).

Design goals from the spec: clean typography, consistent headers and
footers with page numbers, tables that wrap long content, clear finding
classifications, readable request/response evidence, proper page breaks,
a professional cover page, and no clipped or overflowing content.

Every text value flows through ReportLab Paragraph (escaped markup) —
stored strings can never inject PDF content. Long unbreakable tokens
(monospace evidence, URLs) use CJK word-wrapping so nothing overflows the
frame. Rendering reads only the snapshot, never live database rows.
"""

from __future__ import annotations

import io
import json
from typing import Any

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas as pdf_canvas
from reportlab.platypus import (
    BaseDocTemplate,
    Frame,
    PageBreak,
    PageTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)

from app.reporting.generators.html import (
    SECTIONS_BY_TYPE,
    TYPE_LABELS,
    SEVERITY_ORDER,
)

PAGE_W, PAGE_H = A4
MARGIN = 18 * mm

# Palette — matches the frontend's graphite/emerald direction.
INK = colors.HexColor("#101418")
PANEL = colors.HexColor("#171c22")
LINE = colors.HexColor("#2a323c")
TEXT = colors.HexColor("#1c2128")
MUTED = colors.HexColor("#5b6672")
ACCENT = colors.HexColor("#0f9d6f")

SEVERITY_BG = {
    "critical": colors.HexColor("#dc2626"),
    "high": colors.HexColor("#ea7317"),
    "medium": colors.HexColor("#f59e0b"),
    "low": colors.HexColor("#0ea5e9"),
    "informational": colors.HexColor("#94a3b8"),
    "unrated": colors.HexColor("#94a3b8"),
}
SEVERITY_FG = {
    "critical": colors.white,
    "high": colors.HexColor("#14100a"),
    "medium": colors.HexColor("#14100a"),
    "low": colors.white,
    "informational": colors.white,
    "unrated": colors.white,
}


# ── Styles ──────────────────────────────────────────────────────────────

def _styles() -> dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()
    s: dict[str, ParagraphStyle] = {}
    s["cover_title"] = ParagraphStyle(
        "cover_title", parent=base["Title"], fontName="Helvetica-Bold",
        fontSize=26, leading=31, textColor=TEXT, alignment=TA_LEFT,
        spaceAfter=8,
    )
    s["cover_sub"] = ParagraphStyle(
        "cover_sub", parent=base["Normal"], fontName="Helvetica",
        fontSize=13, leading=18, textColor=MUTED, spaceAfter=4,
    )
    s["h1"] = ParagraphStyle(
        "h1", parent=base["Heading1"], fontName="Helvetica-Bold",
        fontSize=15, leading=19, textColor=TEXT,
        spaceBefore=14, spaceAfter=7,
        borderWidth=0, borderPadding=0,
    )
    s["h2"] = ParagraphStyle(
        "h2", parent=base["Heading2"], fontName="Helvetica-Bold",
        fontSize=11.5, leading=15, textColor=TEXT,
        spaceBefore=10, spaceAfter=5,
    )
    s["body"] = ParagraphStyle(
        "body", parent=base["BodyText"], fontName="Helvetica",
        fontSize=9.3, leading=13.2, textColor=TEXT, spaceAfter=6,
        wordWrap="CJK",
    )
    s["small"] = ParagraphStyle(
        "small", parent=s["body"], fontSize=8.2, leading=11.4,
        textColor=MUTED, spaceAfter=4,
    )
    s["cell"] = ParagraphStyle(
        "cell", parent=s["body"], fontSize=8.4, leading=11.6, spaceAfter=0,
    )
    s["cell_head"] = ParagraphStyle(
        "cell_head", parent=s["cell"], fontName="Helvetica-Bold",
        textColor=colors.white,
    )
    s["mono"] = ParagraphStyle(
        "mono", parent=s["body"], fontName="Courier", fontSize=7.4,
        leading=10, textColor=colors.HexColor("#24303c"),
        wordWrap="CJK", spaceAfter=0,
    )
    s["bullet"] = ParagraphStyle(
        "bullet", parent=s["body"], leftIndent=12, bulletIndent=2,
        spaceAfter=3,
    )
    return s


STYLES = _styles()


# ── Canvas: page numbers + running header/footer ───────────────────────

class _NumberedCanvas(pdf_canvas.Canvas):
    """Defers footer drawing so 'Page X of Y' knows the total."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._saved_states: list[dict[str, Any]] = []

    def showPage(self):  # noqa: N802 - reportlab API
        self._saved_states.append(dict(self.__dict__))
        self._startPage()

    def save(self) -> None:  # noqa: A003 - reportlab API
        total = len(self._saved_states)
        for index, state in enumerate(self._saved_states, start=1):
            self.__dict__.update(state)
            if index > 1:  # cover page carries no footer
                self._draw_footer(index, total)
            super().showPage()
        super().save()

    def _draw_footer(self, page: int, total: int) -> None:
        self.saveState()
        self.setStrokeColor(LINE)
        self.setLineWidth(0.6)
        self.line(MARGIN, 14 * mm, PAGE_W - MARGIN, 14 * mm)
        self.setFont("Helvetica", 7.4)
        self.setFillColor(MUTED)
        self.drawString(MARGIN, 10 * mm, "AccessGuard — Confidential")
        self.drawRightString(
            PAGE_W - MARGIN, 10 * mm, f"Page {page} of {total}"
        )
        self.restoreState()


def _header(canvas: pdf_canvas.Canvas, doc: BaseDocTemplate) -> None:
    """Running header for body pages (footer comes from NumberedCanvas)."""
    if doc.page <= 1:
        return
    canvas.saveState()
    canvas.setFont("Helvetica-Bold", 7.6)
    canvas.setFillColor(MUTED)
    title = getattr(doc, "report_title", "Security Assessment")
    canvas.drawString(MARGIN, PAGE_H - 12 * mm, title[:90])
    canvas.setStrokeColor(LINE)
    canvas.setLineWidth(0.6)
    canvas.line(MARGIN, PAGE_H - 14 * mm, PAGE_W - MARGIN, PAGE_H - 14 * mm)
    canvas.restoreState()


# ── Helpers ────────────────────────────────────────────────────────────

def _p(text: Any, style: str = "body") -> Paragraph:
    """Paragraph with ReportLab-escaped markup (never trust stored text)."""
    value = "" if text is None else str(text)
    value = value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return Paragraph(value, STYLES[style])


def _heading(text: str, level: int = 1) -> Paragraph:
    return _p(text, "h1" if level == 1 else "h2")


def _kv_table(rows: list[tuple[str, str]]) -> Table:
    data = [
        [_p(f"<b>{k}</b>", "cell"), _p(v, "cell")]
        for k, v in rows
    ]
    table = Table(data, colWidths=[48 * mm, PAGE_W - 2 * MARGIN - 48 * mm])
    table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TEXTCOLOR", (0, 0), (0, -1), MUTED),
        ("LINEBELOW", (0, 0), (-1, -2), 0.4, LINE),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
    ]))
    return table


def _grid_table(
    headers: list[str],
    rows: list[list[str]],
    widths: list[float] | None = None,
    align_right: set[int] | None = None,
) -> Table:
    align_right = align_right or set()
    head = [_p(f"<b>{h}</b>", "cell_head") for h in headers]
    body = []
    for row in rows:
        body.append([_p(value, "cell") for value in row])
    table = Table([head] + body, colWidths=widths, repeatRows=1)
    commands = [
        ("BACKGROUND", (0, 0), (-1, 0), PANEL),
        ("GRID", (0, 0), (-1, -1), 0.5, LINE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
    ]
    for i in align_right:
        commands.append(("ALIGN", (i, 1), (i, -1), "RIGHT"))
    table.setStyle(TableStyle(commands))
    return table


def _severity_chip(severity: str) -> Table:
    chip = Table(
        [[_p(f"<b>{severity.upper()}</b>", "cell_head")]],
        colWidths=[26 * mm],
    )
    chip.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1),
         SEVERITY_BG.get(severity, SEVERITY_BG["unrated"])),
        ("TEXTCOLOR", (0, 0), (-1, -1),
         SEVERITY_FG.get(severity, colors.white)),
        ("TOPPADDING", (0, 0), (-1, -1), 2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
    ]))
    return chip


def _evidence_block(evidence: dict) -> list:
    """Redacted evidence as wrapped monospace — never clipped.

    Preformatted does not wrap long lines, so a Paragraph with CJK
    word-wrapping (breaks anywhere) is used: no overflow, no clipping.
    """
    text = json.dumps(evidence, indent=2, ensure_ascii=False, default=str)
    if len(text) > 6000:
        text = text[:6000] + "\n…[truncated in report]"
    wrapped = _p(text, "mono")
    inner = Table([[wrapped]], colWidths=[PAGE_W - 2 * MARGIN - 2])
    inner.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f4f6f8")),
        ("BOX", (0, 0), (-1, -1), 0.5, LINE),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
    ]))
    return [inner, Spacer(1, 6)]


def _banner(text: str) -> Table:
    t = Table([[_p(text, "cell")]], colWidths=[PAGE_W - 2 * MARGIN])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#fdf6e3")),
        ("LINEBEFORE", (0, 0), (0, -1), 2.5, SEVERITY_BG["medium"]),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
    ]))
    return t


# ── Section builders ───────────────────────────────────────────────────

def _cover(snapshot: dict) -> list:
    report = snapshot.get("report", {})
    project = snapshot.get("project", {})
    story: list = [
        Spacer(1, 46 * mm),
        _p("ACCESSGUARD · CONFIDENTIAL", "small"),
        _p(report.get("title", "Security Assessment"), "cover_title"),
        _p(
            f"{TYPE_LABELS.get(report.get('type', ''), report.get('type', ''))}"
            f" · {project.get('name', '')}",
            "cover_sub",
        ),
        _p(
            f"Environment: {project.get('environment') or 'unavailable'}",
            "cover_sub",
        ),
        Spacer(1, 16 * mm),
        _kv_table([
            ("Generated", str(snapshot.get("generatedAt") or "unavailable")),
            ("Report version", str(report.get("version", 1))),
            ("Generated by", str(report.get("generatedBy") or "unavailable")),
            ("Assessments included",
             str(len(snapshot.get("assessments", [])))),
            ("Findings included",
             str(snapshot.get("summary", {}).get("total", 0))),
            ("Report ID", str(report.get("id", ""))),
        ]),
        Spacer(1, 30 * mm),
        _p(
            "This document contains confidential security assessment "
            "results generated from persisted AccessGuard data. Evidence "
            "excerpts are truncated and redacted; authentication material "
            "is never included. Distribute only to authorized recipients.",
            "small",
        ),
        PageBreak(),
    ]
    return story


def _project_section(snapshot: dict) -> list:
    project = snapshot.get("project", {})
    story = [_heading("Project & Assessment Information")]
    story.append(_kv_table([
        ("Project", str(project.get("name", ""))),
        ("Description", str(project.get("description") or "Not provided.")),
        ("Environment", str(project.get("environment") or "unavailable")),
        ("Stored target URL", str(project.get("targetUrl") or "Not provided.")),
        ("Scope summary", str(project.get("scopeSummary") or "Not provided.")),
        ("Project created", str(project.get("createdAt") or "unavailable")),
    ]))
    story.append(_heading("Included assessments", 2))
    rows = [
        [
            str(run.get("name", "")),
            str(run.get("status", "")),
            f"{run.get('casesCompleted', 0)} / {run.get('casesTotal', 0)}",
            str(run.get("policyMode", "")),
            str(run.get("finishedAt") or "not finished"),
        ]
        for run in snapshot.get("assessments", [])
    ]
    if rows:
        story.append(_grid_table(
            ["Run", "Status", "Cases", "Policy mode", "Finished"],
            rows,
            widths=[46 * mm, 26 * mm, 20 * mm, 38 * mm, 44 * mm],
        ))
    else:
        story.append(_p("No assessments were included.", "small"))
    return story


def _executive_section(snapshot: dict, summary_text: str) -> list:
    summary = snapshot.get("summary", {})
    story = [_heading("Executive Summary"), _p(summary_text)]
    by_sev = summary.get("bySeverity", {})
    rows = [
        [sev.upper(), str(by_sev[sev])]
        for sev in SEVERITY_ORDER if by_sev.get(sev)
    ]
    rows.append(["TOTAL", str(summary.get("total", 0))])
    table = _grid_table(
        ["Severity", "Findings"], rows,
        widths=[60 * mm, 30 * mm], align_right={1},
    )
    story.append(table)
    story.append(Spacer(1, 4))
    if not summary.get("total"):
        story.append(_banner(
            "No findings were confirmed within the tested scope. This is "
            "not a statement that the application is secure — only that "
            "no violation was confirmed for the selected assessments."
        ))
    return story


def _scope_section(snapshot: dict) -> list:
    scope = snapshot.get("scope", {})
    target = scope.get("target", {})
    story = [_heading("Assessment Scope")]
    story.append(_kv_table([
        ("Target base URL", str(target.get("baseUrl") or "unavailable")),
        ("Allowed path patterns",
         str(target.get("allowedPaths") or "none declared")),
        ("Excluded path patterns",
         str(target.get("excludedPaths") or "none declared")),
        ("Endpoints exercised",
         f"{scope.get('endpointCount', 0)} of "
         f"{scope.get('declaredEndpointCount', 0)} declared"),
    ]))
    endpoints = scope.get("endpoints") or []
    if endpoints:
        rows = [[str(i + 1), ep] for i, ep in enumerate(endpoints)]
        story.append(_grid_table(
            ["#", "Operation"], rows,
            widths=[12 * mm, PAGE_W - 2 * MARGIN - 12 * mm],
            align_right={0},
        ))
    else:
        story.append(_p(
            "Endpoint coverage could not be determined from the selected "
            "runs.", "small",
        ))
    return story


def _methodology_section(snapshot: dict) -> list:
    methodology = snapshot.get("methodology", {})
    story = [_heading("Assessment Methodology")]
    story.append(_p(methodology.get("approach", "")))
    for para in methodology.get("severityAndConfidence", []):
        story.append(_p(para))
    story.append(_heading("Outcome meanings", 2))
    rows = [
        [str(k), str(v)]
        for k, v in (methodology.get("outcomes") or {}).items()
    ]
    if rows:
        story.append(_grid_table(
            ["Outcome", "Meaning"], rows,
            widths=[42 * mm, PAGE_W - 2 * MARGIN - 42 * mm],
        ))
    return story


def _config_section(snapshot: dict) -> list:
    config = snapshot.get("testingConfiguration", {})
    story = [_heading("Testing Configuration")]
    story.append(_kv_table([
        ("Policy modes", ", ".join(config.get("policyModes") or []) or "unavailable"),
        ("Ownership records declared",
         str(config.get("ownershipRecordCount", 0))),
        ("Reversible modification testing",
         "enabled" if config.get("modificationTesting") else "disabled"),
    ]))
    story.append(_heading("Test identities used", 2))
    idents = config.get("identities") or []
    if idents:
        story.append(_grid_table(
            ["Identity", "Role", "Auth type", "Credential"],
            [
                [str(i.get("name", "")), str(i.get("role") or "—"),
                 str(i.get("authHeaderType") or "unavailable"),
                 "configured" if i.get("credentialConfigured")
                 else "not configured"]
                for i in idents
            ],
            widths=[44 * mm, 40 * mm, 40 * mm, 40 * mm],
        ))
    else:
        story.append(_p("No identities recorded.", "small"))
    story.append(_heading("Expected authorization policies", 2))
    policies = config.get("policies") or []
    if policies:
        story.append(_grid_table(
            ["Policy", "Mode", "Rules", "Enabled"],
            [
                [str(p.get("name", "")), str(p.get("mode", "")),
                 str(p.get("ruleCount", 0)),
                 "yes" if p.get("enabled") else "no"]
                for p in policies
            ],
            widths=[56 * mm, 50 * mm, 24 * mm, 34 * mm],
            align_right={2},
        ))
    else:
        story.append(_p(
            "No policies declared for this project.", "small",
        ))
    return story


def _limitations_section(snapshot: dict) -> list:
    story = [_heading("Testing Limitations")]
    for item in snapshot.get("limitations", []):
        story.append(Paragraph(
            "• " + _escape(str(item)), STYLES["bullet"],
        ))
    return story


def _escape(value: str) -> str:
    return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _summary_section(snapshot: dict) -> list:
    summary = snapshot.get("summary", {})
    story = [_heading("Findings Summary")]
    type_rows = [
        [str(k).replace("_", " "), str(v)]
        for k, v in (summary.get("byType") or {}).items()
    ] or [["No findings recorded.", "0"]]
    status_rows = [
        [str(k).replace("_", " "), str(v)]
        for k, v in (summary.get("byStatus") or {}).items()
    ] or [["No findings recorded.", "0"]]
    half = (PAGE_W - 2 * MARGIN - 6) / 2
    left = _grid_table(["Category", "Count"], type_rows,
                       widths=[half - 18 * mm, 18 * mm], align_right={1})
    right = _grid_table(["Status", "Count"], status_rows,
                        widths=[half - 18 * mm, 18 * mm], align_right={1})
    outer = Table([[left, right]], colWidths=[half, half])
    outer.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (0, 0), 6),
        ("RIGHTPADDING", (1, 0), (1, 0), 0),
    ]))
    story.append(outer)
    return story


def _finding_block(index: int, f: dict, include_evidence: bool) -> list:
    severity = str(f.get("severity") or "unrated")
    title = f"{index}. {f.get('title', '')}"
    head = Table(
        [[_p(f"<b>{_escape(title)}</b>", "h2"), _severity_chip(severity)]],
        colWidths=[PAGE_W - 2 * MARGIN - 30 * mm, 30 * mm],
    )
    head.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN", (1, 0), (1, 0), "RIGHT"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
    ]))
    kv_rows = [
        ("Category", str(f.get("findingType", "")).replace("_", " ")),
        ("Affected endpoint", f"{f.get('method', '')} {f.get('path', '')}"),
        ("Affected resource",
         (f"{f.get('resourceClass', '')} {f.get('resourceIdentifier', '')}".strip()
          or "not resource-specific")),
        ("Affected role / identity", str(f.get("affectedRole") or "unavailable")),
        ("Status", str(f.get("status", "")).replace("_", " ")),
        ("Confidence", str(f.get("confidence", ""))),
        ("Severity rationale", str(f.get("severityRationale", ""))),
        ("First detected", str(f.get("firstDetectedAt") or "unavailable")),
        ("Last observed", str(f.get("lastObservedAt") or "unavailable")),
        ("Assigned", "assigned" if f.get("assignedTo") else "unassigned"),
    ]
    if f.get("severityOverride"):
        kv_rows.insert(6, (
            "Severity override",
            f"{f.get('severityOverride')} (was "
            f"{f.get('machineSeverity') or 'unrated'}) — "
            f"{f.get('severityJustification', '')}",
        ))
    parts: list = [
        PageBreak(),
        head,
        _kv_table(kv_rows),
        _p(f.get("description", "")),
        _heading("Expected vs. observed", 2),
        _p(f"<b>Expected:</b> {_escape(str(f.get('expectedBehavior', '')))}"),
        _p(f"<b>Observed:</b> {_escape(str(f.get('observedBehavior', '')))}"),
    ]
    if include_evidence:
        parts.append(_heading("Technical evidence", 2))
        parts.extend(_evidence_block(f.get("evidence") or {}))
    parts.append(_heading("Business impact", 2))
    if f.get("businessImpact"):
        parts.append(_p(f.get("businessImpact")))
    else:
        parts.append(_banner(
            "Business impact not recorded for this finding — unavailable "
            "rather than estimated."
        ))
    parts.append(_heading("Remediation recommendation", 2))
    parts.append(_p(str(f.get("remediation") or
                        "No remediation guidance recorded.")))
    return parts


def _vulnerabilities_section(snapshot: dict, include_evidence: bool) -> list:
    findings = snapshot.get("findings") or []
    story = [_heading("Vulnerability Details")]
    if not findings:
        story.append(_banner("No findings are included in this report."))
        return story
    for i, f in enumerate(findings, start=1):
        # First block follows the section heading; later blocks start on a
        # fresh page so findings are never split awkwardly.
        block = _finding_block(i, f, include_evidence)
        if i == 1:
            block = block[1:]  # drop the leading PageBreak
        story.extend(block)
    return story


def _retest_section(snapshot: dict) -> list:
    retests = snapshot.get("retests") or []
    if not retests:
        return []
    story = [_heading("Retest Results")]
    story.append(_grid_table(
        ["Finding", "Outcome", "Original status", "Retest status", "Finalized"],
        [
            [str(r.get("findingTitle", "")), str(r.get("outcome") or "pending"),
             str(r.get("originalStatus", "")).replace("_", " "),
             str(r.get("status", "")),
             str(r.get("finalizedAt") or "not finalized")]
            for r in retests
        ],
        widths=[54 * mm, 26 * mm, 32 * mm, 28 * mm, 34 * mm],
    ))
    return story


def _appendix_section(snapshot: dict) -> list:
    report = snapshot.get("report", {})
    metadata = snapshot.get("metadata", {})
    selection = metadata.get("selection", {})
    story = [_heading("Appendix — Assessment Metadata")]
    story.append(_kv_table([
        ("Report ID", str(report.get("id", ""))),
        ("Report type", str(report.get("type", ""))),
        ("Schema version", str(snapshot.get("schemaVersion", ""))),
        ("Parent report",
         str(report.get("parentReportId") or "none (original)")),
        ("Assessment run IDs",
         ", ".join(str(r) for r in selection.get("runIds", [])) or "none"),
        ("Findings included", str(selection.get("findingCount", 0))),
        ("Generated at", str(snapshot.get("generatedAt") or "unavailable")),
        ("Generator", str(metadata.get("generator", ""))),
    ]))
    story.append(Spacer(1, 8))
    story.append(_p(
        "AccessGuard confidential security assessment — generated from "
        "persisted AccessGuard data. Evidence excerpts are truncated and "
        "redacted; authentication material is never included.",
        "small",
    ))
    return story


def _executive_summary_text(snapshot: dict) -> str:
    from app.reporting.generators.html import _executive_summary

    return _executive_summary(snapshot)


# ── Entry point ────────────────────────────────────────────────────────

def render(snapshot: dict[str, Any], report_title: str = "") -> bytes:
    """Render the snapshot to PDF bytes (A4, cover + numbered pages)."""
    report_type = snapshot.get("report", {}).get("type", "full_assessment")
    included = SECTIONS_BY_TYPE.get(report_type, SECTIONS_BY_TYPE["full_assessment"])

    buffer = io.BytesIO()
    doc = BaseDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=MARGIN,
        rightMargin=MARGIN,
        topMargin=20 * mm,
        bottomMargin=20 * mm,
        title=snapshot.get("report", {}).get("title", "Security Assessment"),
        author="AccessGuard",
        subject="Confidential security assessment",
    )
    doc.report_title = report_title or snapshot.get("report", {}).get(
        "title", "Security Assessment"
    )
    frame = Frame(
        MARGIN, 20 * mm, PAGE_W - 2 * MARGIN, PAGE_H - 40 * mm,
        leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0,
    )
    cover_frame = Frame(
        MARGIN, 20 * mm, PAGE_W - 2 * MARGIN, PAGE_H - 40 * mm,
        leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0,
    )
    doc.addPageTemplates([
        PageTemplate(id="cover", frames=[cover_frame]),
        PageTemplate(id="body", frames=[frame], onPage=_header),
    ])

    from reportlab.platypus import NextPageTemplate

    story: list = []
    story.append(NextPageTemplate("body"))
    story.extend(_cover(snapshot))

    if "cover_project" in included:
        story.extend(_project_section(snapshot))
    if "executive_summary" in included:
        story.append(PageBreak())
        story.extend(_executive_section(
            snapshot, _executive_summary_text(snapshot),
        ))
    if "scope" in included:
        story.append(PageBreak())
        story.extend(_scope_section(snapshot))
    if "methodology" in included:
        story.append(PageBreak())
        story.extend(_methodology_section(snapshot))
    if "testing_configuration" in included:
        story.append(PageBreak())
        story.extend(_config_section(snapshot))
    if "limitations" in included:
        story.append(PageBreak())
        story.extend(_limitations_section(snapshot))
    if "findings_summary" in included:
        story.append(PageBreak())
        story.extend(_summary_section(snapshot))
    if "vulnerabilities" in included:
        story.extend(_vulnerabilities_section(
            snapshot, include_evidence="evidence" in included,
        ))
    if "retests" in included:
        retest_story = _retest_section(snapshot)
        if retest_story:
            story.append(PageBreak())
            story.extend(retest_story)
    if "appendix" in included:
        story.append(PageBreak())
        story.extend(_appendix_section(snapshot))

    doc.build(story, canvasmaker=_NumberedCanvas)
    return buffer.getvalue()
