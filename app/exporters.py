"""Export generators: CSV archives (internal & redacted public), monthly allowances, printable PDCA HTML, and AGENTS.md-compliant de-identified Markdown."""
from __future__ import annotations

import csv
import html
import io
import sqlite3
from datetime import date, timedelta
from typing import Any

from app.scoring_engine import check_activity_four_gates


def export_leaderboard_csv(eval_data: dict[str, Any], redacted: bool = False) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    if redacted:
        writer.writerow([
            "公示序号", "师资姓名", "岗位角色", "定级结果", "优秀表彰说明", "备注",
        ])
        for idx, r in enumerate(eval_data["leaderboard"], start=1):
            grade_display = r["grade"] if r["grade"] in {"优秀", "良好"} else "已反馈本人(非公示)"
            honor = "年度优秀带教师资" if r["grade"] == "优秀" else "-"
            note = "教管交叉复核已通过" if r["is_teaching_group"] else ""
            writer.writerow([idx, r["name"], r["role_label"], grade_display, honor, note])
    else:
        writer.writerow([
            "排名", "工号", "师资姓名", "职称", "岗位角色", "在岗月数",
            "维度一_量化履职(50%)", "维度二_督导同行(35%)", "维度三_教管贡献(15%)",
            "基地客观基础分", "维度四_解锁加分(<=15)", "基地年度总分",
            "外部参考_表一学员均分(权重0%)", "定级", "次年绩点", "高分复议保护",
            "月度教学津贴累计(元)", "治理与审计说明",
        ])
        for r in eval_data["leaderboard"]:
            ext_s = "" if r["external_table1"]["score"] is None else f"{r['external_table1']['score']:.1f}"
            writer.writerow([
                r["rank"] if r["rank"] is not None else "-",
                r["emp_code"],
                r["name"],
                r["title"],
                r["role_label"],
                r["active_months"],
                f"{r['dim1']['score']:.2f}",
                f"{r['dim2']['score']:.2f}",
                f"{r['dim3']['score']:.2f}",
                f"{r['base_score']:.2f}",
                f"{r['dim4']['unlocked_points']:.2f}",
                f"{r['total_score']:.2f}",
                ext_s,
                r["grade"],
                f"{r['gpa']:.1f}",
                "是" if r["gpa_review_protected"] else "否",
                f"{r['monthly_allowance_cny']:.2f}",
                "；".join(r["notes"] + r["warnings"]),
            ])
    return "\ufeff" + buf.getvalue()


def export_monthly_allowance_csv(conn: sqlite3.Connection, cycle_id: int) -> str:
    rows = conn.execute(
        """
        SELECT a.*, f.emp_code, f.name
        FROM dim1_activities a
        JOIN faculty_roster f ON f.id = a.faculty_id
        WHERE a.cycle_id = ?
        ORDER BY a.month_key ASC, f.emp_code ASC, a.activity_date ASC
        """,
        (cycle_id,),
    ).fetchall()
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "月份", "工号", "师资姓名", "日期", "活动类型", "主题",
        "4重电子门禁", "未通过原因", "月度教学津贴(元)",
    ])
    for r in rows:
        d = dict(r)
        passed, failed = check_activity_four_gates(d)
        writer.writerow([
            d["month_key"],
            d["emp_code"],
            d["name"],
            d["activity_date"],
            d["activity_type"],
            d["topic"],
            "通过" if passed else "未通过(无绩点与津贴)",
            "；".join(failed),
            f"{float(d['allowance_cny']):.2f}" if passed else "0.00",
        ])
    return "\ufeff" + buf.getvalue()


