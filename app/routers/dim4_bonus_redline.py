"""Dimension 4: Capped deduplicated bonuses (<=15), dual-signed red-line veto, and appeals."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from app.database import get_conn, now_iso, write_audit
from app.models import AppealCreate, AppealResolve, BonusCreate, RedlineCreate, RedlineSignoff, ReviewDecision
from app.recusal import (
    assert_can_approve_target,
    assert_cycle_mutable,
    assert_not_self_eval,
    get_token_header,
    initial_review_status_for_target,
    require_roles,
    resolve_actor,
)
from app.scoring_engine import compute_bonus_points

router = APIRouter(prefix="/api/dim4", tags=["dim4_bonus_redline"])


@router.get("/bonuses")
def list_bonuses(
    cycle_id: int, faculty_id: int | None = None, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        if actor.system_role == "teacher":
            faculty_id = actor.id
        sql = """
            SELECT b.*, f.name AS faculty_name, f.is_teaching_group
            FROM dim4_bonuses b
            JOIN faculty_roster f ON f.id = b.faculty_id
            WHERE b.cycle_id = ?
        """
        params: list[Any] = [cycle_id]
        if faculty_id is not None:
            sql += " AND b.faculty_id = ?"
            params.append(faculty_id)
        sql += " ORDER BY b.id DESC"
        return {"bonuses": [dict(r) for r in conn.execute(sql, params).fetchall()]}


@router.post("/bonuses")
def create_bonus(
    req: BonusCreate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        cycle = assert_cycle_mutable(conn, req.cycle_id)
        if actor.system_role == "teacher" and req.faculty_id != actor.id:
            raise HTTPException(status_code=403, detail="带教老师仅可申报本人的加分成果")

        # Validate effective_date belongs to cycle year (prevent cross-year reuse)
        cycle_year = str(cycle["year"])
        if not req.effective_date.startswith(cycle_year):
            raise HTTPException(
                status_code=400,
                detail=f"成果生效日期（{req.effective_date}）不在当前考核年度（{cycle_year}）内，禁止跨年复用",
            )

        awarded = compute_bonus_points(req.category, req.role_factor)
        dedup_fp = f"{req.category}|{req.evidence_ref.strip().lower()}"
        status = initial_review_status_for_target(conn, req.faculty_id)
        ts = now_iso()

        try:
            cur = conn.execute(
                """
                INSERT INTO dim4_bonuses (
                    cycle_id, faculty_id, category, title, evidence_ref, dedup_fingerprint,
                    role_factor, awarded_points, effective_date, status, note, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    req.cycle_id, req.faculty_id, req.category, req.title, req.evidence_ref,
                    dedup_fp, req.role_factor, awarded, req.effective_date, status, req.note, ts,
                ),
            )
        except Exception:
            raise HTTPException(
                status_code=409,
                detail=f"成果证明编号「{req.evidence_ref}」已申报过，触发防重复申报去重拦截",
            )
        bid = int(cur.lastrowid)
        write_audit(conn, actor.emp_code, actor.system_role, "create_bonus", "dim4_bonus", bid, {"awarded": awarded})
        return {"id": bid, "awarded_points": awarded, "status": status}


