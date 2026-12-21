"""Delete stored scores where 李宇 (工号 2000725) is the person being evaluated.

Keeps his roster row, login, and any record where he entered or reviewed
someone else. This is the go-live data operation. It does not run on import,
startup, or page load.

Dry run (prints counts, writes nothing):

    python -m app.purge_liyu

Apply against the database named by EVAL_DB_PATH, after the new code is deployed:

    python -m app.purge_liyu --apply

CloudBase state is not this SQLite file. After the cloud function in this
branch is deployed, sign in as 李宇 (2000725) or the maintainer (2004820) and
POST once:

    action = admin_purge_liyu_evaluatee

Do not call that action before go-live, and do not run --apply in this change.
"""
from __future__ import annotations

import argparse
import sqlite3

from app.database import get_conn, get_db_path

DIRECTOR_CODES = ("2000725", "T001")
# faculty_id is the person being evaluated. evaluator_id / submitted_by stay.
EVALUATEE_TABLES = (
    "table_a_resident_evals",
    "table_b_peer_self_evals",
    "table_c_mgmt_evals",
    "dim1_activities",
    "dim2_supervisions",
    "appeals",
)


def director_faculty_ids(conn: sqlite3.Connection) -> list[int]:
    rows = conn.execute(
        f"SELECT id FROM faculty_roster WHERE emp_code IN ({','.join('?' for _ in DIRECTOR_CODES)})",
        DIRECTOR_CODES,
    ).fetchall()
    return [int(row["id"] if isinstance(row, sqlite3.Row) else row[0]) for row in rows]


def preview_liyu_evaluatee_scores(conn: sqlite3.Connection) -> dict[str, int]:
    ids = director_faculty_ids(conn)
    counts = {name: 0 for name in EVALUATEE_TABLES}
    if not ids:
        return counts
    marks = ",".join("?" for _ in ids)
    for name in EVALUATEE_TABLES:
        row = conn.execute(
            f"SELECT COUNT(*) AS n FROM {name} WHERE faculty_id IN ({marks})",
            ids,
        ).fetchone()
        counts[name] = int(row["n"] if isinstance(row, sqlite3.Row) else row[0])
    return counts


def purge_liyu_evaluatee_scores(conn: sqlite3.Connection) -> dict[str, int]:
    """Delete evaluatee rows for 李宇. Caller commits."""
    ids = director_faculty_ids(conn)
    removed = {name: 0 for name in EVALUATEE_TABLES}
    if not ids:
        return removed
    marks = ",".join("?" for _ in ids)
    for name in EVALUATEE_TABLES:
        cur = conn.execute(f"DELETE FROM {name} WHERE faculty_id IN ({marks})", ids)
        removed[name] = int(cur.rowcount or 0)
    return removed


def main() -> None:
    parser = argparse.ArgumentParser(description="删除李宇作为被评人的历史评分。默认只预览。")
    parser.add_argument("--apply", action="store_true", help="真正删除。不上线时不要加这个参数。")
    args = parser.parse_args()
    print(f"数据库: {get_db_path()}")
    with get_conn() as conn:
        before = preview_liyu_evaluatee_scores(conn)
        print("将删除（被评人是李宇）:")
        for name, count in before.items():
            print(f"  {name}: {count}")
        print("不删除: 师资名册、登录账号、李宇给别人录入或复核的记录（evaluator_id / rev_base_code / reviewedByCode）。")
        if not args.apply:
            print("这是预览，没有写入。上线时再执行: python -m app.purge_liyu --apply")
            return
        removed = purge_liyu_evaluatee_scores(conn)
        print("已删除:")
        for name, count in removed.items():
            print(f"  {name}: {count}")


if __name__ == "__main__":
    main()
