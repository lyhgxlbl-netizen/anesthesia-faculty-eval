"""Exporters aligned with 《麻醉基地师资年度评价汇总计算表.xlsx》 + Printable PDCA HTML + AGENTS.md Markdown."""
from __future__ import annotations

import csv
import html
import io
import math
import random
import re
import sqlite3
from datetime import date, timedelta
from typing import Any

from app.scoring_engine import check_activity_four_gates

_PLAIN_NEG_RE = re.compile(r"^-[0-9]+(\.[0-9]+)?$")


def _safe_csv_cell(v: Any) -> str:
    s = "" if v is None else str(v)
    trimmed = s.lstrip(" \t\r\n\x00\x0b\x0c")
    if (
        (s and s[0] in ("=", "+", "@", "\t", "\r", "\n"))
        or (trimmed and trimmed[0] in ("=", "+", "@"))
        or (s.startswith("-") and s != "-" and not _PLAIN_NEG_RE.match(s))
        or (trimmed.startswith("-") and trimmed != "-" and not _PLAIN_NEG_RE.match(trimmed))
    ):
        return "'" + s
    return s


def export_leaderboard_csv(
    eval_data: dict[str, Any], redacted: bool = False, mode: str | None = None
) -> str:
    effective_mode = mode or ("anonymized" if redacted else "full")
    buf = io.StringIO()
    writer = csv.writer(buf)
    if effective_mode == "honor_roll":
        writer.writerow(["公示序号", "师资姓名", "职称", "评价等级", "表彰说明"])
        tiers: dict[str, list[dict[str, Any]]] = {"优秀": [], "良好": []}
        for r in eval_data["leaderboard"]:
            if r["grade"] in tiers:
                tiers[r["grade"]].append({
                    "name": r["name"],
                    "title": r["title"],
                    "grade": r["grade"],
                    "note": "年度表彰奖励" if r["grade"] == "优秀" else "年度良好保持",
                })
        ordered = []
        for g in ("优秀", "良好"):
            random.shuffle(tiers[g])
            ordered.extend(tiers[g])
        if not ordered:
            writer.writerow(["-", "暂无已定档优秀/良好公示人选", "-", "-", "-"])
        else:
            for idx, item in enumerate(ordered, start=1):
                writer.writerow([
                    idx,
                    _safe_csv_cell(item["name"]),
                    _safe_csv_cell(item["title"]),
                    _safe_csv_cell(item["grade"]),
                    _safe_csv_cell(item["note"]),
                ])
    elif effective_mode == "anonymized":
        writer.writerow(["脱敏序号", "匿名师资代号", "职称", "岗位类别", "评价等级", "处理建议"])
        rows_anon = []
        for r in eval_data["leaderboard"]:
            grade_disp = r["grade"] if r["grade"] in {"优秀", "良好"} else "已反馈本人(非公示)"
            act_disp = "表彰奖励" if r["grade"] == "优秀" else "-"
            rows_anon.append({
                "title": r["title"],
                "group": "教管成员" if r.get("is_teaching_group") else "普通带教",
                "grade": grade_disp,
                "action": act_disp,
            })
        random.shuffle(rows_anon)
        for idx, item in enumerate(rows_anon, start=1):
            writer.writerow([
                idx,
                f"匿名师资-{idx:02d}",
                _safe_csv_cell(item["title"]),
                _safe_csv_cell(item["group"]),
                _safe_csv_cell(item["grade"]),
                _safe_csv_cell(item["action"]),
            ])
    else:
        writer.writerow([
            "排名", "工号", "姓名", "职称", "带教年限", "在岗月数", "有效学员评价份数",
            "学员评价均分(40%)", "教师自评分(5%)", "同行互评均分(15%)", "教管评价得分(40%)",
            "年度加权总分", "一票否决", "评价等级", "处理建议", "次年绩点", "月度津贴累计(元)", "治理与提示",
        ])
        for r in eval_data["leaderboard"]:
            fmt = lambda v: "" if v is None else f"{float(v):.1f}"
            writer.writerow([
                r["rank"] if r["rank"] is not None else "-",
                _safe_csv_cell(r["emp_code"]),
                _safe_csv_cell(r["name"]),
                _safe_csv_cell(r["title"]),
                r["teach_years"], r["active_months"],
                r["table_a"]["valid_count"],
                fmt(r["table_a"]["effective_score"]),
                fmt(r["table_b"]["self_score"]),
                fmt(r["table_b"]["peer_score"]),
                fmt(r["table_c"]["score"]),
                fmt(r["weighted_total"]),
                "是" if r["veto_flag"] else "否",
                _safe_csv_cell(r["grade"]),
                _safe_csv_cell(r["action_suggestion"]),
                _safe_csv_cell(r.get("gpa_display", f"{r['gpa']:.1f}")),
                f"{r['monthly_allowance_cny']:.2f}",
                _safe_csv_cell("；".join(r["notes"] + r["warnings"])),
            ])
    return "\ufeff" + buf.getvalue()


