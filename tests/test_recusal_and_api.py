"""Integration tests for V3 API: emp_code+password login (88888888), password change/reset, 7-admin vs 9-teacher RBAC, anonymous Table A, Table C HTTP 403 recusal, n>=3 privacy, XLSX/CSV/MD IO."""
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


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _build_minimal_inline_xlsx(headers: list[str], rows: list[list[str]]) -> bytes:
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


class TestRecusalAndAPIV3(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.TemporaryDirectory()
        cls.db_path = Path(cls._tmp.name) / "api_v3.db"
        cls.port = _free_port()
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        env = os.environ.copy()
        env["EVAL_DB_PATH"] = str(cls.db_path)
        env["EVAL_SEED_DEMO"] = "1"
        env["AEVAL_EVAL_OPEN_AT"] = "2020-01-01T00:00:00Z"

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

    def _login(self, emp_code: str, password: str = "88888888") -> tuple[str, dict]:
        code, body = self._req("POST", "/api/auth/login", {"emp_code": emp_code, "password": password})
        self.assertEqual(code, 200, f"Login failed for {emp_code}: {body}")
        return body["token"], body["actor"]

    def test_00_password_login_change_and_reset(self) -> None:
        # Wrong password -> HTTP 401
        code_bad, _ = self._req("POST", "/api/auth/login", {"emp_code": "2000725", "password": "wrong"})
        self.assertEqual(code_bad, 401)

        # Default password 88888888 works for 吴柳青 (2004867)
        tok, actor = self._login("2004867", "88888888")
        self.assertEqual(actor["name"], "吴柳青")
        self.assertEqual(actor["title"], "副主任医师")

        # Change password -> old fails, new works
        c_ch, _ = self._req("POST", "/api/auth/change-password", {"old_password": "88888888", "new_password": "newpass123"}, token=tok)
        self.assertEqual(c_ch, 200)
        c_old, _ = self._req("POST", "/api/auth/login", {"emp_code": "2004867", "password": "88888888"})
        self.assertEqual(c_old, 401)
        self._login("2004867", "newpass123")

        # Full admin 李宇 (2000725) resets 吴柳青 password back to 88888888
        dir_tok, _ = self._login("2000725")
        c_rst, _ = self._req("POST", f"/api/roster/{actor['id']}/reset-password", token=dir_tok)
        self.assertEqual(c_rst, 200)
        self._login("2004867", "88888888")

    def test_01_public_anonymous_table_a_and_guardrails(self) -> None:
        # No token required for 17 residents exit evaluation
        code, pub = self._req("GET", "/api/public/roster-for-resident")
        self.assertEqual(code, 200)
        self.assertEqual(len(pub["faculty"]), 16)
        cid = pub["cycle"]["id"]
        wu = next(f for f in pub["faculty"] if f["emp_code"] == "2012541")
        self.assertEqual(wu["name"], "吴昭君")

        blocked, _ = self._req(
            "POST",
            "/api/public/resident-eval",
            {
                "cycle_id": cid,
                "faculty_id": wu["id"],
                "rater_code": "X2026-888",
                "rotation_month": "2026-12",
                "attitude_score": 24,
                "content_score": 23,
                "method_score": 24,
                "effect_score": 23,
                "comments": "带教清晰耐心，模拟演练收获大",
            },
        )
        self.assertEqual(blocked, 401)
        admin_tok, _ = self._login("2004820")
        code_imp, imported = self._req(
            "POST",
            "/api/resident/roster-import",
            {"students": [{"emp_code": "t99001", "name": "测试学员"}]},
            token=admin_tok,
        )
        self.assertEqual(code_imp, 200, imported)
        stu_tok, stu = self._login("t99001")
        self.assertTrue(stu["anon_code"].startswith("AN-"))
        self.assertEqual(len(stu["anon_code"]), 9)
        code, res = self._req(
            "POST",
            "/api/public/resident-eval",
            {
                "cycle_id": cid,
                "faculty_id": wu["id"],
                "rater_code": "X2026-888",
                "rotation_month": "2026-12",
                "attitude_score": 24,
                "content_score": 23,
                "method_score": 24,
                "effect_score": 23,
                "comments": "带教清晰耐心，模拟演练收获大",
            },
            token=stu_tok,
        )
        self.assertEqual(code, 200, res)
        self.assertEqual(res["total_score"], 94.0)
        self.assertEqual(res["rater_code"], stu["anon_code"])

        # Chinese real name in rater_code -> 422
        code_cn, _ = self._req(
            "POST",
            "/api/public/resident-eval",
            {
                "cycle_id": cid, "faculty_id": wu["id"], "rater_code": "张三", "rotation_month": "2026-12",
                "attitude_score": 20, "content_score": 20, "method_score": 20, "effect_score": 20, "comments": "",
            },
        )
        self.assertEqual(code_cn, 422)

        # PII in comments -> 422
        code_pii, _ = self._req(
            "POST",
            "/api/public/resident-eval",
            {
                "cycle_id": cid, "faculty_id": wu["id"], "rater_code": "X2026-889", "rotation_month": "2026-12",
                "attitude_score": 20, "content_score": 20, "method_score": 20, "effect_score": 20, "comments": "电话 13812345678",
            },
        )
        self.assertEqual(code_pii, 422)

    def test_02_strict_7_admin_vs_9_teacher_rbac(self) -> None:
        # 黄晓敏 (2007112) is NOT in the 7 full-permission admins -> strictly teacher!
        h_tok, h_act = self._login("2007112")
        self.assertEqual(h_act["system_role"], "teacher")
        _, cyc = self._req("GET", "/api/cycles", token=h_tok)
        cid = cyc["cycles"][0]["id"]

        # Blocked from Table A list, Table C review queue, exports, roster create
        self.assertEqual(self._req("GET", f"/api/table-a?cycle_id={cid}", token=h_tok)[0], 403)
        self.assertEqual(self._req("GET", f"/api/cross-review/queue?cycle_id={cid}", token=h_tok)[0], 403)
        self.assertEqual(self._req("GET", f"/api/export/leaderboard.csv?cycle_id={cid}", token=h_tok)[0], 403)
        self.assertEqual(self._req("GET", f"/api/reports/personal/1?cycle_id={cid}", token=h_tok)[0], 403)

        # Allowed: own Table B self-eval & colleague peer-eval & own personal report
        self.assertEqual(self._req("GET", f"/api/reports/personal/{h_act['id']}?cycle_id={cid}", token=h_tok)[0], 200)
        self.assertEqual(
            self._req(
                "POST", "/api/table-b",
                {"cycle_id": cid, "faculty_id": h_act["id"], "eval_type": "peer",
                 "investment_score": 25, "ability_score": 35, "research_collab_score": 16, "ethics_score": 9, "comments": ""},
                token=h_tok,
            )[0],
            403,
        )
        code_ok, res = self._req(
            "POST", "/api/table-b",
            {"cycle_id": cid, "faculty_id": 1, "eval_type": "peer",
             "investment_score": 27, "ability_score": 37, "research_collab_score": 18, "ethics_score": 10, "comments": "认真"},
            token=h_tok,
        )
        self.assertEqual(code_ok, 200, res)

        # Verify all 7 full-permission admins can access full leaderboard (16 rows)
        for admin_code in ("2000725", "2003819", "2006022", "2004868", "2010384", "2006063", "2004820"):
            a_tok, _ = self._login(admin_code)
            c, ev = self._req("GET", f"/api/evaluation?cycle_id={cid}", token=a_tok)
            self.assertEqual(c, 200)
            self.assertEqual(len(ev["leaderboard"]), 16, f"Admin {admin_code} should see all 16 faculty")

    def test_03_table_c_recusal_403_and_evidence_gate(self) -> None:
        sec_tok, _ = self._login("2004868")  # 王静 (entry admin)
        dir_tok, _ = self._login("2000725")  # 李宇 (基地主任；普通带教终审，以及徐时好的基地侧)
        sup_tok, _ = self._login("2003819")  # 韩晓东 (不再是基地侧签核人)
        xu_tok, xu_act = self._login("2006022")  # 徐时好 (教管基地侧签核人，不能自签)
        edu_tok, _ = self._login("EDU001")   # 科教科复核员
        _, cyc = self._req("GET", "/api/cycles", token=sec_tok)
        cid = cyc["cycles"][0]["id"]

        code, q = self._req("GET", f"/api/cross-review/queue?cycle_id={cid}", token=sec_tok)
        self.assertEqual(code, 200)
        wj_tc = next(c for c in q["table_c"] if c["faculty_name"] == "王静")

        # 王静 self-review blocked 403
        code_403, body_403 = self._req(
            "POST", f"/api/table-c/{wj_tc['id']}/review",
            {"decision": "approved", "review_note": "自审尝试"}, token=sec_tok,
        )
        self.assertEqual(code_403, 403)
        self.assertIn("利益回避", body_403["detail"])

        # 李宇 and 韩晓东 are not the base-side signer for 王静.
        self.assertEqual(self._req(
            "POST", f"/api/table-c/{wj_tc['id']}/review",
            {"decision": "approved", "review_note": "李宇不能代签王静"}, token=dir_tok,
        )[0], 403)
        self.assertEqual(self._req(
            "POST", f"/api/table-c/{wj_tc['id']}/review",
            {"decision": "approved", "review_note": "韩晓东不再签核"}, token=sup_tok,
        )[0], 403)

        # 徐时好 first half-sign on 王静 stays pending_cross_review until EDU001 co-signs.
        code_ok, body_ok = self._req(
            "POST", f"/api/table-c/{wj_tc['id']}/review",
            {"decision": "approved", "review_note": "基地侧初签通过"}, token=xu_tok,
        )
        self.assertEqual(code_ok, 200, body_ok)
        self.assertEqual(body_ok["review_status"], "pending_cross_review")
        self.assertEqual(body_ok["rev_base_code"], "2006022")

        # Same-side re-click by 徐时好 MUST NOT satisfy EDU001 side.
        code_dup, body_dup = self._req(
            "POST", f"/api/table-c/{wj_tc['id']}/review",
            {"decision": "approved", "review_note": "同侧重复签"}, token=xu_tok,
        )
        self.assertEqual(code_dup, 200, body_dup)
        self.assertEqual(body_dup["review_status"], "pending_cross_review")
        self.assertEqual(body_dup["rev_base_code"], "2006022")

        # Verify 王静 Table C score is still withheld before EDU001 co-sign
        _, ev_half = self._req("GET", f"/api/evaluation?cycle_id={cid}", token=dir_tok)
        wj_ev_half = next(r for r in ev_half["leaderboard"] if r["name"] == "王静")
        self.assertEqual(wj_ev_half["table_c"]["review_status"], "pending_cross_review")
        self.assertIsNone(wj_ev_half["table_c"]["score"])

        # EDU001 second half-sign -> dual-sign complete -> approved!
        code_edu, body_edu = self._req(
            "POST", f"/api/table-c/{wj_tc['id']}/review",
            {"decision": "approved", "review_note": "科教科联合复核通过"}, token=edu_tok,
        )
        self.assertEqual(code_edu, 200, body_edu)
        self.assertEqual(body_edu["review_status"], "approved")
        _, ev_done = self._req("GET", f"/api/evaluation?cycle_id={cid}", token=dir_tok)
        wj_ev_done = next(r for r in ev_done["leaderboard"] if r["name"] == "王静")
        self.assertEqual(wj_ev_done["table_c"]["review_status"], "approved")
        self.assertIsNotNone(wj_ev_done["table_c"]["score"])

        # Modifying any module after approval resets dual signatures and reverts to pending
        self._req(
            "PATCH", "/api/table-c/module",
            {"cycle_id": cid, "faculty_id": wj_ev_done["faculty_id"], "module": "ethics", "ethics_deduct": 0.0, "ethics_note": "复查无违规"},
            token=xu_tok,
        )
        _, ev_mod = self._req("GET", f"/api/evaluation?cycle_id={cid}", token=dir_tok)
        wj_ev_mod = next(r for r in ev_mod["leaderboard"] if r["name"] == "王静")
        self.assertEqual(wj_ev_mod["table_c"]["review_status"], "pending_cross_review")

        # 徐时好 edits ethics on 黄晓敏 (id=8) -> 200; blocked on norm_exam -> 403; blocked on self -> 403
        c_patch_ok, p_ok = self._req(
            "PATCH", "/api/table-c/module",
            {"cycle_id": cid, "faculty_id": 8, "module": "ethics", "ethics_deduct": 1.0, "ethics_note": "调休记录微瑕扣1分"},
            token=xu_tok,
        )
        self.assertEqual(c_patch_ok, 200, p_ok)
        self.assertEqual(p_ok["ethics_awareness"], 9.0)
        self.assertEqual(self._req(
            "PATCH", "/api/table-c/module",
            {"cycle_id": cid, "faculty_id": 8, "module": "norm_exam", "exam_deduct": 1.0, "norm_deduct": 0.0, "norm_note": ""},
            token=xu_tok,
        )[0], 403)
        self.assertEqual(self._req(
            "PATCH", "/api/table-c/module",
            {"cycle_id": cid, "faculty_id": xu_act["id"], "module": "ethics", "ethics_deduct": 0.0, "ethics_note": ""},
            token=xu_tok,
        )[0], 403)

        # 李宇本人仍只由科教科独立复核。韩晓东、徐时好都不能签李宇。
        _, all_tc = self._req("GET", f"/api/table-c?cycle_id={cid}", token=dir_tok)
        li_tc = next(c for c in all_tc["records"] if c["faculty_name"] == "李宇")
        self.assertEqual(self._req(
            "POST", f"/api/table-c/{li_tc['id']}/review",
            {"decision": "approved", "review_note": "韩晓东不能签李宇"}, token=sup_tok,
        )[0], 403)
        self.assertEqual(self._req(
            "POST", f"/api/table-c/{li_tc['id']}/review",
            {"decision": "approved", "review_note": "徐时好不能签李宇"}, token=xu_tok,
        )[0], 403)
        self.assertEqual(self._req(
            "POST", f"/api/table-c/{li_tc['id']}/review",
            {"decision": "approved", "review_note": "科教科独立复核"}, token=edu_tok,
        )[0], 200)

        # 徐时好本人由李宇 + 科教科双签，不能自签。签完后由科教科恢复为已通过。
        xu_tc = next(c for c in all_tc["records"] if c["faculty_name"] == "徐时好")
        self.assertEqual(self._req(
            "POST", f"/api/table-c/{xu_tc['id']}/review",
            {"decision": "approved", "review_note": "不能自签"}, token=xu_tok,
        )[0], 403)
        code_xu_base, body_xu_base = self._req(
            "POST", f"/api/table-c/{xu_tc['id']}/review",
            {"decision": "approved", "review_note": "李宇签徐时好"}, token=dir_tok,
        )
        self.assertEqual(code_xu_base, 200, body_xu_base)
        self.assertEqual(body_xu_base["review_status"], "pending_cross_review")
        self.assertEqual(body_xu_base["rev_base_code"], "2000725")
        code_xu_edu, body_xu_edu = self._req(
            "POST", f"/api/table-c/{xu_tc['id']}/review",
            {"decision": "approved", "review_note": "科教科签徐时好"}, token=edu_tok,
        )
        self.assertEqual(code_xu_edu, 200, body_xu_edu)
        self.assertEqual(body_xu_edu["review_status"], "approved")
        self.assertEqual(body_xu_edu["rev_base_code"], "2000725")
        self.assertEqual(body_xu_edu["rev_edu_code"], "EDU001")

        # 韩晓东与其他教管一样由徐时好 + 科教科双签。
        han_tc = next(c for c in all_tc["records"] if c["faculty_name"] == "韩晓东")
        self.assertEqual(self._req(
            "POST", f"/api/table-c/{han_tc['id']}/review",
            {"decision": "approved", "review_note": "韩晓东不能自签"}, token=sup_tok,
        )[0], 403)
        code_han, body_han = self._req(
            "POST", f"/api/table-c/{han_tc['id']}/review",
            {"decision": "approved", "review_note": "徐时好签韩晓东"}, token=xu_tok,
        )
        self.assertEqual(code_han, 200, body_han)
        self.assertEqual(body_han["review_status"], "pending_cross_review")
        self.assertEqual(body_han["rev_base_code"], "2006022")
        code_han_edu, body_han_edu = self._req(
            "POST", f"/api/table-c/{han_tc['id']}/review",
            {"decision": "approved", "review_note": "科教科签韩晓东"}, token=edu_tok,
        )
        self.assertEqual(code_han_edu, 200, body_han_edu)
        self.assertEqual(body_han_edu["review_status"], "approved")

        # 普通带教（黄晓敏 id=8）终审仍是李宇，徐时好不能终审。
        huang_tc = next(c for c in all_tc["records"] if c["faculty_name"] == "黄晓敏")
        self.assertEqual(self._req(
            "POST", f"/api/table-c/{huang_tc['id']}/review",
            {"decision": "approved", "review_note": "徐时好不终审普通带教"}, token=xu_tok,
        )[0], 403)

        # Table C < 70 without notes no longer blocks. 李宇 can still approve an ordinary teacher.
        code_low, body_low = self._req(
            "POST", "/api/table-c",
            {
                "cycle_id": cid, "faculty_id": 14,
                "ethics_deduct": 5, "ethics_note": "",
                "sched_status": "正常排课", "n_skill": 0, "n_round": 1, "n_case": 1, "n_lecture": 1, "n_super": 0,
                "research_detail": "", "research_score": 0, "act_note": "",
                "exam_deduct": 10, "norm_deduct": 5, "norm_note": "",
                "meeting_attend": "否", "meeting_deduct": 0, "meeting_note": "",
                "super_raw": "9.5", "super_note": "",
                "veto_flag": False, "evidence_note": "",
            },
            token=dir_tok,
        )
        self.assertEqual(code_low, 200, body_low)
        self.assertLess(body_low["mgmt_total"], 70.0)
        self.assertTrue(body_low["missing_evidence"])
        self.assertEqual(body_low["review_status"], "approved")

        # >=85 with empty notes also approves under the existing signer rule.
        self._req(
            "PATCH", "/api/table-c/module",
            {"cycle_id": cid, "faculty_id": 8, "module": "ethics", "ethics_deduct": 0, "ethics_note": ""},
            token=xu_tok,
        )
        code_hi, up_res = self._req(
            "POST", "/api/table-c",
            {
                "cycle_id": cid, "faculty_id": 8,
                "ethics_deduct": 0, "ethics_note": "",
                "sched_status": "正常排课", "n_skill": 4, "n_round": 1, "n_case": 0, "n_lecture": 0, "n_super": 0,
                "research_detail": "", "research_score": 10, "act_note": "",
                "exam_deduct": 0, "norm_deduct": 0, "norm_note": "",
                "meeting_attend": "否", "meeting_deduct": 0, "meeting_note": "",
                "super_raw": "15", "super_note": "",
                "veto_flag": False, "evidence_note": "",
            },
            token=dir_tok,
        )
        self.assertEqual(code_hi, 200, up_res)
        self.assertGreaterEqual(up_res["mgmt_total"], 85.0)
        self.assertTrue(up_res["missing_evidence"])
        self.assertEqual(up_res["review_status"], "approved")
        code_hi_review, body_hi_review = self._req(
            "POST", f"/api/table-c/{up_res['id']}/review",
            {"decision": "approved", "review_note": ""}, token=dir_tok,
        )
        self.assertEqual(code_hi_review, 200, body_hi_review)
        self.assertEqual(body_hi_review["review_status"], "approved")

    def test_04_personal_pdca_n_ge_3_masking(self) -> None:
        ljj_tok, ljj = self._login("2019222")  # 李俊杰 (n=2 < 3)
        _, cyc = self._req("GET", "/api/cycles", token=ljj_tok)
        cid = cyc["cycles"][0]["id"]
        code, rep = self._req("GET", f"/api/reports/personal/{ljj['id']}?cycle_id={cid}", token=ljj_tok)
        self.assertEqual(code, 200)
        self.assertEqual(rep["faculty"]["table_a"]["valid_count"], 2)
        self.assertEqual(rep["resident_comments"], [])

        xu_tok, xu = self._login("2006022")  # 徐时好 (n=3 >= 3)
        code, rep_xu = self._req("GET", f"/api/reports/personal/{xu['id']}?cycle_id={cid}", token=xu_tok)
        self.assertEqual(code, 200)
        self.assertGreaterEqual(len(rep_xu["resident_comments"]), 1)

    def test_05_xlsx_import_and_exports(self) -> None:
        dir_tok, _ = self._login("2000725")
        _, cyc = self._req("GET", "/api/cycles", token=dir_tok)
        cid = cyc["cycles"][0]["id"]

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
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "X-Eval-Token": dir_tok},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            imp = json.loads(resp.read().decode("utf-8"))
        self.assertEqual(imp["imported_count"], 1)
        self.assertEqual(imp["quarantined_count"], 1)

        # Redacted/anonymized export must contain ZERO emp_code and ZERO real names!
        _, pub_r = self._req("GET", "/api/roster?include_inactive=true", token=dir_tok)
        code, csv_anon = self._req("GET", f"/api/export/leaderboard.csv?cycle_id={cid}&redacted=true", token=dir_tok)
        self.assertEqual(code, 200)
        self.assertIn("匿名师资-", csv_anon)
        self.assertIn("已反馈本人(非公示)", csv_anon)
        for f in pub_r["roster"]:
            self.assertNotIn(f["emp_code"], csv_anon, f"Anonymized CSV leaked emp_code {f['emp_code']}")
            self.assertNotIn(f["name"], csv_anon, f"Anonymized CSV leaked faculty name {f['name']}")

        # Honor roll export shows 优秀/良好 names ONLY, without emp_codes or scores
        code_h, csv_honor = self._req("GET", f"/api/export/leaderboard.csv?cycle_id={cid}&mode=honor_roll", token=dir_tok)
        self.assertEqual(code_h, 200)
        for f in pub_r["roster"]:
            self.assertNotIn(f["emp_code"], csv_honor, f"Honor roll CSV leaked emp_code {f['emp_code']}")
        self.assertIn("徐时好", csv_honor)
        self.assertNotIn("任晓听", csv_honor)

        code, md = self._req("GET", f"/api/export/vault-summary.md?cycle_id={cid}", token=dir_tok)
        self.assertEqual(code, 200)
        self.assertIn("review: pending", md)
        self.assertIn("10 项核心维度均分", md)


