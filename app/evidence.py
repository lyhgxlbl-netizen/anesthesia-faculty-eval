"""Sanitize exam-exit screenshots and monthly teaching-schedule evidence."""
from __future__ import annotations

import base64
import re
from typing import Any

EXAM_SHOT_MAX_COUNT = 3
EXAM_SHOT_MAX_BYTES = 120 * 1024
SCHEDULE_FILE_MAX_BYTES = 280 * 1024
SCHEDULE_ROW_MAX = 80
MEETING_PHOTO_MAX_COUNT = 4
MEETING_MAX_COUNT = 24
MEETING_MINUTES_MAX_CHARS = 4000
_DATE_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$")
IMAGE_MIMES = {"image/jpeg", "image/png", "image/webp"}
SCHEDULE_MIMES = IMAGE_MIMES | {
    "application/pdf",
    "text/csv",
    "text/plain",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}
_DATA_URL_RE = re.compile(r"^data:([a-zA-Z0-9.+/-]+);base64,([A-Za-z0-9+/=\s]+)$")
_MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


class EvidenceError(ValueError):
    """Raised when uploaded evidence fails validation."""


def parse_data_url(raw: str) -> tuple[str, str, int] | None:
    text = str(raw or "").strip()
    matched = _DATA_URL_RE.match(text)
    if not matched:
        return None
    mime = matched.group(1).lower()
    b64 = re.sub(r"\s+", "", matched.group(2))
    if not b64:
        return None
    try:
        blob = base64.b64decode(b64, validate=False)
    except Exception:
        return None
    if not blob:
        return None
    return mime, f"data:{mime};base64,{b64}", len(blob)


def sanitize_exam_screenshots(raw: Any) -> list[dict[str, Any]]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise EvidenceError("出科考未完成截图佐证格式无效")
    if len(raw) > EXAM_SHOT_MAX_COUNT:
        raise EvidenceError(f"出科考未完成截图最多 {EXAM_SHOT_MAX_COUNT} 张")
    out: list[dict[str, Any]] = []
    for index, item in enumerate(raw):
        if not isinstance(item, dict):
            raise EvidenceError(f"第 {index + 1} 张截图格式无效")
        parsed = parse_data_url(str(item.get("data") or item.get("dataUrl") or ""))
        if not parsed:
            raise EvidenceError(f"第 {index + 1} 张截图无法读取，请重新上传")
        mime, data, size = parsed
        if mime not in IMAGE_MIMES:
            raise EvidenceError("截图仅支持 JPG / PNG / WEBP 图片")
        if size > EXAM_SHOT_MAX_BYTES:
            raise EvidenceError(
                f"第 {index + 1} 张截图超过 {EXAM_SHOT_MAX_BYTES // 1024}KB，请压缩后重试"
            )
        out.append(
            {
                "id": str(item.get("id") or f"shot_{index + 1}")[:40],
                "name": str(item.get("name") or f"出科考截图{index + 1}")[:120],
                "mime": mime,
                "data": data,
                "size": size,
                "uploadedAt": str(item.get("uploadedAt") or "")[:40],
            }
        )
    return out


def _sanitize_schedule_row(raw: Any, index: int) -> dict[str, str] | None:
    if not isinstance(raw, dict):
        raise EvidenceError(f"授课安排第 {index + 1} 行格式无效")
    row = {
        "date": str(raw.get("date") or "").strip()[:20],
        "kind": str(raw.get("kind") or raw.get("type") or "").strip()[:40],
        "teacher": str(raw.get("teacher") or "").strip()[:40],
        "topic": str(raw.get("topic") or "").strip()[:120],
        "note": str(raw.get("note") or "").strip()[:120],
    }
    if not any(row.values()):
        return None
    return row


def sanitize_schedule_file(raw: Any) -> dict[str, Any] | None:
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise EvidenceError("授课安排附件格式无效")
    parsed = parse_data_url(str(raw.get("data") or raw.get("dataUrl") or ""))
    if not parsed:
        raise EvidenceError("授课安排附件无法读取，请重新上传")
    mime, data, size = parsed
    if mime not in SCHEDULE_MIMES:
        raise EvidenceError("授课安排附件仅支持图片、PDF、CSV、Excel 或 Word")
    limit = EXAM_SHOT_MAX_BYTES if mime in IMAGE_MIMES else SCHEDULE_FILE_MAX_BYTES
    if size > limit:
        raise EvidenceError(f"授课安排附件超过 {limit // 1024}KB，请压缩或拆分后重试")
    return {
        "name": str(raw.get("name") or "授课安排")[:180],
        "mime": mime,
        "data": data,
        "size": size,
        "uploadedAt": str(raw.get("uploadedAt") or "")[:40],
    }


def sanitize_teaching_schedule(month: str, raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        raise EvidenceError("每月授课安排格式无效")
    rows_in = raw.get("rows") if isinstance(raw.get("rows"), list) else []
    if len(rows_in) > SCHEDULE_ROW_MAX:
        raise EvidenceError(f"每月授课安排最多 {SCHEDULE_ROW_MAX} 行")
    rows = [row for i, item in enumerate(rows_in) if (row := _sanitize_schedule_row(item, i))]
    file = None if raw.get("file") is None else sanitize_schedule_file(raw.get("file"))
    note = str(raw.get("note") or "").strip()[:200]
    if not file and not rows and not note:
        return None
    return {
        "month": str(month or raw.get("month") or "")[:7],
        "file": file,
        "rows": rows,
        "note": note,
        "updatedAt": str(raw.get("updatedAt") or "")[:40],
        "updatedBy": str(raw.get("updatedBy") or "")[:32],
    }


def is_month_key(value: str) -> bool:
    return bool(_MONTH_RE.match(str(value or "")))


def is_date_key(value: str) -> bool:
    return bool(_DATE_RE.match(str(value or "")))


def sanitize_meeting_record(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise EvidenceError("教管会议记录格式无效")
    date = str(raw.get("date") or "").strip()
    if not is_date_key(date):
        raise EvidenceError("会议日期无效，请使用 YYYY-MM-DD")
    photos_in = raw.get("photos") if isinstance(raw.get("photos"), list) else []
    if len(photos_in) > MEETING_PHOTO_MAX_COUNT:
        raise EvidenceError(f"每次会议最多 {MEETING_PHOTO_MAX_COUNT} 张钉钉视频会议拍照")
    photos = sanitize_exam_screenshots(photos_in)
    minutes_text = str(raw.get("minutesText") or raw.get("minutes") or "").strip()[:MEETING_MINUTES_MAX_CHARS]
    minutes_file = None if raw.get("minutesFile") is None else sanitize_schedule_file(raw.get("minutesFile"))
    title = str(raw.get("title") or "").strip()[:80]
    if not photos and not minutes_text and not minutes_file and not title:
        raise EvidenceError("请至少填写会议主题、拍照或会议纪要")
    meet_id = str(raw.get("id") or f"meet_{date}")[:48]
    return {
        "id": meet_id,
        "date": date,
        "month": date[:7],
        "title": title,
        "photos": photos,
        "minutesText": minutes_text,
        "minutesFile": minutes_file,
        "updatedAt": str(raw.get("updatedAt") or "")[:40],
        "updatedBy": str(raw.get("updatedBy") or "")[:32],
    }
