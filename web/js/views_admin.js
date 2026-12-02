/* Admin / Director / Secretary Views: Dashboard, 16-Faculty Leaderboard, Roster CRUD, Import & Export */
window.ViewsAdmin = (() => {
  const { request, toast, esc, getToken } = window.EvalAPI;
  const { gradePill } = window.EvalCharts;

  async function renderDashboard(root, state) {
    const qParam = state.quarter ? `&quarter=${state.quarter}` : '';
    const data = await request(`/api/evaluation?cycle_id=${state.cycleId}${qParam}`);
    const s = data.summary;
    const rows = data.leaderboard;
    const supDiag = data.zscore_diagnostics.supervision_raters || [];
    const peerDiag = data.zscore_diagnostics.peer_raters || [];
    const zeroTasks = data.balanced_dispatch.zero_task_faculty || [];

    const isDirector = state.actor.system_role === 'director';
    const freezeBtn = isDirector
      ? `<button class="btn btn-sm ${s.cycle_status === 'frozen' ? 'btn-secondary' : 'btn-danger'}" id="btn-toggle-freeze">
           ${s.cycle_status === 'frozen' ? '🔓 解除账期冻结' : '🔒 冻结年度归档'}
         </button>`
      : '';

    root.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-box">
          <div class="kpi-label">在岗动态师资</div>
          <div class="kpi-value">${s.faculty_count} <span style="font-size:13px;font-weight:400;">位</span></div>
          <div class="kpi-meta">完整周期排名 ${s.ranked_count} 位（含吴昭君、李俊杰）</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">基地客观平均分</div>
          <div class="kpi-value">${s.avg_total_score.toFixed(1)}</div>
          <div class="kpi-meta">满分 115 · 表一外部参考权重 0%</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">优秀名额（上限≤25%）</div>
          <div class="kpi-value" style="color:var(--success);">${s.excellent_count} / ${s.excellent_cap}</div>
          <div class="kpi-meta">次年绩点 1.1 共 ${s.gpa_11_count} 位</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">末三位高分保护 / 红线</div>
          <div class="kpi-value" style="color:${s.red_veto_count > 0 ? 'var(--danger)' : 'var(--warning)'};">${s.gpa_protected_count} / ${s.red_veto_count}</div>
          <div class="kpi-meta">≥85分复议保护 ${s.gpa_protected_count} 位 · 红线 ${s.red_veto_count} 例</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">月度教学津贴累计</div>
          <div class="kpi-value" style="color:var(--teal);">¥${Math.round(s.total_monthly_allowance_cny)}</div>
          <div class="kpi-meta">超额活动仅走月度津贴不内卷</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">麻醉基地师资客观评价总榜（${esc(s.cycle_name)} · ${esc(s.quarter_filter)}）</h2>
            <p class="card-sub">公式：基地总分 = 0.50×维度一(达标封顶) + 0.35×维度二(督导60%+同行40%·Z-score) + 0.15×维度三(全员任务池) + 解锁加分(≤15)。学员表一仅列作 0% 外部参考。</p>
          </div>
          <div class="btn-group">
            ${freezeBtn}
            <a class="btn btn-sm btn-secondary" href="/api/export/leaderboard.csv?cycle_id=${state.cycleId}&token=${encodeURIComponent(getToken())}">导出内部完整版CSV</a>
            <a class="btn btn-sm btn-secondary" href="/api/export/leaderboard.csv?cycle_id=${state.cycleId}&redacted=true&token=${encodeURIComponent(getToken())}">导出科室公示脱敏版CSV</a>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>排名</th>
                <th>师资 / 角色</th>
                <th class="num">在岗</th>
                <th class="num">维度一(50%)</th>
                <th class="num">维度二(35%)</th>
                <th class="num">维度三(15%)</th>
                <th class="num">解锁加分</th>
                <th class="num">基地总分</th>
                <th class="num">表一参考(0%)</th>
                <th>定级与绩点</th>
                <th>治理/预警/操作</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map(r => {
                const extTxt = r.external_table1.score !== null ? r.external_table1.score.toFixed(1) : '-';
                const allNotes = [...r.notes, ...r.warnings].slice(0, 3).join(' · ') || '正常';
                const printUrl = `/api/reports/personal/${r.faculty_id}/print?cycle_id=${state.cycleId}${qParam}&token=${encodeURIComponent(getToken())}`;
                return `
                  <tr>
                    <td class="num"><strong>${r.rank ?? '-'}</strong></td>
                    <td>
                      <div><strong>${esc(r.name)}</strong> <span style="color:var(--muted);font-size:12px;">${esc(r.emp_code)}</span></div>
                      <div style="font-size:12px;color:var(--muted);">${esc(r.role_label)}</div>
                    </td>
                    <td class="num">${r.active_months}月</td>
                    <td class="num">${r.dim1.score.toFixed(1)}</td>
                    <td class="num">${r.dim2.score.toFixed(1)}</td>
                    <td class="num">${r.dim3.score.toFixed(1)}</td>
                    <td class="num">${r.dim4.unlocked_points > 0 ? '+' + r.dim4.unlocked_points.toFixed(1) : (r.dim4.raw_bonus_capped > 0 ? '<span title="未达D1/D2≥75门槛">🔒0.0</span>' : '0.0')}</td>
                    <td class="num"><strong style="color:var(--navy);font-size:14px;">${r.total_score.toFixed(1)}</strong></td>
                    <td class="num" style="color:var(--muted);">${extTxt}${r.external_table1.divergence_alert ? ' ⚠️' : ''}</td>
                    <td>${gradePill(r.grade)} <span class="num" style="margin-left:4px;font-size:12px;">${r.gpa.toFixed(1)}${r.gpa_review_protected ? '*' : ''}</span></td>
                    <td>
                      <div style="font-size:12px;color:var(--muted);margin-bottom:4px;">${esc(allNotes)}</div>
                      <a class="btn btn-sm btn-secondary" target="_blank" href="${printUrl}">个人PDCA报告</a>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Z-score 宽严度校准监测（督导评委）</h3>
              <p class="card-sub">n≥3 且 σ&gt;0 自动激活校准；全同分(σ=0)自动退回并触发低区分度提示</p>
            </div>
          </div>
          ${renderDiagTable(supDiag)}
        </div>
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Z-score 宽严度校准监测（科内同行 BARS）</h3>
              <p class="card-sub">识别“老好人全5分”低区分度评委，保障维度二客观公平</p>
            </div>
          </div>
          ${renderDiagTable(peerDiag)}
        </div>
      </div>
    `;

    const fBtn = document.getElementById('btn-toggle-freeze');
    if (fBtn) {
      fBtn.onclick = async () => {
        const toFreeze = s.cycle_status !== 'frozen';
        await request(`/api/cycles/${state.cycleId}/freeze?freeze=${toFreeze}`, { method: 'POST' });
        toast(toFreeze ? '年度考核账期已冻结归档' : '已解除账期冻结');
        await window.EvalApp.refresh();
      };
    }
  }

  function renderDiagTable(items) {
    if (!items.length) return '<p class="card-sub">暂无评委统计样本。</p>';
    return `
      <div class="table-wrap">
        <table style="min-width:420px;">
          <thead><tr><th>评分者</th><th class="num">样本n</th><th class="num">均分</th><th class="num">标准差σ</th><th>校准状态</th></tr></thead>
          <tbody>
            ${items.map(d => `
              <tr>
                <td><strong>${esc(d.evaluator_name)}</strong></td>
                <td class="num">${d.sample_n}</td>
                <td class="num">${d.mean_raw.toFixed(1)}</td>
                <td class="num">${d.sd_raw.toFixed(2)}</td>
                <td><span class="pill ${d.z_active ? 'pill-success' : (d.low_variance_flag ? 'pill-danger' : 'pill-muted')}">${esc(d.status_label)}</span></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  async function renderRosterView(root, state) {
    const res = await request('/api/roster?include_inactive=true');
    const roster = res.roster;
    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">动态师资名册管理（当前在岗 ${roster.filter(r => r.status === 'active').length} 位）</h2>
            <p class="card-sub">已预置全部 16 位在岗带教师资（含吴昭君、李俊杰）。支持新增、停用、修改在岗月数（6–11月按月折算，&lt;6月无违纪保底合格/1.0）及教管小组身份。严禁录入手机号或患者 PII。</p>
          </div>
        </div>
        <form id="form-add-faculty" class="form-grid" style="margin-bottom:14px;">
          <div class="field"><label>工号 *</label><input name="emp_code" type="text" placeholder="如 MZ017" required /></div>
          <div class="field"><label>姓名 *</label><input name="name" type="text" placeholder="师资姓名" required /></div>
          <div class="field"><label>职称</label><input name="title" type="text" value="主治医师" /></div>
          <div class="field"><label>岗位角色说明</label><input name="role_label" type="text" value="带教老师" /></div>
          <div class="field">
            <label>系统权限角色</label>
            <select name="system_role">
              <option value="teacher">带教老师个人端</option>
              <option value="supervisor">督导专家/科内同行</option>
              <option value="secretary">教学秘书/管理员</option>
              <option value="director">基地主任/复核员</option>
            </select>
          </div>
          <div class="field"><label>本年度在岗月数 (0-12)</label><input name="active_months" type="number" min="0" max="12" value="12" /></div>
          <div class="field"><label>年度带教学员人月数</label><input name="trainee_months" type="number" min="0" max="36" value="6" /></div>
          <div class="field"><label>休假/进修/在岗说明</label><input name="leave_note" type="text" placeholder="如 外派进修3个月" /></div>
          <div class="field" style="justify-content:flex-end;">
            <div class="check-row">
              <label><input type="checkbox" name="is_teaching_group" /> 教管小组成员</label>
              <label><input type="checkbox" name="is_mentor" /> 责任导师</label>
            </div>
          </div>
          <div class="field" style="justify-content:flex-end;">
            <button type="submit" class="btn btn-primary">+ 新增在岗师资</button>
          </div>
        </form>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>工号</th><th>姓名</th><th>职称 / 角色</th><th>教管组</th><th class="num">在岗月</th><th class="num">带教人月</th><th>休假/备注</th><th>状态</th><th>快速调整</th>
              </tr>
            </thead>
            <tbody>
              ${roster.map(r => `
                <tr>
                  <td class="num">${esc(r.emp_code)}</td>
                  <td><strong>${esc(r.name)}</strong></td>
                  <td>${esc(r.title)} · ${esc(r.role_label)}</td>
                  <td>${r.is_teaching_group ? '<span class="pill pill-warning">教管(回避锁)</span>' : '<span class="pill pill-muted">普通师资</span>'}</td>
                  <td class="num">${r.active_months}</td>
                  <td class="num">${r.trainee_months}</td>
                  <td style="font-size:12px;color:var(--muted);">${esc(r.leave_note || '-')}</td>
                  <td><span class="pill ${r.status === 'active' ? 'pill-success' : 'pill-muted'}">${r.status === 'active' ? '在岗' : '停用'}</span></td>
                  <td>
                    <div class="btn-group">
                      <button class="btn btn-sm btn-secondary" data-edit-months="${r.id}" data-cur="${r.active_months}">改在岗月</button>
                      <button class="btn btn-sm ${r.status === 'active' ? 'btn-secondary' : 'btn-primary'}" data-toggle-status="${r.id}" data-next="${r.status === 'active' ? 'inactive' : 'active'}">
                        ${r.status === 'active' ? '停用' : '启用'}
                      </button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('form-add-faculty').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await request('/api/roster', {
        method: 'POST',
        json: {
          emp_code: fd.get('emp_code'),
          name: fd.get('name'),
          title: fd.get('title'),
          role_label: fd.get('role_label'),
          system_role: fd.get('system_role'),
          active_months: Number(fd.get('active_months')),
          trainee_months: Number(fd.get('trainee_months')),
          leave_note: fd.get('leave_note') || '',
          is_teaching_group: fd.get('is_teaching_group') === 'on',
          is_mentor: fd.get('is_mentor') === 'on',
        },
      });
      toast('已成功新增师资并同步名册');
      await window.EvalApp.reloadPersonas();
      renderRosterView(root, state);
    };

    root.querySelectorAll('[data-toggle-status]').forEach(btn => {
      btn.onclick = async () => {
        await request(`/api/roster/${btn.dataset.toggleStatus}`, {
          method: 'PUT',
          json: { status: btn.dataset.next },
        });
        toast('师资状态已更新');
        await window.EvalApp.reloadPersonas();
        renderRosterView(root, state);
      };
    });

    root.querySelectorAll('[data-edit-months]').forEach(btn => {
      btn.onclick = async () => {
        const val = prompt('请输入本年度实际在岗月数（0-12）：', btn.dataset.cur);
        if (val === null) return;
        const m = Number(val);
        if (Number.isNaN(m) || m < 0 || m > 12) return toast('请输入 0 到 12 之间的整数', 'err');
        await request(`/api/roster/${btn.dataset.editMonths}`, {
          method: 'PUT',
          json: { active_months: m },
        });
        toast('在岗月数已更新，折算门槛已实时生效');
        renderRosterView(root, state);
      };
    });
  }

  async function renderImportExportView(root, state) {
    const tokenQ = encodeURIComponent(getToken());
    const logsRes = await request('/api/audit-logs?limit=20');
    const isDirector = state.actor.system_role === 'director';

    root.innerHTML = `
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">台账批量导入中心（CSV / XLSX / JSON）</h2>
              <p class="card-sub">原生解析 Excel(.xlsx)、UTF-8/GBK CSV 与 JSON；自动模糊匹配中英文表头、隔离未匹配行，并硬拦截手机号/身份证号/患者病历号 PII。</p>
            </div>
          </div>
          <form id="form-upload" class="space-y-3">
            <div class="form-grid">
              <div class="field">
                <label>导入台账类型</label>
                <select name="import_type" required>
                  <option value="activities">钉钉教学活动台账（维度一·4重门禁）</option>
                  <option value="meetings">教学会议考勤表（维度一·含急诊豁免）</option>
                  <option value="audits">小程序出科审核与完整率（维度一·T+7）</option>
                  <option value="external_table1">外部参考：学员表一均分（权重0%只读）</option>
                </select>
              </div>
              <div class="field">
                <label>选择文件（.csv / .xlsx / .json）</label>
                <input type="file" name="file" accept=".csv,.xlsx,.json" required />
              </div>
            </div>
            <div style="margin-top:12px;">
              <button type="submit" class="btn btn-primary">上传并校验导入</button>
            </div>
          </form>
          <div id="import-result" style="margin-top:12px;"></div>
          <details style="margin-top:12px;">
            <summary>查看支持的表头列名示例</summary>
            <div style="font-size:12px;color:var(--muted);padding-top:6px;">
              <p><strong>教学活动</strong>：姓名(或工号), 日期(YYYY-MM-DD), 活动类型, 主题, 签到人数, 时长, 排期报备, 动态签到, 教案课件上传</p>
              <p><strong>教学会议</strong>：姓名, 日期, 季度(Q1-Q4), 会议名称, 考勤状态(准时/迟到10分钟内/缺席/急诊豁免), 豁免说明</p>
              <p><strong>出科审核</strong>：姓名, 月份(YYYY-MM), 季度, 带教学员数, T+7及时审核数, 出科评价提交数, 小程序完整率</p>
              <p><strong>外部表一参考(0%)</strong>：姓名, 表一得分, 评价人数, 来源</p>
            </div>
          </details>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">标准化归档与知识库脱敏导出</h2>
              <p class="card-sub">严格区分内部审阅完整版、科室公示脱敏版、月度津贴对照表及符合 AGENTS.md 规范的 AKB 归档 Markdown。</p>
            </div>
          </div>
          <div class="btn-group" style="flex-direction:column;align-items:stretch;">
            <a class="btn btn-primary" href="/api/export/leaderboard.csv?cycle_id=${state.cycleId}&token=${tokenQ}">📊 下载年度评价总表（内部审阅完整版 CSV）</a>
            <a class="btn btn-secondary" href="/api/export/leaderboard.csv?cycle_id=${state.cycleId}&redacted=true&token=${tokenQ}">🛡️ 下载年度评价总表（科室公示脱敏版 CSV）</a>
            <a class="btn btn-secondary" href="/api/export/monthly-allowance.csv?cycle_id=${state.cycleId}&token=${tokenQ}">💰 下载月度教学活动津贴对照表（对齐2026激励制度 CSV）</a>
            <a class="btn btn-secondary" href="/api/export/vault-summary.md?cycle_id=${state.cycleId}&token=${tokenQ}">📝 导出 AKB 脱敏质量分析报告（5字段YAML · review: pending）</a>
          </div>
          ${isDirector ? `
            <div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border-soft);">
              <button id="btn-clear-demo" class="btn btn-sm btn-danger">🧹 清空演示考评流水（保留 16 位师资名册用于正式启用）</button>
            </div>
          ` : ''}
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">不可篡改操作审计日志（最近 20 条）</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>时间(UTC)</th><th>操作人</th><th>角色</th><th>动作</th><th>目标</th><th>详情</th></tr></thead>
            <tbody>
              ${logsRes.logs.map(l => `
                <tr>
                  <td class="num">${esc(l.created_at)}</td>
                  <td>${esc(l.actor_emp_code)}</td>
                  <td>${esc(l.actor_role)}</td>
                  <td><span class="pill pill-primary">${esc(l.action)}</span></td>
                  <td>${esc(l.target_type)}#${esc(l.target_id)}</td>
                  <td style="font-size:12px;color:var(--muted);">${esc(l.detail_json)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('form-upload').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      fd.append('cycle_id', String(state.cycleId));
      const res = await request('/api/import/upload', { method: 'POST', body: fd });
      toast(`导入完成：成功 ${res.imported_count} 条，隔离 ${res.quarantined_count} 条`, res.quarantined_count > 0 ? 'warn' : 'ok');
      document.getElementById('import-result').innerHTML = `
        <div class="banner-info" style="margin:0;">
          <span>总计 ${res.total_rows} 行 · 成功导入 <strong>${res.imported_count}</strong> 行 · 隔离异常 <strong>${res.quarantined_count}</strong> 行</span>
        </div>
        ${res.quarantined.length ? `<ul style="font-size:12px;color:var(--danger);margin-top:8px;">${res.quarantined.map(q => `<li>第 ${q.row} 行：${esc(q.reason)}</li>`).join('')}</ul>` : ''}
      `;
    };

    const clearBtn = document.getElementById('btn-clear-demo');
    if (clearBtn) {
      clearBtn.onclick = async () => {
        if (!confirm('确认清空当前年度所有演示考评流水吗？（16 位在岗师资名册将完整保留）')) return;
        await request(`/api/cycles/${state.cycleId}/clear-demo`, { method: 'POST' });
        toast('演示流水已清空，可直接录入/导入正式年度台账');
        await window.EvalApp.refresh();
      };
    }
  }

  return { renderDashboard, renderRosterView, renderImportExportView };
})();
