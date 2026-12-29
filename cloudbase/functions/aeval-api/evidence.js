'use strict';

const EXAM_SHOT_MAX_COUNT = 3;
const EXAM_SHOT_MAX_BYTES = 120 * 1024;
const SCHEDULE_FILE_MAX_BYTES = 280 * 1024;
const SCHEDULE_ROW_MAX = 80;
const MEETING_PHOTO_MAX_COUNT = 4;
const MEETING_MAX_COUNT = 24;
const MEETING_MINUTES_MAX_CHARS = 4000;
const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const SCHEDULE_MIMES = new Set([
  'image/jpeg', 'image/png', 'image/webp',
  'application/pdf',
  'text/csv', 'text/plain',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

function evidenceError(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

function parseDataUrl(raw) {
  const text = String(raw || '').trim();
  const matched = text.match(/^data:([a-zA-Z0-9.+/-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!matched) return null;
  const mime = matched[1].toLowerCase();
  const b64 = matched[2].replace(/\s+/g, '');
  if (!b64) return null;
  let buf;
  try {
    buf = Buffer.from(b64, 'base64');
  } catch (_) {
    return null;
  }
  if (!buf.length) return null;
  return { mime, data: `data:${mime};base64,${b64}`, size: buf.length };
}

function mediaPayload(raw) {
  if (!raw || typeof raw !== 'object') return '';
  return String(raw.data || raw.dataUrl || '').trim();
}

function findExistingMedia(list, raw, index) {
  const items = Array.isArray(list) ? list : [];
  const id = raw && raw.id != null ? String(raw.id) : '';
  if (id) {
    const matched = items.find((item) => item && String(item.id) === id);
    if (matched) return matched;
  }
  return items[index] || null;
}

function sanitizeExamScreenshot(raw, index, existing) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw evidenceError(`第 ${index + 1} 张截图格式无效`);
  }
  const incoming = mediaPayload(raw);
  if (!incoming && existing && mediaPayload(existing)) {
    return {
      id: String(raw.id || existing.id || `shot_${index + 1}`).slice(0, 40),
      name: String(raw.name || existing.name || `出科考截图${index + 1}`).slice(0, 120),
      mime: existing.mime,
      data: existing.data || existing.dataUrl,
      size: existing.size,
      uploadedAt: String(raw.uploadedAt || existing.uploadedAt || '').slice(0, 40),
    };
  }
  const parsed = parseDataUrl(incoming);
  if (!parsed) throw evidenceError(`第 ${index + 1} 张截图无法读取，请重新上传`);
  if (!IMAGE_MIMES.has(parsed.mime)) {
    throw evidenceError('截图仅支持 JPG / PNG / WEBP 图片');
  }
  if (parsed.size > EXAM_SHOT_MAX_BYTES) {
    throw evidenceError(`第 ${index + 1} 张截图超过 ${Math.round(EXAM_SHOT_MAX_BYTES / 1024)}KB，请压缩后重试`);
  }
  return {
    id: String(raw.id || `shot_${index + 1}`).slice(0, 40),
    name: String(raw.name || `出科考截图${index + 1}`).slice(0, 120),
    mime: parsed.mime,
    data: parsed.data,
    size: parsed.size,
    uploadedAt: String(raw.uploadedAt || '').slice(0, 40),
  };
}

function sanitizeExamScreenshots(raw, existingList) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw evidenceError('出科考未完成截图佐证格式无效');
  if (raw.length > EXAM_SHOT_MAX_COUNT) {
    throw evidenceError(`出科考未完成截图最多 ${EXAM_SHOT_MAX_COUNT} 张`);
  }
  return raw.map((item, index) => sanitizeExamScreenshot(item, index, findExistingMedia(existingList, item, index)));
}

function sanitizeScheduleRow(raw, index) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw evidenceError(`授课安排第 ${index + 1} 行格式无效`);
  }
  const row = {
    date: String(raw.date || '').trim().slice(0, 20),
    kind: String(raw.kind || raw.type || '').trim().slice(0, 40),
    teacher: String(raw.teacher || '').trim().slice(0, 40),
    topic: String(raw.topic || '').trim().slice(0, 120),
    note: String(raw.note || '').trim().slice(0, 120),
  };
  if (!row.date && !row.kind && !row.teacher && !row.topic && !row.note) return null;
  return row;
}

