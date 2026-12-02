"""Zero-dependency CSV, JSON, and native XLSX (zipfile+XML) ledger importers with PII quarantine."""
from __future__ import annotations

import csv
import io
import json
import re
import sqlite3
import xml.etree.ElementTree as ET
import zipfile
from typing import Any

from app.database import DEFAULT_RULE_CONFIG, now_iso, write_audit
from app.models import assert_no_pii

_XLSX_NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def _col_letters_to_idx(cell_ref: str) -> int:
    letters = "".join(ch for ch in cell_ref if ch.isalpha()).upper()
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return max(0, idx - 1)


def parse_xlsx_bytes(raw: bytes) -> list[dict[str, str]]:
    """Parse first worksheet of an .xlsx workbook using Python stdlib only."""
    with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            sst_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in sst_root.findall("s:si", _XLSX_NS):
                text = "".join(t.text or "" for t in si.iter(f"{{{_XLSX_NS['s']}}}t"))
                shared_strings.append(text)

        sheet_candidates = sorted(
            n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
        )
        if not sheet_candidates:
            return []
        sheet_root = ET.fromstring(zf.read(sheet_candidates[0]))

    matrix: list[list[str]] = []
    for row_el in sheet_root.findall(".//s:sheetData/s:row", _XLSX_NS):
        row_cells: dict[int, str] = {}
        max_col = -1
        for c_el in row_el.findall("s:c", _XLSX_NS):
            ref = c_el.attrib.get("r", "")
            col_idx = _col_letters_to_idx(ref) if ref else (max_col + 1)
            max_col = max(max_col, col_idx)
            c_type = c_el.attrib.get("t", "")
            v_el = c_el.find("s:v", _XLSX_NS)
            is_el = c_el.find("s:is", _XLSX_NS)
            val = ""
            if c_type == "s" and v_el is not None and v_el.text:
                s_idx = int(v_el.text)
                val = shared_strings[s_idx] if 0 <= s_idx < len(shared_strings) else ""
            elif c_type == "inlineStr" and is_el is not None:
                val = "".join(t.text or "" for t in is_el.iter(f"{{{_XLSX_NS['s']}}}t"))
            elif v_el is not None and v_el.text is not None:
                val = v_el.text
            row_cells[col_idx] = val.strip()
        if max_col >= 0:
            line = [row_cells.get(i, "") for i in range(max_col + 1)]
            if any(line):
                matrix.append(line)

    if len(matrix) < 2:
        return []
    headers = [h.strip() for h in matrix[0]]
    records: list[dict[str, str]] = []
    for line in matrix[1:]:
        row_dict = {headers[i]: (line[i] if i < len(line) else "").strip() for i in range(len(headers)) if headers[i]}
        if any(row_dict.values()):
            records.append(row_dict)
    return records


def parse_tabular_upload(filename: str, raw: bytes) -> list[dict[str, str]]:
    lower = filename.lower()
    if lower.endswith(".xlsx"):
        return parse_xlsx_bytes(raw)
    if lower.endswith(".json"):
        data = json.loads(raw.decode("utf-8-sig"))
        if isinstance(data, dict) and "rows" in data:
            data = data["rows"]
        if not isinstance(data, list):
            raise ValueError("JSON 导入文件必须为数组或含 rows 字段的对象")
        return [{str(k).strip(): str(v).strip() for k, v in item.items()} for item in data if isinstance(item, dict)]

    # Default CSV with UTF-8-BOM / GB18030 fallback
    text: str | None = None
    for enc in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        raise ValueError("无法识别文件编码，请使用 UTF-8 CSV、XLSX 或 JSON 格式")
    reader = csv.DictReader(io.StringIO(text))
    return [
        {str(k).strip(): (str(v).strip() if v is not None else "") for k, v in row.items() if k}
        for row in reader
        if any(v and str(v).strip() for v in row.values())
    ]


def _pick(row: dict[str, str], aliases: list[str], default: str = "") -> str:
    for a in aliases:
        if a in row and row[a] != "":
            return row[a]
    lower_map = {k.lower().replace(" ", ""): v for k, v in row.items()}
    for a in aliases:
        key = a.lower().replace(" ", "")
        if key in lower_map and lower_map[key] != "":
            return lower_map[key]
    return default


def _to_bool(val: str, default: bool = True) -> bool:
    if val == "":
        return default
    return val.strip().lower() in {"1", "true", "yes", "y", "是", "通过", "已上传", "ok"}


