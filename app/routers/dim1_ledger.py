"""Dimension 1 (50%): Activities with 4-gate check, meetings with clinical excuses, and T+7 audits."""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from app.database import DEFAULT_RULE_CONFIG, get_conn, now_iso, write_audit
from app.models import ActivityCreate, AuditRecordCreate, MeetingCreate
from app.recusal import assert_cycle_mutable, get_token_header, require_roles, resolve_actor
from app.scoring_engine import check_activity_four_gates

router = APIRouter(prefix="/api/dim1", tags=["dim1_ledger"])


@router.get("/activities")
def list_activities(
    cycle_id: int, faculty_id: int | None = None, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        if actor.system_role == "teacher":
            faculty_id = actor.id
        sql = """
            SELECT a.*, f.name AS faculty_name, f.emp_code
            FROM dim1_activities a
            JOIN faculty_roster f ON f.id = a.faculty_id
            WHERE a.cycle_id = ?
        """
        params: list[Any] = [cycle_id]
        if faculty_id is not None:
            sql += " AND a.faculty_id = ?"
            params.append(faculty_id)
        sql += " ORDER BY a.activity_date DESC, a.id DESC"
        rows = []
        for r in conn.execute(sql, params).fetchall():
            d = dict(r)
            passed, failed = check_activity_four_gates(d)
            d["four_gates_passed"] = passed
            d["failed_gates"] = failed
            rows.append(d)
        return {"activities": rows}


@router.post("/activities")
def create_activity(
    req: ActivityCreate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        cycle = assert_cycle_mutable(conn, req.cycle_id)
        cfg = json.loads(cycle["rule_config_json"])
        rates = cfg.get("monthly_allowance_cny", DEFAULT_RULE_CONFIG["monthly_allowance_cny"])
        min_dur = 25 if req.activity_type == "小讲课" else 45
        gate_duration = 1 if req.duration_min >= min_dur else 0
        allowance = float(rates.get(req.activity_type, 160))
        ts = now_iso()

        cur = conn.execute(
            """
            INSERT INTO dim1_activities (
                cycle_id, faculty_id, activity_date, month_key, activity_type, topic,
                gate_scheduled, gate_qr_checkin, attendee_count, duration_min,
                gate_duration, gate_artifacts, is_emergency_excused, excuse_note,
                allowance_cny, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                req.cycle_id, req.faculty_id, req.activity_date, req.activity_date[:7],
                req.activity_type, req.topic, int(req.gate_scheduled), int(req.gate_qr_checkin),
                req.attendee_count, req.duration_min, gate_duration, int(req.gate_artifacts),
                int(req.is_emergency_excused), req.excuse_note, allowance, actor.emp_code, ts,
            ),
        )
        aid = int(cur.lastrowid)
        row = dict(conn.execute("SELECT * FROM dim1_activities WHERE id = ?", (aid,)).fetchone())
        passed, failed = check_activity_four_gates(row)
        row["four_gates_passed"] = passed
        row["failed_gates"] = failed
        write_audit(conn, actor.emp_code, actor.system_role, "create_activity", "dim1_activity", aid, {"passed": passed})
        return {"activity": row}


@router.get("/meetings")
def list_meetings(
    cycle_id: int, faculty_id: int | None = None, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        if actor.system_role == "teacher":
            faculty_id = actor.id
        sql = """
            SELECT m.*, f.name AS faculty_name, f.emp_code
            FROM dim1_meetings m
            JOIN faculty_roster f ON f.id = m.faculty_id
            WHERE m.cycle_id = ?
        """
        params: list[Any] = [cycle_id]
        if faculty_id is not None:
            sql += " AND m.faculty_id = ?"
            params.append(faculty_id)
        sql += " ORDER BY m.meeting_date DESC, m.id DESC"
        return {"meetings": [dict(r) for r in conn.execute(sql, params).fetchall()]}


@router.post("/meetings")
def create_meeting(
    req: MeetingCreate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        assert_cycle_mutable(conn, req.cycle_id)
        ts = now_iso()
        cur = conn.execute(
            """
            INSERT INTO dim1_meetings (
                cycle_id, faculty_id, meeting_date, quarter, meeting_title, status, excuse_note, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (req.cycle_id, req.faculty_id, req.meeting_date, req.quarter, req.meeting_title, req.status, req.excuse_note, ts),
        )
        mid = int(cur.lastrowid)
        write_audit(conn, actor.emp_code, actor.system_role, "create_meeting", "dim1_meeting", mid, req.model_dump())
        return {"id": mid}


@router.get("/audits")
def list_audits(
    cycle_id: int, faculty_id: int | None = None, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        if actor.system_role == "teacher":
            faculty_id = actor.id
        sql = """
            SELECT a.*, f.name AS faculty_name, f.emp_code
            FROM dim1_audits a
            JOIN faculty_roster f ON f.id = a.faculty_id
            WHERE a.cycle_id = ?
        """
        params: list[Any] = [cycle_id]
        if faculty_id is not None:
            sql += " AND a.faculty_id = ?"
            params.append(faculty_id)
        sql += " ORDER BY a.month_key DESC, a.id DESC"
        return {"audits": [dict(r) for r in conn.execute(sql, params).fetchall()]}


@router.post("/audits")
def create_audit(
    req: AuditRecordCreate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    if req.timely_t7_count > req.assigned_trainees or req.exit_eval_submitted > req.assigned_trainees:
        raise HTTPException(status_code=422, detail="及时审核数或出科评价提交数不能大于实际带教学员数")
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        assert_cycle_mutable(conn, req.cycle_id)
        ts = now_iso()
        cur = conn.execute(
            """
            INSERT INTO dim1_audits (
                cycle_id, faculty_id, month_key, quarter, assigned_trainees,
                timely_t7_count, exit_eval_submitted, ledger_complete_rate,
                minor_defect_count, note, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                req.cycle_id, req.faculty_id, req.month_key, req.quarter,
                req.assigned_trainees, req.timely_t7_count, req.exit_eval_submitted,
                req.ledger_complete_rate, req.minor_defect_count, req.note, ts,
            ),
        )
        aid = int(cur.lastrowid)
        write_audit(conn, actor.emp_code, actor.system_role, "create_audit", "dim1_audit", aid, req.model_dump())
        return {"id": aid}
