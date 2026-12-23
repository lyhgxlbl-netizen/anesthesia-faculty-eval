"""Reports, 3-party weighted leaderboard, Sheet 2 analytics, personal PDCA (n>=3 anonymity), imports, and exports."""
from __future__ import annotations

import json
from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import HTMLResponse, PlainTextResponse, Response

from app.database import get_conn
from app.exporters import (
    export_leaderboard_csv,
    export_monthly_allowance_csv,
    export_personal_pdca_html,
    export_vault_markdown,
)
from app.importers import import_ledger_rows, parse_tabular_upload
from app.recusal import BASE_DIRECTOR_EMP_CODE, assert_cycle_mutable, get_token_header, require_roles, resolve_actor
from app.scoring_engine import compute_table_c_modules, evaluate_cycle

router = APIRouter(prefix="/api", tags=["reports"])


@router.get("/evaluation")
def get_evaluation(cycle_id: int, token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        data = evaluate_cycle(conn, cycle_id)
        if actor.system_role in {"teacher", "supervisor"}:
            own = [r for r in data["leaderboard"] if r["faculty_id"] == actor.id]
            return {
                "summary": data["summary"],
                "leaderboard": own,
                "analytics": data["analytics"],
                "zscore_diagnostics": {"peer_raters": []},
                "scoped_to_self": True,
            }
        return {**data, "scoped_to_self": False}


@router.get("/reports/personal/{faculty_id}")
def get_personal_pdca_json(
    faculty_id: int, cycle_id: int, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        if actor.system_role in {"teacher", "supervisor"} and actor.id != faculty_id:
            raise HTTPException(status_code=403, detail="权限隔离：仅可查阅本人的评价诊断报告")
        data = evaluate_cycle(conn, cycle_id)
        row = next((r for r in data["leaderboard"] if r["faculty_id"] == faculty_id), None)
        if not row:
            raise HTTPException(status_code=404, detail="未找到该师资评价记录")

        # Anonymity Rule 9: only release merged resident comments when valid_count >= 3
        if row["table_a"]["valid_count"] >= 3:
            res_comms = [
                r["comments"]
                for r in conn.execute(
                    "SELECT comments FROM table_a_resident_evals WHERE cycle_id = ? AND faculty_id = ? AND is_valid = 1 AND comments != ''",
                    (cycle_id, faculty_id),
                ).fetchall()
            ]
        else:
            res_comms = []

        sups = [
            dict(r)
            for r in conn.execute(
                """
                SELECT quarter, eval_date, rubric_type, raw_score, is_remedial_followup, comments
                FROM dim2_supervisions
                WHERE cycle_id = ? AND faculty_id = ?
                ORDER BY eval_date DESC
                """,
                (cycle_id, faculty_id),
            ).fetchall()
        ]
        tc_row = conn.execute(
            "SELECT exam_screenshots_json, exam_deduct, norm_note FROM table_c_mgmt_evals WHERE cycle_id = ? AND faculty_id = ?",
            (cycle_id, faculty_id),
        ).fetchone()
        exam_screenshots = []
        if tc_row:
            try:
                exam_screenshots = json.loads(tc_row["exam_screenshots_json"] or "[]")
            except Exception:
                exam_screenshots = []
        schedule_rows = conn.execute("SELECT month, payload_json FROM teaching_schedules ORDER BY month").fetchall()
        teaching_schedules = {}
        for item in schedule_rows:
            try:
                teaching_schedules[item["month"]] = json.loads(item["payload_json"])
            except Exception:
                continue
        meetings = []
        if actor.system_role in {"secretary", "director"}:
            for item in conn.execute("SELECT payload_json FROM mgmt_meetings").fetchall():
                try:
                    meetings.append(json.loads(item["payload_json"]))
                except Exception:
                    continue
        return {
            "summary": data["summary"],
            "faculty": row,
            "resident_comments": res_comms,
            "supervision_feedback": sups,
            "exam_screenshots": exam_screenshots,
            "teaching_schedules": teaching_schedules,
            "mgmt_meetings": meetings,
        }


@router.get("/reports/personal/{faculty_id}/print", response_class=HTMLResponse)
def get_personal_pdca_html(
    faculty_id: int,
    cycle_id: int,
    token: str | None = None,
    header_token: str | None = Depends(get_token_header),
) -> HTMLResponse:
    with get_conn() as conn:
        actor = resolve_actor(conn, header_token or token)
        if actor.system_role in {"teacher", "supervisor"} and actor.id != faculty_id:
            raise HTTPException(status_code=403, detail="权限隔离：仅可打印本人诊断报告")
        data = evaluate_cycle(conn, cycle_id)
        row = next((r for r in data["leaderboard"] if r["faculty_id"] == faculty_id), None)
        if not row:
            raise HTTPException(status_code=404, detail="未找到该师资评价记录")
        res_comms = (
            [
                r["comments"]
                for r in conn.execute(
                    "SELECT comments FROM table_a_resident_evals WHERE cycle_id = ? AND faculty_id = ? AND is_valid = 1 AND comments != ''",
                    (cycle_id, faculty_id),
                ).fetchall()
            ]
            if row["table_a"]["valid_count"] >= 3
            else []
        )
        sups = [
            dict(r)
            for r in conn.execute(
                "SELECT quarter, eval_date, rubric_type, raw_score, is_remedial_followup, comments FROM dim2_supervisions WHERE cycle_id = ? AND faculty_id = ? ORDER BY eval_date DESC",
                (cycle_id, faculty_id),
            ).fetchall()
        ]
        return HTMLResponse(export_personal_pdca_html(data, row, res_comms, sups))


@router.get("/cross-review/queue")
def get_cross_review_queue(cycle_id: int, token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        table_c = []
        for r in conn.execute(
            """
            SELECT c.*, f.name AS faculty_name, f.emp_code, f.is_teaching_group
            FROM table_c_mgmt_evals c JOIN faculty_roster f ON f.id = c.faculty_id
            WHERE c.cycle_id = ? AND c.review_status IN ('pending', 'pending_cross_review')
              AND f.emp_code NOT IN ('2000725', 'T001')
            ORDER BY c.id DESC
            """,
            (cycle_id,),
        ).fetchall():
            d = dict(r)
            d.update(
                compute_table_c_modules(
                    d,
                    bool(d["is_teaching_group"]),
                    str(d["emp_code"]) == BASE_DIRECTOR_EMP_CODE,
                    str(d["emp_code"]),
                )
            )
            table_c.append(d)
        appeals = [
            dict(r)
            for r in conn.execute(
                """
                SELECT a.id, a.faculty_id, f.name AS faculty_name, f.is_teaching_group,
                       a.target_table, a.reason, a.status, a.created_at
                FROM appeals a JOIN faculty_roster f ON f.id = a.faculty_id
                WHERE a.cycle_id = ? AND a.status IN ('open', 'pending_cross_review')
                ORDER BY a.id DESC
                """,
                (cycle_id,),
            ).fetchall()
        ]
        return {"table_c": table_c, "appeals": appeals}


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
    mode: str | None = None,
    token: str | None = None,
    header_token: str | None = Depends(get_token_header),
) -> Response:
    with get_conn() as conn:
        actor = resolve_actor(conn, header_token or token)
        require_roles(actor, {"secretary", "director"})
        if mode is not None and mode not in {"full", "honor_roll", "anonymized"}:
            raise HTTPException(status_code=400, detail="导出模式仅支持 full / honor_roll / anonymized")
        eff_mode = mode or ("anonymized" if redacted else "full")
        data = evaluate_cycle(conn, cycle_id)
        csv_text = export_leaderboard_csv(data, redacted=redacted, mode=eff_mode)
        label_map = {
            "full": "年度汇总完整版",
            "honor_roll": "科内评优公示名单",
            "anonymized": "完全脱敏归档版",
        }
        fname = f"麻醉基地师资年度评价_{label_map[eff_mode]}.csv"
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
        fname = f"{data['summary']['year']}_麻醉基地师资评价结果分析_脱敏归档.md"
        return Response(
            content=md.encode("utf-8"),
            media_type="text/markdown; charset=utf-8",
            headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(fname)}"},
        )


@router.get("/audit-logs")
def list_audit_logs(limit: int = 50, token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        rows = conn.execute("SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?", (min(limit, 200),)).fetchall()
        return {"logs": [dict(r) for r in rows]}
