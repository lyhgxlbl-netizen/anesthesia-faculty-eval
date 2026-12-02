"""Reports, evaluation leaderboard, personal PDCA diagnosis, imports, exports, and audit logs."""
from __future__ import annotations

from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import HTMLResponse, PlainTextResponse, Response

from app.database import get_conn, now_iso, write_audit
from app.exporters import (
    export_leaderboard_csv,
    export_monthly_allowance_csv,
    export_personal_pdca_html,
    export_vault_markdown,
)
from app.importers import import_ledger_rows, parse_tabular_upload
from app.models import ExternalTable1Upsert
from app.recusal import (
    assert_cycle_mutable,
    get_token_header,
    require_roles,
    resolve_actor,
)
from app.scoring_engine import evaluate_cycle

router = APIRouter(prefix="/api", tags=["reports"])


@router.get("/evaluation")
def get_evaluation(
    cycle_id: int,
    quarter: str | None = None,
    token: str | None = Depends(get_token_header),
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        data = evaluate_cycle(conn, cycle_id, quarter_filter=quarter)
        # Strict data scoping: teacher/supervisor cannot view other teachers' individual breakdown
        if actor.system_role in {"teacher", "supervisor"}:
            own = [r for r in data["leaderboard"] if r["faculty_id"] == actor.id]
            return {
                "summary": data["summary"],
                "leaderboard": own,
                "zscore_diagnostics": {"supervision_raters": [], "peer_raters": []},
                "balanced_dispatch": {"avg_approved_tasks": data["balanced_dispatch"]["avg_approved_tasks"], "zero_task_faculty": []},
                "scoped_to_self": True,
            }
        return {**data, "scoped_to_self": False}


@router.get("/reports/personal/{faculty_id}")
def get_personal_pdca_json(
    faculty_id: int,
    cycle_id: int,
    quarter: str | None = None,
    token: str | None = Depends(get_token_header),
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        if actor.system_role in {"teacher", "supervisor"} and actor.id != faculty_id:
            raise HTTPException(status_code=403, detail="权限隔离：仅可查阅本人的教学质量诊断报告")
        data = evaluate_cycle(conn, cycle_id, quarter_filter=quarter)
        row = next((r for r in data["leaderboard"] if r["faculty_id"] == faculty_id), None)
        if not row:
            raise HTTPException(status_code=404, detail="未找到该师资评价记录")
        sups = [
            dict(r)
            for r in conn.execute(
                """
                SELECT quarter, eval_date, rubric_type, raw_score, is_remedial_followup, comments
                FROM dim2_supervisions
                WHERE cycle_id = ? AND faculty_id = ? AND review_status = 'approved'
                ORDER BY eval_date DESC
                """,
                (cycle_id, faculty_id),
            ).fetchall()
        ]
        return {
            "summary": data["summary"],
            "faculty": row,
            "supervision_feedback": sups,
        }


@router.get("/reports/personal/{faculty_id}/print", response_class=HTMLResponse)
def get_personal_pdca_html(
    faculty_id: int,
    cycle_id: int,
    quarter: str | None = None,
    token: str | None = None,
    header_token: str | None = Depends(get_token_header),
) -> HTMLResponse:
    effective_token = header_token or token
    with get_conn() as conn:
        actor = resolve_actor(conn, effective_token)
        if actor.system_role in {"teacher", "supervisor"} and actor.id != faculty_id:
            raise HTTPException(status_code=403, detail="权限隔离：仅可打印本人诊断报告")
        data = evaluate_cycle(conn, cycle_id, quarter_filter=quarter)
        row = next((r for r in data["leaderboard"] if r["faculty_id"] == faculty_id), None)
        if not row:
            raise HTTPException(status_code=404, detail="未找到该师资评价记录")
        sups = [
            dict(r)
            for r in conn.execute(
                """
                SELECT quarter, eval_date, rubric_type, raw_score, is_remedial_followup, comments
                FROM dim2_supervisions
                WHERE cycle_id = ? AND faculty_id = ? AND review_status = 'approved'
                ORDER BY eval_date DESC
                """,
                (cycle_id, faculty_id),
            ).fetchall()
        ]
        return HTMLResponse(export_personal_pdca_html(data, row, sups))


@router.get("/cross-review/queue")
def get_cross_review_queue(
    cycle_id: int, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    """Unified governance review queue highlighting conflict-of-interest items."""
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        tasks = [
            dict(r)
            for r in conn.execute(
                """
                SELECT t.id, t.faculty_id, f.name AS faculty_name, f.is_teaching_group,
                       t.task_type, t.title, t.points, t.status, t.created_at
                FROM dim3_tasks t JOIN faculty_roster f ON f.id = t.faculty_id
                WHERE t.cycle_id = ? AND t.status IN ('pending', 'pending_cross_review')
                ORDER BY t.id DESC
                """,
                (cycle_id,),
            ).fetchall()
        ]
        slas = [
            dict(r)
            for r in conn.execute(
                """
                SELECT s.id, s.faculty_id, f.name AS faculty_name, f.is_teaching_group,
                       s.quarter, s.sla_points, s.overdue_directives, s.status, s.note
                FROM dim3_group_sla s JOIN faculty_roster f ON f.id = s.faculty_id
                WHERE s.cycle_id = ? AND s.status = 'pending_cross_review'
                ORDER BY s.id DESC
                """,
                (cycle_id,),
            ).fetchall()
        ]
        bonuses = [
            dict(r)
            for r in conn.execute(
                """
                SELECT b.id, b.faculty_id, f.name AS faculty_name, f.is_teaching_group,
                       b.category, b.title, b.evidence_ref, b.awarded_points, b.status
                FROM dim4_bonuses b JOIN faculty_roster f ON f.id = b.faculty_id
                WHERE b.cycle_id = ? AND b.status IN ('pending', 'pending_cross_review')
                ORDER BY b.id DESC
                """,
                (cycle_id,),
            ).fetchall()
        ]
        appeals = [
            dict(r)
            for r in conn.execute(
                """
                SELECT a.id, a.faculty_id, f.name AS faculty_name, f.is_teaching_group,
                       a.target_dimension, a.reason, a.status, a.created_at
                FROM appeals a JOIN faculty_roster f ON f.id = a.faculty_id
                WHERE a.cycle_id = ? AND a.status IN ('open', 'pending_cross_review')
                ORDER BY a.id DESC
                """,
                (cycle_id,),
            ).fetchall()
        ]
        redlines = [
            dict(r)
            for r in conn.execute(
                """
                SELECT r.*, f.name AS faculty_name
                FROM redline_incidents r JOIN faculty_roster f ON f.id = r.faculty_id
                WHERE r.cycle_id = ? AND r.status = 'pending'
                ORDER BY r.id DESC
                """,
                (cycle_id,),
            ).fetchall()
        ]
        return {
            "tasks": tasks,
            "group_slas": slas,
            "bonuses": bonuses,
            "appeals": appeals,
            "redlines": redlines,
        }


@router.post("/external-table1")
def upsert_external_table1(
    req: ExternalTable1Upsert, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    """Store optional external Table 1 student score strictly as 0%-weight read-only reference."""
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        assert_cycle_mutable(conn, req.cycle_id)
        ts = now_iso()
        conn.execute(
            """
            INSERT INTO external_table1_ref (cycle_id, faculty_id, external_score, sample_n, source_note, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(cycle_id, faculty_id) DO UPDATE SET
                external_score = excluded.external_score,
                sample_n = excluded.sample_n,
                source_note = excluded.source_note,
                updated_at = excluded.updated_at
            """,
            (req.cycle_id, req.faculty_id, req.external_score, req.sample_n, req.source_note, ts),
        )
        write_audit(conn, actor.emp_code, actor.system_role, "upsert_external_table1", "faculty", req.faculty_id, {"weight": 0.0})
        return {"saved": True, "weight": 0.0}


@router.post("/import/upload")
async def upload_ledger_file(
    cycle_id: int = Form(...),
    import_type: str = Form(...),
    file: UploadFile = File(...),
    token: str | None = Depends(get_token_header),
) -> dict[str, Any]:
    raw = await file.read()
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        assert_cycle_mutable(conn, cycle_id)
        try:
            rows = parse_tabular_upload(file.filename or "upload.csv", raw)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"文件解析失败：{exc}")
        return import_ledger_rows(conn, cycle_id, import_type, rows, actor.emp_code, actor.system_role)


@router.get("/export/leaderboard.csv")
def download_leaderboard_csv(
    cycle_id: int,
    redacted: bool = False,
    token: str | None = None,
    header_token: str | None = Depends(get_token_header),
) -> Response:
    with get_conn() as conn:
        actor = resolve_actor(conn, header_token or token)
        require_roles(actor, {"secretary", "director"})
        data = evaluate_cycle(conn, cycle_id)
        csv_text = export_leaderboard_csv(data, redacted=redacted)
        fname = f"麻醉基地师资评价_{'科室公示脱敏版' if redacted else '内部审阅完整版'}.csv"
        return Response(
            content=csv_text.encode("utf-8"),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(fname)}"},
        )


@router.get("/export/monthly-allowance.csv")
def download_monthly_allowance(
    cycle_id: int,
    token: str | None = None,
    header_token: str | None = Depends(get_token_header),
) -> Response:
    with get_conn() as conn:
        actor = resolve_actor(conn, header_token or token)
        require_roles(actor, {"secretary", "director"})
        csv_text = export_monthly_allowance_csv(conn, cycle_id)
        fname = "麻醉基地月度教学活动津贴对照表.csv"
        return Response(
            content=csv_text.encode("utf-8"),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(fname)}"},
        )


@router.get("/export/vault-summary.md", response_class=PlainTextResponse)
def download_vault_markdown(
    cycle_id: int,
    token: str | None = None,
    header_token: str | None = Depends(get_token_header),
) -> Response:
    with get_conn() as conn:
        actor = resolve_actor(conn, header_token or token)
        require_roles(actor, {"secretary", "director"})
        data = evaluate_cycle(conn, cycle_id)
        md = export_vault_markdown(data)
        fname = f"{data['summary']['year']}_麻醉基地师资评价质量分析_脱敏归档.md"
        return Response(
            content=md.encode("utf-8"),
            media_type="text/markdown; charset=utf-8",
            headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(fname)}"},
        )


@router.get("/audit-logs")
def list_audit_logs(
    limit: int = 50, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        rows = conn.execute(
            "SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?", (min(limit, 200),)
        ).fetchall()
        return {"logs": [dict(r) for r in rows]}
