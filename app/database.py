"""SQLite database management, schema initialization, and versioned rule config."""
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

DEFAULT_RULE_CONFIG: dict[str, Any] = {
    "version": "2026.1-neon",
    "dim_weights": {"dim1": 0.50, "dim2": 0.35, "dim3": 0.15},
    "dim1_subweights": {
        "activities": 0.40,
        "audit_timeliness": 0.25,
        "ledger_completeness": 0.20,
        "meeting_attendance": 0.15,
    },
    "dim1_activity_base_quota": 3,
    "dim1_require_ward_round_min_months": 6,
    "dim1_audit_zero_threshold": 80.0,
    "dim2_mode": "dual",  # pure base dual-track: 60% supervision + 40% peer BARS
    "dim2_subweights": {"supervision": 0.60, "peer_bars": 0.40},
    "dim2_zscore": {"min_n": 3, "target_mean": 85.0, "target_sd": 6.0},
    "dim3_task_base_quota": 4,
    "dim3_group_sla_cap": 50.0,
    "dim3_overdue_penalty": 20.0,
    "dim4_bonus_cap": 15.0,
    "dim4_unlock_min_dim1": 75.0,
    "dim4_unlock_min_dim2": 75.0,
    "dim4_hospital_activity_subcap": 6.0,
    "grading": {
        "excellent_min_total": 90.0,
        "excellent_min_dim1": 80.0,
        "excellent_min_dim2": 80.0,
        "excellent_max_ratio": 0.25,
        "good_min_total": 80.0,
        "pass_min_total": 60.0,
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
    "external_table1_weight": 0.0,
    "external_table1_alert_threshold": 80.0,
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
    role_label TEXT NOT NULL DEFAULT '带教老师',
    system_role TEXT NOT NULL DEFAULT 'teacher'
        CHECK (system_role IN ('secretary', 'director', 'supervisor', 'teacher')),
    is_teaching_group INTEGER NOT NULL DEFAULT 0,
    is_mentor INTEGER NOT NULL DEFAULT 0,
    active_months INTEGER NOT NULL DEFAULT 12 CHECK (active_months BETWEEN 0 AND 12),
    leave_note TEXT NOT NULL DEFAULT '',
    trainee_months INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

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
    is_emergency_excused INTEGER NOT NULL DEFAULT 0,
    excuse_note TEXT NOT NULL DEFAULT '',
    allowance_cny REAL NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL DEFAULT 'system',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dim1_meetings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    meeting_date TEXT NOT NULL,
    quarter TEXT NOT NULL CHECK (quarter IN ('Q1', 'Q2', 'Q3', 'Q4')),
    meeting_title TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('on_time', 'late_within_10', 'absent', 'excused_clinical')),
    excuse_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dim1_audits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    month_key TEXT NOT NULL,
    quarter TEXT NOT NULL CHECK (quarter IN ('Q1', 'Q2', 'Q3', 'Q4')),
    assigned_trainees INTEGER NOT NULL DEFAULT 0,
    timely_t7_count INTEGER NOT NULL DEFAULT 0,
    exit_eval_submitted INTEGER NOT NULL DEFAULT 0,
    ledger_complete_rate REAL NOT NULL DEFAULT 100.0 CHECK (ledger_complete_rate BETWEEN 0 AND 100),
    minor_defect_count INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dim2_supervisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    evaluator_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    eval_date TEXT NOT NULL,
    quarter TEXT NOT NULL CHECK (quarter IN ('Q1', 'Q2', 'Q3', 'Q4')),
    rubric_type TEXT NOT NULL CHECK (rubric_type IN ('attachment8_round', 'skill_412')),
    -- Attachment 8 (100 pts: prep 20 + impl 50 + skill 16 + impression 14)
    prep_score REAL NOT NULL DEFAULT 0,
    impl_score REAL NOT NULL DEFAULT 0,
    skill_score REAL NOT NULL DEFAULT 0,
    impression_score REAL NOT NULL DEFAULT 0,
    turned_into_lecture INTEGER NOT NULL DEFAULT 0,
    -- Skill 4.1.2 (5 pts: comm 1 + safety 1 + question 1 + feedback 2 -> normalized to 100)
    skill_comm REAL NOT NULL DEFAULT 0,
    skill_safety REAL NOT NULL DEFAULT 0,
    skill_question REAL NOT NULL DEFAULT 0,
    skill_feedback REAL NOT NULL DEFAULT 0,
    raw_score REAL NOT NULL,
    is_remedial_followup INTEGER NOT NULL DEFAULT 0,
    comments TEXT NOT NULL DEFAULT '',
    review_status TEXT NOT NULL DEFAULT 'approved' CHECK (review_status IN ('approved', 'pending_cross_review')),
    reviewed_by_id INTEGER REFERENCES faculty_roster(id),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dim2_peer_bars (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    evaluator_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    quarter TEXT NOT NULL CHECK (quarter IN ('Q1', 'Q2', 'Q3', 'Q4')),
    item_safety_modeling INTEGER NOT NULL CHECK (item_safety_modeling BETWEEN 1 AND 5),
    item_case_guidance INTEGER NOT NULL CHECK (item_case_guidance BETWEEN 1 AND 5),
    item_teaching_discipline INTEGER NOT NULL CHECK (item_teaching_discipline BETWEEN 1 AND 5),
    item_feedback_quality INTEGER NOT NULL CHECK (item_feedback_quality BETWEEN 1 AND 5),
    raw_score REAL NOT NULL,
    comments TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dim2_self_eval (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    quarter TEXT NOT NULL CHECK (quarter IN ('Q1', 'Q2', 'Q3', 'Q4')),
    self_dim1 REAL NOT NULL CHECK (self_dim1 BETWEEN 0 AND 100),
    self_dim2 REAL NOT NULL CHECK (self_dim2 BETWEEN 0 AND 100),
    self_dim3 REAL NOT NULL CHECK (self_dim3 BETWEEN 0 AND 100),
    reflection_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE(cycle_id, faculty_id, quarter)
);

CREATE TABLE IF NOT EXISTS dim3_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    task_date TEXT NOT NULL,
    quarter TEXT NOT NULL CHECK (quarter IN ('Q1', 'Q2', 'Q3', 'Q4')),
    task_type TEXT NOT NULL CHECK (task_type IN ('考官执考', '现场督导评分', '命题建库/SP案例', '入科教育/协同帮扶/改进提案')),
    title TEXT NOT NULL,
    points REAL NOT NULL DEFAULT 25.0,
    is_overdue_directive INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'pending_cross_review', 'approved', 'rejected')),
    submitted_by_id INTEGER REFERENCES faculty_roster(id),
    approved_by_id INTEGER REFERENCES faculty_roster(id),
    review_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dim3_group_sla (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    quarter TEXT NOT NULL CHECK (quarter IN ('Q1', 'Q2', 'Q3', 'Q4')),
    sla_points REAL NOT NULL DEFAULT 12.5 CHECK (sla_points BETWEEN 0 AND 50),
    overdue_directives INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending_cross_review' CHECK (status IN ('pending_cross_review', 'approved', 'rejected')),
    approved_by_id INTEGER REFERENCES faculty_roster(id),
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE(cycle_id, faculty_id, quarter)
);

