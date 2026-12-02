"""Pure deterministic 4-dimensional objective scoring & ranking engine."""
from __future__ import annotations

import json
import math
import sqlite3
from collections import defaultdict
from typing import Any

from app.database import DEFAULT_RULE_CONFIG


def clamp(value: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return max(lo, min(hi, float(value)))


def check_activity_four_gates(activity: dict[str, Any]) -> tuple[bool, list[str]]:
    """Verify the 4 anti-gaming digital gates for a teaching activity."""
    failed: list[str] = []
    if not bool(activity.get("gate_scheduled", 0)):
        failed.append("未按月度计划排期/未提前报备调班")
    if not bool(activity.get("gate_qr_checkin", 0)) or int(activity.get("attendee_count", 0)) < 3:
        failed.append("动态签到未达标(需≥3名规培学员)")
    min_dur = 25 if activity.get("activity_type") == "小讲课" else 45
    if not bool(activity.get("gate_duration", 0)) or int(activity.get("duration_min", 0)) < min_dur:
        failed.append(f"有效时长不足(需≥{min_dur}分钟)")
    if not bool(activity.get("gate_artifacts", 0)):
        failed.append("缺少PPT/教案/脱敏病例台账上传")
    return (len(failed) == 0, failed)


def compute_supervision_raw_score(rec: dict[str, Any]) -> float:
    """Compute standardized 0-100 raw score for Attachment 8 or Skill 4.1.2."""
    if rec["rubric_type"] == "attachment8_round":
        skill = 0.0 if bool(rec.get("turned_into_lecture", 0)) else float(rec.get("skill_score", 0))
        total = (
            float(rec.get("prep_score", 0))
            + float(rec.get("impl_score", 0))
            + skill
            + float(rec.get("impression_score", 0))
        )
        return round(clamp(total, 0.0, 100.0), 2)
    # skill_412: 5-point rubric normalized to 100
    s5 = (
        float(rec.get("skill_comm", 0))
        + float(rec.get("skill_safety", 0))
        + float(rec.get("skill_question", 0))
        + float(rec.get("skill_feedback", 0))
    )
    return round(clamp((s5 / 5.0) * 100.0, 0.0, 100.0), 2)


def compute_peer_bars_raw_score(rec: dict[str, Any]) -> float:
    total_20 = (
        int(rec["item_safety_modeling"])
        + int(rec["item_case_guidance"])
        + int(rec["item_teaching_discipline"])
        + int(rec["item_feedback_quality"])
    )
    return round(clamp((total_20 / 20.0) * 100.0, 0.0, 100.0), 2)


def compute_bonus_points(category: str, role_factor: float) -> float:
    base_map = {
        "paper_core_sci": 8.0,
        "paper_general": 5.0,
        "grant_hospital": 5.0,
        "grant_municipal": 8.0,
        "grant_provincial": 10.0,
        "hospital_teaching_award": 3.0,
        "provincial_training_review": 5.0,
        "mentor_outcome": 4.0,
    }
    base = base_map.get(category, 0.0)
    return round(base * float(role_factor), 2)


def calibrate_zscore_pool(
    records: list[dict[str, Any]],
    min_n: int = 3,
    target_mean: float = 85.0,
    target_sd: float = 6.0,
) -> tuple[dict[int, dict[str, Any]], list[dict[str, Any]]]:
    """Apply mandatory per-evaluator Z-score leniency calibration.

    Activates when an evaluator rates >= min_n faculty AND population SD > 0.
    Falls back smoothly to anchored raw score otherwise and flags low-variance (SD == 0) raters.
    """
    by_eval: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for r in records:
        by_eval[int(r["evaluator_id"])].append(r)

    calibrated_by_record_id: dict[int, dict[str, Any]] = {}
    evaluator_diagnostics: list[dict[str, Any]] = []

    for eval_id, recs in by_eval.items():
        raws = [float(r["raw_score"]) for r in recs]
        n = len(raws)
        mean = sum(raws) / n
        variance = sum((x - mean) ** 2 for x in raws) / n
        sd = math.sqrt(variance)
        z_active = n >= min_n and sd > 1e-6
        low_variance_flag = n >= 2 and sd <= 1e-6

        evaluator_diagnostics.append(
            {
                "evaluator_id": eval_id,
                "evaluator_name": recs[0].get("evaluator_name", f"ID-{eval_id}"),
                "sample_n": n,
                "mean_raw": round(mean, 2),
                "sd_raw": round(sd, 2),
                "z_active": z_active,
                "low_variance_flag": low_variance_flag,
                "status_label": (
                    "已激活Z-score校准"
                    if z_active
                    else ("低区分度提示(全同分退回原始分)" if low_variance_flag else f"样本<{min_n}退回原始分")
                ),
            }
        )

        for r in recs:
            raw = float(r["raw_score"])
            if z_active:
                z = (raw - mean) / sd
                cal = clamp(target_mean + target_sd * z, 0.0, 100.0)
            else:
                z = 0.0
                cal = raw
            calibrated_by_record_id[int(r["id"])] = {
                "raw_score": round(raw, 2),
                "z_score": round(z, 3),
                "calibrated_score": round(cal, 2),
                "z_active": z_active,
                "low_variance_flag": low_variance_flag,
            }

    return calibrated_by_record_id, evaluator_diagnostics


def evaluate_cycle(
    conn: sqlite3.Connection,
    cycle_id: int,
    quarter_filter: str | None = None,
) -> dict[str, Any]:
    """Compute complete 4-dimensional objective evaluation for all active faculty in a cycle."""
    cycle = conn.execute("SELECT * FROM evaluation_cycles WHERE id = ?", (cycle_id,)).fetchone()
    if not cycle:
        raise ValueError(f"Cycle {cycle_id} not found")
    cfg = json.loads(cycle["rule_config_json"]) if cycle["rule_config_json"] else DEFAULT_RULE_CONFIG

    faculty_rows = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM faculty_roster WHERE status = 'active' ORDER BY id ASC"
        ).fetchall()
    ]
    faculty_name_map = {int(f["id"]): f["name"] for f in faculty_rows}

    q_clause = ""
    q_params: tuple[Any, ...] = (cycle_id,)
    if quarter_filter in {"Q1", "Q2", "Q3", "Q4"}:
        q_clause = " AND quarter = ?"
        q_params = (cycle_id, quarter_filter)

    # Load all records for this cycle
    activities = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM dim1_activities WHERE cycle_id = ? ORDER BY activity_date ASC",
            (cycle_id,),
        ).fetchall()
    ]
    if quarter_filter in {"Q1", "Q2", "Q3", "Q4"}:
        q_months = {
            "Q1": {"01", "02", "03"},
            "Q2": {"04", "05", "06"},
            "Q3": {"07", "08", "09"},
            "Q4": {"10", "11", "12"},
        }[quarter_filter]
        activities = [a for a in activities if a["month_key"][-2:] in q_months]

    meetings = [
        dict(r)
        for r in conn.execute(
            f"SELECT * FROM dim1_meetings WHERE cycle_id = ?{q_clause}", q_params
        ).fetchall()
    ]
    audits = [
        dict(r)
        for r in conn.execute(
            f"SELECT * FROM dim1_audits WHERE cycle_id = ?{q_clause}", q_params
        ).fetchall()
    ]
    supervisions_all = [
        dict(r)
        for r in conn.execute(
            f"SELECT * FROM dim2_supervisions WHERE cycle_id = ?{q_clause}", q_params
        ).fetchall()
    ]
    for s in supervisions_all:
        s["evaluator_name"] = faculty_name_map.get(int(s["evaluator_id"]), f"ID-{s['evaluator_id']}")

    peer_bars_all = [
        dict(r)
        for r in conn.execute(
            f"SELECT * FROM dim2_peer_bars WHERE cycle_id = ?{q_clause}", q_params
        ).fetchall()
    ]
    for p in peer_bars_all:
        p["evaluator_name"] = faculty_name_map.get(int(p["evaluator_id"]), f"ID-{p['evaluator_id']}")

    self_evals = [
        dict(r)
        for r in conn.execute(
            f"SELECT * FROM dim2_self_eval WHERE cycle_id = ?{q_clause} ORDER BY quarter DESC",
            q_params,
        ).fetchall()
    ]
    tasks = [
        dict(r)
        for r in conn.execute(
            f"SELECT * FROM dim3_tasks WHERE cycle_id = ?{q_clause}", q_params
        ).fetchall()
    ]
    group_slas = [
        dict(r)
        for r in conn.execute(
            f"SELECT * FROM dim3_group_sla WHERE cycle_id = ?{q_clause}", q_params
        ).fetchall()
    ]
    bonuses = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM dim4_bonuses WHERE cycle_id = ?", (cycle_id,)
        ).fetchall()
    ]
    redlines = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM redline_incidents WHERE cycle_id = ?", (cycle_id,)
        ).fetchall()
    ]
    ext_t1_rows = {
        int(r["faculty_id"]): dict(r)
        for r in conn.execute(
            "SELECT * FROM external_table1_ref WHERE cycle_id = ?", (cycle_id,)
        ).fetchall()
    }

    # Z-score calibration pools (exclude remedial followups & unapproved supervisions)
    z_cfg = cfg["dim2_zscore"]
    scored_supervisions = [
        s
        for s in supervisions_all
        if not bool(s["is_remedial_followup"]) and s["review_status"] == "approved"
    ]
    sup_cal_map, sup_diag = calibrate_zscore_pool(
        scored_supervisions,
        min_n=int(z_cfg["min_n"]),
        target_mean=float(z_cfg["target_mean"]),
        target_sd=float(z_cfg["target_sd"]),
    )
    peer_cal_map, peer_diag = calibrate_zscore_pool(
        peer_bars_all,
        min_n=int(z_cfg["min_n"]),
        target_mean=float(z_cfg["target_mean"]),
        target_sd=float(z_cfg["target_sd"]),
    )

    # Index records by faculty_id
    act_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for a in activities:
        act_by_f[int(a["faculty_id"])].append(a)
    meet_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for m in meetings:
        meet_by_f[int(m["faculty_id"])].append(m)
    audit_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for a in audits:
        audit_by_f[int(a["faculty_id"])].append(a)
    sup_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    remedial_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for s in supervisions_all:
        if bool(s["is_remedial_followup"]):
            remedial_by_f[int(s["faculty_id"])].append(s)
        elif s["review_status"] == "approved":
            sup_by_f[int(s["faculty_id"])].append(s)
    peer_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for p in peer_bars_all:
        peer_by_f[int(p["faculty_id"])].append(p)
    self_by_f: dict[int, dict[str, Any]] = {}
    for se in self_evals:
        fid = int(se["faculty_id"])
        if fid not in self_by_f:
            self_by_f[fid] = se
    task_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for t in tasks:
        task_by_f[int(t["faculty_id"])].append(t)
    sla_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for sl in group_slas:
        sla_by_f[int(sl["faculty_id"])].append(sl)
    bonus_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for b in bonuses:
        bonus_by_f[int(b["faculty_id"])].append(b)
    redline_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for rl in redlines:
        redline_by_f[int(rl["faculty_id"])].append(rl)

    # Balanced dispatch analytics for Dim 3
    approved_task_counts = {
        int(f["id"]): sum(
            1
            for t in task_by_f[int(f["id"])]
            if t["status"] == "approved" and not bool(t["is_overdue_directive"])
        )
        for f in faculty_rows
    }
    avg_tasks = (
        sum(approved_task_counts.values()) / len(faculty_rows) if faculty_rows else 0.0
    )

    results: list[dict[str, Any]] = []
    d1_sw = cfg["dim1_subweights"]
    d2_sw = cfg["dim2_subweights"]
    dw = cfg["dim_weights"]
    g_cfg = cfg["grading"]
    allow_rates = cfg["monthly_allowance_cny"]

    for f in faculty_rows:
        fid = int(f["id"])
        months = int(f["active_months"])
        is_group = bool(f["is_teaching_group"])
        notes: list[str] = []
        warnings: list[str] = []

        if is_group:
            notes.append("教管交叉复核")
        if months < 12:
            notes.append(f"在岗{months}月")

        # --- Dimension 1: Quantified Fulfillment (50%, cap-at-compliance) ---
        base_act_quota = int(cfg["dim1_activity_base_quota"])
        act_target = max(1, math.ceil(base_act_quota * max(1, months) / 12.0))
        if quarter_filter:
            act_target = 1

        f_acts = act_by_f[fid]
        valid_acts = []
        failed_gate_acts = 0
        monthly_allowance_total = 0.0
        for a in f_acts:
            passed, _ = check_activity_four_gates(a)
            if passed:
                valid_acts.append(a)
                monthly_allowance_total += float(
                    a["allowance_cny"] or allow_rates.get(a["activity_type"], 0)
                )
            else:
                failed_gate_acts += 1

        valid_act_count = len(valid_acts)
        has_ward_round = any(a["activity_type"] == "教学查房" for a in valid_acts)
        excess_act_count = max(0, valid_act_count - act_target)
        act_sub = min(100.0, (valid_act_count / act_target) * 100.0)
        if not quarter_filter and months >= int(cfg["dim1_require_ward_round_min_months"]) and not has_ward_round:
            act_sub = min(act_sub, 70.0)
            warnings.append("缺少年度必查教学查房(活动子项封顶70分)")
        if failed_gate_acts > 0:
            warnings.append(f"{failed_gate_acts}次活动未通过4重电子门禁未计分")

        # Audits (T+7 linear rate, <80% zero, N=0 exempt)
        f_audits = audit_by_f[fid]
        total_trainees = sum(int(a["assigned_trainees"]) for a in f_audits)
        total_timely = sum(int(a["timely_t7_count"]) for a in f_audits)
        total_exit_eval = sum(int(a["exit_eval_submitted"]) for a in f_audits)
        audit_minor_defects = sum(int(a["minor_defect_count"]) for a in f_audits)

        audit_exempt = total_trainees == 0
        if audit_exempt:
            audit_rate = None
            audit_sub = None
            notes.append("N=0豁免审核分母")
        else:
            timely_pct = clamp((total_timely / total_trainees) * 100.0, 0.0, 100.0)
            exit_pct = clamp((total_exit_eval / total_trainees) * 100.0, 0.0, 100.0)
            audit_rate = round(0.5 * timely_pct + 0.5 * exit_pct, 2)
            if audit_rate < float(cfg["dim1_audit_zero_threshold"]):
                audit_sub = 0.0
                warnings.append(f"审核及时率{audit_rate:.1f}%<80%触发清零")
            else:
                audit_sub = audit_rate

        if f_audits:
            ledger_sub = round(
                sum(float(a["ledger_complete_rate"]) for a in f_audits) / len(f_audits), 2
            )
        else:
            ledger_sub = 100.0

        # Meetings (clinical emergency excused removed from denominator; <=10m grace)
        f_meets = meet_by_f[fid]
        meet_required = [m for m in f_meets if m["status"] != "excused_clinical"]
        meet_excused = len(f_meets) - len(meet_required)
        if not meet_required:
            meet_sub = 100.0
        else:
            attended = sum(1 for m in meet_required if m["status"] in {"on_time", "late_within_10"})
            meet_sub = round((attended / len(meet_required)) * 100.0, 2)
        if meet_excused > 0:
            notes.append(f"会议急诊豁免{meet_excused}次")

        if audit_exempt:
            rem_w = d1_sw["activities"] + d1_sw["ledger_completeness"] + d1_sw["meeting_attendance"]
            d1_score = round(
                (
                    d1_sw["activities"] * act_sub
                    + d1_sw["ledger_completeness"] * ledger_sub
                    + d1_sw["meeting_attendance"] * meet_sub
                )
                / rem_w,
                2,
            )
        else:
            d1_score = round(
                d1_sw["activities"] * act_sub
                + d1_sw["audit_timeliness"] * float(audit_sub)
                + d1_sw["ledger_completeness"] * ledger_sub
                + d1_sw["meeting_attendance"] * meet_sub,
                2,
            )

        # --- Dimension 2: Peer & Supervision Quality (35%, pure base 60/40 + Z-score) ---
        f_sups = sup_by_f[fid]
        f_remedials = remedial_by_f[fid]
        f_peers = peer_by_f[fid]

        sup_cals = [sup_cal_map[int(s["id"])] for s in f_sups if int(s["id"]) in sup_cal_map]
        peer_cals = [peer_cal_map[int(p["id"])] for p in f_peers if int(p["id"]) in peer_cal_map]

        sup_raw_avg = (
            round(sum(c["raw_score"] for c in sup_cals) / len(sup_cals), 2) if sup_cals else 0.0
        )
        sup_cal_avg = (
            round(sum(c["calibrated_score"] for c in sup_cals) / len(sup_cals), 2)
            if sup_cals
            else 0.0
        )
        peer_raw_avg = (
            round(sum(c["raw_score"] for c in peer_cals) / len(peer_cals), 2) if peer_cals else 0.0
        )
        peer_cal_avg = (
            round(sum(c["calibrated_score"] for c in peer_cals) / len(peer_cals), 2)
            if peer_cals
            else 0.0
        )

        if not sup_cals:
            warnings.append("尚未完成年度基线现场督导")
        if not peer_cals:
            warnings.append("缺少科内同行BARS互评")
        if f_remedials:
            notes.append(f"改善性辅导{len(f_remedials)}次(绩效脱钩)")

        if sup_cals and peer_cals:
            d2_score = round(
                d2_sw["supervision"] * sup_cal_avg + d2_sw["peer_bars"] * peer_cal_avg, 2
            )
        elif sup_cals:
            d2_score = sup_cal_avg
        elif peer_cals:
            d2_score = peer_cal_avg
        else:
            d2_score = 0.0

        # Add supervision allowance for evaluator role (50 CNY per supervision delivered)
        sup_delivered_count = sum(
            1 for s in supervisions_all if int(s["evaluator_id"]) == fid
        )
        monthly_allowance_total += sup_delivered_count * float(allow_rates.get("督导", 50))

        # Self evaluation (0% weight PDCA mirror)
        se = self_by_f.get(fid)
        self_mirror = None
        if se:
            gap_d2 = round(float(se["self_dim2"]) - d2_score, 2)
            self_mirror = {
                "quarter": se["quarter"],
                "self_dim1": float(se["self_dim1"]),
                "self_dim2": float(se["self_dim2"]),
                "self_dim3": float(se["self_dim3"]),
                "gap_dim2": gap_d2,
                "blind_spot_alert": abs(gap_d2) >= 12.0,
                "reflection_note": se["reflection_note"],
            }

        # --- Dimension 3: Teaching Management Contribution (15%, open pool + SLA cap 50) ---
        base_task_quota = int(cfg["dim3_task_base_quota"])
        task_target = max(1, round(base_task_quota * max(1, months) / 12.0))
        if quarter_filter:
            task_target = 1

        f_tasks = task_by_f[fid]
        approved_tasks = [
            t for t in f_tasks if t["status"] == "approved" and not bool(t["is_overdue_directive"])
        ]
        pending_tasks = [t for t in f_tasks if t["status"] in {"pending", "pending_cross_review"}]
        overdue_task_count = sum(
            1 for t in f_tasks if t["status"] == "approved" and bool(t["is_overdue_directive"])
        )

        # Scale task points cleanly when partial-year target < 4
        scale_factor = float(base_task_quota) / float(task_target)
        raw_task_pts = sum(float(t["points"]) for t in approved_tasks) * scale_factor

        f_slas = sla_by_f[fid]
        approved_sla_pts = (
            min(
                float(cfg["dim3_group_sla_cap"]),
                sum(float(sl["sla_points"]) for sl in f_slas if sl["status"] == "approved"),
            )
            if is_group
            else 0.0
        )
        overdue_sla_count = sum(
            int(sl["overdue_directives"]) for sl in f_slas if sl["status"] == "approved"
        )
        total_overdue = overdue_task_count + overdue_sla_count

        d3_score = round(
            clamp(
                min(100.0, approved_sla_pts + raw_task_pts)
                - total_overdue * float(cfg["dim3_overdue_penalty"]),
                0.0,
                100.0,
            ),
            2,
        )
        if not quarter_filter and approved_task_counts[fid] == 0 and not is_group:
            warnings.append("均衡派单提醒：本周期尚未分配公共教学任务")
        elif not quarter_filter and approved_task_counts[fid] > max(4, avg_tasks + 2.5):
            notes.append("派单偏多提醒")

        # --- Dimension 4: Capped Bonus (<=15) + Clinical Gate + Red-Line Veto ---
        f_bonuses = bonus_by_f[fid]
        approved_bonuses = [b for b in f_bonuses if b["status"] == "approved"]
        hosp_award_pts = min(
            float(cfg["dim4_hospital_activity_subcap"]),
            sum(
                float(b["awarded_points"])
                for b in approved_bonuses
                if b["category"] == "hospital_teaching_award"
            ),
        )
        other_bonus_pts = sum(
            float(b["awarded_points"])
            for b in approved_bonuses
            if b["category"] != "hospital_teaching_award"
        )
        raw_bonus_capped = round(
            min(float(cfg["dim4_bonus_cap"]), hosp_award_pts + other_bonus_pts), 2
        )
        bonus_unlocked = (
            d1_score >= float(cfg["dim4_unlock_min_dim1"])
            and d2_score >= float(cfg["dim4_unlock_min_dim2"])
        )
        d4_unlocked = raw_bonus_capped if bonus_unlocked else 0.0
        if raw_bonus_capped > 0 and not bonus_unlocked:
            warnings.append(
                f"临床前置门槛未达标(需D1≥75且D2≥75)：{raw_bonus_capped:.1f}分加分仅备案未解锁"
            )

        # Red-line incidents (dual-signed veto & yellow overdue)
        f_redlines = redline_by_f[fid]
        red_veto = False
        honor_frozen = False
        confirmed_minor_errors = audit_minor_defects + total_overdue
        for rl in f_redlines:
            sig_count = (
                int(rl["teaching_director_signed"])
                + int(rl["base_director_signed"])
                + int(rl["edu_office_signed"])
            )
            if rl["status"] == "confirmed":
                if rl["severity"] == "red_veto" and sig_count >= 2:
                    red_veto = True
                    warnings.append(f"红线一票否决：{rl['category']}")
                elif rl["severity"] == "yellow_rectification":
                    confirmed_minor_errors += 1
                    if bool(rl["rectification_overdue"]):
                        honor_frozen = True
                        warnings.append("整改逾期冻结当年评优资格")

        # Totals (External Table 1 strictly 0% weight!)
        base_score = round(
            dw["dim1"] * d1_score + dw["dim2"] * d2_score + dw["dim3"] * d3_score, 2
        )
        total_score = round(base_score + d4_unlocked, 2)

        # External Table 1 Read-Only Reference (0% weight)
        ext_ref = ext_t1_rows.get(fid)
        ext_t1_score = float(ext_ref["external_score"]) if ext_ref else None
        ext_t1_alert = False
        if ext_t1_score is not None and (
            ext_t1_score < float(cfg["external_table1_alert_threshold"])
            or (base_score - ext_t1_score >= 15.0)
        ):
            ext_t1_alert = True
            warnings.append(
                f"外部表一参考关注({ext_t1_score:.1f}分·不计入总分，建议质控核查)"
            )

        eligible_for_ranking = (
            months >= int(g_cfg["partial_year_min_months"]) and not red_veto
        )

        results.append(
            {
                "faculty_id": fid,
                "emp_code": f["emp_code"],
                "name": f["name"],
                "title": f["title"],
                "role_label": f["role_label"],
                "system_role": f["system_role"],
                "is_teaching_group": is_group,
                "is_mentor": bool(f["is_mentor"]),
                "active_months": months,
                "leave_note": f["leave_note"],
                "trainee_months": int(f["trainee_months"]),
                "dim1": {
                    "score": d1_score,
                    "weighted": round(dw["dim1"] * d1_score, 2),
                    "activity_count": valid_act_count,
                    "activity_target": act_target,
                    "excess_activities": excess_act_count,
                    "has_ward_round": has_ward_round,
                    "failed_gate_activities": failed_gate_acts,
                    "activity_sub": round(act_sub, 2),
                    "audit_exempt": audit_exempt,
                    "assigned_trainees": total_trainees,
                    "audit_rate": audit_rate,
                    "audit_sub": audit_sub,
                    "ledger_sub": ledger_sub,
                    "meeting_sub": meet_sub,
                    "meeting_excused": meet_excused,
                },
                "dim2": {
                    "score": d2_score,
                    "weighted": round(dw["dim2"] * d2_score, 2),
                    "supervision_count": len(sup_cals),
                    "remedial_count": len(f_remedials),
                    "supervision_raw_avg": sup_raw_avg,
                    "supervision_cal_avg": sup_cal_avg,
                    "peer_count": len(peer_cals),
                    "peer_raw_avg": peer_raw_avg,
                    "peer_cal_avg": peer_cal_avg,
                    "self_mirror": self_mirror,
                },
                "dim3": {
                    "score": d3_score,
                    "weighted": round(dw["dim3"] * d3_score, 2),
                    "approved_task_count": len(approved_tasks),
                    "pending_task_count": len(pending_tasks),
                    "task_target": task_target,
                    "group_sla_pts": round(approved_sla_pts, 2),
                    "overdue_count": total_overdue,
                },
                "dim4": {
                    "raw_bonus_capped": raw_bonus_capped,
                    "bonus_unlocked": bonus_unlocked,
                    "unlocked_points": d4_unlocked,
                    "approved_count": len(approved_bonuses),
                    "red_veto": red_veto,
                    "honor_frozen": honor_frozen,
                },
                "base_score": base_score,
                "total_score": total_score,
                "external_table1": {
                    "score": ext_t1_score,
                    "sample_n": int(ext_ref["sample_n"]) if ext_ref else 0,
                    "source_note": ext_ref["source_note"] if ext_ref else "未导入(外部参考·权重0%)",
                    "weight": 0.0,
                    "divergence_alert": ext_t1_alert,
                },
                "monthly_allowance_cny": round(monthly_allowance_total, 2),
                "minor_error_count": confirmed_minor_errors,
                "eligible_for_ranking": eligible_for_ranking,
                "rank": None,
                "grade": "合格",
                "gpa": 1.0,
                "gpa_review_protected": False,
                "tie_breaker_applied": False,
                "notes": notes,
                "warnings": warnings,
            }
        )

    # --- Ranking, 4-Level Tie-Breaker, Grading & GPA ---
    ranked = [r for r in results if r["eligible_for_ranking"]]
    unranked = [r for r in results if not r["eligible_for_ranking"]]

    ranked.sort(
        key=lambda r: (
            round(r["total_score"], 4),
            -int(r["minor_error_count"]),
            round(r["base_score"], 4),
            round(r["dim2"]["score"], 4),
            int(r["trainee_months"]),
        ),
        reverse=True,
    )

    exc_cap = max(1, math.floor(len(results) * float(g_cfg["excellent_max_ratio"])))
    exc_count = 0
    top_n = int(g_cfg["top_gpa_count"])
    bot_n = int(g_cfg["bottom_gpa_count"])
    high_protect = float(g_cfg["bottom_high_score_protection"])

    for idx, r in enumerate(ranked):
        r["rank"] = idx + 1
        if idx > 0 and abs(ranked[idx - 1]["total_score"] - r["total_score"]) < 1e-4:
            r["tie_breaker_applied"] = True
            ranked[idx - 1]["tie_breaker_applied"] = True
            r["notes"].append("四级同分破局")

        qualifies_exc = (
            r["total_score"] >= float(g_cfg["excellent_min_total"])
            and r["dim1"]["score"] >= float(g_cfg["excellent_min_dim1"])
            and r["dim2"]["score"] >= float(g_cfg["excellent_min_dim2"])
            and not r["dim4"]["honor_frozen"]
        )
        if qualifies_exc and exc_count < exc_cap:
            r["grade"] = "优秀"
            exc_count += 1
        elif r["total_score"] >= float(g_cfg["good_min_total"]):
            r["grade"] = "良好"
            if qualifies_exc:
                r["notes"].append("优秀≤25%上限顺延")
            elif r["total_score"] >= float(g_cfg["excellent_min_total"]):
                r["notes"].append("未达优秀双门槛(D1/D2≥80或评优冻结)")
        elif r["total_score"] >= float(g_cfg["pass_min_total"]):
            r["grade"] = "合格"
        else:
            r["grade"] = "不合格"

        # GPA mapping
        if r["grade"] == "不合格":
            r["gpa"] = 0.9
        elif idx < top_n and r["grade"] == "优秀":
            r["gpa"] = 1.1
        elif len(ranked) >= top_n + bot_n and idx >= len(ranked) - bot_n:
            r["gpa"] = 0.9
            if r["total_score"] >= high_protect:
                r["gpa_review_protected"] = True
                r["notes"].append(f"≥{int(high_protect)}分高分复议保护")
        else:
            r["gpa"] = 1.0

    for r in unranked:
        r["rank"] = None
        if r["dim4"]["red_veto"]:
            r["grade"] = "不合格"
            r["gpa"] = 0.9
            r["notes"].append("红线一票否决")
        else:
            r["grade"] = "合格(非完整周期)"
            r["gpa"] = 1.0
            r["notes"].append("在岗<6月无违纪保底")

    ordered = ranked + unranked
    summary = {
        "cycle_id": int(cycle["id"]),
        "year": int(cycle["year"]),
        "cycle_name": cycle["name"],
        "cycle_status": cycle["status"],
        "quarter_filter": quarter_filter or "FULL_YEAR",
        "faculty_count": len(ordered),
        "ranked_count": len(ranked),
        "excellent_count": exc_count,
        "excellent_cap": exc_cap,
        "gpa_11_count": sum(1 for r in ordered if r["gpa"] == 1.1),
        "gpa_09_count": sum(1 for r in ordered if r["gpa"] == 0.9),
        "gpa_protected_count": sum(1 for r in ordered if r["gpa_review_protected"]),
        "red_veto_count": sum(1 for r in ordered if r["dim4"]["red_veto"]),
        "total_monthly_allowance_cny": round(
            sum(r["monthly_allowance_cny"] for r in ordered), 2
        ),
        "avg_total_score": round(
            sum(r["total_score"] for r in ranked) / len(ranked), 2
        )
        if ranked
        else 0.0,
        "rule_config": cfg,
    }

    return {
        "summary": summary,
        "leaderboard": ordered,
        "zscore_diagnostics": {
            "supervision_raters": sup_diag,
            "peer_raters": peer_diag,
        },
        "balanced_dispatch": {
            "avg_approved_tasks": round(avg_tasks, 2),
            "zero_task_faculty": [
                f["name"]
                for f in faculty_rows
                if approved_task_counts[int(f["id"])] == 0 and not bool(f["is_teaching_group"])
            ],
        },
    }
