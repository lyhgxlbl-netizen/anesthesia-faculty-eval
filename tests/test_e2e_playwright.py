"""Playwright Headless Chromium E2E test at Desktop (1280x800) & Mobile (375x812) viewports."""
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
        db_path = Path(tmpdir) / "e2e.db"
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
                context = browser.new_context(viewport={"width": 1280, "height": 840})
                page = context.new_page()
                page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
                page.on("pageerror", lambda err: page_errors.append(str(err)))

                # 1. Load Dashboard as Base Director (李宇)
                page.goto(url, wait_until="networkidle")
                page.wait_for_selector("table tbody tr")
                body_text = page.locator("body").inner_text()
                assert "16" in body_text, "Expected 16 faculty count"
                assert "吴昭君" in body_text and "李俊杰" in body_text, "Expected 吴昭君 and 李俊杰 in leaderboard"
                assert "表一参考(0%)" in body_text, "Expected 0% external Table 1 column"
                assert "低区分度提示" in body_text, "Expected Z-score low-variance diagnostic"
                ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
                page.screenshot(path=str(ARTIFACT_DIR / "e2e_desktop_dashboard.png"), full_page=False)

                # 2. Switch to Governance tab as Secretary 王静 and test live 403 recusal block
                page.select_option("#sel-persona", "MZ003")
                page.wait_for_timeout(400)
                page.click('[data-tab="governance"]')
                page.wait_for_selector('[data-rev-kind="task"]')
                page.locator('[data-rev-kind="task"][data-decision="approved"]').first.click()
                page.wait_for_selector(".toast.warn")
                toast_text = page.locator(".toast.warn").first.inner_text()
                assert "利益回避" in toast_text, f"Expected recusal toast, got: {toast_text}"

                # 3. Switch to Base Director 李宇 and approve 王静's task
                page.select_option("#sel-persona", "MZ001")
                page.wait_for_timeout(400)
                page.click('[data-tab="governance"]')
                page.wait_for_selector('[data-rev-kind="task"]')
                page.locator('[data-rev-kind="task"][data-decision="approved"]').first.click()
                page.wait_for_selector(".toast.ok")

                # 4. Switch to Dim 2 Supervision tab & verify Attachment 8 form renders
                page.click('[data-tab="dim2"]')
                page.wait_for_selector("#form-sup")
                assert "做成知识性小讲课" in page.locator("#form-sup").inner_text()

                # 5. Switch to Ordinary Teacher 任晓听 (MZ014) -> Personal PDCA Portal + SVG Radar
                page.select_option("#sel-persona", "MZ014")
                page.wait_for_selector('svg[aria-label="四维评价雷达图"]')
                personal_text = page.locator("#view-root").inner_text()
                assert "自评盲区提醒" in personal_text, "Expected self-eval blind spot alert for 任晓听"
                assert "未达 D1/D2≥75 前置门槛" in personal_text, "Expected clinical gate lock notice"
                page.screenshot(path=str(ARTIFACT_DIR / "e2e_personal_pdca.png"), full_page=False)

                # 6. Mobile viewport check (375x812) — zero horizontal overflow
                mobile_ctx = browser.new_context(viewport={"width": 375, "height": 812})
                mpage = mobile_ctx.new_page()
                mpage.on("pageerror", lambda err: page_errors.append(str(err)))
                mpage.goto(url, wait_until="networkidle")
                mpage.wait_for_selector("table tbody tr")
                overflow = mpage.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
                assert overflow <= 2, f"Mobile horizontal overflow detected: {overflow}px"
                mpage.screenshot(path=str(ARTIFACT_DIR / "e2e_mobile_dashboard.png"), full_page=False)

                browser.close()

            # Filter out expected HTTP 403 resource log from deliberate recusal test
            unexpected_console = [e for e in console_errors if "403" not in e]
            assert not unexpected_console, f"Unexpected console errors: {unexpected_console}"
            assert not page_errors, f"Uncaught page errors: {page_errors}"
            print("ALL PLAYWRIGHT E2E CHECKS PASSED (Desktop 1280px + Mobile 375px + Recusal + PDCA Radar)!")
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()


if __name__ == "__main__":
    run_e2e()
