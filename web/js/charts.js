/* Pure inline SVG charts (zero external libraries): Radar, Sheet 2 Weighted Total Bar Chart, Sheet 2 Grade Distribution Donut/Pie */
window.EvalCharts = (() => {
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, Number(v) || 0)); }

  function renderRadarSvg(ta, tc, tpeer, tself) {
    const cx = 180, cy = 115, r = 72;
    const angles = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];
    const labels = [
      { t: '学员评价(40%)', x: cx, y: cy - r - 12, a: 'middle' },
      { t: '教管评分(40%)', x: cx + r + 10, y: cy + 4, a: 'start' },
      { t: '同行互评(15%)', x: cx, y: cy + r + 18, a: 'middle' },
      { t: '教师自评(5%)',  x: cx - r - 10, y: cy + 4, a: 'end' },
    ];
    const poly = (arr) => arr.map((v, i) => {
      const rad = (clamp(v, 0, 100) / 100) * r;
      return `${(cx + rad * Math.cos(angles[i])).toFixed(1)},${(cy + rad * Math.sin(angles[i])).toFixed(1)}`;
    }).join(' ');

    const rings = [0.25, 0.5, 0.75, 1].map(k => {
      const pts = angles.map(a => `${(cx + r * k * Math.cos(a)).toFixed(1)},${(cy + r * k * Math.sin(a)).toFixed(1)}`).join(' ');
      return `<polygon points="${pts}" fill="none" stroke="#CBD5E1" stroke-width="1" />`;
    }).join('');
    const axes = angles.map(a =>
      `<line x1="${cx}" y1="${cy}" x2="${(cx + r * Math.cos(a)).toFixed(1)}" y2="${(cy + r * Math.sin(a)).toFixed(1)}" stroke="#CBD5E1" stroke-width="1" />`
    ).join('');
    const objPoly = `<polygon points="${poly([ta, tc, tpeer, tself])}" fill="rgba(29,78,216,0.18)" stroke="#1D4ED8" stroke-width="2.2" />`;
    const texts = labels.map(l =>
      `<text x="${l.x}" y="${l.y}" text-anchor="${l.a}" fill="#334155" font-size="12">${l.t}</text>`
    ).join('');

    return `<svg viewBox="0 0 360 230" style="width:100%;max-width:360px;height:auto;" role="img" aria-label="三方评价雷达图">
      ${rings}${axes}${objPoly}${texts}
    </svg>`;
  }

  /* Sheet 2 (IMG_3519): 教师年度加权总分柱状图 */
  function renderTotalBarChartSvg(rows) {
    const list = (rows || []).filter(r => r.weighted_total !== null && r.weighted_total !== undefined);
    if (!list.length) return '<p class="card-sub">当前处于初始待评状态：规培学员、带教老师与教管小组提交评分后，此处将自动生成加权总分对比柱状图。</p>';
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
