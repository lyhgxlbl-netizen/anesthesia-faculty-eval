/* Main Application Controller */
window.EvalApp = (() => {
  const { request, setToken, esc } = window.EvalAPI;

  const state = {
    personas: [],
    actor: null,
    cycles: [],
    cycleId: null,
    quarter: '',
    activeTab: 'dashboard',
  };

  function getTabsForActor(actor) {
    if (!actor) return [];
    if (actor.system_role === 'director' || actor.system_role === 'secretary') {
      return [
        { id: 'dashboard', label: '📊 基地总榜与Z-score诊断' },
        { id: 'dim1', label: '📋 维度一台账与4重门禁' },
        { id: 'dim2', label: '🎯 维度二督导(附件8)与同行BARS' },
        { id: 'governance', label: '🔒 利益回避复核与红线' },
        { id: 'roster', label: '👥 16+动态师资名册' },
        { id: 'io', label: '📥 台账导入与脱敏导出' },
        { id: 'personal', label: '🪞 我的个人PDCA' },
      ];
    }
    if (actor.system_role === 'supervisor') {
      return [
        { id: 'dim2', label: '🎯 督导打分(附件8/4.1.2)与同行BARS' },
        { id: 'personal', label: '🪞 我的个人PDCA与申报' },
      ];
    }
    return [
      { id: 'personal', label: '🪞 我的个人PDCA与申报' },
      { id: 'dim2', label: '🤝 科内同行BARS盲评' },
    ];
  }

  async function reloadPersonas() {
    const res = await request('/api/auth/personas');
    state.personas = res.personas;
    const sel = document.getElementById('sel-persona');
    const curCode = state.actor ? state.actor.emp_code : 'MZ001';
    sel.innerHTML = state.personas
      .map(p => `<option value="${esc(p.emp_code)}" ${p.emp_code === curCode ? 'selected' : ''}>${esc(p.name)} · ${esc(p.role_label)}</option>`)
      .join('');
  }

  async function loginAs(empCode) {
    const res = await request('/api/auth/login', { method: 'POST', json: { emp_code: empCode } });
    const prevEmp = state.actor ? state.actor.emp_code : null;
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
    const roleDesc = a.is_edu_office
      ? '外部交叉复核权限：可审批基地主任及全体教管成员的交叉复核项与红线签批。'
      : a.system_role === 'director'
        ? '基地主任/教学主任权限：可查看全科总榜、审批教管交叉复核（排除本人）、签批红线与冻结账期。'
        : a.system_role === 'secretary'
          ? '教学秘书权限：可维护名册、录入/导入台账与审批普通师资；审批教管小组成员或本人项时系统将触发 HTTP 403 利益回避锁。'
          : a.system_role === 'supervisor'
            ? '督导专家权限：可填写《附件8》/《4.1.2》现场督导与同行 BARS，个人端严格仅看本人报告。'
            : '带教老师个人端：严格最小权限，仅可查看本人 PDCA 报告、提交 0% 自评/加分证明/申诉及参与同行 BARS 盲评。';

    document.getElementById('role-banner').innerHTML = `
      <div>
        <strong>当前身份：${esc(a.name)}（${esc(a.emp_code)} · ${esc(a.role_label)}）</strong>
        <span style="margin-left:8px;">${esc(roleDesc)}</span>
      </div>
    `;
  }

  async function renderActiveTab() {
    const root = document.getElementById('view-root');
    root.innerHTML = '<div class="card"><p class="card-sub">正在计算客观指标与 Z-score 校准...</p></div>';
    try {
      if (state.activeTab === 'dashboard') await window.ViewsAdmin.renderDashboard(root, state);
      else if (state.activeTab === 'dim1') await window.ViewsEval.renderDim1View(root, state);
      else if (state.activeTab === 'dim2') await window.ViewsEval.renderDim2View(root, state);
      else if (state.activeTab === 'governance') await window.ViewsEval.renderGovernanceView(root, state);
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
    document.getElementById('sel-quarter').onchange = (e) => {
      state.quarter = e.target.value;
      renderActiveTab();
    };
    await loginAs('MZ001'); // Start as Base Director (李宇)
  }

  window.addEventListener('DOMContentLoaded', init);
  return { refresh, reloadPersonas, loginAs };
})();
