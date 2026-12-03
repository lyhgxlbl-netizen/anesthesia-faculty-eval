"""Unified evaluation router for Table A (Resident 40%), Table B (Self 5% + Peer 15%), Table C (Mgmt 40%), Activities, Supervisions, and Appeals."""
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
    ReviewDecision,
    SupervisionCreate,
    TableBEvalCreate,
    TableCMgmtUpsert,
)
from app.recusal import (
    assert_can_approve_target,
    assert_cycle_mutable,
    assert_not_self_eval,
    get_token_header,
    initial_review_status_for_target,
    require_roles,
    resolve_actor,
)
from app.scoring_engine import check_activity_four_gates, compute_supervision_raw_score

router = APIRouter(prefix="/api", tags=["evaluations"])


# =============================================================================
# Table A: 规培学员匿名评价 (40%) — 支持扫码免登录匿名提交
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
def submit_resident_eval_public(req: ResidentEvalCreate) -> dict[str, Any]:
    """Anonymous QR-code submission for Table A (no login required, rater_code strictly non-Chinese anonymous code)."""
    with get_conn() as conn:
        assert_cycle_mutable(conn, req.cycle_id)
        f = conn.execute("SELECT id, name FROM faculty_roster WHERE id = ? AND status = 'active'", (req.faculty_id,)).fetchone()
        if not f:
            raise HTTPException(status_code=404, detail="被评带教老师不存在或未在岗")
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
                req.cycle_id, req.faculty_id, req.rater_code, req.rotation_month,
                req.attitude_score, req.content_score, req.method_score, req.effect_score,
                tot, req.comments, ts,
            ),
        )
        rid = int(cur.lastrowid)
        write_audit(conn, req.rater_code, "resident_anon", "submit_table_a", "table_a", rid, {"faculty_id": req.faculty_id, "total": tot})
        return {"id": rid, "total_score": tot, "faculty_name": f["name"]}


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
# Table B: 教师自评 (5%) + 同行互评 (15%)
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
# Table C: 教管年度考核评分 (40%) — 含利益回避交叉复核硬锁 & 一票否决
# =============================================================================
@router.get("/table-c")
def list_table_c(
    cycle_id: int, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        sql = """
            SELECT c.*, f.name AS faculty_name, f.emp_code, f.is_teaching_group
            FROM table_c_mgmt_evals c
            JOIN faculty_roster f ON f.id = c.faculty_id
            WHERE c.cycle_id = ?
        """
        params: list[Any] = [cycle_id]
        if actor.system_role in {"teacher", "supervisor"}:
            sql += " AND c.faculty_id = ?"
            params.append(actor.id)
        sql += " ORDER BY f.id ASC"
        return {"records": [dict(r) for r in conn.execute(sql, params).fetchall()]}


@router.post("/table-c")
def upsert_table_c(
    req: TableCMgmtUpsert, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"secretary", "director"})
        assert_cycle_mutable(conn, req.cycle_id)
        assert_not_self_eval(actor, req.faculty_id, "录入本人表C教管评分")

        base = round(
            req.ethics_awareness + req.teaching_activity + req.teaching_norm
            + req.meeting_coop + req.supervision_cap + req.research_dev,
            1,
        )
        bon = round(min(10.0, req.bonus_score), 1)
        tot = round(min(100.0, base + bon), 1)
        if tot < 70.0 and not req.evidence_note.strip():
            raise HTTPException(status_code=422, detail="表C得分低于70分时，须在依据说明中填写明确扣分依据")

        # Conflict-of-interest recusal: teaching-group member Table C requires director/edu_office cross-review
        target = conn.execute("SELECT is_teaching_group FROM faculty_roster WHERE id = ?", (req.faculty_id,)).fetchone()
        if not target:
            raise HTTPException(status_code=404, detail="师资不存在")
        if bool(target["is_teaching_group"]):
            review_status = "approved" if actor.system_role == "director" else "pending_cross_review"
        else:
            review_status = "approved"

        ts = now_iso()
        conn.execute(
            """
            INSERT INTO table_c_mgmt_evals (
                cycle_id, faculty_id, ethics_awareness, teaching_activity, teaching_norm,
                meeting_coop, supervision_cap, research_dev, base_score, bonus_score,
                mgmt_total, veto_flag, evidence_note, review_status, submitted_by_id, approved_by_id, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                review_status = excluded.review_status,
                submitted_by_id = excluded.submitted_by_id,
                approved_by_id = excluded.approved_by_id,
                updated_at = excluded.updated_at
            """,
            (
                req.cycle_id, req.faculty_id, req.ethics_awareness, req.teaching_activity,
                req.teaching_norm, req.meeting_coop, req.supervision_cap, req.research_dev,
                base, bon, tot, int(req.veto_flag), req.evidence_note, review_status,
                None if actor.is_edu_office else actor.id,
                (None if actor.is_edu_office else actor.id) if review_status == "approved" else None,
                ts,
            ),
        )
        row = conn.execute("SELECT id FROM table_c_mgmt_evals WHERE cycle_id = ? AND faculty_id = ?", (req.cycle_id, req.faculty_id)).fetchone()
        cid = int(row["id"])
        write_audit(conn, actor.emp_code, actor.system_role, "upsert_table_c", "table_c", cid, {"total": tot, "status": review_status, "veto": req.veto_flag})
        return {"id": cid, "base_score": base, "mgmt_total": tot, "review_status": review_status}


@router.post("/table-c/{record_id}/review")
def review_table_c(
    record_id: int, req: ReviewDecision, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        row = conn.execute("SELECT * FROM table_c_mgmt_evals WHERE id = ?", (record_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="表C评分记录不存在")
        assert_cycle_mutable(conn, int(row["cycle_id"]))
        assert_can_approve_target(conn, actor, int(row["faculty_id"]), "表C教管年度考核评分复核")
        conn.execute(
            "UPDATE table_c_mgmt_evals SET review_status = ?, approved_by_id = ?, updated_at = ? WHERE id = ?",
            (req.decision, None if actor.is_edu_office else actor.id, now_iso(), record_id),
        )
        write_audit(conn, actor.emp_code, actor.system_role, f"review_table_c_{req.decision}", "table_c", record_id, {})
        return {"id": record_id, "review_status": req.decision, "reviewer": actor.name}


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
