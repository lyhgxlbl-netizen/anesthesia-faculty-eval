'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { createLocalStore } = require('./storage');
const {
  createHandler,
  EVAL_OPEN_AT,
  MGMT_EVAL_OPEN_AT,
} = require('./core');
const { SUPERVISION_FORMS, parseSupervisionSpreadsheet, parseSupervisionText, buildSupervisionCsv } = require('../../../docs/supervision_sheet.js');

function jsonBody(res) {
  return res.body ? JSON.parse(res.body) : {};
}

function entryFor(meta, summary) {
  const scores = meta.items.map((item, index) => (index === 0 ? Math.max(0, item.max - 1) : item.max));
  const remarks = meta.items.map((_, index) => (index === 0 ? '准备充分，重点清楚' : ''));
  return {
    date: '2026-11-18',
    topic: '气道管理教学',
    speaker: '黄晓敏',
    supervisor: '林立',
    scores,
    remarks,
    summary,
    total: Math.round(scores.reduce((sum, n) => sum + n, 0) * 10) / 10,
  };
}

function rowsFor(meta, entry) {
  const e = entry || {};
  const scores = Array.isArray(e.scores) ? e.scores : [];
  const remarks = Array.isArray(e.remarks) ? e.remarks : [];
  return [
    [meta.title],
    ['教学活动时间', e.date || '', '主讲老师', e.speaker || '', '督导老师', e.supervisor || ''],
    ['课件内容', e.topic || ''],
    ['序号', '考核项目', '标准分值', '实际得分', '备注'],
    ...meta.items.map((item, index) => [item.no, item.text, item.max, scores[index] == null ? '' : scores[index], remarks[index] || '']),
    ['合计', '', 100, e.total == null ? '' : e.total, ''],
    ['已有优势与须改进的不足', e.summary || ''],
  ];
}

