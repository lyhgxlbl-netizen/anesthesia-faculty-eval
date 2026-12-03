"""Playwright Headless Chromium E2E test for V3: Login Gate (emp_code + 88888888), 17 Residents No-Login Exit Eval, 7-Admin vs 9-Teacher RBAC, Full-Stack + Zero-CDN WeChat SPA."""
from __future__ import annotations

import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT_DIR = Path(__file__).resolve().parent.parent
ARTIFACT_DIR = Path(
    os.environ.get(
        "E2E_SCREENSHOT_DIR",
        "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/84e78daa-f761-4ff7-b35f-e35a325916de",
    )
)


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def run_e2e() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "e2e_v3.db"
        port = _free_port()
        url = f"http://127.0.0.1:{port}"
        env = os.environ.copy()
        env["EVAL_DB_PATH"] = str(db_path)

        proc = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
            cwd=str(ROOT_DIR),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        try:
            deadline = time.time() + 15
            while time.time() < deadline:
                try:
                    with urllib.request.urlopen(f"{url}/api/health", timeout=1) as r:
                        if r.status == 200:
                            break
                except Exception:
                    time.sleep(0.2)
            else:
                raise RuntimeError("Server failed to start for E2E")

            console_errors: list[str] = []
            page_errors: list[str] = []

            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True)

                # ==================== Part 1: Full-Stack App ====================
                context = browser.new_context(viewport={"width": 1280, "height": 840})
                page = context.new_page()
                page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
                page.on("pageerror", lambda err: page_errors.append(str(err)))

                # 1. Landing opens directly on Login Gate
                page.goto(url, wait_until="networkidle")
                page.wait_for_selector("#form-login")
                gate_text = page.locator("body").inner_text()
                assert "17位在培规培学员专用" in gate_text and "88888888" in gate_text

                # 2. Resident No-Login Exit Evaluation Flow
                page.click("#btn-enter-resident")
                page.wait_for_selector("#form-table-a")
                assert page.locator("#nav-strip").is_hidden(), "Residents must not see admin nav tabs"
                # Pick 2012541 吴昭君 (option containing 2012541)
                wu_val = page.locator('#form-table-a select[name="faculty_id"] option', has_text="2012541 吴昭君").get_attribute("value")
                page.select_option('#form-table-a select[name="faculty_id"]', wu_val)
                page.fill('#form-table-a input[name="rater_code"]', "X2026-777")
                page.click('#form-table-a button[type="submit"]')
                page.wait_for_selector(".toast.ok")
                assert "匿名入库" in page.locator(".toast.ok").first.inner_text()
                page.click("#btn-logout")
                page.wait_for_selector("#form-login")

                # 3. Login as Regular Teacher 黄晓敏 (2007112) -> strictly 2 tabs ONLY!
                page.fill("#inp-emp", "2007112")
                page.fill("#inp-pwd", "88888888")
                page.click('#form-login button[type="submit"]')
                page.wait_for_selector('svg[aria-label="三方评价雷达图"]')
                tab_count = page.locator("#nav-tabs .nav-btn").count()
                assert tab_count == 2, f"Regular teacher must only see 2 tabs, saw {tab_count}"
                assert "2007112 黄晓敏" in page.locator("body").inner_text()
                page.screenshot(path=str(ARTIFACT_DIR / "e2e_personal_pdca.png"), full_page=False)
                page.click("#btn-logout")
                page.wait_for_selector("#form-login")

                # 4. Login as Full Admin 王静 (2004868) -> Table C recusal HTTP 403
                page.fill("#inp-emp", "2004868")
                page.fill("#inp-pwd", "88888888")
                page.click('#form-login button[type="submit"]')
                page.wait_for_selector("table tbody tr")
                page.click('[data-tab="table_c"]')
                page.wait_for_selector('[data-rev-tc]')
                page.locator('[data-rev-tc][data-dec="approved"]').first.click()
                page.wait_for_selector(".toast.warn")
                assert "利益回避" in page.locator(".toast.warn").last.inner_text()
                page.click("#btn-logout")
                page.wait_for_selector("#form-login")

                # 5. Login as Full Admin 李宇 (2000725) -> Dashboard shows emp_code+name, updated titles, approves Table C
                page.fill("#inp-emp", "2000725")
                page.fill("#inp-pwd", "88888888")
                page.click('#form-login button[type="submit"]')
                page.wait_for_selector("table tbody tr")
                dash_text = page.locator("body").inner_text()
                for expected in ("2000725 李宇", "2004867 吴柳青", "2011437 任晓听", "1998665 刘中砥", "2012541 吴昭君", "2019222 李俊杰"):
                    assert expected in dash_text, f"Missing '{expected}' in dashboard"
                ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
                page.screenshot(path=str(ARTIFACT_DIR / "e2e_desktop_dashboard.png"), full_page=False)

                page.click('[data-tab="table_c"]')
                page.wait_for_selector('[data-rev-tc]')
                page.locator('[data-rev-tc][data-dec="approved"]').first.click()
                page.wait_for_selector(".toast.ok")

                # ==================== Part 2: Zero-CDN WeChat GitHub Pages SPA ====================
                docs_file = (ROOT_DIR / "docs" / "index.html").resolve().as_uri()
                ext_reqs: list[str] = []
                wctx = browser.new_context(viewport={"width": 375, "height": 812})
                wpage = wctx.new_page()
                wpage.on("request", lambda r: ext_reqs.append(r.url) if not r.url.startswith("file://") and not r.url.startswith("data:") else None)
                wpage.on("pageerror", lambda err: page_errors.append(f"docs/index.html: {err}"))

                # Opens directly on Mobile Login Gate
                wpage.goto(docs_file, wait_until="networkidle")
                wpage.wait_for_selector("#f-login")
                w_overflow = wpage.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
                assert w_overflow <= 2, f"WeChat Login Gate mobile overflow: {w_overflow}px"
                assert ext_reqs == [], f"Zero-CDN violation in docs/index.html: {ext_reqs}"
                wpage.screenshot(path=str(ARTIFACT_DIR / "e2e_mobile_dashboard.png"), full_page=False)

                # Test 17-resident no-login submit in WeChat SPA
                wpage.click("#btn-enter-resident")
                wpage.wait_for_selector("#f-ta")
                opt_val = wpage.locator('#f-ta select[name="fid"] option', has_text="2004867 吴柳青（副主任医师）").get_attribute("value")
                wpage.select_option('#f-ta select[name="fid"]', opt_val)
                wpage.fill('#f-ta input[name="code"]', "X2026-666")
                wpage.click('#f-ta button[type="submit"]')
                wpage.wait_for_selector(".toast.pill-success")
                wpage.click("#btn-logout")
                wpage.wait_for_selector("#f-login")

                # Test regular teacher 2011437 任晓听 (strictly 2 tabs, 副主任医师)
                wpage.fill("#inp-emp", "2011437")
                wpage.fill("#inp-pwd", "88888888")
                wpage.click('#f-login button[type="submit"]')
                wpage.wait_for_selector("#nav-tabs .tab-btn")
                assert wpage.locator("#nav-tabs .tab-btn").count() == 2
                w_body = wpage.locator("body").inner_text()
                assert "2011437 任晓听" in w_body and "副主任医师" in w_body
                wpage.click("#btn-logout")
                wpage.wait_for_selector("#f-login")

                # Test full admin 2004868 王静 -> recusal block on Table C
                wpage.fill("#inp-emp", "2004868")
                wpage.fill("#inp-pwd", "88888888")
                wpage.click('#f-login button[type="submit"]')
                wpage.wait_for_selector("table tbody tr")
                assert wpage.locator("#nav-tabs .tab-btn").count() == 7
                wpage.locator("#nav-tabs button", has_text="表C").click()
                wpage.wait_for_selector('button:has-text("通过")')
                wpage.locator('button:has-text("通过")').first.click()
                wpage.wait_for_selector(".toast.pill-warning")
                assert "利益回避" in wpage.locator(".toast.pill-warning").last.inner_text()

                browser.close()

            unexpected_console = [e for e in console_errors if "403" not in e and "401" not in e]
            assert not unexpected_console, f"Unexpected console errors: {unexpected_console}"
            assert not page_errors, f"Uncaught page errors: {page_errors}"
            print("ALL V3 PLAYWRIGHT E2E CHECKS PASSED (Login Gate + 17-Resident No-Login + 7-Admin/9-Teacher RBAC + Zero-CDN Mobile)!")
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()


if __name__ == "__main__":
    run_e2e()
