/* Table A (Resident 40% Anonymous), Table B (Self 5% + Peer 15%), Table C (Mgmt 40% + Recusal Cross-Review + Veto) */
window.ViewsEval = (() => {
  const { request, toast, esc } = window.EvalAPI;

  function facultyOptions(roster, excludeId = null) {
    return roster
      .filter(f => (f.status === undefined || f.status === 'active') && f.id !== excludeId)
      .map(f => `<option value="${f.id}">${esc(f.emp_code)} ${esc(f.name)}（${esc(f.title)}）</option>`)
      .join('');
  }

  // 严格对齐《麻醉师资评价方案(2025).docx》表1 & IMG_3520 表A（5分制，4维×5题×5分=100分）
  const TABLE_A_RUBRIC = [
    {
      key: 'attitude_score', title: '一、带教态度（25分 · 5题×5分）',
      items: [
        '对住培医师严格要求，全面关心住培医师成长',
        '言传身教，为人师表',
        '工作责任心强，精益求精',
        '带教时间分配合理，按时开始',
        '带教前准备充分，符合培训《标准》',
      ],
    },
    {
      key: 'content_score', title: '二、带教内容（25分 · 5题×5分）',
      items: [
        '自身知识渊博，专业理论扎实，病例分析透彻',
        '能按照培训《标准》认真制订培养计划',
        '针对不同年级住培医师，分阶段实施培养内容',
        '及时检查并指导病历书写，修改病历并评定',
        '注重对住培医师的临床基本技能的培训及人文素养的培养',
      ],
    },
    {
      key: 'method_score', title: '三、教学方法（25分 · 5题×5分）',
      items: [
        '教学方法、手段和形式与内容和谐统一',
        '语言准确、精练、生动，重点突出',
        '注重启发思维和能力培养',
        '高度结合临床，举例恰当，注意住培医师信息反馈',
        '培养住培医师临床思维和独立工作的能力',
      ],
    },
    {
      key: 'effect_score', title: '四、教学效果（25分 · 5题×5分）',
      items: [
        '能吸引住培医师注意力，指导氛围活跃',
        '在培养住培医师专业技能的同时，注重医德建设',
        '住培医师的分析问题和解决问题的能力得到提高',
        '住培医师的科研和论文写作能力得到提高',
        '符合培养标准要求，完成培养计划',
      ],
    },
  ];

  async function renderResidentForm(root, state) {
    const pub = await request('/api/public/roster-for-resident');
    const faculty = pub.faculty || [];
    const cid = pub.cycle ? pub.cycle.id : state.cycleId;
    const isAdmin = ['secretary', 'director'].includes(state.actor.system_role);
    let tableAListHtml = '';
    if (isAdmin) {
      const aRes = await request(`/api/table-a?cycle_id=${cid}`);
      tableAListHtml = `
        <div class="card">
          <div class="card-header"><h3 class="card-title">表A 已回收学员评价明细（共 ${aRes.records.length} 份 · 仅全权限教管可见）</h3></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>匿名编号</th><th>被评师资</th><th>月份</th><th class="num">态度(25)</th><th class="num">内容(25)</th><th class="num">方法(25)</th><th class="num">效果(25)</th><th class="num">总分</th><th>有效性</th><th>操作</th></tr></thead>
              <tbody>
                ${aRes.records.slice(0, 30).map(r => `
                  <tr>
                    <td class="num">${esc(r.rater_code)}</td>
                    <td><span class="num" style="color:var(--primary);font-weight:700;">${esc(r.emp_code)}</span> <strong>${esc(r.faculty_name)}</strong></td>
                    <td class="num">${esc(r.rotation_month)}</td>
                    <td class="num">${r.attitude_score}</td>
                    <td class="num">${r.content_score}</td>
                    <td class="num">${r.method_score}</td>
                    <td class="num">${r.effect_score}</td>
                    <td class="num"><strong>${r.total_score}</strong></td>
                    <td><span class="pill ${r.is_valid ? 'pill-success' : 'pill-danger'}">${r.is_valid ? '有效' : '已剔除'}</span></td>
                    <td>
                      <button class="btn btn-sm btn-secondary" data-toggle-valid="${r.id}" data-cur="${r.is_valid}">
                        ${r.is_valid ? '标记剔除' : '恢复有效'}
                      </button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    const nowYm = new Date().toISOString().slice(0, 7);
    const randCode = `X2026-${String(Math.floor(100 + Math.random() * 899))}`;
    const rubricHtml = TABLE_A_RUBRIC.map((sec, sIdx) => `
      <div style="grid-column:1/-1;border:1px solid var(--border-soft);border-radius:10px;padding:12px 14px;background:#F8FAFC;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <strong style="font-size:14px;color:var(--navy);">${sec.title}</strong>
          <span class="pill pill-primary" id="sub-${sec.key}">小计 20 / 25</span>
        </div>
        ${sec.items.map((txt, qIdx) => {
          const fname = `q_${sIdx}_${qIdx}`;
          return `
            <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:7px 0;border-top:1px solid #E2E8F0;">
              <span style="font-size:13px;flex:1;min-width:220px;">${sIdx * 5 + qIdx + 1}. ${esc(txt)}</span>
              <div style="display:flex;gap:6px;flex-wrap:nowrap;">
                ${[5, 4, 3, 2, 1].map(sc => `
                  <label style="display:inline-flex;align-items:center;gap:3px;font-size:12px;padding:4px 8px;border:1px solid #CBD5E1;border-radius:6px;background:#fff;cursor:pointer;">
                    <input type="radio" name="${fname}" value="${sc}" data-sec="${sec.key}" ${sc === 4 ? 'checked' : ''} /> ${sc}分
                  </label>
                `).join('')}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `).join('');

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">🎓 表A · 住院医师规范化培训指导老师教学质量评价表（5分制 · 满分100 · 权重40%）</h2>
            <p class="card-sub">17位规培学员出科当天扫码免登录填写；按医院《表1》全部 20 项指标逐项打分（5=非常满意 … 1=不满意），系统自动汇总四维得分与总分。</p>
          </div>
          <div style="text-align:right;white-space:nowrap;">
            <div style="font-size:11px;color:var(--muted);">当前评价总分</div>
            <div id="ta-live-total" style="font-size:24px;font-weight:800;color:var(--primary);">80 <span style="font-size:12px;color:var(--muted);">/ 100</span></div>
          </div>
        </div>
        <form id="form-table-a" class="form-grid">
          <div class="field"><label>请选择您当月的带教老师 *</label><select name="faculty_id" required><option value="">-- 请选择当月带教老师 --</option>${facultyOptions(faculty)}</select></div>
          <div class="field"><label>轮转出科月份 *</label><input name="rotation_month" type="month" value="${nowYm}" required /></div>
          <div class="field"><label>匿名评价编号（自动生成，严禁填中文姓名）*</label><input name="rater_code" type="text" value="${randCode}" required /></div>
          ${rubricHtml}
          <div class="field" style="grid-column:1/-1;"><label>住培医师意见与建议（匿名聚合后反馈，严禁含患者姓名/住院号）</label><textarea name="comments" placeholder="请写明带教亮点或具体改进建议"></textarea></div>
          <div class="field" style="grid-column:1/-1;"><button type="submit" class="btn btn-primary" style="width:100%;padding:11px;font-size:15px;">匿名提交当月带教评价（表A）</button></div>
        </form>
      </div>
      ${tableAListHtml}
    `;

    const formEl = document.getElementById('form-table-a');
    function calcTotals() {
      const sums = { attitude_score: 0, content_score: 0, method_score: 0, effect_score: 0 };
      formEl.querySelectorAll('input[type="radio"]:checked').forEach(inp => {
        sums[inp.dataset.sec] += Number(inp.value);
      });
      let tot = 0;
      Object.entries(sums).forEach(([k, v]) => {
        tot += v;
        const badge = document.getElementById(`sub-${k}`);
        if (badge) badge.textContent = `小计 ${v} / 25`;
      });
      const live = document.getElementById('ta-live-total');
      if (live) live.innerHTML = `${tot} <span style="font-size:12px;color:var(--muted);">/ 100</span>`;
      return sums;
    }
    formEl.addEventListener('change', calcTotals);
    calcTotals();

    formEl.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      if (!fd.get('faculty_id')) {
        toast('请先选择您当月的带教老师', 'warn');
        return;
      }
      const sums = calcTotals();
      try {
        const res = await request('/api/public/resident-eval', {
          method: 'POST',
          json: {
            cycle_id: cid,
            faculty_id: Number(fd.get('faculty_id')),
            rater_code: fd.get('rater_code'),
            rotation_month: fd.get('rotation_month'),
            attitude_score: sums.attitude_score,
            content_score: sums.content_score,
            method_score: sums.method_score,
            effect_score: sums.effect_score,
            comments: fd.get('comments') || '',
          },
        });
        toast(`表A提交成功！${res.faculty_name} 得分 ${res.total_score} 分（已匿名入库）`);
        renderResidentForm(root, state);
      } catch (_) {}
    };

    root.querySelectorAll('[data-toggle-valid]').forEach(btn => {
      btn.onclick = async () => {
        const cur = btn.dataset.cur === '1';
        try {
          await request(`/api/table-a/${btn.dataset.toggleValid}/validity`, {
            method: 'PATCH',
            json: { is_valid: !cur, invalid_reason: cur ? '人工质控剔除' : '' },
          });
          toast(cur ? '已标记剔除该份评价' : '已恢复为有效评价');
          renderResidentForm(root, state);
        } catch (_) {}
      };
    });
  }

  async function renderTableBView(root, state) {
    const [rosterRes, tbRes] = await Promise.all([
      request('/api/roster'),
      request(`/api/table-b?cycle_id=${state.cycleId}`),
    ]);
    const optsNoSelf = facultyOptions(rosterRes.roster, state.actor.id);
    const isEdu = state.actor.is_edu_office;

    root.innerHTML = `
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">🪞 表B · 教师自评（权重 5% · 满分 100）</h2>
              <p class="card-sub">每位在岗师资 1 条年度自评（教学投入30 + 教学能力40 + 教研协作20 + 师德师风10）。</p>
            </div>
          </div>
          ${isEdu ? '<p class="card-sub">科教科复核员不参与教师自评。</p>' : `
          <form id="form-self-b" class="form-grid">
            <div class="field"><label>教学投入 (0–30分)</label><input name="investment_score" type="number" step="0.5" min="0" max="30" value="26" required /></div>
            <div class="field"><label>教学能力 (0–40分)</label><input name="ability_score" type="number" step="0.5" min="0" max="40" value="35" required /></div>
            <div class="field"><label>教研协作 (0–20分)</label><input name="research_collab_score" type="number" step="0.5" min="0" max="20" value="17" required /></div>
            <div class="field"><label>师德师风 (0–10分)</label><input name="ethics_score" type="number" step="0.5" min="0" max="10" value="9" required /></div>
            <div class="field" style="grid-column:1/-1;"><label>自评反思说明</label><input name="comments" type="text" placeholder="总结本年度临床带教亮点与改进方向" /></div>
            <div class="field"><button type="submit" class="btn btn-primary">提交本人表B自评(5%)</button></div>
          </form>`}
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">🤝 表B · 同行互评（权重 15% · 满分 100）</h2>
              <p class="card-sub">每位教师 ≥2 条同行互评（严禁本人自评冒充同行）；全打同分将触发 Z-score 低区分度监测预警。</p>
            </div>
          </div>
          ${isEdu ? '<p class="card-sub">同行互评须由麻醉科在岗主治及以上医师填报。</p>' : `
          <form id="form-peer-b" class="form-grid">
            <div class="field" style="grid-column:1/-1;"><label>被评同行（自动排除本人）*</label><select name="faculty_id">${optsNoSelf}</select></div>
            <div class="field"><label>教学投入 (0–30分)</label><input name="investment_score" type="number" step="0.5" min="0" max="30" value="26" required /></div>
            <div class="field"><label>教学能力 (0–40分)</label><input name="ability_score" type="number" step="0.5" min="0" max="40" value="35" required /></div>
            <div class="field"><label>教研协作 (0–20分)</label><input name="research_collab_score" type="number" step="0.5" min="0" max="20" value="17" required /></div>
            <div class="field"><label>师德师风 (0–10分)</label><input name="ethics_score" type="number" step="0.5" min="0" max="10" value="9" required /></div>
            <div class="field" style="grid-column:1/-1;"><label>同行客观评语</label><input name="comments" type="text" placeholder="基于共同带教观察的客观评价" /></div>
            <div class="field"><button type="submit" class="btn btn-primary">提交表B同行互评(15%)</button></div>
          </form>`}
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">表B 已录入记录（共 ${tbRes.records.length} 条）</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>类型</th><th>被评师资</th><th>评价人工号</th><th class="num">投入(30)</th><th class="num">能力(40)</th><th class="num">协作(20)</th><th class="num">师德(10)</th><th class="num">总分</th></tr></thead>
            <tbody>
              ${tbRes.records.slice(0, 25).map(r => `
                <tr>
                  <td><span class="pill ${r.eval_type === 'self' ? 'pill-muted' : 'pill-primary'}">${r.eval_type === 'self' ? '自评(5%)' : '互评(15%)'}</span></td>
                  <td><span class="num" style="color:var(--primary);font-weight:700;">${esc(r.emp_code)}</span> <strong>${esc(r.faculty_name)}</strong></td>
                  <td class="num">${esc(r.evaluator_code)}</td>
                  <td class="num">${r.investment_score}</td>
                  <td class="num">${r.ability_score}</td>
                  <td class="num">${r.research_collab_score}</td>
                  <td class="num">${r.ethics_score}</td>
                  <td class="num"><strong>${r.total_score}</strong></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    const fSelf = document.getElementById('form-self-b');
    if (fSelf) fSelf.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await request('/api/table-b', {
          method: 'POST',
          json: {
            cycle_id: state.cycleId, faculty_id: state.actor.id, eval_type: 'self',
            investment_score: Number(fd.get('investment_score')), ability_score: Number(fd.get('ability_score')),
            research_collab_score: Number(fd.get('research_collab_score')), ethics_score: Number(fd.get('ethics_score')),
            comments: fd.get('comments') || '',
          },
        });
        toast(`表B自评已保存（${res.total_score} 分，权重 5%）`);
        renderTableBView(root, state);
      } catch (_) {}
    };

    const fPeer = document.getElementById('form-peer-b');
    if (fPeer) fPeer.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await request('/api/table-b', {
          method: 'POST',
          json: {
            cycle_id: state.cycleId, faculty_id: Number(fd.get('faculty_id')), eval_type: 'peer',
            investment_score: Number(fd.get('investment_score')), ability_score: Number(fd.get('ability_score')),
            research_collab_score: Number(fd.get('research_collab_score')), ethics_score: Number(fd.get('ethics_score')),
            comments: fd.get('comments') || '',
          },
        });
        toast(`表B同行互评已保存（${res.total_score} 分，权重 15%）`);
        renderTableBView(root, state);
      } catch (_) {}
    };
  }

  async function renderTableCView(root, state) {
    const [rosterRes, tcRes, qRes] = await Promise.all([
      request('/api/roster'),
      request(`/api/table-c?cycle_id=${state.cycleId}`),
      request(`/api/cross-review/queue?cycle_id=${state.cycleId}`),
    ]);
    const optsNoSelf = facultyOptions(rosterRes.roster, state.actor.id);
    const codeById = Object.fromEntries(rosterRes.roster.map(f => [f.id, f.emp_code]));

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">🔒 利益回避与交叉复核待办（表C 教管评分 & 申诉）</h2>
            <p class="card-sub">教管小组成员的表C评分禁止本人自审或教学秘书审批（触发 HTTP 403 硬拦截），须由基地主任（非本人）或科教科复核员交叉复核。</p>
          </div>
        </div>
        ${qRes.table_c.length ? `
          <div class="table-wrap" style="margin-bottom:10px;">
            <table style="min-width:540px;">
              <thead><tr><th>被评师资</th><th class="num">基础分</th><th class="num">加分</th><th class="num">表C总分</th><th>依据说明</th><th>交叉复核</th></tr></thead>
              <tbody>
                ${qRes.table_c.map(c => `
                  <tr>
                    <td><span class="num" style="color:var(--primary);font-weight:700;">${esc(codeById[c.faculty_id] || '')}</span> <strong>${esc(c.faculty_name)}</strong> ${c.is_teaching_group ? '<span class="pill pill-warning">教管·需交叉复核</span>' : ''}</td>
                    <td class="num">${c.base_score}</td>
                    <td class="num">+${c.bonus_score}</td>
                    <td class="num"><strong>${c.mgmt_total}</strong></td>
                    <td style="font-size:12px;">${esc(c.evidence_note)}</td>
                    <td>
                      <div class="btn-group">
                        <button class="btn btn-sm btn-success" data-rev-tc="${c.id}" data-dec="approved">通过</button>
                        <button class="btn btn-sm btn-danger" data-rev-tc="${c.id}" data-dec="rejected">退回</button>
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : '<p class="card-sub">✅ 当前无待交叉复核的表C记录。</p>'}
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">🏛️ 表C · 教学管理人员年度考核评分录入（权重 40% · 基础100 + 加分≤10，封顶100）</h2>
            <p class="card-sub">85 分及以上须附督导记录，70 分以下须附扣分依据；「一票否决」为「是」时年度直接判定不合格。</p>
          </div>
        </div>
        <form id="form-table-c" class="form-grid">
          <div class="field"><label>被评师资（排除本人）*</label><select name="faculty_id">${optsNoSelf}</select></div>
          <div class="field"><label>1. 教学意识与师德 (0–15分)</label><input name="ethics_awareness" type="number" step="0.5" min="0" max="15" value="13.5" required /></div>
          <div class="field"><label>2. 教学活动 (0–25分)</label><input name="teaching_activity" type="number" step="0.5" min="0" max="25" value="22" required /></div>
          <div class="field"><label>3. 教学规范 (0–25分)</label><input name="teaching_norm" type="number" step="0.5" min="0" max="25" value="22" required /></div>
          <div class="field"><label>4. 会议与配合 (0–10分)</label><input name="meeting_coop" type="number" step="0.5" min="0" max="10" value="9" required /></div>
          <div class="field"><label>5. 督导与教学能力 (0–15分)</label><input name="supervision_cap" type="number" step="0.5" min="0" max="15" value="13" required /></div>
          <div class="field"><label>6. 教研与发展 (0–10分)</label><input name="research_dev" type="number" step="0.5" min="0" max="10" value="8" required /></div>
          <div class="field"><label>加分项 (0–10分，合并封顶100)</label><input name="bonus_score" type="number" step="0.5" min="0" max="10" value="0" /></div>
          <div class="field" style="grid-column:1/-1;"><label>督导记录 / 扣分依据（≥85分或&lt;70分必填）</label><input name="evidence_note" type="text" placeholder="如：Q3现场督导92分，完成年度查房与审核台账" /></div>
          <div class="field" style="grid-column:1/-1;">
            <div class="check-row">
              <label><input type="checkbox" name="veto_flag" /> <span style="color:var(--danger);font-weight:700;">一票否决（严重教学事故/师德违纪/造假 → 直接判定不合格）</span></label>
            </div>
          </div>
          <div class="field"><button type="submit" class="btn btn-primary">保存表C考核评分</button></div>
        </form>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">表C 全员评分台账（${tcRes.records.length} 条）</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>工号 姓名</th><th class="num">师德15</th><th class="num">活动25</th><th class="num">规范25</th><th class="num">会议10</th><th class="num">督导15</th><th class="num">教研10</th><th class="num">加分≤10</th><th class="num">表C总分</th><th>否决/状态</th></tr></thead>
            <tbody>
              ${tcRes.records.map(r => `
                <tr>
                  <td><span class="num" style="color:var(--primary);font-weight:700;">${esc(r.emp_code)}</span> <strong>${esc(r.faculty_name)}</strong></td>
                  <td class="num">${r.ethics_awareness}</td>
                  <td class="num">${r.teaching_activity}</td>
                  <td class="num">${r.teaching_norm}</td>
                  <td class="num">${r.meeting_coop}</td>
                  <td class="num">${r.supervision_cap}</td>
                  <td class="num">${r.research_dev}</td>
                  <td class="num">+${r.bonus_score}</td>
                  <td class="num"><strong>${r.mgmt_total}</strong></td>
                  <td>${r.veto_flag ? '<span class="pill pill-danger">一票否决</span>' : `<span class="pill ${r.review_status === 'approved' ? 'pill-success' : 'pill-warning'}">${esc(r.review_status)}</span>`}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    root.querySelectorAll('[data-rev-tc]').forEach(btn => {
      btn.onclick = async () => {
        try {
          await request(`/api/table-c/${btn.dataset.revTc}/review`, {
            method: 'POST',
            json: { decision: btn.dataset.dec, review_note: '交叉复核完成' },
          });
          toast('表C交叉复核已生效');
          renderTableCView(root, state);
        } catch (_) {}
      };
    });

    document.getElementById('form-table-c').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await request('/api/table-c', {
          method: 'POST',
          json: {
            cycle_id: state.cycleId, faculty_id: Number(fd.get('faculty_id')),
            ethics_awareness: Number(fd.get('ethics_awareness')), teaching_activity: Number(fd.get('teaching_activity')),
            teaching_norm: Number(fd.get('teaching_norm')), meeting_coop: Number(fd.get('meeting_coop')),
            supervision_cap: Number(fd.get('supervision_cap')), research_dev: Number(fd.get('research_dev')),
            bonus_score: Number(fd.get('bonus_score') || 0),
            veto_flag: fd.get('veto_flag') === 'on',
            evidence_note: fd.get('evidence_note') || '',
          },
        });
        toast(`表C已保存（总分 ${res.mgmt_total}，状态：${res.review_status}）`);
        renderTableCView(root, state);
      } catch (_) {}
    };
  }

  return { renderResidentForm, renderTableBView, renderTableCView };
})();