class TestCleanInitialBootAPI(unittest.TestCase):
    def test_clean_default_startup_and_auto_ranking_on_submit(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            db_path = Path(td) / "clean_api.db"
            port = _free_port()
            base_url = f"http://127.0.0.1:{port}"
            env = os.environ.copy()
            env["EVAL_DB_PATH"] = str(db_path)
            env["AEVAL_EVAL_OPEN_AT"] = "2020-01-01T00:00:00Z"
            env.pop("EVAL_SEED_DEMO", None)

            proc = subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
                cwd=str(Path(__file__).resolve().parent.parent),
                env=env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            try:
                deadline = time.time() + 15
                while time.time() < deadline:
                    try:
                        with urllib.request.urlopen(f"{base_url}/api/health", timeout=1) as resp:
                            if resp.status == 200:
                                break
                    except Exception:
                        time.sleep(0.2)
                else:
                    raise RuntimeError("Clean API server failed to start")

                def req(method: str, path: str, payload: dict | None = None, token: str | None = None):
                    data = json.dumps(payload).encode("utf-8") if payload is not None else None
                    headers = {"Content-Type": "application/json"}
                    if token:
                        headers["X-Eval-Token"] = token
                    r = urllib.request.Request(f"{base_url}{path}", data=data, headers=headers, method=method)
                    with urllib.request.urlopen(r, timeout=10) as resp:
                        return resp.status, json.loads(resp.read().decode("utf-8"))

                _, login_dir = req("POST", "/api/auth/login", {"emp_code": "2000725", "password": "88888888"})
                dir_tok = login_dir["token"]
                _, cyc = req("GET", "/api/cycles", token=dir_tok)
                cid = cyc["cycles"][0]["id"]

                # Clean initial state: 16 faculty, 0 ranked, 0 Table A, all 待评
                _, ev0 = req("GET", f"/api/evaluation?cycle_id={cid}", token=dir_tok)
                self.assertEqual(ev0["summary"]["faculty_count"], 16)
                self.assertEqual(ev0["summary"]["ranked_count"], 0)
                self.assertEqual(ev0["summary"]["valid_resident_eval_total"], 0)
                self.assertEqual(ev0["summary"]["data_insufficient_count"], 0)
                self.assertTrue(all(r["grade"] == "待评" and r["rank"] is None and r["weighted_total"] is None for r in ev0["leaderboard"]))

                # Logged-in resident submits Table A. Old no-login posts are rejected.
                _, pub = req("GET", "/api/public/roster-for-resident")
                hx = next(f for f in pub["faculty"] if f["emp_code"] == "2007112")
                _, admin = req("POST", "/api/auth/login", {"emp_code": "2004820", "password": "88888888"})
                req("POST", "/api/resident/roster-import", {
                    "students": [{"emp_code": "t99001", "name": "测试学员"}],
                }, token=admin["token"])
                _, stu = req("POST", "/api/auth/login", {"emp_code": "t99001", "password": "88888888"})
                for i in range(3):
                    req("POST", "/api/public/resident-eval", {
                        "cycle_id": cid, "faculty_id": hx["id"], "rater_code": f"X2026-10{i}",
                        "rotation_month": "2026-12", "attitude_score": 23, "content_score": 23,
                        "method_score": 23, "effect_score": 23, "comments": "",
                    }, token=stu["token"])
                _, login_hx = req("POST", "/api/auth/login", {"emp_code": "2007112", "password": "88888888"})
                req("POST", "/api/table-b", {
                    "cycle_id": cid, "faculty_id": hx["id"], "eval_type": "self",
                    "investment_score": 27, "ability_score": 37, "research_collab_score": 18, "ethics_score": 10, "comments": "",
                }, token=login_hx["token"])
                req("POST", "/api/table-c", {
                    "cycle_id": cid, "faculty_id": hx["id"],
                    "ethics_deduct": 0, "ethics_note": "无违规",
                    "sched_status": "正常排课", "n_skill": 5, "research_score": 10,
                    "exam_deduct": 0, "norm_deduct": 0, "meeting_attend": "否",
                    "super_raw": "14", "veto_flag": False, "evidence_note": "现场督导依据",
                }, token=dir_tok)

                _, ev1 = req("GET", f"/api/evaluation?cycle_id={cid}", token=dir_tok)
                self.assertEqual(ev1["summary"]["ranked_count"], 1)
                self.assertEqual(ev1["summary"]["excellent_cap"], 1)
                hx_row = next(r for r in ev1["leaderboard"] if r["faculty_id"] == hx["id"])
                self.assertEqual(hx_row["rank"], 1)
                self.assertIsNotNone(hx_row["table_b"]["self_score"])
                expected_total = round(
                    0.5 * hx_row["table_a"]["effective_score"] + 0.5 * hx_row["table_c"]["score"],
                    1,
                )
                self.assertAlmostEqual(hx_row["weighted_total"], expected_total, places=1)
                self.assertFalse(any("自评与同行" in w or "同行互评不足" in w for w in hx_row["warnings"]))
                self.assertEqual(hx_row["grade"], "优秀")
            finally:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except Exception:
                    proc.kill()


if __name__ == "__main__":
    unittest.main()
