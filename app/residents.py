"""Resident accounts live in the database, not in source.

The evaluation opens at 2026-12-25 00:00 Asia/Shanghai, stored as UTC
``2026-12-24T16:00:00Z`` in ``app_settings.eval_open_at``. A previously stored
``2026-12-10T04:30:00Z`` or ``2026-12-27T16:00:00Z`` is overwritten. The
missed-evaluation reminder is due only after 7 full 24-hour periods, Beijing
time 2027-01-01 00:00.

Student names, 工号, and anonymous codes are loaded at runtime by the
system-maintenance administrator. This module does not contain that roster.
Anonymous codes are random, stored once, and are not regenerated on submit.
"""
from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone

import sqlite3

from app.recusal import DEFAULT_INIT_PASSWORD, hash_password

EVAL_OPEN_AT = "2026-12-24T16:00:00Z"
STALE_EVAL_OPEN_PREFIXES = ("2026-12-10T04:30:00", "2026-12-27T16:00:00")
MAINTAINER_EMP = "2004820"
REMINDER_AFTER = timedelta(days=7)
_ANON_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def parse_utc(value: str) -> datetime:
    text = str(value or "").strip().replace("Z", "+00:00")
    parsed = datetime.fromisoformat(text)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def canonical_open_at() -> str:
    import os

    override = os.environ.get("AEVAL_EVAL_OPEN_AT", "").strip()
    if override:
        return parse_utc(override).strftime("%Y-%m-%dT%H:%M:%SZ")
    return EVAL_OPEN_AT


def is_reminder_due(open_at: str, now: datetime | None = None) -> bool:
    current = now or datetime.now(timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=timezone.utc)
    return current.astimezone(timezone.utc) >= parse_utc(open_at) + REMINDER_AFTER


def submissions_open(open_at: str, now: datetime | None = None) -> bool:
    current = now or datetime.now(timezone.utc)
    if current.tzinfo is None:
        current = current.replace(tzinfo=timezone.utc)
    return current.astimezone(timezone.utc) >= parse_utc(open_at)


def ensure_resident_accounts(conn: sqlite3.Connection) -> None:
    """Force the evaluation-open timestamp. Does not insert any student roster."""
    opened = canonical_open_at()
    row = conn.execute("SELECT value FROM app_settings WHERE key = 'eval_open_at'").fetchone()
    if row is None:
        conn.execute("INSERT INTO app_settings (key, value) VALUES ('eval_open_at', ?)", (opened,))
        return
    current = str(row[0] or "")
    stale = current.startswith(STALE_EVAL_OPEN_PREFIXES) or current != opened
    if stale:
        conn.execute("UPDATE app_settings SET value = ? WHERE key = 'eval_open_at'", (opened,))


def eval_open_at(conn: sqlite3.Connection) -> str:
    ensure_resident_accounts(conn)
    row = conn.execute("SELECT value FROM app_settings WHERE key = 'eval_open_at'").fetchone()
    return str(row[0]) if row else canonical_open_at()


def resident_by_emp(conn: sqlite3.Connection, emp_code: str) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT id, emp_code, name, anon_code, password_hash FROM resident_accounts WHERE emp_code = ?",
        (emp_code,),
    ).fetchone()


def _new_anon_code(used: set[str]) -> str:
    for _ in range(30):
        body = "".join(secrets.choice(_ANON_ALPHABET) for _ in range(6))
        code = f"AN-{body}"
        if code not in used:
            return code
    raise RuntimeError("无法分配匿名编码")


def import_resident_roster(
    conn: sqlite3.Connection,
    rows: list[dict],
    rotate: bool = False,
) -> dict:
    """Create or update students from a runtime payload. New anonymous codes stay in the database."""
    if rotate:
        used_codes = {
            str(row[0])
            for row in conn.execute(
                """
                SELECT DISTINCT a.rater_code
                FROM table_a_resident_evals a
                JOIN resident_accounts s ON s.anon_code = a.rater_code
                """
            ).fetchall()
            if row[0]
        }
        if used_codes:
            raise ValueError("已有学员评价记录，不能更换匿名编码")
    ensure_resident_accounts(conn)
    faculty_codes = {str(row[0]) for row in conn.execute("SELECT emp_code FROM faculty_roster").fetchall()}
    existing_rows = conn.execute("SELECT id, emp_code, anon_code FROM resident_accounts").fetchall()
    by_emp = {str(row["emp_code"]): row for row in existing_rows}
    used = {str(row["anon_code"]) for row in existing_rows}
    next_id = max([100] + [int(row["id"]) for row in existing_rows])
    created = 0
    rotated = 0
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    for raw in rows:
        emp = str(raw.get("emp_code") or "").strip()
        name = str(raw.get("name") or "").strip()
        if not emp or not name:
            raise ValueError("学员名册需要工号和姓名")
        if emp != emp.lower():
            raise ValueError("工号中的字母须为小写")
        if emp in faculty_codes:
            raise ValueError(f"工号 {emp} 与已有师资登录冲突")
        current = by_emp.get(emp)
        if current is None:
            code = _new_anon_code(used)
            used.add(code)
            next_id += 1
            conn.execute(
                """
                INSERT INTO resident_accounts (id, emp_code, name, anon_code, password_hash, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (next_id, emp, name, code, hash_password(DEFAULT_INIT_PASSWORD), now),
            )
            created += 1
            continue
        conn.execute("UPDATE resident_accounts SET name = ? WHERE emp_code = ?", (name, emp))
        if rotate:
            used.discard(str(current["anon_code"]))
            code = _new_anon_code(used)
            used.add(code)
            conn.execute("UPDATE resident_accounts SET anon_code = ? WHERE emp_code = ?", (code, emp))
            rotated += 1
    return {"imported": len(rows), "created": created, "rotated": rotated}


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
