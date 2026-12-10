"""Password-authenticated login (emp_code + password, default 88888888), cycle management, and dynamic 16+ faculty roster CRUD."""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.database import DEFAULT_RULE_CONFIG, get_conn, now_iso, write_audit
from app.models import FacultyCreate, FacultyUpdate
from app.recusal import (
    DEFAULT_INIT_PASSWORD,
    EDU_OFFICE_ACTOR,
    get_token_header,
    hash_password,
    require_roles,
    resolve_actor,
    sign_token,
    verify_password,
)
from app.seed_data import clear_demo_records_keep_roster

router = APIRouter(prefix="/api", tags=["auth_roster"])


class LoginRequest(BaseModel):
    emp_code: str = Field(..., min_length=2, max_length=32)
    password: str = Field(..., min_length=1, max_length=64)


class ChangePasswordRequest(BaseModel):
    old_password: str = Field(..., min_length=1, max_length=64)
    new_password: str = Field(..., min_length=6, max_length=64)


class CycleCreateRequest(BaseModel):
    year: int
    name: str


def _strip_secret(row_dict: dict[str, Any]) -> dict[str, Any]:
    row_dict.pop("password_hash", None)
    return row_dict


@router.post("/auth/login")
def login(req: LoginRequest) -> dict[str, Any]:
    emp = req.emp_code.strip()
    pwd = req.password.strip()
    with get_conn() as conn:
        if emp == EDU_OFFICE_ACTOR["emp_code"]:
            if pwd != DEFAULT_INIT_PASSWORD:
                raise HTTPException(status_code=401, detail="工号或密码错误")
            write_audit(conn, emp, "director", "login_success", "auth", emp, {})
            return {
                "token": sign_token(EDU_OFFICE_ACTOR["emp_code"]),
                "actor": EDU_OFFICE_ACTOR,
            }
        row = conn.execute(
            """
            SELECT id, emp_code, name, title, role_label, system_role, is_teaching_group, active_months, password_hash
            FROM faculty_roster WHERE emp_code = ? AND status = 'active'
            """,
            (emp,),
        ).fetchone()
        if not row:
            from app.residents import resident_by_emp

            stu = resident_by_emp(conn, emp)
            if not stu or not verify_password(pwd, str(stu["password_hash"] or "")):
                raise HTTPException(status_code=401, detail="工号或密码错误，请核对工号与密码（初始密码 88888888）")
            write_audit(conn, emp, "resident", "login_success", "auth", emp, {})
            return {
                "token": sign_token(emp),
                "actor": {
                    "id": int(stu["id"]),
                    "emp_code": stu["emp_code"],
                    "name": stu["name"],
                    "title": "",
                    "role_label": "规培学员",
                    "system_role": "resident",
                    "is_teaching_group": False,
                    "is_edu_office": False,
                    "is_resident": True,
                    "anon_code": stu["anon_code"],
                    "is_default_password": pwd == DEFAULT_INIT_PASSWORD,
                },
            }
        if not verify_password(pwd, str(row["password_hash"] or "")):
            raise HTTPException(status_code=401, detail="工号或密码错误，请核对工号与密码（初始密码 88888888）")
        actor_dict = _strip_secret(dict(row))
        actor_dict["is_edu_office"] = False
        actor_dict["is_default_password"] = (pwd == DEFAULT_INIT_PASSWORD)
        write_audit(conn, emp, str(row["system_role"]), "login_success", "auth", emp, {})
        return {
            "token": sign_token(str(row["emp_code"])),
            "actor": actor_dict,
        }


