"""Auth, role personas, cycle management, and dynamic 16+ faculty roster CRUD."""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.database import DEFAULT_RULE_CONFIG, get_conn, now_iso, write_audit
from app.models import FacultyCreate, FacultyUpdate
from app.recusal import (
    EDU_OFFICE_ACTOR,
    get_token_header,
    require_roles,
    resolve_actor,
    sign_token,
)
from app.seed_data import clear_demo_records_keep_roster, seed_database

router = APIRouter(prefix="/api", tags=["auth_roster"])


class LoginRequest(BaseModel):
    emp_code: str


class CycleCreateRequest(BaseModel):
    year: int
    name: str


@router.get("/auth/personas")
def list_login_personas() -> dict[str, Any]:
    """Return available login accounts (no PII/phones) for local/LAN role sign-in."""
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT id, emp_code, name, title, role_label, system_role, is_teaching_group, status
            FROM faculty_roster
            WHERE status = 'active'
            ORDER BY id ASC
            """
        ).fetchall()
    personas = [dict(EDU_OFFICE_ACTOR)] + [dict(r) for r in rows]
    return {"personas": personas}


@router.post("/auth/login")
def login(req: LoginRequest) -> dict[str, Any]:
    with get_conn() as conn:
        if req.emp_code == EDU_OFFICE_ACTOR["emp_code"]:
            return {
                "token": sign_token(EDU_OFFICE_ACTOR["emp_code"]),
                "actor": EDU_OFFICE_ACTOR,
            }
        row = conn.execute(
            """
            SELECT id, emp_code, name, title, role_label, system_role, is_teaching_group, active_months
            FROM faculty_roster WHERE emp_code = ? AND status = 'active'
            """,
            (req.emp_code,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="工号不存在或已停用")
        return {
            "token": sign_token(str(row["emp_code"])),
            "actor": {**dict(row), "is_edu_office": False},
        }


@router.get("/me")
def get_me(token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        return {
            "id": actor.id,
            "emp_code": actor.emp_code,
            "name": actor.name,
            "role_label": actor.role_label,
            "system_role": actor.system_role,
            "is_teaching_group": actor.is_teaching_group,
            "is_edu_office": actor.is_edu_office,
        }


@router.get("/cycles")
def list_cycles(token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        resolve_actor(conn, token)
        rows = conn.execute("SELECT * FROM evaluation_cycles ORDER BY year DESC").fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["rule_config"] = json.loads(d.pop("rule_config_json"))
            out.append(d)
        return {"cycles": out}


@router.post("/cycles")
def create_cycle(
    req: CycleCreateRequest, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"director", "secretary"})
        ts = now_iso()
        try:
            cur = conn.execute(
                """
                INSERT INTO evaluation_cycles (year, name, status, rule_config_json, created_at)
                VALUES (?, ?, 'active', ?, ?)
                """,
                (req.year, req.name.strip(), json.dumps(DEFAULT_RULE_CONFIG, ensure_ascii=False), ts),
            )
        except Exception as exc:
            raise HTTPException(status_code=409, detail=f"该年度账期已存在：{exc}")
        cid = int(cur.lastrowid)
        write_audit(conn, actor.emp_code, actor.system_role, "create_cycle", "cycle", cid, {"year": req.year})
        return {"id": cid, "year": req.year, "name": req.name}


@router.post("/cycles/{cycle_id}/freeze")
def toggle_freeze_cycle(
    cycle_id: int, freeze: bool = True, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"director"})
        row = conn.execute("SELECT * FROM evaluation_cycles WHERE id = ?", (cycle_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="账期不存在")
        new_status = "frozen" if freeze else "active"
        conn.execute(
            "UPDATE evaluation_cycles SET status = ?, frozen_at = ?, frozen_by = ? WHERE id = ?",
            (new_status, now_iso() if freeze else None, actor.name if freeze else None, cycle_id),
        )
        write_audit(conn, actor.emp_code, actor.system_role, f"cycle_{new_status}", "cycle", cycle_id, {})
        return {"cycle_id": cycle_id, "status": new_status}


@router.post("/cycles/{cycle_id}/clear-demo")
def clear_demo_data(
    cycle_id: int, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"director"})
        clear_demo_records_keep_roster(conn, cycle_id)
        write_audit(conn, actor.emp_code, actor.system_role, "clear_demo_records", "cycle", cycle_id, {})
        return {"cleared": True, "cycle_id": cycle_id}


@router.get("/roster")
def list_roster(
    include_inactive: bool = False, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        resolve_actor(conn, token)
        sql = "SELECT * FROM faculty_roster" + ("" if include_inactive else " WHERE status = 'active'") + " ORDER BY id ASC"
        rows = [dict(r) for r in conn.execute(sql).fetchall()]
        return {"count": len(rows), "roster": rows}


@router.post("/roster")
def create_faculty(
    req: FacultyCreate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        ts = now_iso()
        try:
            cur = conn.execute(
                """
                INSERT INTO faculty_roster (
                    emp_code, name, title, teach_years, role_label, system_role, is_teaching_group,
                    is_mentor, active_months, leave_note, trainee_months, status, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
                """,
                (
                    req.emp_code, req.name, req.title, req.teach_years, req.role_label, req.system_role,
                    int(req.is_teaching_group), int(req.is_mentor), req.active_months,
                    req.leave_note, req.trainee_months, ts, ts,
                ),
            )
        except Exception as exc:
            raise HTTPException(status_code=409, detail=f"工号已存在或数据冲突：{exc}")
        fid = int(cur.lastrowid)
        write_audit(conn, actor.emp_code, actor.system_role, "create_faculty", "faculty", fid, req.model_dump())
        row = conn.execute("SELECT * FROM faculty_roster WHERE id = ?", (fid,)).fetchone()
        return {"faculty": dict(row)}


@router.put("/roster/{faculty_id}")
def update_faculty(
    faculty_id: int, req: FacultyUpdate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        row = conn.execute("SELECT * FROM faculty_roster WHERE id = ?", (faculty_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="师资不存在")
        updates = req.model_dump(exclude_none=True)
        if not updates:
            return {"faculty": dict(row)}
        for k in ("is_teaching_group", "is_mentor"):
            if k in updates:
                updates[k] = int(updates[k])
        updates["updated_at"] = now_iso()
        set_clause = ", ".join(f"{k} = ?" for k in updates)
        conn.execute(
            f"UPDATE faculty_roster SET {set_clause} WHERE id = ?",
            (*updates.values(), faculty_id),
        )
        write_audit(conn, actor.emp_code, actor.system_role, "update_faculty", "faculty", faculty_id, updates)
        updated = conn.execute("SELECT * FROM faculty_roster WHERE id = ?", (faculty_id,)).fetchone()
        return {"faculty": dict(updated)}
