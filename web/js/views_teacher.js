/* Personal Faculty Portal: Strictly Scoped to Logged-in Teacher (Quarterly PDCA, 0% Self-Eval, Bonus & Appeals) */
window.ViewsTeacher = (() => {
  const { request, toast, esc, getToken } = window.EvalAPI;
  const { renderRadarSvg, gradePill } = window.EvalCharts;

  async function renderPersonalPortal(root, state) {
    if (state.actor.is_edu_office) {
      root.innerHTML = `<div class="card"><h2 class="card-title">师资个人 PDCA 门户</h2><p class="card-sub">当前为「科教科复核员」外部复核身份，不属于 16 位在岗带教师资；请使用顶部角色下拉框切换至任一在岗师资体验个人视角。</p></div>`;
      return;
    }

    const qParam = state.quarter ? `&quarter=${state.quarter}` : '';
    const [rep, bonusRes, appRes] = await Promise.all([
      request(`/api/reports/personal/${state.actor.id}?cycle_id=${state.cycleId}${qParam}`),
      request(`/api/dim4/bonuses?cycle_id=${state.cycleId}&faculty_id=${state.actor.id}`),
      request(`/api/dim4/appeals?cycle_id=${state.cycleId}`),
    ]);
    const r = rep.faculty;
    const sups = rep.supervision_feedback || [];
    const printUrl = `/api/reports/personal/${state.actor.id}/print?cycle_id=${state.cycleId}${qParam}&token=${encodeURIComponent(getToken())}`;
    const extTxt = r.external_table1.score !== null
      ? `${r.external_table1.score.toFixed(1)} 分（样本 n=${r.external_table1.sample_n}，权重 0% 仅作外部对照）`
      : '未导入（权重 0% 外部参考）';

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">我的教学质量诊断面板（PDCA） — ${esc(r.name)}（${esc(r.emp_code)} · ${esc(r.role_label)}）</h2>
            <p class="card-sub">权限严格隔离：仅呈现本人四维明细、月度教学津贴累计与匿名化督导建议；严禁查阅他人明细或评委实名。</p>
          </div>
          <div class="btn-group">
            <a class="btn btn-primary btn-sm" target="_blank" href="${printUrl}">🖨️ 打开可打印个人 PDCA 诊断报告</a>
          </div>
        </div>

        <div class="grid-2" style="align-items:center;">
          <div>
            <div class="kpi-grid" style="grid-template-columns:repeat(2, 1fr);">
              <div class="kpi-box">
                <div class="kpi-label">基地客观总分（不含表一）</div>
                <div class="kpi-value" style="color:var(--primary);">${r.total_score.toFixed(1)} <span style="font-size:12px;color:var(--muted);">/ 115</span></div>
                <div class="kpi-meta">${gradePill(r.grade)} · 次年绩点 ${r.gpa.toFixed(1)}</div>
              </div>
              <div class="kpi-box">
                <div class="kpi-label">累计月度教学津贴</div>
                <div class="kpi-value" style="color:var(--teal);">¥${Math.round(r.monthly_allowance_cny)}</div>
                <div class="kpi-meta">超额活动 ${r.dim1.excess_activities} 次已转月度津贴</div>
              </div>
            </div>
            <div style="font-size:13px;display:flex;flex-direction:column;gap:8px;">
              <div><strong>维度一 · 量化履职 (50%)</strong>：<strong>${r.dim1.score.toFixed(1)}</strong> 分（活动 ${r.dim1.activity_count}/${r.dim1.activity_target} 次，含查房：${r.dim1.has_ward_round ? '是' : '否'}；审核：${r.dim1.audit_exempt ? 'N=0豁免' : r.dim1.audit_rate + '%'}；会议：${r.dim1.meeting_sub}%）</div>
              <div><strong>维度二 · 同行督导质量 (35%)</strong>：<strong>${r.dim2.score.toFixed(1)}</strong> 分（督导校准 ${r.dim2.supervision_cal_avg.toFixed(1)} · 同行BARS校准 ${r.dim2.peer_cal_avg.toFixed(1)} · 改善辅导 ${r.dim2.remedial_count} 次不扣分）</div>
              <div><strong>维度三 · 教管贡献 (15%)</strong>：<strong>${r.dim3.score.toFixed(1)}</strong> 分（已核验公共任务 ${r.dim3.approved_task_count}/${r.dim3.task_target} 次${r.is_teaching_group ? ` + 教管SLA折抵 ${r.dim3.group_sla_pts} 分` : ''}）</div>
              <div><strong>维度四 · 解锁加分 (≤15)</strong>：<strong>+${r.dim4.unlocked_points.toFixed(1)}</strong> 分（${r.dim4.bonus_unlocked ? '临床门槛 D1/D2≥75 已解锁' : '未达 D1/D2≥75 前置门槛，暂未解锁'}）</div>
              <div style="color:var(--muted);"><strong>外部参考 · 学员表一/小程序</strong>：${esc(extTxt)}</div>
            </div>
          </div>
          <div style="text-align:center;">
            ${renderRadarSvg(r.dim1.score, r.dim2.score, r.dim3.score, r.dim4.unlocked_points, r.dim2.self_mirror)}
            <div style="font-size:12px;color:var(--muted);">蓝实线 = 基地客观得分 · 橙虚线 = 个人自评 0% 盲区对照</div>
            ${r.dim2.self_mirror && r.dim2.self_mirror.blind_spot_alert ? `
              <div class="pill pill-warning" style="margin-top:6px;">🪞 自评盲区提醒：维度二自评与客观校准相差 ${r.dim2.self_mirror.gap_dim2 > 0 ? '+' : ''}${r.dim2.self_mirror.gap_dim2} 分</div>
            ` : ''}
          </div>
        </div>

        ${r.warnings.length ? `
          <div style="margin-top:14px;padding:10px 12px;border-radius:8px;background:var(--warning-bg);border:1px solid var(--warning-bd);color:var(--warning);font-size:13px;">
            <strong>重点改进预警：</strong> ${esc(r.warnings.join('；'))}
          </div>
        ` : ''}
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">个人季度自评与反思（权重 0% · 仅作雷达盲区对照）</h3>
              <p class="card-sub">自评不计入总分，用于在季度 PDCA 报告中对比“自我认知 vs 同行督导客观评估”。</p>
            </div>
          </div>
          <form id="form-self" class="form-grid">
            <div class="field"><label>季度</label><select name="quarter"><option>Q1</option><option>Q2</option><option>Q3</option><option selected>Q4</option></select></div>
            <div class="field"><label>自评维度一(履职 0-100)</label><input name="self_dim1" type="number" min="0" max="100" value="${Math.round(r.dim1.score)}" required /></div>
            <div class="field"><label>自评维度二(质量 0-100)</label><input name="self_dim2" type="number" min="0" max="100" value="${r.dim2.self_mirror ? Math.round(r.dim2.self_mirror.self_dim2) : 90}" required /></div>
            <div class="field"><label>自评维度三(教管 0-100)</label><input name="self_dim3" type="number" min="0" max="100" value="${Math.round(r.dim3.score)}" required /></div>
            <div class="field" style="grid-column:1/-1;"><label>个人教学改进反思</label><textarea name="reflection_note" placeholder="总结本季度分层带教与临床教学改进计划"></textarea></div>
            <div class="field"><button type="submit" class="btn btn-primary">保存季度自评</button></div>
          </form>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">申报维度四加分成果（防跨年去重 · 上限15分）</h3>
              <p class="card-sub">限 2026 年度首次生效，同一证明编号/DOI 严禁重复申报。</p>
            </div>
          </div>
          <form id="form-bonus" class="form-grid">
            <div class="field">
              <label>成果类别</label>
              <select name="category">
                <option value="paper_core_sci">教学论文-核心/SCI (8分)</option>
                <option value="paper_general">教学论文-普刊 (5分)</option>
                <option value="grant_provincial">教学课题-省部级+ (10分)</option>
                <option value="grant_municipal">教学课题-市厅/校级 (8分)</option>
                <option value="grant_hospital">教学课题-院级 (5分)</option>
                <option value="hospital_teaching_award">院级示范/授课竞赛获奖 (3分·上限6)</option>
                <option value="provincial_training_review">省级以上师资培训/住培评审 (5分)</option>
                <option value="mentor_outcome">责任导师实质带教达标实绩 (4分)</option>
              </select>
            </div>
            <div class="field">
              <label>署名/角色折算系数</label>
              <select name="role_factor">
                <option value="1.0">100%（一作/唯一通讯/PI/本人）</option>
                <option value="0.5">50%（科内共一/双通讯）</option>
                <option value="0.3">30%（课题前二参与人）</option>
              </select>
            </div>
            <div class="field"><label>成果名称 *</label><input name="title" type="text" required placeholder="论文题目 / 课题名称 / 获奖项目" /></div>
            <div class="field"><label>唯一证明编号 / DOI *</label><input name="evidence_ref" type="text" required placeholder="如 DOI:10.xxxx 或 批文号" /></div>
            <div class="field"><label>生效日期（限本年度）*</label><input name="effective_date" type="date" value="2026-10-10" required /></div>
            <div class="field" style="justify-content:flex-end;"><button type="submit" class="btn btn-primary">提交加分核验</button></div>
          </form>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">匿名化现场督导反馈记录（${sups.length} 条）</h3></div>
          ${sups.length ? `<ul style="margin:0;padding-left:18px;font-size:13px;">${sups.map(s => `<li style="margin-bottom:6px;"><strong>[${esc(s.quarter)} · ${s.is_remedial_followup ? '改善辅导(不扣分)' : '基线督导'}]</strong> ${esc(s.comments)}</li>`).join('')}</ul>` : '<p class="card-sub">本周期暂无督导反馈。</p>'}
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">异议申诉窗口（含利益回避路由）</h3>
              <p class="card-sub">若对台账认定、豁免核验或评分有异议，可发起书面申诉并留痕处理。</p>
            </div>
          </div>
          <form id="form-appeal" class="form-grid" style="margin-bottom:10px;">
            <div class="field">
              <label>申诉维度</label>
              <select name="target_dimension">
                <option value="维度一-量化履职">维度一-量化履职（门禁/急诊豁免）</option>
                <option value="维度二-督导同行">维度二-督导同行</option>
                <option value="维度三-教管贡献">维度三-教管贡献</option>
                <option value="维度四-加分红线">维度四-加分红线</option>
              </select>
            </div>
            <div class="field"><label>申诉理由与佐证说明 *</label><input name="reason" type="text" required placeholder="请简述申诉事由（严禁含患者PII）" /></div>
            <div class="field"><button type="submit" class="btn btn-secondary">发起申诉工单</button></div>
          </form>
          ${bonusRes.bonuses.length ? `<div style="font-size:12px;color:var(--muted);">已申报加分：${bonusRes.bonuses.map(b => `${esc(b.title)}(+${b.awarded_points} · ${esc(b.status)})`).join('；')}</div>` : ''}
          ${appRes.appeals.length ? `<div style="font-size:12px;color:var(--muted);margin-top:4px;">申诉记录：${appRes.appeals.map(a => `${esc(a.target_dimension)}[${esc(a.status)}]`).join('；')}</div>` : ''}
        </div>
      </div>
    `;

    document.getElementById('form-self').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await request('/api/dim2/self-eval', {
        method: 'POST',
        json: {
          cycle_id: state.cycleId,
          quarter: fd.get('quarter'),
          self_dim1: Number(fd.get('self_dim1')),
          self_dim2: Number(fd.get('self_dim2')),
          self_dim3: Number(fd.get('self_dim3')),
          reflection_note: fd.get('reflection_note') || '',
        },
      });
      toast('个人季度自评已保存（权重 0%，已更新 PDCA 雷达对照）');
      renderPersonalPortal(root, state);
    };

    document.getElementById('form-bonus').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const res = await request('/api/dim4/bonuses', {
        method: 'POST',
        json: {
          cycle_id: state.cycleId,
          faculty_id: state.actor.id,
          category: fd.get('category'),
          role_factor: Number(fd.get('role_factor')),
          title: fd.get('title'),
          evidence_ref: fd.get('evidence_ref'),
          effective_date: fd.get('effective_date'),
        },
      });
      toast(`加分证明已提交（拟计 +${res.awarded_points} 分，状态：${res.status}）`);
      renderPersonalPortal(root, state);
    };

    document.getElementById('form-appeal').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const res = await request('/api/dim4/appeals', {
        method: 'POST',
        json: {
          cycle_id: state.cycleId,
          target_dimension: fd.get('target_dimension'),
          reason: fd.get('reason'),
        },
      });
      toast(`申诉工单已提交（状态：${res.status}）`);
      renderPersonalPortal(root, state);
    };
  }

  return { renderPersonalPortal };
})();