function sanitizeScheduleFile(raw, existing) {
  if (raw == null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw evidenceError('授课安排附件格式无效');
  }
  const incoming = mediaPayload(raw);
  if (!incoming && existing && mediaPayload(existing)) {
    return {
      name: String(raw.name || existing.name || '授课安排').slice(0, 180),
      mime: existing.mime,
      data: existing.data || existing.dataUrl,
      size: existing.size,
      uploadedAt: String(raw.uploadedAt || existing.uploadedAt || '').slice(0, 40),
    };
  }
  const parsed = parseDataUrl(incoming);
  if (!parsed) throw evidenceError('授课安排附件无法读取，请重新上传');
  if (!SCHEDULE_MIMES.has(parsed.mime)) {
    throw evidenceError('授课安排附件仅支持图片、PDF、CSV、Excel 或 Word');
  }
  const isImage = IMAGE_MIMES.has(parsed.mime);
  const limit = isImage ? EXAM_SHOT_MAX_BYTES : SCHEDULE_FILE_MAX_BYTES;
  if (parsed.size > limit) {
    throw evidenceError(`授课安排附件超过 ${Math.round(limit / 1024)}KB，请压缩或拆分后重试`);
  }
  return {
    name: String(raw.name || '授课安排').slice(0, 180),
    mime: parsed.mime,
    data: parsed.data,
    size: parsed.size,
    uploadedAt: String(raw.uploadedAt || '').slice(0, 40),
  };
}

function sanitizeTeachingSchedule(month, raw, existing) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw evidenceError('每月授课安排格式无效');
  }
  const rowsIn = Array.isArray(raw.rows) ? raw.rows : [];
  if (rowsIn.length > SCHEDULE_ROW_MAX) {
    throw evidenceError(`每月授课安排最多 ${SCHEDULE_ROW_MAX} 行`);
  }
  const rows = rowsIn.map((row, index) => sanitizeScheduleRow(row, index)).filter(Boolean);
  const file = raw.file == null ? null : sanitizeScheduleFile(raw.file, existing && existing.file);
  const note = String(raw.note || '').trim().slice(0, 200);
  if (!file && !rows.length && !note) return null;
  return {
    month: String(month || raw.month || '').slice(0, 7),
    file,
    rows,
    note,
    updatedAt: String(raw.updatedAt || '').slice(0, 40),
    updatedBy: String(raw.updatedBy || '').slice(0, 32),
  };
}

function sanitizeTeachingSchedulesMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  Object.entries(raw).forEach(([month, value]) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return;
    if (value == null) return;
    const clean = sanitizeTeachingSchedule(month, value);
    if (clean) out[month] = clean;
  });
  return out;
}

function projectMediaMeta(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const hasMedia = Boolean(mediaPayload(item));
  const meta = {
    name: item.name,
    mime: item.mime,
    size: item.size,
    uploadedAt: item.uploadedAt,
    mediaAvailable: hasMedia,
  };
  if (item.id != null && String(item.id)) meta.id = item.id;
  return meta;
}

function projectExamScreenshots(rawTc, includeData) {
  const list = Array.isArray(rawTc && rawTc.exam_screenshots) ? rawTc.exam_screenshots : [];
  if (!includeData) return [];
  return list.map((item) => projectMediaMeta(item)).filter(Boolean);
}

function projectTeachingSchedule(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
  return {
    month: entry.month,
    file: entry.file ? projectMediaMeta(entry.file) : null,
    rows: Array.isArray(entry.rows) ? entry.rows : [],
    note: entry.note || '',
    updatedAt: entry.updatedAt || '',
    updatedBy: entry.updatedBy || '',
  };
}

function projectTeachingSchedulesMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  Object.entries(raw).forEach(([month, value]) => {
    if (value == null) return;
    out[month] = projectTeachingSchedule(value);
  });
  return out;
}

