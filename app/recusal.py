"""Role-based authorization, HMAC session tokens, and conflict-of-interest recusal guards."""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import sqlite3
from dataclasses import dataclass
from typing import Any

from fastapi import Header, HTTPException

_SESSION_SECRET = os.environ.get("EVAL_SESSION_SECRET", "anesthesia-eval-local-lan-2026-secret")
DEFAULT_INIT_PASSWORD = os.environ.get("EVAL_INIT_PASSWORD", "88888888")

# Built-in Hospital Science & Education Office reviewer (outside the 16 evaluated faculty roster)
EDU_OFFICE_ACTOR = {
    "id": 0,
    "emp_code": "EDU001",
    "name": "科教科复核员",
    "role_label": "医院科教科交叉复核",
    "system_role": "director",
    "is_teaching_group": 0,
    "is_edu_office": True,
}


def hash_password(plain: str, salt: str | None = None) -> str:
    salt_hex = salt or os.urandom(12).hex()
    dk = hashlib.pbkdf2_hmac("sha256", plain.encode("utf-8"), salt_hex.encode("utf-8"), 60000).hex()
    return f"pbkdf2${salt_hex}${dk}"


def verify_password(plain: str, stored_hash: str) -> bool:
    if not stored_hash:
        return hmac.compare_digest(plain, DEFAULT_INIT_PASSWORD)
    parts = stored_hash.split("$")
    if len(parts) != 3 or parts[0] != "pbkdf2":
        return False
    _, salt_hex, expected_dk = parts
    dk = hashlib.pbkdf2_hmac("sha256", plain.encode("utf-8"), salt_hex.encode("utf-8"), 60000).hex()
    return hmac.compare_digest(dk, expected_dk)


@dataclass(frozen=True)
class Actor:
    id: int
    emp_code: str
    name: str
    role_label: str
    system_role: str  # secretary | director | supervisor | teacher
    is_teaching_group: bool
    is_edu_office: bool = False
    is_resident: bool = False
    anon_code: str = ""


def sign_token(emp_code: str) -> str:
    sig = hmac.new(_SESSION_SECRET.encode(), emp_code.encode(), hashlib.sha256).hexdigest()[:24]
    return f"{emp_code}.{sig}"


def verify_token(token: str) -> str:
    if "." not in token:
        raise HTTPException(status_code=401, detail="无效登录凭证")
    emp_code, sig = token.rsplit(".", 1)
    expected = hmac.new(_SESSION_SECRET.encode(), emp_code.encode(), hashlib.sha256).hexdigest()[:24]
    if not hmac.compare_digest(sig, expected):
        raise HTTPException(status_code=401, detail="登录凭证校验失败")
    return emp_code


def resolve_actor(conn: sqlite3.Connection, token: str | None) -> Actor:
    if not token:
        # Default fallback only if explicitly requested via header; API requires header
        raise HTTPException(status_code=401, detail="请先选择角色登录")
    emp_code = verify_token(token)
    if emp_code == EDU_OFFICE_ACTOR["emp_code"]:
        return Actor(
            id=0,
            emp_code=EDU_OFFICE_ACTOR["emp_code"],
            name=EDU_OFFICE_ACTOR["name"],
            role_label=EDU_OFFICE_ACTOR["role_label"],
            system_role="director",
            is_teaching_group=False,
            is_edu_office=True,
        )
    row = conn.execute(
        "SELECT id, emp_code, name, role_label, system_role, is_teaching_group FROM faculty_roster WHERE emp_code = ?",
        (emp_code,),
    ).fetchone()
    if not row:
        from app.residents import resident_by_emp

        stu = resident_by_emp(conn, emp_code)
        if not stu:
            raise HTTPException(status_code=401, detail="账号不存在或已移除")
        return Actor(
            id=int(stu["id"]),
            emp_code=str(stu["emp_code"]),
            name=str(stu["name"]),
            role_label="规培学员",
            system_role="resident",
            is_teaching_group=False,
            is_edu_office=False,
            is_resident=True,
            anon_code=str(stu["anon_code"]),
        )
    return Actor(
        id=int(row["id"]),
        emp_code=str(row["emp_code"]),
        name=str(row["name"]),
        role_label=str(row["role_label"]),
        system_role=str(row["system_role"]),
        is_teaching_group=bool(row["is_teaching_group"]),
        is_edu_office=False,
    )


def require_roles(actor: Actor, allowed: set[str]) -> None:
    if actor.system_role not in allowed:
        raise HTTPException(
            status_code=403,
            detail=f"权限不足：当前角色「{actor.role_label}」无权执行此操作",
        )


def assert_cycle_mutable(conn: sqlite3.Connection, cycle_id: int) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM evaluation_cycles WHERE id = ?", (cycle_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="考核周期不存在")
    if row["status"] == "frozen":
        raise HTTPException(status_code=409, detail="该年度考核账期已冻结归档，禁止直接修改数据")
    return row


def assert_not_self_eval(actor: Actor, target_faculty_id: int, action_label: str) -> None:
    if not actor.is_edu_office and actor.id == target_faculty_id:
        raise HTTPException(
            status_code=403,
            detail=f"利益回避硬拦截：严禁对本人执行「{action_label}」",
        )


