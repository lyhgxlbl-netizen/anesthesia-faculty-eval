/* Admin Views: Sheet 1 年度汇总, Sheet 2 结果分析, Peer Z-score Diagnostics, 16+ Roster CRUD, Excel Import & Exports */
window.ViewsAdmin = (() => {
  const { request, toast, esc, getToken } = window.EvalAPI;
  const { gradePill } = window.EvalCharts;

  async function renderDashboard(root, state) {
    const data = await request(`/api/evaluation?cycle_id=${state.cycleId}`);
    let overdueHtml = '';
    if (state.actor && state.actor.emp_code === '2004820') {
      let listHtml = '';
      try {
        const overdue = await request('/api/resident/overdue');
        if (overdue.due) {
          const items = overdue.items || [];
          listHtml = `<div id="resident-overdue" style="margin-top:12px;">
            <h3 class="card-title">学员未评提醒</h3>
            <p class="card-sub">评价已开放满 7 天。下列学员尚未评完全部在岗带教老师。</p>
            ${items.length ? `<div class="table-wrap"><table><thead><tr><th>学员</th><th>工号</th><th>匿名编码</th><th class="num">还剩</th><th>未评带教老师</th></tr></thead><tbody>
              ${items.map(s => `<tr><td>${esc(s.name)}</td><td class="num">${esc(s.emp_code)}</td><td class="num">${esc(s.anon_code)}</td><td class="num">${s.remaining}</td><td>${(s.missing || []).map(f => `${esc(f.emp_code)} ${esc(f.name)}`).join('、')}</td></tr>`).join('')}
            </tbody></table></div>` : '<p class="card-sub">全部学员均已评完。</p>'}
          </div>`;
        }
      } catch (_) {}
      overdueHtml = `<div id="resident-admin" class="card" style="margin-bottom:14px;">
        <h2 class="card-title">学员名册导入（仅系统维护管理员）</h2>
        <p class="card-sub">提交工号和姓名。匿名编码由服务器生成并只保存在数据库，开放时间为北京时间 2026-12-25 00:00。</p>
        <form id="resident-import"><textarea id="resident-import-json" placeholder='[{"emp_code":"工号","name":"姓名"}]'></textarea>
          <button type="submit" class="btn btn-primary">导入学员名册</button></form>
        ${listHtml}
      </div>`;
    }
    const s = data.summary;
    const rows = data.leaderboard;
    const gradeDist = data.analytics.grade_distribution || [];
    const dimAvgs = data.analytics.dimension_averages || [];
    const isFullAdmin = ['director', 'secretary'].includes(state.actor.system_role);
    const tokenQ = encodeURIComponent(getToken());

    const freezeBtn = isFullAdmin
      ? `<button class="btn btn-sm ${s.cycle_status === 'frozen' ? 'btn-secondary' : 'btn-danger'}" id="btn-toggle-freeze">
           ${s.cycle_status === 'frozen' ? '🔓 解除账期冻结' : '🔒 冻结年度归档'}
         </button>`
      : '';

    const isBlankState = rows.every(r => r.weighted_total === null && r.table_a.valid_count === 0 && r.table_c.review_status === 'missing');

    root.innerHTML = `
      ${overdueHtml}
      ${isBlankState ? `
        <div class="banner-info" style="margin-bottom:14px;">
          <span><strong>初始待评状态已就绪（已预置 ${s.faculty_count} 位在岗师资名册）：</strong>当前暂无评分记录；规培学员扫码提交表A（50%）、教管小组成员分工录入复核表B（50%）后，系统将自动计算加权总分与动态排名。</span>
        </div>
      ` : ''}
      <div class="kpi-grid">
        <div class="kpi-box">
          <div class="kpi-label">在岗动态师资</div>
          <div class="kpi-value">${s.faculty_count} <span style="font-size:13px;font-weight:400;">位</span></div>
          <div class="kpi-meta">含吴昭君、李俊杰（有效表A ${s.valid_resident_eval_total} 份）</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">年度加权总均分</div>
          <div class="kpi-value" style="color:var(--primary);">${s.ranked_count ? s.avg_weighted_total.toFixed(1) : '待评价'}</div>
          <div class="kpi-meta">${s.ranked_count ? `学员${s.avg_resident} · 教管${s.avg_mgmt}` : '暂无已齐备核心维度的师资'}</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">优秀名额（ROUNDUP 20%）</div>
          <div class="kpi-value" style="color:var(--success);">${s.excellent_count} / ${s.excellent_cap}</div>
          <div class="kpi-meta">须总分≥90 且 学员≥85 且 份数≥3</div>
        </div>
        <div class="kpi-box">
          <div class="kpi-label">科室学员中位数 / 数据不足</div>
          <div class="kpi-value" style="color:var(--teal);">${s.dept_resident_median ?? '-'} <span style="font-size:13px;color:var(--warning);">/ ${s.data_insufficient_count}人</span></div>
          <div class="kpi-meta">少于3份按中位数替代且不得评优</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">麻醉专业基地住培师资年度评价汇总表（${esc(s.cycle_name)}）</h2>
            <p class="card-sub">公式：年度加权总分 = 50%×学员评价(表A) + 50%×教管评价(表B)；一票否决直接判不合格。</p>
          </div>
          <div class="btn-group">
            ${freezeBtn}
            <a class="btn btn-sm btn-secondary" href="/api/export/leaderboard.csv?cycle_id=${state.cycleId}&mode=full&token=${tokenQ}">导出年度汇总CSV</a>
            <a class="btn btn-sm btn-secondary" href="/api/export/leaderboard.csv?cycle_id=${state.cycleId}&mode=honor_roll&token=${tokenQ}">导出科内评优公示CSV</a>
            <a class="btn btn-sm btn-secondary" href="/api/export/leaderboard.csv?cycle_id=${state.cycleId}&mode=anonymized&token=${tokenQ}">导出完全脱敏CSV</a>
          </div>
        </div>

        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px;">
          <input id="dash-search" type="text" placeholder="🔍 按工号或姓名快速筛选..." aria-label="按工号或姓名筛选" style="flex:1;min-width:180px;max-width:280px;min-height:38px;padding:6px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px;" />
          <select id="dash-grade-filter" aria-label="按评价等级筛选" style="min-height:38px;padding:6px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px;background:#fff;cursor:pointer;">
            <option value="">全部等级 (${rows.length})</option>
            <option value="优秀">优秀</option>
            <option value="良好">良好</option>
            <option value="合格">合格</option>
            <option value="不合格">不合格</option>
            <option value="待评">待评</option>
          </select>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>排名</th>
                <th class="col-faculty">工号 姓名 / 职称</th>
                <th class="num">在岗</th>
                <th class="num">有效份数</th>
                <th class="num">学员评价(50%)</th>
                <th class="num">教管(50%)</th>
                <th class="num">加权总分</th>
                <th>等级与处理建议</th>
                <th>操作与提示</th>
              </tr>
            </thead>
            <tbody id="dash-tbody">
              ${rows.map(r => {
                const f1 = v => v === null || v === undefined ? '-' : Number(v).toFixed(1);
                const printUrl = `/api/reports/personal/${r.faculty_id}/print?cycle_id=${state.cycleId}&token=${tokenQ}`;
                const allNotes = [...r.notes, ...r.warnings].slice(0, 2).join(' · ') || '正常';
                const tcDisp = r.table_c.score !== null
                  ? r.table_c.score.toFixed(1)
                  : (r.table_c.review_status === 'missing'
                      ? '<span class="pill pill-muted">待录入</span>'
                      : (r.table_c.review_status === 'rejected'
                          ? '<span class="pill pill-danger">已退回</span>'
                          : '<span class="pill pill-warning">待复核</span>'));
                return `
                  <tr data-search="${esc((r.emp_code + ' ' + r.name + ' ' + r.title).toLowerCase())}" data-grade="${esc(r.grade)}">
                    <td class="num"><strong>${r.rank ?? '-'}</strong></td>
                    <td class="col-faculty">
                      <div style="white-space:nowrap;"><span class="num" style="color:var(--primary);font-weight:700;">${esc(r.emp_code)}</span> <strong>${esc(r.name)}</strong></div>
                      <div style="font-size:12px;color:var(--muted);">${esc(r.title)} · ${esc(r.role_label)}</div>
                    </td>
                    <td class="num">${r.active_months}月</td>
                    <td class="num">${r.table_a.valid_count}${r.table_a.data_insufficient ? ' <span class="pill pill-warning">不足</span>' : ''}</td>
                    <td class="num">${f1(r.table_a.effective_score)}</td>
                    <td class="num">${tcDisp}</td>
                    <td class="num"><strong style="color:var(--navy);font-size:14px;">${f1(r.weighted_total)}</strong></td>
                    <td style="white-space:nowrap;">${gradePill(r.grade)} <span style="font-size:12px;color:var(--muted);margin-left:4px;">${esc(r.action_suggestion)}</span></td>
                    <td>
                      <div style="font-size:12px;color:var(--muted);margin-bottom:4px;">${esc(allNotes)}</div>
                      <a class="btn btn-sm btn-secondary" target="_blank" href="${printUrl}">个人报告</a>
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
              <h3 class="card-title">结果分析 · 教师年度加权总分对比（对齐 Sheet 2 柱状图）</h3>
              <p class="card-sub">绿线 90 分（优秀线）· 红线 70 分（合格线）；点击汇总表姓名可查个人诊断</p>
            </div>
          </div>
          ${window.EvalCharts.renderTotalBarChartSvg(rows)}
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">结果分析 · 评价等级分布（对齐 Sheet 2 饼图）</h3>
              <p class="card-sub">优秀上限 ROUNDUP(N×20%) = ${s.excellent_cap} 名；一票否决直接计入不合格</p>
            </div>
          </div>
          ${window.EvalCharts.renderGradePieSvg(gradeDist)}
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">结果分析 · 评价等级分布</h3>
              <p class="card-sub">对齐《结果分析》工作表，实时监控等级占比</p>
            </div>
          </div>
          <div class="table-wrap" style="margin-bottom:14px;">
            <table style="min-width:340px;">
              <thead><tr><th>评价等级</th><th class="num">人数</th><th class="num">占比</th></tr></thead>
              <tbody>
                ${gradeDist.map(g => `
                  <tr>
                    <td>${gradePill(g.grade)}</td>
                    <td class="num"><strong>${g.count}</strong></td>
                    <td class="num">${(g.ratio * 100).toFixed(1)}%</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">结果分析 · 10 项核心维度均分（对齐 Sheet 2）</h3>
              <p class="card-sub">表A 学员评价 4 维均分（各25分）+ 表B 教管评分 6 维均分（合计100分）</p>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:9px;margin-bottom:16px;">
            ${dimAvgs.map(d => {
              const pct = d.max ? Math.min(100, (d.avg / d.max) * 100) : 0;
              return `
                <div>
                  <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px;">
                    <span>${esc(d.label)}</span>
                    <span class="num"><strong>${d.avg.toFixed(1)}</strong> / ${d.max} (${pct.toFixed(0)}%)</span>
                  </div>
                  <div class="bar-track"><div class="bar-fill" style="width:${pct.toFixed(1)}%;background:${d.label.startsWith('学员') ? 'var(--primary)' : 'var(--teal)'};"></div></div>
                </div>
              `;
            }).join('')}
          </div>
          <div style="padding-top:10px;border-top:1px solid var(--border-soft);font-size:12px;color:var(--muted);line-height:1.8;">
            <strong style="color:var(--navy);">⚙️ 参数设置基准（对齐 Sheet 6）：</strong>
            学员 50% · 教管 50% ｜ 优秀 ≥90（且学员≥85、n≥3、上限 20% 即 ${s.excellent_cap} 名）｜ 良好 ≥80 ｜ 合格 ≥70 ｜ 不合格 &lt;70 或一票否决
          </div>
        </div>
      </div>
    `;

    const sInp = document.getElementById('dash-search');
    const gSel = document.getElementById('dash-grade-filter');
    const applyDashFilter = () => {
      const q = (sInp ? sInp.value : '').trim().toLowerCase();
      const g = gSel ? gSel.value : '';
      document.querySelectorAll('#dash-tbody tr').forEach(tr => {
        const hitQ = !q || (tr.dataset.search || '').includes(q);
        const hitG = !g || (tr.dataset.grade || '').startsWith(g);
        tr.style.display = (hitQ && hitG) ? '' : 'none';
      });
    };
    if (sInp) sInp.addEventListener('input', applyDashFilter);
    if (gSel) gSel.addEventListener('change', applyDashFilter);

    const importForm = document.getElementById('resident-import');
    if (importForm) {
      importForm.onsubmit = async (e) => {
        e.preventDefault();
        let students;
        try { students = JSON.parse(document.getElementById('resident-import-json').value); }
        catch (_) { toast('名册 JSON 无法解析', 'err'); return; }
        try {
          const res = await request('/api/resident/roster-import', { method: 'POST', json: { students, rotate: false } });
          toast(res.message || '学员名册已导入');
          await renderDashboard(root, state);
        } catch (_) {}
      };
    }
    const fBtn = document.getElementById('btn-toggle-freeze');
    if (fBtn) {
      fBtn.onclick = async () => {
        try {
          const toFreeze = s.cycle_status !== 'frozen';
          await request(`/api/cycles/${state.cycleId}/freeze?freeze=${toFreeze}`, { method: 'POST' });
          toast(toFreeze ? '年度考核账期已冻结归档' : '已解除账期冻结');
          await window.EvalApp.refresh();
        } catch (_) {}
      };
    }
  }

  async function renderRosterView(root, state) {
    const res = await request('/api/roster?include_inactive=true');
    const roster = res.roster;
    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">动态师资名册管理（当前在岗 ${roster.filter(r => r.status === 'active').length} 位）</h2>
            <p class="card-sub">预置 16 位在岗带教师资（含吴昭君、李俊杰），支持新增、停用、修改在岗月数与教管小组身份。</p>
          </div>
        </div>
        <form id="form-add-faculty" class="form-grid" style="margin-bottom:14px;">
          <div class="field"><label>工号 *</label><input name="emp_code" type="text" placeholder="如 2023001" required /></div>
          <div class="field"><label>姓名 *</label><input name="name" type="text" placeholder="师资姓名" required /></div>
          <div class="field"><label>职称</label><input name="title" type="text" value="主治医师" /></div>
          <div class="field"><label>带教年限</label><input name="teach_years" type="number" min="0" max="50" value="5" /></div>
          <div class="field"><label>岗位角色</label><input name="role_label" type="text" value="带教老师" /></div>
          <div class="field">
            <label>系统角色</label>
            <select name="system_role">
              <option value="teacher">带教老师个人端</option>
              <option value="supervisor">督导专家/同行</option>
              <option value="secretary">教学秘书</option>
              <option value="director">基地主任/复核员</option>
            </select>
          </div>
          <div class="field"><label>在岗月数 (0-12)</label><input name="active_months" type="number" min="0" max="12" value="12" /></div>
          <div class="field" style="justify-content:flex-end;">
            <div class="check-row"><label><input type="checkbox" name="is_teaching_group" /> 教管小组成员</label></div>
          </div>
          <div class="field" style="justify-content:flex-end;">
            <button type="submit" class="btn btn-primary">+ 新增在岗师资</button>
          </div>
        </form>
        <div class="table-wrap">
          <table>
            <thead><tr><th>工号 姓名</th><th>职称 / 权限</th><th>教管组</th><th class="num">在岗月</th><th>状态</th><th>操作</th></tr></thead>
            <tbody>
              ${roster.map(r => `
                <tr>
                  <td><span class="num" style="color:var(--primary);font-weight:700;">${esc(r.emp_code)}</span> <strong>${esc(r.name)}</strong></td>
                  <td>${esc(r.title)} · ${esc(r.role_label)}</td>
                  <td>${r.emp_code === '2006022' ? '<span class="pill pill-warning">教学主任</span>' : (r.is_teaching_group ? '<span class="pill pill-warning">教管(全权限·回避锁)</span>' : '<span class="pill pill-muted">普通师资</span>')}</td>
                  <td class="num">${r.active_months}</td>
                  <td><span class="pill ${r.status === 'active' ? 'pill-success' : 'pill-muted'}">${r.status === 'active' ? '在岗' : '停用'}</span></td>
                  <td>
                    <div class="btn-group">
                      <button class="btn btn-sm btn-secondary" data-edit-code="${r.id}" data-cur="${esc(r.emp_code)}">改工号</button>
                      <button class="btn btn-sm btn-secondary" data-edit-months="${r.id}" data-cur="${r.active_months}">改在岗月</button>
                      <button class="btn btn-sm btn-secondary" data-reset-pw="${r.id}" data-name="${esc(r.name)}">重置密码</button>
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
      try {
        await request('/api/roster', {
          method: 'POST',
          json: {
            emp_code: fd.get('emp_code'), name: fd.get('name'), title: fd.get('title'),
            teach_years: Number(fd.get('teach_years')), role_label: fd.get('role_label'),
            system_role: fd.get('system_role'), active_months: Number(fd.get('active_months')),
            is_teaching_group: fd.get('is_teaching_group') === 'on',
          },
        });
        toast('已新增师资（初始登录密码 88888888）');
        renderRosterView(root, state);
      } catch (_) {}
    };
    root.querySelectorAll('[data-toggle-status]').forEach(btn => {
      btn.onclick = async () => {
        try {
          await request(`/api/roster/${btn.dataset.toggleStatus}`, { method: 'PUT', json: { status: btn.dataset.next } });
          toast('状态已更新');
          renderRosterView(root, state);
        } catch (_) {}
      };
    });
    root.querySelectorAll('[data-edit-code]').forEach(btn => {
      btn.onclick = async () => {
        const val = prompt('请输入新的工号（用于账号登录）：', btn.dataset.cur);
        if (!val || !val.trim()) return;
        try {
          await request(`/api/roster/${btn.dataset.editCode}`, { method: 'PUT', json: { emp_code: val.trim() } });
          toast(`工号已更新为 ${val.trim()}`);
          renderRosterView(root, state);
        } catch (_) {}
      };
    });
    root.querySelectorAll('[data-edit-months]').forEach(btn => {
      btn.onclick = async () => {
        const val = prompt('请输入年度在岗月数（0-12）：', btn.dataset.cur);
        if (val === null) return;
        try {
          await request(`/api/roster/${btn.dataset.editMonths}`, { method: 'PUT', json: { active_months: Number(val) } });
          toast('在岗月数已更新');
          renderRosterView(root, state);
        } catch (_) {}
      };
    });
    root.querySelectorAll('[data-reset-pw]').forEach(btn => {
      btn.onclick = async () => {
        if (!confirm(`确认将「${btn.dataset.name}」的登录密码重置为初始密码 88888888？`)) return;
        try {
          await request(`/api/roster/${btn.dataset.resetPw}/reset-password`, { method: 'POST' });
          toast(`已将 ${btn.dataset.name} 的密码重置为 88888888`);
        } catch (_) {}
      };
    });
  }

  async function renderImportExportView(root, state) {
    const tokenQ = encodeURIComponent(getToken());
    const logsRes = await request('/api/audit-logs?limit=20');
    const isFullAdmin = ['director', 'secretary'].includes(state.actor.system_role);

    root.innerHTML = `
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Excel / CSV / JSON 批量导入（对齐表 A / 表 B / 表 C）</h2>
              <p class="card-sub">直接解析《麻醉基地师资年度评价汇总计算表》同结构 Excel(.xlsx)/CSV，强制校验匿名编号与 PII 隔离。</p>
            </div>
          </div>
          <form id="form-upload">
            <div class="form-grid">
              <div class="field">
                <label>导入目标表</label>
                <select name="import_type" required>
                  <option value="table_a">表A · 学员评价明细（权重 50%）</option>
                  <option value="table_c">表B · 教管年度考核评分（权重 50%）</option>
                  <option value="activities">辅助 · 钉钉教学活动台账(月度津贴)</option>
                </select>
              </div>
              <div class="field"><label>选择文件（.xlsx / .csv / .json）</label><input type="file" name="file" accept=".csv,.xlsx,.json" required /></div>
            </div>
            <div style="margin-top:12px;"><button type="submit" class="btn btn-primary">上传并校验导入</button></div>
          </form>
          <div id="import-result" style="margin-top:10px;"></div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">标准化归档与脱敏导出</h2>
              <p class="card-sub">支持年度汇总完整版、科内评优公示名单、完全脱敏归档版、月度津贴对照表及 AKB 脱敏 Markdown。</p>
            </div>
          </div>
          <div class="btn-group" style="flex-direction:column;align-items:stretch;">
            <a class="btn btn-primary" href="/api/export/leaderboard.csv?cycle_id=${state.cycleId}&mode=full&token=${tokenQ}">📊 下载年度汇总完整版 CSV</a>
            <a class="btn btn-secondary" href="/api/export/leaderboard.csv?cycle_id=${state.cycleId}&mode=honor_roll&token=${tokenQ}">🏅 下载科内评优公示名单 CSV（仅优秀/良好姓名 · 无工号与分数）</a>
            <a class="btn btn-secondary" href="/api/export/leaderboard.csv?cycle_id=${state.cycleId}&mode=anonymized&token=${tokenQ}">🛡️ 下载完全脱敏归档版 CSV（无工号姓名 · 匿名代号）</a>
            <a class="btn btn-secondary" href="/api/export/monthly-allowance.csv?cycle_id=${state.cycleId}&token=${tokenQ}">💰 下载月度教学活动津贴对照表 CSV</a>
            <a class="btn btn-secondary" href="/api/export/vault-summary.md?cycle_id=${state.cycleId}&token=${tokenQ}">📝 导出 AKB 脱敏结果分析（5字段YAML · review: pending）</a>
          </div>
          ${isFullAdmin ? `<div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border-soft);"><button id="btn-clear-demo" class="btn btn-sm btn-danger">🧹 清空演示考评流水（保留 16 位名册）</button></div>` : ''}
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
      try {
        const res = await request('/api/import/upload', { method: 'POST', body: fd });
        toast(`导入完成：成功 ${res.imported_count} 条，隔离 ${res.quarantined_count} 条`, res.quarantined_count > 0 ? 'warn' : 'ok');
        document.getElementById('import-result').innerHTML = `
          <div class="banner-info" style="margin:0;"><span>总计 ${res.total_rows} 行 · 成功 <strong>${res.imported_count}</strong> · 隔离 <strong>${res.quarantined_count}</strong></span></div>
          ${res.quarantined.length ? `<ul style="font-size:12px;color:var(--danger);margin-top:6px;">${res.quarantined.map(q => `<li>第${q.row}行：${esc(q.reason)}</li>`).join('')}</ul>` : ''}
        `;
      } catch (_) {}
    };

    const clr = document.getElementById('btn-clear-demo');
    if (clr) clr.onclick = async () => {
      if (!confirm('确认清空演示流水并保留 16 位师资名册？')) return;
      try {
        await request(`/api/cycles/${state.cycleId}/clear-demo`, { method: 'POST' });
        toast('演示流水已清空');
        await window.EvalApp.refresh();
      } catch (_) {}
    };
  }

  return { renderDashboard, renderRosterView, renderImportExportView };
})();