function projectMeetingRecord(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
  return {
    id: entry.id,
    date: entry.date,
    month: entry.month,
    title: entry.title || '',
    photos: (Array.isArray(entry.photos) ? entry.photos : []).map((item) => projectMediaMeta(item)).filter(Boolean),
    minutesText: entry.minutesText || '',
    minutesFile: entry.minutesFile ? projectMediaMeta(entry.minutesFile) : null,
    updatedAt: entry.updatedAt || '',
    updatedBy: entry.updatedBy || '',
  };
}

function projectMgmtMeetingsMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  Object.entries(raw).forEach(([id, value]) => {
    if (value == null) return;
    out[id] = projectMeetingRecord(value);
  });
  return out;
}

function scheduleHasEvidence(entry) {
  if (!entry || typeof entry !== 'object') return false;
  return Boolean((entry.file && (entry.file.data || entry.file.mediaAvailable)) || (Array.isArray(entry.rows) && entry.rows.length) || String(entry.note || '').trim());
}

function isDateKey(value) {
  return /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(value || ''));
}

function sanitizeMeetingPhoto(raw, index, existing) {
  const shot = sanitizeExamScreenshot(raw, index, existing);
  shot.name = String((raw && raw.name) || (existing && existing.name) || `钉钉会议拍照${index + 1}`).slice(0, 120);
  return shot;
}

function sanitizeMeetingRecord(raw, existing) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw evidenceError('教管会议记录格式无效');
  }
  const date = String(raw.date || '').trim();
  if (!isDateKey(date)) throw evidenceError('会议日期无效，请使用 YYYY-MM-DD');
  const photosIn = Array.isArray(raw.photos) ? raw.photos : [];
  if (photosIn.length > MEETING_PHOTO_MAX_COUNT) {
    throw evidenceError(`每次会议最多 ${MEETING_PHOTO_MAX_COUNT} 张钉钉视频会议拍照`);
  }
  const existingPhotos = existing && Array.isArray(existing.photos) ? existing.photos : [];
  const photos = photosIn.map((item, index) => sanitizeMeetingPhoto(item, index, findExistingMedia(existingPhotos, item, index)));
  const minutesText = String(raw.minutesText || raw.minutes || '').trim().slice(0, MEETING_MINUTES_MAX_CHARS);
  const minutesFile = raw.minutesFile == null ? null : sanitizeScheduleFile(raw.minutesFile, existing && existing.minutesFile);
  const title = String(raw.title || '').trim().slice(0, 80);
  if (!photos.length && !minutesText && !minutesFile && !title) {
    throw evidenceError('请至少填写会议主题、拍照或会议纪要');
  }
  const id = String(raw.id || `meet_${date}`).slice(0, 48);
  return {
    id,
    date,
    month: date.slice(0, 7),
    title,
    photos,
    minutesText,
    minutesFile,
    updatedAt: String(raw.updatedAt || '').slice(0, 40),
    updatedBy: String(raw.updatedBy || '').slice(0, 32),
  };
}

function sanitizeMgmtMeetingsMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const entries = Object.entries(raw);
  if (entries.length > MEETING_MAX_COUNT) {
    throw evidenceError(`教管会议记录最多保存 ${MEETING_MAX_COUNT} 次`);
  }
  entries.forEach(([key, value]) => {
    if (value == null) return;
    const clean = sanitizeMeetingRecord({ ...value, id: value.id || key });
    out[clean.id] = clean;
  });
  return out;
}

module.exports = {
  EXAM_SHOT_MAX_COUNT,
  EXAM_SHOT_MAX_BYTES,
  SCHEDULE_FILE_MAX_BYTES,
  SCHEDULE_ROW_MAX,
  MEETING_PHOTO_MAX_COUNT,
  MEETING_MAX_COUNT,
  MEETING_MINUTES_MAX_CHARS,
  IMAGE_MIMES,
  SCHEDULE_MIMES,
  parseDataUrl,
  mediaPayload,
  sanitizeExamScreenshots,
  sanitizeTeachingSchedule,
  sanitizeTeachingSchedulesMap,
  projectMediaMeta,
  projectExamScreenshots,
  projectTeachingSchedule,
  projectTeachingSchedulesMap,
  projectMeetingRecord,
  projectMgmtMeetingsMap,
  scheduleHasEvidence,
  isDateKey,
  sanitizeMeetingRecord,
  sanitizeMgmtMeetingsMap,
};
