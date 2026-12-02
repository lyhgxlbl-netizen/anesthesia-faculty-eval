"""Live HTTP integration tests for role permissions, conflict-of-interest recusal (403), PII blocking, XLSX import, and exports."""
from __future__ import annotations

import io
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _make_minimal_xlsx(rows: list[list[str]]) -> bytes:
    """Create a valid minimal .xlsx workbook using Python stdlib zipfile."""
    sheet_rows = []
    for r_idx, row in enumerate(rows, start=1):
        cells = []
        for c_idx, val in enumerate(row):
            col = chr(ord("A") + c_idx)
            cells.append(f'<c r="{col}{r_idx}" t="inlineStr"><is><t>{val}</t></is></c>')
        sheet_rows.append(f'<row r="{r_idx}">{"".join(cells)}</row>')
    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f'<sheetData>{"".join(sheet_rows)}</sheetData></worksheet>'
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
    return buf.getvalue()


class TestRecusalAndAPI(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.tmpdir = tempfile.TemporaryDirectory()
        cls.db_path = Path(cls.tmpdir.name) / "api_test.db"
        cls.port = _free_port()
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        env = os.environ.copy()
        env["EVAL_DB_PATH"] = str(cls.db_path)
        cls.proc = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(cls.port)],
            cwd=str(ROOT_DIR),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        # Wait for health
        deadline = time.time() + 15
        while time.time() < deadline:
            try:
                with urllib.request.urlopen(f"{cls.base_url}/api/health", timeout=1) as r:
                    if r.status == 200:
                        break
            except Exception:
                time.sleep(0.2)
        else:
            raise RuntimeError("Uvicorn server failed to start for API tests")

    @classmethod
    def tearDownClass(cls) -> None:
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=5)
        except Exception:
            cls.proc.kill()
        cls.tmpdir.cleanup()

    def _req(self, method: str, path: str, token: str | None = None, payload: dict | None = None) -> tuple[int, dict | str]:
        headers: dict[str, str] = {}
        data = None
        if token:
            headers["X-Eval-Token"] = token
        if payload is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                body = resp.read().decode("utf-8")
                ct = resp.headers.get("Content-Type", "")
                return resp.status, (json.loads(body) if "application/json" in ct else body)
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8")
            try:
                return e.code, json.loads(body)
            except Exception:
                return e.code, body

    def _login(self, emp_code: str) -> tuple[str, dict]:
        code, data = self._req("POST", "/api/auth/login", payload={"emp_code": emp_code})
        self.assertEqual(code, 200)
        assert isinstance(data, dict)
        return data["token"], data["actor"]

    def test_recusal_hard_lock_and_role_isolation(self) -> None:
        tok_sec, sec = self._login("MZ003")   # 王静 (教学秘书, 教管组)
        tok_dir, dir_a = self._login("MZ001") # 李宇 (基地主任, 教管组)
        tok_edu, _ = self._login("EDU001")    # 科教科复核员
        tok_tch, tch = self._login("MZ009")   # 林峥 (带教老师)

        # Get pending_cross_review task belonging to 王静 (seeded)
        code, qdata = self._req("GET", "/api/cross-review/queue?cycle_id=1", token=tok_sec)
        self.assertEqual(code, 200)
        assert isinstance(qdata, dict)
        wj_task = next(t for t in qdata["tasks"] if t["faculty_name"] == "王静")

        # 1. Secretary 王静 tries to approve her OWN task -> MUST be 403!
        c1, d1 = self._req("POST", f"/api/dim3/tasks/{wj_task['id']}/review", token=tok_sec, payload={"decision": "approved"})
        self.assertEqual(c1, 403)
        self.assertIn("利益回避", str(d1))

        # 2. Create a task for another teaching group member 黄晓敏; secretary 林立 tries to approve -> MUST be 403!
        tok_sec2, _ = self._login("MZ004")  # 林立
        c_cr, cr = self._req(
            "POST", "/api/dim3/tasks", token=tok_sec2,
            payload={"cycle_id": 1, "faculty_id": 5, "task_date": "2026-10-15", "quarter": "Q4", "task_type": "考官执考", "title": "测试教管交叉复核", "points": 25.0},
        )
        self.assertEqual(c_cr, 200)
        assert isinstance(cr, dict)
        self.assertEqual(cr["status"], "pending_cross_review")
        c2, d2 = self._req("POST", f"/api/dim3/tasks/{cr['id']}/review", token=tok_sec2, payload={"decision": "approved"})
        self.assertEqual(c2, 403)
        self.assertIn("教学小组成员", str(d2))

        # 3. Base Director 李宇 approves 王静's task -> 200 OK
        c3, _ = self._req("POST", f"/api/dim3/tasks/{wj_task['id']}/review", token=tok_dir, payload={"decision": "approved"})
        self.assertEqual(c3, 200)

        # 4. Base Director 李宇 cannot approve his own task, but EDU001 CAN
        c_dir_t, dir_t = self._req(
            "POST", "/api/dim3/tasks", token=tok_dir,
            payload={"cycle_id": 1, "faculty_id": dir_a["id"], "task_date": "2026-10-16", "quarter": "Q4", "task_type": "考官执考", "title": "基地主任任务测试", "points": 25.0},
        )
        self.assertEqual(c_dir_t, 200)
        assert isinstance(dir_t, dict)
        c4, _ = self._req("POST", f"/api/dim3/tasks/{dir_t['id']}/review", token=tok_dir, payload={"decision": "approved"})
        self.assertEqual(c4, 403)
        c5, _ = self._req("POST", f"/api/dim3/tasks/{dir_t['id']}/review", token=tok_edu, payload={"decision": "approved"})
        self.assertEqual(c5, 200)

        # 5. Ordinary teacher 林峥 cannot view another teacher's personal PDCA report -> 403
        c6, _ = self._req("GET", f"/api/reports/personal/{sec['id']}?cycle_id=1", token=tok_tch)
        self.assertEqual(c6, 403)
        c7, own_rep = self._req("GET", f"/api/reports/personal/{tch['id']}?cycle_id=1", token=tok_tch)
        self.assertEqual(c7, 200)
        assert isinstance(own_rep, dict)
        self.assertEqual(own_rep["faculty"]["name"], "林峥")

    def test_pii_rejection_and_bonus_deduplication(self) -> None:
        tok_sec, _ = self._login("MZ003")
        # Mobile phone in activity topic -> 422
        c1, _ = self._req(
            "POST", "/api/dim1/activities", token=tok_sec,
            payload={"cycle_id": 1, "faculty_id": 15, "activity_date": "2026-10-01", "activity_type": "小讲课", "topic": "联系13812345678讨论", "attendee_count": 5, "duration_min": 30},
        )
        self.assertEqual(c1, 422)
        # Patient inpatient ID -> 422
        c2, _ = self._req(
            "POST", "/api/dim1/activities", token=tok_sec,
            payload={"cycle_id": 1, "faculty_id": 15, "activity_date": "2026-10-01", "activity_type": "病例讨论", "topic": "住院号:202609981术中低血压", "attendee_count": 5, "duration_min": 50},
        )
        self.assertEqual(c2, 422)

        # Cross-year bonus -> 400
        c3, _ = self._req(
            "POST", "/api/dim4/bonuses", token=tok_sec,
            payload={"cycle_id": 1, "faculty_id": 15, "category": "paper_general", "title": "旧论文", "evidence_ref": "DOI:old-2024", "role_factor": 1.0, "effective_date": "2024-05-01"},
        )
        self.assertEqual(c3, 400)

        # Duplicate DOI -> 409
        c4, _ = self._req(
            "POST", "/api/dim4/bonuses", token=tok_sec,
            payload={"cycle_id": 1, "faculty_id": 15, "category": "paper_general", "title": "新论文", "evidence_ref": "DOI:10.9999/uniq-1", "role_factor": 1.0, "effective_date": "2026-06-01"},
        )
        self.assertEqual(c4, 200)
        c5, _ = self._req(
            "POST", "/api/dim4/bonuses", token=tok_sec,
            payload={"cycle_id": 1, "faculty_id": 15, "category": "paper_general", "title": "重复论文", "evidence_ref": "DOI:10.9999/uniq-1", "role_factor": 1.0, "effective_date": "2026-06-01"},
        )
        self.assertEqual(c5, 409)

    def test_xlsx_upload_and_exports_compliance(self) -> None:
        tok_dir, _ = self._login("MZ001")
        xlsx_bytes = _make_minimal_xlsx([
            ["姓名", "日期", "活动类型", "主题", "签到人数", "时长"],
            ["吴昭君", "2026-11-10", "小讲课", "XLSX原生解析验证课程", "6", "35"],
            ["不存在老师", "2026-11-11", "小讲课", "未匹配应被隔离", "6", "35"],
            ["吴昭君", "2026-11-12", "小讲课", "手机号13987654321违规行", "6", "35"],
        ])
        boundary = "----EvalTestBoundary7MA4YWxkTrZu0gW"
        body = (
            f"--{boundary}\r\n"
            'Content-Disposition: form-data; name="cycle_id"\r\n\r\n1\r\n'
            f"--{boundary}\r\n"
            'Content-Disposition: form-data; name="import_type"\r\n\r\nactivities\r\n'
            f"--{boundary}\r\n"
            'Content-Disposition: form-data; name="file"; filename="dingtalk_test.xlsx"\r\n'
            "Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n"
        ).encode("utf-8") + xlsx_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")

        req = urllib.request.Request(
            f"{self.base_url}/api/import/upload",
            data=body,
            headers={"X-Eval-Token": tok_dir, "Content-Type": f"multipart/form-data; boundary={boundary}"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            res = json.loads(resp.read().decode("utf-8"))
        self.assertEqual(res["imported_count"], 1)
        self.assertEqual(res["quarantined_count"], 2)

        # Verify AGENTS.md-compliant de-identified Markdown export
        c_md, md_text = self._req("GET", "/api/export/vault-summary.md?cycle_id=1", token=tok_dir)
        self.assertEqual(c_md, 200)
        assert isinstance(md_text, str)
        self.assertIn("stage: output", md_text)
        self.assertIn("review: pending", md_text)
        self.assertIn("source:", md_text)
        self.assertIn("updated:", md_text)
        self.assertIn("next_review:", md_text)
        self.assertNotIn("13987654321", md_text)

        # Verify internal & redacted CSV exports
        c_csv1, csv1 = self._req("GET", "/api/export/leaderboard.csv?cycle_id=1", token=tok_dir)
        c_csv2, csv2 = self._req("GET", "/api/export/leaderboard.csv?cycle_id=1&redacted=true", token=tok_dir)
        self.assertEqual(c_csv1, 200)
        self.assertEqual(c_csv2, 200)
        assert isinstance(csv1, str) and isinstance(csv2, str)
        self.assertIn("吴昭君", csv1)
        self.assertIn("李俊杰", csv1)
        self.assertIn("公示序号", csv2)
        self.assertIn("已反馈本人(非公示)", csv2)


if __name__ == "__main__":
    unittest.main()
