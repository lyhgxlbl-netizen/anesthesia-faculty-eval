"""Student accounts, fixed anonymous codes, and the 7-day maintainer reminder."""
from __future__ import annotations

import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.database import get_conn, init_db
from app.recusal import verify_password
from app.residents import EVAL_OPEN_AT, MAINTAINER_EMP, RESIDENT_ACCOUNTS, is_reminder_due, overdue_rows
from app.seed_data import seed_database


class TestResidentAccounts(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmp.name) / "residents.db"
        os.environ["EVAL_DB_PATH"] = str(self.db_path)
        init_db(self.db_path)
        with get_conn(self.db_path) as conn:
            seed_database(conn)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_seventeen_accounts_keep_lowercase_and_fixed_codes(self) -> None:
        with get_conn(self.db_path) as conn:
            rows = conn.execute(
                "SELECT emp_code, name, anon_code, password_hash FROM resident_accounts ORDER BY id"
            ).fetchall()
            opened = conn.execute("SELECT value FROM app_settings WHERE key = 'eval_open_at'").fetchone()
        self.assertEqual(len(rows), 17)
        self.assertEqual([r["emp_code"] for r in rows], [str(s["emp_code"]) for s in RESIDENT_ACCOUNTS])
        self.assertEqual(rows[2]["emp_code"], "zp26025")
        self.assertTrue(all(verify_password("88888888", r["password_hash"]) for r in rows))
        self.assertEqual(len({r["anon_code"] for r in rows}), 17)
        self.assertEqual(opened["value"], EVAL_OPEN_AT)
        faculty = None
        with get_conn(self.db_path) as conn:
            faculty = conn.execute("SELECT COUNT(*) AS n FROM faculty_roster").fetchone()["n"]
        self.assertEqual(faculty, 16)

    def test_reminder_hidden_for_seven_days_and_only_lists_incomplete(self) -> None:
        opened = datetime(2026, 12, 10, 4, 30, tzinfo=timezone.utc)
        self.assertFalse(is_reminder_due(EVAL_OPEN_AT, opened + timedelta(days=6, hours=23)))
        self.assertTrue(is_reminder_due(EVAL_OPEN_AT, opened + timedelta(days=7)))
        with get_conn(self.db_path) as conn:
            hidden = overdue_rows(conn, opened + timedelta(days=1))
            self.assertFalse(hidden["due"])
            self.assertEqual(hidden["items"], [])
            shown = overdue_rows(conn, opened + timedelta(days=7, minutes=1))
        self.assertTrue(shown["due"])
        self.assertEqual(len(shown["items"]), 17)
        self.assertEqual(shown["items"][0]["emp_code"], "2025073")
        self.assertEqual(shown["items"][0]["anon_code"], "AN-4F8C21")
        self.assertEqual(shown["items"][0]["remaining"], 16)
        self.assertEqual(MAINTAINER_EMP, "2004820")


if __name__ == "__main__":
    unittest.main()
