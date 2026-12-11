(function (root) {
  'use strict';

  const SUPERVISION_FORMS = {
    rounds: {
      key: 'rounds', btnLabel: '教学查房',
      title: '温州市中心医院教学查房考核评分表（督导专家/同行评议使用）',
      shortTitle: '教学查房考核评分表',
      items: [
        { no: 1, text: '指导医师准备充分：资质符合要求；教学查房所需教学资料准备充分，将患者信息提前提供给住院医师', max: 6 },
        { no: 2, text: '教学目标明确，表达规范，教学查房时间分配合理，明确重点和难点', max: 6 },
        { no: 3, text: '选择的病例适合，与患者提前交流，并取得患者及家属知情同意', max: 4 },
        { no: 4, text: '教学查房的环境及设施符合要求，查体所需物品齐备', max: 4 },
        { no: 5, text: '示教室中指导医师与住院医师相互介绍，指导医师交代教学查房的目标、流程和时间安排、要求与注意事项', max: 5 },
        { no: 6, text: '主管住院医师脱稿汇报病例，内容全面、条理清晰、重点突出；指导医师床旁核实病史', max: 5 },
        { no: 7, text: '提出明确的体格检查要求，指导医师认真观察住院医师实施过程并示范', max: 5 },
        { no: 8, text: '返回示教室，总结反馈床旁诊疗过程，指导病历文书规范书写，并引导住院医师总结病例特点', max: 5 },
        { no: 9, text: '熟练地引导住院医师进行诊断与鉴别诊断的分析与讨论，做出诊断并列出诊断依据', max: 5 },
        { no: 10, text: '结合鉴别诊断过程，指导住院医师分析解读辅助检查结果，讨论诊断思路', max: 10 },
        { no: 11, text: '充分讨论并引导住院医师制订具体的诊疗方案，体现循证医学及“以患者为中心”理念', max: 5 },
        { no: 12, text: '理论联系实际病例，分析解释难点问题，介绍医学新进展', max: 5 },
        { no: 13, text: '指导医师总结与点评，回顾教学目标的达成，提出课后学习问题，提供学习资料及参考文献', max: 5 },
        { no: 14, text: '概念准确，逻辑性强，重点突出，难点讲透，时间安排合理，教学应变能力强', max: 4 },
        { no: 15, text: '能理论联系实际病例，分层次地引导住院医师开展查房与讨论，适时归纳与总结', max: 4 },
        { no: 16, text: '始终围绕教学查房病例开展教学与指导，培养住院医师信息收集与诊断决策的临床技能（如果做成知识性小讲课，本项不得分）', max: 4 },
        { no: 17, text: '合理应用白板和（或）多媒体教具，符合教学要求；教学中语言生动、专业、规范，合理教授专业英语词汇', max: 4 },
        { no: 18, text: '教学目标明确，实施过程符合规范，能充分体现对住院医师临床能力的培养，符合培训细则要求', max: 4 },
        { no: 19, text: '贯彻立德树人的教学理念，体现思政融合教育，突出“以患者为中心”，注重传授医患沟通方法，体现人文关爱', max: 3 },
        { no: 20, text: '床旁查房基本流程、内涵与效果达到教学查房要求，病例讨论过程互动充分', max: 4 },
        { no: 21, text: '指导医师教学理念清晰、教学热情饱满；查房示范到位、关注患者；着装整洁、仪态职业、用语规范、引导有方', max: 3 },
      ],
    },
    caseDisc: {
      key: 'caseDisc', btnLabel: '病例讨论',
      title: '温州市中心医院教学病例讨论评分表（督导专家/同行评议使用）',
      shortTitle: '教学病例讨论评分表',
      items: [
        { no: 1, text: '讨论准备，指导医师准备，教学（讨论）目标明确，选题内容紧扣各专业培训细则，难度符合教学对象；教案设计合理详细', max: 5 },
        { no: 2, text: '指导医师准备，讨论相关资料准备完善，提前发放讨论资料，布置教学病例讨论任务分工', max: 5 },
        { no: 3, text: '指导医师准备，其他准备工作，包括场地、教具、教辅人员等', max: 5 },
        { no: 4, text: '住院医师准备，准备充分，针对指导医师提出的问题完成必要的自学', max: 5 },
        { no: 5, text: '讨论过程，讨论开场，讨论开场顺畅，使用时间合理，达到预期目标', max: 5 },
        { no: 6, text: '病例回顾，病例摘要汇报准确，信息呈现充足，适用', max: 5 },
        { no: 7, text: '病例回顾，指导住院医师对相关辅助检查判读，有独立见解', max: 5 },
        { no: 8, text: '讨论过程，引导住院医师从问题入手，围绕预定讨论的中心环节和临床问题，紧密结合病例展开讨论', max: 5 },
        { no: 9, text: '讨论过程，教学病例讨论应充分展开横向教学，通过基础与临床知识融合，达到对临床问题认识提高', max: 5 },
        { no: 10, text: '讨论过程，指导医师按照正确的临床思维过程和诊疗程序对疾病做出合理的处置；注重住院医师做出临床决策的过程，如诊断或治疗方案制定的依据', max: 10 },
        { no: 11, text: '讨论过程，结合病例讲解相关疑难问题；适当介绍相关医学新进展；合理教授专业英语词汇', max: 5 },
        { no: 12, text: '归纳总结，归纳小结；点评住院医师表现；布置课后作业，引导查阅相关文献、书籍或参考资料等', max: 5 },
        { no: 13, text: '教学方法，互动技巧，讨论以住院医师为主体，充分体现教学互动；鼓励并引导所有住院医师积极参与讨论', max: 5 },
        { no: 14, text: '指导方法，指导医师在讨论过程中应及时给予具体指导（通过提问、反问、假设、推理、答疑、解惑等多种方式实现），对重点、难点指导和把握适当', max: 5 },
        { no: 15, text: '教学工具应用，合理应用多媒体、黑板/白板等工具', max: 5 },
        { no: 16, text: '用语规范，指导医师用语专业、规范', max: 5 },
        { no: 17, text: '综合评价，教学效果，住院医师临床思维培训效果良好（四个特性：发散性、批判性、综合性、逻辑性）', max: 5 },
        { no: 18, text: '课程思政，课程中融入思政内涵，将价值塑造、知识传授和能力培养三者融为一体', max: 5 },
        { no: 19, text: '专业素养，指导医师仪态端庄，情绪饱满，语言亲切；流程顺畅，时间分配合理', max: 5 },
      ],
    },
  };

  function trimCell(value) {
    return String(value ?? '').replace(/\u3000/g, ' ').replace(/\u00a0/g, ' ').trim();
  }

  function round1(n) {
    return Math.round(Number(n) * 10) / 10;
  }

  function fail(error, extra) {
    return Object.assign({ ok: false, error }, extra || {});
  }

  function toUint8Array(bytes) {
    if (!bytes) return null;
    if (bytes instanceof Uint8Array) return bytes;
    if (typeof ArrayBuffer !== 'undefined' && bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(bytes)) {
      return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }
    return null;
  }

  function decodeWithEncoding(u8, encoding, fatal) {
    if (typeof TextDecoder !== 'function') return null;
    try {
      return new TextDecoder(encoding, { fatal: Boolean(fatal) }).decode(u8);
    } catch (_) {
      return null;
    }
  }

  function decodeSmartText(bytes) {
    const u8 = toUint8Array(bytes);
    if (!u8 || !u8.length) return '';
    if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) {
      return decodeWithEncoding(u8.subarray(3), 'utf-8', false) || '';
    }
    if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) {
      const d = decodeWithEncoding(u8.subarray(2), 'utf-16le', false);
      if (d != null) return d;
    }
    if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) {
      const sub = u8.subarray(2);
      const swapped = new Uint8Array(sub.length - (sub.length % 2));
      for (let i = 0; i + 1 < sub.length; i += 2) {
        swapped[i] = sub[i + 1];
        swapped[i + 1] = sub[i];
      }
      const d = decodeWithEncoding(swapped, 'utf-16le', false);
      if (d != null) return d;
    }
    const strictUtf8 = decodeWithEncoding(u8, 'utf-8', true);
    if (strictUtf8 != null) return strictUtf8;
    const gb18030 = decodeWithEncoding(u8, 'gb18030', false);
    if (gb18030 != null) return gb18030;
    const gbk = decodeWithEncoding(u8, 'gbk', false);
    if (gbk != null) return gbk;
    return decodeWithEncoding(u8, 'utf-8', false) || '';
  }

  function bytesToLatin1(u8) {
    let out = '';
    const chunk = 32768;
    for (let i = 0; i < u8.length; i += chunk) {
      out += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return out;
  }

  function latin1ToBytes(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i += 1) out[i] = str.charCodeAt(i) & 0xff;
    return out;
  }

  function csvCell(value) {
    return `"${String(value ?? '').replace(/"/g, '""')}"`;
  }

  function buildSupervisionCsv(meta, entry) {
    const form = entry || {};
    const scores = Array.isArray(form.scores) ? form.scores : [];
    const remarks = Array.isArray(form.remarks) ? form.remarks : [];
    const rows = [
      [meta.title],
      ['教学活动时间', form.date || '', '主讲老师', form.speaker || '', '督导老师', form.supervisor || ''],
      ['课件内容', form.topic || ''],
      ['序号', '考核项目', '标准分值', '实际得分', '备注'],
      ...meta.items.map((item, i) => [item.no, item.text, item.max, scores[i] == null ? '' : scores[i], remarks[i] || '']),
      ['合计', '', 100, form.total == null ? '' : form.total, ''],
      ['已有优势与须改进的不足', form.summary || ''],
    ];
    return `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\n')}`;
  }

  function parseScoreCell(raw, max) {
    const s = trimCell(raw).replace(/分$/, '').replace(/,/g, '');
    if (!s) return { missing: true };
    const n = Number(s);
    if (!Number.isFinite(n)) return { missing: true };
    if (n < 0 || n > max + 1e-9) return { range: true, value: n };
    return { value: round1(n) };
  }

  function buildDraftObject(formKey, rawScores, rawRemarks, meta) {
    const spec = SUPERVISION_FORMS[formKey];
    if (!spec) return null;
    const scores = spec.items.map(() => '');
    const remarks = spec.items.map((_, i) => trimCell(rawRemarks && rawRemarks[i]).slice(0, 200));
    const missingNos = [];
    let recognizedCount = 0;
    for (let i = 0; i < spec.items.length; i += 1) {
      const parsed = parseScoreCell(rawScores && rawScores[i], spec.items[i].max);
      if (!parsed.missing && !parsed.range) {
        scores[i] = parsed.value;
        recognizedCount += 1;
      } else {
        missingNos.push(spec.items[i].no);
      }
    }
    const cleanMeta = {
      date: trimCell(meta && meta.date).slice(0, 40),
      topic: trimCell(meta && meta.topic).slice(0, 200),
      speaker: trimCell(meta && meta.speaker).slice(0, 80),
      supervisor: trimCell(meta && meta.supervisor).slice(0, 80),
      summary: trimCell(meta && meta.summary).slice(0, 1000),
    };
    if (recognizedCount === 0) return null;
    return {
      formKey,
      ...cleanMeta,
      scores,
      remarks,
      recognizedCount,
      missingNos,
    };
  }

  function finalizeForm(formKey, rawScores, rawRemarks, meta) {
    const spec = SUPERVISION_FORMS[formKey];
    if (!spec) return { ok: false, skip: false, error: '无法判断这是教学查房还是病例讨论评分表。未生成督导表格。' };
    if (!Array.isArray(rawScores) || rawScores.length !== spec.items.length) {
      const got = Array.isArray(rawScores) ? rawScores.length : 0;
      return { ok: false, skip: false, error: `需要 ${spec.items.length} 项分数，只读到 ${got} 项。未生成督导表格。` };
    }
    const scores = [];
    const missing = [];
    const remarks = spec.items.map((_, i) => trimCell(rawRemarks && rawRemarks[i]).slice(0, 200));
    const summary = trimCell(meta && meta.summary).slice(0, 1000);
    for (let i = 0; i < spec.items.length; i += 1) {
      const parsed = parseScoreCell(rawScores[i], spec.items[i].max);
      if (parsed.range) {
        return {
          ok: false,
          skip: false,
          error: `第 ${spec.items[i].no} 项得分超出标准分值 ${spec.items[i].max}。未生成督导表格。`,
          draft: buildDraftObject(formKey, rawScores, rawRemarks, meta),
        };
      }
      if (parsed.missing) missing.push(spec.items[i].no);
      else scores.push(parsed.value);
    }
    if (missing.length) {
      return {
        ok: false,
        skip: false,
        error: `第 ${missing.join('、')} 项没有读到分数。未生成督导表格。`,
        draft: buildDraftObject(formKey, rawScores, rawRemarks, meta),
      };
    }
    if (!summary && remarks.every((text) => !text)) {
      return {
        ok: false,
        skip: false,
        error: '已读到各项分数，但没有读到评价内容（各项备注，或「已有优势与须改进的不足」）。未生成督导表格。',
        draft: buildDraftObject(formKey, rawScores, rawRemarks, meta),
      };
    }
    return {
      ok: true,
      formKey,
      entry: {
        date: trimCell(meta && meta.date).slice(0, 40),
        topic: trimCell(meta && meta.topic).slice(0, 200),
        speaker: trimCell(meta && meta.speaker).slice(0, 80),
        supervisor: trimCell(meta && meta.supervisor).slice(0, 80),
        scores,
        remarks,
        summary,
        total: round1(scores.reduce((sum, n) => sum + n, 0)),
        updatedAt: new Date().toISOString(),
      },
    };
  }

  function jsonFormKey(obj) {
    const raw = String(obj.form || obj.formKey || obj.type || obj['表'] || obj.title || obj['标题'] || '');
    if (raw === 'rounds' || raw === '教学查房') return 'rounds';
    if (raw === 'caseDisc' || raw === 'case' || raw === '病例讨论') return 'caseDisc';
    const rounds = /教学查房/.test(raw);
    const disc = /病例讨论/.test(raw);
    if (rounds && !disc) return 'rounds';
    if (disc && !rounds) return 'caseDisc';
    return '';
  }

  function parseJsonSupervision(text) {
    let obj;
    try { obj = JSON.parse(text); } catch (_) {
      return fail('JSON 无法解析，没有读出各项分数和评价内容。未生成督导表格。');
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return fail('没有读出各项分数和评价内容。未生成督导表格。');
    }
    if (!Array.isArray(obj.scores) && !Array.isArray(obj.items)) {
      return fail('只读到总分，没有读出各项分数和评价内容。未生成督导表格。');
    }
    const formKey = jsonFormKey(obj);
    if (!formKey) return fail('无法判断这是教学查房还是病例讨论评分表。未生成督导表格。');
    const spec = SUPERVISION_FORMS[formKey];
    let rawScores;
    let rawRemarks;
    if (Array.isArray(obj.scores)) {
      rawScores = obj.scores.slice();
      rawRemarks = Array.isArray(obj.remarks) ? obj.remarks.slice() : [];
    } else {
      rawScores = spec.items.map(() => '');
      rawRemarks = spec.items.map(() => '');
      obj.items.forEach((item, idx) => {
        if (item == null) return;
        if (typeof item !== 'object') {
          if (idx < spec.items.length) rawScores[idx] = item;
          return;
        }
        const no = Number(item.no != null ? item.no : item['序号']);
        const at = Number.isFinite(no) ? no - 1 : idx;
        if (at < 0 || at >= spec.items.length) return;
        if (item.score != null) rawScores[at] = item.score;
        else if (item['实际得分'] != null) rawScores[at] = item['实际得分'];
        else if (item['得分'] != null) rawScores[at] = item['得分'];
        rawRemarks[at] = item.remark != null ? item.remark : (item['备注'] || item['评价'] || item['评语'] || '');
      });
    }
    const result = finalizeForm(formKey, rawScores, rawRemarks, {
      date: obj.date || obj['教学活动时间'] || '',
      topic: obj.topic || obj['课件内容'] || '',
      speaker: obj.speaker || obj['主讲老师'] || '',
      supervisor: obj.supervisor || obj['督导老师'] || '',
      summary: obj.summary || obj['总评'] || obj['优势与不足'] || obj.comments || '',
    });
    if (!result.ok) return fail(result.error, { draft: result.draft, detectedFormKey: formKey });
    return { ok: true, forms: [{ formKey, entry: result.entry }] };
  }

  function detectDelim(text) {
    const sample = String(text).slice(0, 4000);
    const tabs = (sample.match(/\t/g) || []).length;
    const commas = (sample.match(/,/g) || []).length;
    const semis = (sample.match(/;/g) || []).length;
    if (tabs > commas && tabs >= semis) return '\t';
    if (semis > commas && tabs === 0) return ';';
    return ',';
  }

  function parseDelimited(text, delim) {
    const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const rows = [];
    let row = [];
    let cell = '';
    let quote = false;
    for (let i = 0; i < src.length; i += 1) {
      const ch = src[i];
      if (quote) {
        if (ch === '"') {
          if (src[i + 1] === '"') { cell += '"'; i += 1; }
          else quote = false;
        } else cell += ch;
      } else if (ch === '"') quote = true;
      else if (ch === delim) { row.push(trimCell(cell)); cell = ''; }
      else if (ch === '\n') { row.push(trimCell(cell)); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell.length || row.length) { row.push(trimCell(cell)); rows.push(row); }
    return rows.filter((line) => line.some((item) => item));
  }

  function gridFromMarkdown(text) {
    const rows = [];
    String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('|')) return;
      const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|').map(trimCell);
      if (cells.every((cell) => /^:?-{3,}:?$/.test(cell))) return;
      rows.push(cells);
    });
    return rows;
  }

  function splitByTitle(rows) {
    const starts = [];
    rows.forEach((row, index) => {
      const text = row.join('');
      if (/教学查房考核评分表|教学病例讨论评分表/.test(text)) starts.push(index);
    });
    if (starts.length <= 1) return [rows];
    return starts.map((start, index) => rows.slice(start, starts[index + 1]));
  }

  function looksLikeForm(rows) {
    const flat = rows.map((row) => row.join('')).join('\n');
    return /教学查房|病例讨论|实际得分|考核项目|标准分值/.test(flat);
  }

  function detectFormKeyFromBlob(blob, preferredFormKey) {
    const roundsHits = (blob.match(/教学查房/g) || []).length;
    const caseHits = (blob.match(/病例讨论/g) || []).length;
    const firstLine = String(blob || '').split(/\r?\n/)[0] || '';
    if (/教学查房/.test(firstLine) && !/病例讨论/.test(firstLine)) return 'rounds';
    if (/病例讨论/.test(firstLine) && !/教学查房/.test(firstLine)) return 'caseDisc';
    const hits = { rounds: 0, caseDisc: 0 };
    Object.keys(SUPERVISION_FORMS).forEach((key) => {
      SUPERVISION_FORMS[key].items.forEach((item) => {
        const frag = item.text.replace(/[，。：；（）()“”""\s]/g, '').slice(0, 10);
        if (frag && blob.replace(/[，。：；（）()“”""\s]/g, '').includes(frag)) hits[key] += 1;
      });
    });
    if (hits.rounds >= 6 && hits.rounds >= hits.caseDisc + 3) return 'rounds';
    if (hits.caseDisc >= 6 && hits.caseDisc >= hits.rounds + 3) return 'caseDisc';
    if (roundsHits > caseHits && roundsHits > 0) return 'rounds';
    if (caseHits > roundsHits && caseHits > 0) return 'caseDisc';
    if (preferredFormKey === 'rounds' || preferredFormKey === 'caseDisc') return preferredFormKey;
    return '';
  }

  function detectFormKey(rows, preferredFormKey) {
    const title = (rows[0] || []).join('');
    const titleRounds = /教学查房/.test(title);
    const titleCase = /病例讨论/.test(title);
    if (titleRounds && !titleCase) return 'rounds';
    if (titleCase && !titleRounds) return 'caseDisc';
    const blob = rows.map((row) => row.join('\n')).join('\n');
    return detectFormKeyFromBlob(blob, preferredFormKey);
  }

  function findHeader(rows) {
    for (let i = 0; i < rows.length; i += 1) {
      const cells = rows[i].map(trimCell);
      const joined = cells.join('|');
      const hasScore = /实际得分|实得分|评定分|扣分后得分/.test(joined) || /(?:^|\|)(?:得分|实得)(?:\||$)/.test(joined) || cells.some((cell) => cell === '评分');
      const hasItem = /考核项目|评价项目|项目内容|评分标准|考核内容|指标|评分细则/.test(joined) || cells.some((cell) => cell === '项目' || cell === '内容');
      const hasMax = cells.some((cell) => /标准分|满分|分值/.test(cell));
      if (hasScore && (hasItem || hasMax)) return i;
    }
    return -1;
  }

  function colMapFromHeader(header) {
    const map = { no: -1, text: -1, max: -1, score: -1, remark: -1 };
    header.forEach((cell, index) => {
      const s = trimCell(cell);
      if (/序号|编号/.test(s) && map.no < 0) map.no = index;
      else if (/备注|评语|意见|评价内容|评价说明|反馈|扣分原因/.test(s) && map.remark < 0) map.remark = index;
      else if (/标准分|满分|分值/.test(s) && !/得分/.test(s) && map.max < 0) map.max = index;
      else if (/实际得分|实得分|评定分|实得|^得分$|^评分$/.test(s) && map.score < 0) map.score = index;
      else if (/考核项目|评价项目|项目内容|评分标准|考核内容|评分细则|^项目$|^内容$|指标/.test(s) && map.text < 0) map.text = index;
    });
    return map;
  }

  function looksLikeTemplateBody(rows) {
    return rows.some((row) => Number(trimCell(row[0])) === 1 && trimCell(row[1]).length > 8);
  }

  function cellAfter(rows, labels) {
    for (const row of rows) {
      for (let i = 0; i < row.length; i += 1) {
        const s = trimCell(row[i]).replace(/[：:]+$/, '');
        const matchedLabel = labels.find((label) => s === label || s.startsWith(label + ':') || s.startsWith(label + '：'));
        if (!matchedLabel) continue;
        const raw = trimCell(row[i]);
        const colon = raw.match(/^[^:：]+[:：]\s*(.+)$/);
        if (colon && trimCell(colon[1])) return trimCell(colon[1]);
        for (let j = i + 1; j < row.length; j += 1) {
          const val = trimCell(row[j]);
          if (val && !labels.some((lbl) => val.replace(/[：:]+$/, '') === lbl)) return val;
        }
      }
    }
    return '';
  }

  function maybeExcelDate(value) {
    const text = trimCell(value);
    if (!text || text.includes('-') || text.includes('/')) return text;
    const n = Number(text);
    if (!Number.isFinite(n) || n < 20000 || n > 80000) return text;
    const utc = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
    if (Number.isNaN(utc.getTime())) return text;
    return utc.toISOString().slice(0, 10);
  }

  function readSummary(rows) {
    const inlineRe = /^(已有优势与须改进的不足|已有优势|优势与不足|优势与须改进|综合评价|总体评价|总评|评价意见|督导意见)\s*[:：]\s*(.+)$/;
    const labelRe = /^(已有优势与须改进的不足|已有优势|优势与不足|优势与须改进|综合评价|总体评价|总评|评价意见|督导意见|评语)[：:]?$/;
    for (const row of rows) {
      for (let i = 0; i < row.length; i += 1) {
        const s = trimCell(row[i]);
        const inline = s.match(inlineRe);
        if (inline) return inline[2].trim();
        if (!labelRe.test(s)) continue;
        const next = row.slice(i + 1).map(trimCell).filter(Boolean).join(' ');
        if (next) return next;
      }
    }
    return '';
  }

  function interpretGrid(rows, preferredFormKey) {
    if (!rows || !rows.length || !looksLikeForm(rows)) {
      return { ok: false, skip: true, error: '没有读出各项分数和评价内容。未生成督导表格。' };
    }
    const formKey = detectFormKey(rows, preferredFormKey);
    if (!formKey) return { ok: false, skip: false, error: '无法判断这是教学查房还是病例讨论评分表。未生成督导表格。' };
    const spec = SUPERVISION_FORMS[formKey];
    let headerIdx = findHeader(rows);
    let map;
    if (headerIdx >= 0) map = colMapFromHeader(rows[headerIdx]);
    else if (looksLikeTemplateBody(rows)) {
      headerIdx = -1;
      map = { no: 0, text: 1, max: 2, score: 3, remark: 4 };
    } else {
      return { ok: false, skip: false, error: '没有找到「实际得分」列。未生成督导表格。' };
    }
    if (map.score < 0) return { ok: false, skip: false, error: '没有找到「实际得分」列。未生成督导表格。' };
    const byNo = new Map();
    rows.forEach((row, index) => {
      if (index <= headerIdx || map.no < 0) return;
      const n = Number(trimCell(row[map.no]).replace(/[.。]$/, ''));
      if (Number.isInteger(n) && n >= 1 && n <= spec.items.length) byNo.set(n, index);
    });
    const rawScores = [];
    const rawRemarks = [];
    spec.items.forEach((item) => {
      let index = byNo.has(item.no) ? byNo.get(item.no) : -1;
      if (index < 0) {
        const frag = item.text.slice(0, 14);
        for (let i = headerIdx + 1; i < rows.length; i += 1) {
          const hay = map.text >= 0 ? trimCell(rows[i][map.text]) : rows[i].map(trimCell).join('');
          if (hay.includes(frag)) { index = i; break; }
        }
      }
      if (index < 0) {
        rawScores.push('');
        rawRemarks.push('');
        return;
      }
      rawScores.push(rows[index][map.score]);
      rawRemarks.push(map.remark >= 0 ? rows[index][map.remark] : '');
    });
    return finalizeForm(formKey, rawScores, rawRemarks, {
      date: maybeExcelDate(cellAfter(rows, ['教学活动时间', '考评时间', '督导日期', '活动时间', '日期'])),
      topic: cellAfter(rows, ['课件内容', '教学内容', '教学主题', '病例讨论主题', '主题', '课题']),
      speaker: cellAfter(rows, ['主讲老师', '主讲人', '授课教师', '被评教师', '被评老师', '指导医师']),
      supervisor: cellAfter(rows, ['督导老师', '督导专家', '评价人', '考评人', '考评专家']),
      summary: readSummary(rows),
    });
  }

  function interpretGrids(grids, preferredFormKey) {
    const goods = [];
    const errors = [];
    (grids || []).forEach((grid) => {
      splitByTitle(grid).forEach((rows) => {
        const result = interpretGrid(rows, preferredFormKey);
        if (result.ok) goods.push(result);
        else errors.push(result);
      });
    });
    if (!goods.length) {
      const specific = errors.find((item) => item && !item.skip);
      const anyErr = specific || errors.find((item) => item && item.draft);
      return fail(
        (specific && specific.error) || '没有读出各项分数和评价内容。未生成督导表格。',
        anyErr && anyErr.draft ? { draft: anyErr.draft, detectedFormKey: anyErr.draft.formKey } : undefined
      );
    }
    const byKey = new Map();
    for (const item of goods) {
      if (byKey.has(item.formKey)) {
        return fail(`同一份文件里有多张${SUPERVISION_FORMS[item.formKey].btnLabel}。未生成督导表格。`);
      }
      byKey.set(item.formKey, item);
    }
    return {
      ok: true,
      forms: [...byKey.values()].map((item) => ({ formKey: item.formKey, entry: item.entry })),
    };
  }

  function extractLabelValue(lines, labels) {
    const joined = labels.join('|');
    const inlineRe = new RegExp(`(?:${joined})\\s*[:：]\\s*([^\\n\\t]+?)(?=\\s+(?:主讲|督导|教学活动时间|考评时间|督导日期|课件内容|教学主题|日期|课题|已有优势)|$)`);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const m = line.match(inlineRe);
      if (m && trimCell(m[1])) return trimCell(m[1]);
      if (labels.some((l) => line.replace(/[：:]+$/, '') === l) && i + 1 < lines.length) {
        const nxt = trimCell(lines[i + 1]);
        if (nxt) return nxt;
      }
    }
    return '';
  }

  function normalizeDateStr(text) {
    const s = trimCell(text);
    const cn = s.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/);
    if (cn) return `${cn[1]}-${cn[2].padStart(2, '0')}-${cn[3].padStart(2, '0')}`;
    const iso = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
    return s;
  }

  function interpretPlainText(text, preferredFormKey) {
    const src = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = src.split('\n').map(trimCell).filter(Boolean);
    if (!lines.length) {
      return fail('文件是空的，没有读出各项分数和评价内容。未生成督导表格。');
    }

    // First try tab / multi-space delimited table reconstruction
    const tabRows = lines.map((line) => line.split(/\t+|\s{2,}/).map(trimCell).filter(Boolean)).filter((r) => r.length > 0);
    if (tabRows.some((r) => r.length >= 3)) {
      const asGrid = interpretGrids([tabRows], preferredFormKey);
      if (asGrid.ok) return asGrid;
    }

    const formKey = detectFormKeyFromBlob(src, preferredFormKey);
    if (!formKey) {
      return fail('无法判断这是教学查房还是病例讨论评分表。未生成督导表格。');
    }
    const spec = SUPERVISION_FORMS[formKey];

    // Split text into numbered item chunks
    const blocks = new Map();
    let curNo = 0;
    let curLines = [];
    const flush = () => {
      if (curNo >= 1 && curNo <= spec.items.length && curLines.length && !blocks.has(curNo)) {
        blocks.set(curNo, curLines.join(' '));
      }
      curNo = 0;
      curLines = [];
    };
    const startItemRe = /^(?:第\s*)?(\d{1,2})(?:\s*项|\s*[.、:：)\]])(?:\s*(.*))?$/;
    const spacedItemRe = /^(\d{1,2})\s+([^\d\s].{3,})$/;
    const stopRe = /^(?:合计|总分|已有优势|优势与不足|综合评价|总体评价|总评)/;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^20\d\d[-/年]/.test(line)) {
        if (curNo) curLines.push(line);
        continue;
      }
      if (stopRe.test(line)) {
        flush();
        continue;
      }
      const m1 = line.match(startItemRe);
      const m2 = !m1 ? line.match(spacedItemRe) : null;
      const m = m1 || m2;
      if (m) {
        const n = Number(m[1]);
        if (n >= 1 && n <= spec.items.length && (!curNo || n > curNo || (n <= curNo + 2 && !blocks.has(n)))) {
          flush();
          curNo = n;
          if (m[2]) curLines.push(m[2].trim());
          continue;
        }
      }
      if (curNo) curLines.push(line);
    }
    flush();

    const rawScores = [];
    const rawRemarks = [];
    const matchedSingleMaxOnly = [];

    spec.items.forEach((item, idx) => {
      const chunk = blocks.get(item.no) || '';
      if (!chunk) {
        rawScores.push('');
        rawRemarks.push('');
        return;
      }
      let score = '';
      let remark = '';
      // 1. Explicit label: 实际得分 5 / 得分: 5分
      const labeled = chunk.match(/(?:实际得分|实得分|评定分|得分|评分)\s*[:：]?\s*(\d+(?:\.\d)?)\s*分?(?:\s+(.+))?$/);
      // 2. Ratio: 5 / 6
      const ratio = !labeled ? chunk.match(/(\d+(?:\.\d)?)\s*\/\s*(\d+(?:\.\d)?)(?:\s*分)?(?:\s+(.+))?$/) : null;
      // 3. Pair: <max> <actual> [remark]
      const tailTokens = chunk.match(/(?:^|[\s\u4e00-\u9fff）)])(\d+(?:\.\d)?)\s+(\d+(?:\.\d)?)\s*(.*)$/);
      // 4. Single trailing number: ... <score> [remark]
      const singleNum = chunk.match(/(?:^|[\s\u4e00-\u9fff）)])(\d+(?:\.\d)?)\s*(?:分)?(?:\s+(.*))?$/);

      if (labeled) {
        score = labeled[1];
        remark = trimCell(labeled[2]);
      } else if (ratio && Math.abs(Number(ratio[2]) - item.max) < 1e-6) {
        score = ratio[1];
        remark = trimCell(ratio[3]);
      } else if (tailTokens && Math.abs(Number(tailTokens[1]) - item.max) < 1e-6) {
        score = tailTokens[2];
        remark = trimCell(tailTokens[3]);
      } else if (singleNum) {
        const n = Number(singleNum[1]);
        if (Math.abs(n - item.max) < 1e-6 && !trimCell(singleNum[2])) {
          matchedSingleMaxOnly[idx] = true;
        }
        score = singleNum[1];
        remark = trimCell(singleNum[2]);
      }
      rawScores.push(score);
      rawRemarks.push(remark);
    });

    // Guard: blank template dumped as text only has standard max scores & no summary/remarks!
    let summary = '';
    const sumRe = /^(?:已有优势与须改进的不足|已有优势|优势与不足|优势与须改进|综合评价|总体评价|总评|评价意见|督导意见)\s*[:：]?\s*(.*)$/;
    for (let i = 0; i < lines.length; i += 1) {
      const m = lines[i].match(sumRe);
      if (m) {
        const parts = [];
        if (trimCell(m[1])) parts.push(trimCell(m[1]));
        for (let j = i + 1; j < lines.length; j += 1) {
          if (/^(?:序号|合计|教学查房|病例讨论)/.test(lines[j])) break;
          parts.push(lines[j]);
        }
        summary = parts.join(' ').trim();
        break;
      }
    }

    const meta = {
      date: normalizeDateStr(extractLabelValue(lines, ['教学活动时间', '考评时间', '督导日期', '活动时间', '日期'])),
      topic: extractLabelValue(lines, ['课件内容', '教学内容', '教学主题', '病例讨论主题', '主题', '课题']),
      speaker: extractLabelValue(lines, ['主讲老师', '主讲人', '授课教师', '被评教师', '被评老师', '指导医师']),
      supervisor: extractLabelValue(lines, ['督导老师', '督导专家', '评价人', '考评人', '考评专家']),
      summary,
    };

    const nonEmptyCount = rawScores.filter((v) => v !== '').length;
    const allMaxNoRemarks = nonEmptyCount > 0
      && rawScores.every((v, i) => v === '' || matchedSingleMaxOnly[i])
      && !summary
      && rawRemarks.every((r) => !r)
      && /标准分值|满分/.test(src) && /实际得分|实得分/.test(src);

    if (allMaxNoRemarks) {
      return fail('没有读出实际得分，疑似空白模板。未生成督导表格。', { detectedFormKey: formKey });
    }

    const res = finalizeForm(formKey, rawScores, rawRemarks, meta);
    if (!res.ok) {
      return fail(res.error, { draft: res.draft, detectedFormKey: formKey });
    }
    return { ok: true, forms: [{ formKey, entry: res.entry }] };
  }

  function readU16(u8, offset) {
    return u8[offset] + u8[offset + 1] * 256;
  }

  function readU32(u8, offset) {
    return (u8[offset] + u8[offset + 1] * 256 + u8[offset + 2] * 65536 + u8[offset + 3] * 16777216) >>> 0;
  }

  function readI32(u8, offset) {
    return readU32(u8, offset) | 0;
  }

  function findEocd(u8) {
    const min = Math.max(0, u8.length - 22 - 65535);
    for (let i = u8.length - 22; i >= min; i -= 1) {
      if (u8[i] === 0x50 && u8[i + 1] === 0x4b && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) return i;
    }
    return -1;
  }

  function unzip(u8) {
    const eocd = findEocd(u8);
    if (eocd < 0) throw new Error('not a zip');
    const count = readU16(u8, eocd + 10);
    let ptr = readU32(u8, eocd + 16);
    const entries = [];
    for (let n = 0; n < count; n += 1) {
      if (readU32(u8, ptr) !== 0x02014b50) throw new Error('bad central directory');
      const method = readU16(u8, ptr + 10);
      const compSize = readU32(u8, ptr + 20);
      const nameLen = readU16(u8, ptr + 28);
      const extraLen = readU16(u8, ptr + 30);
      const commentLen = readU16(u8, ptr + 32);
      const localOff = readU32(u8, ptr + 42);
      const name = new TextDecoder('utf-8').decode(u8.subarray(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + commentLen;
      if (!name || name.endsWith('/')) continue;
      if (readU32(u8, localOff) !== 0x04034b50) throw new Error('bad local header');
      const localNameLen = readU16(u8, localOff + 26);
      const localExtraLen = readU16(u8, localOff + 28);
      const dataOff = localOff + 30 + localNameLen + localExtraLen;
      entries.push({ name, method, comp: u8.subarray(dataOff, dataOff + compSize) });
    }
    return entries;
  }

  async function inflateWithFormat(u8, format) {
    if (!u8 || !u8.length) return new Uint8Array();
    if (typeof DecompressionStream === 'function') {
      const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream(format));
      const buf = await new Response(stream).arrayBuffer();
      return new Uint8Array(buf);
    }
    if (typeof require === 'function') {
      const zlib = require('zlib');
      if (format === 'deflate-raw') return new Uint8Array(zlib.inflateRawSync(Buffer.from(u8)));
      if (format === 'deflate') return new Uint8Array(zlib.inflateSync(Buffer.from(u8)));
    }
    throw new Error('inflate unavailable');
  }

  async function inflateRaw(u8) {
    return inflateWithFormat(u8, 'deflate-raw');
  }

  async function inflateZlib(u8) {
    if (!u8 || !u8.length) return new Uint8Array();
    try {
      return await inflateWithFormat(u8, 'deflate');
    } catch (_) {
      if (u8.length > 6 && (u8[0] & 0x0f) === 8) {
        const fdict = (u8[1] & 0x20) ? 4 : 0;
        return inflateWithFormat(u8.subarray(2 + fdict), 'deflate-raw');
      }
      return inflateWithFormat(u8, 'deflate-raw');
    }
  }

  function decodeXml(value) {
    return String(value || '')
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
        try { return String.fromCodePoint(parseInt(hex, 16)); } catch (_) { return ''; }
      })
      .replace(/&#(\d+);/g, (_, dec) => {
        try { return String.fromCodePoint(parseInt(dec, 10)); } catch (_) { return ''; }
      })
      .replace(/&nbsp;/gi, ' ')
      .replace(/&ensp;/gi, ' ')
      .replace(/&emsp;/gi, ' ')
      .replace(/&ldquo;/gi, '“')
      .replace(/&rdquo;/gi, '”')
      .replace(/&lsquo;/gi, '‘')
      .replace(/&rsquo;/gi, '’')
      .replace(/&mdash;/gi, '—')
      .replace(/&ndash;/gi, '–')
      .replace(/&middot;/gi, '·')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&apos;/gi, "'")
      .replace(/&amp;/gi, '&');
  }

  function parseSharedStrings(xml) {
    const list = [];
    const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    let match = siRe.exec(xml);
    while (match) {
      const texts = [];
      const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
      let text = tRe.exec(match[1]);
      while (text) {
        texts.push(decodeXml(text[1]));
        text = tRe.exec(match[1]);
      }
      list.push(texts.join(''));
      match = siRe.exec(xml);
    }
    return list;
  }

  function colIndex(ref) {
    const matched = String(ref || '').match(/^([A-Z]+)/i);
    if (!matched) return 0;
    let n = 0;
    for (const ch of matched[1].toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  }

  function parseSheetXml(xml, shared) {
    const rows = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    let rowMatch = rowRe.exec(xml);
    while (rowMatch) {
      const cells = {};
      let maxCol = 0;
      let autoCol = 0;
      const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      let cell = cellRe.exec(rowMatch[1]);
      while (cell) {
        const attrs = cell[1] || '';
        const body = cell[2] || '';
        const ref = (attrs.match(/\br="([A-Z]+)\d+"/i) || [])[1];
        const col = ref ? colIndex(ref) : autoCol;
        autoCol = col + 1;
        const type = (attrs.match(/\bt="([^"]+)"/) || [])[1] || '';
        let value = '';
        if (type === 'inlineStr') {
          const texts = [];
          const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
          let text = tRe.exec(body);
          while (text) {
            texts.push(decodeXml(text[1]));
            text = tRe.exec(body);
          }
          value = texts.join('');
        } else {
          const raw = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
          if (raw != null) {
            const decoded = decodeXml(raw);
            value = type === 's' ? (shared[Number(decoded)] || '') : decoded;
          }
        }
        cells[col] = value;
        if (col > maxCol) maxCol = col;
        cell = cellRe.exec(rowMatch[1]);
      }
      const line = [];
      for (let i = 0; i <= maxCol; i += 1) line.push(trimCell(cells[i] || ''));
      if (line.some(Boolean)) rows.push(line);
      rowMatch = rowRe.exec(xml);
    }
    return rows;
  }

  async function unzipMap(u8) {
    const entries = unzip(u8);
    const byName = new Map();
    for (const entry of entries) {
      const data = entry.method === 0 ? entry.comp : await inflateRaw(entry.comp);
      byName.set(entry.name.replace(/\\/g, '/'), data);
    }
    return byName;
  }

  async function gridsFromXlsx(u8) {
    const byName = await unzipMap(u8);
    const sharedName = [...byName.keys()].find((name) => /sharedStrings\.xml$/i.test(name));
    const shared = sharedName ? parseSharedStrings(decodeSmartText(byName.get(sharedName))) : [];
    const sheetOrder = (name) => {
      const m = name.match(/(\d+)\.xml$/i);
      return m ? Number(m[1]) : 999999;
    };
    const sheetNames = [...byName.keys()]
      .filter((name) => /xl\/worksheets\/[^/]+\.xml$/i.test(name))
      .sort((a, b) => sheetOrder(a) - sheetOrder(b) || a.localeCompare(b));
    if (!sheetNames.length) throw new Error('no worksheet');
    return sheetNames.map((name) => parseSheetXml(decodeSmartText(byName.get(name)), shared));
  }

  async function gridsFromOds(u8) {
    const byName = await unzipMap(u8);
    const contentData = byName.get('content.xml');
    if (!contentData) throw new Error('no content.xml');
    const xml = decodeSmartText(contentData);
    const grids = [];
    const tblRe = /<table:table\b[^>]*>([\s\S]*?)<\/table:table>/g;
    let tblMatch = tblRe.exec(xml);
    while (tblMatch) {
      const rows = [];
      const rowRe = /<table:table-row\b[^>]*>([\s\S]*?)<\/table:table-row>/g;
      let rowMatch = rowRe.exec(tblMatch[1]);
      while (rowMatch) {
        const line = [];
        const cellRe = /<(table:table-cell|table:covered-table-cell)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/g;
        let cellMatch = cellRe.exec(rowMatch[1]);
        while (cellMatch) {
          const tag = cellMatch[1];
          const attrs = cellMatch[2] || '';
          const body = cellMatch[3] || '';
          const repMatch = attrs.match(/table:number-columns-repeated="(\d+)"/);
          const rep = Math.min(repMatch ? Number(repMatch[1]) : 1, 64);
          let val = '';
          if (tag === 'table:table-cell' && body) {
            const pTexts = [];
            const pRe = /<text:[ph]\b[^>]*>([\s\S]*?)<\/text:[ph]>/g;
            let pm = pRe.exec(body);
            while (pm) {
              pTexts.push(decodeXml(pm[1].replace(/<[^>]+>/g, '')));
              pm = pRe.exec(body);
            }
            val = trimCell(pTexts.length ? pTexts.join(' ') : decodeXml(body.replace(/<[^>]+>/g, '')));
          }
          for (let r = 0; r < rep; r += 1) line.push(val);
          cellMatch = cellRe.exec(rowMatch[1]);
        }
        while (line.length && !line[line.length - 1]) line.pop();
        if (line.some(Boolean)) rows.push(line);
        rowMatch = rowRe.exec(tblMatch[1]);
      }
      if (rows.length) grids.push(rows);
      tblMatch = tblRe.exec(xml);
    }
    return grids;
  }

  function stripXmlText(xmlChunk) {
    return trimCell(
      decodeXml(
        String(xmlChunk || '')
          .replace(/<w:tab[^>]*\/?>/gi, '\t')
          .replace(/<w:br[^>]*\/?>/gi, '\n')
          .replace(/<br\s*\/?>/gi, '\n')
          .replace(/<[^>]+>/g, '')
      )
    );
  }

  function splitParagraphIntoCells(line) {
    const parts = line.split(/\t+|\s{2,}/).map(trimCell).filter(Boolean);
    return parts.length ? parts : [line];
  }

  async function extractDocx(u8) {
    const byName = await unzipMap(u8);
    const docData = byName.get('word/document.xml');
    if (!docData) throw new Error('no document.xml');
    const xml = decodeSmartText(docData);
    const bodyXml = (xml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/) || [, xml])[1];

    // Paragraphs outside tables for title, metadata, and summary
    const outsideXml = bodyXml.replace(/<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/g, '\n');
    const outsideLines = [];
    const pRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
    let pm = pRe.exec(outsideXml);
    while (pm) {
      const t = stripXmlText(pm[1]);
      if (t) t.split(/\n+/).forEach((sub) => { if (trimCell(sub)) outsideLines.push(trimCell(sub)); });
      pm = pRe.exec(outsideXml);
    }

    const grids = [];
    const tableTexts = [];
    const tblRe = /<w:tbl\b[^>]*>([\s\S]*?)<\/w:tbl>/g;
    let tm = tblRe.exec(bodyXml);
    while (tm) {
      const rows = [];
      const trRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
      let tr = trRe.exec(tm[1]);
      while (tr) {
        const row = [];
        const tcRe = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
        let tc = tcRe.exec(tr[1]);
        while (tc) {
          const paras = [];
          const innerPRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
          let ip = innerPRe.exec(tc[1]);
          while (ip) {
            const pt = stripXmlText(ip[1]);
            if (pt) paras.push(pt);
            ip = innerPRe.exec(tc[1]);
          }
          const cellText = trimCell(paras.length ? paras.join(' ') : stripXmlText(tc[1]));
          row.push(cellText);
          tc = tcRe.exec(tr[1]);
        }
        if (row.some(Boolean)) {
          rows.push(row);
          tableTexts.push(row.join('\t'));
        }
        tr = trRe.exec(tm[1]);
      }
      if (rows.length) {
        const pre = outsideLines.map(splitParagraphIntoCells);
        grids.push([...pre, ...rows]);
      }
      tm = tblRe.exec(bodyXml);
    }
    const plainText = [...outsideLines, ...tableTexts].join('\n');
    return { grids, plainText };
  }

  function gridsFromHtml(html) {
    const cleaned = String(html || '')
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
    const outsideHtml = cleaned.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, '\n');
    const outsideLines = [];
    outsideHtml
      .replace(/<\/(p|div|h[1-6]|li|tr|br)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .split(/\n+/)
      .forEach((line) => {
        const t = trimCell(decodeXml(line));
        if (t) outsideLines.push(t);
      });

    const grids = [];
    const tblRe = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
    let tm = tblRe.exec(cleaned);
    while (tm) {
      const rows = [];
      const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
      let tr = trRe.exec(tm[1]);
      while (tr) {
        const row = [];
        const cellRe = /<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi;
        let cell = cellRe.exec(tr[1]);
        while (cell) {
          const text = trimCell(decodeXml(cell[1].replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')));
          row.push(text);
          cell = cellRe.exec(tr[1]);
        }
        if (row.some(Boolean)) rows.push(row);
        tr = trRe.exec(tm[1]);
      }
      if (rows.length) grids.push([...outsideLines.map(splitParagraphIntoCells), ...rows]);
      tm = tblRe.exec(cleaned);
    }
    return {
      grids,
      plainText: trimCell(decodeXml(cleaned.replace(/<\/(p|div|h[1-6]|li|tr|td|th|br)>/gi, '\n').replace(/<[^>]+>/g, ' '))),
    };
  }

  function gridsFromSpreadsheetXml(xml) {
    const grids = [];
    const wsRe = /<(?:ss:)?Worksheet\b[^>]*>([\s\S]*?)<\/(?:ss:)?Worksheet>/gi;
    let ws = wsRe.exec(xml);
    const chunks = [];
    while (ws) { chunks.push(ws[1]); ws = wsRe.exec(xml); }
    if (!chunks.length) chunks.push(xml);
    chunks.forEach((chunk) => {
      const rows = [];
      const rowRe = /<(?:ss:)?Row\b[^>]*>([\s\S]*?)<\/(?:ss:)?Row>/gi;
      let rm = rowRe.exec(chunk);
      while (rm) {
        const line = [];
        const cellRe = /<(?:ss:)?Cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:ss:)?Cell>)/gi;
        let cm = cellRe.exec(rm[1]);
        let col = 0;
        while (cm) {
          const attrs = cm[1] || '';
          const body = cm[2] || '';
          const idxM = attrs.match(/(?:ss:)?Index="(\d+)"/i);
          if (idxM) col = Math.max(col, Number(idxM[1]) - 1);
          const dataM = body.match(/<(?:ss:)?Data\b[^>]*>([\s\S]*?)<\/(?:ss:)?Data>/i);
          const val = trimCell(decodeXml((dataM ? dataM[1] : body).replace(/<[^>]+>/g, '')));
          while (line.length < col) line.push('');
          line[col] = val;
          col += 1;
          cm = cellRe.exec(rm[1]);
        }
        if (line.some(Boolean)) rows.push(line);
        rm = rowRe.exec(chunk);
      }
      if (rows.length) grids.push(rows);
    });
    return grids;
  }

  function isOle2Binary(u8) {
    return u8 && u8.length >= 512
      && u8[0] === 0xd0 && u8[1] === 0xcf && u8[2] === 0x11 && u8[3] === 0xe0
      && u8[4] === 0xa1 && u8[5] === 0xb1 && u8[6] === 0x1a && u8[7] === 0xe1;
  }

  function decodeBiffShortString(u8, offset, encoding) {
    if (offset + 2 > u8.length) return { text: '', next: u8.length };
    const cch = u8[offset];
    const flags = u8[offset + 1];
    const isUnicode = (flags & 1) !== 0;
    const dataStart = offset + 2;
    if (isUnicode) {
      const slice = u8.subarray(dataStart, dataStart + cch * 2);
      return { text: decodeWithEncoding(slice, 'utf-16le', false) || '', next: dataStart + cch * 2 };
    }
    const slice = u8.subarray(dataStart, dataStart + cch);
    return { text: decodeWithEncoding(slice, encoding || 'gb18030', false) || '', next: dataStart + cch };
  }

  function decodeBiff16String(u8, offset, encoding) {
    if (offset + 3 > u8.length) return { text: '', next: u8.length };
    const cch = readU16(u8, offset);
    const flags = u8[offset + 2];
    const isUnicode = (flags & 1) !== 0;
    let ptr = offset + 3;
    const richRuns = (flags & 8) ? readU16(u8, ptr) : 0;
    if (flags & 8) ptr += 2;
    const phoneticLen = (flags & 4) ? readU32(u8, ptr) : 0;
    if (flags & 4) ptr += 4;
    const byteLen = isUnicode ? cch * 2 : cch;
    const slice = u8.subarray(ptr, Math.min(u8.length, ptr + byteLen));
    const text = isUnicode
      ? (decodeWithEncoding(slice, 'utf-16le', false) || '')
      : (decodeWithEncoding(slice, encoding || 'gb18030', false) || '');
    return { text, next: ptr + byteLen + richRuns * 4 + phoneticLen };
  }

  function parseBiffSst(blocks, encoding) {
    if (!blocks.length || blocks[0].length < 8) return [];
    const totalUnique = readU32(blocks[0], 4);
    let bIdx = 0;
    let pos = 8;
    const ensureAvail = () => {
      while (bIdx < blocks.length && pos >= blocks[bIdx].length) {
        bIdx += 1;
        pos = 0;
      }
      return bIdx < blocks.length;
    };
    const readBytes = (n) => {
      const out = new Uint8Array(n);
      let wrote = 0;
      while (wrote < n && ensureAvail()) {
        const cur = blocks[bIdx];
        const take = Math.min(n - wrote, cur.length - pos);
        out.set(cur.subarray(pos, pos + take), wrote);
        pos += take;
        wrote += take;
      }
      return out;
    };
    const readChars = (cch, initUnicode) => {
      let unicode = initUnicode;
      let remaining = cch;
      let result = '';
      while (remaining > 0 && ensureAvail()) {
        const cur = blocks[bIdx];
        const charSize = unicode ? 2 : 1;
        const availChars = Math.floor((cur.length - pos) / charSize);
        if (availChars > 0) {
          const take = Math.min(remaining, availChars);
          const slice = cur.subarray(pos, pos + take * charSize);
          result += unicode
            ? (decodeWithEncoding(slice, 'utf-16le', false) || '')
            : (decodeWithEncoding(slice, encoding || 'gb18030', false) || '');
          pos += take * charSize;
          remaining -= take;
        }
        if (remaining > 0) {
          bIdx += 1;
          pos = 0;
          if (bIdx < blocks.length && blocks[bIdx].length > 0) {
            unicode = (blocks[bIdx][0] & 1) !== 0;
            pos = 1;
          }
        }
      }
      return result;
    };

    const sst = [];
    for (let s = 0; s < totalUnique && ensureAvail(); s += 1) {
      const hdr = readBytes(3);
      if (hdr.length < 3) break;
      const cch = readU16(hdr, 0);
      const flags = hdr[2];
      const isUnicode = (flags & 1) !== 0;
      const richRuns = (flags & 8) ? readU16(readBytes(2), 0) : 0;
      const phoneticLen = (flags & 4) ? readU32(readBytes(4), 0) : 0;
      sst.push(readChars(cch, isUnicode));
      if (richRuns) readBytes(richRuns * 4);
      if (phoneticLen) readBytes(phoneticLen);
    }
    return sst;
  }

  function decodeRk(rk) {
    const mul100 = (rk & 1) !== 0;
    const isInt = (rk & 2) !== 0;
    let val;
    if (isInt) {
      val = (rk >> 2);
    } else {
      const buf = new ArrayBuffer(8);
      const dv = new DataView(buf);
      dv.setUint32(0, 0, true);
      dv.setUint32(4, (rk & 0xfffffffc) >>> 0, true);
      val = dv.getFloat64(0, true);
    }
    if (mul100) val /= 100;
    return Number.isFinite(val) ? Number(val.toPrecision(12)) : 0;
  }

  function readF64LE(u8, offset) {
    const dv = new DataView(u8.buffer, u8.byteOffset + offset, 8);
    return dv.getFloat64(0, true);
  }

  function gridsFromBiff8Xls(u8) {
    if (!isOle2Binary(u8)) throw new Error('not OLE2');
    const secShift = readU16(u8, 0x1e);
    const miniShift = readU16(u8, 0x20);
    if (secShift < 7 || secShift > 16 || miniShift < 4 || miniShift > secShift) throw new Error('bad OLE2 shifts');
    const secSize = 1 << secShift;
    const miniSize = 1 << miniShift;
    const dirStartSid = readI32(u8, 0x30);
    const miniCutoff = readU32(u8, 0x38);
    const miniFatStartSid = readI32(u8, 0x3c);
    const difatStartSid = readI32(u8, 0x44);
    const sectorSlice = (sid) => {
      const off = (sid + 1) * secSize;
      if (sid < 0 || off < 0 || off + secSize > u8.length) return null;
      return u8.subarray(off, off + secSize);
    };

    const fatSids = [];
    for (let i = 0; i < 109; i += 1) {
      const sid = readI32(u8, 0x4c + i * 4);
      if (sid < 0) break;
      fatSids.push(sid);
    }
    let dSid = difatStartSid;
    for (let step = 0; step < 64 && dSid >= 0; step += 1) {
      const sec = sectorSlice(dSid);
      if (!sec) break;
      const slots = Math.floor(secSize / 4) - 1;
      for (let i = 0; i < slots; i += 1) {
        const sid = readI32(sec, i * 4);
        if (sid >= 0) fatSids.push(sid);
      }
      dSid = readI32(sec, slots * 4);
    }

    const fat = [];
    fatSids.forEach((sid) => {
      const sec = sectorSlice(sid);
      if (!sec) return;
      for (let i = 0; i < secSize; i += 4) fat.push(readI32(sec, i));
    });

    const readFatChain = (startSid, limitSize) => {
      const parts = [];
      const seen = new Set();
      let sid = startSid;
      let total = 0;
      while (sid >= 0 && !seen.has(sid) && seen.size < 200000) {
        seen.add(sid);
        const sec = sectorSlice(sid);
        if (!sec) break;
        parts.push(sec);
        total += sec.length;
        if (limitSize != null && total >= limitSize) break;
        sid = sid < fat.length ? fat[sid] : -2;
      }
      const out = new Uint8Array(limitSize != null ? Math.min(limitSize, total) : total);
      let pos = 0;
      for (const p of parts) {
        const take = Math.min(p.length, out.length - pos);
        if (take <= 0) break;
        out.set(p.subarray(0, take), pos);
        pos += take;
      }
      return out;
    };

    const dirBytes = readFatChain(dirStartSid);
    const entries = [];
    for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
      const nameLen = readU16(dirBytes, off + 0x40);
      const name = (nameLen >= 2 && nameLen <= 64)
        ? (decodeWithEncoding(dirBytes.subarray(off, off + nameLen - 2), 'utf-16le', false) || '')
        : '';
      entries.push({
        name,
        type: dirBytes[off + 0x42],
        startSid: readI32(dirBytes, off + 0x74),
        size: readU32(dirBytes, off + 0x78),
      });
    }

    const rootEntry = entries.find((e) => e.type === 5) || entries[0];
    const wbEntry = entries.find((e) => e.type === 2 && /^(workbook|book)$/i.test(e.name));
    if (!wbEntry || !wbEntry.size) throw new Error('no Workbook stream');

    let wb;
    if (wbEntry.size < miniCutoff && rootEntry && rootEntry.startSid >= 0 && miniFatStartSid >= 0) {
      const miniStream = readFatChain(rootEntry.startSid, rootEntry.size);
      const miniFatBytes = readFatChain(miniFatStartSid);
      const miniFat = [];
      for (let i = 0; i + 4 <= miniFatBytes.length; i += 4) miniFat.push(readI32(miniFatBytes, i));
      const parts = [];
      const seen = new Set();
      let sid = wbEntry.startSid;
      let total = 0;
      while (sid >= 0 && !seen.has(sid) && total < wbEntry.size && seen.size < 200000) {
        seen.add(sid);
        const mOff = sid * miniSize;
        if (mOff + miniSize > miniStream.length) break;
        parts.push(miniStream.subarray(mOff, mOff + miniSize));
        total += miniSize;
        sid = sid < miniFat.length ? miniFat[sid] : -2;
      }
      wb = new Uint8Array(Math.min(wbEntry.size, total));
      let pos = 0;
      for (const p of parts) {
        const take = Math.min(p.length, wb.length - pos);
        if (take <= 0) break;
        wb.set(p.subarray(0, take), pos);
        pos += take;
      }
    } else {
      wb = readFatChain(wbEntry.startSid, wbEntry.size);
    }

    let encoding = 'gb18030';
    let sst = [];
    const bofStack = [];
    const sheets = [];
    let curCells = null;
    let pendingFormula = null;

    let pos = 0;
    while (pos + 4 <= wb.length) {
      const recType = readU16(wb, pos);
      const recLen = readU16(wb, pos + 2);
      const dataStart = pos + 4;
      const dataEnd = Math.min(wb.length, dataStart + recLen);
      const rec = wb.subarray(dataStart, dataEnd);
      pos = dataEnd;

      if (recType === 0x0809 && rec.length >= 4) {
        const subType = readU16(rec, 2);
        bofStack.push(subType);
        if (subType === 0x0010 && bofStack.length === 1) {
          curCells = new Map();
          sheets.push(curCells);
        }
        pendingFormula = null;
        continue;
      }
      if (recType === 0x000a) {
        bofStack.pop();
        if (bofStack.length === 0) curCells = null;
        pendingFormula = null;
        continue;
      }
      if (recType === 0x0042 && rec.length >= 2) {
        const cp = readU16(rec, 0);
        encoding = cp === 936 ? 'gb18030' : (cp === 1200 ? 'utf-16le' : 'gb18030');
        continue;
      }
      if (recType === 0x00fc) {
        const blocks = [rec];
        while (pos + 4 <= wb.length && readU16(wb, pos) === 0x003c) {
          const cLen = readU16(wb, pos + 2);
          const cStart = pos + 4;
          const cEnd = Math.min(wb.length, cStart + cLen);
          blocks.push(wb.subarray(cStart, cEnd));
          pos = cEnd;
        }
        sst = parseBiffSst(blocks, encoding);
        continue;
      }

      if (!curCells || bofStack[bofStack.length - 1] !== 0x0010) {
        pendingFormula = null;
        continue;
      }

      const setCell = (r, c, v) => {
        if (!curCells.has(r)) curCells.set(r, new Map());
        curCells.get(r).set(c, trimCell(v));
      };

      if (recType === 0x0207 && pendingFormula) {
        const str = decodeBiff16String(rec, 0, encoding);
        setCell(pendingFormula.r, pendingFormula.c, str.text);
        pendingFormula = null;
        continue;
      }
      pendingFormula = null;

      if (recType === 0x00fd && rec.length >= 10) {
        const r = readU16(rec, 0);
        const c = readU16(rec, 2);
        const idx = readU32(rec, 6);
        setCell(r, c, sst[idx] || '');
      } else if ((recType === 0x0204 || recType === 0x00d6) && rec.length >= 9) {
        const r = readU16(rec, 0);
        const c = readU16(rec, 2);
        const str = decodeBiff16String(rec, 6, encoding);
        setCell(r, c, str.text);
      } else if (recType === 0x0203 && rec.length >= 14) {
        const r = readU16(rec, 0);
        const c = readU16(rec, 2);
        const v = readF64LE(rec, 6);
        setCell(r, c, Number.isFinite(v) ? String(Number(v.toPrecision(12))) : '');
      } else if (recType === 0x027e && rec.length >= 10) {
        const r = readU16(rec, 0);
        const c = readU16(rec, 2);
        setCell(r, c, String(decodeRk(readI32(rec, 6))));
      } else if (recType === 0x00bd && rec.length >= 12) {
        const r = readU16(rec, 0);
        const colFirst = readU16(rec, 2);
        const colLast = readU16(rec, rec.length - 2);
        for (let c = colFirst; c <= colLast; c += 1) {
          const rkOff = 4 + (c - colFirst) * 6 + 2;
          if (rkOff + 4 <= rec.length - 2) {
            setCell(r, c, String(decodeRk(readI32(rec, rkOff))));
          }
        }
      } else if (recType === 0x0006 && rec.length >= 20) {
        const r = readU16(rec, 0);
        const c = readU16(rec, 2);
        if (rec[12] === 0xff && rec[13] === 0xff) {
          if (rec[6] === 0) pendingFormula = { r, c };
        } else {
          const v = readF64LE(rec, 6);
          setCell(r, c, Number.isFinite(v) ? String(Number(v.toPrecision(12))) : '');
        }
      }
    }

    return sheets
      .map((cellMap) => {
        const rowNums = [...cellMap.keys()].sort((a, b) => a - b);
        const rows = [];
        rowNums.forEach((r) => {
          const cols = cellMap.get(r);
          const maxCol = Math.max(...cols.keys(), 0);
          const line = [];
          for (let c = 0; c <= maxCol; c += 1) line.push(cols.get(c) || '');
          if (line.some(Boolean)) rows.push(line);
        });
        return rows;
      })
      .filter((rows) => rows.length > 0);
  }

  // ---- Pure-JS Offline PDF Extractor (FlateDecode + ObjStm + ToUnicode CJK CMap) ----

  function hexToUtf16Text(hex) {
    const clean = String(hex || '').replace(/\s+/g, '');
    if (!clean) return '';
    if (clean.length <= 2) return String.fromCharCode(parseInt(clean, 16));
    let out = '';
    for (let i = 0; i + 3 < clean.length; i += 4) {
      out += String.fromCharCode(parseInt(clean.slice(i, i + 4), 16));
    }
    if (clean.length % 4 === 2) {
      out += String.fromCharCode(parseInt(clean.slice(clean.length - 2), 16));
    }
    return out;
  }

  function addHexUnicode(hex, delta) {
    if (!delta) return hex;
    const len = hex.length;
    const base = parseInt(hex.slice(-4), 16) + delta;
    const prefix = len > 4 ? hex.slice(0, -4) : '';
    return prefix + (base & 0xffff).toString(16).padStart(Math.min(4, len), '0').toUpperCase();
  }

  function parseToUnicodeCMap(cmapText) {
    const map = new Map();
    let keyHexLen = 0;
    const bfcharRe = /beginbfchar([\s\S]*?)endbfchar/g;
    let cm = bfcharRe.exec(cmapText);
    while (cm) {
      const pairRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
      let pm = pairRe.exec(cm[1]);
      while (pm) {
        const src = pm[1].toUpperCase();
        if (!keyHexLen) keyHexLen = src.length;
        map.set(src, hexToUtf16Text(pm[2]));
        pm = pairRe.exec(cm[1]);
      }
      cm = bfcharRe.exec(cmapText);
    }

    const bfrangeRe = /beginbfrange([\s\S]*?)endbfrange/g;
    let rm = bfrangeRe.exec(cmapText);
    while (rm) {
      const rangeRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(\[[^\]]+\]|<[0-9A-Fa-f]+>)/g;
      let gm = rangeRe.exec(rm[1]);
      while (gm) {
        const width = gm[1].length;
        if (!keyHexLen) keyHexLen = width;
        const start = parseInt(gm[1], 16);
        const end = parseInt(gm[2], 16);
        const count = Math.min(2048, Math.max(0, end - start + 1));
        if (gm[3].startsWith('[')) {
          const arr = [];
          const itemRe = /<([0-9A-Fa-f]+)>/g;
          let am = itemRe.exec(gm[3]);
          while (am) { arr.push(am[1]); am = itemRe.exec(gm[3]); }
          for (let d = 0; d < count && d < arr.length; d += 1) {
            const key = (start + d).toString(16).padStart(width, '0').toUpperCase();
            map.set(key, hexToUtf16Text(arr[d]));
          }
        } else {
          const dstStart = gm[3].slice(1, -1);
          for (let d = 0; d < count; d += 1) {
            const key = (start + d).toString(16).padStart(width, '0').toUpperCase();
            map.set(key, hexToUtf16Text(addHexUnicode(dstStart, d)));
          }
        }
        gm = rangeRe.exec(rm[1]);
      }
      rm = bfrangeRe.exec(cmapText);
    }
    return { map, keyHexLen: keyHexLen || 4 };
  }

  function decodePdfLiteralBytes(str) {
    const out = [];
    for (let i = 0; i < str.length; i += 1) {
      const ch = str[i];
      if (ch === '\\' && i + 1 < str.length) {
        const nx = str[i + 1];
        if (nx === 'n') { out.push(10); i += 1; }
        else if (nx === 'r') { out.push(13); i += 1; }
        else if (nx === 't') { out.push(9); i += 1; }
        else if (nx === 'b') { out.push(8); i += 1; }
        else if (nx === 'f') { out.push(12); i += 1; }
        else if (nx === '\n' || nx === '\r') {
          i += 1;
          if (nx === '\r' && str[i + 1] === '\n') i += 1;
        } else if (/[0-7]/.test(nx)) {
          const oct = str.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)[0];
          out.push(parseInt(oct, 8) & 0xff);
          i += oct.length;
        } else {
          out.push(nx.charCodeAt(0) & 0xff);
          i += 1;
        }
      } else {
        out.push(ch.charCodeAt(0) & 0xff);
      }
    }
    return new Uint8Array(out);
  }

  function decodePdfTextBytes(bytes, cmap) {
    if (!bytes || !bytes.length) return '';
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      let s = '';
      for (let i = 2; i + 1 < bytes.length; i += 2) {
        s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
      }
      return s;
    }
    if (cmap && cmap.map && cmap.map.size) {
      const step = Math.max(1, Math.floor(cmap.keyHexLen / 2));
      if (bytes.length % step === 0) {
        let mapped = '';
        let hits = 0;
        for (let i = 0; i < bytes.length; i += step) {
          let k = '';
          for (let j = 0; j < step; j += 1) k += bytes[i + j].toString(16).padStart(2, '0').toUpperCase();
          if (cmap.map.has(k)) { mapped += cmap.map.get(k); hits += 1; }
        }
        if (hits > 0 && hits >= Math.floor(bytes.length / step / 2)) return mapped;
      }
    }
    const utf8 = decodeWithEncoding(bytes, 'utf-8', true);
    if (utf8 != null && !/[\u0000-\u0008]/.test(utf8)) return utf8;
    const gb = decodeWithEncoding(bytes, 'gb18030', false);
    if (gb != null) return gb;
    return bytesToLatin1(bytes);
  }

  function decodePdfHexText(hexStr, cmap, fallbackCMap) {
    const clean = String(hexStr || '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
    if (!clean) return '';
    const tryMap = (cm) => {
      if (!cm || !cm.map || !cm.map.size) return null;
      const step = cm.keyHexLen || 4;
      if (clean.length % step !== 0) return null;
      let out = '';
      let hits = 0;
      for (let i = 0; i < clean.length; i += step) {
        const key = clean.slice(i, i + step);
        if (cm.map.has(key)) { out += cm.map.get(key); hits += 1; }
      }
      return hits > 0 ? out : null;
    };
    const r1 = tryMap(cmap);
    if (r1 != null) return r1;
    const r2 = tryMap(fallbackCMap);
    if (r2 != null) return r2;
    const bytes = new Uint8Array(Math.floor(clean.length / 2));
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return decodePdfTextBytes(bytes, null);
    }
    if (clean.length >= 4 && clean.length % 4 === 0 && !/^(00)+$/.test(clean)) {
      const asUtf16 = hexToUtf16Text(clean);
      if (/[\u4e00-\u9fff0-9A-Za-z]/.test(asUtf16) && !/[\u0000-\u0008]/.test(asUtf16)) return asUtf16;
    }
    return decodePdfTextBytes(bytes, null);
  }

  function tokenizePdfContent(streamStr) {
    const tokens = [];
    const n = streamStr.length;
    let i = 0;
    while (i < n) {
      const ch = streamStr[i];
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\0') { i += 1; continue; }
      if (ch === '%') {
        while (i < n && streamStr[i] !== '\n' && streamStr[i] !== '\r') i += 1;
        continue;
      }
      if (ch === '(') {
        let depth = 1;
        let raw = '';
        i += 1;
        while (i < n && depth > 0) {
          const c = streamStr[i];
          if (c === '\\' && i + 1 < n) {
            raw += c + streamStr[i + 1];
            i += 2;
            continue;
          }
          if (c === '(') depth += 1;
          else if (c === ')') {
            depth -= 1;
            if (depth === 0) { i += 1; break; }
          }
          raw += c;
          i += 1;
        }
        tokens.push({ type: 'lit', value: raw });
        continue;
      }
      if (ch === '<') {
        if (streamStr[i + 1] === '<') {
          tokens.push({ type: 'op', value: '<<' });
          i += 2;
          continue;
        }
        const end = streamStr.indexOf('>', i + 1);
        const hex = end < 0 ? streamStr.slice(i + 1) : streamStr.slice(i + 1, end);
        tokens.push({ type: 'hex', value: hex });
        i = end < 0 ? n : end + 1;
        continue;
      }
      if (ch === '>' && streamStr[i + 1] === '>') {
        tokens.push({ type: 'op', value: '>>' });
        i += 2;
        continue;
      }
      if (ch === '[' || ch === ']') {
        tokens.push({ type: ch, value: ch });
        i += 1;
        continue;
      }
      if (ch === '/') {
        let j = i + 1;
        while (j < n && !/[\s()<>[\]{}/%]/.test(streamStr[j])) j += 1;
        tokens.push({ type: 'name', value: streamStr.slice(i + 1, j) });
        i = j;
        continue;
      }
      let j = i;
      while (j < n && !/[\s()<>[\]{}/%]/.test(streamStr[j])) j += 1;
      const word = streamStr.slice(i, j);
      if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
        tokens.push({ type: 'num', value: Number(word) });
      } else {
        tokens.push({ type: 'op', value: word });
      }
      i = j;
    }
    return tokens;
  }

  function mulMat(a, b) {
    return [
      a[0] * b[0] + a[1] * b[2],
      a[0] * b[1] + a[1] * b[3],
      a[2] * b[0] + a[3] * b[2],
      a[2] * b[1] + a[3] * b[3],
      a[4] * b[0] + a[5] * b[2] + b[4],
      a[4] * b[1] + a[5] * b[3] + b[5],
    ];
  }

  function applyPt(m, x, y) {
    return [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
  }

  function parsePdfContentStream(contentStr, fontMap, fallbackCMap, pageIdx) {
    const tokens = tokenizePdfContent(contentStr);
    const items = [];
    const ctmStack = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    let tm = [1, 0, 0, 1, 0, 0];
    let tlm = [1, 0, 0, 1, 0, 0];
    let tl = 14;
    let fontSize = 10;
    let activeFont = '';
    const stack = [];
    let seq = 0;

    const curCMap = () => (activeFont && fontMap.get(activeFont)) || null;
    const decodeTok = (tok) => {
      if (!tok) return '';
      if (tok.type === 'hex') return decodePdfHexText(tok.value, curCMap(), fallbackCMap);
      if (tok.type === 'lit') return decodePdfTextBytes(decodePdfLiteralBytes(tok.value), curCMap());
      return '';
    };
    const emitText = (txt, xOffset) => {
      if (!txt) return;
      const eff = mulMat(tm, ctm);
      const [x, y] = applyPt(eff, xOffset || 0, 0);
      seq += 1;
      items.push({ page: pageIdx, x, y, topDown: eff[3] < 0, seq, text: txt });
    };

    let idx = 0;
    while (idx < tokens.length) {
      const tok = tokens[idx];
      if (tok.type === '[') {
        const arr = [];
        idx += 1;
        while (idx < tokens.length && tokens[idx].type !== ']') {
          arr.push(tokens[idx]);
          idx += 1;
        }
        stack.push({ type: 'arr', value: arr });
        idx += 1;
        continue;
      }
      if (tok.type !== 'op') {
        stack.push(tok);
        idx += 1;
        continue;
      }
      const op = tok.value;
      if (op === 'q') {
        ctmStack.push(ctm.slice());
      } else if (op === 'Q') {
        if (ctmStack.length) ctm = ctmStack.pop();
      } else if (op === 'cm' && stack.length >= 6) {
        const vals = stack.splice(-6).map((t) => Number(t.value) || 0);
        ctm = mulMat(vals, ctm);
      } else if (op === 'BT') {
        tm = [1, 0, 0, 1, 0, 0];
        tlm = [1, 0, 0, 1, 0, 0];
      } else if (op === 'ET') {
        tm = [1, 0, 0, 1, 0, 0];
      } else if (op === 'Tf' && stack.length >= 2) {
        const sz = stack.pop();
        const nm = stack.pop();
        activeFont = nm.value || '';
        fontSize = Math.abs(Number(sz.value) || 10);
      } else if (op === 'TL' && stack.length >= 1) {
        tl = Number(stack.pop().value) || 0;
      } else if (op === 'Tm' && stack.length >= 6) {
        tm = stack.splice(-6).map((t) => Number(t.value) || 0);
        tlm = tm.slice();
      } else if ((op === 'Td' || op === 'TD') && stack.length >= 2) {
        const ty = Number(stack.pop().value) || 0;
        const tx = Number(stack.pop().value) || 0;
        if (op === 'TD') tl = -ty;
        tlm = mulMat([1, 0, 0, 1, tx, ty], tlm);
        tm = tlm.slice();
      } else if (op === 'T*') {
        tlm = mulMat([1, 0, 0, 1, 0, -tl], tlm);
        tm = tlm.slice();
      } else if (op === 'Tj' && stack.length >= 1) {
        emitText(decodeTok(stack.pop()), 0);
      } else if (op === 'TJ' && stack.length >= 1) {
        const arrTok = stack.pop();
        const elements = (arrTok && arrTok.type === 'arr') ? arrTok.value : [];
        let run = '';
        let runOff = 0;
        let curOff = 0;
        elements.forEach((el) => {
          if (el.type === 'num') {
            const dx = -(Number(el.value) / 1000) * fontSize;
            if (el.value < -350 && run) {
              emitText(run, runOff);
              run = '';
              curOff += dx;
              runOff = curOff;
            } else {
              curOff += dx;
            }
          } else {
            const s = decodeTok(el);
            if (!run) runOff = curOff;
            run += s;
            curOff += s.length * fontSize * 0.55;
          }
        });
        if (run) emitText(run, runOff);
      } else if (op === "'" && stack.length >= 1) {
        tlm = mulMat([1, 0, 0, 1, 0, -tl], tlm);
        tm = tlm.slice();
        emitText(decodeTok(stack.pop()), 0);
      } else if (op === '"' && stack.length >= 3) {
        const strTok = stack.pop();
        stack.splice(-2);
        tlm = mulMat([1, 0, 0, 1, 0, -tl], tlm);
        tm = tlm.slice();
        emitText(decodeTok(strTok), 0);
      }
      stack.length = 0;
      idx += 1;
    }
    return items;
  }

  async function extractPdfFromBytes(u8) {
    const rawStr = bytesToLatin1(u8);
    const objects = new Map();
    const objRe = /(\d+)\s+(\d+)\s+obj\b/g;
    let m = objRe.exec(rawStr);
    while (m) {
      const objNum = Number(m[1]);
      const bodyStart = m.index + m[0].length;
      const streamMarker = rawStr.indexOf('stream', bodyStart);
      const endObjMarker = rawStr.indexOf('endobj', bodyStart);
      if (endObjMarker < 0) break;

      let dictPart = '';
      let streamBytes = null;
      if (streamMarker >= 0 && streamMarker < endObjMarker) {
        const between = rawStr.slice(bodyStart, streamMarker);
        const nextChar = rawStr[streamMarker + 6];
        if (between.includes('<<') && (nextChar === '\r' || nextChar === '\n')) {
          dictPart = between;
          let sDataStart = streamMarker + 6;
          if (rawStr[sDataStart] === '\r' && rawStr[sDataStart + 1] === '\n') sDataStart += 2;
          else sDataStart += 1;

          const lenM = dictPart.match(/\/Length\s+(\d+)\b(?!\s+\d+\s+R)/);
          let sDataEnd = -1;
          if (lenM) {
            const declared = Number(lenM[1]);
            const probe = sDataStart + declared;
            if (probe <= u8.length && /^\s*endstream/.test(rawStr.slice(probe, probe + 16))) {
              sDataEnd = probe;
            }
          }
          if (sDataEnd < 0) {
            const es = rawStr.indexOf('endstream', sDataStart);
            if (es >= 0) {
              sDataEnd = es;
              if (sDataEnd > sDataStart && rawStr[sDataEnd - 1] === '\n') sDataEnd -= 1;
              if (sDataEnd > sDataStart && rawStr[sDataEnd - 1] === '\r') sDataEnd -= 1;
            }
          }
          if (sDataEnd >= sDataStart) {
            streamBytes = u8.subarray(sDataStart, sDataEnd);
          }
        }
      }
      if (!dictPart) dictPart = rawStr.slice(bodyStart, endObjMarker);

      if (streamBytes && /\/FlateDecode/.test(dictPart)) {
        try { streamBytes = await inflateZlib(streamBytes); } catch (_) {}
      }
      objects.set(objNum, { dict: dictPart, stream: streamBytes });
      objRe.lastIndex = endObjMarker + 6;
      m = objRe.exec(rawStr);
    }

    // Unpack /ObjStm compressed objects
    for (const [, obj] of [...objects.entries()]) {
      if (!obj.stream || !/\/ObjStm\b/.test(obj.dict)) continue;
      const nM = obj.dict.match(/\/N\s+(\d+)/);
      const firstM = obj.dict.match(/\/First\s+(\d+)/);
      if (!nM || !firstM) continue;
      const count = Number(nM[1]);
      const first = Number(firstM[1]);
      const txt = bytesToLatin1(obj.stream);
      const headerNums = txt.slice(0, first).trim().split(/\s+/).map(Number);
      for (let i = 0; i < count && i * 2 + 1 < headerNums.length; i += 1) {
        const num = headerNums[i * 2];
        const off = first + headerNums[i * 2 + 1];
        const nextOff = (i + 1 < count && (i + 1) * 2 + 1 < headerNums.length)
          ? first + headerNums[(i + 1) * 2 + 1]
          : txt.length;
        if (!objects.has(num)) {
          objects.set(num, { dict: txt.slice(off, nextOff), stream: null });
        }
      }
    }

    // Parse ToUnicode CMaps
    const cmapByObj = new Map();
    const mergedMap = new Map();
    let mergedWidth = 4;
    for (const [objNum, obj] of objects.entries()) {
      if (!obj.stream) continue;
      const text = bytesToLatin1(obj.stream);
      if (!/begincmap|beginbfchar|beginbfrange/.test(text)) continue;
      const parsed = parseToUnicodeCMap(text);
      if (parsed.map.size) {
        cmapByObj.set(objNum, parsed);
        mergedWidth = parsed.keyHexLen;
        parsed.map.forEach((v, k) => { if (!mergedMap.has(k)) mergedMap.set(k, v); });
      }
    }
    const fallbackCMap = { map: mergedMap, keyHexLen: mergedWidth };

    // Resolve Font objects -> ToUnicode CMaps
    const fontObjToCMap = new Map();
    for (const [objNum, obj] of objects.entries()) {
      const mTu = obj.dict.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
      if (mTu && cmapByObj.has(Number(mTu[1]))) {
        fontObjToCMap.set(objNum, cmapByObj.get(Number(mTu[1])));
      }
    }

    const extractFontNamesFromResources = (resDict) => {
      const map = new Map();
      const resolveSub = (txt) => {
        const refM = txt.match(/^(\d+)\s+\d+\s+R/);
        return refM && objects.has(Number(refM[1])) ? objects.get(Number(refM[1])).dict : txt;
      };
      const fontBlockM = resDict.match(/\/Font\s*(<<[\s\S]*?>>|\d+\s+\d+\s+R)/);
      if (!fontBlockM) return map;
      const block = fontBlockM[1].startsWith('<<') ? fontBlockM[1] : resolveSub(fontBlockM[1]);
      const pairRe = /\/([A-Za-z0-9_+.-]+)\s+(\d+)\s+\d+\s+R/g;
      let pm = pairRe.exec(block);
      while (pm) {
        const fObj = Number(pm[2]);
        if (fontObjToCMap.has(fObj)) map.set(pm[1], fontObjToCMap.get(fObj));
        pm = pairRe.exec(block);
      }
      return map;
    };

    // Walk /Page objects in order
    const pageObjs = [];
    for (const [objNum, obj] of objects.entries()) {
      if (/\/Type\s*\/Page\b(?!s)/.test(obj.dict)) {
        pageObjs.push([objNum, obj]);
      }
    }

    let allTextItems = [];
    if (pageObjs.length) {
      pageObjs.forEach(([, page], pIdx) => {
        let resDict = '';
        let cursor = page;
        for (let depth = 0; depth < 6 && cursor && !resDict; depth += 1) {
          const resM = cursor.dict.match(/\/Resources\s*(<<[\s\S]*?>>|\d+\s+\d+\s+R)/);
          if (resM) {
            if (resM[1].startsWith('<<')) resDict = resM[1];
            else {
              const refId = Number(resM[1].match(/^(\d+)/)[1]);
              resDict = objects.has(refId) ? objects.get(refId).dict : '';
            }
            break;
          }
          const parentM = cursor.dict.match(/\/Parent\s+(\d+)\s+\d+\s+R/);
          cursor = parentM && objects.has(Number(parentM[1])) ? objects.get(Number(parentM[1])) : null;
        }
        const fontMap = extractFontNamesFromResources(resDict);
        const contentRefs = [];
        const arrM = page.dict.match(/\/Contents\s*\[([\s\S]*?)\]/);
        if (arrM) {
          const rRe = /(\d+)\s+\d+\s+R/g;
          let rm = rRe.exec(arrM[1]);
          while (rm) { contentRefs.push(Number(rm[1])); rm = rRe.exec(arrM[1]); }
        } else {
          const singleM = page.dict.match(/\/Contents\s+(\d+)\s+\d+\s+R/);
          if (singleM) contentRefs.push(Number(singleM[1]));
        }
        const combinedStream = contentRefs
          .map((id) => (objects.get(id) && objects.get(id).stream ? bytesToLatin1(objects.get(id).stream) : ''))
          .join('\n');
        if (combinedStream) {
          allTextItems = allTextItems.concat(parsePdfContentStream(combinedStream, fontMap, fallbackCMap, pIdx));
        }
      });
    } else {
      // Fallback: inspect raw content streams
      let pIdx = 0;
      for (const [, obj] of objects.entries()) {
        if (!obj.stream) continue;
        const s = bytesToLatin1(obj.stream);
        if (/\bBT\b[\s\S]*?\b(?:Tj|TJ)\b/.test(s)) {
          allTextItems = allTextItems.concat(parsePdfContentStream(s, new Map(), fallbackCMap, pIdx));
          pIdx += 1;
        }
      }
    }

    // Group fragments into visual rows (by page, Y coordinate, then X coordinate)
    const pagesMap = new Map();
    allTextItems.forEach((it) => {
      if (!trimCell(it.text)) return;
      if (!pagesMap.has(it.page)) pagesMap.set(it.page, []);
      pagesMap.get(it.page).push(it);
    });

    const rows = [];
    const plainLines = [];
    [...pagesMap.keys()].sort((a, b) => a - b).forEach((pg) => {
      const items = pagesMap.get(pg);
      const topDownCount = items.filter((it) => it.topDown).length;
      const isTopDown = topDownCount > items.length / 2;
      const lines = [];
      items.forEach((it) => {
        let bucket = lines.find((ln) => Math.abs(ln.y - it.y) <= 3.5);
        if (!bucket) {
          bucket = { y: it.y, items: [] };
          lines.push(bucket);
        }
        bucket.items.push(it);
      });
      lines.sort((a, b) => (isTopDown ? a.y - b.y : b.y - a.y));
      lines.forEach((ln) => {
        ln.items.sort((a, b) => a.x - b.x || a.seq - b.seq);
        const cells = [];
        let curCell = '';
        let prevX = null;
        ln.items.forEach((it) => {
          const piece = trimCell(it.text);
          if (!piece) return;
          if (prevX != null && it.x - prevX > 14) {
            if (curCell) cells.push(trimCell(curCell));
            curCell = piece;
          } else {
            curCell = curCell ? `${curCell}${/^[a-zA-Z0-9]$/.test(curCell.slice(-1)) && /^[a-zA-Z0-9]$/.test(piece[0]) ? ' ' : ''}${piece}` : piece;
          }
          prevX = it.x + Math.max(piece.length * 5, 6);
        });
        if (curCell) cells.push(trimCell(curCell));
        if (cells.some(Boolean)) {
          rows.push(cells);
          plainLines.push(cells.join('\t'));
        }
      });
    });

    return {
      rows,
      plainText: plainLines.join('\n'),
      charCount: plainLines.join('').replace(/\s+/g, '').length,
    };
  }

  function formatSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  async function parseSupervisionSpreadsheet(input) {
    const fileName = String((input && input.fileName) || '');
    const mimeType = String((input && input.mimeType) || '').toLowerCase();
    const preferredFormKey = (input && input.preferredFormKey) || '';
    const lower = fileName.toLowerCase();
    const u8 = toUint8Array(input && input.bytes);

    // 1. Raster images: honest assisted manual / OCR-paste workflow
    if (/\.(png|jpe?g|gif|webp|bmp|heic|heif|tiff?)$/.test(lower) || (mimeType.startsWith('image/') && !mimeType.includes('svg'))) {
      const detected = detectFormKeyFromBlob(fileName, preferredFormKey);
      return fail(
        '图片评分表暂不支持纯离线自动 OCR 读分。已打开原图对照录入窗口，可边看原图边打分，或粘贴手机相册/微信「提取文字」结果一键自动填入。未生成督导表格。',
        { needsManualReview: true, sourceKind: 'image', detectedFormKey: detected }
      );
    }

    // 2. SVG images (may contain text elements)
    if (/\.svg$/.test(lower) || mimeType.includes('svg')) {
      const svgText = u8 ? decodeSmartText(u8) : String((input && input.text) || '');
      const extracted = trimCell(decodeXml(svgText.replace(/<\/(?:text|tspan)>/gi, '\n').replace(/<[^>]+>/g, ' ')));
      if (extracted.replace(/\s+/g, '').length >= 20) {
        const res = interpretPlainText(extracted, preferredFormKey);
        if (res.ok) return res;
        return Object.assign(res, { sourceKind: 'svg' });
      }
      const detected = detectFormKeyFromBlob(fileName + '\n' + extracted, preferredFormKey);
      return fail(
        'SVG 图片未包含完整评分文字。已打开原图对照录入窗口，可对照打分或粘贴识别文字自动填入。未生成督导表格。',
        { needsManualReview: true, sourceKind: 'image', detectedFormKey: detected }
      );
    }

    // 3. PDF documents
    if (/\.pdf$/.test(lower) || mimeType === 'application/pdf') {
      if (!u8 || !u8.length) {
        const detected = detectFormKeyFromBlob(fileName, preferredFormKey);
        return fail('没有读到 PDF 内容。已打开原件对照录入窗口。未生成督导表格。', {
          needsManualReview: true, sourceKind: 'pdf_scanned', detectedFormKey: detected,
        });
      }
      try {
        const pdf = await extractPdfFromBytes(u8);
        if (pdf.charCount < 20) {
          const detected = detectFormKeyFromBlob(fileName, preferredFormKey);
          return fail(
            '该 PDF 为扫描件/图片型 PDF，未检测到可选中文字层。已打开原件对照录入窗口，可对照打分或粘贴手机/微信提取的文字一键填入。未生成督导表格。',
            { needsManualReview: true, sourceKind: 'pdf_scanned', detectedFormKey: detected }
          );
        }
        const gridRes = interpretGrids([pdf.rows], preferredFormKey);
        if (gridRes.ok) return gridRes;
        const txtRes = interpretPlainText(pdf.plainText, preferredFormKey);
        if (txtRes.ok) return txtRes;
        const draft = txtRes.draft || gridRes.draft || null;
        return fail(txtRes.error || gridRes.error, {
          needsManualReview: true,
          sourceKind: 'pdf',
          detectedFormKey: (draft && draft.formKey) || txtRes.detectedFormKey || detectFormKeyFromBlob(pdf.plainText + '\n' + fileName, preferredFormKey),
          draft,
        });
      } catch (_) {
        const detected = detectFormKeyFromBlob(fileName, preferredFormKey);
        return fail(
          '这份 PDF 解析受限或为扫描件。已打开原件对照录入窗口，可对照打分或粘贴识别文字一键填入。未生成督导表格。',
          { needsManualReview: true, sourceKind: 'pdf_scanned', detectedFormKey: detected }
        );
      }
    }

    try {
      // 4. OpenXML .xlsx
      if (/\.xlsx$/.test(lower)) {
        if (!u8) return fail('没有读到 Excel 内容。未生成督导表格。');
        return interpretGrids(await gridsFromXlsx(u8), preferredFormKey);
      }

      // 5. OpenDocument .ods
      if (/\.ods$/.test(lower)) {
        if (!u8) return fail('没有读到 ODS 表格内容。未生成督导表格。');
        return interpretGrids(await gridsFromOds(u8), preferredFormKey);
      }

      // 6. Legacy .xls (real OLE2 binary BIFF8 or disguised HTML/XML)
      if (/\.xls$/.test(lower)) {
        if (u8 && isOle2Binary(u8)) {
          return interpretGrids(gridsFromBiff8Xls(u8), preferredFormKey);
        }
        const raw = u8 ? decodeSmartText(u8) : String((input && input.text) || '');
        if (!trimCell(raw)) return fail('没有读到 Excel (.xls) 内容。未生成督导表格。');
        if (/<Workbook|<Worksheet|<Row\b/i.test(raw)) {
          return interpretGrids(gridsFromSpreadsheetXml(raw), preferredFormKey);
        }
        if (/<table\b/i.test(raw)) {
          const parsedHtml = gridsFromHtml(raw);
          if (parsedHtml.grids.length) return interpretGrids(parsedHtml.grids, preferredFormKey);
          return interpretPlainText(parsedHtml.plainText, preferredFormKey);
        }
        return interpretGrids([parseDelimited(raw, detectDelim(raw))], preferredFormKey);
      }

      // 7. Word .docx
      if (/\.docx$/.test(lower)) {
        if (!u8) return fail('没有读到 Word (.docx) 内容。未生成督导表格。');
        const docx = await extractDocx(u8);
        if (docx.grids.length) {
          const gRes = interpretGrids(docx.grids, preferredFormKey);
          if (gRes.ok) return gRes;
          const pRes = interpretPlainText(docx.plainText, preferredFormKey);
          if (pRes.ok) return pRes;
          const draft = pRes.draft || gRes.draft || null;
          return fail(pRes.error || gRes.error, {
            sourceKind: 'docx',
            detectedFormKey: (draft && draft.formKey) || pRes.detectedFormKey || detectFormKeyFromBlob(docx.plainText + '\n' + fileName, preferredFormKey),
            draft,
          });
        }
        const pOnly = interpretPlainText(docx.plainText, preferredFormKey);
        return pOnly.ok ? pOnly : Object.assign(pOnly, { sourceKind: 'docx' });
      }

      // 8. Legacy binary .doc (not .docx)
      if (/\.doc$/.test(lower)) {
        return fail('旧版二进制 .doc 请先用 Word/WPS 另存为 .docx、.xlsx 或 PDF 后再上传。未生成督导表格。');
      }

      // 9. Text / HTML / XML / Markdown / JSON / CSV / TSV
      const text = (input && input.text != null) ? String(input.text) : (u8 ? decodeSmartText(u8) : '');
      if (!trimCell(text)) return fail('文件是空的，没有读出各项分数和评价内容。未生成督导表格。');

      if (/\.json$/.test(lower) || /^\s*\{/.test(text)) return parseJsonSupervision(text);
      if (/\.html?$/.test(lower) || /<table\b/i.test(text)) {
        const htmlParsed = gridsFromHtml(text);
        if (htmlParsed.grids.length) {
          const gRes = interpretGrids(htmlParsed.grids, preferredFormKey);
          if (gRes.ok) return gRes;
        }
        return interpretPlainText(htmlParsed.plainText, preferredFormKey);
      }
      if (/\.xml$/.test(lower) && /<Workbook|<Worksheet|<Row\b/i.test(text)) {
        return interpretGrids(gridsFromSpreadsheetXml(text), preferredFormKey);
      }
      if (/\.md$/.test(lower)) {
        const mdRows = gridFromMarkdown(text);
        if (mdRows.length) return interpretGrids([mdRows], preferredFormKey);
      }

      const delimRows = parseDelimited(text, detectDelim(text));
      const hasMultiColTable = delimRows.filter((r) => r.length >= 3).length >= 3;
      let gridRes = null;
      if (hasMultiColTable) {
        gridRes = interpretGrids([delimRows], preferredFormKey);
        if (gridRes.ok) return gridRes;
        if (gridRes.draft || (gridRes.error !== '没有读出各项分数和评价内容。未生成督导表格。' && gridRes.error !== '没有找到「实际得分」列。未生成督导表格。')) {
          return gridRes.draft ? Object.assign(gridRes, { sourceKind: 'ocr' }) : gridRes;
        }
      }
      const fallback = interpretPlainText(text, preferredFormKey);
      if (fallback.ok) return fallback;
      if (fallback.draft) return Object.assign(fallback, { sourceKind: 'ocr' });
      if (gridRes && gridRes.error && gridRes.error !== '没有读出各项分数和评价内容。未生成督导表格。') return gridRes;
      return Object.assign(fallback, { sourceKind: 'ocr' });
    } catch (_) {
      if (/\.xlsx$/.test(lower)) return fail('这份 Excel 读不出各项分数和评价内容。请另存为 CSV 后再上传。未生成督导表格。');
      if (/\.xls$/.test(lower)) return fail('这份 .xls 文件读不出各项分数和评价内容。建议另存为 .xlsx 或 CSV 后再上传。未生成督导表格。');
      if (/\.docx$/.test(lower)) return fail('这份 Word 文档读不出各项分数和评价内容，未生成督导表格。');
      return fail('没有读出各项分数和评价内容。未生成督导表格。');
    }
  }

  function parseSupervisionText(text, options) {
    return interpretPlainText(text, options && options.preferredFormKey);
  }

  const api = {
    SUPERVISION_FORMS,
    parseSupervisionSpreadsheet,
    parseSupervisionText,
    buildSupervisionCsv,
    decodeSmartText,
  };
  root.SUPERVISION_FORMS = SUPERVISION_FORMS;
  root.parseSupervisionSpreadsheet = parseSupervisionSpreadsheet;
  root.parseSupervisionText = parseSupervisionText;
  root.buildSupervisionCsv = buildSupervisionCsv;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
