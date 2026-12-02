/* Pure inline SVG charts (zero external libraries) */
window.EvalCharts = (() => {
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, Number(v) || 0)); }

  function renderRadarSvg(d1, d2, d3, d4Unlocked, selfMirror) {
    const cx = 180, cy = 115, r = 72;
    const angles = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];
    const d4Pct = (clamp(d4Unlocked, 0, 15) / 15) * 100;
    const labels = [
      { t: '量化履职(50%)', x: cx, y: cy - r - 12, a: 'middle' },
      { t: '督导同行(35%)', x: cx + r + 10, y: cy + 4, a: 'start' },
      { t: '教管贡献(15%)', x: cx, y: cy + r + 18, a: 'middle' },
      { t: '解锁加分(≤15)', x: cx - r - 10, y: cy + 4, a: 'end' },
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
    const selfPoly = selfMirror
      ? `<polygon points="${poly([selfMirror.self_dim1, selfMirror.self_dim2, selfMirror.self_dim3, d4Pct])}" fill="none" stroke="#D97706" stroke-width="1.8" stroke-dasharray="5 3" />`
      : '';
    const objPoly = `<polygon points="${poly([d1, d2, d3, d4Pct])}" fill="rgba(29,78,216,0.18)" stroke="#1D4ED8" stroke-width="2.2" />`;
    const texts = labels.map(l =>
      `<text x="${l.x}" y="${l.y}" text-anchor="${l.a}" fill="#334155" font-size="12">${l.t}</text>`
    ).join('');

    return `<svg viewBox="0 0 360 230" style="width:100%;max-width:360px;height:auto;" role="img" aria-label="四维评价雷达图">
      ${rings}${axes}${selfPoly}${objPoly}${texts}
    </svg>`;
  }

  function gradePill(grade) {
    if (grade === '优秀') return '<span class="pill pill-success">优秀</span>';
    if (grade === '良好') return '<span class="pill pill-primary">良好</span>';
    if (grade === '不合格') return '<span class="pill pill-danger">不合格</span>';
    if (grade.includes('非完整')) return `<span class="pill pill-muted">${EvalAPI.esc(grade)}</span>`;
    return `<span class="pill pill-warning">${EvalAPI.esc(grade)}</span>`;
  }

  return { renderRadarSvg, gradePill };
})();
