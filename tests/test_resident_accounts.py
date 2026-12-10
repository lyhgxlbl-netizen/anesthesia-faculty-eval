"""Runtime student import, fixed generated codes, and the December open date."""
from __future__ import annotations

import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.database import get_conn, init_db
from app.recusal import verify_password
from app.residents import (
    EVAL_OPEN_AT,
    MAINTAINER_EMP,
    import_resident_roster,
    is_reminder_due,
    overdue_rows,
    submissions_open,
)
from app.seed_data import seed_database


class TestResidentAccounts(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmp.name) / "residents.db"
        os.environ["EVAL_DB_PATH"] = str(self.db_path)
        os.environ.pop("AEVAL_EVAL_OPEN_AT", None)
        init_db(self.db_path)
        with get_conn(self.db_path) as conn:
            seed_database(conn)

    def tearDown(self) -> None:
        self._tmp.cleanup()
        os.environ.pop("AEVAL_EVAL_OPEN_AT", None)

    def test_no_seeded_roster_and_new_open_date_overwrites_old(self) -> None:
        with get_conn(self.db_path) as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) AS n FROM resident_accounts").fetchone()["n"], 0)
            self.assertEqual(
                conn.execute("SELECT value FROM app_settings WHERE key = 'eval_open_at'").fetchone()["value"],
                EVAL_OPEN_AT,
            )
            from app.residents import ensure_resident_accounts

            for stale in ("2026-12-10T04:30:00Z", "2026-12-27T16:00:00Z"):
                conn.execute(
                    "UPDATE app_settings SET value = ? WHERE key = 'eval_open_at'",
                    (stale,),
                )
                ensure_resident_accounts(conn)
                opened = conn.execute("SELECT value FROM app_settings WHERE key = 'eval_open_at'").fetchone()["value"]
                self.assertEqual(opened, EVAL_OPEN_AT)
        self.assertEqual(EVAL_OPEN_AT, "2026-12-24T16:00:00Z")
        opened_at = datetime(2026, 12, 24, 16, 0, tzinfo=timezone.utc)
        self.assertFalse(submissions_open(EVAL_OPEN_AT, opened_at - timedelta(seconds=1)))
        self.assertTrue(submissions_open(EVAL_OPEN_AT, opened_at))
        self.assertFalse(is_reminder_due(EVAL_OPEN_AT, opened_at + timedelta(days=6, hours=23)))
        self.assertTrue(is_reminder_due(EVAL_OPEN_AT, opened_at + timedelta(days=7)))
        self.assertEqual(MAINTAINER_EMP, "2004820")

    def test_import_assigns_a_fixed_code_and_does_not_regenerate(self) -> None:
        with get_conn(self.db_path) as conn:
            first = import_resident_roster(conn, [{"emp_code": "t99001", "name": "测试学员"}])
            self.assertEqual(first["created"], 1)
            row = conn.execute("SELECT anon_code, password_hash FROM resident_accounts WHERE emp_code = 't99001'").fetchone()
            code = row["anon_code"]
            self.assertRegex(code, r"^AN-[A-Z2-9]{6}$")
            self.assertTrue(verify_password("88888888", row["password_hash"]))
            second = import_resident_roster(conn, [{"emp_code": "t99001", "name": "测试学员"}])
            self.assertEqual(second["created"], 0)
            again = conn.execute("SELECT anon_code FROM resident_accounts WHERE emp_code = 't99001'").fetchone()["anon_code"]
            self.assertEqual(again, code)
            hidden = overdue_rows(conn, datetime(2026, 12, 31, 15, 59, tzinfo=timezone.utc))
            self.assertFalse(hidden["due"])
            self.assertEqual(hidden["items"], [])
            shown = overdue_rows(conn, datetime(2026, 12, 31, 16, 0, tzinfo=timezone.utc))
            self.assertTrue(shown["due"])
            self.assertEqual(shown["items"][0]["emp_code"], "t99001")
            self.assertEqual(shown["items"][0]["anon_code"], code)
            self.assertEqual(shown["items"][0]["remaining"], 16)


if __name__ == "__main__":
    unittest.main()
