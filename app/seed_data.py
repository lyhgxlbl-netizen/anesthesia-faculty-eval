"""Seed 16 active anesthesiology faculty (including 吴昭君 & 李俊杰) with 2026 3-party weighted demo data (Table A/B/C)."""
from __future__ import annotations

import json
import sqlite3
from typing import Any

from app.database import DEFAULT_RULE_CONFIG, now_iso
from app.recusal import DEFAULT_INIT_PASSWORD, hash_password
from app.scoring_engine import compute_supervision_raw_score

# 仅 7 位拥有全部权限：李宇、韩晓东、徐时好、王静、林立、陈颖、李力
# 其余 9 位严格为普通师资权限（仅自评、互评及查看本人相关内容）
FACULTY_16: list[dict[str, Any]] = [
    {"emp_code": "2000725", "name": "李宇",   "title": "主任医师",   "teach_years": 15, "role_label": "基地主任(全权限)",   "system_role": "director",  "is_teaching_group": 1, "is_mentor": 1, "active_months": 12, "trainee_months": 10, "leave_note": ""},
    {"emp_code": "2006022", "name": "徐时好", "title": "主任医师",   "teach_years": 14, "role_label": "教学主任(全权限)",   "system_role": "director",  "is_teaching_group": 1, "is_mentor": 1, "active_months": 12, "trainee_months": 11, "leave_note": ""},
    {"emp_code": "2003819", "name": "韩晓东", "title": "主任医师",   "teach_years": 13, "role_label": "教管督导(全权限)",   "system_role": "director",  "is_teaching_group": 1, "is_mentor": 1, "active_months": 12, "trainee_months": 9,  "leave_note": ""},
    {"emp_code": "2004868", "name": "王静",   "title": "副主任医师", "teach_years": 10, "role_label": "教学秘书B(全权限)",  "system_role": "secretary", "is_teaching_group": 1, "is_mentor": 1, "active_months": 12, "trainee_months": 9,  "leave_note": ""},
    {"emp_code": "2010384", "name": "林立",   "title": "副主任医师", "teach_years": 10, "role_label": "教学秘书A(全权限)",  "system_role": "secretary", "is_teaching_group": 1, "is_mentor": 1, "active_months": 12, "trainee_months": 10, "leave_note": ""},
    {"emp_code": "2006063", "name": "陈颖",   "title": "主治医师",   "teach_years": 9,  "role_label": "教学骨干(全权限)",   "system_role": "director",  "is_teaching_group": 1, "is_mentor": 1, "active_months": 12, "trainee_months": 11, "leave_note": ""},
    {"emp_code": "2004820", "name": "李力",   "title": "副主任医师", "teach_years": 11, "role_label": "技能导师(全权限)",   "system_role": "director",  "is_teaching_group": 1, "is_mentor": 1, "active_months": 12, "trainee_months": 12, "leave_note": ""},
    {"emp_code": "2007112", "name": "黄晓敏", "title": "副主任医师", "teach_years": 9,  "role_label": "带教老师",           "system_role": "teacher",   "is_teaching_group": 0, "is_mentor": 1, "active_months": 12, "trainee_months": 10, "leave_note": ""},
    {"emp_code": "1991427", "name": "林峥",   "title": "副主任医师", "teach_years": 8,  "role_label": "带教老师",           "system_role": "teacher",   "is_teaching_group": 0, "is_mentor": 1, "active_months": 12, "trainee_months": 8,  "leave_note": ""},
    {"emp_code": "1998665", "name": "刘中砥", "title": "副主任医师", "teach_years": 6,  "role_label": "带教老师",           "system_role": "teacher",   "is_teaching_group": 0, "is_mentor": 0, "active_months": 12, "trainee_months": 8,  "leave_note": ""},
    {"emp_code": "2004867", "name": "吴柳青", "title": "副主任医师", "teach_years": 6,  "role_label": "带教老师",           "system_role": "teacher",   "is_teaching_group": 0, "is_mentor": 0, "active_months": 12, "trainee_months": 7,  "leave_note": ""},
    {"emp_code": "2004873", "name": "宋舒舒", "title": "主治医师",   "teach_years": 5,  "role_label": "带教老师",           "system_role": "teacher",   "is_teaching_group": 0, "is_mentor": 0, "active_months": 12, "trainee_months": 7,  "leave_note": ""},
    {"emp_code": "2005963", "name": "朱承武", "title": "主治医师",   "teach_years": 5,  "role_label": "带教老师",           "system_role": "teacher",   "is_teaching_group": 0, "is_mentor": 0, "active_months": 12, "trainee_months": 6,  "leave_note": ""},
    {"emp_code": "2011437", "name": "任晓听", "title": "副主任医师", "teach_years": 4,  "role_label": "带教老师",           "system_role": "teacher",   "is_teaching_group": 0, "is_mentor": 0, "active_months": 12, "trainee_months": 5,  "leave_note": ""},
    {"emp_code": "2012541", "name": "吴昭君", "title": "主治医师",   "teach_years": 4,  "role_label": "新增带教(2026)",     "system_role": "teacher",   "is_teaching_group": 0, "is_mentor": 0, "active_months": 9,  "trainee_months": 6,  "leave_note": "2026年4月起在岗(9个月)"},
    {"emp_code": "2019222", "name": "李俊杰", "title": "主治医师",   "teach_years": 3,  "role_label": "新增带教(2026)",     "system_role": "teacher",   "is_teaching_group": 0, "is_mentor": 0, "active_months": 5,  "trainee_months": 3,  "leave_note": "外派进修7个月，实际在岗5个月"},
]


