"""Integration tests for V2 API: anonymous Table A, Table B self/peer, Table C HTTP 403 recusal, n>=3 privacy, XLSX/CSV import & exports."""
from __future__ import annotations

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


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _build_minimal_inline_xlsx(headers: list[str], rows: list[list[str]]) -> bytes:
    """Build a valid minimal .xlsx with inlineStr (matching uploaded Excel format) + banner row."""
    import io

    def _cell(ref: str, val: str) -> str:
        return f'<c r="{ref}" t="inlineStr"><is><t>{val}</t></is></c>'

    xml_rows = ['<row r="1"><c r="A1" t="inlineStr"><is><t>温州市中心医院麻醉基地测试表</t></is></c></row>']
    hdr_cells = "".join(_cell(f"{chr(65 + i)}2", h) for i, h in enumerate(headers))
    xml_rows.append(f'<row r="2">{hdr_cells}</row>')
    for r_idx, r in enumerate(rows, start=3):
        cells = "".join(_cell(f"{chr(65 + i)}{r_idx}", str(v)) for i, v in enumerate(r))
        xml_rows.append(f'<row r="{r_idx}">{cells}</row>')

    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f"<sheetData>{''.join(xml_rows)}</sheetData></worksheet>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml.encode("utf-8"))
    return buf.getvalue()


