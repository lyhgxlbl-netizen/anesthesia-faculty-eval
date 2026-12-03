"""Playwright Headless Chromium E2E test for V2 Full-Stack App + Zero-CDN WeChat GitHub Pages SPA."""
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
        db_path = Path(tmpdir) / "e2e_v2.db"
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

                # 1. Dashboard as Base Director (李宇)
                page.goto(url, wait_until="networkidle")
                page.wait_for_selector("table tbody tr")
                body_text = page.locator("body").inner_text()
                assert "16" in body_text, "Expected 16 faculty count"
                assert "吴昭君" in body_text and "李俊杰" in body_text, "Expected 吴昭君 and 李俊杰"
                assert "学员评价" in body_text and "40%" in body_text, "Expected 40% resident weight"
                assert "学员评价·带教态度" in body_text, "Expected Sheet 2 10-dimension averages"
                assert "数据不足" in body_text, "Expected 李俊杰 n<3 数据不足 indicator"
                assert "低区分度提示" in body_text, "Expected 林峥 Z-score low-variance indicator"
                # Ensure previously deleted blocks stay removed
                assert "表一仅外部参考" not in body_text, "Deleted Table 1 badge must stay removed"
                assert "均衡派单提醒" not in body_text, "Deleted balancing alert must stay removed"
                ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
                page.screenshot(path=str(ARTIFACT_DIR / "e2e_desktop_dashboard.png"), full_page=False)

                # 2. Switch to Anonymous Resident Guest (__RESIDENT__) & submit Table A
                page.select_option("#sel-persona", "__RESIDENT__")
                page.wait_for_selector("#form-table-a")
                page.fill('#form-table-a input[name="rater_code"]', "X2026-777")
                page.fill('#form-table-a textarea[name="comments"]', "查房思路清晰，操作指导耐心。")
                page.click('#form-table-a button[type="submit"]')
                page.wait_for_selector(".toast.ok")
                assert "匿名入库" in page.locator(".toast.ok").first.inner_text()

                # 3. Switch to Secretary 王静 (MZ003) -> Table C recusal HTTP 403
                page.select_option("#sel-persona", "MZ003")
                page.wait_for_timeout(350)
                page.click('[data-tab="table_c"]')
                page.wait_for_selector('[data-rev-tc]')
                page.locator('[data-rev-tc][data-dec="approved"]').first.click()
                page.wait_for_selector(".toast.warn")
                assert "利益回避" in page.locator(".toast.warn").first.inner_text()

                # 4. Switch to Base Director 李宇 (MZ001) -> approve 王静's Table C
                page.select_option("#sel-persona", "MZ001")
                page.wait_for_timeout(350)
                page.click('[data-tab="table_c"]')
                page.wait_for_selector('[data-rev-tc]')
                page.locator('[data-rev-tc][data-dec="approved"]').first.click()
                page.wait_for_selector(".toast.ok")

                # 5. Switch to Ordinary Teacher 任晓听 (MZ014) -> Personal PDCA + Radar SVG
                page.select_option("#sel-persona", "MZ014")
                page.wait_for_selector('svg[aria-label="三方评价雷达图"]')
                p_text = page.locator("#view-root").inner_text()
                assert "表A · 规培学员评价 (40%)" in p_text
                page.screenshot(path=str(ARTIFACT_DIR / "e2e_personal_pdca.png"), full_page=False)

                # 6. Mobile viewport (375x812) check for Full-Stack App
                mobile_ctx = browser.new_context(viewport={"width": 375, "height": 812})
                mpage = mobile_ctx.new_page()
                mpage.on("pageerror", lambda err: page_errors.append(str(err)))
                mpage.goto(url, wait_until="networkidle")
                mpage.wait_for_selector("table tbody tr")
                overflow = mpage.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
                assert overflow <= 2, f"Full-stack mobile overflow: {overflow}px"
                mpage.screenshot(path=str(ARTIFACT_DIR / "e2e_mobile_dashboard.png"), full_page=False)

                # ==================== Part 2: Zero-CDN WeChat GitHub Pages SPA ====================
                docs_file = (ROOT_DIR / "docs" / "index.html").resolve().as_uri()
                ext_reqs: list[str] = []
                wctx = browser.new_context(viewport={"width": 375, "height": 812})
                wpage = wctx.new_page()
                wpage.on("request", lambda r: ext_reqs.append(r.url) if not r.url.startswith("file://") and not r.url.startswith("data:") else None)
                wpage.on("pageerror", lambda err: page_errors.append(f"docs/index.html: {err}"))
                wpage.goto(docs_file, wait_until="networkidle")
                wpage.wait_for_selector("table tbody tr")
                w_text = wpage.locator("body").inner_text()
                assert "16" in w_text and "吴昭君" in w_text and "李俊杰" in w_text
                assert "学员评价·带教态度" in w_text
                assert "表一仅外部参考" not in w_text and "均衡派单提醒" not in w_text
                w_overflow = wpage.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
                assert w_overflow <= 2, f"WeChat SPA mobile overflow: {w_overflow}px"
                assert ext_reqs == [], f"Zero-CDN violation in docs/index.html: {ext_reqs}"

                # Test anonymous resident submission in WeChat SPA
                wpage.select_option("#sel-actor", "__RESIDENT__")
                wpage.wait_for_selector("#f-ta")
                wpage.fill('#f-ta input[name="code"]', "X2026-666")
                wpage.click('#f-ta button[type="submit"]')
                wpage.wait_for_selector(".toast.pill-success")

                # Test recusal block in WeChat SPA (王静)
                wpage.select_option("#sel-actor", "MZ003")
                wpage.locator("#nav-tabs button", has_text="表C").click()
                wpage.wait_for_selector('button:has-text("通过")')
                wpage.locator('button:has-text("通过")').first.click()
                wpage.wait_for_selector(".toast.pill-warning")
                assert "利益回避" in wpage.locator(".toast.pill-warning").first.inner_text()

                browser.close()

            unexpected_console = [e for e in console_errors if "403" not in e]
            assert not unexpected_console, f"Unexpected console errors: {unexpected_console}"
            assert not page_errors, f"Uncaught page errors: {page_errors}"
            print("ALL V2 PLAYWRIGHT E2E CHECKS PASSED (Full-Stack Desktop+Mobile + Zero-CDN WeChat SPA)!")
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()


if __name__ == "__main__":
    run_e2e()
