"""Zero-dependency CSV, JSON, and native XLSX (zipfile+XML) importer for Table A, Table B, Table C, and Activities."""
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
from app.recusal import initial_review_status_for_target

_XLSX_NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def _col_letters_to_idx(cell_ref: str) -> int:
    letters = "".join(ch for ch in cell_ref if ch.isalpha()).upper()
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return max(0, idx - 1)


def parse_xlsx_bytes(raw: bytes) -> list[dict[str, str]]:
    with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            sst_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in sst_root.findall("s:si", _XLSX_NS):
                shared_strings.append("".join(t.text or "" for t in si.iter(f"{{{_XLSX_NS['s']}}}t")))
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
    # Find header row containing 姓名 or 工号 (handles title banner rows like R1/R2 in uploaded Excel)
    hdr_idx = 0
    for i, line in enumerate(matrix[:5]):
        if any(("姓名" in cell or "工号" in cell or "name" in cell.lower()) for cell in line):
            hdr_idx = i
            break
    headers = [h.strip() for h in matrix[hdr_idx]]
    records: list[dict[str, str]] = []
    for line in matrix[hdr_idx + 1 :]:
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

    text: str | None = None
    for enc in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        raise ValueError("无法识别文件编码，请使用 UTF-8 CSV、XLSX 或 JSON")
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


