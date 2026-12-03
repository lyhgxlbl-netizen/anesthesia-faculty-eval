/* Main Application Controller (2026 3-Party Weighted Edition: 40/5/15/40) */
window.EvalApp = (() => {
  const { request, setToken, esc } = window.EvalAPI;

  const state = {
    personas: [],
    actor: null,
    cycles: [],
    cycleId: null,
    activeTab: 'dashboard',
  };

  function getTabsForActor(actor) {
    if (!actor) return [];
    if (actor.is_resident_guest) {
      return [{ id: 'resident_form', label: '🎓 规培学员匿名出科评价（表A · 40%）' }];
    }
    if (actor.system_role === 'director' || actor.system_role === 'secretary') {
      return [
        { id: 'dashboard',     label: '📊 年度汇总与结果分析' },
        { id: 'resident_form', label: '🎓 学员匿名评价(表A·40%)' },
        { id: 'table_b',       label: '🤝 自评5%与同行互评15%(表B)' },
        { id: 'table_c',       label: '🏛️ 教管评分40%(表C)与复核' },
        { id: 'roster',        label: '👥 16+动态师资名册' },
        { id: 'io',            label: '📥 Excel导入与脱敏导出' },
        { id: 'personal',      label: '🪞 个人PDCA诊断' },
      ];
    }
    if (actor.system_role === 'supervisor') {
      return [
        { id: 'table_b',       label: '🤝 自评5%与同行互评15%(表B)' },
        { id: 'personal',      label: '🪞 我的个人PDCA' },
        { id: 'resident_form', label: '🎓 学员扫码端预览(表A)' },
      ];
    }
    return [
      { id: 'personal',      label: '🪞 我的个人PDCA' },
      { id: 'table_b',       label: '🤝 自评5%与同行互评15%(表B)' },
    ];
  }

  async function reloadPersonas() {
    const res = await request('/api/auth/personas');
    state.personas = res.personas;
    const sel = document.getElementById('sel-persona');
    const curCode = state.actor ? state.actor.emp_code : 'MZ001';
    sel.innerHTML =
      `<option value="__RESIDENT__" ${curCode === '__RESIDENT__' ? 'selected' : ''}>🎓 规培学员（匿名免登录扫码填报）</option>` +
      state.personas
        .map(p => `<option value="${esc(p.emp_code)}" ${p.emp_code === curCode ? 'selected' : ''}>${esc(p.name)} · ${esc(p.role_label)}</option>`)
        .join('');
  }

  async function loginAs(empCode) {
    const prevEmp = state.actor ? state.actor.emp_code : null;
    if (empCode === '__RESIDENT__') {
      setToken('');
      state.actor = {
        id: -1, emp_code: '__RESIDENT__', name: '规培学员（匿名）',
        role_label: '出科扫码匿名填报', system_role: 'resident',
        is_resident_guest: true, is_edu_office: false, is_teaching_group: false,
      };
      const pub = await request('/api/public/roster-for-resident');
      if (pub.cycle) state.cycleId = pub.cycle.id;
      state.activeTab = 'resident_form';
      renderChrome();
      await renderActiveTab();
      return;
    }

    const res = await request('/api/auth/login', { method: 'POST', json: { emp_code: empCode } });
    setToken(res.token);
    state.actor = res.actor;
    const cycRes = await request('/api/cycles');
    state.cycles = cycRes.cycles;
    if (!state.cycleId && state.cycles.length) {
      state.cycleId = state.cycles[0].id;
    }
    const selCyc = document.getElementById('sel-cycle');
    selCyc.innerHTML = state.cycles
      .map(c => `<option value="${c.id}" ${c.id === state.cycleId ? 'selected' : ''}>${esc(c.year)}年度 (${c.status === 'frozen' ? '已冻结' : '进行中'})</option>`)
      .join('');

    const tabs = getTabsForActor(state.actor);
    if (prevEmp !== empCode || !tabs.some(t => t.id === state.activeTab)) {
      state.activeTab = tabs[0].id;
    }
    renderChrome();
    await renderActiveTab();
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
    const roleDesc = a.is_resident_guest
      ? '免登录匿名通道：使用流水号/脱敏学号（如 X2026-088）提交表A（权重40%），严禁填写真实姓名，单人原话<3份绝不向带教老师暴露。'
      : a.is_edu_office
        ? '外部交叉复核权限：可审批基地主任及全体教管成员的表C评分与申诉。'
        : a.system_role === 'director'
          ? '基地/教学主任权限：查看全科年度汇总与结果分析、审批教管交叉复核（排除本人）与冻结账期。'
          : a.system_role === 'secretary'
            ? '教学秘书权限：维护名册、导入表A/B/C Excel、录入普通师资表C；审批教管小组成员表C时触发 HTTP 403 利益回避硬锁。'
            : a.system_role === 'supervisor'
              ? '督导/同行权限：填报表B自评（5%）与同行互评（15%）、录入现场督导记录，个人端仅看本人报告。'
              : '带教老师个人端：严格最小权限，仅查看本人评价结果与匿名化建议，并填报表B自评与同行互评。';

    document.getElementById('role-banner').innerHTML = `
      <div>
        <strong>当前身份：${esc(a.name)}（${esc(a.role_label)}）</strong>
        <span style="margin-left:8px;">${esc(roleDesc)}</span>
      </div>
    `;
  }

  async function renderActiveTab() {
    const root = document.getElementById('view-root');
    root.innerHTML = '<div class="card"><p class="card-sub">正在计算 40%/5%/15%/40% 三方加权结果...</p></div>';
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

  async function refresh() {
    await loginAs(state.actor ? state.actor.emp_code : 'MZ001');
  }

  async function init() {
    await reloadPersonas();
    document.getElementById('sel-persona').onchange = (e) => loginAs(e.target.value);
    document.getElementById('sel-cycle').onchange = (e) => {
      state.cycleId = Number(e.target.value);
      renderActiveTab();
    };
    await loginAs('MZ001');
  }

  window.addEventListener('DOMContentLoaded', init);
  return { refresh, reloadPersonas, loginAs };
})();
