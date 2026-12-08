/* Personal Faculty Portal: Strictly Scoped to Logged-in Teacher (40/5/15/40 Radar, n>=3 Anon Resident Comments, Appeals) */
window.ViewsTeacher = (() => {
  const { request, toast, esc, getToken } = window.EvalAPI;
  const { renderRadarSvg, gradePill } = window.EvalCharts;

  async function renderPersonalPortal(root, state) {
    if (state.actor.is_edu_office) {
      root.innerHTML = `<div class="card"><h2 class="card-title">个人诊断门户</h2><p class="card-sub">当前为科教科复核员身份，请切换至在岗师资账号体验个人视角。</p></div>`;
      return;
    }

    const rep = await request(`/api/reports/personal/${state.actor.id}?cycle_id=${state.cycleId}`);
    const r = rep.faculty;
    const resComms = rep.resident_comments || [];
    const sups = rep.supervision_feedback || [];
    const printUrl = `/api/reports/personal/${state.actor.id}/print?cycle_id=${state.cycleId}&token=${encodeURIComponent(getToken())}`;
    const f1 = v => v === null || v === undefined ? '-' : Number(v).toFixed(1);

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">🪞 我的年度教学评价诊断 — ${esc(r.emp_code)} ${esc(r.name)}（${esc(r.title)}）</h2>
            <p class="card-sub">权限严格隔离：仅本人可见，不可调取单个学员原始作答记录（有效份数≥3方合并展示匿名建议）。</p>
          </div>
          <a class="btn btn-primary btn-sm" target="_blank" href="${printUrl}">🖨️ 打印个人诊断报告</a>
        </div>

        <div class="grid-2" style="align-items:center;">
          <div>
            <div class="kpi-grid" style="grid-template-columns:repeat(2,1fr);">
              <div class="kpi-box">
                <div class="kpi-label">年度加权总分</div>
                <div class="kpi-value" style="color:var(--primary);">${f1(r.weighted_total)} <span style="font-size:12px;color:var(--muted);">/ 100</span></div>
                <div class="kpi-meta">${gradePill(r.grade)} · ${esc(r.action_suggestion)}</div>
              </div>
              <div class="kpi-box">
                <div class="kpi-label">累计月度教学津贴</div>
                <div class="kpi-value" style="color:var(--teal);">¥${Math.round(r.monthly_allowance_cny)}</div>
                <div class="kpi-meta">在岗 ${r.active_months} 个月 · 排名 ${r.rank ?? '-'}</div>
              </div>
            </div>
            <div style="font-size:13px;display:flex;flex-direction:column;gap:7px;">
              <div><strong>表A · 规培学员评价 (40%)</strong>：<strong>${f1(r.table_a.effective_score)}</strong> 分（有效 ${r.table_a.valid_count} 份${r.table_a.data_insufficient ? ' · 数据不足按中位数替代且不得评优' : ''}）</div>
              <div><strong>表B · 教师自评 (5%)</strong>：<strong>${f1(r.table_b.self_score)}</strong> 分${r.table_b.self_gap !== null ? `（与同行差值 ${r.table_b.self_gap > 0 ? '+' : ''}${r.table_b.self_gap} 分）` : ''}</div>
              <div><strong>表B · 同行互评 (15%)</strong>：<strong>${f1(r.table_b.peer_score)}</strong> 分（共 ${r.table_b.peer_count} 份同行盲评）</div>
              <div><strong>表C · 教管考核评分 (40%)</strong>：<strong>${f1(r.table_c.score)}</strong> 分（师德${r.table_c.dims.ethics_awareness}/活动${r.table_c.dims.teaching_activity}/规范${r.table_c.dims.teaching_norm}/会议${r.table_c.dims.meeting_coop}/督导${r.table_c.dims.supervision_cap}/教研${r.table_c.dims.research_dev} · 一票否决：${r.veto_flag ? '是' : '否'}）</div>
            </div>
          </div>
          <div style="text-align:center;">
            ${renderRadarSvg(r.table_a.effective_score || 0, r.table_c.score || 0, r.table_b.peer_score || 0, r.table_b.self_score || 0)}
          </div>
        </div>

        ${r.warnings.length ? `<div style="margin-top:12px;padding:10px 12px;border-radius:8px;background:var(--warning-bg);border:1px solid var(--warning-bd);color:var(--warning);font-size:13px;"><strong>重点提示：</strong>${esc(r.warnings.join('；'))}</div>` : ''}
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">规培学员匿名意见建议（≥3份合并释放）</h3></div>
          ${r.table_a.valid_count < 3
            ? '<p class="card-sub">有效学员评价不足 3 份，按匿名防报复规则暂不展示单条原话。</p>'
            : (resComms.length
                ? `<ul style="margin:0;padding-left:18px;font-size:13px;">${resComms.map(c => `<li style="margin-bottom:6px;">${esc(c)}</li>`).join('')}</ul>`
                : '<p class="card-sub">本周期暂无学员文字建议。</p>')}
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">教管依据与匿名现场督导反馈</h3></div>
          <p style="font-size:13px;margin-top:0;"><strong>表C依据：</strong>${esc(r.table_c.evidence_note || '无')}</p>
          ${sups.length
            ? `<ul style="margin:0;padding-left:18px;font-size:13px;">${sups.map(s => `<li style="margin-bottom:6px;"><strong>[${esc(s.quarter)} · ${s.is_remedial_followup ? '改善辅导' : '基线督导'}]</strong> ${esc(s.comments)}</li>`).join('')}</ul>`
            : '<p class="card-sub">暂无现场督导文字记录。</p>'}
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">异议申诉窗口</h3></div>
        <form id="form-appeal" class="form-grid">
          <div class="field">
            <label>申诉目标表</label>
            <select name="target_table">
              <option value="表A-学员评价">表A-学员评价(40%)</option>
              <option value="表B-同行互评">表B-同行互评(15%)</option>
              <option value="表C-教管评分">表C-教管评分(40%)</option>
            </select>
          </div>
          <div class="field"><label>申诉事由（严禁患者PII）*</label><input name="reason" type="text" required placeholder="简述异议事实与核查请求" /></div>
          <div class="field" style="justify-content:flex-end;"><button type="submit" class="btn btn-secondary">提交书面申诉</button></div>
        </form>
      </div>
    `;

    document.getElementById('form-appeal').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await request('/api/appeals', {
          method: 'POST',
          json: { cycle_id: state.cycleId, target_table: fd.get('target_table'), reason: fd.get('reason') },
        });
        toast(`申诉已提交（状态：${res.status}）`);
        e.target.reset();
      } catch (_) {}
    };
  }

  return { renderPersonalPortal };
})();