class TestRecusalAndAPIV2(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.TemporaryDirectory()
        cls.db_path = Path(cls._tmp.name) / "api_v2.db"
        cls.port = _free_port()
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        env = os.environ.copy()
        env["EVAL_DB_PATH"] = str(cls.db_path)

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

    def _req(
        self,
        method: str,
        path: str,
        payload: dict | None = None,
        token: str | None = None,
    ) -> tuple[int, dict | str]:
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        headers = {"Content-Type": "application/json"}
        if token:
            headers["X-Eval-Token"] = token
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                raw = resp.read().decode("utf-8")
                ct = resp.headers.get("Content-Type", "")
                return resp.status, json.loads(raw) if "application/json" in ct else raw
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8")
            try:
                return e.code, json.loads(raw)
            except Exception:
                return e.code, raw

    def _login(self, emp_code: str) -> tuple[str, dict]:
        code, body = self._req("POST", "/api/auth/login", {"emp_code": emp_code})
        self.assertEqual(code, 200, f"Login failed for {emp_code}: {body}")
        return body["token"], body["actor"]

    def test_01_public_anonymous_table_a_and_guardrails(self) -> None:
        # No token required to fetch minimal faculty roster for QR form
        code, pub = self._req("GET", "/api/public/roster-for-resident")
        self.assertEqual(code, 200)
        self.assertEqual(len(pub["faculty"]), 16)
        cid = pub["cycle"]["id"]
        wu = next(f for f in pub["faculty"] if f["name"] == "吴昭君")

        # Valid anonymous submission
        code, res = self._req(
            "POST",
            "/api/public/resident-eval",
            {
                "cycle_id": cid,
                "faculty_id": wu["id"],
                "rater_code": "X2026-888",
                "rotation_month": "2026-10",
                "attitude_score": 24,
                "content_score": 23,
                "method_score": 24,
                "effect_score": 23,
                "comments": "带教清晰耐心，模拟演练收获大",
            },
        )
        self.assertEqual(code, 200, res)
        self.assertEqual(res["total_score"], 94.0)

        # Chinese real name in rater_code -> rejected 422
        code_cn, _ = self._req(
            "POST",
            "/api/public/resident-eval",
            {
                "cycle_id": cid,
                "faculty_id": wu["id"],
                "rater_code": "张三",
                "rotation_month": "2026-10",
                "attitude_score": 20,
                "content_score": 20,
                "method_score": 20,
                "effect_score": 20,
                "comments": "",
            },
        )
        self.assertEqual(code_cn, 422)

        # Patient phone PII in comments -> rejected 422
        code_pii, _ = self._req(
            "POST",
            "/api/public/resident-eval",
            {
                "cycle_id": cid,
                "faculty_id": wu["id"],
                "rater_code": "X2026-889",
                "rotation_month": "2026-10",
                "attitude_score": 20,
                "content_score": 20,
                "method_score": 20,
                "effect_score": 20,
                "comments": "联系电话 13812345678",
            },
        )
        self.assertEqual(code_pii, 422)

        # Ordinary teacher cannot view raw Table A records (403)
        t_tok, _ = self._login("MZ014")
        code_forbid, _ = self._req("GET", f"/api/table-a?cycle_id={cid}", token=t_tok)
        self.assertEqual(code_forbid, 403)

    def test_02_table_b_self_and_peer_isolation(self) -> None:
        t_tok, actor = self._login("MZ014")  # 任晓听
        code, cyc = self._req("GET", "/api/cycles", token=t_tok)
        cid = cyc["cycles"][0]["id"]

        # Self-eval for another faculty -> 403
        code_bad_self, _ = self._req(
            "POST",
            "/api/table-b",
            {
                "cycle_id": cid,
                "faculty_id": 1,
                "eval_type": "self",
                "investment_score": 25,
                "ability_score": 35,
                "research_collab_score": 16,
                "ethics_score": 9,
                "comments": "bad",
            },
            token=t_tok,
        )
        self.assertEqual(code_bad_self, 403)

        # Peer-eval for self -> 403
        code_self_peer, _ = self._req(
            "POST",
            "/api/table-b",
            {
                "cycle_id": cid,
                "faculty_id": actor["id"],
                "eval_type": "peer",
                "investment_score": 25,
                "ability_score": 35,
                "research_collab_score": 16,
                "ethics_score": 9,
                "comments": "bad",
            },
            token=t_tok,
        )
        self.assertEqual(code_self_peer, 403)

        # Valid peer-eval for another faculty -> 200
        code_ok, res = self._req(
            "POST",
            "/api/table-b",
            {
                "cycle_id": cid,
                "faculty_id": 1,
                "eval_type": "peer",
                "investment_score": 27,
                "ability_score": 37,
                "research_collab_score": 18,
                "ethics_score": 10,
                "comments": "带教认真",
            },
            token=t_tok,
        )
        self.assertEqual(code_ok, 200, res)
        self.assertEqual(res["total_score"], 92.0)

    def test_03_table_c_recusal_403_and_evidence_gate(self) -> None:
        sec_tok, _ = self._login("MZ003")  # 王静 (Secretary & teaching group)
        dir_tok, _ = self._login("MZ001")  # 李宇 (Base Director)
        code, cyc = self._req("GET", "/api/cycles", token=sec_tok)
        cid = cyc["cycles"][0]["id"]

        # Fetch pending Table C queue (contains 王静's seeded pending_cross_review record)
        code, q = self._req("GET", f"/api/cross-review/queue?cycle_id={cid}", token=sec_tok)
        self.assertEqual(code, 200)
        self.assertGreaterEqual(len(q["table_c"]), 1)
        wj_tc = next(c for c in q["table_c"] if c["faculty_name"] == "王静")

        # Secretary 王静 attempting to approve own Table C -> HTTP 403 recusal!
        code_403, body_403 = self._req(
            "POST",
            f"/api/table-c/{wj_tc['id']}/review",
            {"decision": "approved", "review_note": "自审尝试"},
            token=sec_tok,
        )
        self.assertEqual(code_403, 403)
        self.assertIn("利益回避", body_403["detail"])

        # Base Director 李宇 approving 王静's Table C -> HTTP 200!
        code_ok, body_ok = self._req(
            "POST",
            f"/api/table-c/{wj_tc['id']}/review",
            {"decision": "approved", "review_note": "基地主任交叉复核通过"},
            token=dir_tok,
        )
        self.assertEqual(code_ok, 200, body_ok)
        self.assertEqual(body_ok["review_status"], "approved")

        # Table C < 70 without evidence_note -> HTTP 422!
        code_low, _ = self._req(
            "POST",
            "/api/table-c",
            {
                "cycle_id": cid,
                "faculty_id": 14,
                "ethics_awareness": 10,
                "teaching_activity": 15,
                "teaching_norm": 15,
                "meeting_coop": 5,
                "supervision_cap": 10,
                "research_dev": 5,
                "bonus_score": 0,
                "veto_flag": False,
                "evidence_note": "",
            },
            token=dir_tok,
        )
        self.assertEqual(code_low, 422)

    def test_04_personal_pdca_anonymity_and_n_ge_3_masking(self) -> None:
        # 李俊杰 (MZ016) has valid_count = 2 (<3) -> resident_comments MUST be []
        ljj_tok, ljj = self._login("MZ016")
        code, cyc = self._req("GET", "/api/cycles", token=ljj_tok)
        cid = cyc["cycles"][0]["id"]

        code, rep = self._req("GET", f"/api/reports/personal/{ljj['id']}?cycle_id={cid}", token=ljj_tok)
        self.assertEqual(code, 200)
        self.assertEqual(rep["faculty"]["table_a"]["valid_count"], 2)
        self.assertEqual(rep["resident_comments"], [])

        # Ordinary teacher cannot view another teacher's PDCA -> 403
        code_forbid, _ = self._req("GET", f"/api/reports/personal/1?cycle_id={cid}", token=ljj_tok)
        self.assertEqual(code_forbid, 403)

        # 徐时好 (MZ002) has valid_count = 3 (>=3) -> resident_comments released
        xu_tok, xu = self._login("MZ002")
        code, rep_xu = self._req("GET", f"/api/reports/personal/{xu['id']}?cycle_id={cid}", token=xu_tok)
        self.assertEqual(code, 200)
        self.assertGreaterEqual(len(rep_xu["resident_comments"]), 1)

    def test_05_xlsx_import_and_exports_with_vault_yaml(self) -> None:
        dir_tok, _ = self._login("MZ001")
        code, cyc = self._req("GET", "/api/cycles", token=dir_tok)
        cid = cyc["cycles"][0]["id"]

        # Upload native inlineStr .xlsx for Table A (1 valid row + 1 Chinese-rater-code quarantine row)
        xlsx_bytes = _build_minimal_inline_xlsx(
            ["评价人编号", "教师姓名", "轮转月份", "带教态度(25)", "带教内容(25)", "教学方法(25)", "教学效果(25)", "意见建议"],
            [
                ["X2026-991", "吴昭君", "2026-11", "23", "23", "22", "23", "临床带教细致"],
                ["王小明", "吴昭君", "2026-11", "20", "20", "20", "20", "含中文姓名应被隔离"],
            ],
        )
        boundary = "----AnesthTestBoundary"
        body = (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="cycle_id"\r\n\r\n{cid}\r\n'
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="import_type"\r\n\r\ntable_a\r\n'
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="test_table_a.xlsx"\r\n'
            f"Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n"
        ).encode("utf-8") + xlsx_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")

        req = urllib.request.Request(
            f"{self.base_url}/api/import/upload",
            data=body,
            headers={
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "X-Eval-Token": dir_tok,
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            imp = json.loads(resp.read().decode("utf-8"))
        self.assertEqual(imp["imported_count"], 1)
        self.assertEqual(imp["quarantined_count"], 1)

        # Verify CSV (internal & redacted), monthly allowance, and Vault Markdown (5-field YAML)
        code, csv_full = self._req("GET", f"/api/export/leaderboard.csv?cycle_id={cid}", token=dir_tok)
        self.assertEqual(code, 200)
        self.assertIn("学员评价均分(40%)", csv_full)
        self.assertIn("教管评价得分(40%)", csv_full)
        self.assertIn("处理建议", csv_full)

        code, csv_pub = self._req("GET", f"/api/export/leaderboard.csv?cycle_id={cid}&redacted=true", token=dir_tok)
        self.assertEqual(code, 200)
        self.assertIn("已反馈本人(非公示)", csv_pub)
        self.assertNotIn("年度加权总分", csv_pub)

        code, md = self._req("GET", f"/api/export/vault-summary.md?cycle_id={cid}", token=dir_tok)
        self.assertEqual(code, 200)
        self.assertIn("stage: output", md)
        self.assertIn("review: pending", md)
        self.assertIn("source:", md)
        self.assertIn("updated:", md)
        self.assertIn("next_review:", md)
        self.assertIn("10 项核心维度均分", md)
        self.assertIn("学员评价·带教态度", md)
        self.assertIn("教管·教研与发展", md)


if __name__ == "__main__":
    unittest.main()
