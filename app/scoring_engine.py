"""2026 weighted scoring: Resident 50% (Table A) + Mgmt 50% (Table C). Table B is stored but not scored."""
from __future__ import annotations

import json
import math
import sqlite3
import statistics
from collections import defaultdict
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any

from app.database import DEFAULT_RULE_CONFIG
from app.recusal import BASE_DIRECTOR_EMP_CODE, XU_SHIHAO_EMP_CODE


def clamp(value: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return max(lo, min(hi, float(value)))


def check_activity_four_gates(activity: dict[str, Any]) -> tuple[bool, list[str]]:
    failed: list[str] = []
    if not bool(activity.get("gate_scheduled", 0)):
        failed.append("未排期/未报备调班")
    if not bool(activity.get("gate_qr_checkin", 0)) or int(activity.get("attendee_count", 0)) < 3:
        failed.append("签到人数不足(需≥3)")
    min_dur = 25 if activity.get("activity_type") == "小讲课" else 45
    if not bool(activity.get("gate_duration", 0)) or int(activity.get("duration_min", 0)) < min_dur:
        failed.append(f"时长不足(需≥{min_dur}分)")
    if not bool(activity.get("gate_artifacts", 0)):
        failed.append("缺PPT/教案上传")
    return (len(failed) == 0, failed)


def compute_supervision_raw_score(rec: dict[str, Any]) -> float:
    if rec["rubric_type"] == "attachment8_round":
        skill = 0.0 if bool(rec.get("turned_into_lecture", 0)) else float(rec.get("skill_score", 0))
        total = (
            float(rec.get("prep_score", 0))
            + float(rec.get("impl_score", 0))
            + skill
            + float(rec.get("impression_score", 0))
        )
        return round(clamp(total, 0.0, 100.0), 2)
    s5 = (
        float(rec.get("skill_comm", 0))
        + float(rec.get("skill_safety", 0))
        + float(rec.get("skill_question", 0))
        + float(rec.get("skill_feedback", 0))
    )
    return round(clamp((s5 / 5.0) * 100.0, 0.0, 100.0), 2)


def table_c_recusal_text(
    evaluatee_emp_code: str | None,
    is_teaching_group: bool,
    is_base_director: bool,
) -> str:
    code = str(evaluatee_emp_code or "")
    if is_base_director or code in {BASE_DIRECTOR_EMP_CODE, "T001"}:
        return "须科教科独立复核(基地主任回避)"
    if is_teaching_group:
        if code == XU_SHIHAO_EMP_CODE:
            return "须基地主任李宇(2000725)+科教科联合双签"
        return "须教学主任徐时好(2006022)+科教科联合双签"
    return "常规终审(基地主任李宇或科教科核准)"


def compute_table_c_modules(
    tc: dict[str, Any],
    is_teaching_group: bool,
    is_base_director: bool = False,
    evaluatee_emp_code: str | None = None,
) -> dict[str, Any]:
    """Compute the 6-module objective Table C scores (10+30+30+5+15+10=100, zero separate bonus)."""
    ethics_deduct = float(tc.get("ethics_deduct", 0.0) or 0.0)
    c1 = round(max(0.0, 10.0 - ethics_deduct), 1)

    sched_status = str(tc.get("sched_status", "正常排课") or "正常排课")
    if sched_status == "客观未排课":
        c2 = 18.0
    else:
        n_skill = int(tc.get("n_skill", 0) or 0)
        n_round = int(tc.get("n_round", 0) or 0)
        n_case = int(tc.get("n_case", 0) or 0)
        n_lecture = int(tc.get("n_lecture", 0) or 0)
        n_super = int(tc.get("n_super", 0) or 0)
        c2 = round(min(30.0, float(n_skill * 7 + n_round * 5 + n_case * 5 + n_lecture * 3 + n_super * 1)), 1)

    exam_deduct = float(tc.get("exam_deduct", 0.0) or 0.0)
    norm_deduct = float(tc.get("norm_deduct", 0.0) or 0.0)
    c3 = round(max(0.0, 30.0 - exam_deduct - norm_deduct), 1)

    meeting_attend = str(tc.get("meeting_attend", "是" if is_teaching_group else "否") or "否")
    meeting_deduct = float(tc.get("meeting_deduct", 0.0) or 0.0)
    c4 = round(max(0.0, 5.0 - meeting_deduct), 1) if (is_teaching_group and meeting_attend == "是") else 0.0

    super_raw = str(tc.get("super_raw", "") or "").strip()
    if super_raw in {"", "未评分", "未抽检"}:
        c5 = 9
    else:
        try:
            dec = Decimal(super_raw)
        except (InvalidOperation, ValueError):
            c5 = 9
        else:
            # Percent (>15) converts to a 15-point integer: round(x * 15 / 100).
            # A direct 0–15 entry is kept and rounded to the nearest integer.
            if dec > 15:
                scaled = (dec * Decimal(15) / Decimal(100)).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
            else:
                scaled = dec.quantize(Decimal("1"), rounding=ROUND_HALF_UP)
            c5 = int(min(15, max(0, int(scaled))))

    research_score = float(tc.get("research_score", 0.0) or 0.0)
    c6 = round(min(10.0, max(0.0, research_score)), 1)

    mgmt_total = round(min(100.0, c1 + c2 + c3 + c4 + c5 + c6), 1)

    parts = [
        str(tc.get("ethics_note", "") or "").strip(),
        str(tc.get("act_note", "") or "").strip(),
        str(tc.get("norm_note", "") or "").strip(),
        str(tc.get("meeting_note", "") or "").strip(),
        str(tc.get("super_note", "") or "").strip(),
    ]
    combined_note = "；".join(p for p in parts if p)
    if not combined_note:
        combined_note = str(tc.get("evidence_note", "") or "").strip()

    missing_evidence = bool((mgmt_total >= 85.0 or mgmt_total < 70.0) and not combined_note)
    veto = bool(tc.get("veto_flag", 0))
    if veto:
        verdict = "一票否决(不合格)"
    elif missing_evidence:
        verdict = "⚠️缺督导/扣分依据"
    elif mgmt_total >= 90.0:
        verdict = "优秀"
    elif mgmt_total >= 80.0:
        verdict = "良好"
    elif mgmt_total >= 70.0:
        verdict = "合格"
    else:
        verdict = "需改进"

    recusal_req = table_c_recusal_text(evaluatee_emp_code, is_teaching_group, is_base_director)

    return {
        "ethics_awareness": c1,
        "teaching_activity": c2,
        "teaching_norm": c3,
        "meeting_coop": c4,
        "supervision_cap": c5,
        "research_dev": c6,
        "base_score": mgmt_total,
        "bonus_score": 0.0,
        "mgmt_total": mgmt_total,
        "combined_note": combined_note,
        "missing_evidence": missing_evidence,
        "verdict": verdict,
        "recusal_req": recusal_req,
    }


def calibrate_zscore_pool(
    records: list[dict[str, Any]],
    min_n: int = 3,
    target_mean: float = 85.0,
    target_sd: float = 6.0,
) -> tuple[dict[int, dict[str, Any]], list[dict[str, Any]]]:
    """Per-evaluator Z-score leniency diagnostics & calibration."""
    by_eval: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in records:
        by_eval[str(r.get("evaluator_code") or r.get("evaluator_id"))].append(r)

    cal_map: dict[int, dict[str, Any]] = {}
    diagnostics: list[dict[str, Any]] = []

    for ekey, recs in by_eval.items():
        raws = [float(r["total_score"]) for r in recs]
        n = len(raws)
        mean = sum(raws) / n
        sd = math.sqrt(sum((x - mean) ** 2 for x in raws) / n)
        z_active = n >= min_n and sd > 1e-6
        low_var = n >= 2 and sd <= 1e-6
        diagnostics.append(
            {
                "evaluator_code": ekey,
                "evaluator_name": recs[0].get("evaluator_name", ekey),
                "sample_n": n,
                "mean_raw": round(mean, 2),
                "sd_raw": round(sd, 2),
                "z_active": z_active,
                "low_variance_flag": low_var,
                "status_label": (
                    "已激活Z-score监测"
                    if z_active
                    else ("低区分度提示(全同分)" if low_var else f"样本<{min_n}参考原始分")
                ),
            }
        )
        for r in recs:
            raw = float(r["total_score"])
            z = ((raw - mean) / sd) if z_active else 0.0
            cal = clamp(target_mean + target_sd * z, 0.0, 100.0) if z_active else raw
            cal_map[int(r["id"])] = {
                "raw_score": round(raw, 2),
                "z_score": round(z, 3),
                "calibrated_score": round(cal, 2),
                "z_active": z_active,
                "low_variance_flag": low_var,
            }
    return cal_map, diagnostics


def evaluate_cycle(conn: sqlite3.Connection, cycle_id: int) -> dict[str, Any]:
    """Evaluate active faculty with resident 50% + approved management 50%. Table B does not enter the total."""
    cycle = conn.execute("SELECT * FROM evaluation_cycles WHERE id = ?", (cycle_id,)).fetchone()
    if not cycle:
        raise ValueError(f"Cycle {cycle_id} not found")
    cfg = json.loads(cycle["rule_config_json"]) if cycle["rule_config_json"] else DEFAULT_RULE_CONFIG
    w = cfg["weights"]
    g_cfg = cfg["grading"]
    min_res_n = int(cfg.get("resident_min_valid_n", 3))
    allow_rates = cfg.get("monthly_allowance_cny", DEFAULT_RULE_CONFIG["monthly_allowance_cny"])

    faculty_rows = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM faculty_roster WHERE status = 'active' ORDER BY id ASC"
        ).fetchall()
    ]
    name_by_id = {int(f["id"]): f["name"] for f in faculty_rows}
    name_by_code = {str(f["emp_code"]): f["name"] for f in faculty_rows}

    # Load Table A, B, C & supporting records
    res_rows = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM table_a_resident_evals WHERE cycle_id = ? ORDER BY id ASC", (cycle_id,)
        ).fetchall()
    ]
    tb_rows = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM table_b_peer_self_evals WHERE cycle_id = ? AND is_valid = 1 ORDER BY id ASC",
            (cycle_id,),
        ).fetchall()
    ]
    for r in tb_rows:
        r["evaluator_name"] = (
            name_by_id.get(int(r["evaluator_id"])) if r.get("evaluator_id") else name_by_code.get(str(r["evaluator_code"]), str(r["evaluator_code"]))
        )

    tc_rows = {
        int(r["faculty_id"]): dict(r)
        for r in conn.execute(
            "SELECT * FROM table_c_mgmt_evals WHERE cycle_id = ?", (cycle_id,)
        ).fetchall()
    }
    act_rows = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM dim1_activities WHERE cycle_id = ?", (cycle_id,)
        ).fetchall()
    ]
    sup_rows = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM dim2_supervisions WHERE cycle_id = ?", (cycle_id,)
        ).fetchall()
    ]

    # Index Table A valid records by faculty
    res_valid_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    res_all_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for r in res_rows:
        fid = int(r["faculty_id"])
        res_all_by_f[fid].append(r)
        if bool(r["is_valid"]):
            res_valid_by_f[fid].append(r)

    # Compute departmental median of valid resident means (among faculty with >= min_res_n, else all with >=1)
    qualified_res_means = [
        sum(float(x["total_score"]) for x in recs) / len(recs)
        for recs in res_valid_by_f.values()
        if len(recs) >= min_res_n
    ]
    if not qualified_res_means:
        qualified_res_means = [
            sum(float(x["total_score"]) for x in recs) / len(recs)
            for recs in res_valid_by_f.values()
            if len(recs) >= 1
        ]
    dept_resident_median = round(statistics.median(qualified_res_means), 1) if qualified_res_means else None

    # Index Table B (self & peer) + Z-score diagnostics on peer pool
    self_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    peer_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    all_peer_records: list[dict[str, Any]] = []
    for r in tb_rows:
        fid = int(r["faculty_id"])
        if r["eval_type"] == "self":
            self_by_f[fid].append(r)
        else:
            peer_by_f[fid].append(r)
            all_peer_records.append(r)

    z_cfg = cfg.get("peer_zscore", {"min_n": 3, "target_mean": 85.0, "target_sd": 6.0})
    peer_cal_map, peer_diag = calibrate_zscore_pool(
        all_peer_records,
        min_n=int(z_cfg["min_n"]),
        target_mean=float(z_cfg["target_mean"]),
        target_sd=float(z_cfg["target_sd"]),
    )

    act_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for a in act_rows:
        act_by_f[int(a["faculty_id"])].append(a)
    sup_by_f: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for s in sup_rows:
        sup_by_f[int(s["faculty_id"])].append(s)

    results: list[dict[str, Any]] = []
    for f in faculty_rows:
        fid = int(f["id"])
        months = int(f["active_months"])
        notes: list[str] = []
        warnings: list[str] = []

        if bool(f["is_teaching_group"]):
            notes.append("教管交叉复核")
        if months < 12:
            notes.append(f"在岗{months}月")

        # --- Table A: Resident Evaluation (50%) ---
        valid_res = res_valid_by_f[fid]
        res_valid_n = len(valid_res)
        res_raw_mean = (
            round(sum(float(x["total_score"]) for x in valid_res) / res_valid_n, 1)
            if res_valid_n > 0
            else None
        )
        data_insufficient = res_valid_n < min_res_n
        if data_insufficient:
            # Rule 8: valid_n < 3 -> substitute departmental median & mark 数据不足 (cannot be 优秀)
            res_effective_score = dept_resident_median if dept_resident_median is not None else res_raw_mean
            warnings.append(
                f"数据不足(有效学员评价{res_valid_n}<{min_res_n}份，按科室中位数{res_effective_score}替代且不得评优)"
                if res_effective_score is not None
                else f"数据不足(有效学员评价{res_valid_n}<{min_res_n}份，不得评优)"
            )
        else:
            res_effective_score = res_raw_mean

        res_dims = {
            "attitude": round(sum(float(x["attitude_score"]) for x in valid_res) / res_valid_n, 1) if res_valid_n else 0.0,
            "content": round(sum(float(x["content_score"]) for x in valid_res) / res_valid_n, 1) if res_valid_n else 0.0,
            "method": round(sum(float(x["method_score"]) for x in valid_res) / res_valid_n, 1) if res_valid_n else 0.0,
            "effect": round(sum(float(x["effect_score"]) for x in valid_res) / res_valid_n, 1) if res_valid_n else 0.0,
        }

        # --- Table B: Teacher Self-Eval (5%) + Peer Eval (15%) ---
        f_self = self_by_f[fid]
        self_score = (
            round(sum(float(x["total_score"]) for x in f_self) / len(f_self), 1)
            if f_self
            else None
        )
        f_peer = peer_by_f[fid]
        peer_score = (
            round(sum(float(x["total_score"]) for x in f_peer) / len(f_peer), 1)
            if f_peer
            else None
        )
        peer_z_avg = (
            round(
                sum(peer_cal_map[int(x["id"])]["calibrated_score"] for x in f_peer) / len(f_peer), 1
            )
            if f_peer
            else None
        )
        self_gap = None
        if self_score is not None and peer_score is not None:
            self_gap = round(self_score - peer_score, 1)

        # --- Table C: Teaching Management Evaluation (50%, 6 modules = 100, zero bonus) ---
        tc = tc_rows.get(fid)
        mgmt_score = None
        mgmt_base = None
        mgmt_bonus = 0.0
        veto_flag = False
        mgmt_status = "missing"
        is_dir = str(f["emp_code"]) in {"2000725", "T001"}
        tc_comp = None
        tc_dims = {
            "ethics_awareness": 0.0,
            "teaching_activity": 0.0,
            "teaching_norm": 0.0,
            "meeting_coop": 0.0,
            "supervision_cap": 0.0,
            "research_dev": 0.0,
        }
        if tc:
            mgmt_status = tc["review_status"]
            tc_comp = compute_table_c_modules(tc, bool(f["is_teaching_group"]), is_dir, str(f["emp_code"]))
            tc_dims = {
                "ethics_awareness": tc_comp["ethics_awareness"],
                "teaching_activity": tc_comp["teaching_activity"],
                "teaching_norm": tc_comp["teaching_norm"],
                "meeting_coop": tc_comp["meeting_coop"],
                "supervision_cap": tc_comp["supervision_cap"],
                "research_dev": tc_comp["research_dev"],
            }
            if mgmt_status == "approved":
                veto_flag = bool(tc["veto_flag"])
                mgmt_base = tc_comp["mgmt_total"]
                mgmt_bonus = 0.0
                mgmt_score = tc_comp["mgmt_total"]
                if mgmt_score >= float(cfg["mgmt_high_evidence_threshold"]) and not tc_comp["combined_note"]:
                    warnings.append("⚠️缺督导/扣分依据(表B≥85分)")
                if mgmt_score < float(cfg["mgmt_low_evidence_threshold"]) and not tc_comp["combined_note"]:
                    warnings.append("⚠️缺督导/扣分依据(表B<70分)")
                if veto_flag:
                    warnings.append("触发一票否决：直接判定不合格")
            elif mgmt_status == "rejected":
                warnings.append("表B已退回重填")
            else:
                warnings.append(f"表B待复核({mgmt_status})")

        # Zero-eval guard: do not substitute dept median if faculty has zero raw evaluations across A/B/C
        has_any_raw_eval = any(
            v is not None for v in (res_raw_mean, self_score, peer_score, mgmt_score)
        ) or veto_flag
        if not has_any_raw_eval:
            data_insufficient = False
            res_effective_score = None
            warnings = [w_msg for w_msg in warnings if not w_msg.startswith("数据不足") and not w_msg.startswith("同行互评不足")]

        # Annual total is only resident + approved management. Zero-weight Table B
        # scores stay on the row but never enter this sum, even if a stored config
        # still lists them. Missing one core score still previews the other.
        components = [
            (res_effective_score, float(w["resident"])),
            (mgmt_score, float(w["mgmt_eval"])),
        ]
        present_w = sum(wt for val, wt in components if val is not None and wt > 0)
        if present_w > 0:
            weighted_total = round(
                sum(float(val) * wt for val, wt in components if val is not None and wt > 0) / present_w,
                1,
            )
        else:
            weighted_total = None

        # Monthly allowance from verified 4-gate activities + delivered supervisions
        valid_acts = [a for a in act_by_f[fid] if check_activity_four_gates(a)[0]]
        allowance = sum(float(a["allowance_cny"] or allow_rates.get(a["activity_type"], 160)) for a in valid_acts)
        allowance += sum(1 for s in sup_rows if int(s["evaluator_id"]) == fid) * float(allow_rates.get("督导", 50))

        # Official ranking still requires both core scores (approved Table C and Table A).
        core_complete = (mgmt_score is not None) and (res_effective_score is not None)
        if has_any_raw_eval and not core_complete and not veto_flag:
            missing_parts = []
            if res_effective_score is None:
                missing_parts.append("表A学员评价")
            if mgmt_score is None:
                missing_parts.append("表B已批教管评分")
            warnings.append(f"缺核心维度({'/'.join(missing_parts)})，暂不纳入正式排名")

        eligible_rank = (
            months >= int(g_cfg["partial_year_min_months"])
            and not veto_flag
            and weighted_total is not None
            and core_complete
        )

        results.append(
            {
                "faculty_id": fid,
                "emp_code": f["emp_code"],
                "name": f["name"],
                "title": f["title"],
                "teach_years": int(f.get("teach_years", 5)),
                "role_label": f["role_label"],
                "system_role": f["system_role"],
                "is_teaching_group": bool(f["is_teaching_group"]),
                "is_mentor": bool(f["is_mentor"]),
                "active_months": months,
                "leave_note": f["leave_note"],
                "trainee_months": int(f["trainee_months"]),
                "table_a": {
                    "weight": float(w["resident"]),
                    "valid_count": res_valid_n,
                    "total_count": len(res_all_by_f[fid]),
                    "raw_mean": res_raw_mean,
                    "effective_score": res_effective_score,
                    "data_insufficient": data_insufficient,
                    "dims": res_dims,
                },
                "table_b": {
                    "self_weight": float(w["self_eval"]),
                    "peer_weight": float(w["peer_eval"]),
                    "self_score": self_score,
                    "peer_score": peer_score,
                    "peer_z_avg": peer_z_avg,
                    "peer_count": len(f_peer),
                    "self_gap": self_gap,
                },
                "table_c": {
                    "weight": float(w["mgmt_eval"]),
                    "base_score": mgmt_base,
                    "bonus_score": mgmt_bonus,
                    "score": mgmt_score,
                    "veto_flag": veto_flag,
                    "review_status": mgmt_status,
                    "evidence_note": tc_comp["combined_note"] if tc_comp else "",
                    "combined_note": tc_comp["combined_note"] if tc_comp else "",
                    "missing_evidence": tc_comp["missing_evidence"] if tc_comp else False,
                    "verdict": tc_comp["verdict"] if tc_comp else "待录入",
                    "recusal_req": tc_comp["recusal_req"] if tc_comp else table_c_recusal_text(
                        str(f["emp_code"]), bool(f["is_teaching_group"]), is_dir
                    ),
                    "dims": tc_dims,
                    "supervision_count": len([s for s in sup_by_f[fid] if not bool(s["is_remedial_followup"])]),
                    "remedial_count": len([s for s in sup_by_f[fid] if bool(s["is_remedial_followup"])]),
                    "valid_activity_count": len(valid_acts),
                },
                "weighted_total": weighted_total,
                "core_complete": core_complete,
                "veto_flag": veto_flag,
                "monthly_allowance_cny": round(allowance, 2),
                "eligible_for_ranking": eligible_rank,
                "rank": None,
                "grade": "待评",
                "action_suggestion": "",
                "gpa": 1.0,
                "gpa_display": "1.0",
                "gpa_review_protected": False,
                "notes": notes,
                "warnings": warnings,
            }
        )

    # --- Ranking, Excel-Aligned Grading (ROUNDUP(ranked * 0.20) + Cascade 顺延), Action Suggestions & GPA ---
    ranked = [r for r in results if r["eligible_for_ranking"]]
    unranked = [r for r in results if not r["eligible_for_ranking"]]

    ranked.sort(
        key=lambda r: (
            round(float(r["weighted_total"]), 4),
            round(float(r["table_c"]["score"] or 0.0), 4),
            round(float(r["table_a"]["effective_score"] or 0.0), 4),
            int(r["trainee_months"]),
        ),
        reverse=True,
    )

    # Checker Fix #2: excCap denominator uses officially ranked count; cascade works without r["rank"] <= exc_cap
    exc_cap = max(1, math.ceil(len(ranked) * float(g_cfg["excellent_max_ratio"]))) if ranked else 0
    exc_count = 0
    top_n = int(g_cfg["top_gpa_count"])
    bot_n = int(g_cfg["bottom_gpa_count"])
    high_protect = float(g_cfg["bottom_high_score_protection"])

    action_map = {
        "优秀": "表彰奖励",
        "良好": "保持",
        "合格": "跟进提升",
        "合格(非完整周期)": "保持",
        "不合格": "重点整改",
        "待评": "待补齐核心维度",
    }

    for idx, r in enumerate(ranked):
        r["rank"] = idx + 1
        tot = float(r["weighted_total"])
        res_s = float(r["table_a"]["effective_score"] or 0.0)
        can_exc = (
            tot >= float(g_cfg["excellent_min_total"])
            and res_s >= float(g_cfg["excellent_min_resident"])
            and not r["table_a"]["data_insufficient"]
        )
        if can_exc and exc_count < exc_cap:
            r["grade"] = "优秀"
            exc_count += 1
        elif tot >= float(g_cfg["good_min_total"]):
            r["grade"] = "良好"
            if tot >= float(g_cfg["excellent_min_total"]):
                if r["table_a"]["data_insufficient"]:
                    r["notes"].append("学员数据不足不得评优")
                elif res_s < float(g_cfg["excellent_min_resident"]):
                    r["notes"].append("学员均分<85不得评优")
                else:
                    r["notes"].append("优秀20%名额已满顺延")
        elif tot >= float(g_cfg["pass_min_total"]):
            r["grade"] = "合格"
        else:
            r["grade"] = "不合格"

        r["action_suggestion"] = action_map[r["grade"]]

        # Checker Fix #3: >=85 bottom-3 review protection holds GPA at 1.0 (never auto-exports 0.9)
        if r["grade"] == "不合格":
            r["gpa"] = 0.9
            r["gpa_display"] = "0.9"
        elif idx < top_n and r["grade"] == "优秀":
            r["gpa"] = 1.1
            r["gpa_display"] = "1.1"
        elif len(ranked) >= top_n + bot_n and idx >= len(ranked) - bot_n:
            if tot >= high_protect:
                r["gpa"] = 1.0
                r["gpa_review_protected"] = True
                r["gpa_display"] = "1.0(复议暂缓)"
                r["notes"].append(f"≥{int(high_protect)}分高分复议保护(暂缓0.9)")
            else:
                r["gpa"] = 0.9
                r["gpa_display"] = "0.9"
        else:
            r["gpa"] = 1.0
            r["gpa_display"] = "1.0"

    for r in unranked:
        r["rank"] = None
        if r["veto_flag"]:
            r["grade"] = "不合格"
            r["gpa"] = 0.9
            r["gpa_display"] = "0.9"
            r["notes"].append("一票否决")
        elif r["weighted_total"] is None or not r["core_complete"]:
            r["grade"] = "待评"
            r["gpa"] = 1.0
            r["gpa_display"] = "1.0"
        else:
            r["grade"] = "合格(非完整周期)"
            r["gpa"] = 1.0
            r["gpa_display"] = "1.0"
            r["notes"].append("在岗<6月无违纪保底")
        r["action_suggestion"] = action_map[r["grade"]]

    ordered = ranked + unranked

    # --- Sheet 2「结果分析」Analytics (Grade Distribution + 10 Sub-Dimension Averages) ---
    grade_counts = {"优秀": 0, "良好": 0, "合格": 0, "不合格": 0}
    for r in ordered:
        if r["grade"] == "优秀":
            grade_counts["优秀"] += 1
        elif r["grade"] == "良好":
            grade_counts["良好"] += 1
        elif r["grade"] in {"合格", "合格(非完整周期)"}:
            grade_counts["合格"] += 1
        elif r["grade"] == "不合格":
            grade_counts["不合格"] += 1

    all_valid_res = [x for x in res_rows if bool(x["is_valid"])]
    approved_tc_dims = [r["table_c"]["dims"] for r in ordered if r["table_c"]["review_status"] == "approved"]

    def _avg(lst: list[dict[str, Any]], key: str) -> float:
        return round(sum(float(x[key]) for x in lst) / len(lst), 1) if lst else 0.0

    dim_averages = [
        {"label": "学员评价·带教态度", "avg": _avg(all_valid_res, "attitude_score"), "max": 25},
        {"label": "学员评价·带教内容", "avg": _avg(all_valid_res, "content_score"), "max": 25},
        {"label": "学员评价·教学方法", "avg": _avg(all_valid_res, "method_score"), "max": 25},
        {"label": "学员评价·教学效果", "avg": _avg(all_valid_res, "effect_score"), "max": 25},
        {"label": "教管·师德与教学意识", "avg": _avg(approved_tc_dims, "ethics_awareness"), "max": 10},
        {"label": "教管·教学活动", "avg": _avg(approved_tc_dims, "teaching_activity"), "max": 30},
        {"label": "教管·教学规范与出科考", "avg": _avg(approved_tc_dims, "teaching_norm"), "max": 30},
        {"label": "教管·会议与配合", "avg": _avg(approved_tc_dims, "meeting_coop"), "max": 5},
        {"label": "教管·督导与教学能力", "avg": _avg(approved_tc_dims, "supervision_cap"), "max": 15},
        {"label": "教管·教研与奖项", "avg": _avg(approved_tc_dims, "research_dev"), "max": 10},
    ]

    summary = {
        "cycle_id": int(cycle["id"]),
        "year": int(cycle["year"]),
        "cycle_name": cycle["name"],
        "cycle_status": cycle["status"],
        "faculty_count": len(ordered),
        "ranked_count": len(ranked),
        "valid_resident_eval_total": len(all_valid_res),
        "dept_resident_median": dept_resident_median,
        "excellent_count": exc_count,
        "excellent_cap": exc_cap,
        "avg_resident": round(
            sum(float(r["table_a"]["effective_score"]) for r in ordered if r["table_a"]["effective_score"] is not None)
            / max(1, sum(1 for r in ordered if r["table_a"]["effective_score"] is not None)),
            1,
        ),
        "avg_self": round(
            sum(float(r["table_b"]["self_score"]) for r in ordered if r["table_b"]["self_score"] is not None)
            / max(1, sum(1 for r in ordered if r["table_b"]["self_score"] is not None)),
            1,
        ),
        "avg_peer": round(
            sum(float(r["table_b"]["peer_score"]) for r in ordered if r["table_b"]["peer_score"] is not None)
            / max(1, sum(1 for r in ordered if r["table_b"]["peer_score"] is not None)),
            1,
        ),
        "avg_mgmt": round(
            sum(float(r["table_c"]["score"]) for r in ordered if r["table_c"]["score"] is not None)
            / max(1, sum(1 for r in ordered if r["table_c"]["score"] is not None)),
            1,
        ),
        "avg_weighted_total": round(
            sum(float(r["weighted_total"]) for r in ranked) / len(ranked), 1
        )
        if ranked
        else 0.0,
        "veto_count": sum(1 for r in ordered if r["veto_flag"]),
        "data_insufficient_count": sum(1 for r in ordered if r["table_a"]["data_insufficient"]),
        "total_monthly_allowance_cny": round(sum(r["monthly_allowance_cny"] for r in ordered), 2),
        "rule_config": cfg,
    }

    return {
        "summary": summary,
        "leaderboard": ordered,
        "analytics": {
            "grade_distribution": [
                {
                    "grade": g,
                    "count": cnt,
                    "ratio": round(cnt / len(ordered), 3) if ordered else 0.0,
                }
                for g, cnt in grade_counts.items()
            ],
            "dimension_averages": dim_averages,
        },
        "zscore_diagnostics": {"peer_raters": peer_diag},
    }
