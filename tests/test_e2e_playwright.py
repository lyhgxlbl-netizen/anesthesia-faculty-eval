"""Playwright Headless Chromium E2E test for v6: Apple Clinical UI, Table A 6-step flow, Table B sliders/variance warning, Table C 6-module division/recusal, zero-CDN 375px mobile & single-line faculty names."""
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


def _walk_table_a_6_steps(page, form_sel: str, fid_sel: str, code_sel: str, target_option_text: str) -> None:
    page.wait_for_selector(form_sel)
    # Step 1: Select teacher & enter anonymous code
    fac_val = page.locator(f'{fid_sel} option', has_text=target_option_text).get_attribute("value")
    assert fac_val, f"Option '{target_option_text}' not found in {fid_sel}"
    page.select_option(fid_sel, fac_val)
    page.fill(code_sel, "X2026-777")
    page.click("#ta-step1-next")

    # Step 2: Verify NO default pre-selected scores & missing-answer validation + low-score drawer
    page.wait_for_selector(".seg-btn")
    assert page.locator('.seg-btn[aria-pressed="true"]').count() == 0, "Table A must NOT pre-select any score by default"
    assert "还有 5 题未选" in page.locator("#ta-next-btn").inner_text()
    page.click("#ta-next-btn")
    assert page.locator("#ta-step-num").inner_text().strip() == "2", "Must stay on Step 2 when items are unanswered"
    assert page.locator(".ta-q-card.q-missing").count() == 5

    # Tap 1 on Q0 -> low-score follow-up drawer expands smoothly
    page.locator('#ta-q-0_0 .seg-btn[data-val="1"]').click()
    assert "open" in (page.locator("#ta-low-drawer").get_attribute("class") or ""), "Low score 1-2 must expand follow-up drawer"
    # Switch Q0 to 5 -> drawer collapses
    page.locator('#ta-q-0_0 .seg-btn[data-val="5"]').click()
    assert "open" not in (page.locator("#ta-low-drawer").get_attribute("class") or ""), "Score >=3 must collapse follow-up drawer"

    # Answer remaining 4 questions in Step 2 (dim 0)
    for q in range(1, 5):
        page.locator(f'#ta-q-0_{q} .seg-btn[data-val="5"]').click()
    assert "还有" not in page.locator("#ta-next-btn").inner_text()
    page.click("#ta-next-btn")

    # Steps 3, 4, 5: answer all 5 questions each
    for s_idx, expected_step in [(1, "3"), (2, "4"), (3, "5")]:
        assert page.locator("#ta-step-num").inner_text().strip() == expected_step
        assert page.locator('.seg-btn[aria-pressed="true"]').count() == 0
        for q in range(5):
            page.locator(f'#ta-q-{s_idx}_{q} .seg-btn[data-val="4"]').click()
        page.click("#ta-next-btn")

    # Step 6: verify radar renders & quick-comment tag inserts text
    assert page.locator("#ta-step-num").inner_text().strip() == "6"
    page.wait_for_selector('svg[aria-label="表A四维评分雷达图"]')
    page.locator('[data-qtag="分层提问清晰"]').click()
    assert "分层提问清晰" in page.locator("#ta-comm").input_value()


