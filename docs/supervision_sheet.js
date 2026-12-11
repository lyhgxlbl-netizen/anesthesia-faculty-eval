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
    return String(value ?? '').replace(/\u3000/g, ' ').trim();
  }

  function round1(n) {
    return Math.round(Number(n) * 10) / 10;
  }

  function fail(error) {
    return { ok: false, error };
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

  function finalizeForm(formKey, rawScores, rawRemarks, meta) {
    const spec = SUPERVISION_FORMS[formKey];
    if (!spec) return { ok: false, skip: false, error: '无法判断这是教学查房还是病例讨论评分表。未生成督导表格。' };
    if (!Array.isArray(rawScores) || rawScores.length !== spec.items.length) {
      const got = Array.isArray(rawScores) ? rawScores.length : 0;
      return { ok: false, skip: false, error: `需要 ${spec.items.length} 项分数，只读到 ${got} 项。未生成督导表格。` };
    }
    const scores = [];
    const missing = [];
    for (let i = 0; i < spec.items.length; i += 1) {
      const parsed = parseScoreCell(rawScores[i], spec.items[i].max);
      if (parsed.range) {
        return { ok: false, skip: false, error: `第 ${spec.items[i].no} 项得分超出标准分值 ${spec.items[i].max}。未生成督导表格。` };
      }
      if (parsed.missing) missing.push(spec.items[i].no);
      else scores.push(parsed.value);
    }
    if (missing.length) {
      return { ok: false, skip: false, error: `第 ${missing.join('、')} 项没有读到分数。未生成督导表格。` };
    }
    const remarks = spec.items.map((_, i) => trimCell(rawRemarks && rawRemarks[i]).slice(0, 200));
    const summary = trimCell(meta && meta.summary).slice(0, 1000);
    if (!summary && remarks.every((text) => !text)) {
      return { ok: false, skip: false, error: '已读到各项分数，但没有读到评价内容（各项备注，或「已有优势与须改进的不足」）。未生成督导表格。' };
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
    if (!result.ok) return fail(result.error);
    return { ok: true, forms: [{ formKey, entry: result.entry }] };
  }

  function detectDelim(text) {
    const sample = String(text).slice(0, 4000);
    const tabs = (sample.match(/\t/g) || []).length;
    const commas = (sample.match(/,/g) || []).length;
    return tabs > commas ? '\t' : ',';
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

  function detectFormKey(rows) {
    const title = (rows[0] || []).join('');
    const titleRounds = /教学查房/.test(title);
    const titleCase = /病例讨论/.test(title);
    if (titleRounds && !titleCase) return 'rounds';
    if (titleCase && !titleRounds) return 'caseDisc';
    const blob = rows.map((row) => row.join('\n')).join('\n');
    const hits = { rounds: 0, caseDisc: 0 };
    Object.keys(SUPERVISION_FORMS).forEach((key) => {
      SUPERVISION_FORMS[key].items.forEach((item) => {
        if (blob.includes(item.text.slice(0, 14))) hits[key] += 1;
      });
    });
    if (hits.rounds >= 8 && hits.rounds >= hits.caseDisc + 3) return 'rounds';
    if (hits.caseDisc >= 8 && hits.caseDisc >= hits.rounds + 3) return 'caseDisc';
    return '';
  }

  function findHeader(rows) {
    for (let i = 0; i < rows.length; i += 1) {
      const cells = rows[i].map(trimCell);
      const joined = cells.join('|');
      const hasScore = /实际得分|实得分|评定分/.test(joined) || /(?:^|\|)得分(?:\||$)/.test(joined) || cells.some((cell) => cell === '评分');
      const hasItem = /考核项目|评价项目|项目内容|评分标准|考核内容|指标/.test(joined) || cells.some((cell) => cell === '项目' || cell === '内容');
      const hasMax = cells.some((cell) => /标准分|满分/.test(cell));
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
      else if (/标准分|满分/.test(s) && !/得分/.test(s) && map.max < 0) map.max = index;
      else if (/实际得分|实得分|评定分|^得分$|^评分$/.test(s) && map.score < 0) map.score = index;
      else if (/考核项目|评价项目|项目内容|评分标准|考核内容|^项目$|^内容$|指标/.test(s) && map.text < 0) map.text = index;
    });
    return map;
  }

  function looksLikeTemplateBody(rows) {
    return rows.some((row) => Number(trimCell(row[0])) === 1 && trimCell(row[1]).length > 8);
  }

  function cellAfter(rows, labels) {
    for (const row of rows) {
      for (let i = 0; i < row.length; i += 1) {
        const s = trimCell(row[i]);
        if (!labels.some((label) => s === label)) continue;
        for (let j = i + 1; j < row.length; j += 1) {
          if (trimCell(row[j])) return trimCell(row[j]);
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
    const labelRe = /^(已有优势与须改进的不足|已有优势|优势与不足|优势与须改进|综合评价|总体评价|总评|评价意见|督导意见|评语)$/;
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

  function interpretGrid(rows) {
    if (!rows || !rows.length || !looksLikeForm(rows)) {
      return { ok: false, skip: true, error: '没有读出各项分数和评价内容。未生成督导表格。' };
    }
    const formKey = detectFormKey(rows);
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
      date: maybeExcelDate(cellAfter(rows, ['教学活动时间', '考评时间', '督导日期', '日期'])),
      topic: cellAfter(rows, ['课件内容', '教学内容', '教学主题', '主题', '课题']),
      speaker: cellAfter(rows, ['主讲老师', '主讲人', '授课教师', '被评教师', '被评老师']),
      supervisor: cellAfter(rows, ['督导老师', '督导专家', '评价人', '考评人', '考评专家']),
      summary: readSummary(rows),
    });
  }

  function interpretGrids(grids) {
    const goods = [];
    const errors = [];
    (grids || []).forEach((grid) => {
      splitByTitle(grid).forEach((rows) => {
        const result = interpretGrid(rows);
        if (result.ok) goods.push(result);
        else errors.push(result);
      });
    });
    if (!goods.length) {
      const specific = errors.find((item) => item && !item.skip);
      return fail((specific && specific.error) || '没有读出各项分数和评价内容。未生成督导表格。');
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

  function readU16(u8, offset) {
    return u8[offset] + u8[offset + 1] * 256;
  }

  function readU32(u8, offset) {
    return u8[offset] + u8[offset + 1] * 256 + u8[offset + 2] * 65536 + u8[offset + 3] * 16777216;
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

  async function inflateRaw(u8) {
    if (!u8 || !u8.length) return new Uint8Array();
    if (typeof DecompressionStream !== 'function') throw new Error('inflate unavailable');
    const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  function decodeXml(value) {
    return String(value || '')
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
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
    const matched = String(ref || '').match(/^([A-Z]+)/);
    if (!matched) return 0;
    let n = 0;
    for (const ch of matched[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  }

  function parseSheetXml(xml, shared) {
    const rows = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    let rowMatch = rowRe.exec(xml);
    while (rowMatch) {
      const cells = {};
      let maxCol = 0;
      const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      let cell = cellRe.exec(rowMatch[1]);
      while (cell) {
        const attrs = cell[1] || '';
        const body = cell[2] || '';
        const ref = (attrs.match(/\br="([A-Z]+)\d+"/) || [])[1];
        const col = colIndex(ref);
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

  async function gridsFromXlsx(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const entries = unzip(u8);
    const byName = new Map();
    for (const entry of entries) {
      const data = entry.method === 0 ? entry.comp : await inflateRaw(entry.comp);
      byName.set(entry.name.replace(/\\/g, '/'), data);
    }
    const sharedName = [...byName.keys()].find((name) => /sharedStrings\.xml$/.test(name));
    const shared = sharedName ? parseSharedStrings(new TextDecoder('utf-8').decode(byName.get(sharedName))) : [];
    const sheetNames = [...byName.keys()].filter((name) => /xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort();
    if (!sheetNames.length) throw new Error('no worksheet');
    return sheetNames.map((name) => parseSheetXml(new TextDecoder('utf-8').decode(byName.get(name)), shared));
  }

  async function parseSupervisionSpreadsheet(input) {
    const fileName = String((input && input.fileName) || '');
    const lower = fileName.toLowerCase();
    if (/\.(png|jpe?g|gif|webp|bmp|pdf|xls)$/.test(lower)) {
      return fail('这个文件读不出表格里的各项分数和评价内容。请上传 CSV 或 Excel（.xlsx）。未生成督导表格。');
    }
    try {
      if (/\.xlsx$/.test(lower)) {
        if (!input || input.bytes == null) return fail('没有读到 Excel 内容。未生成督导表格。');
        return interpretGrids(await gridsFromXlsx(input.bytes));
      }
      const text = String((input && input.text) || '');
      if (!trimCell(text)) return fail('文件是空的，没有读出各项分数和评价内容。未生成督导表格。');
      if (/\.json$/.test(lower) || /^\s*\{/.test(text)) return parseJsonSupervision(text);
      if (/\.md$/.test(lower)) {
        const mdRows = gridFromMarkdown(text);
        if (mdRows.length) return interpretGrids([mdRows]);
      }
      return interpretGrids([parseDelimited(text, detectDelim(text))]);
    } catch (_) {
      if (/\.xlsx$/.test(lower)) return fail('这份 Excel 读不出各项分数和评价内容。请另存为 CSV 后再上传。未生成督导表格。');
      return fail('没有读出各项分数和评价内容。未生成督导表格。');
    }
  }

  const api = { SUPERVISION_FORMS, parseSupervisionSpreadsheet, buildSupervisionCsv };
  root.SUPERVISION_FORMS = SUPERVISION_FORMS;
  root.parseSupervisionSpreadsheet = parseSupervisionSpreadsheet;
  root.buildSupervisionCsv = buildSupervisionCsv;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
