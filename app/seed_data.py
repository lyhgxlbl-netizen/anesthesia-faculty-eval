"""Seed 16 active anesthesiology faculty (including 吴昭君 & 李俊杰) and rich demo dataset."""
from __future__ import annotations

import json
import sqlite3
from typing import Any

from app.database import DEFAULT_RULE_CONFIG, now_iso
from app.scoring_engine import (
    compute_bonus_points,
    compute_peer_bars_raw_score,
    compute_supervision_raw_score,
)

# Authoritative 16 active faculty roster (14 from Table 3 + 吴昭君 & 李俊杰)
FACULTY_16: list[dict[str, Any]] = [
    {"emp_code": "MZ001", "name": "李宇",   "title": "主任医师",   "role_label": "基地主任(教管组长)", "system_role": "director",   "is_teaching_group": 1, "is_mentor": 1, "active_months": 12, "trainee_months": 10, "leave_note": ""},
    {"emp_code": "MZ002", "name": "徐时好", "title": "主任医师",   "role_label": "教学主任(教管)",     "system_role": "director",   "is_teaching_group": 1, "is_mentor": 1, "active_months": 12, "trainee_months": 11, "leave_note": ""},
    {"emp_code": "MZ003", "name": "王静",   "title": "副主任医师", "role_label": "教学秘书B(师资评价)","system_role": "secretary",  "is_teaching_group": 1, "is_mentor": 1, "active_months": 12, "trainee_months": 9,  "leave_note": ""},
    {"emp_code": "MZ004", "name": "林立",   "title": "副主任医师", "role_label": "教学秘书A(师资绩效)","system_role": "secretary",  "is_teaching_group": 1, "is_mentor": 1, "active_months": 12, "trainee_months": 10, "leave_note": ""},
    {"emp_code": "MZ005", "name": "黄晓敏", "title": "副主任医师", "role_label": "教学骨干(出科/年考)","system_role": "supervisor", "is_teaching_group": 1, "is_mentor": 1, "active_months": 12, "trainee_months": 10, "leave_note": ""},
    {"emp_code": "MZ006", "name": "李力",   "title": "副主任医师", "role_label": "技能导师(教管)",     "system_role": "supervisor", "is_teaching_group": 1, "is_mentor": 1, "active_months": 12, "trainee_months": 12, "leave_note": ""},
    {"emp_code": "MZ007", "name": "陈颖",   "title": "副主任医师", "role_label": "教学骨干(督导)",     "system_role": "supervisor", "is_teaching_group": 0, "is_mentor": 1, "active_months": 12, "trainee_months": 11, "leave_note": ""},
    {"emp_code": "MZ008", "name": "韩晓东", "title": "主任医师",   "role_label": "高级带教/督导",      "system_role": "supervisor", "is_teaching_group": 0, "is_mentor": 1, "active_months": 12, "trainee_months": 9,  "leave_note": ""},
    {"emp_code": "MZ009", "name": "林峥",   "title": "副主任医师", "role_label": "带教老师",           "system_role": "teacher",    "is_teaching_group": 0, "is_mentor": 1, "active_months": 12, "trainee_months": 8,  "leave_note": ""},
    {"emp_code": "MZ010", "name": "刘中砥", "title": "主治医师",   "role_label": "带教老师",           "system_role": "teacher",    "is_teaching_group": 0, "is_mentor": 0, "active_months": 12, "trainee_months": 8,  "leave_note": ""},
    {"emp_code": "MZ011", "name": "吴柳青", "title": "主治医师",   "role_label": "带教老师",           "system_role": "teacher",    "is_teaching_group": 0, "is_mentor": 0, "active_months": 12, "trainee_months": 7,  "leave_note": ""},
    {"emp_code": "MZ012", "name": "宋舒舒", "title": "主治医师",   "role_label": "带教老师",           "system_role": "teacher",    "is_teaching_group": 0, "is_mentor": 0, "active_months": 12, "trainee_months": 7,  "leave_note": ""},
    {"emp_code": "MZ013", "name": "朱承武", "title": "主治医师",   "role_label": "带教老师",           "system_role": "teacher",    "is_teaching_group": 0, "is_mentor": 0, "active_months": 12, "trainee_months": 6,  "leave_note": ""},
    {"emp_code": "MZ014", "name": "任晓听", "title": "主治医师",   "role_label": "带教老师",           "system_role": "teacher",    "is_teaching_group": 0, "is_mentor": 0, "active_months": 12, "trainee_months": 5,  "leave_note": ""},
    {"emp_code": "MZ015", "name": "吴昭君", "title": "主治医师",   "role_label": "新增带教(2026)",     "system_role": "teacher",    "is_teaching_group": 0, "is_mentor": 0, "active_months": 9,  "trainee_months": 6,  "leave_note": "2026年4月起纳入在岗带教(9个月)"},
    {"emp_code": "MZ016", "name": "李俊杰", "title": "主治医师",   "role_label": "新增带教(2026)",     "system_role": "teacher",    "is_teaching_group": 0, "is_mentor": 0, "active_months": 5,  "leave_note": "外派进修7个月，实际在岗5个月(<6个月保底)", "trainee_months": 3},
]