def run_e2e() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "e2e_v6.db"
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

                # 2. Resident No-Login 6-Step Table A Flow
                page.click("#btn-enter-resident")
                assert page.locator("#nav-strip").is_hidden(), "Residents must not see admin nav tabs"
                _walk_table_a_6_steps(page, "#form-table-a", "#ta-fid", "#ta-code", "2012541 吴昭君")
                page.click('#form-table-a-submit button[type="submit"]')
                page.wait_for_selector(".toast.ok")
                assert "匿名入库" in page.locator(".toast.ok").first.inner_text()
                page.click("#btn-logout")
                page.wait_for_selector("#form-login")

                # 3. Regular Teacher 林峥 (1991427) -> strictly 2 tabs ONLY + Table B slider/no-default/variance warning
                page.fill("#inp-emp", "1991427")
                page.fill("#inp-pwd", "88888888")
                page.click('#form-login button[type="submit"]')
                page.wait_for_selector('svg[aria-label="三方评价雷达图"]')
                tab_count = page.locator("#nav-tabs .nav-btn").count()
                assert tab_count == 2, f"Regular teacher must only see 2 tabs, saw {tab_count}"
                page.click('[data-tab="table_b"]')
                page.wait_for_selector("#pb-submit-btn")
                assert page.locator("#pb-submit-btn").is_disabled(), "Table B must have no defaults and start disabled"
                page.wait_for_selector("#peer-var-hint")
                assert "完全一致" in page.locator("#peer-var-hint").inner_text()
                # Set all 4 peer inputs via stepper/num -> enables submit
                for k, v in [("investment_score", "25"), ("ability_score", "34"), ("research_collab_score", "16"), ("ethics_score", "8")]:
                    page.fill(f"#pb-{k}-num", v)
                assert not page.locator("#pb-submit-btn").is_disabled()
                page.click("#btn-logout")
                page.wait_for_selector("#form-login")

                # 3b. Regular Teacher 黄晓敏 (2007112) personal PDCA screenshot
                page.fill("#inp-emp", "2007112")
                page.fill("#inp-pwd", "88888888")
                page.click('#form-login button[type="submit"]')
                page.wait_for_selector('svg[aria-label="三方评价雷达图"]')
                assert "2007112 黄晓敏" in page.locator("body").inner_text()
                ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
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

                # 5. Login as Full Admin 李宇 (2000725) -> Dashboard 16 faculty, single-line names, approves Table C
                page.fill("#inp-emp", "2000725")
                page.fill("#inp-pwd", "88888888")
                page.click('#form-login button[type="submit"]')
                page.wait_for_selector("table tbody tr")
                dash_text = page.locator("body").inner_text()
                for expected in ("2000725 李宇", "2004867 吴柳青", "2011437 任晓听", "1998665 刘中砥", "2012541 吴昭君", "2019222 李俊杰"):
                    assert expected in dash_text, f"Missing '{expected}' in dashboard"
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

                # Test 17-resident no-login 6-step Table A submit in WeChat SPA
                wpage.click("#btn-enter-resident")
                _walk_table_a_6_steps(wpage, "#f-ta-step1", "#ta-fid", "#ta-code", "2004867 吴柳青")
                wpage.click('#f-ta-submit button[type="submit"]')
                wpage.wait_for_selector(".toast.pill-success")
                wpage.click("#btn-logout")
                wpage.wait_for_selector("#f-login")

                # Test regular teacher 1991427 林峥 on 375px mobile: Table B no defaults + variance warning
                wpage.fill("#inp-emp", "1991427")
                wpage.fill("#inp-pwd", "88888888")
                wpage.click('#f-login button[type="submit"]')
                wpage.wait_for_selector("#nav-tabs .tab-btn")
                assert wpage.locator("#nav-tabs .tab-btn").count() == 2
                wpage.locator("#nav-tabs button", has_text="自评").click()
                wpage.wait_for_selector("#pb-submit-btn")
                assert wpage.locator("#pb-submit-btn").is_disabled()
                assert "完全一致" in wpage.locator("#peer-var-hint").inner_text()
                wpage.click("#btn-logout")
                wpage.wait_for_selector("#f-login")

                # Test full admin 2004868 王静 -> recusal block on Table C cross-review + single-line faculty names at 375px
                wpage.fill("#inp-emp", "2004868")
                wpage.fill("#inp-pwd", "88888888")
                wpage.click('#f-login button[type="submit"]')
                wpage.wait_for_selector("table tbody tr")
                wpage.screenshot(path=str(ARTIFACT_DIR / "e2e_mobile_dashboard.png"), full_page=False)
                # Verify 375px overflow & single-line faculty names
                dash_ov = wpage.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
                assert dash_ov <= 2, f"WeChat Dashboard 375px overflow: {dash_ov}px"
                name_heights = wpage.evaluate("""() => Array.from(document.querySelectorAll('#dash-tbody .col-faculty .link-btn')).map(el => el.getBoundingClientRect().height)""")
                assert len(name_heights) == 16 and max(name_heights) <= 24, f"Faculty name wrapped on mobile: {name_heights}"
                assert wpage.locator("#nav-tabs .tab-btn").count() == 7

                wpage.locator("#nav-tabs button", has_text="表C").click()
                wpage.locator("button", has_text="交叉复核与红线").click()
                wpage.wait_for_selector('button:has-text("通过")')
                wpage.locator('button:has-text("通过")').first.click()
                wpage.wait_for_selector(".toast.pill-warning")
                assert "利益回避" in wpage.locator(".toast.pill-warning").last.inner_text()

                browser.close()

            unexpected_console = [e for e in console_errors if "403" not in e and "401" not in e]
            assert not unexpected_console, f"Unexpected console errors: {unexpected_console}"
            assert not page_errors, f"Uncaught page errors: {page_errors}"
            print("ALL V6 PLAYWRIGHT E2E CHECKS PASSED (6-Step Table A + Table B Sliders/Variance + Table C Division/Recusal + 375px Single-Line Mobile + Zero-CDN)!")
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()


if __name__ == "__main__":
    run_e2e()