def export_monthly_allowance_csv(conn: sqlite3.Connection, cycle_id: int) -> str:
    rows = conn.execute(
        """
        SELECT a.*, f.emp_code, f.name
        FROM dim1_activities a
        JOIN faculty_roster f ON f.id = a.faculty_id
        WHERE a.cycle_id = ?
        ORDER BY a.month_key ASC, f.emp_code ASC
        """,
        (cycle_id,),
    ).fetchall()
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["月份", "工号", "师资姓名", "日期", "活动类型", "主题", "4重电子门禁", "月度教学津贴(元)"])
    for r in rows:
        d = dict(r)
        passed, failed = check_activity_four_gates(d)
        writer.writerow([
            d["month_key"], d["emp_code"], d["name"], d["activity_date"], d["activity_type"], d["topic"],
            "通过" if passed else f"未通过({'/'.join(failed)})",
            f"{float(d['allowance_cny']):.2f}" if passed else "0.00",
        ])
    return "\ufeff" + buf.getvalue()


def _build_inline_radar_svg(ta: float, tself: float, tpeer: float, tc: float) -> str:
    cx, cy, radius = 180, 115, 72
    angles = [-math.pi / 2, 0.0, math.pi / 2, math.pi]
    labels = [
        ("学员评价(40%)", cx, cy - radius - 12, "middle"),
        ("教管评分(40%)", cx + radius + 10, cy + 4, "start"),
        ("同行互评(15%)", cx, cy + radius + 18, "middle"),
        ("教师自评(5%)", cx - radius - 10, cy + 4, "end"),
    ]

    def poly(vals: list[float]) -> str:
        pts = []
        for v, ang in zip(vals, angles):
            r = max(0.0, min(100.0, v)) / 100.0 * radius
            pts.append(f"{cx + r * math.cos(ang):.1f},{cy + r * math.sin(ang):.1f}")
        return " ".join(pts)

    rings = "".join(
        f'<polygon points="{" ".join(f"{cx + radius * k * math.cos(a):.1f},{cy + radius * k * math.sin(a):.1f}" for a in angles)}" fill="none" stroke="#CBD5E1" stroke-width="1" />'
        for k in (0.25, 0.5, 0.75, 1.0)
    )
    axes = "".join(
        f'<line x1="{cx}" y1="{cy}" x2="{cx + radius * math.cos(a):.1f}" y2="{cy + radius * math.sin(a):.1f}" stroke="#CBD5E1" stroke-width="1" />'
        for a in angles
    )
    obj_poly = f'<polygon points="{poly([ta, tc, tpeer, tself])}" fill="rgba(29,78,216,0.18)" stroke="#1D4ED8" stroke-width="2.2" />'
    lbl_svg = "".join(
        f'<text x="{x}" y="{y}" text-anchor="{anc}" fill="#334155" font-size="11">{txt}</text>'
        for txt, x, y, anc in labels
    )
    return f'<svg viewBox="0 0 360 230" width="360" height="230" xmlns="http://www.w3.org/2000/svg">{rings}{axes}{obj_poly}{lbl_svg}</svg>'


