/* Operational Input & Governance Review Views: Dim1, Dim2 (Attachment 8 / 4.1.2 / Peer BARS), Dim3/4 Cross-Review Queue */
window.ViewsEval = (() => {
  const { request, toast, esc } = window.EvalAPI;

  function facultyOptions(roster, excludeId = null) {
    return roster
      .filter(f => f.status === 'active' && f.id !== excludeId)
      .map(f => `<option value="${f.id}">${esc(f.name)}（${esc(f.emp_code)} · ${esc(f.role_label)}）</option>`)
      .join('');
  }

  async function renderDim1View(root, state) {
    const [rosterRes, actRes, meetRes, audRes] = await Promise.all([
      request('/api/roster'),
      request(`/api/dim1/activities?cycle_id=${state.cycleId}`),
      request(`/api/dim1/meetings?cycle_id=${state.cycleId}`),
      request(`/api/dim1/audits?cycle_id=${state.cycleId}`),
    ]);
    const opts = facultyOptions(rosterRes.roster);

    root.innerHTML = `
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">登记教学活动（4 重电子门禁防“刷教分”）</h2>
              <p class="card-sub">年达标 ≥3 次含 ≥1 次教学查房即拿满年度分；超额授课自动转入月度津贴。</p>
            </div>
          </div>
          <form id="form-act" class="form-grid">
            <div class="field"><label>主持师资</label><select name="faculty_id">${opts}</select></div>
            <div class="field"><label>日期</label><input name="activity_date" type="date" value="2026-10-20" required /></div>
            <div class="field">
              <label>活动类型</label>
              <select name="activity_type">
                <option value="教学查房">教学查房 (≥45分 · ¥270)</option>
                <option value="小讲课">小讲课 (≥25分 · ¥160)</option>
                <option value="病例讨论">病例讨论 (≥45分 · ¥200)</option>
                <option value="技能培训">技能培训 (≥45分 · ¥440)</option>
                <option value="情景模拟">情景模拟 (≥45分 · ¥440)</option>
              </select>
            </div>
            <div class="field"><label>脱敏主题（严禁患者姓名/住院号）</label><input name="topic" type="text" placeholder="如 困难气道围术期分层查房" required /></div>
            <div class="field"><label>动态签到学员数（门禁≥3人）</label><input name="attendee_count" type="number" min="0" value="6" /></div>
            <div class="field"><label>有效时长（分钟）</label><input name="duration_min" type="number" min="0" value="50" /></div>
            <div class="field" style="grid-column:1/-1;">
              <div class="check-row">
                <label><input type="checkbox" name="gate_scheduled" checked /> ① 排期/提前24h换班报备</label>
                <label><input type="checkbox" name="gate_qr_checkin" checked /> ② 动态二维码签到有效</label>
                <label><input type="checkbox" name="gate_artifacts" checked /> ④ 已上传PPT/教案/脱敏病例</label>
              </div>
            </div>
            <div class="field"><button type="submit" class="btn btn-primary">保存活动台账</button></div>
          </form>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">教学会议考勤 & T+7 出科审核录入</h2>
              <p class="card-sub">会议支持急诊/在台手术免扣分；审核 T+7 线性计分（&lt;80%清零，N=0豁免分母）。</p>
            </div>
          </div>
          <form id="form-meet" class="form-grid" style="margin-bottom:14px;padding-bottom:14px;border-bottom:1px solid var(--border-soft);">
            <div class="field"><label>参会师资</label><select name="faculty_id">${opts}</select></div>
            <div class="field"><label>会议日期</label><input name="meeting_date" type="date" value="2026-11-20" required /></div>
            <div class="field"><label>季度</label><select name="quarter"><option>Q1</option><option>Q2</option><option>Q3</option><option selected>Q4</option></select></div>
            <div class="field">
              <label>考勤状态</label>
              <select name="status">
                <option value="on_time">准时参会</option>
                <option value="late_within_10">迟到≤10分钟(宽限)</option>
                <option value="excused_clinical">急诊抢救/在台豁免</option>
                <option value="absent">无故缺席</option>
              </select>
            </div>
            <div class="field"><label>会议名称</label><input name="meeting_title" type="text" value="季度教学质量分析会" required /></div>
            <div class="field"><label>豁免凭证说明</label><input name="excuse_note" type="text" placeholder="如 急诊抢救在台确认" /></div>
            <div class="field"><button type="submit" class="btn btn-secondary">登记会议考勤</button></div>
          </form>

          <form id="form-audit" class="form-grid">
            <div class="field"><label>带教师资</label><select name="faculty_id">${opts}</select></div>
            <div class="field"><label>考核月份</label><input name="month_key" type="month" value="2026-11" required /></div>
            <div class="field"><label>季度</label><select name="quarter"><option>Q1</option><option>Q2</option><option>Q3</option><option selected>Q4</option></select></div>
            <div class="field"><label>实际带教学员数(0=豁免)</label><input name="assigned_trainees" type="number" min="0" value="2" /></div>
            <div class="field"><label>T+7及时审核人数</label><input name="timely_t7_count" type="number" min="0" value="2" /></div>
            <div class="field"><label>个人出科评价提交数</label><input name="exit_eval_submitted" type="number" min="0" value="2" /></div>
            <div class="field"><label>小程序/病例完整率(%)</label><input name="ledger_complete_rate" type="number" min="0" max="100" value="96" /></div>
            <div class="field" style="justify-content:flex-end;"><button type="submit" class="btn btn-secondary">登记月度审核台账</button></div>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">已登记教学活动流水（共 ${actRes.activities.length} 条）</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>日期</th><th>师资</th><th>类型</th><th>脱敏主题</th><th class="num">人数/时长</th><th>4重门禁状态</th><th class="num">月度津贴</th></tr></thead>
            <tbody>
              ${actRes.activities.slice(0, 25).map(a => `
                <tr>
                  <td class="num">${esc(a.activity_date)}</td>
                  <td><strong>${esc(a.faculty_name)}</strong></td>
                  <td>${esc(a.activity_type)}</td>
                  <td>${esc(a.topic)}</td>
                  <td class="num">${a.attendee_count}人 / ${a.duration_min}分</td>
                  <td>${a.four_gates_passed ? '<span class="pill pill-success">4重门禁通过</span>' : `<span class="pill pill-danger">未通过：${esc(a.failed_gates.join('、'))}</span>`}</td>
                  <td class="num">${a.four_gates_passed ? '¥' + a.allowance_cny : '¥0'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('form-act').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const res = await request('/api/dim1/activities', {
        method: 'POST',
        json: {
          cycle_id: state.cycleId,
          faculty_id: Number(fd.get('faculty_id')),
          activity_date: fd.get('activity_date'),
          activity_type: fd.get('activity_type'),
          topic: fd.get('topic'),
          attendee_count: Number(fd.get('attendee_count')),
          duration_min: Number(fd.get('duration_min')),
          gate_scheduled: fd.get('gate_scheduled') === 'on',
          gate_qr_checkin: fd.get('gate_qr_checkin') === 'on',
          gate_artifacts: fd.get('gate_artifacts') === 'on',
        },
      });
      toast(res.activity.four_gates_passed ? '教学活动已入账且通过4重门禁' : '已登记，但未通过4重门禁不计年度分与津贴', res.activity.four_gates_passed ? 'ok' : 'warn');
      renderDim1View(root, state);
    };

    document.getElementById('form-meet').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await request('/api/dim1/meetings', {
        method: 'POST',
        json: {
          cycle_id: state.cycleId,
          faculty_id: Number(fd.get('faculty_id')),
          meeting_date: fd.get('meeting_date'),
          quarter: fd.get('quarter'),
          meeting_title: fd.get('meeting_title'),
          status: fd.get('status'),
          excuse_note: fd.get('excuse_note') || '',
        },
      });
      toast('教学会议考勤已记录');
      renderDim1View(root, state);
    };

    document.getElementById('form-audit').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await request('/api/dim1/audits', {
        method: 'POST',
        json: {
          cycle_id: state.cycleId,
          faculty_id: Number(fd.get('faculty_id')),
          month_key: fd.get('month_key'),
          quarter: fd.get('quarter'),
          assigned_trainees: Number(fd.get('assigned_trainees')),
          timely_t7_count: Number(fd.get('timely_t7_count')),
          exit_eval_submitted: Number(fd.get('exit_eval_submitted')),
          ledger_complete_rate: Number(fd.get('ledger_complete_rate')),
        },
      });
      toast('月度审核与完整率台账已记录');
      renderDim1View(root, state);
    };
  }

  async function renderDim2View(root, state) {
    const rosterRes = await request('/api/roster');
    const canSupervise = ['director', 'secretary', 'supervisor'].includes(state.actor.system_role) && !state.actor.is_edu_office;
    const optsNoSelf = facultyOptions(rosterRes.roster, state.actor.id);
    const supRes = await request(`/api/dim2/supervisions?cycle_id=${state.cycleId}`);

    root.innerHTML = `
      <div class="grid-2">
        ${canSupervise ? `
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">标准化现场督导打分（《附件8》100分 / 《4.1.2》5分）</h2>
              <p class="card-sub">严禁自评（已自动排除本人）；评满 ≥3 位且有区分度将自动触发 Z-score 宽严度校准。</p>
            </div>
          </div>
          <form id="form-sup" class="form-grid">
            <div class="field"><label>被督导师资</label><select name="faculty_id">${optsNoSelf}</select></div>
            <div class="field"><label>督导日期</label><input name="eval_date" type="date" value="2026-10-25" required /></div>
            <div class="field"><label>季度</label><select name="quarter"><option>Q1</option><option>Q2</option><option>Q3</option><option selected>Q4</option></select></div>
            <div class="field">
              <label>国家评估标准量表</label>
              <select name="rubric_type" id="sel-rubric">
                <option value="attachment8_round">《附件8》教学查房 100 分表</option>
                <option value="skill_412">《4.1.2》麻醉技能操作带教 5 分表</option>
              </select>
            </div>

            <div id="box-att8" class="form-grid" style="grid-column:1/-1;">
              <div class="field"><label>查房准备 (0–20)</label><input name="prep_score" type="number" step="0.5" min="0" max="20" value="18" /></div>
              <div class="field"><label>查房实施 (0–50)</label><input name="impl_score" type="number" step="0.5" min="0" max="50" value="44" /></div>
              <div class="field"><label>查房技能 (0–16)</label><input name="skill_score" type="number" step="0.5" min="0" max="16" value="14" /></div>
              <div class="field"><label>总体印象 (0–14)</label><input name="impression_score" type="number" step="0.5" min="0" max="14" value="12" /></div>
              <div class="field" style="grid-column:1/-1;">
                <div class="check-row">
                  <label><input type="checkbox" name="turned_into_lecture" /> <span style="color:var(--danger);font-weight:600;">做成知识性小讲课（《附件8》查房技能项强制 0 分）</span></label>
                </div>
              </div>
            </div>

            <div id="box-412" class="form-grid hidden" style="grid-column:1/-1;">
              <div class="field"><label>操作前沟通核实 (0–1)</label><input name="skill_comm" type="number" step="0.1" min="0" max="1" value="1" /></div>
              <div class="field"><label>安全/隐私/无菌纠偏 (0–1)</label><input name="skill_safety" type="number" step="0.1" min="0" max="1" value="1" /></div>
              <div class="field"><label>操作后启发提问 (0–1)</label><input name="skill_question" type="number" step="0.1" min="0" max="1" value="0.9" /></div>
              <div class="field"><label>总体反馈示范 (0–2)</label><input name="skill_feedback" type="number" step="0.1" min="0" max="2" value="1.8" /></div>
            </div>

            <div class="field" style="grid-column:1/-1;">
              <div class="check-row">
                <label><input type="checkbox" name="is_remedial_followup" /> <strong>标记为“改善性跟踪督导”</strong>（仅用于 PDCA 辅导，与绩效扣分彻底脱钩）</label>
              </div>
            </div>
            <div class="field" style="grid-column:1/-1;">
              <label>结构化改进意见（必填，仅出席不提意见不算有效督导）*</label>
              <textarea name="comments" required placeholder="请写明亮点及1条具体可执行的教学改进建议（严禁包含患者姓名/病历号）"></textarea>
            </div>
            <div class="field"><button type="submit" class="btn btn-primary">提交督导评分</button></div>
          </form>
        </div>
        ` : `<div class="card"><h2 class="card-title">现场督导打分</h2><p class="card-sub">当前账号无现场督导录入权限（请切换至督导专家、教学主任或基地主任账号）。</p></div>`}

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">科内同行 5 级 BARS 行为锚定盲评（占维度二 40%）</h2>
              <p class="card-sub">明确 4 分 = 规范达标、5 分 = 卓越示范；全打同分将触发低区分度预警。</p>
            </div>
          </div>
          ${state.actor.is_edu_office ? '<p class="card-sub">同行盲评由麻醉科在岗医师互相填写。</p>' : `
          <form id="form-peer" class="form-grid">
            <div class="field"><label>被评科内同行（排除本人）</label><select name="faculty_id">${optsNoSelf}</select></div>
            <div class="field"><label>季度</label><select name="quarter"><option>Q1</option><option>Q2</option><option>Q3</option><option selected>Q4</option></select></div>
            <div class="field">
              <label>1. 术间安全与在位监护示范 (1–5)</label>
              <select name="item_safety_modeling">
                <option value="5">5分-卓越：诱导/拔管全程在位示范危机预案</option>
                <option value="4" selected>4分-良好：常规在位规范把关安全核查</option>
                <option value="3">3分-合格：基本值守无隐患，讲解主动性一般</option>
                <option value="2">2分-待改：偶需提醒在位监护或无菌规范</option>
                <option value="1">1分-不合格：存在可核实脱岗或推诿带教</option>
              </select>
            </div>
            <div class="field">
              <label>2. 病例分层分析与临床把关 (1–5)</label>
              <select name="item_case_guidance">
                <option value="5">5分-卓越：精准按规一至规三设分层目标</option>
                <option value="4" selected>4分-良好：结合临床病例分析透彻</option>
                <option value="3">3分-合格：完成常规病例交班指导</option>
                <option value="2">2分-待改：较少针对学员年级调整要求</option>
                <option value="1">1分-不合格：缺乏基本病例把关</option>
              </select>
            </div>
            <div class="field">
              <label>3. 教学规范与团队协作礼仪 (1–5)</label>
              <select name="item_teaching_discipline">
                <option value="5">5分-卓越：言传身教，术间医护患沟通典范</option>
                <option value="4" selected>4分-良好：仪表庄重、沟通协作规范</option>
                <option value="3">3分-合格：遵守基本教学与术间纪律</option>
                <option value="2">2分-待改：偶有急躁或沟通欠妥</option>
                <option value="1">1分-不合格：态度恶劣或违背协作规范</option>
              </select>
            </div>
            <div class="field">
              <label>4. 反馈及时性与可执行性 (1–5)</label>
              <select name="item_feedback_quality">
                <option value="5">5分-卓越：术后即时三明治复盘，建议精准</option>
                <option value="4" selected>4分-良好：定期给予有效改进反馈</option>
                <option value="3">3分-合格：出科前有基本总结评语</option>
                <option value="2">2分-待改：反馈笼统或滞后</option>
                <option value="1">1分-不合格：几乎不向学员提供反馈</option>
              </select>
            </div>
            <div class="field" style="grid-column:1/-1;"><label>匿名评语（可选）</label><input name="comments" type="text" placeholder="具体术间/临床教学行为观察" /></div>
            <div class="field"><button type="submit" class="btn btn-primary">提交同行 BARS 评议</button></div>
          </form>
          `}
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">最近现场督导记录（共 ${supRes.supervisions.length} 条）</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>日期/季度</th><th>被督导师资</th><th>量表</th><th class="num">原始分</th><th>性质</th><th>督导意见</th></tr></thead>
            <tbody>
              ${supRes.supervisions.slice(0, 20).map(s => `
                <tr>
                  <td class="num">${esc(s.eval_date)} (${esc(s.quarter)})</td>
                  <td><strong>${esc(s.faculty_name)}</strong></td>
                  <td>${s.rubric_type === 'attachment8_round' ? '附件8查房(100)' : '4.1.2技能(5)'}${s.turned_into_lecture ? ' <span class="pill pill-danger">做成小讲课-16</span>' : ''}</td>
                  <td class="num"><strong>${Number(s.raw_score).toFixed(1)}</strong></td>
                  <td>${s.is_remedial_followup ? '<span class="pill pill-muted">改善性辅导(脱钩)</span>' : '<span class="pill pill-primary">年度基线计分</span>'}</td>
                  <td style="font-size:12px;">${esc(s.comments)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    const selRubric = document.getElementById('sel-rubric');
    if (selRubric) {
      selRubric.onchange = () => {
        const isAtt8 = selRubric.value === 'attachment8_round';
        document.getElementById('box-att8').classList.toggle('hidden', !isAtt8);
        document.getElementById('box-412').classList.toggle('hidden', isAtt8);
      };
    }

    const fSup = document.getElementById('form-sup');
    if (fSup) {
      fSup.onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const res = await request('/api/dim2/supervisions', {
          method: 'POST',
          json: {
            cycle_id: state.cycleId,
            faculty_id: Number(fd.get('faculty_id')),
            eval_date: fd.get('eval_date'),
            quarter: fd.get('quarter'),
            rubric_type: fd.get('rubric_type'),
            prep_score: Number(fd.get('prep_score') || 0),
            impl_score: Number(fd.get('impl_score') || 0),
            skill_score: Number(fd.get('skill_score') || 0),
            impression_score: Number(fd.get('impression_score') || 0),
            turned_into_lecture: fd.get('turned_into_lecture') === 'on',
            skill_comm: Number(fd.get('skill_comm') || 0),
            skill_safety: Number(fd.get('skill_safety') || 0),
            skill_question: Number(fd.get('skill_question') || 0),
            skill_feedback: Number(fd.get('skill_feedback') || 0),
            is_remedial_followup: fd.get('is_remedial_followup') === 'on',
            comments: fd.get('comments'),
          },
        });
        toast(`现场督导已提交（原始分 ${res.raw_score}，Z-score 校准已实时刷新）`);
        renderDim2View(root, state);
      };
    }

    const fPeer = document.getElementById('form-peer');
    if (fPeer) {
      fPeer.onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const res = await request('/api/dim2/peer-bars', {
          method: 'POST',
          json: {
            cycle_id: state.cycleId,
            faculty_id: Number(fd.get('faculty_id')),
            quarter: fd.get('quarter'),
            item_safety_modeling: Number(fd.get('item_safety_modeling')),
            item_case_guidance: Number(fd.get('item_case_guidance')),
            item_teaching_discipline: Number(fd.get('item_teaching_discipline')),
            item_feedback_quality: Number(fd.get('item_feedback_quality')),
            comments: fd.get('comments') || '',
          },
        });
        toast(`同行 BARS 评议已提交（折算 ${res.raw_score} 分）`);
        renderDim2View(root, state);
      };
    }
  }

  async function renderGovernanceView(root, state) {
    const [rosterRes, queueRes, redRes] = await Promise.all([
      request('/api/roster'),
      request(`/api/cross-review/queue?cycle_id=${state.cycleId}`),
      request(`/api/dim4/redlines?cycle_id=${state.cycleId}`),
    ]);
    const opts = facultyOptions(rosterRes.roster);

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">🔒 利益回避与交叉复核待办台（维度三 / 维度四 / 申诉）</h2>
            <p class="card-sub">教管小组成员的工单、SLA 与加分系统自动标记为 <strong>pending_cross_review</strong>：教学秘书尝试审批将被 API 硬拦截（HTTP 403），仅基地主任（非本人）或科教科复核员可审批。</p>
          </div>
        </div>
        ${renderQueueSection('待审公共教学任务（维度三 · 25分/次）', queueRes.tasks, 'task')}
        ${renderQueueSection('待审维度四加分证明（去重防跨年 · 上限15分）', queueRes.bonuses, 'bonus')}
        ${renderQueueSection('待裁决师资申诉工单', queueRes.appeals, 'appeal')}
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">派发/申报公共教学任务（维度三全员开放池）</h3>
              <p class="card-sub">全员 4 次满 100 分；教管成员常规 SLA 上限 50 分，须补齐一线公共任务。</p>
            </div>
          </div>
          <form id="form-task" class="form-grid">
            <div class="field"><label>师资</label><select name="faculty_id">${opts}</select></div>
            <div class="field"><label>日期</label><input name="task_date" type="date" value="2026-10-28" required /></div>
            <div class="field"><label>季度</label><select name="quarter"><option>Q1</option><option>Q2</option><option>Q3</option><option selected>Q4</option></select></div>
            <div class="field">
              <label>公共任务类别</label>
              <select name="task_type">
                <option value="考官执考">考官执考 (25分)</option>
                <option value="现场督导评分">现场督导评分 (25分)</option>
                <option value="命题建库/SP案例">命题建库/SP案例 (25分)</option>
                <option value="入科教育/协同帮扶/改进提案">入科教育/协同帮扶/改进提案 (25分)</option>
              </select>
            </div>
            <div class="field" style="grid-column:1/-1;"><label>任务内容说明</label><input name="title" type="text" required placeholder="如 担任2026Q4出科考技能主考官" /></div>
            <div class="field"><button type="submit" class="btn btn-primary">提交公共任务工单</button></div>
          </form>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">红线一票否决登记与双线签批（防一事两罚）</h3>
              <p class="card-sub">红线一票否决须「教学主任 / 基地主任 / 科教科」至少 2 方签批方才生效。</p>
            </div>
          </div>
          <form id="form-redline" class="form-grid" style="margin-bottom:12px;">
            <div class="field"><label>涉事师资</label><select name="faculty_id">${opts}</select></div>
            <div class="field"><label>发生日期</label><input name="incident_date" type="date" value="2026-10-15" required /></div>
            <div class="field">
              <label>分级</label>
              <select name="severity">
                <option value="yellow_rectification">黄线：一般教学差错/逾期整改</option>
                <option value="red_veto">红线：一票否决(不合格/取消评优)</option>
              </select>
            </div>
            <div class="field">
              <label>类别</label>
              <select name="category">
                <option value="一般教学差错/逾期整改">一般教学差错/逾期整改</option>
                <option value="刷教分/虚假台账造假">刷教分/虚假台账造假</option>
                <option value="重大教学事故">重大教学事故</option>
                <option value="严重师德违纪">严重师德违纪</option>
              </select>
            </div>
            <div class="field" style="grid-column:1/-1;"><label>举证文件编号</label><input name="evidence_ref" type="text" required placeholder="如 质控核查记录 QC-2026-09" /></div>
            <div class="field" style="grid-column:1/-1;"><label>事实描述（严禁患者PII）</label><textarea name="description" required placeholder="记录经核实的客观事实与处理口径"></textarea></div>
            <div class="field"><button type="submit" class="btn btn-danger">登记举证事件</button></div>
          </form>

          ${redRes.redlines.length ? `
            <div class="table-wrap">
              <table style="min-width:460px;">
                <thead><tr><th>师资/类别</th><th>状态</th><th>双线签批操作（主任/科教科）</th></tr></thead>
                <tbody>
                  ${redRes.redlines.map(r => `
                    <tr>
                      <td><strong>${esc(r.faculty_name)}</strong> · ${esc(r.category)}<div style="font-size:12px;color:var(--muted);">${esc(r.evidence_ref)}</div></td>
                      <td><span class="pill ${r.status === 'confirmed' ? 'pill-danger' : 'pill-warning'}">${esc(r.status)} (${r.teaching_director_signed + r.base_director_signed + r.edu_office_signed}/3签)</span></td>
                      <td>
                        <div class="btn-group">
                          <button class="btn btn-sm btn-secondary" data-sign="${r.id}" data-slot="teaching_director">教学主任签</button>
                          <button class="btn btn-sm btn-secondary" data-sign="${r.id}" data-slot="base_director">基地主任签</button>
                          <button class="btn btn-sm btn-secondary" data-sign="${r.id}" data-slot="edu_office">科教科签</button>
                        </div>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          ` : '<p class="card-sub">本年度当前无红线或黄线异常记录。</p>'}
        </div>
      </div>
    `;

    // Bind review actions
    root.querySelectorAll('[data-rev-kind]').forEach(btn => {
      btn.onclick = async () => {
        const kind = btn.dataset.revKind;
        const id = btn.dataset.id;
        const decision = btn.dataset.decision;
        try {
          if (kind === 'task') {
            await request(`/api/dim3/tasks/${id}/review`, { method: 'POST', json: { decision, review_note: '工作台审批' } });
          } else if (kind === 'bonus') {
            await request(`/api/dim4/bonuses/${id}/review`, { method: 'POST', json: { decision, review_note: '证明核验完成' } });
          } else if (kind === 'appeal') {
            await request(`/api/dim4/appeals/${id}/resolve`, {
              method: 'POST',
              json: { status: decision === 'approved' ? 'resolved' : 'rejected', resolution_note: '已核查台账并反馈处理' },
            });
          }
          toast('审批决定已落盘并记入审计日志');
          renderGovernanceView(root, state);
        } catch (_) { /* toast already shown by EvalAPI.request */ }
      };
    });

    root.querySelectorAll('[data-sign]').forEach(btn => {
      btn.onclick = async () => {
        try {
          const res = await request(`/api/dim4/redlines/${btn.dataset.sign}/signoff`, {
            method: 'POST',
            json: { signer_slot: btn.dataset.slot, confirm: true },
          });
          toast(`签批成功（当前 ${res.signatures}/3 签，状态：${res.status}）`);
          renderGovernanceView(root, state);
        } catch (_) { /* toast already shown by EvalAPI.request */ }
      };
    });

    document.getElementById('form-task').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const res = await request('/api/dim3/tasks', {
        method: 'POST',
        json: {
          cycle_id: state.cycleId,
          faculty_id: Number(fd.get('faculty_id')),
          task_date: fd.get('task_date'),
          quarter: fd.get('quarter'),
          task_type: fd.get('task_type'),
          title: fd.get('title'),
          points: 25.0,
        },
      });
      toast(`公共任务已提交（状态：${res.status}）`);
      renderGovernanceView(root, state);
    };

    document.getElementById('form-redline').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await request('/api/dim4/redlines', {
        method: 'POST',
        json: {
          cycle_id: state.cycleId,
          faculty_id: Number(fd.get('faculty_id')),
          incident_date: fd.get('incident_date'),
          severity: fd.get('severity'),
          category: fd.get('category'),
          evidence_ref: fd.get('evidence_ref'),
          description: fd.get('description'),
        },
      });
      toast('已登记举证事件，等待双线签批生效');
      renderGovernanceView(root, state);
    };
  }

  function renderQueueSection(title, items, kind) {
    if (!items || !items.length) {
      return `<div style="margin-bottom:10px;font-size:13px;color:var(--muted);">✅ ${title}：暂无待审批项</div>`;
    }
    return `
      <div style="margin-bottom:14px;">
        <div style="font-size:13px;font-weight:700;margin-bottom:6px;">${title}（${items.length}）</div>
        <div class="table-wrap">
          <table style="min-width:540px;">
            <thead><tr><th>师资</th><th>内容摘要</th><th>状态</th><th>复核操作</th></tr></thead>
            <tbody>
              ${items.map(it => `
                <tr>
                  <td><strong>${esc(it.faculty_name)}</strong> ${it.is_teaching_group ? '<span class="pill pill-warning">教管·需交叉复核</span>' : ''}</td>
                  <td>${esc(it.title || it.reason || '')} ${it.evidence_ref ? `<span style="color:var(--muted);">(${esc(it.evidence_ref)})</span>` : ''}</td>
                  <td><span class="pill pill-warning">${esc(it.status)}</span></td>
                  <td>
                    <div class="btn-group">
                      <button class="btn btn-sm btn-success" data-rev-kind="${kind}" data-id="${it.id}" data-decision="approved">通过</button>
                      <button class="btn btn-sm btn-danger" data-rev-kind="${kind}" data-id="${it.id}" data-decision="rejected">退回</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  return { renderDim1View, renderDim2View, renderGovernanceView };
})();