CREATE TABLE IF NOT EXISTS dim4_bonuses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    category TEXT NOT NULL CHECK (category IN (
        'paper_core_sci', 'paper_general',
        'grant_hospital', 'grant_municipal', 'grant_provincial',
        'hospital_teaching_award', 'provincial_training_review', 'mentor_outcome'
    )),
    title TEXT NOT NULL,
    evidence_ref TEXT NOT NULL,
    dedup_fingerprint TEXT NOT NULL UNIQUE,
    role_factor REAL NOT NULL DEFAULT 1.0 CHECK (role_factor IN (1.0, 0.5, 0.3)),
    awarded_points REAL NOT NULL,
    effective_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'pending_cross_review', 'approved', 'rejected')),
    approved_by_id INTEGER REFERENCES faculty_roster(id),
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS redline_incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    incident_date TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('red_veto', 'yellow_rectification')),
    category TEXT NOT NULL CHECK (category IN ('重大教学事故', '严重师德违纪', '刷教分/虚假台账造假', '一般教学差错/逾期整改')),
    description TEXT NOT NULL,
    evidence_ref TEXT NOT NULL,
    teaching_director_signed INTEGER NOT NULL DEFAULT 0,
    base_director_signed INTEGER NOT NULL DEFAULT 0,
    edu_office_signed INTEGER NOT NULL DEFAULT 0,
    rectification_overdue INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'dismissed')),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS appeals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    target_dimension TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending_cross_review', 'resolved', 'rejected')),
    resolver_id INTEGER REFERENCES faculty_roster(id),
    resolution_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS external_table1_ref (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cycle_id INTEGER NOT NULL REFERENCES evaluation_cycles(id) ON DELETE CASCADE,
    faculty_id INTEGER NOT NULL REFERENCES faculty_roster(id) ON DELETE CASCADE,
    external_score REAL NOT NULL CHECK (external_score BETWEEN 0 AND 100),
    sample_n INTEGER NOT NULL DEFAULT 0,
    source_note TEXT NOT NULL DEFAULT '温中心医教学小程序(外部参考·权重0%)',
    updated_at TEXT NOT NULL,
    UNIQUE(cycle_id, faculty_id)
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