def _build_inline_radar_svg(d1: float, d2: float, d3: float, d4_pct: float, self_mirror: dict[str, Any] | None) -> str:
    import math

    cx, cy, radius = 180, 115, 72
    angles = [-math.pi / 2, 0.0, math.pi / 2, math.pi]
    labels = [
        ("量化履职(50%)", cx, cy - radius - 12, "middle"),
        ("督导同行(35%)", cx + radius + 10, cy + 4, "start"),
        ("教管贡献(15%)", cx, cy + radius + 18, "middle"),
        ("解锁加分(≤15)", cx - radius - 10, cy + 4, "end"),
    ]

    def poly(vals: list[float]) -> str:
        pts = []
        for v, ang in zip(vals, angles):
            r = max(0.0, min(100.0, v)) / 100.0 * radius
            pts.append(f"{cx + r * math.cos(ang):.1f},{cy + r * math.sin(ang):.1f}")
        return " ".join(pts)

    rings = ""
    for k in (0.25, 0.5, 0.75, 1.0):
        pts = " ".join(
            f"{cx + radius * k * math.cos(a):.1f},{cy + radius * k * math.sin(a):.1f}"
            for a in angles
        )
        rings += f'<polygon points="{pts}" fill="none" stroke="#CBD5E1" stroke-width="1" />'

    axes = "".join(
        f'<line x1="{cx}" y1="{cy}" x2="{cx + radius * math.cos(a):.1f}" y2="{cy + radius * math.sin(a):.1f}" stroke="#CBD5E1" stroke-width="1" />'
        for a in angles
    )
    self_poly = ""
    if self_mirror:
        svals = [self_mirror["self_dim1"], self_mirror["self_dim2"], self_mirror["self_dim3"], d4_pct]
        self_poly = f'<polygon points="{poly(svals)}" fill="none" stroke="#D97706" stroke-width="1.8" stroke-dasharray="5 3" />'

    obj_poly = f'<polygon points="{poly([d1, d2, d3, d4_pct])}" fill="rgba(29,78,216,0.18)" stroke="#1D4ED8" stroke-width="2.2" />'
    lbl_svg = "".join(
        f'<text x="{x}" y="{y}" text-anchor="{anc}" fill="#334155" font-size="11">{txt}</text>'
        for txt, x, y, anc in labels
    )
    return f'<svg viewBox="0 0 360 230" width="360" height="230" xmlns="http://www.w3.org/2000/svg">{rings}{axes}{self_poly}{obj_poly}{lbl_svg}</svg>'