def export_personal_pdca_html(
    eval_data: dict[str, Any],
    r: dict[str, Any],
    resident_comments: list[str],
    supervision_comments: list[dict[str, Any]],
) -> str:
    s = eval_data["summary"]
    esc = html.escape
    ta = float(r["table_a"]["effective_score"] or 0.0)
    tself = float(r["table_b"]["self_score"] or 0.0)
    tpeer = float(r["table_b"]["peer_score"] or 0.0)
    tc = float(r["table_c"]["score"] or 0.0)
    radar = _build_inline_radar_svg(ta, tself, tpeer, tc)

    # Privacy rule: Only release resident comments if valid_count >= 3 (prevent 1:1 retaliation)
    if r["table_a"]["valid_count"] >= 3 and resident_comments:
        res_comm_html = "".join(f"<li>{esc(c)}</li>" for c in resident_comments if c)
    elif r["table_a"]["valid_count"] < 3:
        res_comm_html = "<li>有效学员评价少于 3 份，按匿名保护规则暂不展示单条学员原话。</li>"
    else:
        res_comm_html = "<li>本周期暂无学员文字建议。</li>"

    sup_html = "".join(
        f"<li><strong>[{esc(c['quarter'])} · {'改善辅导(脱钩)' if c['is_remedial_followup'] else '基线督导'}]</strong> {esc(c['comments'])}</li>"
        for c in supervision_comments
    ) or "<li>本周期暂无现场督导记录。</li>"

    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>师资年度评价诊断报告 — {esc(r['emp_code'])} {esc(r['name'])}</title>
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; color: #152033; background: #F5F7FA; margin: 0; padding: 24px; line-height: 1.6; }}
    .sheet {{ max-width: 820px; margin: 0 auto; background: #fff; border: 1px solid #CBD5E1; border-radius: 12px; padding: 26px 30px; }}
    .hdr {{ display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #142640; padding-bottom: 12px; margin-bottom: 16px; }}
    .hdr h1 {{ margin: 0; font-size: 19px; color: #142640; }}
    .meta {{ font-size: 13px; color: #475569; margin-top: 4px; }}
    .score {{ font-size: 28px; font-weight: 700; color: #1D4ED8; text-align: right; }}
    .grid {{ display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 18px; align-items: center; }}
    table {{ width: 100%; border-collapse: collapse; font-size: 13px; margin: 10px 0; }}
    th, td {{ border: 1px solid #E2E8F0; padding: 8px 10px; text-align: left; }}
    th {{ background: #F8FAFC; color: #334155; }}
    h2 {{ font-size: 15px; color: #142640; border-left: 4px solid #1D4ED8; padding-left: 8px; margin-top: 18px; }}
    .box {{ background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 12px 14px; font-size: 13px; }}
    .print-btn {{ background: #1D4ED8; color: #fff; border: none; padding: 7px 14px; border-radius: 6px; cursor: pointer; font-size: 13px; }}
    @media print {{ body {{ background: #fff; padding: 0; }} .sheet {{ border: none; padding: 0; }} .no-print {{ display: none; }} }}
  </style>
</head>
<body>
  <div class="sheet">
    <div class="hdr">
      <div>
        <h1>温州市中心医院麻醉专业基地 — 师资年度评价诊断报告</h1>
        <div class="meta">周期：{esc(s['cycle_name'])} | 师资：{esc(r['emp_code'])} {esc(r['name'])}（{esc(r['title'])}） | 在岗：{r['active_months']} 月</div>
      </div>
      <div>
        <div class="score">{r['weighted_total'] if r['weighted_total'] is not None else '-'} <span style="font-size:13px;color:#64748B;">/ 100</span></div>
        <div style="text-align:right;font-size:13px;font-weight:700;color:#155E3B;">{esc(r['grade'])} · {esc(r['action_suggestion'])}</div>
        <div class="no-print" style="text-align:right;margin-top:6px;"><button class="print-btn" onclick="window.print()">打印 / 导出 PDF</button></div>
      </div>
    </div>

    <div class="grid">
      <table>
        <thead><tr><th>评价来源</th><th>权重</th><th>得分</th><th>说明</th></tr></thead>
        <tbody>
          <tr><td>表A · 规培学员评价</td><td>40%</td><td>{ta:.1f}</td><td>有效 {r['table_a']['valid_count']} 份{'（数据不足·中位数替代）' if r['table_a']['data_insufficient'] else ''}</td></tr>
          <tr><td>表B · 教师自评</td><td>5%</td><td>{tself:.1f}</td><td>差值 {f"{r['table_b']['self_gap']:+.1f}" if r['table_b']['self_gap'] is not None else '-'}</td></tr>
          <tr><td>表B · 同行互评</td><td>15%</td><td>{tpeer:.1f}</td><td>共 {r['table_b']['peer_count']} 份同行盲评</td></tr>
          <tr><td>表C · 教管考核评分</td><td>40%</td><td>{tc:.1f}</td><td>师德{r['table_c']['dims']['ethics_awareness']:.1f}/活动{r['table_c']['dims']['teaching_activity']:.1f}/规范{r['table_c']['dims']['teaching_norm']:.1f}/会议{r['table_c']['dims']['meeting_coop']:.1f}/督导{r['table_c']['dims']['supervision_cap']:.0f}/教研{r['table_c']['dims']['research_dev']:.1f}</td></tr>
          <tr><th colspan="2">年度加权总分</th><th colspan="2">{r['weighted_total'] if r['weighted_total'] is not None else '-'}（一票否决：{'是' if r['veto_flag'] else '否'}）</th></tr>
        </tbody>
      </table>
      <div style="text-align:center;">{radar}</div>
    </div>

    <h2>1. 规培学员匿名意见建议（≥3份合并释放）</h2>
    <div class="box"><ul>{res_comm_html}</ul></div>

    <h2>2. 现场督导与教管反馈</h2>
    <div class="box">
      <p><strong>表C依据说明：</strong>{esc(r['table_c']['evidence_note'] or '无')}</p>
      <ul>{sup_html}</ul>
    </div>
  </div>
</body>
</html>"""


def export_vault_markdown(eval_data: dict[str, Any]) -> str:
    s = eval_data["summary"]
    an = eval_data["analytics"]
    today = date.today().isoformat()
    next_rev = (date.today() + timedelta(days=90)).isoformat()

    lines = [
        "---",
        "stage: output",
        "review: pending",
        f'source: "[[麻醉师资评价方案.docx]] & 麻醉基地师资年度评价汇总计算表 ({s["cycle_name"]} 脱敏统计导出)"',
        f'updated: "{today}"',
        f'next_review: "{next_rev}"',
        "tags:",
        "  - 规培/师资管理",
        "  - 质量分析/PDCA",
        "---",
        "",
        f"# {s['cycle_name']} 麻醉专业基地师资三方加权评价结果分析（脱敏归档版）",
        "",
        "> **治理与隐私声明**：本报告已严格脱敏，不含个人原始明细、手机号及患者 PII；状态为 `review: pending`，须经基地教学工作小组审阅。权重结构：**学员评价 40% + 教师自评 5% + 同行互评 15% + 教管评价 40%**。",
        "",
        "## 1. 整体统计概况",
        "",
        f"- **在岗参评师资**：{s['faculty_count']} 位（完整排名 {s['ranked_count']} 位，优秀名额上限 `ROUNDUP(N×20%)` = {s['excellent_cap']} 位）",
        f"- **有效学员评价总份数**：{s['valid_resident_eval_total']} 份（科室学员均分中位数：{s['dept_resident_median'] if s['dept_resident_median'] is not None else '-'} 分；数据不足 <3 份：{s['data_insufficient_count']} 位）",
        f"- **各主体均分**：学员 {s['avg_resident']} · 自评 {s['avg_self']} · 同行 {s['avg_peer']} · 教管 {s['avg_mgmt']} → **加权总均分 {s['avg_weighted_total']}**",
        f"- **一票否决事件**：{s['veto_count']} 例",
        "",
        "## 2. 评价等级分布",
        "",
        "| 评价等级 | 人数 | 占比 |",
        "| :--- | ---: | ---: |",
    ]
    for g in an["grade_distribution"]:
        lines.append(f"| {g['grade']} | {g['count']} | {g['ratio']*100:.1f}% |")
    lines += [
        "",
        "## 3. 10 项核心维度均分（对齐《结果分析》）",
        "",
        "| 维度 | 均分 | 满分 | 得分率 |",
        "| :--- | ---: | ---: | ---: |",
    ]
    for d in an["dimension_averages"]:
        pct = (d["avg"] / d["max"] * 100) if d["max"] else 0
        lines.append(f"| {d['label']} | {d['avg']:.1f} | {d['max']} | {pct:.1f}% |")
    lines.append("")
    return "\n".join(lines)
