/* Client-side evidence helpers: compress screenshots, parse CSV schedules. Zero CDN. */
(function (root) {
  const EXAM_SHOT_MAX_COUNT = 3;
  const EXAM_SHOT_MAX_BYTES = 120 * 1024;
  const SCHEDULE_FILE_MAX_BYTES = 280 * 1024;
  const SCHEDULE_ROW_MAX = 80;
  const MEETING_PHOTO_MAX_COUNT = 4;
  const IMAGE_MAX_EDGE = 1400;

  function dataUrlBytes(dataUrl) {
    const text = String(dataUrl || '');
    const comma = text.indexOf(',');
    if (comma < 0) return 0;
    const b64 = text.slice(comma + 1).replace(/\s+/g, '');
    return Math.floor(b64.length * 3 / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('读取文件失败'));
      reader.readAsDataURL(file);
    });
  }

  function loadImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('无法识别该图片，请改用 JPG / PNG 截图'));
      img.src = dataUrl;
    });
  }

  async function compressImageFile(file, maxBytes) {
    const limit = maxBytes || EXAM_SHOT_MAX_BYTES;
    const original = await readFileAsDataUrl(file);
    const img = await loadImage(original);
    const scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round((img.width || 1) * scale));
    const height = Math.max(1, Math.round((img.height || 1) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    let quality = 0.74;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    while (dataUrlBytes(dataUrl) > limit && quality > 0.46) {
      quality -= 0.08;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }
    if (dataUrlBytes(dataUrl) > limit) {
      throw new Error(`图片压缩后仍超过 ${Math.round(limit / 1024)}KB，请裁剪后再上传`);
    }
    return {
      name: String(file.name || '截图.jpg').replace(/\.[^.]+$/, '') + '.jpg',
      mime: 'image/jpeg',
      data: dataUrl,
      size: dataUrlBytes(dataUrl),
      uploadedAt: new Date().toISOString(),
    };
  }

  function parseCsvText(text) {
    const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
    if (!lines.length) return [];
    const split = (line) => {
      const cells = [];
      let cur = '';
      let quoted = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (quoted && line[i + 1] === '"') { cur += '"'; i++; }
          else quoted = !quoted;
        } else if ((ch === ',' || ch === '\t') && !quoted) {
          cells.push(cur.trim());
          cur = '';
        } else cur += ch;
      }
      cells.push(cur.trim());
      return cells;
    };
    const header = split(lines[0]).map((h) => h.replace(/\s+/g, ''));
    const idx = (names) => header.findIndex((h) => names.some((n) => h.includes(n)));
    const dateI = idx(['日期', '时间', 'date']);
    const kindI = idx(['类型', '活动', '授课', 'kind', 'type']);
    const teacherI = idx(['老师', '教师', '主讲', '带教', 'teacher']);
    const topicI = idx(['主题', '内容', '课题', 'topic']);
    const noteI = idx(['备注', '说明', 'note']);
    const hasHeader = [dateI, kindI, teacherI, topicI].some((n) => n >= 0);
    const start = hasHeader ? 1 : 0;
    const rows = [];
    for (let i = start; i < lines.length && rows.length < SCHEDULE_ROW_MAX; i++) {
      const cells = split(lines[i]);
      const row = hasHeader ? {
        date: dateI >= 0 ? (cells[dateI] || '') : (cells[0] || ''),
        kind: kindI >= 0 ? (cells[kindI] || '') : (cells[1] || ''),
        teacher: teacherI >= 0 ? (cells[teacherI] || '') : (cells[2] || ''),
        topic: topicI >= 0 ? (cells[topicI] || '') : (cells[3] || ''),
        note: noteI >= 0 ? (cells[noteI] || '') : (cells[4] || ''),
      } : {
        date: cells[0] || '', kind: cells[1] || '', teacher: cells[2] || '', topic: cells[3] || '', note: cells[4] || '',
      };
      if (row.date || row.kind || row.teacher || row.topic || row.note) rows.push(row);
    }
    return rows;
  }

  function guessMime(file) {
    const name = String(file && file.name || '').toLowerCase();
    const mime = String(file && file.type || '').toLowerCase();
    if (mime) return mime;
    if (name.endsWith('.png')) return 'image/png';
    if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
    if (name.endsWith('.webp')) return 'image/webp';
    if (name.endsWith('.pdf')) return 'application/pdf';
    if (name.endsWith('.csv')) return 'text/csv';
    if (name.endsWith('.xls')) return 'application/vnd.ms-excel';
    if (name.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (name.endsWith('.doc')) return 'application/msword';
    if (name.endsWith('.docx')) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    return 'application/octet-stream';
  }

  async function packScheduleFile(file) {
    const mime = guessMime(file);
    if (mime.startsWith('image/')) return compressImageFile(file, EXAM_SHOT_MAX_BYTES);
    if (file.size > SCHEDULE_FILE_MAX_BYTES) {
      throw new Error(`附件超过 ${Math.round(SCHEDULE_FILE_MAX_BYTES / 1024)}KB，请压缩或改传截图/CSV`);
    }
    const data = await readFileAsDataUrl(file);
    let packedMime = mime;
    if (data.startsWith('data:')) {
      const matched = data.match(/^data:([^;]+);/);
      if (matched) packedMime = matched[1];
    }
    const packed = {
      name: String(file.name || '授课安排').slice(0, 180),
      mime: packedMime,
      data: data.startsWith('data:') ? data.replace(/^data:[^;]+;/, `data:${packedMime};`) : data,
      size: file.size,
      uploadedAt: new Date().toISOString(),
    };
    if (packedMime === 'text/csv' || packedMime === 'text/plain' || String(file.name || '').toLowerCase().endsWith('.csv')) {
      packed.csvText = await file.text();
    }
    return packed;
  }

  root.EvidenceMedia = {
    EXAM_SHOT_MAX_COUNT,
    EXAM_SHOT_MAX_BYTES,
    SCHEDULE_FILE_MAX_BYTES,
    SCHEDULE_ROW_MAX,
    MEETING_PHOTO_MAX_COUNT,
    dataUrlBytes,
    compressImageFile,
    parseCsvText,
    packScheduleFile,
    readFileAsDataUrl,
  };
})(typeof window !== 'undefined' ? window : globalThis);
