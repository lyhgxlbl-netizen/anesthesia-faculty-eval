"""Dimension 3 (15%): Open public teaching task pool, teaching-group SLA (cap 50), and recusal cross-review."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from app.database import get_conn, now_iso, write_audit
from app.models import GroupSlaCreate, ReviewDecision, TaskCreate
from app.recusal import (
    assert_can_approve_target,
    assert_cycle_mutable,
    get_token_header,
    initial_review_status_for_target,
    require_roles,
    resolve_actor,
)

router = APIRouter(prefix="/api/dim3", tags=["dim3_management"])


@router.get("/tasks")
def list_tasks(
    cycle_id: int, faculty_id: int | None = None, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        if actor.system_role == "teacher":
            faculty_id = actor.id
        sql = """
            SELECT t.*, f.name AS faculty_name, f.is_teaching_group,
                   a.name AS approved_by_name
            FROM dim3_tasks t
            JOIN faculty_roster f ON f.id = t.faculty_id
            LEFT JOIN faculty_roster a ON a.id = t.approved_by_id
            WHERE t.cycle_id = ?
        """
        params: list[Any] = [cycle_id]
        if faculty_id is not None:
            sql += " AND t.faculty_id = ?"
            params.append(faculty_id)
        sql += " ORDER BY t.id DESC"
        return {"tasks": [dict(r) for r in conn.execute(sql, params).fetchall()]}


@router.post("/tasks")
def create_task(
    req: TaskCreate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        assert_cycle_mutable(conn, req.cycle_id)
        if actor.system_role == "teacher" and req.faculty_id != actor.id:
            raise HTTPException(status_code=403, detail="带教老师仅可申报本人的公共教学任务")
        status = initial_review_status_for_target(conn, req.faculty_id)
        ts = now_iso()
        cur = conn.execute(
            """
            INSERT INTO dim3_tasks (
                cycle_id, faculty_id, task_date, quarter, task_type, title,
                points, is_overdue_directive, status, submitted_by_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                req.cycle_id, req.faculty_id, req.task_date, req.quarter, req.task_type,
                req.title, req.points, int(req.is_overdue_directive), status,
                None if actor.is_edu_office else actor.id, ts,
            ),
        )
        tid = int(cur.lastrowid)
        write_audit(conn, actor.emp_code, actor.system_role, "create_task", "dim3_task", tid, {"status": status})
        return {"id": tid, "status": status}


@router.post("/tasks/{task_id}/review")
def review_task(
    task_id: int, req: ReviewDecision, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        row = conn.execute("SELECT * FROM dim3_tasks WHERE id = ?", (task_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="公共任务记录不存在")
        assert_cycle_mutable(conn, int(row["cycle_id"]))
        assert_can_approve_target(conn, actor, int(row["faculty_id"]), "教管贡献任务审核")

        conn.execute(
            """
            UPDATE dim3_tasks
            SET status = ?, approved_by_id = ?, review_note = ?
            WHERE id = ?
            """,
            (req.decision, None if actor.is_edu_office else actor.id, req.review_note, task_id),
        )
        write_audit(
            conn, actor.emp_code, actor.system_role, f"review_task_{req.decision}",
            "dim3_task", task_id, {"target_faculty_id": row["faculty_id"]},
        )
        return {"id": task_id, "status": req.decision, "reviewer": actor.name}


@router.get("/group-sla")
def list_group_sla(
    cycle_id: int, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director", "supervisor"})
        rows = conn.execute(
            """
            SELECT s.*, f.name AS faculty_name, f.role_label
            FROM dim3_group_sla s
            JOIN faculty_roster f ON f.id = s.faculty_id
            WHERE s.cycle_id = ?
            ORDER BY s.quarter DESC, f.id ASC
            """,
            (cycle_id,),
        ).fetchall()
        return {"group_slas": [dict(r) for r in rows]}


@router.post("/group-sla")
def create_group_sla(
    req: GroupSlaCreate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        assert_cycle_mutable(conn, req.cycle_id)
        f = conn.execute("SELECT is_teaching_group, name FROM faculty_roster WHERE id = ?", (req.faculty_id,)).fetchone()
        if not f or not bool(f["is_teaching_group"]):
            raise HTTPException(status_code=400, detail="仅教学小组成员可填报教管季度 SLA 折抵（上限50分）")
        ts = now_iso()
        conn.execute(
            """
            INSERT INTO dim3_group_sla (
                cycle_id, faculty_id, quarter, sla_points, overdue_directives, status, note, created_at
            ) VALUES (?, ?, ?, ?, ?, 'pending_cross_review', ?, ?)
            ON CONFLICT(cycle_id, faculty_id, quarter) DO UPDATE SET
                sla_points = excluded.sla_points,
                overdue_directives = excluded.overdue_directives,
                status = 'pending_cross_review',
                note = excluded.note,
                created_at = excluded.created_at
            """,
            (req.cycle_id, req.faculty_id, req.quarter, req.sla_points, req.overdue_directives, req.note, ts),
        )
        row = conn.execute(
            "SELECT id FROM dim3_group_sla WHERE cycle_id = ? AND faculty_id = ? AND quarter = ?",
            (req.cycle_id, req.faculty_id, req.quarter),
        ).fetchone()
        sid = int(row["id"])
        write_audit(conn, actor.emp_code, actor.system_role, "upsert_group_sla", "dim3_group_sla", sid, req.model_dump())
        return {"id": sid, "status": "pending_cross_review"}


@router.post("/group-sla/{sla_id}/review")
def review_group_sla(
    sla_id: int, req: ReviewDecision, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        row = conn.execute("SELECT * FROM dim3_group_sla WHERE id = ?", (sla_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="季度SLA记录不存在")
        assert_cycle_mutable(conn, int(row["cycle_id"]))
        assert_can_approve_target(conn, actor, int(row["faculty_id"]), "教管季度SLA复核")
        conn.execute(
            "UPDATE dim3_group_sla SET status = ?, approved_by_id = ?, note = CASE WHEN ? != '' THEN ? ELSE note END WHERE id = ?",
            (req.decision, None if actor.is_edu_office else actor.id, req.review_note, req.review_note, sla_id),
        )
        write_audit(conn, actor.emp_code, actor.system_role, f"review_sla_{req.decision}", "dim3_group_sla", sla_id, {})
        return {"id": sla_id, "status": req.decision, "reviewer": actor.name}
