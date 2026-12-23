/* Table A (6-Step Progressive Flow · 40%), Table B (Sliders+Steppers+Variance Hint · 5%+15%), Table C (6-Module Division+Final Review · 40%) */
window.ViewsEval = (() => {
  const { request, toast, esc } = window.EvalAPI;

  function facultyOptions(roster, excludeId = null, selectedId = null) {
    return roster
      .filter(f => (f.status === undefined || f.status === 'active') && f.id !== excludeId)
      .map(f => `<option value="${f.id}" ${String(f.id) === String(selectedId) ? 'selected' : ''}>${esc(f.emp_code)} ${esc(f.name)}（${esc(f.title)}）</option>`)
      .join('');
  }

  const TABLE_A_RUBRIC = [
    {
      key: 'attitude_score', short: '带教态度', title: '一、带教态度（25分 · 5题×5分）',
      chips: ['按时到岗与准备不足', '严管厚爱与耐心不够', '细节要求不够到位'],
      items: [
        '对住培医师严格要求，全面关心住培医师成长',
        '言传身教，为人师表',
        '工作责任心强，精益求精',
        '带教时间分配合理，按时开始',
        '带教前准备充分，符合培训《标准》',
      ],
    },
    {
      key: 'content_score', short: '带教内容', title: '二、带教内容（25分 · 5题×5分）',
      chips: ['理论结合临床偏少', '未按分层年级调整内容', '病历修改或技能指导偏少'],
      items: [
        '自身知识渊博，专业理论扎实，病例分析透彻',
        '能按照培训《标准》认真制订培养计划',
        '针对不同年级住培医师，分阶段实施培养内容',
        '及时检查并指导病历书写，修改病历并评定',
        '注重对住培医师的临床基本技能的培训及人文素养的培养',
      ],
    },
    {
      key: 'method_score', short: '教学方法', title: '三、教学方法（25分 · 5题×5分）',
      chips: ['启发互动提问偏少', '重点不够突出', '缺少及时床旁反馈'],
      items: [
        '教学方法、手段和形式与内容和谐统一',
        '语言准确、精练、生动，重点突出',
        '注重启发思维和能力培养',
        '高度结合临床，举例恰当，注意住培医师信息反馈',
        '培养住培医师临床思维和独立工作的能力',
      ],
    },
    {
      key: 'effect_score', short: '教学效果', title: '四、教学效果（25分 · 5题×5分）',
      chips: ['实操动手锻炼不足', '临床思维提升不明显', '科研或汇报指导欠缺'],
      items: [
        '能吸引住培医师注意力，指导氛围活跃',
        '在培养住培医师专业技能的同时，注重医德建设',
        '住培医师的分析问题和解决问题的能力得到提高',
        '住培医师的科研和论文写作能力得到提高',
        '符合培养标准要求，完成培养计划',
      ],
    },
  ];
  const TABLE_A_LABELS = { 5: '非常满意', 4: '满意', 3: '一般', 2: '较不满意', 1: '不满意' };
  const TABLE_A_QUICK_TAGS = [
    '分层提问清晰', '实操放手有度', '危重症思路透彻', '床旁示范规范',
    '建议增加床旁反馈', '建议增加术中启发提问', '建议明确出科阶段目标', '希望增加超声/气道实操机会',
  ];

  let taWiz = null;
  function resetTaWizard() {
    taWiz = {
      step: 1,
      faculty_id: '',
      rotation_month: new Date().toISOString().slice(0, 7),
      rater_code: `X2026-${String(Math.floor(100 + Math.random() * 899))}`,
      answers: {},
      lowChips: { attitude_score: [], content_score: [], method_score: [], effect_score: [] },
      lowNotes: { attitude_score: '', content_score: '', method_score: '', effect_score: '' },
      selectedTags: [],
      comments: '',
    };
  }
  function calcTaStats() {
    const dims = [0, 1, 2, 3].map(s => {
      let sum = 0, cnt = 0, hasLow = false;
      for (let q = 0; q < 5; q++) {
        const v = taWiz.answers[`${s}_${q}`];
        if (v !== undefined) { sum += v; cnt++; if (v <= 2) hasLow = true; }
      }
      return { sum, cnt, hasLow };
    });
    return {
      dims,
      answeredCount: dims.reduce((s, d) => s + d.cnt, 0),
      totalScore: dims.reduce((s, d) => s + d.sum, 0),
    };
  }
  function tableARadarSvg(a1, a2, a3, a4) {
    const cx = 170, cy = 104, rad = 64;
    const ang = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];
    const poly = (vals) => vals.map((v, i) => {
      const k = Math.max(0, Math.min(25, v || 0)) / 25 * rad;
      return `${(cx + k * Math.cos(ang[i])).toFixed(1)},${(cy + k * Math.sin(ang[i])).toFixed(1)}`;
    }).join(' ');
    const rings = [0.2, 0.4, 0.6, 0.8, 1].map(k => `<polygon points="${ang.map(a => `${(cx + rad * k * Math.cos(a)).toFixed(1)},${(cy + rad * k * Math.sin(a)).toFixed(1)}`).join(' ')}" fill="none" stroke="#CBD5E1" stroke-width="1"/>`).join('');
    const axes = ang.map(a => `<line x1="${cx}" y1="${cy}" x2="${(cx + rad * Math.cos(a)).toFixed(1)}" y2="${(cy + rad * Math.sin(a)).toFixed(1)}" stroke="#CBD5E1" stroke-width="1"/>`).join('');
    const obj = `<polygon points="${poly([a1, a2, a3, a4])}" fill="rgba(5,150,105,0.18)" stroke="#059669" stroke-width="2.2"/>`;
    const lbls = [
      [`态度 ${a1}/25`, cx, cy - rad - 10, 'middle'],
      [`内容 ${a2}/25`, cx + rad + 8, cy + 4, 'start'],
      [`方法 ${a3}/25`, cx, cy + rad + 16, 'middle'],
      [`效果 ${a4}/25`, cx - rad - 8, cy + 4, 'end'],
    ].map(([t, x, y, a]) => `<text x="${x}" y="${y}" text-anchor="${a}" fill="#0F2942" font-size="11.5" font-weight="600">${t}</text>`).join('');
    return `<svg viewBox="0 0 340 210" style="width:100%;max-width:320px;height:auto;display:block;margin:0 auto;" role="img" aria-label="表A四维评分雷达图">${rings}${axes}${obj}${lbls}</svg>`;
  }

  async function renderResidentForm(root, state) {
    if (!taWiz) resetTaWizard();
    const isStudent = !!(state.actor && (state.actor.is_resident || state.actor.system_role === 'resident'));
    if (isStudent && state.actor.anon_code) taWiz.rater_code = state.actor.anon_code;
    let progressHtml = '';
    if (isStudent) {
      try {
        const prog = await request('/api/resident/my-progress');
        if (prog.anon_code) taWiz.rater_code = prog.anon_code;
        const names = (prog.missing || []).map(f => `${f.emp_code} ${f.name}`).join('、');
        progressHtml = `<div id="resident-progress" class="card"><h2 class="card-title">本年度评价进度</h2><p class="card-sub">已评 <strong>${prog.done}</strong> / ${prog.total} 位，还剩 <strong>${(prog.missing || []).length}</strong> 位。匿名编码 <strong>${prog.anon_code}</strong>（不可修改）。</p>${names ? `<p class="card-sub">尚未评价：${names}</p>` : '<p class="card-sub">16 位在岗带教老师均已评价。</p>'}</div>`;
      } catch (_) {}
    }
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
              <thead><tr><th>匿名编号</th><th class="col-faculty">被评师资</th><th>月份</th><th class="num">态度(25)</th><th class="num">内容(25)</th><th class="num">方法(25)</th><th class="num">效果(25)</th><th class="num">总分</th><th>有效性</th><th>操作</th></tr></thead>
              <tbody>
                ${aRes.records.length ? aRes.records.slice(0, 30).map(r => `
                  <tr>
                    <td class="num">${esc(r.rater_code)}</td>
                    <td class="col-faculty"><span class="num" style="color:var(--primary);font-weight:700;">${esc(r.emp_code)}</span> <strong>${esc(r.faculty_name)}</strong></td>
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
                `).join('') : '<tr><td colspan="10" style="text-align:center;color:var(--muted);padding:18px;">暂无规培学员表A提交记录，学员扫码填报后将自动汇总至此。</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    const drawStep = () => {
      const st = calcTaStats();
      const step = taWiz.step;
      const stepNames = ['1·身份', '2·态度', '3·内容', '4·方法', '5·效果', '6·提交'];
      const tgt = faculty.find(f => String(f.id) === String(taWiz.faculty_id));

      const stickyHtml = `
        <div id="ta-sticky-bar" class="ta-sticky">
          <div class="row-between">
            <div style="font-size:13px;font-weight:700;color:var(--navy);">
              表A 规培出科评价 · 第 <span id="ta-step-num">${step}</span> / 6 步
              <span style="font-weight:500;color:var(--muted);margin-left:6px;">${step === 1 ? '身份确认' : (step <= 5 ? TABLE_A_RUBRIC[step - 2].short : '总分回显与轻量评语')}</span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;white-space:nowrap;">
              <span class="pill pill-muted" id="ta-ans-badge">已选 ${st.answeredCount}/20 题</span>
              <span class="pill pill-primary" id="ta-live-total" style="font-size:13px;">实时总分 <strong>${st.totalScore}</strong>/100</span>
            </div>
          </div>
          <div class="ta-steps">
            ${stepNames.map((nm, idx) => {
              const sNo = idx + 1;
              const isDone = (sNo === 1 && Boolean(taWiz.faculty_id)) || (sNo >= 2 && sNo <= 5 && st.dims[sNo - 2].cnt === 5) || (sNo === 6 && st.answeredCount === 20);
              return `<button type="button" class="ta-step-dot ${sNo === step ? 'cur' : (isDone ? 'done' : '')}" data-ta-jump="${sNo}">${nm}</button>`;
            }).join('')}
          </div>
          <div class="ta-prog-track"><div class="ta-prog-fill" style="width:${((step / 6) * 100).toFixed(1)}%;"></div></div>
        </div>
      `;

      let cardHtml = '';
      if (step === 1) {
        cardHtml = `
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Step 1 · 身份选择确认</h2>
                <p class="card-sub">17 位在培规培学员免登录扫码填报；共 6 步渐进引导，取消默认勾选，按临床客观体验真实评分。</p>
              </div>
            </div>
            <div class="item-box" style="background:rgba(5,150,105,0.06);border-color:rgba(5,150,105,0.22);color:var(--success);margin-bottom:14px;">
              <strong>严格匿名 · 仅聚合反馈</strong>：评价不采集学员真实姓名或学号；单名带教老师满 3 份有效评价后才合并反馈建议。
            </div>
            <form id="form-table-a" class="form-grid">
              <div class="field"><label>请选择您当月的带教老师 *</label><select id="ta-fid" name="faculty_id" required><option value="">-- 请选择当月带教老师 --</option>${facultyOptions(faculty, null, taWiz.faculty_id)}</select></div>
              <div class="field"><label>轮转出科月份 *</label><input id="ta-month" name="rotation_month" type="month" value="${esc(taWiz.rotation_month)}" required /></div>
              <div class="field" style="grid-column:1/-1;"><label>${isStudent ? '系统分配的匿名编码（不可修改）' : '匿名评价编号'} *</label><input id="ta-code" name="rater_code" type="text" value="${esc(taWiz.rater_code)}" ${isStudent ? 'readonly' : ''} required /></div>
              <div class="field" style="grid-column:1/-1;"><button type="submit" id="ta-step1-next" class="btn btn-primary" style="width:100%;font-size:15px;">开始分维评价（4 个维度 · 20 题）→</button></div>
            </form>
          </div>
        `;
      } else if (step >= 2 && step <= 5) {
        const sIdx = step - 2;
        const sec = TABLE_A_RUBRIC[sIdx];
        const ds = st.dims[sIdx];
        const missing = 5 - ds.cnt;
        const nextLabel = step < 5 ? `下一步：${TABLE_A_RUBRIC[sIdx + 1].short} →` : '下一步：总分回显与评语 →';
        cardHtml = `
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">${esc(sec.title)}</h2>
                <p class="card-sub">对象：<strong>${esc(tgt ? `${tgt.emp_code} ${tgt.name}` : '')}</strong> · ${esc(taWiz.rotation_month)}</p>
              </div>
              <div style="text-align:right;white-space:nowrap;">
                <span class="pill pill-primary" id="sub-${sec.key}" style="font-size:13px;">本维小计 ${ds.sum}/25</span>
                <div style="font-size:11px;color:var(--muted);margin-top:3px;" id="ta-dim-cnt">已选 ${ds.cnt}/5 题</div>
              </div>
            </div>
            <div>
              ${sec.items.map((txt, qIdx) => {
                const qKey = `${sIdx}_${qIdx}`;
                const chosen = taWiz.answers[qKey];
                const capText = chosen ? `${chosen} 分 · ${TABLE_A_LABELS[chosen]}` : '请点选分值（5=非常满意 → 1=不满意）';
                return `
                  <div class="ta-q-card" id="ta-q-${qKey}">
                    <div class="ta-q-title">${sIdx * 5 + qIdx + 1}. ${esc(txt)}</div>
                    <div class="seg-5" role="radiogroup" aria-label="${esc(txt)}">
                      ${[5, 4, 3, 2, 1].map(sc => {
                        const isSel = chosen === sc;
                        const activeCls = isSel ? (sc >= 4 ? 'active-high' : sc === 3 ? 'active-mid' : sc === 2 ? 'active-warn' : 'active-low') : '';
                        return `<button type="button" class="seg-btn ${activeCls}" data-q="${qKey}" data-val="${sc}" aria-pressed="${isSel}">${sc}<span style="font-size:10px;font-weight:500;">分</span></button>`;
                      }).join('')}
                    </div>
                    <div class="ta-q-cap"><span id="ta-cap-${qKey}">${capText}</span><span style="font-size:11px;color:var(--muted);">第 ${qIdx + 1}/5 题</span></div>
                  </div>
                `;
              }).join('')}
            </div>

            <div id="ta-low-drawer" class="ta-drawer ${ds.hasLow ? 'open' : ''}">
              <div class="ta-drawer-inner">
                <div class="ta-drawer-box">
                  <div style="font-size:13px;font-weight:700;">方便简单勾选或写明具体环节吗？仅用于匿名改进（选填）</div>
                  <div class="tag-cloud" style="margin:8px 0;">
                    ${sec.chips.map(ch => `<button type="button" class="q-tag ${(taWiz.lowChips[sec.key] || []).includes(ch) ? 'active' : ''}" data-low-chip="${esc(ch)}">${esc(ch)}</button>`).join('')}
                  </div>
                  <input id="ta-low-note" type="text" value="${esc(taWiz.lowNotes[sec.key] || '')}" placeholder="选填：如具体环节建议（严禁含患者姓名/住院号）" style="width:100%;min-height:42px;padding:8px 11px;border-radius:10px;border:1px solid #FCD34D;background:#fff;font-size:14px;"/>
                </div>
              </div>
            </div>

            <div class="row-between" style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border-soft);">
              <button type="button" class="btn btn-soft" data-ta-jump="${step - 1}">← 上一步</button>
              <button type="button" id="ta-next-btn" class="btn ${missing > 0 ? 'btn-soft' : 'btn-primary'}" style="${missing > 0 ? 'border-color:#F59E0B;color:#92400E;background:#FFFBEB;' : ''}">
                ${missing > 0 ? `还有 ${missing} 题未选 · 定位漏题` : nextLabel}
              </button>
            </div>
          </div>
        `;
      } else {
        const [d0, d1, d2, d3] = st.dims;
        cardHtml = `
          <div class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Step 6 · 总分回显与轻量评语</h2>
                <p class="card-sub">带教老师：<strong>${esc(tgt ? `${tgt.emp_code} ${tgt.name}` : '')}</strong> · ${esc(taWiz.rotation_month)} · 编码 ${esc(taWiz.rater_code)}</p>
              </div>
              <div style="text-align:right;white-space:nowrap;">
                <div style="font-size:11.5px;color:var(--muted);">表A 综合得分</div>
                <div style="font-size:26px;font-weight:800;color:var(--primary);">${st.totalScore} <span style="font-size:13px;color:var(--muted);">/ 100</span></div>
              </div>
            </div>
            <div class="grid-2" style="align-items:center;margin-bottom:14px;">
              <div>${tableARadarSvg(d0.sum, d1.sum, d2.sum, d3.sum)}</div>
              <div style="display:flex;flex-direction:column;gap:8px;">
                ${TABLE_A_RUBRIC.map((sec, i) => `
                  <button type="button" data-ta-jump="${i + 2}" class="item-box row-between" style="width:100%;margin-bottom:0;cursor:pointer;text-align:left;">
                    <span style="font-weight:600;color:var(--navy);">${esc(sec.short)}（点击可修改）</span>
                    <span class="pill ${st.dims[i].sum >= 20 ? 'pill-success' : 'pill-primary'}">${st.dims[i].sum} / 25</span>
                  </button>
                `).join('')}
              </div>
            </div>
            <form id="form-table-a-submit">
              <div style="font-size:12.5px;font-weight:700;color:var(--navy);">麻醉带教高频短评标签（点选即自动带入评语框）</div>
              <div class="tag-cloud">
                ${TABLE_A_QUICK_TAGS.map(t => `<button type="button" class="q-tag ${taWiz.selectedTags.includes(t) ? 'active' : ''}" data-qtag="${esc(t)}">${esc(t)}</button>`).join('')}
              </div>
              <div class="field"><label>住培医师意见与建议（匿名聚合后反馈，严禁含患者姓名/住院号）</label><textarea id="ta-comm" name="comments" placeholder="可直接点选上方短评标签或补充文字建议">${esc(taWiz.comments)}</textarea></div>
              <div class="row-between" style="margin-top:14px;">
                <button type="button" class="btn btn-soft" data-ta-jump="5">← 上一步</button>
                <button type="submit" class="btn btn-primary" style="min-width:190px;font-size:15px;">匿名提交当月带教评价（表A）</button>
              </div>
            </form>
          </div>
        `;
      }

      const wizardHtml = isStudent ? (progressHtml + stickyHtml + cardHtml) : (isAdmin ? '' : '<div class="card"><p class="card-sub">请使用规培医生账号登录后再评价。以往免登录提交的记录仍保留。</p></div>');
      root.innerHTML = wizardHtml + tableAListHtml;

      root.querySelectorAll('[data-ta-jump]').forEach(btn => {
        btn.onclick = () => {
          const targetStep = Number(btn.dataset.taJump);
          if (targetStep > 1 && !taWiz.faculty_id) {
            const fEl = document.getElementById('ta-fid');
            if (fEl && fEl.value) taWiz.faculty_id = fEl.value;
            else return toast('请先选择您当月的带教老师', 'warn');
          }
          if (targetStep === 6 && calcTaStats().answeredCount < 20) {
            return toast('请完成全部 20 题后查看汇总', 'warn');
          }
          taWiz.step = targetStep;
          drawStep();
        };
      });

      const f1El = document.getElementById('form-table-a');
      if (f1El) {
        f1El.onsubmit = (e) => {
          e.preventDefault();
          const fId = document.getElementById('ta-fid').value;
          const m = document.getElementById('ta-month').value;
          const code = document.getElementById('ta-code').value.trim();
          if (!fId) return toast('请先选择您当月的带教老师', 'warn');
          if (/[\u4e00-\u9fa5]/.test(code)) return toast('匿名编号严禁填写中文姓名', 'err');
          taWiz.faculty_id = fId;
          taWiz.rotation_month = m;
          taWiz.rater_code = code;
          taWiz.step = 2;
          drawStep();
        };
      }

      if (step >= 2 && step <= 5) {
        const sIdx = step - 2;
        const sec = TABLE_A_RUBRIC[sIdx];
        root.querySelectorAll('.seg-btn').forEach(btn => {
          btn.onclick = () => {
            const qKey = btn.dataset.q;
            const val = Number(btn.dataset.val);
            taWiz.answers[qKey] = val;
            const qCard = document.getElementById(`ta-q-${qKey}`);
            qCard.classList.remove('q-missing');
            qCard.querySelectorAll('.seg-btn').forEach(b => { b.className = 'seg-btn'; b.setAttribute('aria-pressed', 'false'); });
            const cls = val >= 4 ? 'active-high' : val === 3 ? 'active-mid' : val === 2 ? 'active-warn' : 'active-low';
            btn.classList.add(cls, 'seg-pop');
            btn.setAttribute('aria-pressed', 'true');
            setTimeout(() => btn.classList.remove('seg-pop'), 180);
            document.getElementById(`ta-cap-${qKey}`).textContent = `${val} 分 · ${TABLE_A_LABELS[val]}`;

            const ns = calcTaStats();
            const ds = ns.dims[sIdx];
            const missing = 5 - ds.cnt;
            document.getElementById('ta-ans-badge').textContent = `已选 ${ns.answeredCount}/20 题`;
            document.getElementById('ta-live-total').innerHTML = `实时总分 <strong>${ns.totalScore}</strong>/100`;
            document.getElementById(`sub-${sec.key}`).textContent = `本维小计 ${ds.sum}/25`;
            document.getElementById('ta-dim-cnt').textContent = `已选 ${ds.cnt}/5 题`;
            document.getElementById('ta-low-drawer').classList.toggle('open', ds.hasLow);
            const nextBtn = document.getElementById('ta-next-btn');
            if (missing > 0) {
              nextBtn.className = 'btn btn-soft';
              nextBtn.style.cssText = 'border-color:#F59E0B;color:#92400E;background:#FFFBEB;';
              nextBtn.textContent = `还有 ${missing} 题未选 · 定位漏题`;
            } else {
              nextBtn.className = 'btn btn-primary';
              nextBtn.style.cssText = '';
              nextBtn.textContent = step < 5 ? `下一步：${TABLE_A_RUBRIC[sIdx + 1].short} →` : '下一步：总分回显与评语 →';
            }
          };
        });
        document.getElementById('ta-next-btn').onclick = () => {
          const miss = [];
          for (let q = 0; q < 5; q++) if (taWiz.answers[`${sIdx}_${q}`] === undefined) miss.push(`${sIdx}_${q}`);
          if (miss.length) {
            miss.forEach(k => document.getElementById(`ta-q-${k}`)?.classList.add('q-missing'));
            document.getElementById(`ta-q-${miss[0]}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            toast(`本维度还有 ${miss.length} 题未选`, 'warn');
            return;
          }
          taWiz.step = step + 1;
          drawStep();
        };
        root.querySelectorAll('[data-low-chip]').forEach(chBtn => {
          chBtn.onclick = () => {
            const c = chBtn.dataset.lowChip;
            const arr = taWiz.lowChips[sec.key];
            if (arr.includes(c)) { taWiz.lowChips[sec.key] = arr.filter(x => x !== c); chBtn.classList.remove('active'); }
            else { arr.push(c); chBtn.classList.add('active'); }
          };
        });
        const lInp = document.getElementById('ta-low-note');
        if (lInp) lInp.oninput = () => { taWiz.lowNotes[sec.key] = lInp.value; };
      }

      const fSub = document.getElementById('form-table-a-submit');
      if (fSub) {
        const commEl = document.getElementById('ta-comm');
        commEl.oninput = () => { taWiz.comments = commEl.value; };
        root.querySelectorAll('[data-qtag]').forEach(tb => {
          tb.onclick = () => {
            const t = tb.dataset.qtag;
            const parts = commEl.value.split(/[；;\n]/).map(s => s.trim()).filter(Boolean);
            const i = taWiz.selectedTags.indexOf(t);
            if (i >= 0) { taWiz.selectedTags.splice(i, 1); tb.classList.remove('active'); commEl.value = parts.filter(p => p !== t).join('；'); }
            else { taWiz.selectedTags.push(t); tb.classList.add('active'); if (!parts.includes(t)) parts.push(t); commEl.value = parts.join('；'); }
            taWiz.comments = commEl.value;
          };
        });
        fSub.onsubmit = async (e) => {
          e.preventDefault();
          const stNow = calcTaStats();
          if (stNow.answeredCount < 20) return toast('尚有未完成题目', 'warn');
          const followups = TABLE_A_RUBRIC.map((sec, idx) => {
            if (!stNow.dims[idx].hasLow) return '';
            const bits = [...(taWiz.lowChips[sec.key] || []), (taWiz.lowNotes[sec.key] || '').trim()].filter(Boolean);
            return bits.length ? `[${sec.short}待改进: ${bits.join('、')}]` : '';
          }).filter(Boolean);
          const mergedComm = [taWiz.comments.trim(), ...followups].filter(Boolean).join(' ');
          try {
            const res = await request('/api/public/resident-eval', {
              method: 'POST',
              json: {
                cycle_id: cid,
                faculty_id: Number(taWiz.faculty_id),
                rater_code: (state.actor && state.actor.anon_code) ? state.actor.anon_code : taWiz.rater_code,
                rotation_month: taWiz.rotation_month,
                attitude_score: stNow.dims[0].sum,
                content_score: stNow.dims[1].sum,
                method_score: stNow.dims[2].sum,
                effect_score: stNow.dims[3].sum,
                comments: mergedComm,
              },
            });
            toast(`表A提交成功！${res.faculty_name} 得分 ${res.total_score} 分（已匿名入库）`);
            resetTaWizard();
            renderResidentForm(root, state);
          } catch (_) {}
        };
      }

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
    };
    drawStep();
  }

  // ==================== Table B: Slider + Ticks + 0.5 Stepper + No Defaults + Variance Hint ====================
  const TB_DIMS = [
    { key: 'investment_score', label: '教学投入', max: 30 },
    { key: 'ability_score', label: '教学能力', max: 40 },
    { key: 'research_collab_score', label: '教研协作', max: 20 },
    { key: 'ethics_score', label: '师德师风', max: 10 },
  ];

  function renderTBSliders(prefix) {
    return TB_DIMS.map(d => {
      const t30 = +(d.max * 0.3).toFixed(1), t60 = +(d.max * 0.6).toFixed(1), t80 = +(d.max * 0.8).toFixed(1);
      return `
        <div class="tb-item">
          <div class="row-between">
            <label style="font-size:12.5px;font-weight:700;color:var(--navy);">${d.label}（0–${d.max} 分）</label>
            <span class="pill pill-muted" id="${prefix}-${d.key}-badge">未评分</span>
          </div>
          <div class="tb-ctrl-row">
            <input type="range" class="tb-range" id="${prefix}-${d.key}-range" min="0" max="${d.max}" step="0.5" value="${t60}" aria-label="${d.label}滑块" />
            <div class="tb-stepper">
              <button type="button" class="tb-step-btn" data-tbstep="${prefix}:${d.key}:-0.5">−</button>
              <input type="number" class="tb-num-inp" id="${prefix}-${d.key}-num" name="${d.key}" min="0" max="${d.max}" step="0.5" placeholder="未填" />
              <button type="button" class="tb-step-btn" data-tbstep="${prefix}:${d.key}:0.5">+</button>
            </div>
          </div>
          <div class="tb-ticks"><span>0</span><span>${t30} (30%)</span><span>${t60} (及格)</span><span>${t80} (良好)</span><span>${d.max} (满分)</span></div>
        </div>
      `;
    }).join('');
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
              <p class="card-sub">无预填默认分；支持区间刻度滑块与 0.5 步进微调（投入30+能力40+协作20+师德10）。</p>
            </div>
            <span class="pill pill-muted" id="sb-total-badge">待评分 (0/4)</span>
          </div>
          ${isEdu ? '<p class="card-sub">科教科复核员不参与教师自评。</p>' : `
          <form id="form-self-b" class="form-grid">
            ${renderTBSliders('sb')}
            <div class="field" style="grid-column:1/-1;"><label>自评反思说明</label><input name="comments" type="text" placeholder="总结本年度临床带教亮点与改进方向" /></div>
            <div class="field" style="grid-column:1/-1;"><button id="sb-submit-btn" type="submit" class="btn btn-primary" style="width:100%;" disabled>请先完成全部 4 项自评打分</button></div>
          </form>`}
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">🤝 表B · 同行互评（权重 15% · 满分 100）</h2>
              <p class="card-sub">每位教师 ≥2 份同行盲评；方差过低时将在下方实时提示 Z-score 区分度校准。</p>
            </div>
            <span class="pill pill-muted" id="pb-total-badge">待评分 (0/4)</span>
          </div>
          ${isEdu ? '<p class="card-sub">同行互评须由麻醉科在岗主治及以上医师填报。</p>' : `
          <form id="form-peer-b" class="form-grid">
            <div class="field" style="grid-column:1/-1;"><label>被评同行（自动排除本人）*</label><select id="pb-fid" name="faculty_id">${optsNoSelf}</select></div>
            ${renderTBSliders('pb')}
            <div class="field" style="grid-column:1/-1;"><label>同行客观评语</label><input name="comments" type="text" placeholder="基于共同带教观察的客观评价" /></div>
            <div id="peer-var-hint" class="hidden" style="grid-column:1/-1;padding:10px 12px;border-radius:12px;background:#FFFBEB;border:1px solid #FDE68A;color:#92400E;font-size:12.5px;font-weight:600;"></div>
            <div class="field" style="grid-column:1/-1;"><button id="pb-submit-btn" type="submit" class="btn btn-primary" style="width:100%;" disabled>请先完成全部 4 项同行打分</button></div>
          </form>`}
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">表B 已录入记录（共 ${tbRes.records.length} 条）</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>类型</th><th class="col-faculty">被评师资</th><th>评价人工号</th><th class="num">投入(30)</th><th class="num">能力(40)</th><th class="num">协作(20)</th><th class="num">师德(10)</th><th class="num">总分</th></tr></thead>
            <tbody>
              ${tbRes.records.length ? tbRes.records.slice(0, 25).map(r => `
                <tr>
                  <td><span class="pill ${r.eval_type === 'self' ? 'pill-muted' : 'pill-primary'}">${r.eval_type === 'self' ? '自评(5%)' : '互评(15%)'}</span></td>
                  <td class="col-faculty"><span class="num" style="color:var(--primary);font-weight:700;">${esc(r.emp_code)}</span> <strong>${esc(r.faculty_name)}</strong></td>
                  <td class="num">${esc(r.evaluator_code)}</td>
                  <td class="num">${r.investment_score}</td>
                  <td class="num">${r.ability_score}</td>
                  <td class="num">${r.research_collab_score}</td>
                  <td class="num">${r.ethics_score}</td>
                  <td class="num"><strong>${r.total_score}</strong></td>
                </tr>
              `).join('') : '<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:18px;">暂无表B评分记录，请使用上方滑块完成自评或同行互评并提交。</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

    function bindTB(prefix, formId, btnId, btnLabel, extraCb) {
      const fEl = document.getElementById(formId);
      if (!fEl) return null;
      const st = Object.fromEntries(TB_DIMS.map(d => [d.key, null]));
      function setVal(key, raw) {
        const meta = TB_DIMS.find(d => d.key === key);
        const rng = document.getElementById(`${prefix}-${key}-range`);
        const num = document.getElementById(`${prefix}-${key}-num`);
        const bdg = document.getElementById(`${prefix}-${key}-badge`);
        if (raw === null || raw === '' || Number.isNaN(Number(raw))) {
          st[key] = null; num.value = ''; bdg.className = 'pill pill-muted'; bdg.textContent = '未评分';
        } else {
          const v = Math.max(0, Math.min(meta.max, Math.round(Number(raw) * 2) / 2));
          st[key] = +v.toFixed(1); num.value = st[key]; rng.value = st[key];
          bdg.className = 'pill pill-primary'; bdg.textContent = `${st[key]} / ${meta.max}`;
        }
        const filled = TB_DIMS.filter(d => st[d.key] !== null);
        const sum = filled.reduce((s, d) => s + st[d.key], 0);
        const totB = document.getElementById(`${prefix}-total-badge`);
        const sub = document.getElementById(btnId);
        if (filled.length === 4) {
          totB.className = 'pill pill-success'; totB.textContent = `总分 ${sum.toFixed(1)} / 100`;
          sub.disabled = false; sub.textContent = `${btnLabel}（${sum.toFixed(1)} 分）`;
        } else {
          totB.className = 'pill pill-muted'; totB.textContent = `待评分 (${filled.length}/4)`;
          sub.disabled = true; sub.textContent = `请先完成全部 4 项打分 (${filled.length}/4)`;
        }
        if (extraCb) extraCb(st, filled.length === 4 ? sum : null);
      }
      TB_DIMS.forEach(d => {
        const rng = document.getElementById(`${prefix}-${d.key}-range`);
        const num = document.getElementById(`${prefix}-${d.key}-num`);
        rng.addEventListener('input', () => setVal(d.key, rng.value));
        rng.addEventListener('change', () => setVal(d.key, rng.value));
        num.addEventListener('input', () => setVal(d.key, num.value === '' ? null : num.value));
      });
      fEl.querySelectorAll(`[data-tbstep^="${prefix}:"]`).forEach(btn => {
        btn.onclick = () => {
          const [, key, deltaStr] = btn.dataset.tbstep.split(':');
          const meta = TB_DIMS.find(d => d.key === key);
          const base = st[key] === null ? +(meta.max * 0.6).toFixed(1) : st[key];
          setVal(key, base + Number(deltaStr));
        };
      });
      return st;
    }

    function updateVarianceHint(peerSt, candTotal) {
      const hintEl = document.getElementById('peer-var-hint');
      const fidEl = document.getElementById('pb-fid');
      if (!hintEl || !fidEl) return;
      const tgtFid = Number(fidEl.value);
      const myPeers = (tbRes.records || [])
        .filter(x => x.eval_type === 'peer' && Number(x.evaluator_id) === Number(state.actor.id) && Number(x.faculty_id) !== tgtFid)
        .map(x => Number(x.total_score));
      const all = candTotal !== null ? [...myPeers, candTotal] : myPeers;
      if (all.length < 2) { hintEl.classList.add('hidden'); return; }
      const mean = all.reduce((s, v) => s + v, 0) / all.length;
      const sd = Math.sqrt(all.reduce((s, v) => s + (v - mean) ** 2, 0) / all.length);
      if (sd <= 1e-6) {
        hintEl.classList.remove('hidden');
        hintEl.textContent = `⚠️ 当前多位同行打分完全一致（共 ${all.length} 位均 ${mean.toFixed(1)} 分），将触发 Z-score 区分度校准，建议适当拉开梯度。`;
      } else if (sd < 2.0) {
        hintEl.classList.remove('hidden');
        hintEl.textContent = `⚠️ 当前多位同行打分方差偏低（σ=${sd.toFixed(2)}），可能影响 Z-score 区分度校准，建议适当拉开梯度。`;
      } else {
        hintEl.classList.add('hidden');
      }
    }

    const sbSt = bindTB('sb', 'form-self-b', 'sb-submit-btn', '提交本人表B自评(5%)');
    const pbSt = bindTB('pb', 'form-peer-b', 'pb-submit-btn', '提交表B同行互评(15%)', updateVarianceHint);
    const pbFid = document.getElementById('pb-fid');
    if (pbFid) {
      pbFid.onchange = () => {
        const ok = pbSt && TB_DIMS.every(d => pbSt[d.key] !== null);
        updateVarianceHint(pbSt, ok ? TB_DIMS.reduce((s, d) => s + pbSt[d.key], 0) : null);
      };
      updateVarianceHint(pbSt, null);
    }

    const fSelf = document.getElementById('form-self-b');
    if (fSelf) fSelf.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await request('/api/table-b', {
          method: 'POST',
          json: {
            cycle_id: state.cycleId, faculty_id: state.actor.id, eval_type: 'self',
            ...sbSt, comments: fd.get('comments') || '',
          },
        });
        toast(`表B自评已保存（${res.total_score} 分）`);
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
            ...pbSt, comments: fd.get('comments') || '',
          },
        });
        toast(`表B同行互评已保存（${res.total_score} 分）`);
        renderTableBView(root, state);
      } catch (_) {}
    };
  }

  // ==================== Table C: 6-Module Division-of-Labor + Cross Review ====================
  const TC_MODULES = [
    { key: 'ethics', ownerCode: '2006022', label: '师德与教学意识(10)' },
    { key: 'activity_research', ownerCode: '2004868', label: '教学活动(30)+教研(10)' },
    { key: 'norm_exam', ownerCode: '2006063', label: '教学规范与出科考(30)' },
    { key: 'meeting', ownerCode: '2004820', label: '会议与配合(5)' },
    { key: 'supervision', ownerCode: '2010384', label: '督导与教学能力(15)' },
  ];
  const LI_YU_EMP = '2000725';
  const EDU_EMP = 'EDU001';
  function isScoreEvaluateeRow(row) {
    return Boolean(row) && row.emp_code !== LI_YU_EMP;
  }
  function canFinalReviewRow(actor, row) {
    if (!actor || !isScoreEvaluateeRow(row)) return false;
    if (actor.emp_code === row.emp_code) return false;
    return actor.emp_code === LI_YU_EMP && !actor.is_edu_office;
  }
  function canOverrideModule(actor) {
    return Boolean(actor && (actor.emp_code === LI_YU_EMP || actor.emp_code === EDU_EMP || actor.is_edu_office));
  }
  let tcActiveMod = null;
  let tcSelectedFid = null;

  async function renderTableCView(root, state) {
    const [rosterRes, tcRes, qRes] = await Promise.all([
      request('/api/roster'),
      request(`/api/table-c?cycle_id=${state.cycleId}`),
      request(`/api/cross-review/queue?cycle_id=${state.cycleId}`),
    ]);
    const roster = rosterRes.roster || [];
    const active = roster.filter(f => f.status === 'active');
    const optsNoSelfList = active.filter(f => f.id !== state.actor.id && isScoreEvaluateeRow(f));
    if (!tcSelectedFid || !optsNoSelfList.some(f => f.id === tcSelectedFid)) {
      tcSelectedFid = optsNoSelfList.length ? optsNoSelfList[0].id : (active[0]?.id || 1);
    }
    if (!tcActiveMod) {
      const own = TC_MODULES.find(m => m.ownerCode === state.actor.emp_code);
      tcActiveMod = own ? own.key : 'ethics';
    }
    const modMeta = TC_MODULES.find(m => m.key === tcActiveMod) || TC_MODULES[0];
    const modOwner = roster.find(f => f.emp_code === modMeta.ownerCode);
    const canEditMod = (state.actor.id !== tcSelectedFid) && (state.actor.emp_code === modMeta.ownerCode || canOverrideModule(state.actor));
    const recByFid = Object.fromEntries((tcRes.records || []).map(r => [r.faculty_id, r]));
    const curRec = recByFid[tcSelectedFid] || {
      ethics_deduct: 0, ethics_note: '', sched_status: '正常排课', n_skill: 0, n_round: 0, n_case: 0, n_lecture: 0, n_super: 0,
      research_detail: '', research_score: 0, act_note: '', exam_deduct: 0, norm_deduct: 0, norm_note: '',
      meeting_attend: '是', meeting_deduct: 0, meeting_note: '', super_raw: '未评分', super_note: '',
    };
    const tgtFac = active.find(f => f.id === tcSelectedFid);

    let modInputsHtml = '';
    if (tcActiveMod === 'ethics') {
      modInputsHtml = `
        <div class="field"><label>师德违规扣分 (0–10)</label><input name="ethics_deduct" type="number" step="0.5" min="0" max="10" value="${curRec.ethics_deduct ?? 0}" ${canEditMod ? '' : 'disabled'}/></div>
        <div class="field" style="grid-column:1/-1;"><label>师德依据备注</label><input name="ethics_note" type="text" value="${esc(curRec.ethics_note || '')}" ${canEditMod ? '' : 'disabled'}/></div>
      `;
    } else if (tcActiveMod === 'activity_research') {
      modInputsHtml = `
        <div class="field"><label>排课状态</label><select name="sched_status" ${canEditMod ? '' : 'disabled'}><option value="正常排课" ${curRec.sched_status !== '客观未排课' ? 'selected' : ''}>正常排课</option><option value="客观未排课" ${curRec.sched_status === '客观未排课' ? 'selected' : ''}>客观未排课(18分兜底)</option></select></div>
        <div class="field"><label>教研与奖项得分 (0–10)</label><input name="research_score" type="number" step="0.5" min="0" max="10" value="${curRec.research_score ?? 0}" ${canEditMod ? '' : 'disabled'}/></div>
        <div class="field"><label>技能培训(7分/次)</label><input name="n_skill" type="number" min="0" max="30" value="${curRec.n_skill ?? 0}" ${canEditMod ? '' : 'disabled'}/></div>
        <div class="field"><label>教学查房(5分/次)</label><input name="n_round" type="number" min="0" max="30" value="${curRec.n_round ?? 0}" ${canEditMod ? '' : 'disabled'}/></div>
        <div class="field"><label>病例讨论(5分/次)</label><input name="n_case" type="number" min="0" max="30" value="${curRec.n_case ?? 0}" ${canEditMod ? '' : 'disabled'}/></div>
        <div class="field"><label>小讲课(3分/次)</label><input name="n_lecture" type="number" min="0" max="30" value="${curRec.n_lecture ?? 0}" ${canEditMod ? '' : 'disabled'}/></div>
        <div class="field"><label>督导(1分/次)</label><input name="n_super" type="number" min="0" max="30" value="${curRec.n_super ?? 0}" ${canEditMod ? '' : 'disabled'}/></div>
        <div class="field"><label>课题/获奖明细</label><input name="research_detail" type="text" value="${esc(curRec.research_detail || '')}" ${canEditMod ? '' : 'disabled'}/></div>
        <div class="field" style="grid-column:1/-1;"><label>教学活动/教研依据备注</label><input name="act_note" type="text" value="${esc(curRec.act_note || '')}" ${canEditMod ? '' : 'disabled'}/></div>
        <div class="field" style="grid-column:1/-1;" id="schedule-evi-slot"></div>
      `;
    } else if (tcActiveMod === 'norm_exam') {
      const shots = Array.isArray(curRec.exam_screenshots) ? curRec.exam_screenshots : [];
      modInputsHtml = `
        <div class="field"><label>出科考未完成扣分 (0–30)</label><input name="exam_deduct" type="number" step="0.5" min="0" max="30" value="${curRec.exam_deduct ?? 0}" ${canEditMod ? '' : 'disabled'}/></div>
        <div class="field"><label>教学规范扣分 (0–30)</label><input name="norm_deduct" type="number" step="0.5" min="0" max="30" value="${curRec.norm_deduct ?? 0}" ${canEditMod ? '' : 'disabled'}/></div>
        <div class="field" style="grid-column:1/-1;"><label>考务与规范依据备注</label><input name="norm_note" type="text" value="${esc(curRec.norm_note || '')}" ${canEditMod ? '' : 'disabled'}/></div>
        <div class="field" style="grid-column:1/-1;">
          <div class="evi-box">
            <strong>出科考未完成截图佐证</strong>
            <p class="card-sub">最多 3 张，自动压缩，单张不超过 120KB。</p>
            <div class="evi-thumbs">${shots.map((s, i) => `<div class="evi-thumb"><img src="${s.data}" alt="${esc(s.name || '截图')}" onclick="window.open(this.src)">${canEditMod ? `<button type="button" class="btn btn-sm" data-del-shot="${i}">删除</button>` : ''}</div>`).join('')}</div>
            ${canEditMod ? `<label class="btn btn-sm btn-primary" style="cursor:pointer;margin-top:8px;">上传截图<input id="exam-shot-file" type="file" accept="image/*" multiple hidden></label>` : ''}
          </div>
        </div>
      `;
    } else if (tcActiveMod === 'meeting') {
      modInputsHtml = `
        <div class="field"><label>参加教学会议的教管成员</label><select name="meeting_attend" ${canEditMod && tgtFac?.is_teaching_group ? '' : 'disabled'}><option value="是" ${(tgtFac?.is_teaching_group && curRec.meeting_attend === '是') ? 'selected' : ''}>是（教管参会）</option><option value="否" ${(!tgtFac?.is_teaching_group || curRec.meeting_attend !== '是') ? 'selected' : ''}>否（非教管或缺席）</option></select></div>
        <div class="field"><label>无故缺会扣分 (0–5)</label><input name="meeting_deduct" type="number" step="0.5" min="0" max="5" value="${curRec.meeting_deduct ?? 0}" ${canEditMod && tgtFac?.is_teaching_group ? '' : 'disabled'}/></div>
        <div class="field" style="grid-column:1/-1;"><label>会议考勤备注</label><input name="meeting_note" type="text" value="${esc(curRec.meeting_note || '')}" ${canEditMod ? '' : 'disabled'}/></div>
        <div class="field" style="grid-column:1/-1;" id="meeting-evi-slot"></div>
      `;
    } else {
      modInputsHtml = `
        <div class="field"><label>督导实得分 (0–15 / 百分制如93 / "未评分")</label><input name="super_raw" type="text" value="${esc(curRec.super_raw ?? '未评分')}" ${canEditMod ? '' : 'disabled'}/></div>
        <div class="field" style="grid-column:1/-1;"><label>现场督导记录备注</label><input name="super_note" type="text" value="${esc(curRec.super_note || '')}" ${canEditMod ? '' : 'disabled'}/></div>
      `;
    }

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">表B最终复核（基地主任李宇签字）</h2>
            <p class="card-sub">其他老师评分后由基地主任李宇（2000725）复核签字并生效。科教科、徐时好及其他教管不能终审，不再双签。基地主任本人不参与被评分。</p>
          </div>
        </div>
        ${qRes.table_c.length ? `
          <div class="table-wrap" style="margin-bottom:10px;">
            <table style="min-width:660px;">
              <thead><tr><th class="col-faculty">被评师资</th><th class="num">表B总分</th><th>判定与预警</th><th>复核进度</th><th>全组依据(R列)</th><th>最终复核</th></tr></thead>
              <tbody>
                ${qRes.table_c.filter(c => isScoreEvaluateeRow(c)).map(c => {
                  const canReview = canFinalReviewRow(state.actor, c);
                  const signMeta = c.review_status === 'approved' || c.rev_base_code === LI_YU_EMP
                    ? '<span class="pill pill-success">李宇已签字</span>'
                    : '<span class="pill pill-muted">待李宇签字</span>';
                  return `
                  <tr>
                    <td class="col-faculty"><span class="num" style="color:var(--primary);font-weight:700;">${esc(c.emp_code || '')}</span> <strong>${esc(c.faculty_name)}</strong></td>
                    <td class="num"><strong>${c.mgmt_total}</strong></td>
                    <td><span class="pill ${c.missing_evidence ? 'pill-warning' : 'pill-primary'}">${esc(c.verdict || '')}</span></td>
                    <td style="font-size:12px;"><div>${esc(c.recusal_req || '')}</div><div style="margin-top:4px;">${signMeta}</div></td>
                    <td style="font-size:12px;">${esc(c.combined_note || c.evidence_note || '暂无')}</td>
                    <td>
                      <div class="btn-group">
                        <button class="btn btn-sm btn-success" data-rev-tc="${c.id}" data-dec="approved" ${canReview ? '' : 'disabled'}>通过</button>
                        <button class="btn btn-sm btn-danger" data-rev-tc="${c.id}" data-dec="rejected" ${canReview ? '' : 'disabled'}>退回</button>
                      </div>
                    </td>
                  </tr>
                `;}).join('')}
              </tbody>
            </table>
          </div>
        ` : `<p class="card-sub">${tcRes.records.length ? '✅ 当前所有已录入表B记录均已完成最终复核。' : '⏳ 当前暂无表B录入记录，请在下方按分工录入后再由基地主任复核。'}</p>`}
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">🏛️ 表B · 教管分工模块录入（6大模块 10+30+30+5+15+10=100 · 无独立加分）</h2>
            <p class="card-sub">当前模块责任人：<strong>${esc(modOwner ? `${modOwner.emp_code} ${modOwner.name}` : '')}</strong></p>
          </div>
        </div>
        <div class="seg-bar" style="margin-bottom:12px;">
          ${TC_MODULES.map(m => {
            const own = roster.find(f => f.emp_code === m.ownerCode);
            return `<button type="button" class="seg-pill ${tcActiveMod === m.key ? 'active' : ''}" data-tcmod="${m.key}">${esc(m.label)} · ${esc(own ? own.name : '')}</button>`;
          }).join('')}
        </div>
        <form id="form-table-c-mod" data-fid="${tcSelectedFid}" class="form-grid">
          <div class="field" style="grid-column:1/-1;"><label>被评师资（排除本人）*</label><select id="tc-fid-sel" name="faculty_id">${facultyOptions(active, state.actor.id, tcSelectedFid)}</select></div>
          ${modInputsHtml}
          <div class="field" style="grid-column:1/-1;"><button type="submit" class="btn btn-primary" ${canEditMod ? '' : 'disabled'}>${canEditMod ? '保存本模块客观数据' : '只读预览（仅该模块责任人或基地主任/科教科可修改）'}</button></div>
        </form>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">表B 全员客观细化自动汇总台账（${tcRes.records.length} 条）</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th class="col-faculty">工号 姓名</th><th class="num">师德(10)</th><th class="num">活动(30)</th><th class="num">规范考(30)</th><th class="num">会议(5)</th><th class="num">督导(15)</th><th class="num">教研(10)</th><th class="num">表B总分</th><th>判定预警</th><th>否决/状态</th></tr></thead>
            <tbody>
              ${tcRes.records.length ? tcRes.records.map(r => `
                <tr>
                  <td class="col-faculty"><span class="num" style="color:var(--primary);font-weight:700;">${esc(r.emp_code)}</span> <strong>${esc(r.faculty_name)}</strong></td>
                  <td class="num">${r.ethics_awareness}</td>
                  <td class="num">${r.teaching_activity}</td>
                  <td class="num">${r.teaching_norm}</td>
                  <td class="num">${r.meeting_coop}</td>
                  <td class="num">${r.supervision_cap}</td>
                  <td class="num">${r.research_dev}</td>
                  <td class="num"><strong>${r.mgmt_total}</strong></td>
                  <td><span class="pill ${r.veto_flag ? 'pill-danger' : r.missing_evidence ? 'pill-warning' : 'pill-primary'}">${esc(r.verdict || '')}</span></td>
                  <td>${r.veto_flag ? '<span class="pill pill-danger">一票否决</span>' : `<span class="pill ${r.review_status === 'approved' ? 'pill-success' : 'pill-warning'}">${esc(r.review_status)}</span>`}</td>
                </tr>
              `).join('') : '<tr><td colspan="10" style="text-align:center;color:var(--muted);padding:18px;">暂无表B考核录入记录，分工录入后自动汇总。</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

    root.querySelectorAll('[data-tcmod]').forEach(btn => {
      btn.onclick = () => { tcActiveMod = btn.dataset.tcmod; renderTableCView(root, state); };
    });
    const selF = document.getElementById('tc-fid-sel');
    if (selF) selF.onchange = () => { tcSelectedFid = Number(selF.value); renderTableCView(root, state); };

    root.querySelectorAll('[data-rev-tc]').forEach(btn => {
      btn.onclick = async () => {
        try {
          const res = await request(`/api/table-c/${btn.dataset.revTc}/review`, {
            method: 'POST',
            json: { decision: btn.dataset.dec, review_note: '交叉复核确认' },
          });
          toast(res.message || '表B复核操作已记录');
          renderTableCView(root, state);
        } catch (_) {}
      };
    });

    const fMod = document.getElementById('form-table-c-mod');
    if (fMod) fMod.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = { cycle_id: state.cycleId, faculty_id: Number(fd.get('faculty_id')), module: tcActiveMod };
      for (const [k, v] of fd.entries()) {
        if (k === 'faculty_id') continue;
        if (['ethics_deduct', 'research_score', 'exam_deduct', 'norm_deduct', 'meeting_deduct'].includes(k)) body[k] = Number(v || 0);
        else if (['n_skill', 'n_round', 'n_case', 'n_lecture', 'n_super'].includes(k)) body[k] = parseInt(v || '0', 10);
        else body[k] = String(v);
      }
      try {
        const res = await request('/api/table-c/module', { method: 'PATCH', json: body });
        toast(`表B模块已更新（汇总 ${res.mgmt_total} 分 · 状态：${res.review_status}）`);
        renderTableCView(root, state);
      } catch (_) {}
    };

    await bindLocalEvidenceUi(root, state, canEditMod, curRec);
  }

  async function bindLocalEvidenceUi(root, state, canEditMod, curRec) {
    const media = window.EvidenceMedia;
    const shotInput = document.getElementById('exam-shot-file');
    if (shotInput) {
      shotInput.onchange = async (evt) => {
        const files = Array.from(evt.target.files || []);
        const shots = Array.isArray(curRec.exam_screenshots) ? curRec.exam_screenshots.slice() : [];
        if (shots.length + files.length > 3) return toast('出科考未完成截图最多 3 张', 'err');
        try {
          for (const file of files) shots.push(await media.compressImageFile(file));
          await request('/api/table-c/module', {
            method: 'PATCH',
            json: {
              cycle_id: state.cycleId, faculty_id: tcSelectedFid, module: 'norm_exam',
              exam_deduct: curRec.exam_deduct || 0, norm_deduct: curRec.norm_deduct || 0,
              norm_note: curRec.norm_note || '', exam_screenshots: shots,
            },
          });
          toast('出科考截图佐证已保存');
          renderTableCView(root, state);
        } catch (err) { toast(err.message || '截图上传失败', 'err'); }
      };
    }
    root.querySelectorAll('[data-del-shot]').forEach(btn => {
      btn.onclick = async () => {
        const shots = (curRec.exam_screenshots || []).slice();
        shots.splice(Number(btn.dataset.delShot), 1);
        await request('/api/table-c/module', {
          method: 'PATCH',
          json: {
            cycle_id: state.cycleId, faculty_id: tcSelectedFid, module: 'norm_exam',
            exam_deduct: curRec.exam_deduct || 0, norm_deduct: curRec.norm_deduct || 0,
            norm_note: curRec.norm_note || '', exam_screenshots: shots,
          },
        });
        renderTableCView(root, state);
      };
    });

    const scheduleSlot = document.getElementById('schedule-evi-slot');
    if (scheduleSlot) {
      const month = new Date().toISOString().slice(0, 7);
      let schedules = {};
      try { schedules = (await request('/api/teaching-schedules')).schedules || {}; } catch (_) {}
      const rec = schedules[month] || { month, rows: [], note: '', file: null };
      scheduleSlot.innerHTML = `<div class="evi-box">
        <strong>每月授课安排表格佐证（全科共用）</strong>
        <p class="card-sub">同一月份只需存档一次。可上传 Excel/CSV/PDF/Word/截图，或粘贴 CSV 行。</p>
        <div class="field"><label>月份</label><input id="sch-month" value="${esc(month)}"></div>
        <div class="field"><label>粘贴 CSV（日期,类型,老师,主题,备注）</label><textarea id="sch-csv" rows="3">${esc((rec.rows || []).map(r => [r.date, r.kind, r.teacher, r.topic, r.note].join(',')).join('\n'))}</textarea></div>
        ${rec.file ? `<p class="card-sub">已存附件：${esc(rec.file.name || '')}</p>` : ''}
        ${canEditMod ? `<label class="btn btn-sm btn-primary" style="cursor:pointer;">上传安排表<input id="sch-file" type="file" hidden></label>
          <button type="button" class="btn btn-sm" id="sch-save">保存本月安排</button>` : ''}
      </div>`;
      const saveBtn = document.getElementById('sch-save');
      if (saveBtn) saveBtn.onclick = async () => {
        const m = document.getElementById('sch-month').value.trim();
        const rows = media.parseCsvText(document.getElementById('sch-csv').value || '');
        const fileEl = document.getElementById('sch-file');
        let file = rec.file || null;
        if (fileEl && fileEl.files && fileEl.files[0]) file = await media.packScheduleFile(fileEl.files[0]);
        await request(`/api/teaching-schedules/${encodeURIComponent(m)}`, { method: 'PUT', json: { month: m, rows, file, note: rec.note || '' } });
        toast(`已保存 ${m} 授课安排`);
        renderTableCView(root, state);
      };
    }

    const meetingSlot = document.getElementById('meeting-evi-slot');
    if (meetingSlot) {
      let meetings = [];
      try { meetings = (await request('/api/mgmt-meetings')).meetings || []; } catch (_) {}
      const rec = meetings[0] || { id: `meet_${Date.now()}`, date: new Date().toISOString().slice(0, 10), title: '', photos: [], minutesText: '', minutesFile: null };
      meetingSlot.innerHTML = `<div class="evi-box">
        <strong>教管会议钉钉视频会议拍照与会议纪要（全科共用）</strong>
        <p class="card-sub">按会议日期存档一次。拍照最多 4 张。</p>
        <div class="field"><label>会议日期</label><input id="meet-date" type="date" value="${esc(rec.date || '')}" ${canEditMod ? '' : 'disabled'}></div>
        <div class="field"><label>会议主题</label><input id="meet-title" value="${esc(rec.title || '')}" ${canEditMod ? '' : 'disabled'}></div>
        <div class="evi-thumbs">${(rec.photos || []).map(p => `<div class="evi-thumb"><img src="${p.data}" alt="会议拍照" onclick="window.open(this.src)"></div>`).join('')}</div>
        <div class="field"><label>会议纪要</label><textarea id="meet-minutes" rows="3" ${canEditMod ? '' : 'disabled'}>${esc(rec.minutesText || '')}</textarea></div>
        ${canEditMod ? `<label class="btn btn-sm btn-primary" style="cursor:pointer;">上传会议拍照<input id="meet-photo" type="file" accept="image/*" multiple hidden></label>
          <button type="button" class="btn btn-sm" id="meet-save">保存本次会议佐证</button>` : ''}
      </div>`;
      const meetSave = document.getElementById('meet-save');
      if (meetSave) meetSave.onclick = async () => {
        const photos = (rec.photos || []).slice();
        const photoEl = document.getElementById('meet-photo');
        if (photoEl && photoEl.files) {
          for (const file of Array.from(photoEl.files)) photos.push(await media.compressImageFile(file));
        }
        if (photos.length > 4) return toast('每次会议最多 4 张拍照', 'err');
        const payload = {
          id: rec.id,
          date: document.getElementById('meet-date').value,
          title: document.getElementById('meet-title').value,
          photos,
          minutesText: document.getElementById('meet-minutes').value,
          minutesFile: rec.minutesFile || null,
        };
        await request(`/api/mgmt-meetings/${encodeURIComponent(rec.id)}`, { method: 'PUT', json: payload });
        toast('已保存教管会议拍照与纪要');
        renderTableCView(root, state);
      };
    }
  }

  return { renderResidentForm, renderTableBView, renderTableCView };
})();
