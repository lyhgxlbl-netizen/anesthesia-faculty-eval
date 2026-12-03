/* Main Application Controller: Login Gate (emp_code + password 88888888) + 17 Residents No-Login Entry + Strict 7-Admin vs 9-Faculty RBAC */
window.EvalApp = (() => {
  const { request, setToken, toast, esc } = window.EvalAPI;

  const state = {
    mode: 'login', // 'login' | 'resident' | 'faculty'
    actor: null,
    cycles: [],
    cycleId: null,
    activeTab: 'dashboard',
  };

  function isFullAdmin(actor) {
    return actor && (actor.system_role === 'director' || actor.system_role === 'secretary');
  }

  function getTabsForActor(actor) {
    if (!actor) return [];
    if (actor.is_resident_guest) {
      return [];
    }
    if (isFullAdmin(actor)) {
      return [
        { id: 'dashboard',     label: '📊 年度汇总与结果分析' },
        { id: 'resident_form', label: '🎓 学员评价明细(表A·40%)' },
        { id: 'table_b',       label: '🤝 自评5%与同行互评15%(表B)' },
        { id: 'table_c',       label: '🏛️ 教管评分40%(表C)与复核' },
        { id: 'roster',        label: '👥 16+师资名册与工号' },
        { id: 'io',            label: '📥 Excel导入与脱敏导出' },
        { id: 'personal',      label: '🪞 个人PDCA诊断' },
      ];
    }
    // 普通师资严格最小权限：仅个人评价与自评/互评
    return [
      { id: 'personal', label: '🪞 我的个人评价与PDCA' },
      { id: 'table_b',  label: '🤝 教师自评(5%)与同行互评(15%)' },
    ];
  }

  function renderLoginGate() {
    state.mode = 'login';
    state.actor = null;
    setToken('');
    sessionStorage.removeItem('eval_auth_token');
    sessionStorage.removeItem('eval_auth_actor');

    document.getElementById('topbar-controls').style.display = 'none';
    document.getElementById('nav-strip').style.display = 'none';
    document.getElementById('role-banner').style.display = 'none';

    const root = document.getElementById('view-root');
    root.innerHTML = `
      <div class="grid-2" style="max-width:920px;margin:20px auto;align-items:stretch;">
        <div class="card" style="display:flex;flex-direction:column;justify-content:space-between;border:2px solid #2563EB;background:linear-gradient(180deg,#EFF6FF 0%,#FFFFFF 42%);">
          <div>
            <span class="pill pill-primary" style="margin-bottom:10px;">17位在培规培学员专用 · 无需登录</span>
            <h2 class="card-title" style="font-size:20px;margin-bottom:8px;">🎓 规培学员出科匿名评价（表A · 权重 40%）</h2>
            <p class="card-sub" style="font-size:13px;line-height:1.7;">
              规培学员出科当天扫码进入，<strong>无需账号密码登录</strong>，直接选择您当月的带教老师完成评价即可。
            </p>
            <ul style="font-size:13px;color:var(--muted);padding-left:18px;line-height:1.8;margin:12px 0;">
              <li>覆盖全部 <strong>16 位</strong>在岗带教老师（工号+姓名清晰核对）</li>
              <li>系统自动生成匿名流水号，严禁填写真实姓名</li>
              <li>单人有效份数不足 3 份时绝不向带教老师展示原话</li>
            </ul>
          </div>
          <button id="btn-enter-resident" type="button" class="btn btn-primary" style="width:100%;padding:12px;font-size:15px;">
            🎓 我是规培学员 · 免登录进入评价
          </button>
        </div>

        <div class="card" style="display:flex;flex-direction:column;justify-content:space-between;">
          <div>
            <span class="pill pill-muted" style="margin-bottom:10px;">师资与教学管理人员入口</span>
            <h2 class="card-title" style="font-size:20px;margin-bottom:8px;">🔐 师资 / 教管工号登录</h2>
            <p class="card-sub" style="font-size:13px;">账号为本人<strong>工号</strong>，初始密码为 <strong>88888888</strong>（登录后可自行修改）。</p>
            <form id="form-login" style="display:flex;flex-direction:column;gap:12px;margin-top:14px;">
              <div class="field">
                <label>工号 *</label>
                <input id="inp-emp" name="emp_code" type="text" placeholder="请输入工号（如 2000725）" autocomplete="username" required />
              </div>
              <div class="field">
                <label>登录密码 *</label>
                <input id="inp-pwd" name="password" type="password" placeholder="初始密码 88888888" autocomplete="current-password" required />
              </div>
              <button type="submit" class="btn btn-primary" style="width:100%;padding:11px;font-size:15px;">登录系统</button>
            </form>
          </div>
          <div style="font-size:12px;color:var(--muted);margin-top:14px;padding-top:10px;border-top:1px solid var(--border-soft);">
            权限说明：仅基地教管授权成员拥有全科管理权限；其余带教师资登录后仅可进行本人自评、同行互评与查看本人评价诊断。
          </div>
        </div>
      </div>
    `;

    document.getElementById('btn-enter-resident').onclick = () => enterResidentMode();
    document.getElementById('form-login').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await request('/api/auth/login', {
          method: 'POST',
          json: { emp_code: String(fd.get('emp_code') || '').trim(), password: String(fd.get('password') || '').trim() },
        });
        await completeFacultyLogin(res.token, res.actor);
      } catch (_) {}
    };
  }

  async function enterResidentMode() {
    state.mode = 'resident';
    setToken('');
    state.actor = {
      id: -1, emp_code: '__RESIDENT__', name: '规培学员（匿名）',
      role_label: '出科免登录评价', system_role: 'resident',
      is_resident_guest: true, is_edu_office: false, is_teaching_group: false,
    };
    const pub = await request('/api/public/roster-for-resident');
    if (pub.cycle) state.cycleId = pub.cycle.id;

    document.getElementById('topbar-controls').style.display = 'flex';
    document.getElementById('sel-cycle').style.display = 'none';
    document.getElementById('btn-change-pw').style.display = 'none';
    document.getElementById('user-badge').textContent = '🎓 规培学员（免登录匿名通道）';
    document.getElementById('btn-logout').textContent = '返回登录页';
    document.getElementById('nav-strip').style.display = 'none';

    const banner = document.getElementById('role-banner');
    banner.style.display = 'flex';
    banner.innerHTML = '<div><strong>🎓 17 位在培规培学员出科评价通道（无需登录）</strong>：请选择您当月的带教老师完成表A评价，提交后系统严格匿名保护。</div>';

    state.activeTab = 'resident_form';
    await renderActiveTab();
  }

  async function completeFacultyLogin(token, actor) {
    state.mode = 'faculty';
    setToken(token);
    state.actor = actor;
    sessionStorage.setItem('eval_auth_token', token);
    sessionStorage.setItem('eval_auth_actor', JSON.stringify(actor));

    const cycRes = await request('/api/cycles');
    state.cycles = cycRes.cycles;
    if (!state.cycleId && state.cycles.length) {
      state.cycleId = state.cycles[0].id;
    }
    const selCyc = document.getElementById('sel-cycle');
    selCyc.style.display = '';
    selCyc.innerHTML = state.cycles
      .map(c => `<option value="${c.id}" ${c.id === state.cycleId ? 'selected' : ''}>${esc(c.year)}年度 (${c.status === 'frozen' ? '已冻结' : '进行中'})</option>`)
      .join('');

    const tabs = getTabsForActor(actor);
    state.activeTab = tabs[0].id;

    document.getElementById('topbar-controls').style.display = 'flex';
    document.getElementById('user-badge').textContent = `${actor.emp_code} ${actor.name} · ${actor.role_label}`;
    document.getElementById('btn-change-pw').style.display = actor.is_edu_office ? 'none' : '';
    document.getElementById('btn-logout').textContent = '退出登录';
    document.getElementById('nav-strip').style.display = 'block';

    renderChrome();
    await renderActiveTab();
    if (actor.is_default_password) {
      toast('当前仍使用初始密码 88888888，建议点击右上角「改密码」修改个人密码', 'warn');
    }
  }

  function renderChrome() {
    const tabs = getTabsForActor(state.actor);
    const nav = document.getElementById('nav-tabs');
    nav.innerHTML = tabs
      .map(t => `<button class="nav-btn ${t.id === state.activeTab ? 'active' : ''}" data-tab="${t.id}">${t.label}</button>`)
      .join('');
    nav.querySelectorAll('.nav-btn').forEach(btn => {
      btn.onclick = () => {
        state.activeTab = btn.dataset.tab;
        renderChrome();
        renderActiveTab();
      };
    });

    const a = state.actor;
    const roleDesc = isFullAdmin(a)
      ? '全权限账号：可查看全科年度汇总与结果分析、维护师资名册与工号、管理表A/B/C评分与导入导出（本人表C仍受利益回避约束）。'
      : '带教老师个人权限：严格最小权限，仅可填报本人自评(5%)与同行互评(15%)，并查阅本人评价诊断与匿名建议。';
    const banner = document.getElementById('role-banner');
    banner.style.display = 'flex';
    banner.innerHTML = `
      <div>
        <strong>当前登录：${esc(a.emp_code)} ${esc(a.name)}（${esc(a.role_label)}）</strong>
        <span style="margin-left:8px;">${esc(roleDesc)}</span>
      </div>
    `;
  }

  async function renderActiveTab() {
    const root = document.getElementById('view-root');
    root.innerHTML = '<div class="card"><p class="card-sub">正在加载数据...</p></div>';
    try {
      if (state.activeTab === 'dashboard') await window.ViewsAdmin.renderDashboard(root, state);
      else if (state.activeTab === 'resident_form') await window.ViewsEval.renderResidentForm(root, state);
      else if (state.activeTab === 'table_b') await window.ViewsEval.renderTableBView(root, state);
      else if (state.activeTab === 'table_c') await window.ViewsEval.renderTableCView(root, state);
      else if (state.activeTab === 'roster') await window.ViewsAdmin.renderRosterView(root, state);
      else if (state.activeTab === 'io') await window.ViewsAdmin.renderImportExportView(root, state);
      else if (state.activeTab === 'personal') await window.ViewsTeacher.renderPersonalPortal(root, state);
    } catch (err) {
      root.innerHTML = `<div class="card"><p style="color:var(--danger);">加载视图失败：${esc(err.message)}</p></div>`;
    }
  }

  async function promptChangePassword() {
    const oldPwd = prompt('请输入当前密码（初始密码为 88888888）：');
    if (!oldPwd) return;
    const newPwd = prompt('请输入新密码（至少 6 位）：');
    if (!newPwd || newPwd.length < 6) {
      toast('新密码长度至少为 6 位', 'warn');
      return;
    }
    try {
      await request('/api/auth/change-password', {
        method: 'POST',
        json: { old_password: oldPwd, new_password: newPwd },
      });
      toast('个人登录密码已修改成功！');
    } catch (_) {}
  }

  async function refresh() {
    if (state.mode === 'faculty') await renderActiveTab();
  }

  async function init() {
    document.getElementById('sel-cycle').onchange = (e) => {
      state.cycleId = Number(e.target.value);
      renderActiveTab();
    };
    document.getElementById('btn-logout').onclick = () => renderLoginGate();
    document.getElementById('btn-change-pw').onclick = () => promptChangePassword();

    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'resident') {
      await enterResidentMode();
      return;
    }

    const savedTok = sessionStorage.getItem('eval_auth_token');
    const savedAct = sessionStorage.getItem('eval_auth_actor');
    if (savedTok && savedAct) {
      try {
        setToken(savedTok);
        await request('/api/me');
        await completeFacultyLogin(savedTok, JSON.parse(savedAct));
        return;
      } catch (_) {
        sessionStorage.removeItem('eval_auth_token');
        sessionStorage.removeItem('eval_auth_actor');
      }
    }
    renderLoginGate();
  }

  window.addEventListener('DOMContentLoaded', init);
  return { refresh, renderLoginGate, enterResidentMode };
})();