@router.post("/bonuses/{bonus_id}/review")
def review_bonus(
    bonus_id: int, req: ReviewDecision, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        row = conn.execute("SELECT * FROM dim4_bonuses WHERE id = ?", (bonus_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="加分记录不存在")
        assert_cycle_mutable(conn, int(row["cycle_id"]))
        assert_can_approve_target(conn, actor, int(row["faculty_id"]), "维度四加分证明核验")
        conn.execute(
            "UPDATE dim4_bonuses SET status = ?, approved_by_id = ?, note = CASE WHEN ? != '' THEN ? ELSE note END WHERE id = ?",
            (req.decision, None if actor.is_edu_office else actor.id, req.review_note, req.review_note, bonus_id),
        )
        write_audit(conn, actor.emp_code, actor.system_role, f"review_bonus_{req.decision}", "dim4_bonus", bonus_id, {})
        return {"id": bonus_id, "status": req.decision, "reviewer": actor.name}


@router.get("/redlines")
def list_redlines(
    cycle_id: int, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        sql = """
            SELECT r.*, f.name AS faculty_name
            FROM redline_incidents r
            JOIN faculty_roster f ON f.id = r.faculty_id
            WHERE r.cycle_id = ?
        """
        params: list[Any] = [cycle_id]
        if actor.system_role == "teacher":
            sql += " AND r.faculty_id = ?"
            params.append(actor.id)
        sql += " ORDER BY r.id DESC"
        return {"redlines": [dict(r) for r in conn.execute(sql, params).fetchall()]}


@router.post("/redlines")
def create_redline(
    req: RedlineCreate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"director", "secretary"})
        assert_cycle_mutable(conn, req.cycle_id)
        assert_not_self_eval(actor, req.faculty_id, "登记红线事件")
        ts = now_iso()
        cur = conn.execute(
            """
            INSERT INTO redline_incidents (
                cycle_id, faculty_id, incident_date, severity, category, description,
                evidence_ref, rectification_overdue, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
            """,
            (
                req.cycle_id, req.faculty_id, req.incident_date, req.severity,
                req.category, req.description, req.evidence_ref,
                int(req.rectification_overdue), ts,
            ),
        )
        rid = int(cur.lastrowid)
        write_audit(conn, actor.emp_code, actor.system_role, "create_redline", "redline", rid, req.model_dump())
        return {"id": rid, "status": "pending", "note": "红线一票否决须双线举证签批（至少2方签字）方可生效"}


@router.post("/redlines/{redline_id}/signoff")
def signoff_redline(
    redline_id: int, req: RedlineSignoff, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        require_roles(actor, {"director"})
        row = conn.execute("SELECT * FROM redline_incidents WHERE id = ?", (redline_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="红线记录不存在")
        assert_cycle_mutable(conn, int(row["cycle_id"]))
        assert_not_self_eval(actor, int(row["faculty_id"]), "红线双线签批")

        col_map = {
            "teaching_director": "teaching_director_signed",
            "base_director": "base_director_signed",
            "edu_office": "edu_office_signed",
        }
        col = col_map[req.signer_slot]
        val = 1 if req.confirm else 0
        conn.execute(f"UPDATE redline_incidents SET {col} = ? WHERE id = ?", (val, redline_id))
        updated = conn.execute("SELECT * FROM redline_incidents WHERE id = ?", (redline_id,)).fetchone()
        sigs = (
            int(updated["teaching_director_signed"])
            + int(updated["base_director_signed"])
            + int(updated["edu_office_signed"])
        )
        new_status = "confirmed" if sigs >= 2 else "pending"
        conn.execute("UPDATE redline_incidents SET status = ? WHERE id = ?", (new_status, redline_id))
        write_audit(
            conn, actor.emp_code, actor.system_role, "signoff_redline", "redline", redline_id,
            {"slot": req.signer_slot, "signatures": sigs, "status": new_status},
        )
        return {"id": redline_id, "signatures": sigs, "status": new_status}


@router.get("/appeals")
def list_appeals(
    cycle_id: int, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        sql = """
            SELECT a.*, f.name AS faculty_name, f.is_teaching_group
            FROM appeals a
            JOIN faculty_roster f ON f.id = a.faculty_id
            WHERE a.cycle_id = ?
        """
        params: list[Any] = [cycle_id]
        if actor.system_role == "teacher":
            sql += " AND a.faculty_id = ?"
            params.append(actor.id)
        sql += " ORDER BY a.id DESC"
        return {"appeals": [dict(r) for r in conn.execute(sql, params).fetchall()]}


@router.post("/appeals")
def create_appeal(
    req: AppealCreate, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        if actor.is_edu_office:
            raise HTTPException(status_code=400, detail="申诉须由在岗师资本人发起")
        assert_cycle_mutable(conn, req.cycle_id)
        status = "pending_cross_review" if actor.is_teaching_group else "open"
        ts = now_iso()
        cur = conn.execute(
            """
            INSERT INTO appeals (cycle_id, faculty_id, target_dimension, reason, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (req.cycle_id, actor.id, req.target_dimension, req.reason, status, ts, ts),
        )
        aid = int(cur.lastrowid)
        write_audit(conn, actor.emp_code, actor.system_role, "create_appeal", "appeal", aid, req.model_dump())
        return {"id": aid, "status": status}


@router.post("/appeals/{appeal_id}/resolve")
def resolve_appeal(
    appeal_id: int, req: AppealResolve, token: str | None = Depends(get_token_header)
) -> dict[str, Any]:
    with get_conn() as conn:
        actor = resolve_actor(conn, token)
        row = conn.execute("SELECT * FROM appeals WHERE id = ?", (appeal_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="申诉工单不存在")
        assert_cycle_mutable(conn, int(row["cycle_id"]))
        assert_can_approve_target(conn, actor, int(row["faculty_id"]), "申诉工单裁决")
        conn.execute(
            "UPDATE appeals SET status = ?, resolver_id = ?, resolution_note = ?, updated_at = ? WHERE id = ?",
            (req.status, None if actor.is_edu_office else actor.id, req.resolution_note, now_iso(), appeal_id),
        )
        write_audit(conn, actor.emp_code, actor.system_role, f"appeal_{req.status}", "appeal", appeal_id, {})
        return {"id": appeal_id, "status": req.status, "resolver": actor.name}
