"""SQLite database management, schema initialization, and versioned 2026 3-party weighted rule config."""
from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Generator

DEFAULT_DB_PATH = Path(
    os.environ.get(
        "EVAL_DB_PATH",
        str(Path(__file__).resolve().parent.parent / "data" / "faculty_eval.db"),
    )
)

# Aligned 1:1 with 《麻醉基地师资年度评价汇总计算表.xlsx》 (2026 修订版)
DEFAULT_RULE_CONFIG: dict[str, Any] = {
    "version": "2026.3-tableC-division",
    "weights": {
        "resident": 0.50,   # 表A 规培学员评价均分 (50%)
        "self_eval": 0.0,   # 表B 教师自评：第一版不计入年度加权
        "peer_eval": 0.0,   # 表B 同行互评：第一版不计入年度加权
        "mgmt_eval": 0.50,  # 表C 教管年度考核得分 (50%)
    },
    "resident_min_valid_n": 3,           # 少于3份标记「数据不足」，中位数替代且不得评优
    "peer_zscore": {"min_n": 3, "target_mean": 85.0, "target_sd": 6.0},
    "mgmt_bonus_cap": 0.0,               # 取消独立加分项，6大模块直合100分
    "mgmt_total_cap": 100.0,
    "mgmt_high_evidence_threshold": 85.0,# ≥85分须附督导/扣分依据
    "mgmt_low_evidence_threshold": 70.0, # <70分须附扣分依据
    "grading": {
        "excellent_min_total": 90.0,
        "excellent_min_resident": 85.0,  # 优秀须总分≥90 且 学员评价≥85 且 有效份数≥3
        "good_min_total": 80.0,          # ≥80 且 <90
        "pass_min_total": 70.0,          # ≥70 且 <80
        "excellent_max_ratio": 0.20,     # ROUNDUP(参评人数 × 0.20)
        "partial_year_min_months": 6,
        "top_gpa_count": 3,
        "bottom_gpa_count": 3,
        "bottom_high_score_protection": 85.0,
    },
    "monthly_allowance_cny": {
        "小讲课": 160,
        "病例讨论": 200,
        "教学查房": 270,
        "技能培训": 440,
        "情景模拟": 440,
        "督导": 50,
    },
}

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS evaluation_cycles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    year INTEGER NOT NULL UNIQUE,
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'frozen')),
    rule_config_json TEXT NOT NULL,
    frozen_at TEXT,
    frozen_by TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS faculty_roster (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    emp_code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '主治医师',
    teach_years INTEGER NOT NULL DEFAULT 5 CHECK (teach_years BETWEEN 0 AND 50),
    role_label TEXT NOT NULL DEFAULT '带教老师',
    system_role TEXT NOT NULL DEFAULT 'teacher'
        CHECK (system_role IN ('secretary', 'director', 'supervisor', 'teacher')),
    is_teaching_group INTEGER NOT NULL DEFAULT 0,
    is_mentor INTEGER NOT NULL DEFAULT 0,
    active_months INTEGER NOT NULL DEFAULT 12 CHECK (active_months BETWEEN 0 AND 12),
    leave_note TEXT NOT NULL DEFAULT '',
    trainee_months INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    password_hash TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 表A：规培学员对带教老师教学质量评价明细（权重 50%，单份满分 100）
CREATE TABLE IF NOT EXISTS table_a_resident_evals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    rater_code TEXT NOT NULL,               -- 匿名编号如 X2026-001，严禁填写真实姓名
    rotation_month TEXT NOT NULL,           -- YYYY-MM
    attitude_score REAL NOT NULL CHECK (attitude_score BETWEEN 0 AND 25),
    content_score REAL NOT NULL CHECK (content_score BETWEEN 0 AND 25),
    method_score REAL NOT NULL CHECK (method_score BETWEEN 0 AND 25),
    effect_score REAL NOT NULL CHECK (effect_score BETWEEN 0 AND 25),
    total_score REAL NOT NULL CHECK (total_score BETWEEN 0 AND 100),
    is_valid INTEGER NOT NULL DEFAULT 1,
    invalid_reason TEXT NOT NULL DEFAULT '',
    comments TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

-- 表B：教师自评与同行互评明细（第一版年度加权不计入，记录保留，单份满分 100）
CREATE TABLE IF NOT EXISTS table_b_peer_self_evals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    eval_type TEXT NOT NULL CHECK (eval_type IN ('self', 'peer')),
    evaluator_id INTEGER REFERENCES faculty_roster(id) ON DELETE SET NULL,
    evaluator_code TEXT NOT NULL,
    investment_score REAL NOT NULL CHECK (investment_score BETWEEN 0 AND 30),  -- 教学投入(30)
    ability_score REAL NOT NULL CHECK (ability_score BETWEEN 0 AND 40),        -- 教学能力(40)
    research_collab_score REAL NOT NULL CHECK (research_collab_score BETWEEN 0 AND 20), -- 教研协作(20)
    ethics_score REAL NOT NULL CHECK (ethics_score BETWEEN 0 AND 10),          -- 师德师风(10)
    total_score REAL NOT NULL CHECK (total_score BETWEEN 0 AND 100),
    is_valid INTEGER NOT NULL DEFAULT 1,
    comments TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

-- 表C：教管小组客观细化考核（6大模块直合100分：10+30+30+5+15+10，取消独立加分项 + 一票否决）
CREATE TABLE IF NOT EXISTS table_c_mgmt_evals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    ethics_awareness REAL NOT NULL CHECK (ethics_awareness BETWEEN 0 AND 10),   -- 师德与教学意识(10)
    teaching_activity REAL NOT NULL CHECK (teaching_activity BETWEEN 0 AND 30), -- 教学活动(30)
    teaching_norm REAL NOT NULL CHECK (teaching_norm BETWEEN 0 AND 30),         -- 教学规范与出科考(30)
    meeting_coop REAL NOT NULL CHECK (meeting_coop BETWEEN 0 AND 5),            -- 会议与配合(5)
    supervision_cap REAL NOT NULL CHECK (supervision_cap BETWEEN 0 AND 15),     -- 督导与教学能力(15)
    research_dev REAL NOT NULL CHECK (research_dev BETWEEN 0 AND 10),           -- 教研与奖项(10)
    base_score REAL NOT NULL CHECK (base_score BETWEEN 0 AND 100),
    bonus_score REAL NOT NULL DEFAULT 0 CHECK (bonus_score BETWEEN 0 AND 10),   -- 兼容保留列(默认0)
    mgmt_total REAL NOT NULL CHECK (mgmt_total BETWEEN 0 AND 100),              -- MIN(100, SUM(6模块))
    veto_flag INTEGER NOT NULL DEFAULT 0,                                       -- 一票否决(0否/1是)
    evidence_note TEXT NOT NULL DEFAULT '',                                     -- 全组TEXTJOIN依据(≥85或<70必填)
    ethics_deduct REAL NOT NULL DEFAULT 0,
    ethics_note TEXT NOT NULL DEFAULT '',
    sched_status TEXT NOT NULL DEFAULT '正常排课',
    n_skill INTEGER NOT NULL DEFAULT 0,
    n_round INTEGER NOT NULL DEFAULT 0,
    n_case INTEGER NOT NULL DEFAULT 0,
    n_lecture INTEGER NOT NULL DEFAULT 0,
    n_super INTEGER NOT NULL DEFAULT 0,
    research_detail TEXT NOT NULL DEFAULT '',
    research_score REAL NOT NULL DEFAULT 0,
    act_note TEXT NOT NULL DEFAULT '',
    exam_deduct REAL NOT NULL DEFAULT 0,
    norm_deduct REAL NOT NULL DEFAULT 0,
    norm_note TEXT NOT NULL DEFAULT '',
    meeting_attend TEXT NOT NULL DEFAULT '否',
    meeting_deduct REAL NOT NULL DEFAULT 0,
    meeting_note TEXT NOT NULL DEFAULT '',
    super_raw TEXT NOT NULL DEFAULT '未评分',
    super_note TEXT NOT NULL DEFAULT '',
    exam_screenshots_json TEXT NOT NULL DEFAULT '[]',
    review_status TEXT NOT NULL DEFAULT 'approved' CHECK (review_status IN ('pending', 'pending_cross_review', 'approved', 'rejected')),
    submitted_by_id INTEGER REFERENCES faculty_roster(id),
    approved_by_id INTEGER REFERENCES faculty_roster(id),
    rev_base_code TEXT NOT NULL DEFAULT '',
    rev_base_at TEXT NOT NULL DEFAULT '',
    rev_edu_code TEXT NOT NULL DEFAULT '',
    rev_edu_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    UNIQUE(cycle_id, faculty_id)
);