def _month_to_quarter(month_key: str) -> str:
    m = int(month_key.split("-")[1])
    if m <= 3:
        return "Q1"
    if m <= 6:
        return "Q2"
    if m <= 9:
        return "Q3"
    return "Q4"


def import_ledger_rows(
    conn: sqlite3.Connection,
    cycle_id: int,
    import_type: str,
    rows: list[dict[str, str]],
    actor_emp_code: str,
    actor_role: str,
) -> dict[str, Any]:
    """Validate, check PII, match faculty roster, and import structured rows."""
    faculty_rows = conn.execute("SELECT id, emp_code, name FROM faculty_roster").fetchall()
    by_code = {r["emp_code"].strip(): int(r["id"]) for r in faculty_rows}
    by_name = {r["name"].strip(): int(r["id"]) for r in faculty_rows}

    cycle = conn.execute("SELECT rule_config_json FROM evaluation_cycles WHERE id = ?", (cycle_id,)).fetchone()
    cfg = json.loads(cycle["rule_config_json"]) if cycle else DEFAULT_RULE_CONFIG
    rates = cfg.get("monthly_allowance_cny", DEFAULT_RULE_CONFIG["monthly_allowance_cny"])

    imported = 0
    quarantined: list[dict[str, Any]] = []
    ts = now_iso()

    for idx, row in enumerate(rows, start=2):
        # Scan all values (excluding intentionally ignored phone columns? No — reject phone PII cleanly!)
        try:
            for k, v in row.items():
                if k in {"手机号", "联系电话", "phone", "mobile"}:
                    raise ValueError(f"包含禁止导入的敏感列「{k}」，请删除手机号列后重新导入")
                assert_no_pii(v, f"第{idx}行[{k}]")
        except ValueError as exc:
            quarantined.append({"row": idx, "reason": str(exc), "raw": row})
            continue

        code = _pick(row, ["emp_code", "工号", "教师工号"])
        name = _pick(row, ["name", "姓名", "带教老师", "指导老师", "带教老师姓名", "主持教师"])
        fid = by_code.get(code) or by_name.get(name)
        if not fid:
            quarantined.append(
                {"row": idx, "reason": f"未匹配到在册师资（工号={code or '-'}，姓名={name or '-'}）", "raw": row}
            )
            continue

        try:
            if import_type == "activities":
                date_str = _pick(row, ["activity_date", "日期", "活动日期", "开展日期"])
                if not re.match(r"^\d{4}-\d{2}-\d{2}$", date_str):
                    raise ValueError(f"日期格式须为 YYYY-MM-DD（当前：{date_str}）")
                act_type = _pick(row, ["activity_type", "活动类型", "类型"], "小讲课")
                if act_type not in {"小讲课", "病例讨论", "教学查房", "技能培训", "情景模拟"}:
                    raise ValueError(f"不支持的活动类型：{act_type}")
                topic = _pick(row, ["topic", "主题", "活动主题", "内容"], f"{act_type}台账导入")
                attendees = int(float(_pick(row, ["attendee_count", "签到人数", "参会人数"], "5")))
                duration = int(float(_pick(row, ["duration_min", "时长", "时长(分钟)"], "45")))
                g_sched = 1 if _to_bool(_pick(row, ["gate_scheduled", "排期报备", "已排期"], "1")) else 0
                g_qr = 1 if _to_bool(_pick(row, ["gate_qr_checkin", "动态签到"], "1")) else 0
                g_dur = 1 if duration >= (25 if act_type == "小讲课" else 45) else 0
                g_art = 1 if _to_bool(_pick(row, ["gate_artifacts", "教案课件上传", "台账齐全"], "1")) else 0
                excused = 1 if _to_bool(_pick(row, ["is_emergency_excused", "急诊豁免"], "0"), False) else 0
                excuse_note = _pick(row, ["excuse_note", "豁免说明"], "")
                allowance = float(rates.get(act_type, 160))

                conn.execute(
                    """
                    INSERT INTO dim1_activities (
                        cycle_id, faculty_id, activity_date, month_key, activity_type, topic,
                        gate_scheduled, gate_qr_checkin, attendee_count, duration_min,
                        gate_duration, gate_artifacts, is_emergency_excused, excuse_note,
                        allowance_cny, created_by, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        cycle_id, fid, date_str, date_str[:7], act_type, topic,
                        g_sched, g_qr, attendees, duration, g_dur, g_art,
                        excused, excuse_note, allowance, actor_emp_code, ts,
                    ),
                )
                imported += 1

            elif import_type == "meetings":
                date_str = _pick(row, ["meeting_date", "日期", "会议日期"])
                if not re.match(r"^\d{4}-\d{2}-\d{2}$", date_str):
                    raise ValueError(f"会议日期格式须为 YYYY-MM-DD（当前：{date_str}）")
                quarter = _pick(row, ["quarter", "季度"], _month_to_quarter(date_str[:7]))
                title = _pick(row, ["meeting_title", "会议名称", "主题"], "基地教学工作会议")
                raw_status = _pick(row, ["status", "考勤状态", "状态"], "on_time")
                status_map = {
                    "准时": "on_time", "正常": "on_time", "on_time": "on_time",
                    "迟到10分钟内": "late_within_10", "迟到": "late_within_10", "late_within_10": "late_within_10",
                    "缺席": "absent", "旷会": "absent", "absent": "absent",
                    "急诊豁免": "excused_clinical", "在台手术": "excused_clinical", "请假豁免": "excused_clinical", "excused_clinical": "excused_clinical",
                }
                status = status_map.get(raw_status)
                if not status:
                    raise ValueError(f"无效考勤状态：{raw_status}")
                excuse_note = _pick(row, ["excuse_note", "豁免说明", "备注"], "")
                conn.execute(
                    """
                    INSERT INTO dim1_meetings (
                        cycle_id, faculty_id, meeting_date, quarter, meeting_title, status, excuse_note, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (cycle_id, fid, date_str, quarter, title, status, excuse_note, ts),
                )
                imported += 1

            elif import_type == "audits":
                month_key = _pick(row, ["month_key", "月份", "考核月份"])
                if not re.match(r"^\d{4}-\d{2}$", month_key):
                    raise ValueError(f"月份格式须为 YYYY-MM（当前：{month_key}）")
                quarter = _pick(row, ["quarter", "季度"], _month_to_quarter(month_key))
                assigned = int(float(_pick(row, ["assigned_trainees", "带教学员数", "轮转人数"], "0")))
                timely = int(float(_pick(row, ["timely_t7_count", "T+7及时审核数", "及时审核数"], str(assigned))))
                exit_sub = int(float(_pick(row, ["exit_eval_submitted", "出科评价提交数"], str(assigned))))
                complete_rate = float(_pick(row, ["ledger_complete_rate", "小程序完整率", "台账完整率"], "100"))
                defects = int(float(_pick(row, ["minor_defect_count", "缺陷数"], "0")))
                note = _pick(row, ["note", "备注"], "")
                conn.execute(
                    """
                    INSERT INTO dim1_audits (
                        cycle_id, faculty_id, month_key, quarter, assigned_trainees,
                        timely_t7_count, exit_eval_submitted, ledger_complete_rate,
                        minor_defect_count, note, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (cycle_id, fid, month_key, quarter, assigned, timely, exit_sub, complete_rate, defects, note, ts),
                )
                imported += 1

            elif import_type == "external_table1":
                score = float(_pick(row, ["external_score", "表一得分", "学员评价", "教学质量评价（学员）"]))
                if not (0 <= score <= 100):
                    raise ValueError(f"外部表一参考分超出 0-100 范围：{score}")
                sample_n = int(float(_pick(row, ["sample_n", "评价人数", "样本量"], "0")))
                source_note = _pick(row, ["source_note", "来源"], "温中心医教学小程序(外部参考·权重0%)")
                conn.execute(
                    """
                    INSERT INTO external_table1_ref (cycle_id, faculty_id, external_score, sample_n, source_note, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(cycle_id, faculty_id) DO UPDATE SET
                        external_score = excluded.external_score,
                        sample_n = excluded.sample_n,
                        source_note = excluded.source_note,
                        updated_at = excluded.updated_at
                    """,
                    (cycle_id, fid, score, sample_n, source_note, ts),
                )
                imported += 1
            else:
                raise ValueError(f"不支持的导入类型：{import_type}")

        except Exception as exc:
            quarantined.append({"row": idx, "reason": str(exc), "raw": row})

    write_audit(
        conn,
        actor_emp_code,
        actor_role,
        f"import_{import_type}",
        "cycle",
        cycle_id,
        {"total_rows": len(rows), "imported": imported, "quarantined": len(quarantined)},
    )
    return {
        "import_type": import_type,
        "total_rows": len(rows),
        "imported_count": imported,
        "quarantined_count": len(quarantined),
        "quarantined": quarantined,
    }
