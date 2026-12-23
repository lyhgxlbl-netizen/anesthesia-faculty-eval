"""Evaluation router for Table A (resident 50%), stored Table B, Table C (management 50%), activities, supervisions, and appeals."""
from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from app.database import DEFAULT_RULE_CONFIG, get_conn, now_iso, write_audit
from app.models import (
    ActivityCreate,
    AppealCreate,
    AppealResolve,
    ResidentEvalCreate,
    ResidentEvalValidityUpdate,
    ResidentRosterImport,
    ReviewDecision,
    SupervisionCreate,
    TableBEvalCreate,
    TableCMgmtUpsert,
    TableCModulePatch,
    TableCVetoUpdate,
)
from app.evidence import (
    EvidenceError,
    is_month_key,
    sanitize_exam_screenshots,
    sanitize_meeting_record,
    sanitize_teaching_schedule,
)
from app.recusal import (
    BASE_DIRECTOR_EMP_CODE,
    assert_can_approve_target,
    assert_can_edit_table_c_module,
    assert_can_final_review_table_c,
    assert_cycle_mutable,
    assert_not_self_eval,
    can_final_review_table_c_target,
    get_token_header,
    initial_review_status_for_target,
    is_score_evaluatee,
    require_roles,
    resolve_actor,
)
from app.scoring_engine import (
    check_activity_four_gates,
    compute_supervision_raw_score,
    compute_table_c_modules,
)

router = APIRouter(prefix="/api", tags=["evaluations"])


# =============================================================================
# Table A: 规培学员匿名评价 (50%) — 支持扫码免登录匿名提交
# =============================================================================
@router.get("/public/roster-for-resident")
def public_roster_for_resident() -> dict[str, Any]:
    """Public minimal faculty list (id, name, title) for QR-scanned resident exit evaluation (no login)."""
    with get_conn() as conn:
        cycle = conn.execute("SELECT id, year, name, status FROM evaluation_cycles ORDER BY year DESC LIMIT 1").fetchone()
        rows = conn.execute(
            "SELECT id, emp_code, name, title, role_label FROM faculty_roster WHERE status = 'active' ORDER BY id ASC"
        ).fetchall()
    return {
        "cycle": dict(cycle) if cycle else None,
        "faculty": [dict(r) for r in rows],
    }