def export_personal_pdca_html(
    eval_data: dict[str, Any],
    faculty_row: dict[str, Any],
    supervision_comments: list[dict[str, Any]],
) -> str:
    s = eval_data["summary"]
    r = faculty_row
    esc = html.escape
    d4_pct = (r["dim4"]["unlocked_points"] / 15.0) * 100.0
    radar = _build_inline_radar_svg(
        r["dim1"]["score"], r["dim2"]["score"], r["dim3"]["score"], d4_pct, r["dim2"]["self_mirror"]
    )
    ext_txt = (
        f"{r['external_table1']['score']:.1f} 分（样本 n={r['external_table1']['sample_n']}，仅作外部对照，权重 0% 不计入基地总分）"
        if r["external_table1"]["score"] is not None
        else "暂未导入（外部参考，权重 0%）"
    )
    comments_html = "".join(
        f"<li><strong>[{esc(c['quarter'])} · {'改善性辅导(不扣分)' if c['is_remedial_followup'] else '标准化基线督导'}]</strong> {esc(c['comments'])}</li>"
        for c in supervision_comments
    ) or "<li>本周期暂无督导文字反馈记录。</li>"

    warnings_html = "".join(
        f"<li>{esc(w)}</li>" for w in r["warnings"]
    ) or "<li>各项临床与教学门禁均正常达标，无预警事项。</li>"

    blind_spot_html = ""
    sm = r["dim2"]["self_mirror"]
    if sm:
        blind_spot_html = (
            f"<p><strong>自评 0% 盲区对照（{esc(sm['quarter'])}）</strong>："
            f"自评维度二 {sm['self_dim2']:.1f} 分 vs 客观校准 {r['dim2']['score']:.1f} 分（差值 {sm['gap_dim2']:+.1f} 分"
            f"{'，建议重点关注认知落差' if sm['blind_spot_alert'] else '，自我认知基本一致'}）。</p>"
        )

    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>师资教学质量诊断报告 — {esc(r['name'])} ({esc(s['cycle_name'])})</title>
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; color: #152033; background: #F5F7FA; margin: 0; padding: 24px; line-height: 1.6; }}
    .sheet {{ max-width: 820px; margin: 0 auto; background: #fff; border: 1px solid #CBD5E1; border-radius: 12px; padding: 28px 32px; }}
    .hdr {{ display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #142640; padding-bottom: 14px; margin-bottom: 18px; }}
    .hdr h1 {{ margin: 0; font-size: 20px; color: #142640; }}
    .meta {{ font-size: 13px; color: #475569; margin-top: 4px; }}
    .kpi {{ text-align: right; }}
    .kpi .score {{ font-size: 28px; font-weight: 700; color: #1D4ED8; }}
    .badge {{ display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #ECFDF5; color: #155E3B; border: 1px solid #A7F3D0; }}
    .grid {{ display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 20px; align-items: center; }}
    table {{ width: 100%; border-collapse: collapse; font-size: 13px; margin: 12px 0; }}
    th, td {{ border: 1px solid #E2E8F0; padding: 8px 10px; text-align: left; }}
    th {{ background: #F8FAFC; color: #334155; }}
    h2 {{ font-size: 15px; color: #142640; border-left: 4px solid #1D4ED8; padding-left: 8px; margin-top: 20px; }}
    .box {{ background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 12px 14px; font-size: 13px; }}
    .print-btn {{ background: #1D4ED8; color: #fff; border: none; padding: 8px 16px; border-radius: 6px; cursor: pointer; font-size: 13px; }}
    @media print {{ body {{ background: #fff; padding: 0; }} .sheet {{ border: none; padding: 0; }} .no-print {{ display: none; }} }}
  </style>
</head>
<body>
  <div class="sheet">
    <div class="hdr">
      <div>
        <h1>温州市中心医院麻醉专业基地 — 师资教学质量诊断报告（PDCA）</h1>
        <div class="meta">考核周期：{esc(s['cycle_name'])}（{esc(s['quarter_filter'])}） | 师资：{esc(r['name'])}（{esc(r['emp_code'])} · {esc(r['role_label'])}） | 在岗：{r['active_months']} 个月</div>
      </div>
      <div class="kpi">
        <div class="score">{r['total_score']:.1f} <span style="font-size:13px;color:#64748B;">/ 115</span></div>
        <span class="badge">{esc(r['grade'])} · 次年绩点 {r['gpa']:.1f}</span>
        <div class="no-print" style="margin-top:8px;"><button class="print-btn" onclick="window.print()">打印 / 导出 PDF</button></div>
      </div>
    </div>

    <div class="grid">
      <table>
        <thead><tr><th>评价维度</th><th>权重/上限</th><th>维度分</th><th>折算分</th></tr></thead>
        <tbody>
          <tr><td>维度一：量化履职（基准达标封顶）</td><td>50%</td><td>{r['dim1']['score']:.1f}</td><td>{r['dim1']['weighted']:.2f}</td></tr>
          <tr><td>维度二：同行与督导质量（Z-score校准）</td><td>35%</td><td>{r['dim2']['score']:.1f}</td><td>{r['dim2']['weighted']:.2f}</td></tr>
          <tr><td>维度三：教管贡献（全员任务池）</td><td>15%</td><td>{r['dim3']['score']:.1f}</td><td>{r['dim3']['weighted']:.2f}</td></tr>
          <tr><td>维度四：封顶加分（需D1、D2均≥75解锁）</td><td>≤15分</td><td>{r['dim4']['raw_bonus_capped']:.1f}</td><td>+{r['dim4']['unlocked_points']:.2f}</td></tr>
          <tr><th colspan="3">基地客观年度总分（不含学员表一）</th><th>{r['total_score']:.2f}</th></tr>
        </tbody>
      </table>
      <div style="text-align:center;">
        {radar}
        <div style="font-size:12px;color:#64748B;">蓝实线 = 客观得分 · 橙虚线 = 自评 0% 对照</div>
      </div>
    </div>

    <h2>1. 客观台账与月度津贴衔接</h2>
    <div class="box">
      <p>有效主持教学活动：<strong>{r['dim1']['activity_count']} / {r['dim1']['activity_target']} 次</strong>（含教学查房：{'是' if r['dim1']['has_ward_round'] else '否'}；超额 {r['dim1']['excess_activities']} 次仅转入月度津贴核算，年度累计教学津贴 <strong>¥{r['monthly_allowance_cny']:.0f}</strong>）。</p>
      <p>出科审核及时率：<strong>{'N=0 豁免分母' if r['dim1']['audit_exempt'] else f"{r['dim1']['audit_rate']:.1f}%"}</strong> | 电子台账完整率：<strong>{r['dim1']['ledger_sub']:.1f}%</strong> | 会议准时率：<strong>{r['dim1']['meeting_sub']:.1f}%</strong>（急诊/排班豁免 {r['dim1']['meeting_excused']} 次）。</p>
      <p>外部参考（学员表一/小程序）：{esc(ext_txt)}</p>
    </div>

    <h2>2. 督导反馈与自评盲区（PDCA 持续改进）</h2>
    <div class="box">
      {blind_spot_html}
      <ul>{comments_html}</ul>
    </div>

    <h2>3. 风险预警与下阶段改进建议</h2>
    <div class="box">
      <ul>{warnings_html}</ul>
    </div>
  </div>
</body>
</html>"""


def export_vault_markdown(eval_data: dict[str, Any]) -> str:
    """Export strictly de-identified summary Markdown conforming to AGENTS.md v2.1.1 5-field YAML."""
    s = eval_data["summary"]
    today = date.today().isoformat()
    next_rev = (date.today() + timedelta(days=90)).isoformat()

    grade_dist: dict[str, int] = {"优秀": 0, "良好": 0, "合格": 0, "合格(非完整周期)": 0, "不合格": 0}
    for r in eval_data["leaderboard"]:
        grade_dist[r["grade"]] = grade_dist.get(r["grade"], 0) + 1

    d1_avg = round(sum(r["dim1"]["score"] for r in eval_data["leaderboard"]) / max(1, s["faculty_count"]), 2)
    d2_avg = round(sum(r["dim2"]["score"] for r in eval_data["leaderboard"]) / max(1, s["faculty_count"]), 2)
    d3_avg = round(sum(r["dim3"]["score"] for r in eval_data["leaderboard"]) / max(1, s["faculty_count"]), 2)

    low_var_raters = [
        d for d in eval_data["zscore_diagnostics"]["supervision_raters"] + eval_data["zscore_diagnostics"]["peer_raters"]
        if d["low_variance_flag"]
    ]
    z_active_raters = [
        d for d in eval_data["zscore_diagnostics"]["supervision_raters"] + eval_data["zscore_diagnostics"]["peer_raters"]
        if d["z_active"]
    ]
    zero_tasks = eval_data["balanced_dispatch"]["zero_task_faculty"]

    lines = [
        "---",
        "stage: output",
        "review: pending",
        f'source: "[[麻醉师资评价方案.docx]] & 麻醉规培师资客观评价系统 ({s["cycle_name"]} 脱敏统计导出)"',
        f'updated: "{today}"',
        f'next_review: "{next_rev}"',
        "tags:",
        "  - 规培/师资管理",
        "  - 质量分析/PDCA",
        "---",
        "",
        f"# {s['cycle_name']} 麻醉专业基地师资客观评价质量分析报告（脱敏归档版）",
        "",
        "> **治理与隐私声明**：本报告由麻醉规培师资客观评价系统自动导出，已严格剥离个人明细得分、工号、手机号及任何患者 PII；当前状态为 `review: pending`，须经麻醉专业基地教学工作小组审阅确认。学员表一评价作为外部参考（权重 0%），不纳入基地客观评价计分。",
        "",
        "## 1. 考核口径与参与概况",
        "",
        f"- **统计周期**：{s['cycle_name']}（范围：`{s['quarter_filter']}`，账期状态：`{s['cycle_status']}`）",
        f"- **在岗参与师资**：{s['faculty_count']} 位（进入年度完整排名 {s['ranked_count']} 位，非完整周期/特殊状态 {s['faculty_count'] - s['ranked_count']} 位）",
        "- **评价架构**：维度一量化履职（50%，基准达标封顶 + 4重电子门禁）+ 维度二同行与督导质量（35%，附件8/4.1.2 督导 60% + 同行 BARS 40% + Z-score 校准）+ 维度三教管贡献（15%，全员开放任务池 + 利益回避交叉复核）+ 维度四封顶加分（≤15 分，需 D1/D2 ≥ 75 解锁）",
        "",
        "## 2. 基地整体统计指标（脱敏聚合）",
        "",
        "| 指标项 | 统计值 | 说明 |",
        "| :--- | :--- | :--- |",
        f"| 完整周期平均总分 | **{s['avg_total_score']:.2f}** / 115 | 不含学员表一外部参考分 |",
        f"| 维度一（量化履职）均分 | {d1_avg:.2f} / 100 | 基准达标封顶，超额转月度津贴 |",
        f"| 维度二（同行与督导）均分 | {d2_avg:.2f} / 100 | 已激活 Z-score 评委 {len(z_active_raters)} 人次 |",
        f"| 维度三（教管贡献）均分 | {d3_avg:.2f} / 100 | 全员平均公共任务 {eval_data['balanced_dispatch']['avg_approved_tasks']:.2f} 次 |",
        f"| 优秀人数 / 上限 | {s['excellent_count']} / {s['excellent_cap']} | 严格遵守 ≤25% 比例控制 |",
        f"| 末三位 ≥85 分复议保护 | {s['gpa_protected_count']} 位 | 防止团队高水准下机械惩罚 |",
        f"| 红线一票否决事件 | {s['red_veto_count']} 例 | 须教学主任+基地主任+科教科双线举证 |",
        "",
        "## 3. 四档定级分布",
        "",
        f"- **优秀**：{grade_dist['优秀']} 人",
        f"- **良好**：{grade_dist['良好']} 人",
        f"- **合格**：{grade_dist['合格']} 人（另非完整周期在岗 <6 个月保底合格：{grade_dist['合格(非完整周期)']} 人）",
        f"- **不合格**：{grade_dist['不合格']} 人",
        "",
        "## 4. PDCA 质控发现与下季度改进动作",
        "",
        f"1. **评分者区分度监测**：当前检测到低区分度（全同分 `σ=0`）评分者 **{len(low_var_raters)}** 人次；系统已自动退回原始分并标记提醒，建议在教学小组会上复训 BARS 锚定口径。",
        f"2. **公共任务均衡派单**：当前尚有 **{len(zero_tasks)}** 位非教管师资未分配到公共教学任务，下季度排班应优先向其开放考官/督导/命题工单。",
        "3. **改善性督导闭环**：已将薄弱环节跟踪复查与绩效扣分物理脱钩，持续通过季度个人 PDCA 报告追踪改进成效。",
        "",
    ]
    return "\n".join(lines)