-- 辅助客观台账：教学活动（4重电子门禁 + 月度教学津贴）
CREATE TABLE IF NOT EXISTS dim1_activities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    activity_date TEXT NOT NULL,
    month_key TEXT NOT NULL,
    activity_type TEXT NOT NULL CHECK (activity_type IN ('小讲课', '病例讨论', '教学查房', '技能培训', '情景模拟')),
    topic TEXT NOT NULL,
    gate_scheduled INTEGER NOT NULL DEFAULT 1,
    gate_qr_checkin INTEGER NOT NULL DEFAULT 1,
    attendee_count INTEGER NOT NULL DEFAULT 5,
    duration_min INTEGER NOT NULL DEFAULT 45,
    gate_duration INTEGER NOT NULL DEFAULT 1,
    gate_artifacts INTEGER NOT NULL DEFAULT 1,
    allowance_cny REAL NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL DEFAULT 'system',
    created_at TEXT NOT NULL
);

-- 辅助现场督导（附件8教学查房100分 / 4.1.2技能5分，支撑表C≥85分督导记录与改善脱钩）
CREATE TABLE IF NOT EXISTS dim2_supervisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    evaluator_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    eval_date TEXT NOT NULL,
    quarter TEXT NOT NULL CHECK (quarter IN ('Q1', 'Q2', 'Q3', 'Q4')),
    rubric_type TEXT NOT NULL CHECK (rubric_type IN ('attachment8_round', 'skill_412')),
    prep_score REAL NOT NULL DEFAULT 0,
    impl_score REAL NOT NULL DEFAULT 0,
    skill_score REAL NOT NULL DEFAULT 0,
    impression_score REAL NOT NULL DEFAULT 0,
    turned_into_lecture INTEGER NOT NULL DEFAULT 0,
    skill_comm REAL NOT NULL DEFAULT 0,
    skill_safety REAL NOT NULL DEFAULT 0,
    skill_question REAL NOT NULL DEFAULT 0,
    skill_feedback REAL NOT NULL DEFAULT 0,
    raw_score REAL NOT NULL,
    is_remedial_followup INTEGER NOT NULL DEFAULT 0,
    comments TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS appeals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    target_table TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending_cross_review', 'resolved', 'rejected')),
    resolver_id INTEGER REFERENCES faculty_roster(id),
    resolution_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_emp_code TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    detail_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS resident_accounts (
    id INTEGER PRIMARY KEY,
    emp_code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    anon_code TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def get_db_path() -> Path:
    return Path(os.environ.get("EVAL_DB_PATH", str(DEFAULT_DB_PATH)))


def init_db(db_path: Path | None = None) -> Path:
    path = db_path or get_db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path))
    try:
        conn.executescript(SCHEMA_SQL)
        cols = {row[1] for row in conn.execute("PRAGMA table_info(faculty_roster)").fetchall()}
        if "password_hash" not in cols:
            conn.execute("ALTER TABLE faculty_roster ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''")
        tc_cols = {row[1] for row in conn.execute("PRAGMA table_info(table_c_mgmt_evals)").fetchall()}
        migrations = [
            ("ethics_deduct", "REAL NOT NULL DEFAULT 0"),
            ("ethics_note", "TEXT NOT NULL DEFAULT ''"),
            ("sched_status", "TEXT NOT NULL DEFAULT '正常排课'"),
            ("n_skill", "INTEGER NOT NULL DEFAULT 0"),
            ("n_round", "INTEGER NOT NULL DEFAULT 0"),
            ("n_case", "INTEGER NOT NULL DEFAULT 0"),
            ("n_lecture", "INTEGER NOT NULL DEFAULT 0"),
            ("n_super", "INTEGER NOT NULL DEFAULT 0"),
            ("research_detail", "TEXT NOT NULL DEFAULT ''"),
            ("research_score", "REAL NOT NULL DEFAULT 0"),
            ("act_note", "TEXT NOT NULL DEFAULT ''"),
            ("exam_deduct", "REAL NOT NULL DEFAULT 0"),
            ("norm_deduct", "REAL NOT NULL DEFAULT 0"),
            ("norm_note", "TEXT NOT NULL DEFAULT ''"),
            ("meeting_attend", "TEXT NOT NULL DEFAULT '否'"),
            ("meeting_deduct", "REAL NOT NULL DEFAULT 0"),
            ("meeting_note", "TEXT NOT NULL DEFAULT ''"),
            ("super_raw", "TEXT NOT NULL DEFAULT '未评分'"),
            ("super_note", "TEXT NOT NULL DEFAULT ''"),
            ("rev_base_code", "TEXT NOT NULL DEFAULT ''"),
            ("rev_base_at", "TEXT NOT NULL DEFAULT ''"),
            ("rev_edu_code", "TEXT NOT NULL DEFAULT ''"),
            ("rev_edu_at", "TEXT NOT NULL DEFAULT ''"),
            ("exam_screenshots_json", "TEXT NOT NULL DEFAULT '[]'"),
        ]
        for col_name, col_def in migrations:
            if col_name not in tc_cols:
                conn.execute(f"ALTER TABLE table_c_mgmt_evals ADD COLUMN {col_name} {col_def}")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS teaching_schedules (
                month TEXT PRIMARY KEY,
                payload_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS mgmt_meetings (
                id TEXT PRIMARY KEY,
                payload_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        from app.residents import ensure_resident_accounts

        ensure_resident_accounts(conn)
        conn.commit()
    finally:
        conn.close()
    return path


@contextmanager
def get_conn(db_path: Path | None = None) -> Generator[sqlite3.Connection, None, None]:
    path = db_path or get_db_path()
    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def write_audit(
    conn: sqlite3.Connection,
    actor_emp_code: str,
    actor_role: str,
    action: str,
    target_type: str,
    target_id: str | int,
    detail: dict[str, Any],
) -> None:
    conn.execute(
        """
        INSERT INTO audit_logs (actor_emp_code, actor_role, action, target_type, target_id, detail_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            actor_emp_code,
            actor_role,
            action,
            target_type,
            str(target_id),
            json.dumps(detail, ensure_ascii=False),
            now_iso(),
        ),
    )