function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colName(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function u16(n) {
  const buf = Buffer.alloc(2);
  buf.writeUInt16LE(n);
  return buf;
}

function u32(n) {
  const buf = Buffer.alloc(4);
  buf.writeUInt32LE(n);
  return buf;
}

function buildZipBuffer(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  Object.entries(files).forEach(([name, content]) => {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const comp = zlib.deflateRawSync(raw);
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.concat([
      u32(0x04034b50), u16(20), u16(0), u16(8), u16(0), u16(0), u32(0),
      u32(comp.length), u32(raw.length), u16(nameBuf.length), u16(0), nameBuf, comp,
    ]);
    const central = Buffer.concat([
      u32(0x02014b50), u16(20), u16(20), u16(0), u16(8), u16(0), u16(0), u32(0),
      u32(comp.length), u32(raw.length), u16(nameBuf.length), u16(0), u16(0),
      u16(0), u16(0), u32(0), u32(offset), nameBuf,
    ]);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  });
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.concat([
    u32(0x06054b50), u16(0), u16(0), u16(centrals.length), u16(centrals.length),
    u32(centralBuf.length), u32(offset), u16(0),
  ]);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

function buildXlsx(rows) {
  const shared = [];
  const indexOf = (value) => {
    const text = String(value);
    let at = shared.indexOf(text);
    if (at < 0) { shared.push(text); at = shared.length - 1; }
    return at;
  };
  const cells = [];
  rows.forEach((row, r) => {
    const bits = [];
    row.forEach((value, c) => {
      if (value == null || value === '') return;
      const ref = `${colName(c)}${r + 1}`;
      if (typeof value === 'number') bits.push(`<c r="${ref}"><v>${value}</v></c>`);
      else bits.push(`<c r="${ref}" t="s"><v>${indexOf(value)}</v></c>`);
    });
    if (bits.length) cells.push(`<row r="${r + 1}">${bits.join('')}</row>`);
  });
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${cells.join('')}</sheetData></worksheet>`;
  const sharedXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">${shared.map((text) => `<si><t xml:space="preserve">${xmlEscape(text)}</t></si>`).join('')}</sst>`;
  return buildZipBuffer({
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>',
    'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="督导" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': sheet,
    'xl/sharedStrings.xml': sharedXml,
  });
}

function buildOds(rows) {
  const rowXml = rows.map((row) => `<table:table-row>${row.map((cell) => `<table:table-cell office:value-type="string"><text:p>${xmlEscape(cell == null ? '' : cell)}</text:p></table:table-cell>`).join('')}</table:table-row>`).join('');
  const contentXml = `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:spreadsheet><table:table table:name="督导表">${rowXml}</table:table></office:spreadsheet></office:body></office:document-content>`;
  return buildZipBuffer({
    mimetype: 'application/vnd.oasis.opendocument.spreadsheet',
    'content.xml': contentXml,
  });
}

function buildDocx(meta, entry) {
  const p = (txt) => `<w:p><w:r><w:t>${xmlEscape(txt)}</w:t></w:r></w:p>`;
  const rows = [
    ['序号', '考核项目', '标准分值', '实际得分', '备注'],
    ...meta.items.map((item, idx) => [item.no, item.text, item.max, entry.scores[idx], entry.remarks[idx] || '']),
    ['合计', '', 100, entry.total, ''],
  ];
  const trXml = rows.map((row) => `<w:tr>${row.map((cell) => `<w:tc><w:p><w:r><w:t>${xmlEscape(cell == null ? '' : cell)}</w:t></w:r></w:p></w:tc>`).join('')}</w:tr>`).join('');
  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
${p(meta.title)}
${p(`教学活动时间：${entry.date}   主讲老师：${entry.speaker}   督导老师：${entry.supervisor}`)}
${p(`课件内容：${entry.topic}`)}
<w:tbl>${trXml}</w:tbl>
${p(`已有优势与须改进的不足：${entry.summary}`)}
</w:body></w:document>`;
  return buildZipBuffer({
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
    'word/document.xml': docXml,
  });
}

function buildHtmlTable(rows) {
  const trs = rows.map((row) => `<tr>${row.map((c) => `<td>${xmlEscape(c == null ? '' : c)}</td>`).join('')}</tr>`).join('\n');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><table>${trs}</table></body></html>`;
}

function biffRec(type, data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data || []);
  return Buffer.concat([u16(type), u16(buf.length), buf]);
}

function biffString16(str) {
  const s = String(str || '');
  const textBuf = Buffer.from(s, 'utf16le');
  return Buffer.concat([u16(s.length), Buffer.from([1]), textBuf]);
}

function buildBiff8Xls(rows) {
  const shared = [];
  const sstIdx = (val) => {
    const s = String(val);
    let idx = shared.indexOf(s);
    if (idx < 0) { shared.push(s); idx = shared.length - 1; }
    return idx;
  };
  const cellRecs = [];
  rows.forEach((row, r) => {
    row.forEach((val, c) => {
      if (val == null || val === '') return;
      if (typeof val === 'number') {
        const b = Buffer.alloc(14);
        b.writeUInt16LE(r, 0);
        b.writeUInt16LE(c, 2);
        b.writeUInt16LE(0, 4);
        b.writeDoubleLE(val, 6);
        cellRecs.push(biffRec(0x0203, b));
      } else {
        const b = Buffer.alloc(10);
        b.writeUInt16LE(r, 0);
        b.writeUInt16LE(c, 2);
        b.writeUInt16LE(0, 4);
        b.writeUInt32LE(sstIdx(val), 6);
        cellRecs.push(biffRec(0x00fd, b));
      }
    });
  });

  const sstParts = [u32(shared.length), u32(shared.length), ...shared.map(biffString16)];
  const bofGlobals = Buffer.alloc(16);
  bofGlobals.writeUInt16LE(0x0600, 0);
  bofGlobals.writeUInt16LE(0x0005, 2);
  const bofSheet = Buffer.alloc(16);
  bofSheet.writeUInt16LE(0x0600, 0);
  bofSheet.writeUInt16LE(0x0010, 2);

  const wb = Buffer.concat([
    biffRec(0x0809, bofGlobals),
    biffRec(0x00fc, Buffer.concat(sstParts)),
    biffRec(0x000a, Buffer.alloc(0)),
    biffRec(0x0809, bofSheet),
    ...cellRecs,
    biffRec(0x000a, Buffer.alloc(0)),
  ]);

  const secSize = 512;
  const wbSectors = Math.max(8, Math.ceil(wb.length / secSize)); // >= 4096 bytes so regular FAT is used
  const wbPad = Buffer.alloc(wbSectors * secSize);
  wb.copy(wbPad);

  const fatSec = Buffer.alloc(secSize, 0xff);
  fatSec.writeInt32LE(-3, 0); // sid 0 = FAT
  fatSec.writeInt32LE(-2, 4); // sid 1 = Directory
  for (let i = 0; i < wbSectors; i += 1) {
    fatSec.writeInt32LE(i === wbSectors - 1 ? -2 : 2 + i + 1, (2 + i) * 4);
  }

  const dirSec = Buffer.alloc(secSize, 0);
  const writeDirEntry = (idx, name, type, startSid, size) => {
    const off = idx * 128;
    const nBuf = Buffer.from(`${name}\0`, 'utf16le');
    nBuf.copy(dirSec, off);
    dirSec.writeUInt16LE(nBuf.length, off + 0x40);
    dirSec[off + 0x42] = type;
    dirSec[off + 0x43] = 1;
    dirSec.writeInt32LE(-1, off + 0x44);
    dirSec.writeInt32LE(-1, off + 0x48);
    dirSec.writeInt32LE(idx === 0 ? 1 : -1, off + 0x4c);
    dirSec.writeInt32LE(startSid, off + 0x74);
    dirSec.writeUInt32LE(size, off + 0x78);
  };
  writeDirEntry(0, 'Root Entry', 5, -2, 0);
  writeDirEntry(1, 'Workbook', 2, 2, wb.length);

  const hdr = Buffer.alloc(secSize, 0);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(hdr, 0);
  hdr.writeUInt16LE(0x003e, 0x18);
  hdr.writeUInt16LE(0x0003, 0x1a);
  hdr.writeUInt16LE(0xfffe, 0x1c);
  hdr.writeUInt16LE(9, 0x1e);
  hdr.writeUInt16LE(6, 0x20);
  hdr.writeUInt32LE(1, 0x2c); // FAT sector count
  hdr.writeInt32LE(1, 0x30); // Dir start sid
  hdr.writeUInt32LE(4096, 0x38);
  hdr.writeInt32LE(-2, 0x3c);
  hdr.writeInt32LE(-2, 0x44);
  for (let i = 0; i < 109; i += 1) hdr.writeInt32LE(-1, 0x4c + i * 4);
  hdr.writeInt32LE(0, 0x4c); // FAT sector at sid 0

  return Buffer.concat([hdr, fatSec, dirSec, wbPad]);
}

function buildTextPdf(rows) {
  const charToGid = new Map();
  const gidToChar = [];
  const encodeHex = (str) => {
    let hex = '';
    for (const ch of String(str || '')) {
      if (!charToGid.has(ch)) {
        gidToChar.push(ch);
        charToGid.set(ch, gidToChar.length);
      }
      hex += charToGid.get(ch).toString(16).padStart(4, '0').toUpperCase();
    }
    return `<${hex}>`;
  };

  const lines = ['BT', '/F1 10 Tf'];
  rows.forEach((row, rIdx) => {
    const y = 780 - rIdx * 16;
    row.forEach((cell, cIdx) => {
      const txt = String(cell == null ? '' : cell).trim();
      if (!txt) return;
      const x = 40 + cIdx * 95;
      lines.push(`1 0 0 1 ${x} ${y} Tm ${encodeHex(txt)} Tj`);
    });
  });
  lines.push('ET');
  const contentComp = zlib.deflateSync(Buffer.from(lines.join('\n'), 'latin1'));

  const bfEntries = gidToChar.map((ch, idx) => {
    const gid = (idx + 1).toString(16).padStart(4, '0').toUpperCase();
    const uni = ch.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase();
    return `<${gid}> <${uni}>`;
  }).join('\n');
  const cmapStr = `/CIDInit /ProcSet findresource begin
12 dict begin begincmap
1 begincodespacerange <0001> <FFFF> endcodespacerange
${gidToChar.length} beginbfchar
${bfEntries}
endbfchar
endcmap CMapName currentdict /CMap defineresource pop end end`;
  const cmapComp = zlib.deflateSync(Buffer.from(cmapStr, 'latin1'));

  const objs = [
    Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'),
    Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'),
    Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n'),
    Buffer.from('4 0 obj\n<< /Type /Font /Subtype /Type0 /BaseFont /TestCJK /Encoding /Identity-H /ToUnicode 6 0 R >>\nendobj\n'),
    Buffer.concat([
      Buffer.from(`5 0 obj\n<< /Length ${contentComp.length} /Filter /FlateDecode >>\nstream\n`),
      contentComp,
      Buffer.from('\nendstream\nendobj\n'),
    ]),
    Buffer.concat([
      Buffer.from(`6 0 obj\n<< /Length ${cmapComp.length} /Filter /FlateDecode >>\nstream\n`),
      cmapComp,
      Buffer.from('\nendstream\nendobj\n'),
    ]),
  ];
  return Buffer.concat([Buffer.from('%PDF-1.4\n'), ...objs, Buffer.from('%%EOF\n')]);
}

function buildScannedPdf() {
  const content = Buffer.from('q 500 0 0 700 40 50 cm /Im1 Do Q\n', 'latin1');
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n'),
    Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'),
    Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'),
    Buffer.from('3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n'),
    Buffer.concat([Buffer.from(`4 0 obj\n<< /Length ${content.length} >>\nstream\n`), content, Buffer.from('\nendstream\nendobj\n')]),
    Buffer.from('%%EOF\n'),
  ]);
}