@router.post("/auth/change-password")
def change_password(
    req: ChangePasswordRequest, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        if actor.is_edu_office:
            raise HTTPException(status_code=400, detail="内置科教科账号密码通过服务器环境变量配置")
        if actor.is_resident:
            row = conn.execute(
                "SELECT password_hash FROM resident_accounts WHERE emp_code = ?", (actor.emp_code,)
            ).fetchone()
            if not row or not verify_password(req.old_password.strip(), str(row["password_hash"] or "")):
                raise HTTPException(status_code=401, detail="原密码不正确")
            conn.execute(
                "UPDATE resident_accounts SET password_hash = ? WHERE emp_code = ?",
                (hash_password(req.new_password.strip()), actor.emp_code),
            )
            write_audit(conn, actor.emp_code, actor.system_role, "change_password", "resident", actor.id, {})
            return {"changed": True}
        row = conn.execute(
            "SELECT password_hash FROM faculty_roster WHERE id = ?", (actor.id,)
        ).fetchone()
        if not row or not verify_password(req.old_password.strip(), str(row["password_hash"] or "")):
            raise HTTPException(status_code=401, detail="原密码不正确")
        new_hash = hash_password(req.new_password.strip())
        conn.execute(
            "UPDATE faculty_roster SET password_hash = ?, updated_at = ? WHERE id = ?",
            (new_hash, now_iso(), actor.id),
        )
        write_audit(conn, actor.emp_code, actor.system_role, "change_password", "faculty", actor.id, {})
        return {"changed": True}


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
            "is_resident": actor.is_resident,
            "anon_code": actor.anon_code if actor.is_resident else "",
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
        require_roles(actor, {"director", "secretary"})
        row = conn.execute("SELECT * FROM evaluation_cycles WHERE id = ?", (cycle_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="账期不存在")
        new_status = "frozen" if freeze else "active"
        conn.execute(
            "UPDATE evaluation_cycles SET status = ?, frozen_at = ?, frozen_by = ? WHERE id = ?",
            (new_status, now_iso() if freeze else None, f"{actor.emp_code} {actor.name}" if freeze else None, cycle_id),
        )
        write_audit(conn, actor.emp_code, actor.system_role, f"cycle_{new_status}", "cycle", cycle_id, {})
        return {"cycle_id": cycle_id, "status": new_status}


@router.post("/cycles/{cycle_id}/clear-demo")
def clear_demo_data(
    cycle_id: int, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"director", "secretary"})
        clear_demo_records_keep_roster(conn, cycle_id)
        write_audit(conn, actor.emp_code, actor.system_role, "clear_demo_records", "cycle", cycle_id, {})
        return {"cleared": True, "cycle_id": cycle_id}


@router.get("/roster")
def list_roster(
    include_inactive: bool = False, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        is_admin = actor.system_role in {"director", "secretary"}
        where = "" if (include_inactive and is_admin) else " WHERE status = 'active'"
        if is_admin:
            cols = "id, emp_code, name, title, teach_years, role_label, system_role, is_teaching_group, is_mentor, active_months, leave_note, trainee_months, status"
        else:
            # Regular faculty only receive minimal colleague list needed for Table B peer selection
            cols = "id, emp_code, name, title, role_label, status"
        rows = [dict(r) for r in conn.execute(f"SELECT {cols} FROM faculty_roster{where} ORDER BY id ASC").fetchall()]
        return {"count": len(rows), "roster": rows}


@router.post("/roster")
def create_faculty(
    req: FacultyCreate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        ts = now_iso()
        pw_hash = hash_password(DEFAULT_INIT_PASSWORD)
        try:
            cur = conn.execute(
                """
                INSERT INTO faculty_roster (
                    emp_code, name, title, teach_years, role_label, system_role, is_teaching_group,
                    is_mentor, active_months, leave_note, trainee_months, status, password_hash, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
                """,
                (
                    req.emp_code, req.name, req.title, req.teach_years, req.role_label, req.system_role,
                    int(req.is_teaching_group), int(req.is_mentor), req.active_months,
                    req.leave_note, req.trainee_months, pw_hash, ts, ts,
                ),
            )
        except Exception as exc:
            raise HTTPException(status_code=409, detail=f"工号已存在或数据冲突：{exc}")
        fid = int(cur.lastrowid)
        write_audit(conn, actor.emp_code, actor.system_role, "create_faculty", "faculty", fid, req.model_dump())
        row = conn.execute("SELECT * FROM faculty_roster WHERE id = ?", (fid,)).fetchone()
        return {"faculty": _strip_secret(dict(row))}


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
            return {"faculty": _strip_secret(dict(row))}
        for k in ("is_teaching_group", "is_mentor"):
            if k in updates:
                updates[k] = int(updates[k])
        updates["updated_at"] = now_iso()
        set_clause = ", ".join(f"{k} = ?" for k in updates)
        try:
            conn.execute(
                f"UPDATE faculty_roster SET {set_clause} WHERE id = ?",
                (*updates.values(), faculty_id),
            )
        except Exception as exc:
            raise HTTPException(status_code=409, detail=f"工号冲突或更新失败：{exc}")
        write_audit(conn, actor.emp_code, actor.system_role, "update_faculty", "faculty", faculty_id, updates)
        updated = conn.execute("SELECT * FROM faculty_roster WHERE id = ?", (faculty_id,)).fetchone()
        return {"faculty": _strip_secret(dict(updated))}


@router.post("/roster/{faculty_id}/reset-password")
def reset_faculty_password(
    faculty_id: int, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        row = conn.execute("SELECT id, emp_code, name FROM faculty_roster WHERE id = ?", (faculty_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="师资不存在")
        conn.execute(
            "UPDATE faculty_roster SET password_hash = ?, updated_at = ? WHERE id = ?",
            (hash_password(DEFAULT_INIT_PASSWORD), now_iso(), faculty_id),
        )
        write_audit(conn, actor.emp_code, actor.system_role, "reset_password", "faculty", faculty_id, {})
        return {"reset": True, "emp_code": row["emp_code"], "name": row["name"]}
