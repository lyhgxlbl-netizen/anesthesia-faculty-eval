/* Pure inline SVG charts (zero external libraries): Radar, Sheet 2 Weighted Total Bar Chart, Sheet 2 Grade Distribution Donut/Pie */
window.EvalCharts = (() => {
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, Number(v) || 0)); }

  function renderRadarSvg(ta, tc) {
    const items = [
      { label: '学员评价(50%)', value: ta, color: '#2563EB' },
      { label: '教管评价(50%)', value: tc, color: '#0F766E' },
    ];
    const bars = items.map((it, i) => {
      const y = 28 + i * 72;
      const v = clamp(it.value, 0, 100);
      const w = (v / 100) * 220;
      const shown = it.value == null || it.value === '' ? '-' : Number(it.value).toFixed(1);
      return `<text x="16" y="${y}" fill="#334155" font-size="13">${it.label}</text>`
        + `<rect x="16" y="${y + 8}" width="220" height="14" rx="7" fill="#E2E8F0"/>`
        + `<rect x="16" y="${y + 8}" width="${w.toFixed(1)}" height="14" rx="7" fill="${it.color}"/>`
        + `<text x="246" y="${y + 20}" fill="#142640" font-size="13" font-weight="700">${shown}</text>`;
    }).join('');
    return `<svg viewBox="0 0 320 170" style="width:100%;max-width:360px;height:auto;" role="img" aria-label="学员与教管评价对比">${bars}</svg>`;
  }

  /* Sheet 2 (IMG_3519): 教师年度加权总分柱状图 */
  function renderTotalBarChartSvg(rows) {
    const list = (rows || []).filter(r => r.weighted_total !== null && r.weighted_total !== undefined);
    if (!list.length) return '<p class="card-sub">当前处于初始待评状态：规培学员提交表A、教管完成已复核表C后，此处将自动生成加权总分对比柱状图。</p>';
    const W = 680, H = 240, padL = 38, padR = 14, padT = 22, padB = 48;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const minY = 50, maxY = 100;
    const yOf = v => padT + plotH - ((clamp(v, minY, maxY) - minY) / (maxY - minY)) * plotH;

    const grid = [50, 60, 70, 80, 90, 100].map(g => {
      const y = yOf(g).toFixed(1);
      const stroke = g === 90 ? '#86EFAC' : g === 70 ? '#FCA5A5' : '#E2E8F0';
      const dash = (g === 90 || g === 70) ? 'stroke-dasharray="4,3"' : '';
      return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${stroke}" stroke-width="1" ${dash}/>`
           + `<text x="${padL - 6}" y="${+y + 3}" text-anchor="end" fill="#64748B" font-size="10">${g}</text>`;
    }).join('');

    const slot = plotW / list.length;
    const bw = Math.min(26, Math.max(12, slot * 0.58));
    const bars = list.map((r, i) => {
      const v = Number(r.weighted_total);
      const x = padL + i * slot + (slot - bw) / 2;
      const y = yOf(v);
      const h = Math.max(2, padT + plotH - y);
      const color = r.grade === '优秀' ? '#15803D' : r.grade === '良好' ? '#2563EB' : r.grade === '不合格' ? '#DC2626' : '#D97706';
      const cx = (x + bw / 2).toFixed(1);
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${color}" />`
           + `<text x="${cx}" y="${(y - 4).toFixed(1)}" text-anchor="middle" fill="#334155" font-size="9.5" font-weight="600">${v.toFixed(1)}</text>`
           + `<text x="${cx}" y="${(H - padB + 14).toFixed(1)}" text-anchor="middle" fill="#334155" font-size="10">${EvalAPI.esc(r.name)}</text>`;
    }).join('');

    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;" role="img" aria-label="教师年度加权总分柱状图">
      ${grid}${bars}
    </svg>`;
  }

  /* Sheet 2 (IMG_3519): 评价等级分布饼图 */
  function renderGradePieSvg(gradeDist) {
    const colors = { '优秀': '#15803D', '良好': '#2563EB', '合格': '#D97706', '不合格': '#DC2626' };
    const total = (gradeDist || []).reduce((s, g) => s + (g.count || 0), 0);
    if (!total) return '<p class="card-sub">当前全员均处于「待评」状态，齐备表A与表C核心维度后将自动统计等级占比。</p>';
    const cx = 92, cy = 92, r = 72;
    let acc = -Math.PI / 2;
    const slices = gradeDist.filter(g => g.count > 0).map(g => {
      const frac = g.count / total;
      const sweep = frac * Math.PI * 2;
      const x1 = cx + r * Math.cos(acc), y1 = cy + r * Math.sin(acc);
      acc += sweep;
      const x2 = cx + r * Math.cos(acc), y2 = cy + r * Math.sin(acc);
      const large = sweep > Math.PI ? 1 : 0;
      const col = colors[g.grade] || '#64748B';
      if (frac >= 0.999) {
        return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${col}" />`;
      }
      return `<path d="M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z" fill="${col}" stroke="#fff" stroke-width="1.5" />`;
    }).join('');

    const legend = gradeDist.map((g, i) => {
      const y = 38 + i * 32;
      const pct = total ? ((g.count / total) * 100).toFixed(1) : '0.0';
      return `<rect x="192" y="${y - 10}" width="12" height="12" rx="3" fill="${colors[g.grade] || '#64748B'}" />`
           + `<text x="210" y="${y}" fill="#1E293B" font-size="12.5" font-weight="600">${EvalAPI.esc(g.grade)}：${g.count} 人（${pct}%）</text>`;
    }).join('');

    return `<svg viewBox="0 0 360 184" style="width:100%;max-width:360px;height:auto;display:block;margin:0 auto;" role="img" aria-label="评价等级分布饼图">
      ${slices}<circle cx="${cx}" cy="${cy}" r="30" fill="#fff" />
      <text x="${cx}" y="${cy - 2}" text-anchor="middle" fill="#0F172A" font-size="16" font-weight="700">${total}</text>
      <text x="${cx}" y="${cy + 13}" text-anchor="middle" fill="#64748B" font-size="10">参评师资</text>
      ${legend}
    </svg>`;
  }

  function gradePill(grade) {
    if (grade === '优秀') return '<span class="pill pill-success">优秀</span>';
    if (grade === '良好') return '<span class="pill pill-primary">良好</span>';
    if (grade === '不合格') return '<span class="pill pill-danger">不合格</span>';
    if (grade && grade.includes('非完整')) return `<span class="pill pill-muted">${EvalAPI.esc(grade)}</span>`;
    return `<span class="pill pill-warning">${EvalAPI.esc(grade || '待评')}</span>`;
  }

  return { renderRadarSvg, renderTotalBarChartSvg, renderGradePieSvg, gradePill };
})();