function buildGbkMinimalRoundsCsv(entry) {
  const gbk = {
    title: [0xce, 0xc2, 0xd6, 0xdd, 0xca, 0xd0, 0xd6, 0xd0, 0xd0, 0xc4, 0xd2, 0xbd, 0xd4, 0xba, 0xbd, 0xcc, 0xd1, 0xa7, 0xb2, 0xe9, 0xb7, 0xbf, 0xbf, 0xbc, 0xba, 0xcb, 0xc6, 0xc0, 0xb7, 0xd6, 0xb1, 0xed],
    date: [0xbd, 0xcc, 0xd1, 0xa7, 0xbb, 0xee, 0xb6, 0xaf, 0xca, 0xb1, 0xbc, 0xe4],
    speakerL: [0xd6, 0xf7, 0xbd, 0xb2, 0xc0, 0xcf, 0xca, 0xa6],
    speakerV: [0xbb, 0xc6, 0xcf, 0xfe, 0xc3, 0xf4],
    supL: [0xb6, 0xbd, 0xb5, 0xbc, 0xc0, 0xcf, 0xca, 0xa6],
    supV: [0xc1, 0xd6, 0xc1, 0xa2],
    topicL: [0xbf, 0xce, 0xbc, 0xfe, 0xc4, 0xda, 0xc8, 0xdd],
    topicV: [0xc6, 0xf8, 0xb5, 0xc0, 0xb9, 0xdc, 0xc0, 0xed],
    no: [0xd0, 0xf2, 0xba, 0xc5],
    item: [0xbf, 0xbc, 0xba, 0xcb, 0xcf, 0xee, 0xc4, 0xbf],
    max: [0xb1, 0xea, 0xd7, 0xbc, 0xb7, 0xd6, 0xd6, 0xb5],
    score: [0xca, 0xb5, 0xbc, 0xca, 0xb5, 0xc3, 0xb7, 0xd6],
    remarkL: [0xb1, 0xb8, 0xd7, 0xa2],
    remarkV: [0xd7, 0xbc, 0xb1, 0xb8, 0xb3, 0xe4, 0xb7, 0xd6],
    total: [0xba, 0xcf, 0xbc, 0xc6],
    sumL: [0xd2, 0xd1, 0xd3, 0xd0, 0xd3, 0xc5, 0xca, 0xc6, 0xd3, 0xeb, 0xd0, 0xeb, 0xb8, 0xc4, 0xbd, 0xf8, 0xb5, 0xc4, 0xb2, 0xbb, 0xd7, 0xe3],
    sumV: [0xcc, 0xf5, 0xc0, 0xed, 0xc7, 0xe5, 0xb3, 0xfe],
  };
  const b = (k) => Buffer.from(gbk[k]);
  const a = (s) => Buffer.from(String(s), 'ascii');
  const comma = a(',');
  const nl = a('\n');
  const lines = [
    b('title'),
    Buffer.concat([b('date'), comma, a(entry.date), comma, b('speakerL'), comma, b('speakerV'), comma, b('supL'), comma, b('supV')]),
    Buffer.concat([b('topicL'), comma, b('topicV')]),
    Buffer.concat([b('no'), comma, b('item'), comma, b('max'), comma, b('score'), comma, b('remarkL')]),
    ...SUPERVISION_FORMS.rounds.items.map((it, idx) => Buffer.concat([
      a(it.no), comma, b('item'), a(it.no), comma, a(it.max), comma, a(entry.scores[idx]), comma, idx === 0 ? b('remarkV') : a(''),
    ])),
    Buffer.concat([b('total'), comma, a(''), comma, a(100), comma, a(entry.total), comma, a('')]),
    Buffer.concat([b('sumL'), comma, b('sumV')]),
  ];
  return Buffer.concat(lines.flatMap((ln, i) => (i ? [nl, ln] : [ln])));
}

