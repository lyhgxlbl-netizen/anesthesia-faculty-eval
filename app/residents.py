"""Resident login accounts and the 7-day missed-evaluation reminder.

Evaluation opened at 2026-12-10 12:30 Asia/Shanghai, stored as UTC
``2026-12-10T04:30:00Z`` in ``app_settings.eval_open_at``. A reminder is due
only after 7 full 24-hour periods from that instant. Existing Table A rows
are left in place.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import sqlite3

from app.recusal import DEFAULT_INIT_PASSWORD, hash_password

EVAL_OPEN_AT = "2026-12-10T04:30:00Z"
MAINTAINER_EMP = "2004820"
REMINDER_AFTER = timedelta(days=7)

# Fixed anonymous codes. Students cannot edit them. zp prefixes stay lowercase.
RESIDENT_ACCOUNTS: tuple[dict[str, str | int], ...] = (
    {"id": 101, "emp_code": "2025073", "name": "吴恩慧", "anon_code": "AN-4F8C21"},
    {"id": 102, "emp_code": "2025077", "name": "徐涛", "anon_code": "AN-9B2E74"},
    {"id": 103, "emp_code": "zp26025", "name": "陈福", "anon_code": "AN-1D6A03"},
    {"id": 104, "emp_code": "2025076", "name": "田仪", "anon_code": "AN-7C5F88"},
    {"id": 105, "emp_code": "2024057", "name": "张净", "anon_code": "AN-2E9D16"},
    {"id": 106, "emp_code": "2024059", "name": "赵正义", "anon_code": "AN-8A1C47"},
    {"id": 107, "emp_code": "zp26027", "name": "洪钧剑", "anon_code": "AN-3F7B52"},
    {"id": 108, "emp_code": "zp26028", "name": "华英杰", "anon_code": "AN-6D4E90"},
    {"id": 109, "emp_code": "2024055", "name": "肖可", "anon_code": "AN-5B8A33"},
    {"id": 110, "emp_code": "zp26029", "name": "邱书妲", "anon_code": "AN-0C2F61"},
    {"id": 111, "emp_code": "2024058", "name": "丁美娟", "anon_code": "AN-4A9E17"},
    {"id": 112, "emp_code": "2025074", "name": "蔡瑞洋", "anon_code": "AN-7E1D28"},
    {"id": 113, "emp_code": "2024056", "name": "俞琳彦", "anon_code": "AN-9C3B45"},
    {"id": 114, "emp_code": "2025039", "name": "朱婷", "anon_code": "AN-2A6F80"},
    {"id": 115, "emp_code": "zp26030", "name": "诸葛若怀", "anon_code": "AN-8D5C12"},
    {"id": 116, "emp_code": "2025075", "name": "侯怡茹", "anon_code": "AN-1B7E39"},
    {"id": 117, "emp_code": "zp26026", "name": "陈茗佳", "anon_code": "AN-6F0A54"},
)


def parse_utc(value: str) -> datetime:
    text = str(value or "").strip().replace("Z", "+00:00")
    parsed = datetime.fromisoformat(text)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def is_reminder_due(open_at: str, now: datetime | None = None) -> bool:
    current = now or datetime.now(timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=timezone.utc)
    return current.astimezone(timezone.utc) >= parse_utc(open_at) + REMINDER_AFTER


def ensure_resident_accounts(conn: sqlite3.Connection) -> None:
    """Insert missing student accounts and the open timestamp. Never replaces an existing password."""
    faculty_codes = {
        str(row[0])
        for row in conn.execute("SELECT emp_code FROM faculty_roster").fetchall()
    }
    existing = {
        str(row[0]): str(row[1])
        for row in conn.execute("SELECT emp_code, password_hash FROM resident_accounts").fetchall()
    }
    created = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    for stu in RESIDENT_ACCOUNTS:
        emp = str(stu["emp_code"])
        if emp in faculty_codes:
            continue
        if emp in existing and existing[emp]:
            continue
        conn.execute(
            """
            INSERT INTO resident_accounts (id, emp_code, name, anon_code, password_hash, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(emp_code) DO NOTHING
            """,
            (int(stu["id"]), emp, stu["name"], stu["anon_code"], hash_password(DEFAULT_INIT_PASSWORD), created),
        )
    row = conn.execute("SELECT value FROM app_settings WHERE key = 'eval_open_at'").fetchone()
    if row is None:
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES ('eval_open_at', ?)",
            (EVAL_OPEN_AT,),
        )


def eval_open_at(conn: sqlite3.Connection) -> str:
    row = conn.execute("SELECT value FROM app_settings WHERE key = 'eval_open_at'").fetchone()
    return str(row[0]) if row else EVAL_OPEN_AT


def resident_by_emp(conn: sqlite3.Connection, emp_code: str) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT id, emp_code, name, anon_code, password_hash FROM resident_accounts WHERE emp_code = ?",
        (emp_code,),
    ).fetchone()


def progress_for_code(conn: sqlite3.Connection, anon_code: str) -> dict:
    faculty = conn.execute(
        "SELECT id, emp_code, name, title FROM faculty_roster WHERE status = 'active' ORDER BY id ASC"
    ).fetchall()
    done_ids = {
        int(row[0])
        for row in conn.execute(
            """
            SELECT DISTINCT faculty_id FROM table_a_resident_evals
            WHERE rater_code = ? AND is_valid = 1
            """,
            (anon_code,),
        ).fetchall()
    }
    missing = [
        {"id": int(f["id"]), "emp_code": f["emp_code"], "name": f["name"], "title": f["title"]}
        for f in faculty
        if int(f["id"]) not in done_ids
    ]
    total = len(faculty)
    return {"done": total - len(missing), "total": total, "missing": missing}


def overdue_rows(conn: sqlite3.Connection, now: datetime | None = None) -> dict:
    opened = eval_open_at(conn)
    due = is_reminder_due(opened, now)
    if not due:
        return {"due": False, "eval_open_at": opened, "items": []}
    items = []
    students = conn.execute(
        "SELECT emp_code, name, anon_code FROM resident_accounts ORDER BY id ASC"
    ).fetchall()
    for stu in students:
        prog = progress_for_code(conn, str(stu["anon_code"]))
        if prog["missing"]:
            items.append({
                "emp_code": stu["emp_code"],
                "name": stu["name"],
                "anon_code": stu["anon_code"],
                "done": prog["done"],
                "total": prog["total"],
                "remaining": len(prog["missing"]),
                "missing": prog["missing"],
            })
    return {"due": True, "eval_open_at": opened, "items": items}