def seed_database(conn: sqlite3.Connection, include_demo_data: bool = True) -> dict[str, Any]:
    """Ensure 2026 cycle and 16 faculty exist; optionally populate comprehensive demo dataset."""
    existing_cycle = conn.execute("SELECT id FROM evaluation_cycles WHERE year = 2026").fetchone()
    ts = now_iso()
    if existing_cycle:
        return {"seeded": False, "cycle_id": int(existing_cycle["id"])}

    cur = conn.execute(
        """
        INSERT INTO evaluation_cycles (year, name, status, rule_config_json, created_at)
        VALUES (?, ?, 'active', ?, ?)
        """,
        (2026, "2026年度麻醉专业基地师资客观评价", json.dumps(DEFAULT_RULE_CONFIG, ensure_ascii=False), ts),
    )
    cycle_id = int(cur.lastrowid)

    id_by_name: dict[str, int] = {}
    for f in FACULTY_16:
        c = conn.execute(
            """
            INSERT INTO faculty_roster (
                emp_code, name, title, role_label, system_role, is_teaching_group,
                is_mentor, active_months, leave_note, trainee_months, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
            """,
            (
                f["emp_code"], f["name"], f["title"], f["role_label"], f["system_role"],
                f["is_teaching_group"], f["is_mentor"], f["active_months"], f["leave_note"],
                f["trainee_months"], ts, ts,
            ),
        )
        id_by_name[f["name"]] = int(c.lastrowid)

    if not include_demo_data:
        return {"seeded": True, "cycle_id": cycle_id, "demo_data": False}

    rates = DEFAULT_RULE_CONFIG["monthly_allowance_cny"]

    # 1. Seed Dim 1 Activities (demonstrating 4-gate check, excess -> monthly allowance, partial-year proration)
    act_plans = {
        "李宇":   [("2026-02-18", "教学查房", "困难气道围术期分层管理"), ("2026-05-12", "病例讨论", "重度肺高压麻醉策略"), ("2026-08-20", "小讲课", "围术期危机资源管理CRM"), ("2026-10-15", "情景模拟", "恶性高热急救演练")],
        "徐时好": [("2026-01-22", "教学查房", "老年衰弱患者ERAS麻醉"), ("2026-04-10", "技能培训", "超声引导神经阻滞规范"), ("2026-07-09", "病例讨论", "围术期大出血输血策略"), ("2026-09-18", "小讲课", "循证麻醉决策框架"), ("2026-11-05", "教学查房", "肝肾功能不全麻醉管理")],
        "王静":   [("2026-02-26", "教学查房", "产科急危重症麻醉评估"), ("2026-05-20", "小讲课", "麻醉深度监测与脑保护"), ("2026-08-11", "病例讨论", "术后谵妄多学科干预"), ("2026-10-22", "小讲课", "临床教学查房规范解析")],
        "林立":   [("2026-03-04", "教学查房", "嗜铬细胞瘤围术期血流动力学"), ("2026-06-14", "技能培训", "中心静脉穿刺超声实操"), ("2026-09-09", "病例讨论", "支气管痉挛术中处置")],
        "黄晓敏": [("2026-02-11", "教学查房", "胸科单肺通气低氧血症"), ("2026-05-28", "病例讨论", "术中过敏性休克鉴别"), ("2026-09-02", "技能培训", "纤支镜清醒插管带教")],
        "李力":   [("2026-03-19", "教学查房", "脊柱手术神经电生理监测"), ("2026-06-05", "情景模拟", "CICO环甲膜穿刺演练"), ("2026-08-27", "技能培训", "动脉穿刺与血流动力学"), ("2026-11-12", "情景模拟", "局麻药中毒脂质体抢救")],
        "陈颖":   [("2026-02-15", "教学查房", "心功能不全非心脏手术评估"), ("2026-05-09", "病例讨论", "围术期心律失常处理"), ("2026-08-19", "技能培训", "TEE基础切面床旁示教"), ("2026-10-28", "小讲课", "围术期液体治疗目标导向")],
        "韩晓东": [("2026-03-10", "教学查房", "小儿急诊饱胃麻醉管理"), ("2026-06-18", "病例讨论", "术后残余肌松监测"), ("2026-09-21", "小讲课", "气道超声床旁应用")],
        "林峥":   [("2026-03-25", "教学查房", "合并哮喘患者麻醉诱导"), ("2026-07-15", "小讲课", "镇痛药物多模式配伍"), ("2026-10-10", "病例讨论", "术中低体温防控")],
        "刘中砥": [("2026-04-08", "教学查房", "肥胖患者通气与拔管策略"), ("2026-07-22", "小讲课", "椎管内麻醉并发症防控"), ("2026-10-16", "小讲课", "PACU常见呼吸事件处理")],
        "吴柳青": [("2026-03-12", "教学查房", "日间手术快通道麻醉"), ("2026-06-29", "小讲课", "PONV风险分层与预防"), ("2026-09-14", "病例讨论", "术中知晓风险排查")],
        "宋舒舒": [("2026-04-17", "教学查房", "高血压急症围术期控压"), ("2026-08-03", "小讲课", "抗凝患者椎管内麻醉时机"), ("2026-11-02", "小讲课", "围术期血糖精细管理")],
        "朱承武": [("2026-05-15", "教学查房", "创伤失血休克麻醉复苏"), ("2026-09-25", "小讲课", "术中血气分析快速解读")],
        "任晓听": [("2026-06-11", "小讲课", "常规全麻诱导药物配伍"), ("2026-10-08", "病例讨论", "术后苏醒延迟鉴别")],
        "吴昭君": [("2026-05-22", "教学查房", "腹腔镜气腹呼吸力学变化"), ("2026-08-14", "小讲课", "术前访视与气道分级"), ("2026-10-25", "病例讨论", "术中一过性低血压分析")],
        "李俊杰": [("2026-09-10", "教学查房", "神经外科颅内压调控"), ("2026-11-08", "小讲课", "术中保温与复苏核查")],
    }
    for name, items in act_plans.items():
        fid = id_by_name[name]
        for dt, atype, topic in items:
            dur = 35 if atype == "小讲课" else 50
            conn.execute(
                """
                INSERT INTO dim1_activities (
                    cycle_id, faculty_id, activity_date, month_key, activity_type, topic,
                    gate_scheduled, gate_qr_checkin, attendee_count, duration_min,
                    gate_duration, gate_artifacts, is_emergency_excused, excuse_note,
                    allowance_cny, created_by, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, 6, ?, 1, 1, 0, '', ?, 'DEMO_SEED', ?)
                """,
                (cycle_id, fid, dt, dt[:7], atype, topic, dur, rates[atype], ts),
            )
    # Add 1 failed-gate activity for 任晓听 (missing artifacts + too short) to demonstrate 4-gate anti-gaming
    conn.execute(
        """
        INSERT INTO dim1_activities (
            cycle_id, faculty_id, activity_date, month_key, activity_type, topic,
            gate_scheduled, gate_qr_checkin, attendee_count, duration_min,
            gate_duration, gate_artifacts, is_emergency_excused, excuse_note,
            allowance_cny, created_by, created_at
        ) VALUES (?, ?, '2026-08-29', '2026-08', '小讲课', '晨间临时简短分享(未上传教案)',
                  1, 1, 2, 12, 0, 0, 0, '', 160, 'DEMO_SEED', ?)
        """,
        (cycle_id, id_by_name["任晓听"], ts),
    )

    # 2. Seed Dim 1 Meetings (4 quarterly meetings; clinical emergency excuses included)
    q_dates = [("Q1", "2026-03-21", "第一季度基地教学工作会"), ("Q2", "2026-05-31", "第二季度质控与整改会"), ("Q3", "2026-08-28", "第三季度师资评价研讨会"), ("Q4", "2026-11-20", "第四季度年度复盘会")]
    for name, fid in id_by_name.items():
        for q, dt, title in q_dates:
            if name == "李俊杰" and q in {"Q1", "Q2"}:
                continue
            if name == "吴昭君" and q == "Q1":
                continue
            status = "on_time"
            note = ""
            if name == "韩晓东" and q == "Q2":
                status, note = "excused_clinical", "急诊大出血抢救在台(值班主任确认)"
            elif name == "林峥" and q == "Q3":
                status, note = "late_within_10", "手术交接延迟6分钟(宽限内)"
            elif name == "朱承武" and q == "Q3":
                status = "absent"
            elif name == "任晓听" and q in {"Q2", "Q4"}:
                status = "absent"
            conn.execute(
                """
                INSERT INTO dim1_meetings (cycle_id, faculty_id, meeting_date, quarter, meeting_title, status, excuse_note, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (cycle_id, fid, dt, q, title, status, note, ts),
            )

    # 3. Seed Dim 1 Audits (T+7 timely rates + ledger completeness; 任晓听 triggers <80% zero rule; 李俊杰 N=0 in Q3)
    audit_profiles = {
        "李宇":   (10, 10, 10, 98.0, 0),
        "徐时好": (11, 11, 11, 99.0, 0),
        "王静":   (9,  9,  9,  97.0, 0),
        "林立":   (10, 10, 10, 96.0, 0),
        "黄晓敏": (10, 10, 10, 97.0, 0),
        "李力":   (12, 12, 11, 96.0, 0),
        "陈颖":   (11, 11, 11, 98.0, 0),
        "韩晓东": (9,  9,  8,  94.0, 0),
        "林峥":   (8,  8,  7,  92.0, 0),
        "刘中砥": (8,  7,  8,  91.0, 0),
        "吴柳青": (7,  7,  6,  90.0, 0),
        "宋舒舒": (7,  6,  7,  88.0, 0),
        "朱承武": (6,  5,  5,  84.0, 0),
        "任晓听": (5,  3,  4,  76.0, 1),  # 70% < 80% -> zeroed!
        "吴昭君": (6,  6,  6,  95.0, 0),
        "李俊杰": (0,  0,  0,  94.0, 0),  # N=0 exempt!
    }
    for name, (tr, tm, ex, lc, md) in audit_profiles.items():
        conn.execute(
            """
            INSERT INTO dim1_audits (
                cycle_id, faculty_id, month_key, quarter, assigned_trainees,
                timely_t7_count, exit_eval_submitted, ledger_complete_rate, minor_defect_count, note, created_at
            ) VALUES (?, ?, '2026-10', 'Q4', ?, ?, ?, ?, ?, '演示年度汇总台账', ?)
            """,
            (cycle_id, id_by_name[name], tr, tm, ex, lc, md, ts),
        )

    # 4. Seed Dim 2 Supervisions (Lenient rater vs Strict rater to demonstrate Z-score calibration + 1 decoupled remedial)
    # Evaluators: 李宇(strict, 78-91), 徐时好(moderate, 82-94), 韩晓东(lenient, 91-99), 陈颖(moderate, 80-93)
    sup_entries = [
        # (target, evaluator, quarter, rubric, scores_tuple, turned_lecture, remedial, comment)
        ("徐时好", "李宇",   "Q2", "attachment8_round", (19, 46, 15, 13), 0, 0, "分层提问清晰，引导规一至规三循序渐进，示范性强。"),
        ("徐时好", "韩晓东", "Q3", "attachment8_round", (20, 49, 16, 14), 0, 0, "床旁示教规范，临床决策条理清楚。"),
        ("陈颖",   "李宇",   "Q2", "attachment8_round", (19, 46, 15, 13), 0, 0, "心功能评估结合最新指南，互动充分。"),
        ("陈颖",   "徐时好", "Q3", "skill_412",         (1, 1, 1, 1.8),   0, 0, "TEE床旁带教注重安全与无菌纠偏，反馈具体可执行。"),
        ("李宇",   "徐时好", "Q2", "attachment8_round", (19, 46, 15, 13), 0, 0, "气道查房紧扣临床病例，启发式追问到位。"),
        ("李宇",   "陈颖",   "Q4", "attachment8_round", (19, 45, 15, 13), 0, 0, "危机预案讲解透彻，注重人文沟通。"),
        ("王静",   "李宇",   "Q2", "attachment8_round", (18, 44, 14, 12), 0, 0, "产科查房准备扎实，可进一步压缩铺垫留足学员讨论。"),
        ("王静",   "韩晓东", "Q3", "attachment8_round", (19, 48, 15, 14), 0, 0, "台账规范，查房节奏稳健。"),
        ("林立",   "徐时好", "Q2", "attachment8_round", (18, 44, 14, 12), 0, 0, "血流动力学机制剖析清晰。"),
        ("林立",   "陈颖",   "Q3", "skill_412",         (1, 1, 0.9, 1.7), 0, 0, "超声穿刺示范标准，操作后复盘细致。"),
        ("黄晓敏", "李宇",   "Q2", "attachment8_round", (18, 44, 14, 13), 0, 0, "胸科通气策略讲解到位，学员参与度高。"),
        ("黄晓敏", "陈颖",   "Q3", "attachment8_round", (18, 45, 14, 12), 0, 0, "注重临床思维追问。"),
        ("李力",   "徐时好", "Q2", "skill_412",         (1, 1, 1, 1.9),   0, 0, "危机模拟带教示范一致，学员主操机会充分。"),
        ("李力",   "韩晓东", "Q3", "attachment8_round", (20, 48, 15, 14), 0, 0, "实操纠偏精准，安全边界强调到位。"),
        ("韩晓东", "李宇",   "Q2", "attachment8_round", (17, 43, 14, 12), 0, 0, "小儿麻醉要点突出，建议加强分级目标呈现。"),
        ("林峥",   "徐时好", "Q2", "attachment8_round", (17, 42, 13, 12), 0, 0, "哮喘管理规范，互动频次可再提升。"),
        ("刘中砥", "陈颖",   "Q2", "attachment8_round", (17, 41, 13, 12), 0, 0, "病例分析较清晰，建议增加文献溯源。"),
        ("吴柳青", "韩晓东", "Q3", "attachment8_round", (18, 46, 15, 13), 0, 0, "日间麻醉流程熟练，教学姿态良好。"),
        ("宋舒舒", "李宇",   "Q3", "attachment8_round", (16, 40, 12, 11), 0, 0, "教学基本规范，但启发式提问偏少。"),
        ("朱承武", "徐时好", "Q3", "attachment8_round", (15, 39, 12, 11), 0, 0, "重点不够聚焦，建议按附件8提前设计分层问题。"),
        ("任晓听", "陈颖",   "Q2", "attachment8_round", (14, 38, 14, 10), 1, 0, "偏重单向知识灌输，做成小讲课模式，触发附件8技能项0分扣减。"),
        ("任晓听", "徐时好", "Q3", "attachment8_round", (17, 42, 13, 12), 0, 1, "改善性跟踪辅导：已增加床旁病例互动，表现明显进步（按脱钩规则不重复计分）。"),
        ("吴昭君", "陈颖",   "Q3", "attachment8_round", (18, 43, 14, 12), 0, 0, "青年师资备课认真，板书与互动清晰。"),
        ("李俊杰", "韩晓东", "Q4", "attachment8_round", (18, 46, 15, 13), 0, 0, "返岗后查房准备充分，注重术前核查示范。"),
    ]
    for tgt, ev, q, rtype, sc, lect, rem, comm in sup_entries:
        rec: dict[str, Any] = {"rubric_type": rtype, "turned_into_lecture": lect}
        if rtype == "attachment8_round":
            rec.update({"prep_score": sc[0], "impl_score": sc[1], "skill_score": sc[2], "impression_score": sc[3]})
            p1, p2, p3, p4, s1, s2, s3, s4 = sc[0], sc[1], sc[2], sc[3], 0, 0, 0, 0
        else:
            rec.update({"skill_comm": sc[0], "skill_safety": sc[1], "skill_question": sc[2], "skill_feedback": sc[3]})
            p1, p2, p3, p4, s1, s2, s3, s4 = 0, 0, 0, 0, sc[0], sc[1], sc[2], sc[3]
        raw = compute_supervision_raw_score(rec)
        conn.execute(
            """
            INSERT INTO dim2_supervisions (
                cycle_id, faculty_id, evaluator_id, eval_date, quarter, rubric_type,
                prep_score, impl_score, skill_score, impression_score, turned_into_lecture,
                skill_comm, skill_safety, skill_question, skill_feedback,
                raw_score, is_remedial_followup, comments, review_status, created_at
            ) VALUES (?, ?, ?, '2026-09-15', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?)
            """,
            (
                cycle_id, id_by_name[tgt], id_by_name[ev], q, rtype,
                p1, p2, p3, p4, lect, s1, s2, s3, s4, raw, rem, comm, ts,
            ),
        )

    # 5. Seed Dim 2 Peer BARS (3 peer raters with >=3 ratings each; 1 low-variance rater to demonstrate SD=0 fallback)
    peer_entries = [
        # Evaluator 陈颖 (good spread)
        ("徐时好", "陈颖", "Q3", 5, 5, 5, 5),
        ("李宇",   "陈颖", "Q3", 5, 5, 5, 4),
        ("王静",   "陈颖", "Q3", 5, 4, 5, 4),
        ("林立",   "陈颖", "Q3", 4, 4, 5, 4),
        ("黄晓敏", "陈颖", "Q3", 4, 5, 4, 4),
        ("李力",   "陈颖", "Q3", 5, 4, 5, 5),
        ("韩晓东", "陈颖", "Q3", 4, 4, 4, 4),
        ("吴昭君", "陈颖", "Q3", 4, 4, 5, 4),
        # Evaluator 韩晓东 (good spread)
        ("陈颖",   "韩晓东", "Q3", 5, 5, 5, 5),
        ("林峥",   "韩晓东", "Q3", 4, 4, 4, 4),
        ("刘中砥", "韩晓东", "Q3", 4, 4, 4, 3),
        ("吴柳青", "韩晓东", "Q3", 4, 4, 4, 3),
        ("宋舒舒", "韩晓东", "Q3", 4, 3, 4, 3),
        ("朱承武", "韩晓东", "Q3", 3, 3, 4, 3),
        ("任晓听", "韩晓东", "Q3", 3, 3, 3, 3),
        ("李俊杰", "韩晓东", "Q4", 4, 4, 4, 4),
        # Evaluator 林峥 (all-5 identical scores -> triggers low-variance warning!)
        ("李宇",   "林峥", "Q4", 5, 5, 5, 5),
        ("徐时好", "林峥", "Q4", 5, 5, 5, 5),
        ("陈颖",   "林峥", "Q4", 5, 5, 5, 5),
    ]
    for tgt, ev, q, i1, i2, i3, i4 in peer_entries:
        raw = compute_peer_bars_raw_score(
            {"item_safety_modeling": i1, "item_case_guidance": i2, "item_teaching_discipline": i3, "item_feedback_quality": i4}
        )
        conn.execute(
            """
            INSERT INTO dim2_peer_bars (
                cycle_id, faculty_id, evaluator_id, quarter,
                item_safety_modeling, item_case_guidance, item_teaching_discipline, item_feedback_quality,
                raw_score, comments, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '科内同行匿名BARS行为锚定评议', ?)
            """,
            (cycle_id, id_by_name[tgt], id_by_name[ev], q, i1, i2, i3, i4, raw, ts),
        )

    # 6. Seed Dim 2 Self-Eval (0% weight PDCA mirror)
    self_samples = [
        ("徐时好", 95, 92, 95, "持续优化高年级住培临床决策启发式提问。"),
        ("陈颖",   96, 91, 95, "加强TEE床旁带教结构化复盘。"),
        ("任晓听", 88, 92, 80, "自评认为授课内容充实，需对照督导反馈改掉单向讲课习惯。"),  # Blind spot alert!
        ("吴昭君", 90, 86, 80, "新晋带教师资，持续向高年资老师观摩查房设计。"),
    ]
    for name, s1, s2, s3, note in self_samples:
        conn.execute(
            """
            INSERT INTO dim2_self_eval (cycle_id, faculty_id, quarter, self_dim1, self_dim2, self_dim3, reflection_note, created_at)
            VALUES (?, ?, 'Q3', ?, ?, ?, ?, ?)
            """,
            (cycle_id, id_by_name[name], s1, s2, s3, note, ts),
        )

    # 7. Seed Dim 3 Group SLA (max 50 pts for teaching group) + Open Public Tasks (25 pts each)
    for name in ("李宇", "徐时好", "王静", "林立", "黄晓敏", "李力"):
        fid = id_by_name[name]
        for q in ("Q1", "Q2", "Q3", "Q4"):
            conn.execute(
                """
                INSERT INTO dim3_group_sla (cycle_id, faculty_id, quarter, sla_points, overdue_directives, status, note, created_at)
                VALUES (?, ?, ?, 12.5, 0, 'approved', '教管季度常规排班/台账SLA核验达标(全年上限50分)', ?)
                """,
                (cycle_id, fid, q, ts),
            )

    task_seed = [
        # Teaching group members need 2 frontline tasks (50 pts) to top up 50+50=100
        ("李宇",   "现场督导评分", "完成多场年度查房督导并提交规范评分", "approved"),
        ("李宇",   "考官执考",     "担任年度业务水平OSCE主考官", "approved"),
        ("徐时好", "现场督导评分", "完成全科分层教学督导与改善辅导", "approved"),
        ("徐时好", "命题建库/SP案例", "牵头修订年度麻醉理论题库", "approved"),
        ("王静",   "入科教育/协同帮扶/改进提案", "完成新入培住培生入科制度宣教", "approved"),
        ("王静",   "考官执考",     "担任Q3出科考技能考官(待交叉复核演示)", "pending_cross_review"),
        ("林立",   "考官执考",     "担任季度技能考核考官", "approved"),
        ("林立",   "入科教育/协同帮扶/改进提案", "提出月度津贴透明对账改进方案获采纳", "approved"),
        ("黄晓敏", "考官执考",     "统筹组织全年出科考执考", "approved"),
        ("黄晓敏", "命题建库/SP案例", "编写出科临床思维病例库", "approved"),
        ("李力",   "考官执考",     "担任超声/气道技能考核考官", "approved"),
        ("李力",   "命题建库/SP案例", "编写恶性高热与CICO模拟演练剧本", "approved"),
        # Ordinary faculty (open pool: 4 tasks = 100 pts)
        ("陈颖",   "现场督导评分", "担任Q2-Q3标准化查房督导专家", "approved"),
        ("陈颖",   "考官执考",     "担任出科考考官(Q1)", "approved"),
        ("陈颖",   "命题建库/SP案例", "编写心功能障碍围术期SP案例", "approved"),
        ("陈颖",   "入科教育/协同帮扶/改进提案", "参与协同基地教学查房帮扶", "approved"),
        ("韩晓东", "现场督导评分", "完成多场查房督导与同行评估", "approved"),
        ("韩晓东", "考官执考",     "担任年度OSCE考官", "approved"),
        ("韩晓东", "入科教育/协同帮扶/改进提案", "承担入科安全教育主讲", "approved"),
        ("林峥",   "考官执考",     "担任Q2出科技能考官", "approved"),
        ("林峥",   "命题建库/SP案例", "贡献术中危象案例题1套", "approved"),
        ("林峥",   "入科教育/协同帮扶/改进提案", "参与带教排班优化提案", "approved"),
        ("刘中砥", "考官执考",     "担任Q3出科考官", "approved"),
        ("刘中砥", "命题建库/SP案例", "编写气道管理题库", "approved"),
        ("吴柳青", "考官执考",     "担任日间麻醉技能考官", "approved"),
        ("吴柳青", "入科教育/协同帮扶/改进提案", "协助整理技能耗材清单", "approved"),
        ("宋舒舒", "考官执考",     "担任Q2出科考辅助考官", "approved"),
        ("吴昭君", "考官执考",     "担任Q3模拟考核考官", "approved"),
        ("吴昭君", "命题建库/SP案例", "编写术前评估青年师资教案模板", "approved"),
        ("李俊杰", "入科教育/协同帮扶/改进提案", "返岗参与新入科住培生麻醉机核查示教", "approved"),
        # Note: 朱承武 & 任晓听 intentionally have 0 approved tasks -> triggers balanced dispatch alert!
    ]
    for name, ttype, title, st in task_seed:
        conn.execute(
            """
            INSERT INTO dim3_tasks (cycle_id, faculty_id, task_date, quarter, task_type, title, points, is_overdue_directive, status, created_at)
            VALUES (?, ?, '2026-09-20', 'Q3', ?, ?, 25.0, 0, ?, ?)
            """,
            (cycle_id, id_by_name[name], ttype, title, st, ts),
        )

    # 8. Seed Dim 4 Bonuses (capped <=15, deduplicated, 任晓听 demonstrates <75 clinical prerequisite gate!)
    bonus_seed = [
        ("徐时好", "grant_municipal",          "2026年市级住培分层教学改革课题(PI)", "GRANT-2026-WZ-01", 1.0, "2026-06-15", "approved"),
        ("徐时好", "mentor_outcome",           "2026责任导师所带学员执医首考全员通过", "MENTOR-2026-002", 1.0, "2026-10-01", "approved"),
        ("李宇",   "provincial_training_review", "担任2026省级住培评估重要指导师资", "PROV-2026-001", 1.0, "2026-07-10", "approved"),
        ("李宇",   "mentor_outcome",           "2026责任导师所带学员结业考全员通过", "MENTOR-2026-001", 1.0, "2026-10-01", "approved"),
        ("陈颖",   "paper_core_sci",           "围术期危机模拟提升麻醉规培生胜任力研究(一作核心)", "DOI:10.1234/demo.2026.01", 1.0, "2026-08-05", "approved"),
        ("王静",   "paper_general",            "麻醉师资客观评价体系实践探索(一作)", "DOI:10.1234/demo.2026.02", 1.0, "2026-09-01", "approved"),
        ("王静",   "provincial_training_review", "完成2026省级骨干师资培训考核合格", "PROV-2026-003", 1.0, "2026-05-12", "approved"),
        ("李力",   "hospital_teaching_award",  "2026院级临床技能授课竞赛一等奖", "HOSP-2026-006", 1.0, "2026-06-20", "approved"),
        ("李力",   "mentor_outcome",           "2026责任导师所带学员年度业务测试前20%", "MENTOR-2026-006", 1.0, "2026-10-01", "approved"),
        ("黄晓敏", "grant_hospital",           "院级OSCE出科考标准化题库建设(PI)", "GRANT-2026-H-05", 1.0, "2026-04-20", "approved"),
        ("韩晓东", "mentor_outcome",           "2026责任导师实绩达标", "MENTOR-2026-008", 1.0, "2026-10-01", "approved"),
        ("吴昭君", "hospital_teaching_award",  "院级青年教师微课竞赛优秀奖", "HOSP-2026-015", 1.0, "2026-09-10", "approved"),
        # 任晓听 has an approved paper, but D1/D2 < 75 locks bonus to 0!
        ("任晓听", "paper_core_sci",           "麻醉教学文献综述(演示：临床门槛<75锁定不解锁)", "DOI:10.1234/demo.2026.14", 1.0, "2026-08-20", "approved"),
    ]
    for name, cat, title, ref, rf, dt, st in bonus_seed:
        pts = compute_bonus_points(cat, rf)
        fp = f"2026|{cat}|{ref.strip().lower()}"
        conn.execute(
            """
            INSERT INTO dim4_bonuses (
                cycle_id, faculty_id, category, title, evidence_ref, dedup_fingerprint,
                role_factor, awarded_points, effective_date, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (cycle_id, id_by_name[name], cat, title, ref, fp, rf, pts, dt, st, ts),
        )

    # 9. Seed Optional External Table 1 Reference (strictly 0% weight!)
    ext_refs = {
        "李宇": (98.5, 6), "徐时好": (99.0, 7), "王静": (98.0, 5), "林立": (97.5, 6),
        "黄晓敏": (97.0, 6), "李力": (98.2, 8), "陈颖": (98.0, 7), "韩晓东": (96.0, 5),
        "林峥": (95.5, 5), "刘中砥": (95.0, 5), "吴柳青": (94.8, 4), "宋舒舒": (94.0, 4),
        "朱承武": (92.5, 4), "任晓听": (91.0, 3), "吴昭君": (96.5, 4), "李俊杰": (95.0, 2),
    }
    for name, (sc, sn) in ext_refs.items():
        conn.execute(
            """
            INSERT INTO external_table1_ref (cycle_id, faculty_id, external_score, sample_n, source_note, updated_at)
            VALUES (?, ?, ?, ?, '温中心医教学小程序(外部参考·权重0%)', ?)
            """,
            (cycle_id, id_by_name[name], sc, sn, ts),
        )

    return {"seeded": True, "cycle_id": cycle_id, "demo_data": True}


def clear_demo_records_keep_roster(conn: sqlite3.Connection, cycle_id: int) -> None:
    """Wipe all transactional evaluation records for a cycle while preserving the 16-faculty roster."""
    for tbl in (
        "dim1_activities", "dim1_meetings", "dim1_audits",
        "dim2_supervisions", "dim2_peer_bars", "dim2_self_eval",
        "dim3_tasks", "dim3_group_sla", "dim4_bonuses",
        "redline_incidents", "appeals", "external_table1_ref",
    ):
        conn.execute(f"DELETE FROM {tbl} WHERE cycle_id = ?", (cycle_id,))
