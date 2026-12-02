"""Dimension 2 (35%): Attachment 8 / 4.1.2 supervision rubrics, Peer BARS, Self-Eval (0%), and Z-score calibration."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from app.database import get_conn, now_iso, write_audit
from app.models import PeerBarsCreate, SelfEvalCreate, SupervisionCreate
from app.recusal import (
    assert_cycle_mutable,
    assert_not_self_eval,
    get_token_header,
    require_roles,
    resolve_actor,
)
from app.scoring_engine import compute_peer_bars_raw_score, compute_supervision_raw_score

router = APIRouter(prefix="/api/dim2", tags=["dim2_quality"])


@router.get("/supervisions")
def list_supervisions(
    cycle_id: int, faculty_id: int | None = None, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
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
        elif actor.system_role == "supervisor":
            sql += " AND (s.evaluator_id = ? OR s.faculty_id = ?)"
            params.extend([actor.id, actor.id])
        elif faculty_id is not None:
            sql += " AND s.faculty_id = ?"
            params.append(faculty_id)
        sql += " ORDER BY s.eval_date DESC, s.id DESC"
        rows = [dict(r) for r in conn.execute(sql, params).fetchall()]
        # Blind evaluator identity on personal teacher view
        if actor.system_role == "teacher":
            for r in rows:
                r["evaluator_name"] = "基地督导专家(匿名)"
        return {"supervisions": rows}


@router.post("/supervisions")
def create_supervision(
    req: SupervisionCreate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"director", "secretary", "supervisor"})
        if actor.is_edu_office:
            raise HTTPException(status_code=400, detail="请使用具体督导医师账号录入现场督导表")
        assert_cycle_mutable(conn, req.cycle_id)
        assert_not_self_eval(actor, req.faculty_id, "现场督导打分")

        raw_score = compute_supervision_raw_score(req.model_dump())
        ts = now_iso()
        cur = conn.execute(
            """
            INSERT INTO dim2_supervisions (
                cycle_id, faculty_id, evaluator_id, eval_date, quarter, rubric_type,
                prep_score, impl_score, skill_score, impression_score, turned_into_lecture,
                skill_comm, skill_safety, skill_question, skill_feedback,
                raw_score, is_remedial_followup, comments, review_status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?)
            """,
            (
                req.cycle_id, req.faculty_id, actor.id, req.eval_date, req.quarter, req.rubric_type,
                req.prep_score, req.impl_score, req.skill_score, req.impression_score,
                int(req.turned_into_lecture), req.skill_comm, req.skill_safety,
                req.skill_question, req.skill_feedback, raw_score,
                int(req.is_remedial_followup), req.comments, ts,
            ),
        )
        sid = int(cur.lastrowid)
        write_audit(
            conn, actor.emp_code, actor.system_role, "create_supervision", "dim2_supervision", sid,
            {"faculty_id": req.faculty_id, "raw_score": raw_score, "remedial": req.is_remedial_followup},
        )
        return {"id": sid, "raw_score": raw_score}


@router.get("/peer-bars")
def list_peer_bars(
    cycle_id: int, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        sql = """
            SELECT p.*, f.name AS faculty_name, e.name AS evaluator_name
            FROM dim2_peer_bars p
            JOIN faculty_roster f ON f.id = p.faculty_id
            JOIN faculty_roster e ON e.id = p.evaluator_id
            WHERE p.cycle_id = ?
        """
        params: list[Any] = [cycle_id]
        if actor.system_role == "teacher":
            sql += " AND p.evaluator_id = ?"
            params.append(actor.id)
        elif actor.system_role == "supervisor":
            sql += " AND p.evaluator_id = ?"
            params.append(actor.id)
        sql += " ORDER BY p.id DESC"
        return {"peer_bars": [dict(r) for r in conn.execute(sql, params).fetchall()]}


@router.post("/peer-bars")
def create_peer_bars(
    req: PeerBarsCreate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        if actor.is_edu_office:
            raise HTTPException(status_code=400, detail="科内同行互评须由在岗麻醉科医师填写")
        assert_cycle_mutable(conn, req.cycle_id)
        assert_not_self_eval(actor, req.faculty_id, "科内同行BARS互评")
        raw = compute_peer_bars_raw_score(req.model_dump())
        ts = now_iso()
        cur = conn.execute(
            """
            INSERT INTO dim2_peer_bars (
                cycle_id, faculty_id, evaluator_id, quarter,
                item_safety_modeling, item_case_guidance, item_teaching_discipline, item_feedback_quality,
                raw_score, comments, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                req.cycle_id, req.faculty_id, actor.id, req.quarter,
                req.item_safety_modeling, req.item_case_guidance,
                req.item_teaching_discipline, req.item_feedback_quality,
                raw, req.comments, ts,
            ),
        )
        pid = int(cur.lastrowid)
        write_audit(conn, actor.emp_code, actor.system_role, "create_peer_bars", "dim2_peer_bars", pid, {"raw_score": raw})
        return {"id": pid, "raw_score": raw}


@router.post("/self-eval")
def upsert_self_eval(
    req: SelfEvalCreate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        if actor.is_edu_office:
            raise HTTPException(status_code=400, detail="仅在岗带教师资需填报个人自评")
        assert_cycle_mutable(conn, req.cycle_id)
        ts = now_iso()
        conn.execute(
            """
            INSERT INTO dim2_self_eval (cycle_id, faculty_id, quarter, self_dim1, self_dim2, self_dim3, reflection_note, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(cycle_id, faculty_id, quarter) DO UPDATE SET
                self_dim1 = excluded.self_dim1,
                self_dim2 = excluded.self_dim2,
                self_dim3 = excluded.self_dim3,
                reflection_note = excluded.reflection_note,
                created_at = excluded.created_at
            """,
            (req.cycle_id, actor.id, req.quarter, req.self_dim1, req.self_dim2, req.self_dim3, req.reflection_note, ts),
        )
        write_audit(conn, actor.emp_code, actor.system_role, "upsert_self_eval", "dim2_self_eval", actor.id, {"quarter": req.quarter})
        return {"saved": True, "weight": 0.0, "note": "自评权重为 0%，仅用于季度 PDCA 雷达盲区对照"}