def assert_can_approve_target(
    conn: sqlite3.Connection,
    actor: Actor,
    target_faculty_id: int,
    action_label: str,
) -> None:
    """Enforce conflict-of-interest recusal:
    1. Nobody can ever approve/review their own item.
    2. Teaching-group members are cross-reviewed by the designated base-side signer plus EDU001.
    3. For ordinary faculty, secretary or director/edu_office may approve.
    """
    assert_not_self_eval(actor, target_faculty_id, action_label)
    target = conn.execute(
        "SELECT id, name, is_teaching_group FROM faculty_roster WHERE id = ?",
        (target_faculty_id,),
    ).fetchone()
    if not target:
        raise HTTPException(status_code=404, detail="目标师资不存在")

    target_is_group = bool(target["is_teaching_group"])
    if target_is_group:
        if actor.system_role != "director":
            raise HTTPException(
                status_code=403,
                detail=(
                    f"利益回避硬拦截：「{target['name']}」属于教学小组成员，"
                    f"「{action_label}」禁止由教学秘书或同组成员审批，须转交基地主任或科教科复核员交叉复核"
                ),
            )
    else:
        require_roles(actor, {"secretary", "director"})


def initial_review_status_for_target(conn: sqlite3.Connection, target_faculty_id: int) -> str:
    row = conn.execute(
        "SELECT is_teaching_group FROM faculty_roster WHERE id = ?",
        (target_faculty_id,),
    ).fetchone()
    if row and bool(row["is_teaching_group"]):
        return "pending_cross_review"
    return "pending"


BASE_DIRECTOR_EMP_CODE = "2000725"
XU_SHIHAO_EMP_CODE = "2006022"
# 韩晓东 2003819 不再是基地侧签核人。整表/任意模块改分仍只给基地主任与科教科。
TABLE_C_MODULE_OVERRIDE = {BASE_DIRECTOR_EMP_CODE, "EDU001"}
TABLE_C_MODULE_OWNERS = {
    "ethics": "2006022",            # 徐时好: 师德与教学意识(10)
    "activity_research": "2004868", # 王静: 教学活动(30) + 教研与奖项(10)
    "norm_exam": "2006063",         # 陈颖: 教学规范与出科考(30)
    "meeting": "2004820",           # 李力: 会议与配合(5)
    "supervision": "2010384",       # 林立: 督导与教学能力(15)
}


def assert_can_edit_table_c_module(actor: Actor, target_faculty_id: int, module_key: str) -> None:
    assert_not_self_eval(actor, target_faculty_id, "录入本人表B分工考核")
    owner_code = TABLE_C_MODULE_OWNERS.get(module_key)
    if not owner_code:
        raise HTTPException(status_code=400, detail=f"未知表B模块: {module_key}")
    if actor.emp_code != owner_code and actor.emp_code not in TABLE_C_MODULE_OVERRIDE:
        raise HTTPException(
            status_code=403,
            detail="分工权限隔离：该模块仅限指定教管分工成员或基地主任/科教科录入",
        )


def designated_base_side_code(emp_code: str, is_teaching_group: bool) -> str:
    """基地侧工号。空字符串表示没有基地侧（李宇只由科教科独立复核）。

    徐时好本人由李宇签；其余教管（含韩晓东）由徐时好签；普通带教终审仍是李宇。
    """
    code = str(emp_code or "")
    if code in {BASE_DIRECTOR_EMP_CODE, "T001"}:
        return ""
    if is_teaching_group:
        return BASE_DIRECTOR_EMP_CODE if code == XU_SHIHAO_EMP_CODE else XU_SHIHAO_EMP_CODE
    return BASE_DIRECTOR_EMP_CODE


def is_designated_base_side_reviewer(actor: Actor, emp_code: str, is_teaching_group: bool) -> bool:
    if actor.is_edu_office or actor.emp_code == emp_code:
        return False
    expected = designated_base_side_code(emp_code, is_teaching_group)
    return bool(expected) and actor.emp_code == expected


def can_final_review_table_c_target(actor: Actor, emp_code: str, is_teaching_group: bool) -> bool:
    code = str(emp_code or "")
    if actor.emp_code == code and not actor.is_edu_office:
        return False
    if code in {BASE_DIRECTOR_EMP_CODE, "T001"}:
        return bool(actor.is_edu_office)
    if actor.is_edu_office:
        return True
    if is_teaching_group:
        return is_designated_base_side_reviewer(actor, code, True)
    return actor.emp_code == BASE_DIRECTOR_EMP_CODE


def assert_can_final_review_table_c(
    conn: sqlite3.Connection,
    actor: Actor,
    target_faculty_id: int,
    action_label: str,
) -> None:
    assert_not_self_eval(actor, target_faculty_id, action_label)
    target = conn.execute(
        "SELECT id, emp_code, name, is_teaching_group FROM faculty_roster WHERE id = ?",
        (target_faculty_id,),
    ).fetchone()
    if not target:
        raise HTTPException(status_code=404, detail="目标师资不存在")
    if str(target["emp_code"]) == BASE_DIRECTOR_EMP_CODE and not actor.is_edu_office:
        raise HTTPException(
            status_code=403,
            detail="利益回避硬拦截：基地主任本人考核须由科教科复核员(EDU001)独立复核",
        )
    if not can_final_review_table_c_target(actor, str(target["emp_code"]), bool(target["is_teaching_group"])):
        raise HTTPException(
            status_code=403,
            detail="权限隔离：基地侧签核须由指定复核人执行（徐时好由李宇签，其余教管由徐时好签；普通带教终审仍为李宇或科教科）",
        )


def is_edu_side_reviewer(actor: Actor) -> bool:
    return bool(actor.is_edu_office)


def get_token_header(x_eval_token: str | None = Header(default=None)) -> str | None:
    return x_eval_token
