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
const { SUPERVISION_FORMS, parseSupervisionSpreadsheet, buildSupervisionCsv } = require('../../../docs/supervision_sheet.js');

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
  return [
    [meta.title],
    ['教学活动时间', entry.date, '主讲老师', entry.speaker, '督导老师', entry.supervisor],
    ['课件内容', entry.topic],
    ['序号', '考核项目', '标准分值', '实际得分', '备注'],
    ...meta.items.map((item, index) => [item.no, item.text, item.max, entry.scores[index], entry.remarks[index]]),
    ['合计', '', 100, entry.total, ''],
    ['已有优势与须改进的不足', entry.summary],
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
  const files = {
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>',
    'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="督导" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': sheet,
    'xl/sharedStrings.xml': sharedXml,
  };
  const locals = [];
  const centrals = [];
  let offset = 0;
  Object.entries(files).forEach(([name, text]) => {
    const raw = Buffer.from(text, 'utf8');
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
  assert.doesNotMatch(pagesHtml, /accept="[^"]*\.pdf/);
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