def import_ledger_rows(
    conn: sqlite3.Connection,
    cycle_id: int,
    import_type: str,
    rows: list[dict[str, str]],
    actor_emp_code: str,
    actor_role: str,
) -> dict[str, Any]:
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
        try:
            for k, v in row.items():
                if k in {"手机号", "联系电话", "phone", "mobile"}:
                    raise ValueError(f"包含禁止导入的敏感列「{k}」")
                assert_no_pii(v, f"第{idx}行[{k}]")
        except ValueError as exc:
            quarantined.append({"row": idx, "reason": str(exc), "raw": row})
            continue

        code = _pick(row, ["emp_code", "工号", "教师工号", "被评工号"])
        name = _pick(row, ["name", "姓名", "教师姓名", "被评姓名", "带教老师"])
        fid = by_code.get(code) or by_name.get(name)
        if not fid:
            quarantined.append({"row": idx, "reason": f"未匹配到在册师资（工号={code or '-'}，姓名={name or '-'}）", "raw": row})
            continue

        try:
            if import_type == "table_a":
                rater_code = _pick(row, ["rater_code", "评价人编号", "匿名编号"], f"IMP-{idx:03d}")
                if re.search(r"[\u4e00-\u9fa5]", rater_code):
                    raise ValueError("评价人编号包含中文字符，须使用匿名流水号（严禁实名）")
                rot_m = _pick(row, ["rotation_month", "轮转月份"], "2026-10")
                a1 = float(_pick(row, ["attitude_score", "带教态度(25)", "带教态度"]))
                a2 = float(_pick(row, ["content_score", "带教内容(25)", "带教内容"]))
                a3 = float(_pick(row, ["method_score", "教学方法(25)", "教学方法"]))
                a4 = float(_pick(row, ["effect_score", "教学效果(25)", "教学效果"]))
                tot = round(a1 + a2 + a3 + a4, 2)
                valid_str = _pick(row, ["is_valid", "有效性"], "有效")
                is_valid = 0 if valid_str in {"无效", "剔除", "0", "false"} else 1
                reason = _pick(row, ["invalid_reason", "剔除原因"], "")
                comm = _pick(row, ["comments", "意见建议"], "")
                conn.execute(
                    """
                    INSERT INTO table_a_resident_evals (
                        cycle_id, faculty_id, rater_code, rotation_month,
                        attitude_score, content_score, method_score, effect_score,
                        total_score, is_valid, invalid_reason, comments, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (cycle_id, fid, rater_code, rot_m, a1, a2, a3, a4, tot, is_valid, reason, comm, ts),
                )
                imported += 1

            elif import_type == "table_b":
                raw_type = _pick(row, ["eval_type", "评价类型"], "互评")
                etype = "self" if raw_type in {"self", "自评"} else "peer"
                ev_code = _pick(row, ["evaluator_code", "评价人工号"], f"PEER-{idx}")
                ev_id = by_code.get(ev_code)
                if etype == "peer" and ev_id == fid:
                    raise ValueError("严禁本人冒充同行互评")
                b1 = float(_pick(row, ["investment_score", "教学投入(30)", "教学投入"]))
                b2 = float(_pick(row, ["ability_score", "教学能力(40)", "教学能力"]))
                b3 = float(_pick(row, ["research_collab_score", "教研协作(20)", "教研协作"]))
                b4 = float(_pick(row, ["ethics_score", "师德师风(10)", "师德师风"]))
                tot = round(b1 + b2 + b3 + b4, 2)
                comm = _pick(row, ["comments", "意见建议"], "")
                conn.execute(
                    """
                    INSERT INTO table_b_peer_self_evals (
                        cycle_id, faculty_id, eval_type, evaluator_id, evaluator_code,
                        investment_score, ability_score, research_collab_score, ethics_score,
                        total_score, is_valid, comments, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                    """,
                    (cycle_id, fid, etype, ev_id, ev_code, b1, b2, b3, b4, tot, comm, ts),
                )
                imported += 1

            elif import_type == "table_c":
                c1 = float(_pick(row, ["ethics_awareness", "教学意识与师德(15)", "教学意识与师德"]))
                c2 = float(_pick(row, ["teaching_activity", "教学活动(25)", "教学活动"]))
                c3 = float(_pick(row, ["teaching_norm", "教学规范(25)", "教学规范"]))
                c4 = float(_pick(row, ["meeting_coop", "会议与配合(10)", "会议与配合"]))
                c5 = float(_pick(row, ["supervision_cap", "督导与教学能力(15)", "督导与教学能力"]))
                c6 = float(_pick(row, ["research_dev", "教研与发展(10)", "教研与发展"]))
                bon = min(10.0, float(_pick(row, ["bonus_score", "加分项(≤10)", "加分项"], "0")))
                veto_raw = _pick(row, ["veto_flag", "一票否决"], "否")
                veto = 1 if veto_raw in {"是", "1", "true", "True"} else 0
                ev_note = _pick(row, ["evidence_note", "督导记录", "依据说明"], "Excel批量导入")
                base = round(c1 + c2 + c3 + c4 + c5 + c6, 2)
                tot = round(min(100.0, base + bon), 2)
                st = initial_review_status_for_target(conn, fid)
                conn.execute(
                    """
                    INSERT INTO table_c_mgmt_evals (
                        cycle_id, faculty_id, ethics_awareness, teaching_activity, teaching_norm,
                        meeting_coop, supervision_cap, research_dev, base_score, bonus_score,
                        mgmt_total, veto_flag, evidence_note, review_status, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(cycle_id, faculty_id) DO UPDATE SET
                        ethics_awareness = excluded.ethics_awareness,
                        teaching_activity = excluded.teaching_activity,
                        teaching_norm = excluded.teaching_norm,
                        meeting_coop = excluded.meeting_coop,
                        supervision_cap = excluded.supervision_cap,
                        research_dev = excluded.research_dev,
                        base_score = excluded.base_score,
                        bonus_score = excluded.bonus_score,
                        mgmt_total = excluded.mgmt_total,
                        veto_flag = excluded.veto_flag,
                        evidence_note = excluded.evidence_note,
                        review_status = excluded.review_status,
                        updated_at = excluded.updated_at
                    """,
                    (cycle_id, fid, c1, c2, c3, c4, c5, c6, base, bon, tot, veto, ev_note, st, ts),
                )
                imported += 1

            elif import_type == "activities":
                date_str = _pick(row, ["activity_date", "日期", "活动日期"])
                if not re.match(r"^\d{4}-\d{2}-\d{2}$", date_str):
                    raise ValueError(f"日期格式须为 YYYY-MM-DD（当前：{date_str}）")
                act_type = _pick(row, ["activity_type", "活动类型", "类型"], "小讲课")
                topic = _pick(row, ["topic", "主题", "活动主题"], f"{act_type}台账导入")
                attendees = int(float(_pick(row, ["attendee_count", "签到人数"], "5")))
                duration = int(float(_pick(row, ["duration_min", "时长"], "45")))
                g_dur = 1 if duration >= (25 if act_type == "小讲课" else 45) else 0
                allowance = float(rates.get(act_type, 160))
                conn.execute(
                    """
                    INSERT INTO dim1_activities (
                        cycle_id, faculty_id, activity_date, month_key, activity_type, topic,
                        gate_scheduled, gate_qr_checkin, attendee_count, duration_min,
                        gate_duration, gate_artifacts, allowance_cny, created_by, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, 1, ?, ?, ?)
                    """,
                    (cycle_id, fid, date_str, date_str[:7], act_type, topic, attendees, duration, g_dur, allowance, actor_emp_code, ts),
                )
                imported += 1
            else:
                raise ValueError(f"不支持的导入类型：{import_type}")
        except Exception as exc:
            quarantined.append({"row": idx, "reason": str(exc), "raw": row})

    write_audit(
        conn, actor_emp_code, actor_role, f"import_{import_type}", "cycle", cycle_id,
        {"total_rows": len(rows), "imported": imported, "quarantined": len(quarantined)},
    )
    return {
        "import_type": import_type,
        "total_rows": len(rows),
        "imported_count": imported,
        "quarantined_count": len(quarantined),
        "quarantined": quarantined,
    }