def seed_database(conn: sqlite3.Connection, include_demo_data: bool = True) -> dict[str, Any]:
    existing_cycle = conn.execute("SELECT id FROM evaluation_cycles WHERE year = 2026").fetchone()
    ts = now_iso()
    if existing_cycle:
        return {"seeded": False, "cycle_id": int(existing_cycle["id"])}

    cur = conn.execute(
        """
        INSERT INTO evaluation_cycles (year, name, status, rule_config_json, created_at)
        VALUES (?, ?, 'active', ?, ?)
        """,
        (2026, "2026年度麻醉专业基地师资年度评价", json.dumps(DEFAULT_RULE_CONFIG, ensure_ascii=False), ts),
    )
    cycle_id = int(cur.lastrowid)

    id_by_name: dict[str, int] = {}
    code_by_name: dict[str, str] = {}
    default_pw_hash = hash_password(DEFAULT_INIT_PASSWORD)
    for f in FACULTY_16:
        c = conn.execute(
            """
            INSERT INTO faculty_roster (
                emp_code, name, title, teach_years, role_label, system_role, is_teaching_group,
                is_mentor, active_months, leave_note, trainee_months, status, password_hash, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
            """,
            (
                f["emp_code"], f["name"], f["title"], f["teach_years"], f["role_label"],
                f["system_role"], f["is_teaching_group"], f["is_mentor"], f["active_months"],
                f["leave_note"], f["trainee_months"], default_pw_hash, ts, ts,
            ),
        )
        id_by_name[f["name"]] = int(c.lastrowid)
        code_by_name[f["name"]] = f["emp_code"]

    if not include_demo_data:
        return {"seeded": True, "cycle_id": cycle_id, "demo_data": False}

    # 1. Seed Table A (规培学员匿名评价 40%): 3-4 valid evals per faculty; 李俊杰 has n=2 (<3) to demo 数据不足 rule
    table_a_profiles: dict[str, list[tuple[float, float, float, float, str]]] = {
        "徐时好": [(24, 24, 24, 24, "查房分层提问非常清晰，临床思路收获极大。"), (24, 24, 23, 24, "出科前一对一反馈很细致。"), (24, 23, 24, 23, "")],
        "李宇":   [(24, 24, 24, 23, "危重症麻醉讲解透彻，示范规范。"), (24, 24, 23, 23, ""), (23, 24, 24, 23, "")],
        "陈颖":   [(24, 24, 23, 24, "TEE与心功能评估讲得很实用。"), (23, 24, 24, 23, ""), (24, 23, 23, 23, "")],
        "李力":   [(23, 24, 24, 23, "技能实操和模拟演练给学员主操机会多。"), (23, 23, 24, 23, ""), (23, 23, 23, 22, "")],
        "王静":   [(23, 23, 23, 23, "产科麻醉教学规范，时间安排合理。"), (23, 23, 22, 23, ""), (22, 23, 23, 22, "")],
        "林立":   [(22, 23, 22, 23, "超声引导穿刺讲解细致。"), (22, 22, 22, 22, ""), (22, 22, 23, 21, "")],
        "黄晓敏": [(22, 22, 22, 23, "出科考点评切中要点。"), (22, 22, 22, 22, ""), (21, 22, 22, 22, "")],
        "韩晓东": [(22, 22, 21, 22, "小儿麻醉细节把关严格。"), (21, 22, 21, 21, ""), (21, 21, 21, 22, "")],
        "吴昭君": [(22, 21, 22, 21, "青年老师耐心细致，愿意手把手带教。"), (21, 21, 21, 21, ""), (21, 21, 21, 20, "")],
        "林峥":   [(21, 21, 21, 21, ""), (20, 21, 21, 20, ""), (21, 20, 20, 21, "")],
        "刘中砥": [(20, 20, 21, 20, ""), (20, 20, 20, 20, ""), (20, 20, 20, 19, "")],
        "吴柳青": [(20, 20, 19, 20, ""), (19, 20, 20, 19, ""), (20, 19, 19, 20, "")],
        "宋舒舒": [(19, 19, 19, 19, "建议增加术中病例原理启发提问。"), (19, 19, 18, 19, ""), (18, 19, 19, 18, "")],
        "朱承武": [(18, 18, 18, 18, "带教主动性可进一步提高。"), (18, 18, 18, 17, ""), (17, 18, 18, 18, "")],
        "任晓听": [(17, 17, 17, 17, "希望减少单向讲课，增加床旁实践互动。"), (17, 18, 16, 17, ""), (16, 17, 17, 16, "")],
        # 李俊杰 intentionally has only 2 valid evals (<3) -> triggers 数据不足 + 科室中位数替代
        "李俊杰": [(23, 22, 22, 22, "返岗后带教认真负责。"), (22, 22, 22, 21, "")],
    }
    seq = 1
    for name, entries in table_a_profiles.items():
        fid = id_by_name[name]
        for idx, (a1, a2, a3, a4, comm) in enumerate(entries):
            tot = a1 + a2 + a3 + a4
            m = f"2026-0{min(9, idx + 4)}"
            conn.execute(
                """
                INSERT INTO table_a_resident_evals (
                    cycle_id, faculty_id, rater_code, rotation_month,
                    attitude_score, content_score, method_score, effect_score,
                    total_score, is_valid, invalid_reason, comments, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, '', ?, ?)
                """,
                (cycle_id, fid, f"X2026-{seq:03d}", m, a1, a2, a3, a4, tot, comm, ts),
            )
            seq += 1

    # 2. Seed Table B (教师自评 5% + 同行互评 15%: 投入30 + 能力40 + 教研协作20 + 师德10 = 100)
    # Also includes 林峥 giving identical 96 to 3 peers to demo low-variance Z-score alert!
    tb_profiles: dict[str, tuple[tuple[float, float, float, float], list[tuple[str, float, float, float, float]]]] = {
        "徐时好": ((28, 38, 19, 10), [("李宇", 28, 38, 19, 10), ("陈颖", 28, 37, 18, 10)]),
        "李宇":   ((28, 37, 18, 10), [("徐时好", 28, 37, 19, 10), ("陈颖", 27, 37, 18, 10)]),
        "陈颖":   ((27, 37, 18, 10), [("李宇", 28, 37, 18, 10), ("韩晓东", 27, 36, 18, 10)]),
        "李力":   ((27, 37, 18, 9),  [("徐时好", 27, 37, 18, 9), ("陈颖", 27, 36, 18, 9)]),
        "王静":   ((27, 36, 18, 9),  [("李宇", 26, 36, 18, 9), ("韩晓东", 27, 35, 18, 9)]),
        "林立":   ((26, 35, 18, 9),  [("徐时好", 26, 35, 17, 9), ("陈颖", 26, 35, 18, 9)]),
        "黄晓敏": ((26, 35, 17, 9),  [("李宇", 26, 35, 17, 9), ("陈颖", 26, 34, 17, 9)]),
        "韩晓东": ((26, 34, 17, 9),  [("李宇", 25, 34, 17, 9), ("陈颖", 25, 34, 17, 9)]),
        "吴昭君": ((25, 34, 17, 9),  [("陈颖", 25, 34, 17, 9), ("韩晓东", 25, 33, 17, 9)]),
        "林峥":   ((25, 33, 16, 9),  [("韩晓东", 24, 33, 16, 9), ("陈颖", 24, 32, 16, 9)]),
        "刘中砥": ((24, 32, 16, 8),  [("韩晓东", 24, 32, 16, 8), ("陈颖", 23, 32, 16, 8)]),
        "吴柳青": ((24, 32, 16, 8),  [("韩晓东", 23, 31, 16, 8), ("陈颖", 23, 31, 16, 8)]),
        "宋舒舒": ((23, 31, 15, 8),  [("韩晓东", 22, 30, 15, 8), ("陈颖", 22, 30, 15, 8)]),
        "朱承武": ((22, 30, 15, 8),  [("韩晓东", 21, 28, 14, 8), ("陈颖", 21, 29, 15, 7)]),
        "任晓听": ((26, 34, 16, 8),  [("韩晓东", 20, 27, 14, 7), ("陈颖", 20, 28, 14, 7)]),
        "李俊杰": ((25, 33, 16, 9),  [("韩晓东", 25, 33, 16, 9), ("陈颖", 25, 33, 16, 9)]),
    }
    for name, (self_t, peers_list) in tb_profiles.items():
        fid = id_by_name[name]
        s_tot = sum(self_t)
        conn.execute(
            """
            INSERT INTO table_b_peer_self_evals (
                cycle_id, faculty_id, eval_type, evaluator_id, evaluator_code,
                investment_score, ability_score, research_collab_score, ethics_score,
                total_score, is_valid, comments, created_at
            ) VALUES (?, ?, 'self', ?, ?, ?, ?, ?, ?, ?, 1, '年度教师自评', ?)
            """,
            (cycle_id, fid, fid, code_by_name[name], *self_t, s_tot, ts),
        )
        for ev_name, i1, i2, i3, i4 in peers_list:
            p_tot = i1 + i2 + i3 + i4
            conn.execute(
                """
                INSERT INTO table_b_peer_self_evals (
                    cycle_id, faculty_id, eval_type, evaluator_id, evaluator_code,
                    investment_score, ability_score, research_collab_score, ethics_score,
                    total_score, is_valid, comments, created_at
                ) VALUES (?, ?, 'peer', ?, ?, ?, ?, ?, ?, ?, 1, '同行匿名互评', ?)
                """,
                (cycle_id, fid, id_by_name[ev_name], code_by_name[ev_name], i1, i2, i3, i4, p_tot, ts),
            )
    # Add 3 identical peer ratings by 林峥 to show low-variance Z-score warning
    for tgt_name in ("李宇", "徐时好", "陈颖"):
        conn.execute(
            """
            INSERT INTO table_b_peer_self_evals (
                cycle_id, faculty_id, eval_type, evaluator_id, evaluator_code,
                investment_score, ability_score, research_collab_score, ethics_score,
                total_score, is_valid, comments, created_at
            ) VALUES (?, ?, 'peer', ?, ?, 29, 38, 19, 10, 96, 1, '全高分示例', ?)
            """,
            (cycle_id, id_by_name[tgt_name], id_by_name["林峥"], code_by_name["林峥"], ts),
        )

    # 3. Seed Table C (教管评分 40%: 意识师德15 + 活动25 + 规范25 + 会议10 + 督导能力15 + 教研10 + 加分≤10, 封顶100)
    # 王静 is seeded as 'pending_cross_review' to demonstrate live recusal protection!
    tc_profiles: dict[str, tuple[float, float, float, float, float, float, float, int, str, str]] = {
        "徐时好": (14.5, 24, 24, 10, 14.5, 9,  5, 0, "Q2/Q3现场督导均≥93分，市级教学课题PI", "approved"),
        "李宇":   (14.5, 24, 24, 10, 14,   9,  5, 0, "省级住培评估重要指导师资，全年督导示范", "approved"),
        "陈颖":   (14,   24, 23, 10, 14,   9,  3, 0, "发表一作核心教学论文，TEE技能带教优秀", "approved"),
        "李力":   (14,   23, 23, 10, 14,   8,  4, 0, "院级技能竞赛一等奖，危机模拟带教突出", "approved"),
        "王静":   (14,   23, 23, 10, 13.5, 9,  3, 0, "产科查房督导良好，省级师资培训合格(待交叉复核)", "pending_cross_review"),
        "林立":   (13.5, 22, 23, 10, 13,   8,  0, 0, "超声穿刺带教规范，台账完整", "approved"),
        "黄晓敏": (13.5, 22, 22, 10, 13,   8,  2, 0, "统筹全年出科考，院级题库课题", "approved"),
        "韩晓东": (13,   22, 21, 9,  13,   8,  0, 0, "小儿急诊麻醉查房督导良好，会议急诊豁免1次", "approved"),
        "吴昭君": (13,   22, 22, 9,  13,   7,  3, 0, "青年教师微课获奖，在岗9月折算达标", "approved"),
        "林峥":   (12.5, 21, 21, 9,  12.5, 7,  0, 0, "常规带教与查房达标", "approved"),
        "刘中砥": (12,   20, 20, 9,  12,   7,  0, 0, "常规教学活动与出科审核按期完成", "approved"),
        "吴柳青": (12,   20, 20, 8,  12,   6,  0, 0, "日间手术带教达标", "approved"),
        "宋舒舒": (11,   19, 19, 8,  11,   6,  0, 0, "教学规范达标，需提升启发互动", "approved"),
        "朱承武": (10.5, 18, 18, 7,  10.5, 6,  0, 0, "缺教学会议1次，活动次数偏少", "approved"),
        "任晓听": (10,   16, 16, 6,  9,    6,  0, 0, "Q2查房做成小讲课触发附件8扣分，审核滞后，已安排改善辅导", "approved"),
        "李俊杰": (13,   21, 21, 9,  12.5, 7,  0, 0, "返岗后查房准备充分(在岗5个月非完整周期)", "approved"),
    }
    for name, (c1, c2, c3, c4, c5, c6, bon, veto, ev_note, st) in tc_profiles.items():
        base = round(c1 + c2 + c3 + c4 + c5 + c6, 1)
        tot = round(min(100.0, base + bon), 1)
        conn.execute(
            """
            INSERT INTO table_c_mgmt_evals (
                cycle_id, faculty_id, ethics_awareness, teaching_activity, teaching_norm,
                meeting_coop, supervision_cap, research_dev, base_score, bonus_score,
                mgmt_total, veto_flag, evidence_note, review_status, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (cycle_id, id_by_name[name], c1, c2, c3, c4, c5, c6, base, bon, tot, veto, ev_note, st, ts),
        )

    # 4. Seed supporting verified activities & Attachment 8 supervisions
    rates = DEFAULT_RULE_CONFIG["monthly_allowance_cny"]
    for name, atype, topic in [
        ("徐时好", "教学查房", "老年衰弱患者ERAS分层查房"),
        ("徐时好", "技能培训", "超声引导神经阻滞规范"),
        ("李宇",   "教学查房", "困难气道围术期分层管理"),
        ("陈颖",   "教学查房", "心功能不全非心脏手术评估"),
        ("李力",   "情景模拟", "CICO环甲膜穿刺急救演练"),
        ("吴昭君", "教学查房", "腹腔镜气腹呼吸力学查房"),
    ]:
        conn.execute(
            """
            INSERT INTO dim1_activities (
                cycle_id, faculty_id, activity_date, month_key, activity_type, topic,
                gate_scheduled, gate_qr_checkin, attendee_count, duration_min,
                gate_duration, gate_artifacts, allowance_cny, created_by, created_at
            ) VALUES (?, ?, '2026-09-15', '2026-09', ?, ?, 1, 1, 6, 50, 1, 1, ?, 'DEMO_SEED', ?)
            """,
            (cycle_id, id_by_name[name], atype, topic, rates[atype], ts),
        )

    for tgt, ev, scores, lect, rem, comm in [
        ("徐时好", "李宇",   (19, 46, 15, 13), 0, 0, "分层提问清晰，示范性强。"),
        ("陈颖",   "李宇",   (19, 46, 15, 13), 0, 0, "结合最新指南，互动充分。"),
        ("任晓听", "陈颖",   (14, 38, 14, 10), 1, 0, "做成知识性小讲课，触发《附件8》技能项0分。"),
        ("任晓听", "徐时好", (17, 42, 13, 12), 0, 1, "改善性跟踪辅导：互动明显改善（脱钩不重复扣分）。"),
    ]:
        raw = compute_supervision_raw_score(
            {"rubric_type": "attachment8_round", "prep_score": scores[0], "impl_score": scores[1], "skill_score": scores[2], "impression_score": scores[3], "turned_into_lecture": lect}
        )
        conn.execute(
            """
            INSERT INTO dim2_supervisions (
                cycle_id, faculty_id, evaluator_id, eval_date, quarter, rubric_type,
                prep_score, impl_score, skill_score, impression_score, turned_into_lecture,
                raw_score, is_remedial_followup, comments, created_at
            ) VALUES (?, ?, ?, '2026-09-18', 'Q3', 'attachment8_round', ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (cycle_id, id_by_name[tgt], id_by_name[ev], *scores, lect, raw, rem, comm, ts),
        )

    return {"seeded": True, "cycle_id": cycle_id, "demo_data": True}


def clear_demo_records_keep_roster(conn: sqlite3.Connection, cycle_id: int) -> None:
    for tbl in (
        "table_a_resident_evals",
        "table_b_peer_self_evals",
        "table_c_mgmt_evals",
        "dim1_activities",
        "dim2_supervisions",
        "appeals",
    ):
        conn.execute(f"DELETE FROM {tbl} WHERE cycle_id = ?", (cycle_id,))
