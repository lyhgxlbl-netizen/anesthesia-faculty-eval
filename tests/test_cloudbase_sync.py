import re
import functools
import http.server
import json
import os
import shutil
import urllib.parse
import socketserver
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DOCS_DIR = ROOT / 'docs'
CLOUDBASE_ENTRY = ROOT / 'cloudbase' / 'functions' / 'aeval-api' / 'index.js'



def _is_action(resp, action):
    """CloudBase calls are urlencoded POSTs (action in body) or GET ?action=."""
    needle = f'action={action}'
    if needle in resp.url:
        return True
    try:
        body = resp.request.post_data or ''
    except Exception:
        body = ''
    return re.search(r'(^|&)' + re.escape(needle) + r'(&|$)', body) is not None


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


def wait_http_ok(url: str, timeout: float = 10.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                if resp.status == 200:
                    return json.loads(resp.read().decode('utf-8'))
        except Exception:
            time.sleep(0.15)
    raise RuntimeError(f'Timed out waiting for {url}')


class CloudBaseSyncE2ETests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.mkdtemp(prefix='aeval_cloud_e2e_')
        self.state_file = os.path.join(self.tmpdir, 'cloud_state.json')

        handler = functools.partial(QuietHandler, directory=str(DOCS_DIR))
        self.web_srv = ThreadingHTTPServer(('127.0.0.1', 0), handler)
        self.web_port = self.web_srv.server_address[1]
        self.web_thread = threading.Thread(target=self.web_srv.serve_forever, daemon=True)
        self.web_thread.start()

        # Bind free port first, close, then start CloudBase Node server on that port
        import socket
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(('127.0.0.1', 0))
            self.api_port = s.getsockname()[1]

        env = os.environ.copy()
        env['HOST'] = '127.0.0.1'
        env['PORT'] = str(self.api_port)
        env['AEVAL_STORAGE'] = 'file'
        env['AEVAL_DATA_FILE'] = self.state_file
        env['AEVAL_EVAL_OPEN_AT'] = '2020-01-01T00:00:00.000Z'
        self.api_proc = subprocess.Popen(
            ['node', str(CLOUDBASE_ENTRY)],
            cwd=str(CLOUDBASE_ENTRY.parent),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        health = wait_http_ok(f'http://127.0.0.1:{self.api_port}/?action=health')
        self.assertTrue(health['ok'])
        self.assertEqual(health['rosterCount'], 16)

    def tearDown(self):
        try:
            if self.api_proc.poll() is None:
                self.api_proc.terminate()
                self.api_proc.wait(timeout=5)
        except Exception:
            self.api_proc.kill()
        self.web_srv.shutdown()
        self.web_srv.server_close()
        shutil.rmtree(self.tmpdir, ignore_errors=True)

    def test_cross_device_cloudbase_realtime_sync(self):
        web_base = f'http://127.0.0.1:{self.web_port}/index.html'
        api_base = f'http://127.0.0.1:{self.api_port}'
        cloud_url = f'{web_base}?api={api_base}'

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            try:
                # 0. Offline zero-external-request check when no ?api= configured on 127.0.0.1,
                #    while HTTPS deployments auto-resolve DEFAULT_CLOUD_API_URL and file:// stays offline
                ctx_off = browser.new_context(viewport={'width': 1280, 'height': 800})
                page_off = ctx_off.new_page()
                ext_reqs = []
                page_off.on('request', lambda req: ext_reqs.append(req.url) if not req.url.startswith(f'http://127.0.0.1:{self.web_port}') else None)
                page_off.goto(web_base, wait_until='networkidle')
                self.assertEqual(ext_reqs, [], f'Offline mode made unexpected external requests: {ext_reqs}')
                self.assertIn('本机离线模式', page_off.locator('#btn-cloud-cfg').inner_text())
                loc_defaults = page_off.evaluate("""() => ({
                  httpsProd: window.__AEVAL__.defaultCloudUrlForLocation({ protocol: 'https:', hostname: 'lyhgxlbl-netizen.github.io' }),
                  tcbStatic: window.__AEVAL__.defaultCloudUrlForLocation({ protocol: 'https:', hostname: 'cloud1-demo.tcloudbaseapp.com' }),
                  fileLocal: window.__AEVAL__.defaultCloudUrlForLocation({ protocol: 'file:', hostname: '' }),
                })""")
                self.assertEqual(
                    loc_defaults['httpsProd'],
                    'https://aeval-sandbox-d8gr5dtlt7c5caffa-1554507969.ap-shanghai.app.tcloudbase.com/aeval-api',
                )
                self.assertEqual(loc_defaults['tcbStatic'], loc_defaults['httpsProd'])
                self.assertEqual(loc_defaults['fileLocal'], '')
                self.assertTrue(page_off.evaluate("() => [...document.scripts].some(s => (s.getAttribute('src') || '') === './evidence_media.js')"))
                ctx_off.close()

                # 1. Device 1: maintainer imports a fake student, then that student submits Table A
                import_body = urllib.parse.urlencode({
                    'action': 'auth_login',
                    'payload': json.dumps({'emp_code': '2004820', 'password': '88888888'}),
                }).encode('utf-8')
                with urllib.request.urlopen(urllib.request.Request(
                    api_base, data=import_body, headers={'Content-Type': 'application/x-www-form-urlencoded'},
                ), timeout=5) as admin_resp:
                    admin_token = json.loads(admin_resp.read().decode('utf-8'))['token']
                roster_body = urllib.parse.urlencode({
                    'action': 'resident_roster_import',
                    'token': admin_token,
                    'payload': json.dumps({'students': [{'emp_code': 't99001', 'name': '测试学员'}]}),
                }).encode('utf-8')
                with urllib.request.urlopen(urllib.request.Request(
                    api_base, data=roster_body, headers={'Content-Type': 'application/x-www-form-urlencoded'},
                ), timeout=5) as roster_resp:
                    roster_json = json.loads(roster_resp.read().decode('utf-8'))
                self.assertTrue(roster_json['ok'])
                ctx_res = browser.new_context(viewport={'width': 390, 'height': 844})
                page_res = ctx_res.new_page()
                page_res.goto(cloud_url, wait_until='networkidle')
                self.assertIn('云端实时同步', page_res.locator('#btn-cloud-cfg').inner_text())
                page_res.locator('#inp-emp').fill('t99001')
                page_res.locator('#inp-pwd').fill('88888888')
                page_res.locator('#btn-login-submit').click()
                page_res.wait_for_selector('#resident-entries')
                page_res.locator('#entry-month').click()
                page_res.wait_for_selector('#resident-progress')
                self.assertIn('AN-', page_res.locator('#resident-progress').inner_text())
                page_res.locator('#ta-fid').select_option('5')  # 2007112 黄晓敏
                page_res.locator('#f-ta-step1 button[type="submit"]').click()
                for s_idx in range(4):
                    for q_idx in range(5):
                        page_res.locator(f'button[data-q="{s_idx}_{q_idx}"][data-val="5"]').click()
                    page_res.locator('#ta-next-btn').click()
                page_res.locator('#ta-comm').fill('床旁带教耐心细致')
                with page_res.expect_response(lambda r: _is_action(r, 'resident_table_a') and r.status == 200):
                    page_res.locator('#f-ta-submit button[type="submit"]').click()
                page_res.wait_for_selector('text=匿名提交成功', timeout=5000)

                # 2. Device 2 (Teacher 2007112 Phone): Login -> <3 Table A comments MUST be masked in network payload
                ctx_tea = browser.new_context(viewport={'width': 390, 'height': 844})
                page_tea = ctx_tea.new_page()
                page_tea.goto(cloud_url, wait_until='networkidle')
                page_tea.locator('#inp-emp').fill('2007112')
                page_tea.locator('#inp-pwd').fill('88888888')
                with page_tea.expect_response(lambda r: _is_action(r, 'auth_login')) as login_resp_info:
                    page_tea.locator('#btn-login-submit').click()
                login_json = login_resp_info.value.json()
                self.assertNotIn('passwordHashes', login_json['state'])
                self.assertEqual(login_json['state']['cloudScoped'], 'teacher')
                self.assertEqual(len(login_json['state']['tableA']), 1)
                self.assertEqual(login_json['state']['tableA'][0]['comments'], '')
                self.assertEqual(login_json['state']['tableA'][0]['rater_code'], 'ANON')
                page_tea.wait_for_selector('#user-badge')
                self.assertIn('黄晓敏', page_tea.locator('#user-badge').inner_text())
                self.assertEqual(page_tea.locator('#nav-tabs .tab-btn').count(), 2)
                nav_txt = page_tea.locator('#nav-tabs').inner_text()
                self.assertIn('年度汇总', nav_txt)
                self.assertIn('个人评价', nav_txt)
                self.assertNotIn('自评', nav_txt)
                self.assertNotIn('同行', nav_txt)
                self.assertEqual(page_tea.locator('#sb-submit-btn').count(), 0)
                self.assertEqual(page_tea.locator('#pb-submit-btn').count(), 0)

                # Table B storage stays available, but the page no longer collects it.
                # 28+38+19+10 = 95 must not appear on the annual board.
                save_body = urllib.parse.urlencode({
                    'action': 'table_b_save',
                    'token': login_json['token'],
                    'payload': json.dumps({'type': 'self', 'b1': 28, 'b2': 38, 'b3': 19, 'b4': 10}),
                }).encode('utf-8')
                save_req = urllib.request.Request(
                    api_base,
                    data=save_body,
                    headers={'Content-Type': 'application/x-www-form-urlencoded'},
                    method='POST',
                )
                with urllib.request.urlopen(save_req, timeout=5) as save_resp:
                    save_json = json.loads(save_resp.read().decode('utf-8'))
                self.assertTrue(save_json['ok'])
                self.assertNotIn('5%', save_json['message'])
                self.assertNotIn('15%', save_json['message'])
                self.assertEqual(len(save_json['state']['tableB']), 1)
                self.assertEqual(save_json['state']['tableB'][0]['total'], 95)

                # 3. Device 3 (Director 2000725 Desktop): Login sees Resident A live, not the stored Table B score.
                ctx_dir = browser.new_context(viewport={'width': 1280, 'height': 800})
                page_dir = ctx_dir.new_page()
                page_dir.goto(cloud_url, wait_until='networkidle')
                page_dir.locator('#inp-emp').fill('2000725')
                page_dir.locator('#inp-pwd').fill('88888888')
                with page_dir.expect_response(lambda r: _is_action(r, 'auth_login') and r.status == 200):
                    page_dir.locator('#btn-login-submit').click()
                page_dir.wait_for_selector('#admin-entries')
                page_dir.locator('#nav-tabs .tab-btn:has-text("年度汇总")').click()
                page_dir.wait_for_selector('tr:has-text("黄晓敏")')
                row_text = page_dir.locator('tr:has-text("黄晓敏")').inner_text()
                self.assertIn('100.0', row_text)
                self.assertNotIn('95.0', row_text)
                self.assertNotIn('自评', page_dir.locator('#nav-tabs').inner_text())
                self.assertIn('50%', page_dir.locator('.hdr-sub').inner_text())

                # 李宇 saves the module and is the only final reviewer. His login still sees the full summary.
                page_dir.locator('.tab-btn:has-text("表B")').click()
                page_dir.wait_for_selector('#admin-entry-month')
                page_dir.locator('#admin-entry-month').click()
                page_dir.locator('#tc-target-fid').select_option('3')
                page_dir.locator('input[name="ethics_note"]').fill('师德规范达标')
                with page_dir.expect_response(lambda r: _is_action(r, 'table_c_module') and r.status == 200):
                    page_dir.locator('#f-tc-mod button[type="submit"]').click()
                page_dir.wait_for_selector('button:has-text("最终复核与红线")')
                page_dir.locator('button:has-text("最终复核与红线")').click()
                with page_dir.expect_response(lambda r: _is_action(r, 'table_c_review') and r.status == 200) as rev_info:
                    page_dir.locator('.item-box:has-text("2004868 王静") button:has-text("签核通过")').click()
                self.assertEqual(rev_info.value.json()['status'], 'approved')

                # 4. Device 4 (EDU001 Desktop): Configure URL via UI modal (no ?api=), login, countersign 王静
                ctx_edu = browser.new_context(viewport={'width': 1280, 'height': 800})
                page_edu = ctx_edu.new_page()
                page_edu.goto(web_base, wait_until='networkidle')
                page_edu.locator('#btn-cloud-cfg').click()
                page_edu.locator('#cloud-url-inp').fill(api_base)
                with page_edu.expect_response(lambda r: _is_action(r, 'health') and r.status == 200):
                    page_edu.locator('#cloud-modal button:has-text("测试连通")').click()
                page_edu.wait_for_selector('text=连通成功')
                page_edu.locator('#cloud-modal button:has-text("保存并启用云同步")').click()
                page_edu.locator('#inp-emp').fill('EDU001')
                page_edu.locator('#inp-pwd').fill('88888888')
                with page_edu.expect_response(lambda r: _is_action(r, 'auth_login') and r.status == 200):
                    page_edu.locator('#btn-login-submit').click()
                page_edu.locator('.tab-btn:has-text("表B")').click()
                page_edu.wait_for_selector('#admin-entry-month')
                page_edu.locator('#admin-entry-month').click()
                page_edu.locator('button:has-text("最终复核与红线")').click()
                self.assertEqual(page_edu.locator('.item-box:has-text("2004868 王静")').count(), 0)
                self.assertTrue(page_edu.locator('tr:has-text("2004868 王静") button:has-text("签核通过")').is_disabled())

                # 5. Director refreshes page -> session restores cleanly & sees 王静 approved!
                page_dir.reload(wait_until='networkidle')
                page_dir.locator('.tab-btn:has-text("表B")').click()
                page_dir.wait_for_selector('#admin-entry-month')
                page_dir.locator('#admin-entry-month').click()
                page_dir.locator('button:has-text("分工录入与汇总")').click()
                self.assertIn('已生效', page_dir.locator('tr:has-text("王静")').inner_text())

                # 6. Remembered login survives a new browser context (WeChat close/reopen).
                remembered = ctx_tea.storage_state()
                token_in_ls = page_tea.evaluate("() => localStorage.getItem('anesthesia_cloud_token_v1') || ''")
                actor_in_ls = page_tea.evaluate("() => localStorage.getItem('anesthesia_cloud_actor_v1') || ''")
                self.assertTrue(token_in_ls)
                self.assertIn('2007112', actor_in_ls)
                ctx_reopen = browser.new_context(viewport={'width': 390, 'height': 844}, storage_state=remembered)
                page_reopen = ctx_reopen.new_page()
                page_reopen.goto(cloud_url, wait_until='domcontentloaded')
                page_reopen.wait_for_selector('#user-badge', timeout=5000)
                self.assertIn('黄晓敏', page_reopen.locator('#user-badge').inner_text())
                self.assertEqual(page_reopen.locator('#inp-emp').count(), 0)
                page_reopen.locator('#btn-logout').click()
                page_reopen.wait_for_selector('#inp-emp')
                self.assertEqual(page_reopen.evaluate("() => localStorage.getItem('anesthesia_cloud_token_v1') || ''"), '')
                ctx_reopen.close()

                # 7. Logged-out login screen warms the cloud function and does not pull private state.
                ctx_login = browser.new_context(viewport={'width': 390, 'height': 844})
                page_login = ctx_login.new_page()
                seen_actions = []
                page_login.on('request', lambda req: seen_actions.append(req.post_data or req.url))
                page_login.goto(cloud_url, wait_until='networkidle')
                page_login.wait_for_selector('#inp-emp')
                joined = '\n'.join(seen_actions)
                self.assertIn('action=health', joined)
                self.assertNotIn('action=sync_state', joined)
                ctx_login.close()

                ctx_res.close()
                ctx_tea.close()
                ctx_dir.close()
                ctx_edu.close()
            finally:
                browser.close()


if __name__ == '__main__':
    unittest.main(verbosity=2)