async function run() {
  assert.strictEqual(EVAL_OPEN_AT, '2026-12-24T16:00:00.000Z');
  assert.strictEqual(MGMT_EVAL_OPEN_AT, '2026-12-13T16:00:00.000Z');
  assert.strictEqual(SUPERVISION_FORMS.rounds.items.length, 21);
  assert.strictEqual(SUPERVISION_FORMS.caseDisc.items.length, 19);

  const rounds = SUPERVISION_FORMS.rounds;
  const caseDisc = SUPERVISION_FORMS.caseDisc;
  const roundsEntry = entryFor(rounds, '查房条理清楚，床旁反馈还要再具体。');
  const caseEntry = entryFor(caseDisc, '讨论能展开鉴别，时间分配偏紧。');

  const roundsCsv = buildSupervisionCsv(rounds, roundsEntry);
  const parsedRounds = await parseSupervisionSpreadsheet({ fileName: '教学查房.csv', text: roundsCsv });
  assert.strictEqual(parsedRounds.ok, true, parsedRounds.error || '');
  assert.strictEqual(parsedRounds.forms.length, 1);
  assert.strictEqual(parsedRounds.forms[0].formKey, 'rounds');
  assert.deepStrictEqual(parsedRounds.forms[0].entry.scores, roundsEntry.scores);
  assert.strictEqual(parsedRounds.forms[0].entry.remarks[0], '准备充分，重点清楚');
  assert.strictEqual(parsedRounds.forms[0].entry.summary, roundsEntry.summary);
  assert.strictEqual(parsedRounds.forms[0].entry.topic, '气道管理教学');
  assert.strictEqual(parsedRounds.forms[0].entry.speaker, '黄晓敏');
  assert.strictEqual(parsedRounds.forms[0].entry.supervisor, '林立');
  assert.strictEqual(parsedRounds.forms[0].entry.total, roundsEntry.total);

  const parsedCase = await parseSupervisionSpreadsheet({ fileName: '病例讨论.csv', text: buildSupervisionCsv(caseDisc, caseEntry) });
  assert.strictEqual(parsedCase.ok, true, parsedCase.error || '');
  assert.strictEqual(parsedCase.forms[0].formKey, 'caseDisc');
  assert.strictEqual(parsedCase.forms[0].entry.scores.length, 19);
  assert.strictEqual(parsedCase.forms[0].entry.summary, caseEntry.summary);

  const blank = await parseSupervisionSpreadsheet({ fileName: '空表.csv', text: buildSupervisionCsv(rounds, {}) });
  assert.strictEqual(blank.ok, false);
  assert.match(blank.error, /没有读到分数/);
  assert.match(blank.error, /未生成督导表格/);

  const scoresOnly = { ...roundsEntry, remarks: rounds.items.map(() => ''), summary: '' };
  const noComment = await parseSupervisionSpreadsheet({ fileName: '只有分数.csv', text: buildSupervisionCsv(rounds, scoresOnly) });
  assert.strictEqual(noComment.ok, false);
  assert.match(noComment.error, /没有读到评价内容/);
  assert.match(noComment.error, /未生成督导表格/);

  const summaryOnly = { ...roundsEntry, remarks: rounds.items.map(() => '') };
  const withSummary = await parseSupervisionSpreadsheet({ fileName: '总评.csv', text: buildSupervisionCsv(rounds, summaryOnly) });
  assert.strictEqual(withSummary.ok, true, withSummary.error || '');
  assert.strictEqual(withSummary.forms[0].entry.summary, roundsEntry.summary);

  const missing = { ...roundsEntry, scores: roundsEntry.scores.slice() };
  missing.scores[4] = '';
  const missingParsed = await parseSupervisionSpreadsheet({ fileName: '缺项.csv', text: buildSupervisionCsv(rounds, missing) });
  assert.strictEqual(missingParsed.ok, false);
  assert.match(missingParsed.error, /第 5 项没有读到分数/);

  const tooHigh = { ...roundsEntry, scores: roundsEntry.scores.slice() };
  tooHigh.scores[0] = rounds.items[0].max + 1;
  const highParsed = await parseSupervisionSpreadsheet({ fileName: '超分.csv', text: buildSupervisionCsv(rounds, tooHigh) });
  assert.strictEqual(highParsed.ok, false);
  assert.match(highParsed.error, /超出标准分值/);

  const totalOnly = await parseSupervisionSpreadsheet({ fileName: '总分.json', text: JSON.stringify({ form: 'rounds', total: 93 }) });
  assert.strictEqual(totalOnly.ok, false);
  assert.match(totalOnly.error, /只读到总分/);

  const pdf = await parseSupervisionSpreadsheet({ fileName: '2026-12_督导_93分.pdf', text: '' });
  assert.strictEqual(pdf.ok, false);
  assert.match(pdf.error, /未生成督导表格/);

  const jsonOk = await parseSupervisionSpreadsheet({
    fileName: 'rounds.json',
    text: JSON.stringify({
      form: 'rounds',
      date: roundsEntry.date,
      topic: roundsEntry.topic,
      speaker: roundsEntry.speaker,
      supervisor: roundsEntry.supervisor,
      summary: roundsEntry.summary,
      scores: roundsEntry.scores,
      remarks: roundsEntry.remarks,
    }),
  });
  assert.strictEqual(jsonOk.ok, true, jsonOk.error || '');
  assert.deepStrictEqual(jsonOk.forms[0].entry.scores, roundsEntry.scores);

  const xlsx = buildXlsx(rowsFor(rounds, roundsEntry));
  const fromXlsx = await parseSupervisionSpreadsheet({ fileName: '教学查房.xlsx', bytes: xlsx });
  assert.strictEqual(fromXlsx.ok, true, fromXlsx.error || '');
  assert.deepStrictEqual(fromXlsx.forms[0].entry.scores, roundsEntry.scores);
  assert.strictEqual(fromXlsx.forms[0].entry.remarks[0], '准备充分，重点清楚');
  assert.strictEqual(fromXlsx.forms[0].entry.summary, roundsEntry.summary);
  assert.strictEqual(fromXlsx.forms[0].entry.topic, '气道管理教学');

  // 1. Text PDF (FlateDecode + ToUnicode CJK CMap)
  const pdfBytes = buildTextPdf(rowsFor(rounds, roundsEntry));
  const fromPdf = await parseSupervisionSpreadsheet({ fileName: '教学查房_黄晓敏.pdf', bytes: pdfBytes });
  assert.strictEqual(fromPdf.ok, true, fromPdf.error || '');
  assert.strictEqual(fromPdf.forms[0].formKey, 'rounds');
  assert.deepStrictEqual(fromPdf.forms[0].entry.scores, roundsEntry.scores);
  assert.strictEqual(fromPdf.forms[0].entry.remarks[0], '准备充分，重点清楚');
  assert.strictEqual(fromPdf.forms[0].entry.summary, roundsEntry.summary);
  assert.strictEqual(fromPdf.forms[0].entry.total, roundsEntry.total);

  // 2. Blank Text PDF (only standard max scores, no actual scores) -> MUST NOT fabricate
  const blankPdfBytes = buildTextPdf(rowsFor(rounds, {}));
  const fromBlankPdf = await parseSupervisionSpreadsheet({ fileName: '空白教学查房.pdf', bytes: blankPdfBytes });
  assert.strictEqual(fromBlankPdf.ok, false);
  assert.match(fromBlankPdf.error, /未生成督导表格/);

  // 3. Scanned / Image-only PDF -> assisted review flag
  const scannedPdfBytes = buildScannedPdf();
  const fromScannedPdf = await parseSupervisionSpreadsheet({ fileName: '扫描病例讨论.pdf', bytes: scannedPdfBytes });
  assert.strictEqual(fromScannedPdf.ok, false);
  assert.strictEqual(fromScannedPdf.needsManualReview, true);
  assert.strictEqual(fromScannedPdf.sourceKind, 'pdf_scanned');
  assert.strictEqual(fromScannedPdf.detectedFormKey, 'caseDisc');

  // 4. Image upload -> assisted review flag + filename form detection
  const fromImg = await parseSupervisionSpreadsheet({
    fileName: '教学查房_林立.jpg',
    mimeType: 'image/jpeg',
    bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]),
  });
  assert.strictEqual(fromImg.ok, false);
  assert.strictEqual(fromImg.needsManualReview, true);
  assert.strictEqual(fromImg.sourceKind, 'image');
  assert.strictEqual(fromImg.detectedFormKey, 'rounds');

  // 5. Word .docx (outside title/meta/summary + <w:tbl>)
  const docxBytes = buildDocx(caseDisc, caseEntry);
  const fromDocx = await parseSupervisionSpreadsheet({ fileName: '病例讨论.docx', bytes: docxBytes });
  assert.strictEqual(fromDocx.ok, true, fromDocx.error || '');
  assert.strictEqual(fromDocx.forms[0].formKey, 'caseDisc');
  assert.deepStrictEqual(fromDocx.forms[0].entry.scores, caseEntry.scores);
  assert.strictEqual(fromDocx.forms[0].entry.summary, caseEntry.summary);
  assert.strictEqual(fromDocx.forms[0].entry.topic, '气道管理教学');

  // 6. Binary OLE2 BIFF8 .xls
  const biffXlsBytes = buildBiff8Xls(rowsFor(rounds, roundsEntry));
  const fromBiffXls = await parseSupervisionSpreadsheet({ fileName: '教学查房.xls', bytes: biffXlsBytes });
  assert.strictEqual(fromBiffXls.ok, true, fromBiffXls.error || '');
  assert.strictEqual(fromBiffXls.forms[0].formKey, 'rounds');
  assert.deepStrictEqual(fromBiffXls.forms[0].entry.scores, roundsEntry.scores);
  assert.strictEqual(fromBiffXls.forms[0].entry.total, roundsEntry.total);

  // 7. HTML disguised as .xls
  const htmlXls = buildHtmlTable(rowsFor(caseDisc, caseEntry));
  const fromHtmlXls = await parseSupervisionSpreadsheet({ fileName: '病例讨论导出.xls', bytes: Buffer.from(htmlXls, 'utf8') });
  assert.strictEqual(fromHtmlXls.ok, true, fromHtmlXls.error || '');
  assert.strictEqual(fromHtmlXls.forms[0].formKey, 'caseDisc');
  assert.deepStrictEqual(fromHtmlXls.forms[0].entry.scores, caseEntry.scores);

  // 8. OpenDocument .ods
  const odsBytes = buildOds(rowsFor(rounds, roundsEntry));
  const fromOds = await parseSupervisionSpreadsheet({ fileName: '教学查房.ods', bytes: odsBytes });
  assert.strictEqual(fromOds.ok, true, fromOds.error || '');
  assert.deepStrictEqual(fromOds.forms[0].entry.scores, roundsEntry.scores);

  // 9. GB18030/GBK encoded CSV bytes
  const gbkCsvBytes = buildGbkMinimalRoundsCsv(roundsEntry);
  const fromGbkCsv = await parseSupervisionSpreadsheet({ fileName: '教学查房_gbk.csv', bytes: gbkCsvBytes });
  assert.strictEqual(fromGbkCsv.ok, true, fromGbkCsv.error || '');
  assert.deepStrictEqual(fromGbkCsv.forms[0].entry.scores, roundsEntry.scores);
  assert.strictEqual(fromGbkCsv.forms[0].entry.remarks[0], '准备充分');
  assert.strictEqual(fromGbkCsv.forms[0].entry.summary, '条理清楚');

  // 10. OCR / plain text paste (full and partial draft)
  const ocrFullText = [
    rounds.title,
    `教学活动时间：${roundsEntry.date}  主讲老师：${roundsEntry.speaker}  督导老师：${roundsEntry.supervisor}`,
    `课件内容：${roundsEntry.topic}`,
    ...rounds.items.map((it, idx) => `${it.no}. ${it.text} ${it.max} ${roundsEntry.scores[idx]}${roundsEntry.remarks[idx] ? ' ' + roundsEntry.remarks[idx] : ''}`),
    `已有优势与须改进的不足：${roundsEntry.summary}`,
  ].join('\n');
  const fromOcrFull = parseSupervisionText(ocrFullText);
  assert.strictEqual(fromOcrFull.ok, true, fromOcrFull.error || '');
  assert.deepStrictEqual(fromOcrFull.forms[0].entry.scores, roundsEntry.scores);
  const fromOcrViaSpreadsheet = await parseSupervisionSpreadsheet({
    fileName: 'ocr.txt',
    text: ocrFullText,
    preferredFormKey: 'rounds',
  });
  assert.strictEqual(fromOcrViaSpreadsheet.ok, true, fromOcrViaSpreadsheet.error || '');
  assert.deepStrictEqual(fromOcrViaSpreadsheet.forms[0].entry.scores, roundsEntry.scores);

  const ocrPartialText = [
    rounds.title,
    ...rounds.items.slice(0, 18).map((it, idx) => `${it.no}. ${it.text} 实际得分 ${roundsEntry.scores[idx]}`),
  ].join('\n');
  const fromOcrPartial = parseSupervisionText(ocrPartialText);
  assert.strictEqual(fromOcrPartial.ok, false);
  assert.ok(fromOcrPartial.draft, 'expected partial draft');
  assert.strictEqual(fromOcrPartial.draft.recognizedCount, 18);
  assert.deepStrictEqual(fromOcrPartial.draft.missingNos, [19, 20, 21]);

  const pagesHtml = fs.readFileSync(path.join(__dirname, '../../../docs/index.html'), 'utf8');
  assert.match(pagesHtml, /supervision_sheet\.js/);
  assert.match(pagesHtml, /查看下载/);
  assert.match(pagesHtml, /id="sup-view-month"/);
  assert.match(pagesHtml, /function openSupervisionView\(formKey\)/);
  assert.match(pagesHtml, /未生成督导表格/);
  assert.match(pagesHtml, /id="sup-view-\$\{formKey\}"/);
  assert.match(pagesHtml, /class="btn btn-sm" onclick="openSupervisionView/);
  assert.match(pagesHtml, /item-box[\s\S]{0,500}id="sup-view-month"/);
  assert.doesNotMatch(pagesHtml, /id="sup-view-\$\{formKey\}"[^>]*disabled/);
  assert.match(pagesHtml, /id="sup-entry-\$\{formKey\}"[^>]*\$\{disabled\}/);
  assert.match(pagesHtml, /id="tc-super-file"[^>]*accept="[^"]*\.pdf[^"]*image\/\*/);
  assert.match(pagesHtml, /id="sup-modal-file"[^>]*accept="[^"]*\.pdf[^"]*image\/\*/);
  assert.doesNotMatch(pagesHtml, /id="admin-period-progress"[\s\S]{0,1200}尚未评价：/);
  assert.match(pagesHtml, /const isMonthPeriod = periodKind === 'month';/);
  assert.match(pagesHtml, /已评 <strong>\$\{cov\.done\}<\/strong> 位，未评 <strong>\$\{cov\.missing\.length\}<\/strong> 位/);
  assert.doesNotMatch(pagesHtml, /id="admin-period-progress"[\s\S]{0,1200}待评/);
  assert.match(pagesHtml, /2026-12-24T16:00:00\.000Z/);
  assert.match(pagesHtml, /2026-12-13T16:00:00\.000Z/);
  assert.match(pagesHtml, /2026-12-14 00:00/);
  assert.match(pagesHtml, /2026-12-25 00:00/);

  process.env.AEVAL_MGMT_OPEN_AT = '2020-01-01T00:00:00.000Z';
  const store = createLocalStore(null);
  const handle = createHandler(store);
  const xu = jsonBody(await handle({
    method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2006022', password: '88888888' },
  }));
  const ethics = await handle({
    method: 'POST', path: '/table-c/module', headers: { 'X-Eval-Token': xu.token },
    bodyObj: {
      fid: 5, module: 'ethics', period_kind: 'month', month: '2026-12',
      data: { ethics_deduct: 0, ethics_note: '原有师德备注不要改' },
    },
  });
  assert.strictEqual(ethics.statusCode, 200, jsonBody(ethics).error || '');

  const lin = jsonBody(await handle({
    method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2010384', password: '88888888' },
  }));
  const headers = { 'X-Eval-Token': lin.token };
  const november = await handle({
    method: 'POST', path: '/table-c/module', headers,
    bodyObj: {
      fid: 5, module: 'supervision', period_kind: 'month', month: '2026-11',
      data: {
        super_raw: '未评分',
        super_note: '十一月已有评价',
        super_forms: {
          '2026-11': {
            caseDisc: {
              ...caseEntry,
              scores: caseEntry.scores,
              remarks: caseEntry.remarks,
              summary: '十一月病例讨论评价',
            },
          },
        },
      },
    },
  });
  assert.strictEqual(november.statusCode, 200, jsonBody(november).error || '');

  const december = await handle({
    method: 'POST', path: '/table-c/module', headers,
    bodyObj: {
      fid: 5, module: 'supervision', period_kind: 'month', month: '2026-12',
      data: {
        super_raw: '未评分',
        super_note: parsedRounds.forms[0].entry.summary,
        super_forms: { '2026-12': { rounds: parsedRounds.forms[0].entry } },
      },
    },
  });
  assert.strictEqual(december.statusCode, 200, jsonBody(december).error || '');
  const saved = jsonBody(december).state.tableC['5'];
  assert.strictEqual(saved.ethics_note, '原有师德备注不要改');
  assert.deepStrictEqual(saved.super_forms['2026-12'].rounds.scores, roundsEntry.scores);
  assert.strictEqual(saved.super_forms['2026-12'].rounds.remarks[0], '准备充分，重点清楚');
  assert.strictEqual(saved.super_forms['2026-12'].rounds.summary, roundsEntry.summary);
  assert.strictEqual(saved.super_forms['2026-11'].caseDisc.summary, '十一月病例讨论评价');
  assert.strictEqual(saved.super_forms['2026-11'].caseDisc.scores.length, 19);
  assert.notStrictEqual(saved.super_raw, '未评分');

  const viewerLogin = jsonBody(await handle({
    method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2004868', password: '88888888' },
  }));
  const seen = viewerLogin.state.tableC['5'].super_forms['2026-12'].rounds;
  assert.strictEqual(seen.summary, roundsEntry.summary);
  assert.deepStrictEqual(seen.scores, roundsEntry.scores);
  assert.strictEqual(viewerLogin.state.tableC['5'].super_forms['2026-11'].caseDisc.summary, '十一月病例讨论评价');
  const denied = await handle({
    method: 'POST', path: '/table-c/module', headers: { 'X-Eval-Token': viewerLogin.token },
    bodyObj: {
      fid: 5, module: 'supervision', period_kind: 'month', month: '2026-12',
      data: { super_raw: '1', super_note: '只读的人不该改掉', super_forms: { '2026-12': { rounds: null, caseDisc: null } } },
    },
  });
  assert.strictEqual(denied.statusCode, 403);
  assert.match(jsonBody(denied).error, /权限隔离/);
  const still = jsonBody(await handle({
    method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2010384', password: '88888888' },
  })).state.tableC['5'];
  assert.deepStrictEqual(still.super_forms['2026-12'].rounds.scores, roundsEntry.scores);
  assert.strictEqual(still.super_forms['2026-12'].rounds.summary, roundsEntry.summary);
  assert.strictEqual(still.ethics_note, '原有师德备注不要改');

  console.log('SUPERVISION SHEET TESTS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