@router.post("/public/resident-eval")
def submit_resident_eval_public(
    req: ResidentEvalCreate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    """Table A submission for a logged-in resident. The stored code is the account's fixed anonymous code."""
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        if not actor.is_resident or not actor.anon_code:
            raise HTTPException(status_code=403, detail="请使用学员账号登录后再提交评价")
        from app.residents import eval_open_at, submissions_open

        if not submissions_open(eval_open_at(conn)):
            raise HTTPException(status_code=403, detail="评价尚未开放。开始时间为北京时间 2026-12-25 00:00")
        assert_cycle_mutable(conn, req.cycle_id)
        f = conn.execute("SELECT id, name, emp_code FROM faculty_roster WHERE id = ? AND status = 'active'", (req.faculty_id,)).fetchone()
        if not f:
            raise HTTPException(status_code=404, detail="被评带教老师不存在或未在岗")
        if not is_score_evaluatee(str(f["emp_code"])):
            raise HTTPException(status_code=403, detail="基地主任不参与被评分")
        tot = round(req.attitude_score + req.content_score + req.method_score + req.effect_score, 2)
        ts = now_iso()
        cur = conn.execute(
            """
            INSERT INTO table_a_resident_evals (
                cycle_id, faculty_id, rater_code, rotation_month,
                attitude_score, content_score, method_score, effect_score,
                total_score, is_valid, invalid_reason, comments, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, '', ?, ?)
            """,
            (
                req.cycle_id, req.faculty_id, actor.anon_code, req.rotation_month,
                req.attitude_score, req.content_score, req.method_score, req.effect_score,
                tot, req.comments, ts,
            ),
        )
        rid = int(cur.lastrowid)
        write_audit(conn, actor.emp_code, "resident", "submit_table_a", "table_a", rid, {"faculty_id": req.faculty_id, "total": tot})
        return {"id": rid, "total_score": tot, "faculty_name": f["name"], "rater_code": actor.anon_code}


@router.post("/resident/roster-import")
def resident_roster_import(req: ResidentRosterImport, token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        from app.residents import MAINTAINER_EMP, import_resident_roster

        if actor.emp_code != MAINTAINER_EMP:
            raise HTTPException(status_code=403, detail="仅系统维护管理员可导入学员名册")
        rows = [row.model_dump() for row in req.students]
        try:
            summary = import_resident_roster(conn, rows, rotate=req.rotate)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        write_audit(conn, actor.emp_code, actor.system_role, "import_resident_roster", "resident", summary["imported"], {"created": summary["created"], "rotated": summary["rotated"]})
        return {"ok": True, "summary": summary, "message": "已导入学员名册，匿名编码只保存在数据库"}


@router.get("/resident/my-progress")
def resident_my_progress(token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        if not actor.is_resident:
            raise HTTPException(status_code=403, detail="仅学员账号可查看本人评价进度")
        from app.residents import eval_open_at, progress_for_code

        prog = progress_for_code(conn, actor.anon_code)
        return {
            "anon_code": actor.anon_code,
            "eval_open_at": eval_open_at(conn),
            **prog,
        }


@router.get("/resident/overdue")
def resident_overdue(token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        from app.residents import MAINTAINER_EMP, overdue_rows

        if actor.emp_code != MAINTAINER_EMP:
            raise HTTPException(status_code=403, detail="未评学员对照仅系统维护管理员可查看")
        return overdue_rows(conn)


@router.get("/table-a")
def list_table_a(
    cycle_id: int, faculty_id: int | None = None, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    """Confidentiality Rule 9: Raw Table A records are restricted to secretary/director only."""
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        sql = """
            SELECT a.*, f.name AS faculty_name, f.emp_code
            FROM table_a_resident_evals a
            JOIN faculty_roster f ON f.id = a.faculty_id
            WHERE a.cycle_id = ?
        """
        params: list[Any] = [cycle_id]
        if faculty_id is not None:
            sql += " AND a.faculty_id = ?"
            params.append(faculty_id)
        sql += " ORDER BY a.id DESC"
        return {"records": [dict(r) for r in conn.execute(sql, params).fetchall()]}


@router.patch("/table-a/{record_id}/validity")
def update_table_a_validity(
    record_id: int, req: ResidentEvalValidityUpdate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        row = conn.execute("SELECT * FROM table_a_resident_evals WHERE id = ?", (record_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="评价记录不存在")
        assert_cycle_mutable(conn, int(row["cycle_id"]))
        assert_not_self_eval(actor, int(row["faculty_id"]), "修改本人学员评价有效性")
        conn.execute(
            "UPDATE table_a_resident_evals SET is_valid = ?, invalid_reason = ? WHERE id = ?",
            (int(req.is_valid), req.invalid_reason, record_id),
        )
        write_audit(conn, actor.emp_code, actor.system_role, "update_table_a_validity", "table_a", record_id, req.model_dump())
        return {"id": record_id, "is_valid": req.is_valid}


# =============================================================================
# Table B: 教师自评与同行互评（接口保留；第一版年度加权不计入）
# =============================================================================
@router.get("/table-b")
def list_table_b(
    cycle_id: int, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        sql = """
            SELECT b.*, f.name AS faculty_name, f.emp_code
            FROM table_b_peer_self_evals b
            JOIN faculty_roster f ON f.id = b.faculty_id
            WHERE b.cycle_id = ?
        """
        params: list[Any] = [cycle_id]
        if actor.system_role in {"teacher", "supervisor"}:
            sql += " AND (b.evaluator_id = ? OR (b.eval_type = 'self' AND b.faculty_id = ?))"
            params.extend([actor.id, actor.id])
        sql += " ORDER BY b.id DESC"
        return {"records": [dict(r) for r in conn.execute(sql, params).fetchall()]}


@router.post("/table-b")
def create_table_b(
    req: TableBEvalCreate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        if actor.is_edu_office:
            raise HTTPException(status_code=400, detail="表B自评/同行互评须由在岗麻醉科医师填写")
        assert_cycle_mutable(conn, req.cycle_id)
        target = conn.execute("SELECT emp_code FROM faculty_roster WHERE id = ?", (req.faculty_id,)).fetchone()
        if not target:
            raise HTTPException(status_code=404, detail="被评师资不存在")
        if not is_score_evaluatee(str(target["emp_code"])):
            raise HTTPException(status_code=403, detail="基地主任不参与被评分")
        if req.eval_type == "self":
            if req.faculty_id != actor.id:
                raise HTTPException(status_code=403, detail="教师自评仅允许填写本人")
            # Replace previous self-eval in same cycle so each teacher has 1 self-eval
            conn.execute(
                "DELETE FROM table_b_peer_self_evals WHERE cycle_id = ? AND faculty_id = ? AND eval_type = 'self'",
                (req.cycle_id, actor.id),
            )
        else:
            assert_not_self_eval(actor, req.faculty_id, "表B同行互评")

        tot = round(req.investment_score + req.ability_score + req.research_collab_score + req.ethics_score, 2)
        ts = now_iso()
        cur = conn.execute(
            """
            INSERT INTO table_b_peer_self_evals (
                cycle_id, faculty_id, eval_type, evaluator_id, evaluator_code,
                investment_score, ability_score, research_collab_score, ethics_score,
                total_score, is_valid, comments, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
            """,
            (
                req.cycle_id, req.faculty_id, req.eval_type, actor.id, actor.emp_code,
                req.investment_score, req.ability_score, req.research_collab_score, req.ethics_score,
                tot, req.comments, ts,
            ),
        )
        bid = int(cur.lastrowid)
        write_audit(conn, actor.emp_code, actor.system_role, f"submit_table_b_{req.eval_type}", "table_b", bid, {"total": tot})
        return {"id": bid, "total_score": tot, "eval_type": req.eval_type}


# =============================================================================
# Table C: 教管年度考核评分 (50%) — 含利益回避交叉复核硬锁 & 一票否决
# =============================================================================
@router.get("/table-c")
def list_table_c(
    cycle_id: int, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        sql = """
            SELECT c.*, f.name AS faculty_name, f.emp_code, f.title AS faculty_title,
                   f.active_months, f.is_teaching_group
            FROM table_c_mgmt_evals c
            JOIN faculty_roster f ON f.id = c.faculty_id
            WHERE c.cycle_id = ?
        """
        params: list[Any] = [cycle_id]
        if actor.system_role in {"teacher", "supervisor"}:
            sql += " AND c.faculty_id = ?"
            params.append(actor.id)
        sql += " ORDER BY f.id ASC"
        out = []
        for r in conn.execute(sql, params).fetchall():
            d = dict(r)
            try:
                d["exam_screenshots"] = json.loads(d.get("exam_screenshots_json") or "[]")
            except json.JSONDecodeError:
                d["exam_screenshots"] = []
            comp = compute_table_c_modules(
                d,
                bool(d["is_teaching_group"]),
                str(d["emp_code"]) == BASE_DIRECTOR_EMP_CODE,
                str(d["emp_code"]),
            )
            d.update(comp)
            out.append(d)
        return {"records": out}


def _save_table_c_row(
    conn: Any,
    cycle_id: int,
    faculty_id: int,
    raw_fields: dict[str, Any],
    is_teaching_group: bool,
    is_base_director: bool,
    veto_flag: bool,
    review_status: str,
    submitted_by_id: int | None,
    approved_by_id: int | None,
    rev_base_code: str = "",
    rev_base_at: str = "",
    rev_edu_code: str = "",
    rev_edu_at: str = "",
) -> tuple[int, dict[str, Any]]:
    emp_row = conn.execute("SELECT emp_code FROM faculty_roster WHERE id = ?", (faculty_id,)).fetchone()
    comp = compute_table_c_modules(
        {**raw_fields, "veto_flag": int(veto_flag)},
        is_teaching_group,
        is_base_director,
        str(emp_row["emp_code"]) if emp_row else None,
    )
    ts = now_iso()
    conn.execute(
        """
        INSERT INTO table_c_mgmt_evals (
            cycle_id, faculty_id,
            ethics_awareness, teaching_activity, teaching_norm,
            meeting_coop, supervision_cap, research_dev,
            base_score, bonus_score, mgmt_total, veto_flag, evidence_note,
            ethics_deduct, ethics_note, sched_status, n_skill, n_round, n_case, n_lecture, n_super,
            research_detail, research_score, act_note,
            exam_deduct, norm_deduct, norm_note,
            meeting_attend, meeting_deduct, meeting_note,
            super_raw, super_note,
            review_status, submitted_by_id, approved_by_id,
            rev_base_code, rev_base_at, rev_edu_code, rev_edu_at,
            updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(cycle_id, faculty_id) DO UPDATE SET
            ethics_awareness = excluded.ethics_awareness,
            teaching_activity = excluded.teaching_activity,
            teaching_norm = excluded.teaching_norm,
            meeting_coop = excluded.meeting_coop,
            supervision_cap = excluded.supervision_cap,
            research_dev = excluded.research_dev,
            base_score = excluded.base_score,
            bonus_score = excluded.bonus_score,
            mgmt_total = excluded.mgmt_total,
            veto_flag = excluded.veto_flag,
            evidence_note = excluded.evidence_note,
            ethics_deduct = excluded.ethics_deduct,
            ethics_note = excluded.ethics_note,
            sched_status = excluded.sched_status,
            n_skill = excluded.n_skill,
            n_round = excluded.n_round,
            n_case = excluded.n_case,
            n_lecture = excluded.n_lecture,
            n_super = excluded.n_super,
            research_detail = excluded.research_detail,
            research_score = excluded.research_score,
            act_note = excluded.act_note,
            exam_deduct = excluded.exam_deduct,
            norm_deduct = excluded.norm_deduct,
            norm_note = excluded.norm_note,
            meeting_attend = excluded.meeting_attend,
            meeting_deduct = excluded.meeting_deduct,
            meeting_note = excluded.meeting_note,
            super_raw = excluded.super_raw,
            super_note = excluded.super_note,
            review_status = excluded.review_status,
            submitted_by_id = excluded.submitted_by_id,
            approved_by_id = excluded.approved_by_id,
            rev_base_code = excluded.rev_base_code,
            rev_base_at = excluded.rev_base_at,
            rev_edu_code = excluded.rev_edu_code,
            rev_edu_at = excluded.rev_edu_at,
            updated_at = excluded.updated_at
        """,
        (
            cycle_id, faculty_id,
            comp["ethics_awareness"], comp["teaching_activity"], comp["teaching_norm"],
            comp["meeting_coop"], comp["supervision_cap"], comp["research_dev"],
            comp["mgmt_total"], 0.0, comp["mgmt_total"], int(veto_flag), comp["combined_note"],
            float(raw_fields.get("ethics_deduct", 0.0) or 0.0),
            str(raw_fields.get("ethics_note", "") or ""),
            str(raw_fields.get("sched_status", "正常排课") or "正常排课"),
            int(raw_fields.get("n_skill", 0) or 0),
            int(raw_fields.get("n_round", 0) or 0),
            int(raw_fields.get("n_case", 0) or 0),
            int(raw_fields.get("n_lecture", 0) or 0),
            int(raw_fields.get("n_super", 0) or 0),
            str(raw_fields.get("research_detail", "") or ""),
            float(raw_fields.get("research_score", 0.0) or 0.0),
            str(raw_fields.get("act_note", "") or ""),
            float(raw_fields.get("exam_deduct", 0.0) or 0.0),
            float(raw_fields.get("norm_deduct", 0.0) or 0.0),
            str(raw_fields.get("norm_note", "") or ""),
            str(raw_fields.get("meeting_attend", "是" if is_teaching_group else "否") or "否"),
            float(raw_fields.get("meeting_deduct", 0.0) or 0.0),
            str(raw_fields.get("meeting_note", "") or ""),
            str(raw_fields.get("super_raw", "未评分") or "未评分"),
            str(raw_fields.get("super_note", "") or ""),
            review_status,
            submitted_by_id,
            approved_by_id,
            rev_base_code,
            rev_base_at,
            rev_edu_code,
            rev_edu_at,
            ts,
        ),
    )
    row = conn.execute(
        "SELECT id FROM table_c_mgmt_evals WHERE cycle_id = ? AND faculty_id = ?",
        (cycle_id, faculty_id),
    ).fetchone()
    return int(row["id"]), comp


@router.post("/table-c")
def upsert_table_c(
    req: TableCMgmtUpsert, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        assert_cycle_mutable(conn, req.cycle_id)
        assert_not_self_eval(actor, req.faculty_id, "录入本人表B教管评分")

        target = conn.execute(
            "SELECT emp_code, is_teaching_group FROM faculty_roster WHERE id = ?",
            (req.faculty_id,),
        ).fetchone()
        if not target:
            raise HTTPException(status_code=404, detail="师资不存在")
        if not is_score_evaluatee(str(target["emp_code"])):
            raise HTTPException(status_code=403, detail="基地主任不参与被评分")
        if not can_final_review_table_c_target(actor, str(target["emp_code"]), bool(target["is_teaching_group"])):
            raise HTTPException(
                status_code=403,
                detail="分工权限隔离：整表提交仅限该被评人的指定基地侧复核人或科教科执行",
            )

        is_tg = bool(target["is_teaching_group"])
        is_dir = str(target["emp_code"]) == BASE_DIRECTOR_EMP_CODE
        raw_fields = req.model_dump()

        ts_now = now_iso()
        rev_base_code, rev_base_at, rev_edu_code, rev_edu_at = "", "", "", ""
        review_status = "approved"
        rev_base_code, rev_base_at = actor.emp_code, ts_now

        cid, comp = _save_table_c_row(
            conn,
            req.cycle_id,
            req.faculty_id,
            raw_fields,
            is_tg,
            is_dir,
            req.veto_flag,
            review_status,
            None if actor.is_edu_office else actor.id,
            (None if actor.is_edu_office else actor.id) if review_status == "approved" else None,
            rev_base_code,
            rev_base_at,
            rev_edu_code,
            rev_edu_at,
        )
        write_audit(
            conn, actor.emp_code, actor.system_role, "upsert_table_c", "table_c", cid,
            {"total": comp["mgmt_total"], "status": review_status, "veto": req.veto_flag},
        )
        return {
            "id": cid,
            "base_score": comp["mgmt_total"],
            "mgmt_total": comp["mgmt_total"],
            "review_status": review_status,
            "rev_base_code": rev_base_code,
            "rev_edu_code": rev_edu_code,
            **comp,
        }


_MODULE_ALLOWED_FIELDS: dict[str, tuple[str, ...]] = {
    "ethics": ("ethics_deduct", "ethics_note"),
    "activity_research": (
        "sched_status", "n_skill", "n_round", "n_case", "n_lecture", "n_super",
        "research_detail", "research_score", "act_note",
    ),
    "norm_exam": ("exam_deduct", "norm_deduct", "norm_note", "exam_screenshots"),
    "meeting": ("meeting_attend", "meeting_deduct", "meeting_note"),
    "supervision": ("super_raw", "super_note"),
}


@router.patch("/table-c/module")
def patch_table_c_module(
    req: TableCModulePatch, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        assert_cycle_mutable(conn, req.cycle_id)
        assert_can_edit_table_c_module(actor, req.faculty_id, req.module)

        target = conn.execute(
            "SELECT emp_code, is_teaching_group FROM faculty_roster WHERE id = ?",
            (req.faculty_id,),
        ).fetchone()
        if not target:
            raise HTTPException(status_code=404, detail="师资不存在")
        if not is_score_evaluatee(str(target["emp_code"])):
            raise HTTPException(status_code=403, detail="基地主任不参与被评分")

        is_tg = bool(target["is_teaching_group"])
        is_dir = str(target["emp_code"]) == BASE_DIRECTOR_EMP_CODE
        existing = conn.execute(
            "SELECT * FROM table_c_mgmt_evals WHERE cycle_id = ? AND faculty_id = ?",
            (req.cycle_id, req.faculty_id),
        ).fetchone()

        merged: dict[str, Any] = dict(existing) if existing else {
            "ethics_deduct": 0.0, "ethics_note": "",
            "sched_status": "正常排课", "n_skill": 0, "n_round": 0, "n_case": 0, "n_lecture": 0, "n_super": 0,
            "research_detail": "", "research_score": 0.0, "act_note": "",
            "exam_deduct": 0.0, "norm_deduct": 0.0, "norm_note": "",
            "meeting_attend": "是" if is_tg else "否", "meeting_deduct": 0.0, "meeting_note": "",
            "super_raw": "未评分", "super_note": "",
            "veto_flag": 0, "evidence_note": "", "review_status": "pending_cross_review" if is_tg else "pending",
        }
        payload = req.model_dump(exclude_unset=True)
        for field_name in _MODULE_ALLOWED_FIELDS[req.module]:
            if field_name in payload and payload[field_name] is not None:
                merged[field_name] = payload[field_name]
        if req.module == "norm_exam" and "exam_screenshots" in payload and payload["exam_screenshots"] is not None:
            try:
                merged["exam_screenshots"] = sanitize_exam_screenshots(payload["exam_screenshots"])
            except EvidenceError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
        elif "exam_screenshots" not in merged:
            try:
                merged["exam_screenshots"] = json.loads(merged.get("exam_screenshots_json") or "[]")
            except json.JSONDecodeError:
                merged["exam_screenshots"] = []

        veto_flag = bool(merged.get("veto_flag", 0))
        # 模块改动后一律回退待复核状态并清空既往双签，确保复核双方看到的是最新分数
        review_status = "pending_cross_review" if is_tg else "pending"
        cid, comp = _save_table_c_row(
            conn,
            req.cycle_id,
            req.faculty_id,
            merged,
            is_tg,
            is_dir,
            veto_flag,
            review_status,
            None if actor.is_edu_office else actor.id,
            None,
            "",
            "",
            "",
            "",
        )
        conn.execute(
            "UPDATE table_c_mgmt_evals SET exam_screenshots_json = ? WHERE id = ?",
            (json.dumps(merged.get("exam_screenshots") or [], ensure_ascii=False), cid),
        )
        write_audit(
            conn, actor.emp_code, actor.system_role, f"patch_table_c_{req.module}", "table_c", cid,
            {"module": req.module, "total": comp["mgmt_total"], "status": review_status},
        )
        return {
            "id": cid,
            "module": req.module,
            "review_status": review_status,
            "exam_screenshots": merged.get("exam_screenshots") or [],
            **comp,
        }


@router.post("/table-c/{record_id}/review")
def review_table_c(
    record_id: int, req: ReviewDecision, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        row = conn.execute("SELECT * FROM table_c_mgmt_evals WHERE id = ?", (record_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="表B评分记录不存在")
        assert_cycle_mutable(conn, int(row["cycle_id"]))
        assert_can_final_review_table_c(conn, actor, int(row["faculty_id"]), "表B教管年度考核评分复核")
        tgt = conn.execute("SELECT emp_code, is_teaching_group FROM faculty_roster WHERE id = ?", (int(row["faculty_id"]),)).fetchone()
        tgt_code = str(tgt["emp_code"])

        ts_now = now_iso()
        if req.decision == "rejected":
            conn.execute(
                """
                UPDATE table_c_mgmt_evals
                SET review_status = 'rejected', approved_by_id = NULL,
                    rev_base_code = '', rev_base_at = '', rev_edu_code = '', rev_edu_at = '',
                    updated_at = ?
                WHERE id = ?
                """,
                (ts_now, record_id),
            )
            write_audit(conn, actor.emp_code, actor.system_role, "review_table_c_rejected", "table_c", record_id, {"note": req.review_note})
            return {"id": record_id, "review_status": "rejected", "reviewer": actor.name, "message": "表B已退回重评，既有的复核签核已清零"}

        rev_base_code = actor.emp_code
        rev_base_at = ts_now
        rev_edu_code = str(row["rev_edu_code"] or "")
        rev_edu_at = str(row["rev_edu_at"] or "")
        new_status = "approved"
        msg = f"已由基地主任李宇复核签字，「{tgt_code}」表B通过并生效"

        conn.execute(
            """
            UPDATE table_c_mgmt_evals
            SET review_status = ?, approved_by_id = ?,
                rev_base_code = ?, rev_base_at = ?, rev_edu_code = ?, rev_edu_at = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                new_status,
                (None if actor.is_edu_office else actor.id) if new_status == "approved" else None,
                rev_base_code,
                rev_base_at,
                rev_edu_code,
                rev_edu_at,
                ts_now,
                record_id,
            ),
        )
        write_audit(
            conn, actor.emp_code, actor.system_role, f"review_table_c_{new_status}", "table_c", record_id,
            {"note": req.review_note, "rev_base_code": rev_base_code, "rev_edu_code": rev_edu_code},
        )
        return {
            "id": record_id,
            "review_status": new_status,
            "reviewer": actor.name,
            "rev_base_code": rev_base_code,
            "rev_edu_code": rev_edu_code,
            "message": msg,
        }


@router.post("/table-c/{record_id}/veto")
def toggle_veto_table_c(
    record_id: int, req: TableCVetoUpdate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        row = conn.execute("SELECT * FROM table_c_mgmt_evals WHERE id = ?", (record_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="表B评分记录不存在")
        assert_cycle_mutable(conn, int(row["cycle_id"]))
        assert_can_final_review_table_c(conn, actor, int(row["faculty_id"]), "表B一票否决判定")
        tgt = conn.execute("SELECT emp_code, is_teaching_group FROM faculty_roster WHERE id = ?", (int(row["faculty_id"]),)).fetchone()
        ts_now = now_iso()
        conn.execute(
            "UPDATE table_c_mgmt_evals SET veto_flag = ?, updated_at = ? WHERE id = ?",
            (int(req.veto_flag), ts_now, record_id),
        )
        st_out = str(row["review_status"])
        write_audit(conn, actor.emp_code, actor.system_role, "veto_table_c", "table_c", record_id, {"veto_flag": req.veto_flag, "review_status": st_out})
        return {"id": record_id, "veto_flag": req.veto_flag, "review_status": st_out}


# =============================================================================
# Supporting 4-Gate Activities & Attachment 8 / 4.1.2 Supervisions & Appeals
# =============================================================================
@router.get("/activities")
def list_activities(cycle_id: int, token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        sql = """
            SELECT a.*, f.name AS faculty_name, f.emp_code
            FROM dim1_activities a JOIN faculty_roster f ON f.id = a.faculty_id
            WHERE a.cycle_id = ?
        """
        params: list[Any] = [cycle_id]
        if actor.system_role == "teacher":
            sql += " AND a.faculty_id = ?"
            params.append(actor.id)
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
def create_activity(req: ActivityCreate, token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        cycle = assert_cycle_mutable(conn, req.cycle_id)
        subject = conn.execute("SELECT emp_code FROM faculty_roster WHERE id = ?", (req.faculty_id,)).fetchone()
        if not subject:
            raise HTTPException(status_code=404, detail="师资不存在")
        if not is_score_evaluatee(str(subject["emp_code"])):
            raise HTTPException(status_code=403, detail="基地主任不参与被评分")
        cfg = json.loads(cycle["rule_config_json"])
        rates = cfg.get("monthly_allowance_cny", DEFAULT_RULE_CONFIG["monthly_allowance_cny"])
        min_dur = 25 if req.activity_type == "小讲课" else 45
        g_dur = 1 if req.duration_min >= min_dur else 0
        allowance = float(rates.get(req.activity_type, 160))
        ts = now_iso()
        cur = conn.execute(
            """
            INSERT INTO dim1_activities (
                cycle_id, faculty_id, activity_date, month_key, activity_type, topic,
                gate_scheduled, gate_qr_checkin, attendee_count, duration_min,
                gate_duration, gate_artifacts, allowance_cny, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                req.cycle_id, req.faculty_id, req.activity_date, req.activity_date[:7],
                req.activity_type, req.topic, int(req.gate_scheduled), int(req.gate_qr_checkin),
                req.attendee_count, req.duration_min, g_dur, int(req.gate_artifacts),
                allowance, actor.emp_code, ts,
            ),
        )
        aid = int(cur.lastrowid)
        row = dict(conn.execute("SELECT * FROM dim1_activities WHERE id = ?", (aid,)).fetchone())
        passed, failed = check_activity_four_gates(row)
        row["four_gates_passed"] = passed
        row["failed_gates"] = failed
        return {"activity": row}


@router.get("/supervisions")
def list_supervisions(cycle_id: int, token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        sql = """
            SELECT s.*, f.name AS faculty_name, e.name AS evaluator_name
            FROM dim2_supervisions s
            JOIN faculty_roster f ON f.id = s.faculty_id
            JOIN faculty_roster e ON e.id = s.evaluator_id
            WHERE s.cycle_id = ?
        """
        params: list[Any] = [cycle_id]
        if actor.system_role == "teacher":
            sql += " AND s.faculty_id = ?"
            params.append(actor.id)
        sql += " ORDER BY s.eval_date DESC, s.id DESC"
        rows = [dict(r) for r in conn.execute(sql, params).fetchall()]
        if actor.system_role == "teacher":
            for r in rows:
                r["evaluator_name"] = "基地督导专家(匿名)"
        return {"supervisions": rows}


@router.post("/supervisions")
def create_supervision(req: SupervisionCreate, token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"director", "secretary", "supervisor"})
        if actor.is_edu_office:
            raise HTTPException(status_code=400, detail="请使用具体督导医师账号录入现场督导表")
        assert_cycle_mutable(conn, req.cycle_id)
        supervised = conn.execute("SELECT emp_code FROM faculty_roster WHERE id = ?", (req.faculty_id,)).fetchone()
        if not supervised:
            raise HTTPException(status_code=404, detail="被督导师资不存在")
        if not is_score_evaluatee(str(supervised["emp_code"])):
            raise HTTPException(status_code=403, detail="基地主任不参与被评分")
        assert_not_self_eval(actor, req.faculty_id, "现场督导打分")
        raw = compute_supervision_raw_score(req.model_dump())
        ts = now_iso()
        cur = conn.execute(
            """
            INSERT INTO dim2_supervisions (
                cycle_id, faculty_id, evaluator_id, eval_date, quarter, rubric_type,
                prep_score, impl_score, skill_score, impression_score, turned_into_lecture,
                skill_comm, skill_safety, skill_question, skill_feedback,
                raw_score, is_remedial_followup, comments, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                req.cycle_id, req.faculty_id, actor.id, req.eval_date, req.quarter, req.rubric_type,
                req.prep_score, req.impl_score, req.skill_score, req.impression_score,
                int(req.turned_into_lecture), req.skill_comm, req.skill_safety,
                req.skill_question, req.skill_feedback, raw, int(req.is_remedial_followup), req.comments, ts,
            ),
        )
        return {"id": int(cur.lastrowid), "raw_score": raw}


@router.post("/appeals")
def create_appeal(req: AppealCreate, token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        if actor.is_edu_office:
            raise HTTPException(status_code=400, detail="申诉须由在岗师资本人发起")
        assert_cycle_mutable(conn, req.cycle_id)
        status = "pending_cross_review" if actor.is_teaching_group else "open"
        ts = now_iso()
        cur = conn.execute(
            "INSERT INTO appeals (cycle_id, faculty_id, target_table, reason, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (req.cycle_id, actor.id, req.target_table, req.reason, status, ts, ts),
        )
        return {"id": int(cur.lastrowid), "status": status}


@router.post("/appeals/{appeal_id}/resolve")
def resolve_appeal(appeal_id: int, req: AppealResolve, token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        row = conn.execute("SELECT * FROM appeals WHERE id = ?", (appeal_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="申诉不存在")
        assert_cycle_mutable(conn, int(row["cycle_id"]))
        assert_can_approve_target(conn, actor, int(row["faculty_id"]), "申诉裁决")
        conn.execute(
            "UPDATE appeals SET status = ?, resolver_id = ?, resolution_note = ?, updated_at = ? WHERE id = ?",
            (req.status, None if actor.is_edu_office else actor.id, req.resolution_note, now_iso(), appeal_id),
        )
        return {"id": appeal_id, "status": req.status, "reviewer": actor.name}


def _require_schedule_editor(actor: Any) -> None:
    require_roles(actor, {"secretary", "director"})
    if actor.emp_code not in {"2004868", "2000725", "EDU001"}:
        raise HTTPException(status_code=403, detail="仅教学活动模块责任人或基地主任/科教科可修改授课安排")


def _require_meeting_editor(actor: Any) -> None:
    require_roles(actor, {"secretary", "director"})
    if actor.emp_code not in {"2004820", "2000725", "EDU001"}:
        raise HTTPException(status_code=403, detail="仅会议模块责任人或基地主任/科教科可修改会议拍照与纪要")


@router.get("/teaching-schedules")
def list_teaching_schedules(token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        resolve_actor(conn, token)
        rows = conn.execute("SELECT month, payload_json FROM teaching_schedules ORDER BY month").fetchall()
        schedules = {}
        for row in rows:
            try:
                schedules[row["month"]] = json.loads(row["payload_json"])
            except json.JSONDecodeError:
                continue
        return {"schedules": schedules}


@router.put("/teaching-schedules/{month}")
def save_teaching_schedule(month: str, payload: dict[str, Any], token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    if not is_month_key(month):
        raise HTTPException(status_code=400, detail="授课安排月份无效，请使用 YYYY-MM")
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        _require_schedule_editor(actor)
        try:
            clean = sanitize_teaching_schedule(month, {**payload, "updatedBy": actor.emp_code, "updatedAt": now_iso()})
        except EvidenceError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if not clean:
            conn.execute("DELETE FROM teaching_schedules WHERE month = ?", (month,))
            return {"month": month, "deleted": True}
        conn.execute(
            """
            INSERT INTO teaching_schedules (month, payload_json, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(month) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at
            """,
            (month, json.dumps(clean, ensure_ascii=False), now_iso()),
        )
        write_audit(conn, actor.emp_code, actor.system_role, "save_teaching_schedule", "teaching_schedule", 0, {"month": month})
        return {"month": month, "schedule": clean}


@router.delete("/teaching-schedules/{month}")
def delete_teaching_schedule(month: str, token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        _require_schedule_editor(actor)
        conn.execute("DELETE FROM teaching_schedules WHERE month = ?", (month,))
        write_audit(conn, actor.emp_code, actor.system_role, "delete_teaching_schedule", "teaching_schedule", 0, {"month": month})
        return {"month": month, "deleted": True}


@router.get("/mgmt-meetings")
def list_mgmt_meetings(token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        rows = conn.execute("SELECT id, payload_json FROM mgmt_meetings").fetchall()
        meetings = []
        for row in rows:
            try:
                meetings.append(json.loads(row["payload_json"]))
            except json.JSONDecodeError:
                continue
        meetings.sort(key=lambda item: str(item.get("date") or ""), reverse=True)
        return {"meetings": meetings}


@router.put("/mgmt-meetings/{meeting_id}")
def save_mgmt_meeting(meeting_id: str, payload: dict[str, Any], token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        _require_meeting_editor(actor)
        try:
            clean = sanitize_meeting_record({**payload, "id": meeting_id, "updatedBy": actor.emp_code, "updatedAt": now_iso()})
        except EvidenceError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        conn.execute(
            """
            INSERT INTO mgmt_meetings (id, payload_json, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at
            """,
            (clean["id"], json.dumps(clean, ensure_ascii=False), now_iso()),
        )
        write_audit(conn, actor.emp_code, actor.system_role, "save_mgmt_meeting", "mgmt_meeting", 0, {"id": clean["id"]})
        return {"meeting": clean}


@router.delete("/mgmt-meetings/{meeting_id}")
def delete_mgmt_meeting(meeting_id: str, token: str | None = Depends(get_token_header)) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        _require_meeting_editor(actor)
        conn.execute("DELETE FROM mgmt_meetings WHERE id = ?", (meeting_id,))
        write_audit(conn, actor.emp_code, actor.system_role, "delete_mgmt_meeting", "mgmt_meeting", 0, {"id": meeting_id})
        return {"id": meeting_id, "deleted": True}
