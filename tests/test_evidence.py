"""Evidence storage tests for exam screenshots, monthly schedules, and DingTalk meetings."""
from __future__ import annotations

import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import json
from pathlib import Path

from app.evidence import EvidenceError, sanitize_exam_screenshots, sanitize_meeting_record, sanitize_teaching_schedule

TINY_JPEG = (
    "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/"
    "2wBDAP//////////////////////////////////////////////////////////////////////////////////////"
    "wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA="
)


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


class TestEvidenceHelpers(unittest.TestCase):
    def test_screenshot_and_schedule_limits(self) -> None:
        shots = sanitize_exam_screenshots([{"name": "未完成.jpg", "data": TINY_JPEG}])
        self.assertEqual(len(shots), 1)
        with self.assertRaises(EvidenceError):
            sanitize_exam_screenshots([{"data": TINY_JPEG}] * 4)
        schedule = sanitize_teaching_schedule(
            "2026-12",
            {"rows": [{"date": "2026-12-02", "kind": "小讲课", "teacher": "王静", "topic": "气道"}]},
        )
        self.assertEqual(schedule["rows"][0]["teacher"], "王静")
        meeting = sanitize_meeting_record(
            {"id": "meet1", "date": "2026-12-10", "title": "教管例会", "photos": [{"data": TINY_JPEG}], "minutesText": "纪要"}
        )
        self.assertEqual(meeting["month"], "2026-12")


class TestEvidenceAPI(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.TemporaryDirectory()
        cls.db_path = Path(cls._tmp.name) / "evidence.db"
        cls.port = _free_port()
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        env = os.environ.copy()
        env["EVAL_DB_PATH"] = str(cls.db_path)
        env["EVAL_SEED_DEMO"] = "1"
        cls.proc = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(cls.port)],
            cwd=str(Path(__file__).resolve().parent.parent),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        deadline = time.time() + 15
        while time.time() < deadline:
            try:
                with urllib.request.urlopen(f"{cls.base_url}/api/health", timeout=1) as resp:
                    if resp.status == 200:
                        return
            except Exception:
                time.sleep(0.2)
        raise RuntimeError("API server failed to start within 15s")

    @classmethod
    def tearDownClass(cls) -> None:
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=5)
        except Exception:
            cls.proc.kill()
        cls._tmp.cleanup()

    def _req(self, method: str, path: str, payload: dict | None = None, token: str | None = None) -> tuple[int, dict]:
        data = None if payload is None else json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(self.base_url + path, data=data, method=method)
        req.add_header("Content-Type", "application/json")
        if token:
            req.add_header("X-Eval-Token", token)
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            body = err.read().decode("utf-8")
            try:
                parsed = json.loads(body)
            except json.JSONDecodeError:
                parsed = {"detail": body}
            return err.code, parsed

    def _login(self, emp: str) -> str:
        code, body = self._req("POST", "/api/auth/login", {"emp_code": emp, "password": "88888888"})
        self.assertEqual(code, 200, body)
        return body["token"]

    def test_three_module_evidence_permissions(self) -> None:
        _, cycles = self._req("GET", "/api/cycles", token=self._login("2000725"))
        cid = cycles["cycles"][0]["id"]
        chen = self._login("2006063")
        wang = self._login("2004868")
        li_li = self._login("2004820")
        xu = self._login("2006022")
        teacher = self._login("2007112")

        code, saved = self._req(
            "PATCH",
            "/api/table-c/module",
            {
                "cycle_id": cid,
                "faculty_id": 8,
                "module": "norm_exam",
                "exam_deduct": 3,
                "norm_deduct": 0,
                "norm_note": "出科考未完成",
                "exam_screenshots": [{"name": "未完成.jpg", "data": TINY_JPEG}],
            },
            token=chen,
        )
        self.assertEqual(code, 200, saved)
        self.assertEqual(len(saved.get("exam_screenshots") or []), 1)

        code, denied = self._req(
            "PATCH",
            "/api/table-c/module",
            {"cycle_id": cid, "faculty_id": 8, "module": "norm_exam", "exam_deduct": 1, "exam_screenshots": []},
            token=xu,
        )
        self.assertEqual(code, 403, denied)

        code, listed = self._req("GET", f"/api/table-c?cycle_id={cid}", token=teacher)
        self.assertEqual(code, 200, listed)
        self.assertTrue(all(row["faculty_id"] == 8 or row.get("emp_code") == "2007112" for row in listed["records"]))

        code, sched = self._req(
            "PUT",
            "/api/teaching-schedules/2026-12",
            {"rows": [{"date": "2026-12-03", "kind": "教学查房", "teacher": "徐时好", "topic": "休克"}], "note": "十二月安排"},
            token=wang,
        )
        self.assertEqual(code, 200, sched)
        code, blocked = self._req("PUT", "/api/teaching-schedules/2026-12", {"note": "越权"}, token=chen)
        self.assertEqual(code, 403, blocked)

        code, meeting = self._req(
            "PUT",
            "/api/mgmt-meetings/meet_2026-12-10",
            {
                "date": "2026-12-10",
                "title": "12月教管例会",
                "photos": [{"data": TINY_JPEG, "name": "钉钉.jpg"}],
                "minutesText": "确认出科考与授课安排",
            },
            token=li_li,
        )
        self.assertEqual(code, 200, meeting)
        code, blocked_meet = self._req(
            "PUT",
            "/api/mgmt-meetings/meet_x",
            {"date": "2026-12-11", "title": "越权", "minutesText": "x"},
            token=wang,
        )
        self.assertEqual(code, 403, blocked_meet)

        code, personal = self._req("GET", f"/api/reports/personal/8?cycle_id={cid}", token=teacher)
        self.assertEqual(code, 200, personal)
        self.assertEqual(len(personal.get("exam_screenshots") or []), 1)


if __name__ == "__main__":
    unittest.main()
