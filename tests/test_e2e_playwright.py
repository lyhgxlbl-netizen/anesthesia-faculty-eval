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
    code_box = page.locator(code_sel)
    if code_box.get_attribute("readonly") is None:
        page.fill(code_sel, "X2026-777")
    else:
        assert code_box.input_value().startswith("AN-")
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
        db_path = Path(tmpdir) / "e2e_v7_clean.db"
        port = _free_port()
        url = f"http://127.0.0.1:{port}"
        env = os.environ.copy()
        env["EVAL_DB_PATH"] = str(db_path)
        env["AEVAL_EVAL_OPEN_AT"] = "2020-01-01T00:00:00Z"
        # Deliberately omit EVAL_SEED_DEMO -> verifies true clean initial startup!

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

                # ==================== Part 1: Full-Stack App (Clean Boot -> Live Scoring -> Auto Ranking) ====================
                context = browser.new_context(viewport={"width": 1280, "height": 840})
                page = context.new_page()
                page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
                page.on("pageerror", lambda err: page_errors.append(str(err)))

                # 1. Landing opens directly on Login Gate
                page.goto(url, wait_until="networkidle")
                page.wait_for_selector("#form-login")
                gate_text = page.locator("body").inner_text()
                assert "规培医生、带教师资与教管共用此登录" in gate_text and "88888888" in gate_text
                assert "工号登录" not in gate_text and "出科评价" not in gate_text
                assert "17位在培规培学员" not in gate_text
                assert "规培学员评价（表A" not in gate_text

                # 1b. Admin logs in right on boot -> verifies clean initial state (0 scores, 0 ranked, 待评价)
                page.fill("#inp-emp", "2000725")
                page.fill("#inp-pwd", "88888888")
                page.click('#form-login button[type="submit"]')
                page.wait_for_selector("table tbody tr")
                init_text = page.locator("body").inner_text()
                assert "初始待评状态已就绪" in init_text and "待评价" in init_text and "待录入" in init_text
                for expected in ("2000725 李宇", "2004867 吴柳青", "2011437 任晓听", "1998665 刘中砥", "2012541 吴昭君", "2019222 李俊杰"):
                    assert expected in init_text, f"Missing '{expected}' in initial dashboard"
                page.click("#btn-logout")
                page.wait_for_selector("#form-login")

                # 2. Import a fake student, then log in and complete Table A for 吴昭君 (2012541)
                import json as _json
                import urllib.request as _url
                admin_req = _url.Request(
                    f"{url}/api/auth/login",
                    data=_json.dumps({"emp_code": "2004820", "password": "88888888"}).encode(),
                    headers={"Content-Type": "application/json"},
                )
                with _url.urlopen(admin_req) as admin_resp:
                    admin_tok = _json.loads(admin_resp.read().decode())["token"]
                imp_req = _url.Request(
                    f"{url}/api/resident/roster-import",
                    data=_json.dumps({"students": [{"emp_code": "t99001", "name": "测试学员"}]}).encode(),
                    headers={"Content-Type": "application/json", "X-Eval-Token": admin_tok},
                )
                with _url.urlopen(imp_req) as imp_resp:
                    assert _json.loads(imp_resp.read().decode())["summary"]["created"] == 1
                page.fill("#inp-emp", "t99001")
                page.fill("#inp-pwd", "88888888")
                page.click('#form-login button[type="submit"]')
                page.wait_for_selector("#resident-progress")
                assert "AN-" in page.locator("#resident-progress").inner_text()
                _walk_table_a_6_steps(page, "#form-table-a", "#ta-fid", "#ta-code", "2012541 吴昭君")
                page.click('#form-table-a-submit button[type="submit"]')
                page.locator(".toast.ok", has_text="匿名入库").wait_for()
                page.click("#btn-logout")
                page.wait_for_selector("#form-login")

                # 3. Regular Teacher 林峥 (1991427) -> only personal PDCA, no Table B entry
                page.fill("#inp-emp", "1991427")
                page.fill("#inp-pwd", "88888888")
                page.click('#form-login button[type="submit"]')
                page.wait_for_selector('svg[aria-label="学员与教管评价对比"]')
                tab_count = page.locator("#nav-tabs .nav-btn").count()
                assert tab_count == 1, f"Regular teacher must only see personal PDCA, saw {tab_count}"
                nav_txt = page.locator("#nav-tabs").inner_text()
                assert "自评" not in nav_txt and "同行" not in nav_txt
                assert page.locator("#pb-submit-btn").count() == 0
                assert page.locator("#sb-submit-btn").count() == 0
                assert "学员评价 50%" in page.locator("body").inner_text()
                page.click("#btn-logout")
                page.wait_for_selector("#form-login")

                # 4. Admin 李宇 (2000725) enters & approves Table C for 吴昭君 (2012541) -> auto-ranks #1 on Dashboard!
                page.fill("#inp-emp", "2000725")
                page.fill("#inp-pwd", "88888888")
                page.click('#form-login button[type="submit"]')
                page.wait_for_selector("table tbody tr")
                page.click('[data-tab="table_c"]')
                page.wait_for_selector("#tc-fid-sel")
                wu_tc_val = page.locator("#tc-fid-sel option", has_text="吴昭君").get_attribute("value")
                page.select_option("#tc-fid-sel", wu_tc_val)
                page.wait_for_selector(f'#form-table-c-mod[data-fid="{wu_tc_val}"]')
                page.fill('input[name="ethics_note"]', "现场教学积极")
                page.click('#form-table-c-mod button[type="submit"]')
                page.locator("tbody").first.locator("tr", has_text="吴昭君").wait_for()
                # Also submit & test recusal on 王静 (2004868): 李宇 creates module for 王静 -> 王静 blocked HTTP 403 -> 李宇 approves
                wj_tc_val = page.locator("#tc-fid-sel option", has_text="王静").get_attribute("value")
                page.select_option("#tc-fid-sel", wj_tc_val)
                page.wait_for_selector(f'#form-table-c-mod[data-fid="{wj_tc_val}"]')
                page.fill('input[name="ethics_note"]', "交叉复核演示依据")
                page.click('#form-table-c-mod button[type="submit"]')
                page.locator("tbody").first.locator("tr", has_text="王静").wait_for()
                page.click("#btn-logout")
                page.wait_for_selector("#form-login")

                page.fill("#inp-emp", "2004868")
                page.fill("#inp-pwd", "88888888")
                page.click('#form-login button[type="submit"]')
                page.click('[data-tab="table_c"]')
                page.wait_for_selector('[data-rev-tc]')
                assert page.locator('tr:has-text("王静") [data-rev-tc][data-dec="approved"]').is_disabled()
                page.click("#btn-logout")
                page.wait_for_selector("#form-login")

                # 5. 李宇 (2000725) approves ordinary 吴昭君. 王静's base-side signer is 徐时好, not 李宇.
                page.fill("#inp-emp", "2000725")
                page.fill("#inp-pwd", "88888888")
                page.click('#form-login button[type="submit"]')
                page.click('[data-tab="table_c"]')
                page.wait_for_selector('[data-rev-tc]')
                page.locator('tr:has-text("吴昭君") [data-rev-tc][data-dec="approved"]').click()
                page.locator(".toast.ok", has_text="常规终审通过").wait_for()
                assert page.locator('tr:has-text("王静") [data-rev-tc][data-dec="approved"]').is_disabled()
                page.click("#btn-logout")
                page.wait_for_selector("#form-login")

                page.fill("#inp-emp", "2006022")
                page.fill("#inp-pwd", "88888888")
                page.click('#form-login button[type="submit"]')
                page.click('[data-tab="table_c"]')
                page.wait_for_selector('tr:has-text("王静") [data-rev-tc]')
                page.locator('tr:has-text("王静") [data-rev-tc][data-dec="approved"]').click()
                page.locator(".toast.ok", has_text="仍须科教科(EDU001)联合复核").wait_for()
                assert page.locator('tr:has-text("王静") [data-rev-tc]').count() >= 1, "王静 must remain in pending queue after only base sign"

                page.click('[data-tab="dashboard"]')
                page.wait_for_selector('svg[aria-label="教师年度加权总分柱状图"]')
                first_row_txt = page.locator("#dash-tbody tr").first.inner_text()
                assert "2012541 吴昭君" in first_row_txt and first_row_txt.strip().startswith("1"), f"Expected ranked #1 吴昭君, got: {first_row_txt}"
                ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
                page.screenshot(path=str(ARTIFACT_DIR / "e2e_desktop_dashboard.png"), full_page=False)
                page.click("#btn-logout")
                page.wait_for_selector("#form-login")

                # 5c) EDU001 co-signs 王静 -> dual-sign complete!
                page.fill("#inp-emp", "EDU001")
                page.fill("#inp-pwd", "88888888")
                page.click('#form-login button[type="submit"]')
                page.click('[data-tab="table_c"]')
                page.wait_for_selector('tr:has-text("王静") [data-rev-tc]')
                page.locator('tr:has-text("王静") [data-rev-tc][data-dec="approved"]').click()
                page.locator(".toast.ok", has_text="联合双签完成").wait_for()
                page.click("#btn-logout")
                page.wait_for_selector("#form-login")

                # 5b. 吴昭君 logs in to verify Personal PDCA renders automatically after scores submitted
                page.fill("#inp-emp", "2012541")
                page.fill("#inp-pwd", "88888888")
                page.click('#form-login button[type="submit"]')
                page.wait_for_selector('svg[aria-label="学员与教管评价对比"]')
                assert "2012541 吴昭君" in page.locator("body").inner_text()
                page.screenshot(path=str(ARTIFACT_DIR / "e2e_personal_pdca.png"), full_page=False)

                # ==================== Part 2: Zero-CDN WeChat GitHub Pages SPA (Clean Init -> Auto Ranking + 3 Fixes) ====================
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

                # Verify clean initial state when admin logs in first (all 16 待评, single-line names at 375px)
                wpage.fill("#inp-emp", "2000725")
                wpage.fill("#inp-pwd", "88888888")
                wpage.click('#f-login button[type="submit"]')
                wpage.wait_for_selector("#admin-entries")
                assert wpage.locator("#f-tc-mod").count() == 0
                admin_entry = wpage.locator("#admin-entries").inner_text()
                assert "月评" in admin_entry and "季评" in admin_entry and "年评" in admin_entry
                wpage.locator("#nav-tabs button", has_text="年度汇总").click()
                wpage.wait_for_selector("table tbody tr")
                init_spa_txt = wpage.locator("body").inner_text()
                assert "系统处于初始待评状态" in init_spa_txt and "待评价" in init_spa_txt and "待录入" in init_spa_txt
                name_metrics = wpage.evaluate("""() => Array.from(document.querySelectorAll('#dash-tbody .col-faculty .link-btn')).map(el => {
                  const range = document.createRange();
                  range.selectNodeContents(el);
                  const rects = [...range.getClientRects()];
                  const textH = rects.length ? Math.max(...rects.map(r => r.bottom)) - Math.min(...rects.map(r => r.top)) : 0;
                  return { h: el.getBoundingClientRect().height, textH };
                })""")
                assert len(name_metrics) == 16 and all(m["h"] <= 44 and m["textH"] <= 40 for m in name_metrics), f"Faculty name wrapped on mobile: {name_metrics}"
                wpage.click("#btn-logout")
                wpage.wait_for_selector("#f-login")

                # Fake student is injected only in this browser session, then completes Table A for 吴柳青
                wpage.evaluate("""() => {
                  const A = window.__AEVAL__;
                  const db = A.getDB();
                  db.students = [{ id: 901, emp_code: 't99001', name: '测试学员', anon_code: 'AN-TEST1' }];
                  db.passwordHashes = db.passwordHashes || {};
                  db.passwordHashes.t99001 = A.hashPasswordLocal('88888888');
                  db.evalOpenAt = '2020-01-01T00:00:00.000Z';
                  A.setDB(db);
                }""")
                wpage.fill("#inp-emp", "t99001")
                wpage.fill("#inp-pwd", "88888888")
                wpage.click('#f-login button[type="submit"]')
                wpage.wait_for_selector("#resident-entries")
                assert wpage.locator("#f-ta-step1").count() == 0
                entry_txt = wpage.locator("#resident-entries").inner_text()
                assert "月评" in entry_txt and "季评" in entry_txt and "年评" in entry_txt
                wpage.click("#entry-quarter")
                wpage.wait_for_selector("#resident-progress")
                quarter_txt = wpage.locator("#resident-progress").inner_text()
                assert "须评完全部" in quarter_txt and "16" in quarter_txt and "评完一位不算完成" in quarter_txt
                assert wpage.locator("button", has_text="完成季评").count() == 0
                wpage.click("#back-resident-entries")
                wpage.wait_for_selector("#resident-entries")
                wpage.click("#entry-month")
                wpage.wait_for_selector("#f-ta-step1")
                _walk_table_a_6_steps(wpage, "#f-ta-step1", "#ta-fid", "#ta-code", "2004867 吴柳青")
                wpage.click('#f-ta-submit button[type="submit"]')
                wpage.locator(".toast.pill-success", has_text="匿名提交").wait_for()
                period_guard = wpage.evaluate("""() => {
                  const A = window.__AEVAL__;
                  const beforeEv = A.evaluateAll();
                  const db = A.getDB();
                  db.tableA.push({
                    id: 99001, fid: 11, emp_code: '2004867', rater_code: 'AN-TEST1',
                    month: '2026-Q4', period_kind: 'quarter',
                    a1: 1, a2: 1, a3: 1, a4: 1, total: 4, valid: true, comments: '季评计入年度按份平均'
                  });
                  const midEv = A.evaluateAll();
                  db.tableA = db.tableA.filter(x => x.id !== 99001);
                  const before = beforeEv.all.find(r => r.id === 11);
                  const mid = midEv.all.find(r => r.id === 11);
                  return {
                    before: before && before.effA,
                    mid: mid && mid.effA,
                    validBefore: beforeEv.validResTotal,
                    validMid: midEv.validResTotal,
                  };
                }""")
                assert period_guard["before"] == 85 and period_guard["mid"] == 44.5, period_guard
                assert period_guard["validBefore"] == 1 and period_guard["validMid"] == 2, period_guard
                wpage.click("#back-resident-entries")
                wpage.wait_for_selector("#resident-entries")
                assert "已提交" in wpage.locator("#entry-month").inner_text()
                assert "吴柳青" in wpage.locator("#entry-month").inner_text()
                wpage.click("#entry-month")
                wpage.wait_for_selector("#resident-period-status")
                assert wpage.locator("#f-ta-step1").count() == 0
                assert "吴柳青" in wpage.locator("#resident-period-status").inner_text()
                wpage.click("#btn-logout")
                wpage.wait_for_selector("#f-login")

                # Regular teacher 1991427 林峥 -> summary plus own PDCA, no scoring or roster entry
                wpage.fill("#inp-emp", "1991427")
                wpage.fill("#inp-pwd", "88888888")
                wpage.click('#f-login button[type="submit"]')
                wpage.wait_for_selector("#dash-tbody tr")
                nav_txt = wpage.locator("#nav-tabs").inner_text()
                assert wpage.locator("#nav-tabs .tab-btn").count() == 2
                assert "年度汇总" in nav_txt and "个人评价" in nav_txt
                assert "自评" not in nav_txt and "同行" not in nav_txt
                assert "名册" not in nav_txt and "同步" not in nav_txt and "表B" not in nav_txt
                assert wpage.locator("#pb-submit-btn").count() == 0
                assert wpage.locator("#sb-submit-btn").count() == 0
                assert wpage.locator("#f-tc-mod").count() == 0
                assert wpage.locator("#resident-import").count() == 0
                assert "学员评价 50%" in wpage.locator(".hdr-sub").inner_text()
                assert wpage.locator("#dash-tbody tr").count() == 16
                assert wpage.locator("#dash-export-full").count() == 0
                own_link = wpage.locator("#dash-tbody .link-btn")
                assert own_link.count() == 1 and "林峥" in own_link.inner_text()
                huang_row = wpage.locator("#dash-tbody tr", has_text="黄晓敏")
                assert huang_row.locator(".link-btn").count() == 0
                assert "匿名保护" in huang_row.inner_text()
                wpage.evaluate("""() => {
                  const huang = window.__AEVAL__.getDB().roster.find(f => f.name === '黄晓敏');
                  jumpPersonal(huang.id);
                }""")
                wpage.wait_for_selector(".toast.pill-warning")
                assert "仅可查看本人" in wpage.locator(".toast.pill-warning").last.inner_text()
                assert wpage.locator("#dash-tbody").count() == 1
                wpage.locator("#nav-tabs button", has_text="个人评价").click()
                personal_txt = wpage.locator("#view-root").inner_text()
                assert "个人评价诊断" in personal_txt and "1991427 林峥" in personal_txt
                assert "黄晓敏" not in personal_txt
                wpage.click("#btn-logout")
                wpage.wait_for_selector("#f-login")

                # Admin 2000725 李宇 enters Table C for 2004867 吴柳青 and 2004868 王静:
                #   - Approving 吴柳青 (non-teaching-group) succeeds immediately -> auto-ranks #1
                #   - Approving 王静 (teaching-group) only records base half-sign -> MUST stay pending_cross_review!
                wpage.fill("#inp-emp", "2000725")
                wpage.fill("#inp-pwd", "88888888")
                wpage.click('#f-login button[type="submit"]')
                wpage.wait_for_selector("#admin-entry-month")
                wpage.click("#admin-entry-month")
                wu_lq_val = wpage.locator("#tc-target-fid option", has_text="吴柳青").get_attribute("value")
                wpage.select_option("#tc-target-fid", wu_lq_val)
                wpage.fill('input[name="ethics_note"]', "现场教学积极")
                wpage.click('#f-tc-mod button[type="submit"]')
                wpage.locator(".toast.pill-success", has_text="已保存「2004867 吴柳青」").wait_for()
                wj_s_val = wpage.locator("#tc-target-fid option", has_text="王静").get_attribute("value")
                wpage.select_option("#tc-target-fid", wj_s_val)
                wpage.fill('input[name="ethics_note"]', "交叉复核依据")
                wpage.click('#f-tc-mod button[type="submit"]')
                wpage.locator(".toast.pill-success", has_text="已保存「2004868 王静」").wait_for()
                wpage.locator("button", has_text="交叉复核与红线").click()
                wpage.locator('.item-box:has-text("吴柳青") button:has-text("签核通过")').click()
                wpage.locator(".toast.pill-success", has_text="常规终审「通过」").wait_for()
                wpage.click("#btn-logout")
                wpage.wait_for_selector("#f-login")

                # 王静's base-side signer is 徐时好. 李宇's signature must not count.
                wpage.fill("#inp-emp", "2006022")
                wpage.fill("#inp-pwd", "88888888")
                wpage.click('#f-login button[type="submit"]')
                wpage.wait_for_selector("#admin-entry-month")
                wpage.click("#admin-entry-month")
                wpage.locator("button", has_text="交叉复核与红线").click()
                wpage.locator('.item-box:has-text("王静") button:has-text("签核通过")').click()
                wpage.locator(".toast.pill-warning", has_text="仍待科教科复核员(EDU001)").wait_for()
                wj_half_state = wpage.evaluate("() => window.__AEVAL__.getDB().tableC[3]")
                assert wj_half_state["status"] == "pending_cross_review" and wj_half_state["rev_base_code"] == "2006022"
                wpage.locator('.item-box:has-text("王静") button:has-text("签核通过")').click()
                assert wpage.evaluate("() => window.__AEVAL__.getDB().tableC[3].status") == "pending_cross_review"

                # Switch to Dashboard on 375px mobile -> verify 吴柳青 is auto-ranked #1 & chart rendered!
                wpage.locator("#nav-tabs button", has_text="年度汇总").click()
                wpage.wait_for_selector('svg[aria-label="教师年度加权总分柱状图"]')
                first_spa_row = wpage.locator("#dash-tbody tr").first.inner_text()
                assert "吴柳青" in first_spa_row and "2004867" not in first_spa_row and first_spa_row.strip().startswith("1"), f"Expected #1 吴柳青 without emp code on SPA dashboard, got: {first_spa_row}"
                dash_ov = wpage.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
                assert dash_ov <= 2, f"WeChat Dashboard 375px overflow: {dash_ov}px"
                wpage.screenshot(path=str(ARTIFACT_DIR / "e2e_mobile_dashboard.png"), full_page=False)
                wpage.click("#btn-logout")
                wpage.wait_for_selector("#f-login")

                # Admin 2004868 王静 -> recusal block on her own Table C cross-review
                wpage.fill("#inp-emp", "2004868")
                wpage.fill("#inp-pwd", "88888888")
                wpage.click('#f-login button[type="submit"]')
                assert wpage.locator("#nav-tabs .tab-btn").count() == 6
                wpage.wait_for_selector("#admin-entry-month")
                wpage.click("#admin-entry-month")
                wpage.locator("button", has_text="交叉复核与红线").click()
                wpage.wait_for_selector('button:has-text("签核通过")')
                wpage.locator('.item-box:has-text("王静") button:has-text("签核通过")').first.click()
                wpage.wait_for_selector(".toast.pill-warning")
                assert "利益回避" in wpage.locator(".toast.pill-warning").last.inner_text()
                wpage.click("#btn-logout")
                wpage.wait_for_selector("#f-login")

                # EDU001 logs in and completes second half-sign on 王静 -> dual-sign complete!
                wpage.fill("#inp-emp", "EDU001")
                wpage.fill("#inp-pwd", "88888888")
                wpage.click('#f-login button[type="submit"]')
                wpage.wait_for_selector("#admin-entry-month")
                wpage.click("#admin-entry-month")
                wpage.locator("button", has_text="交叉复核与红线").click()
                wpage.locator('.item-box:has-text("王静") button:has-text("签核通过")').click()
                wpage.locator(".toast.pill-success", has_text="联合双签完成").wait_for()
                wj_final_state = wpage.evaluate("() => window.__AEVAL__.getDB().tableC[3]")
                assert wj_final_state["status"] == "approved" and wj_final_state["rev_base_code"] == "2006022" and wj_final_state["rev_edu_code"] == "EDU001"

                # Verify Fix #3 (No plaintext passwords in localStorage or JSON export) & Fix #2 (Anonymized & Honor Roll CSV)
                audit_res = wpage.evaluate("""() => {
                  const A = window.__AEVAL__;
                  const db = A.getDB();
                  db.passwordHashes['1991427'] = A.hashPasswordLocal('SecretClinic#99');
                  const exported = A.buildExportPayload();
                  const expStr = JSON.stringify(exported);
                  const lsStr = localStorage.getItem('anesthesia_faculty_eval_wechat_2026_v8') || '';

                  // Test dual-sign merge & tamper protection
                  const snap = A.defaultDB();
                  const forged = {
                    roster: snap.roster,
                    tableC: {
                      3: { emp_code: '2004868', ethics_deduct: 0, status: 'approved', reviewedByRole: 'director', reviewedByCode: '2006022', rev_base_code: '2006022', rev_base_at: '2026-12-08T01:00:00Z', updatedAt: '2026-12-08T01:00:00Z' }
                    }
                  };
                  A.mergeJsonData(snap, forged);
                  const afterSingleMerge = snap.tableC[3].status;
                  const eduPkg = {
                    roster: snap.roster,
                    tableC: {
                      3: { emp_code: '2004868', ethics_deduct: 0, status: 'pending_cross_review', reviewedByRole: 'director', reviewedByCode: 'EDU001', rev_edu_code: 'EDU001', rev_edu_at: '2026-12-08T02:00:00Z', updatedAt: '2026-12-08T02:00:00Z' }
                    }
                  };
                  A.mergeJsonData(snap, eduPkg);
                  const afterDualMerge = snap.tableC[3].status;

                  // Test CSV modes on demoDB
                  A.setDB(A.demoDB());
                  const csvAnon = A.buildCsvContent('anonymized');
                  const csvHonor = A.buildCsvContent('honor_roll');
                  const csvFull = A.buildCsvContent('full');
                  const leaksAnon = A.getDB().roster.filter(f => csvAnon.includes(f.emp_code) || csvAnon.includes(f.name)).map(f => f.emp_code);
                  const leaksHonorCode = A.getDB().roster.filter(f => csvHonor.includes(f.emp_code)).map(f => f.emp_code);
                  return {
                    hasPwInExport: 'passwords' in exported || 'passwordHashes' in exported || expStr.includes('SecretClinic#99') || expStr.includes('88888888'),
                    hasPlainInLs: lsStr.includes('"passwords"') || lsStr.includes('SecretClinic#99') || lsStr.includes('88888888'),
                    afterSingleMerge,
                    afterDualMerge,
                    leaksAnon,
                    leaksHonorCode,
                    anonHasPrefix: csvAnon.includes('匿名师资-'),
                    honorHasXu: csvHonor.includes('徐时好'),
                    honorHidesRen: !csvHonor.includes('任晓听'),
                    fullHasCode: csvFull.includes('2006022'),
                    pwOk: A.verifyPasswordLocal('SecretClinic#99', db.passwordHashes['1991427']) && !A.verifyPasswordLocal('88888888', db.passwordHashes['1991427']),
                  };
                }""")
                assert not audit_res["hasPwInExport"], f"Password leaked in JSON export: {audit_res}"
                assert not audit_res["hasPlainInLs"], f"Plaintext password leaked in localStorage: {audit_res}"
                assert audit_res["pwOk"], "Password hash verify check failed"
                assert audit_res["afterSingleMerge"] == "pending_cross_review", f"Single forged sign bypassed dual sign: {audit_res}"
                assert audit_res["afterDualMerge"] == "approved", f"Dual merged signatures failed to approve: {audit_res}"
                assert audit_res["leaksAnon"] == [], f"Anonymized CSV leaked identity: {audit_res['leaksAnon']}"
                assert audit_res["leaksHonorCode"] == [], f"Honor roll CSV leaked emp_code: {audit_res['leaksHonorCode']}"
                assert audit_res["anonHasPrefix"] and audit_res["honorHasXu"] and audit_res["honorHidesRen"] and audit_res["fullHasCode"]

                formula = wpage.evaluate("""() => {
                  const A = window.__AEVAL__;
                  const db = A.demoDB();
                  A.setDB(JSON.parse(JSON.stringify(db)));
                  const before = A.evaluateAll();
                  const sample = before.all.find(r => r.effA != null && r.mgmtScore != null && r.rank != null);
                  const expected = +(0.5 * sample.effA + 0.5 * sample.mgmtScore).toFixed(1);
                  const pending = before.all.find(r => r.effA != null && r.mgmtScore == null);
                  const bCount = db.tableB.length;
                  db.tableB.forEach(x => { x.total = 1; x.b1 = 1; x.b2 = 0; x.b3 = 0; x.b4 = 0; });
                  A.setDB(db);
                  const after = A.evaluateAll();
                  const sample2 = after.all.find(r => r.id === sample.id);
                  const pending2 = after.all.find(r => r.id === pending.id);
                  const csv = A.buildCsvContent('full');
                  const mdProbe = document.querySelector('.hdr-sub').textContent;
                  return {
                    bCount,
                    bKept: db.tableB.length === bCount,
                    expected,
                    beforeTotal: sample.total,
                    afterTotal: sample2.total,
                    pendingEligible: pending.eligible,
                    pendingAfterEligible: pending2.eligible,
                    pendingTotalSame: pending.total === pending2.total,
                    peerWarn: before.all.some(r => (r.warns || []).some(w => w.includes('同行互评不足') || w.includes('自评与同行'))),
                    csvHasSelf: csv.includes('自评') || csv.includes('同行'),
                    csvHas50: csv.includes('学员评价(50%)') && csv.includes('教管评价(50%)'),
                    hdr: mdProbe,
                  };
                }""")
                assert formula["bKept"] and formula["bCount"] > 0
                assert formula["beforeTotal"] == formula["expected"], formula
                assert formula["afterTotal"] == formula["expected"], formula
                assert formula["pendingEligible"] is False and formula["pendingAfterEligible"] is False
                assert formula["pendingTotalSame"] is True
                assert formula["peerWarn"] is False
                assert formula["csvHasSelf"] is False and formula["csvHas50"] is True
                assert "50%" in formula["hdr"] and "自评" not in formula["hdr"]

                browser.close()

            unexpected_console = [e for e in console_errors if "403" not in e and "401" not in e]
            assert not unexpected_console, f"Unexpected console errors: {unexpected_console}"
            assert not page_errors, f"Uncaught page errors: {page_errors}"
            print("ALL V8 PLAYWRIGHT E2E CHECKS PASSED (Dual-Sign Table C + Zero-Identity CSV + Passwordless JSON Export + Clean Init + Zero-CDN 375px Mobile)!")
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()


if __name__ == "__main__":
    run_e2e()
