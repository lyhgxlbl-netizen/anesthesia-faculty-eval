'use strict';

const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');

const corsOriginStore = new AsyncLocalStorage();
const {
  sanitizeExamScreenshots,
  sanitizeTeachingSchedule,
  sanitizeTeachingSchedulesMap,
  projectExamScreenshots,
  projectTeachingSchedulesMap,
  projectMgmtMeetingsMap,
  sanitizeMeetingRecord,
  sanitizeMgmtMeetingsMap,
  mediaPayload,
  MEETING_MAX_COUNT,
} = require('./evidence');

const TOKEN_TTL_MS = 30 * 24 * 3600 * 1000;

const DEFAULT_INIT_PW = '88888888';
const EDU_ACTOR = {
  id: 0,
  emp_code: 'EDU001',
  name: '科教科复核员',
  role_label: '医院科教科交叉复核',
  system_role: 'director',
  is_teaching_group: false,
  is_edu_office: true,
};

const TABLE_C_MODULES = [
  { key: 'ethics', ownerId: 2, tsKey: 'ts_ethics', label: '师德与教学意识(10)' },
  { key: 'activity_research', ownerId: 3, tsKey: 'ts_act', label: '教学活动(30)+教研(10)' },
  { key: 'norm_exam', ownerId: 7, tsKey: 'ts_norm', label: '教学规范与出科考(30)' },
  { key: 'meeting', ownerId: 6, tsKey: 'ts_meeting', label: '会议与配合(5)' },
  { key: 'supervision', ownerId: 4, tsKey: 'ts_super', label: '督导与教学能力(15)' },
];

// 基地侧签核人按被评人确定，不能再把韩晓东(2003819)当成固定基地侧复核员。
const LI_YU_EMP = '2000725';
const XU_SHIHAO_EMP = '2006022';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function parseTs(ts) {
  if (!ts) return 0;
  const t = Date.parse(ts);
  return Number.isFinite(t) ? t : 0;
}

function hasPii(txt) {
  if (!txt) return false;
  const s = String(txt);
  return /(?<!\d)1[3-9]\d{9}(?!\d)/.test(s)
    || /(?<!\d)\d{17}[\dXx](?!\d)/.test(s)
    || /(住院号|病历号|患者姓名|病人姓名)\s*[:：]?\s*[\u4e00-\u9fa5A-Za-z0-9]{2,}/.test(s);
}

// 月评沿用 YYYY-MM，计入年度加权。季评 YYYY-Q1..Q4、年评 YYYY-Y 只作区分，不进入年度加权。
// 没有 period_kind 的旧记录：月份形如 YYYY-MM 视为月评，其余按编号识别。
function tableCPeriodTarget(draft, payload) {
  const kindRaw = String((payload && payload.period_kind) || '').trim();
  const monthRaw = String((payload && (payload.month || payload.eval_month)) || '').trim();
  if (!kindRaw || kindRaw === 'month') {
    const target = { kind: 'month', key: '', bag: draft.tableC };
    if (monthRaw) {
      const norm = normalizeTableAPeriod(monthRaw, 'month');
      target.key = norm.month;
    }
    return target;
  }
  const norm = normalizeTableAPeriod(monthRaw, kindRaw);
  if (norm.kind === 'month') throw HttpError(400, '季评或年评周期无效');
  if (!draft.tableCPeriods || typeof draft.tableCPeriods !== 'object' || Array.isArray(draft.tableCPeriods)) {
    draft.tableCPeriods = {};
  }
  if (!draft.tableCPeriods[norm.month] || typeof draft.tableCPeriods[norm.month] !== 'object') {
    draft.tableCPeriods[norm.month] = {};
  }
  return { kind: norm.kind, key: norm.month, bag: draft.tableCPeriods[norm.month] };
}

function stampTableCPeriod(rec, target) {
  if (!target || !target.key) return;
  rec.period_kind = target.kind;
  rec.eval_month = target.key;
}

function tableAPeriodKind(rec) {
  const kind = rec && rec.period_kind;
  if (kind === 'month' || kind === 'quarter' || kind === 'year') return kind;
  const month = String((rec && rec.month) || '');
  if (/^\d{4}-Q[1-4]$/.test(month)) return 'quarter';
  if (/^\d{4}-Y$/.test(month)) return 'year';
  return 'month';
}

function normalizeTableAPeriod(monthRaw, kindRaw) {
  const month = String(monthRaw || '').trim();
  const inferred = tableAPeriodKind({ month });
  const requested = String(kindRaw || '').trim();
  const kind = requested || inferred;
  if (kind !== 'month' && kind !== 'quarter' && kind !== 'year') {
    throw HttpError(400, '评价周期无效');
  }
  if (requested && requested !== inferred) {
    throw HttpError(400, '评价周期与周期编号不一致');
  }
  if (kind === 'month' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw HttpError(400, '月评周期须为 YYYY-MM');
  }
  if (kind === 'quarter' && !/^\d{4}-Q[1-4]$/.test(month)) {
    throw HttpError(400, '季评周期须为 YYYY-Q1 到 YYYY-Q4');
  }
  if (kind === 'year' && !/^\d{4}-Y$/.test(month)) {
    throw HttpError(400, '年评周期须为 YYYY-Y');
  }
  return { month, kind };
}

function sha256Hex(asciiStr) {
  return crypto.createHash('sha256').update(String(asciiStr), 'utf8').digest('hex');
}

function randomSaltHex() {
  return crypto.randomBytes(8).toString('hex');
}

function hashPasswordLocal(plain, salt) {
  const s = salt || randomSaltHex();
  return `sha256$${s}$${sha256Hex(`${s}:${String(plain)}`)}`;
}

function timingSafeHexEqual(aHex, bHex) {
  const a = Buffer.from(String(aHex || ''), 'utf8');
  const b = Buffer.from(String(bHex || ''), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function verifyPasswordLocal(plain, stored) {
  if (!stored) return String(plain) === DEFAULT_INIT_PW;
  const parts = String(stored).split('$');
  if (parts.length !== 3 || parts[0] !== 'sha256') {
    return timingSafeHexEqual(String(plain), String(stored));
  }
  const actual = sha256Hex(`${parts[1]}:${String(plain)}`);
  return timingSafeHexEqual(actual, parts[2]);
}

const EVAL_OPEN_AT = '2026-12-24T16:00:00.000Z';
// 教管表B：北京时间 2026-12-14 00:00。规培表A仍用 EVAL_OPEN_AT（北京时间 2026-12-25 00:00）。
const MGMT_EVAL_OPEN_AT = '2026-12-13T16:00:00.000Z';
const STALE_EVAL_OPEN_PREFIXES = ['2026-12-10T04:30:00', '2026-12-27T16:00:00'];
const REMINDER_MS = 7 * 24 * 60 * 60 * 1000;
const MAINTAINER_EMP = '2004820';
const ANON_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function canonicalOpenAt() {
  const override = String(process.env.AEVAL_EVAL_OPEN_AT || '').trim();
  if (override && Number.isFinite(Date.parse(override))) return new Date(Date.parse(override)).toISOString();
  return EVAL_OPEN_AT;
}

function canonicalMgmtOpenAt() {
  const override = String(process.env.AEVAL_MGMT_OPEN_AT || '').trim();
  if (override && Number.isFinite(Date.parse(override))) return new Date(Date.parse(override)).toISOString();
  return MGMT_EVAL_OPEN_AT;
}

// 规培开放时间被测试或部署提前时，教管表B跟着提前；正式时间相等时不提前，仍分开到 12 月 14 日。
function mgmtSubmissionAllowed(nowMs, residentOpenAtMs) {
  const now = Number(nowMs);
  if (now >= Date.parse(canonicalMgmtOpenAt())) return true;
  const canonicalResident = Date.parse(EVAL_OPEN_AT);
  const residentAt = Number(residentOpenAtMs);
  if (Number.isFinite(residentAt) && residentAt < canonicalResident && now >= residentAt) return true;
  return false;
}

function assertMgmtSubmissionOpen(draft) {
  const residentAt = Date.parse((draft && draft.evalOpenAt) || canonicalOpenAt());
  if (!mgmtSubmissionAllowed(Date.now(), residentAt)) {
    throw HttpError(403, '教管评价尚未开放。开始时间为北京时间 2026-12-14 00:00');
  }
}

function ensureResidentAccounts(draft) {
  if (!Array.isArray(draft.students)) draft.students = [];
  if (!draft.passwordHashes) draft.passwordHashes = {};
  const next = canonicalOpenAt();
  const current = String(draft.evalOpenAt || '');
  const stale = !current || STALE_EVAL_OPEN_PREFIXES.some((prefix) => current.startsWith(prefix)) || current !== next;
  if (stale) draft.evalOpenAt = next;
  return draft;
}

function newAnonCode(used) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const bytes = crypto.randomBytes(6);
    let body = '';
    for (let i = 0; i < 6; i++) body += ANON_ALPHABET[bytes[i] % ANON_ALPHABET.length];
    const code = `AN-${body}`;
    if (!used.has(code)) return code;
  }
  throw HttpError(500, '无法分配匿名编码');
}

function importResidentRoster(draft, rows, rotate) {
  ensureResidentAccounts(draft);
  if (!Array.isArray(rows) || !rows.length) throw HttpError(400, '学员名册为空');
  if (rotate) {
    const studentCodes = new Set((draft.students || []).map((s) => s.anon_code));
    const usedByScores = (draft.tableA || []).some((x) => studentCodes.has(x.rater_code));
    if (usedByScores) throw HttpError(400, '已有学员评价记录，不能更换匿名编码');
  }
  const rosterCodes = new Set((draft.roster || []).map((f) => f.emp_code));
  const byEmp = new Map((draft.students || []).map((s) => [s.emp_code, s]));
  const used = new Set((draft.students || []).map((s) => s.anon_code));
  let nextId = (draft.students || []).reduce((m, s) => Math.max(m, Number(s.id) || 0), 100);
  let created = 0;
  let rotated = 0;
  rows.forEach((raw) => {
    const emp = String(raw.emp_code || '').trim();
    const name = String(raw.name || '').trim();
    if (!emp || !name) throw HttpError(400, '学员名册需要工号和姓名');
    if (emp !== emp.toLowerCase()) throw HttpError(400, '工号中的字母须为小写');
    if (rosterCodes.has(emp)) throw HttpError(400, `工号 ${emp} 与已有师资登录冲突`);
    let stu = byEmp.get(emp);
    if (!stu) {
      const code = newAnonCode(used);
      used.add(code);
      stu = { id: ++nextId, emp_code: emp, name, anon_code: code };
      draft.students.push(stu);
      byEmp.set(emp, stu);
      if (!draft.passwordHashes[emp]) draft.passwordHashes[emp] = hashPasswordLocal(DEFAULT_INIT_PW);
      created += 1;
      return;
    }
    stu.name = name;
    if (rotate) {
      used.delete(stu.anon_code);
      const code = newAnonCode(used);
      used.add(code);
      stu.anon_code = code;
      rotated += 1;
    }
    if (!draft.passwordHashes[emp]) draft.passwordHashes[emp] = hashPasswordLocal(DEFAULT_INIT_PW);
  });
  draft.nextId = Math.max(Number(draft.nextId) || 500, nextId);
  return { imported: rows.length, created, rotated };
}

function buildPasswordHashes(roster, legacyPasswords) {
  const hashes = {};
  (roster || []).forEach((f) => {
    const pw = legacyPasswords && legacyPasswords[f.emp_code] ? legacyPasswords[f.emp_code] : DEFAULT_INIT_PW;
    hashes[f.emp_code] = hashPasswordLocal(pw);
  });
  const eduPw = legacyPasswords && legacyPasswords[EDU_ACTOR.emp_code] ? legacyPasswords[EDU_ACTOR.emp_code] : DEFAULT_INIT_PW;
  hashes[EDU_ACTOR.emp_code] = hashPasswordLocal(eduPw);
  return hashes;
}

function createInitialRosterAndPasswords() {
  const roster = [
    { id: 1,  emp_code: '2000725', name: '李宇',   title: '主任医师',   teach_years: 15, role_label: '基地主任(全权限)',  system_role: 'director',  is_teaching_group: true,  active_months: 12, trainee_months: 10, status: 'active' },
    { id: 2,  emp_code: '2006022', name: '徐时好', title: '主任医师',   teach_years: 14, role_label: '教学主任(全权限)',  system_role: 'director',  is_teaching_group: true,  active_months: 12, trainee_months: 11, status: 'active' },
    { id: 3,  emp_code: '2004868', name: '王静',   title: '副主任医师', teach_years: 10, role_label: '教学秘书B(全权限)', system_role: 'secretary', is_teaching_group: true,  active_months: 12, trainee_months: 9,  status: 'active' },
    { id: 4,  emp_code: '2010384', name: '林立',   title: '副主任医师', teach_years: 10, role_label: '教学秘书A(全权限)', system_role: 'secretary', is_teaching_group: true,  active_months: 12, trainee_months: 10, status: 'active' },
    { id: 5,  emp_code: '2007112', name: '黄晓敏', title: '副主任医师', teach_years: 9,  role_label: '带教老师',          system_role: 'teacher',   is_teaching_group: false, active_months: 12, trainee_months: 10, status: 'active' },
    { id: 6,  emp_code: '2004820', name: '李力',   title: '副主任医师', teach_years: 11, role_label: '技能导师(全权限)',  system_role: 'director',  is_teaching_group: true,  active_months: 12, trainee_months: 12, status: 'active' },
    { id: 7,  emp_code: '2006063', name: '陈颖',   title: '主治医师',   teach_years: 9,  role_label: '教学骨干(全权限)',  system_role: 'director',  is_teaching_group: true,  active_months: 12, trainee_months: 11, status: 'active' },
    { id: 8,  emp_code: '2003819', name: '韩晓东', title: '主任医师',   teach_years: 13, role_label: '教管督导(全权限)',  system_role: 'director',  is_teaching_group: true,  active_months: 12, trainee_months: 9,  status: 'active' },
    { id: 9,  emp_code: '1991427', name: '林峥',   title: '副主任医师', teach_years: 8,  role_label: '带教老师',          system_role: 'teacher',   is_teaching_group: false, active_months: 12, trainee_months: 8,  status: 'active' },
    { id: 10, emp_code: '1998665', name: '刘中砥', title: '副主任医师', teach_years: 6,  role_label: '带教老师',          system_role: 'teacher',   is_teaching_group: false, active_months: 12, trainee_months: 8,  status: 'active' },
    { id: 11, emp_code: '2004867', name: '吴柳青', title: '副主任医师', teach_years: 6,  role_label: '带教老师',          system_role: 'teacher',   is_teaching_group: false, active_months: 12, trainee_months: 7,  status: 'active' },
    { id: 12, emp_code: '2004873', name: '宋舒舒', title: '主治医师',   teach_years: 5,  role_label: '带教老师',          system_role: 'teacher',   is_teaching_group: false, active_months: 12, trainee_months: 7,  status: 'active' },
    { id: 13, emp_code: '2005963', name: '朱承武', title: '主治医师',   teach_years: 5,  role_label: '带教老师',          system_role: 'teacher',   is_teaching_group: false, active_months: 12, trainee_months: 6,  status: 'active' },
    { id: 14, emp_code: '2011437', name: '任晓听', title: '副主任医师', teach_years: 4,  role_label: '带教老师',          system_role: 'teacher',   is_teaching_group: false, active_months: 12, trainee_months: 5,  status: 'active' },
    { id: 15, emp_code: '2012541', name: '吴昭君', title: '主治医师',   teach_years: 4,  role_label: '新增带教(2026)',    system_role: 'teacher',   is_teaching_group: false, active_months: 9,  trainee_months: 6,  status: 'active' },
    { id: 16, emp_code: '2019222', name: '李俊杰', title: '主治医师',   teach_years: 3,  role_label: '新增带教(2026)',    system_role: 'teacher',   is_teaching_group: false, active_months: 5,  trainee_months: 3,  status: 'active' },
  ];
  const seeded = { roster, passwordHashes: buildPasswordHashes(roster, null) };
  ensureResidentAccounts(seeded);
  return seeded;
}

function createInitialState() {
  const seeded = createInitialRosterAndPasswords();
  return {
    roster: seeded.roster,
    tableA: [],
    tableB: [],
    tableC: {},
    tableCPeriods: {},
    teachingSchedules: {},
    mgmtMeetings: {},
    passwordHashes: seeded.passwordHashes,
    students: seeded.students,
    evalOpenAt: seeded.evalOpenAt || EVAL_OPEN_AT,
    tokenSecret: crypto.randomBytes(32).toString('hex'),
    nextId: 500,
    schemaVersion: 8,
  };
}

function buildDemoSeedData(roster) {
  const idToCode = Object.fromEntries((roster || []).map((f) => [f.id, f.emp_code]));
  const taSeed = {
    2:  [[24,24,24,24,'查房分层提问非常清晰，收获极大。'],[24,24,23,24,'出科前一对一反馈很细致。'],[24,23,24,23,'']],
    1:  [[24,24,24,23,'危重症麻醉讲解透彻，示范规范。'],[24,24,23,23,''],[23,24,24,23,'']],
    7:  [[24,24,23,24,'TEE与心功能评估讲得很实用。'],[23,24,24,23,''],[24,23,23,23,'']],
    6:  [[23,24,24,23,'技能实操和模拟演练主操机会多。'],[23,23,24,23,''],[23,23,23,22,'']],
    3:  [[23,23,23,23,'产科麻醉教学规范，时间安排合理。'],[23,23,22,23,''],[22,23,23,22,'']],
    4:  [[22,23,22,23,'超声引导穿刺讲解细致。'],[22,22,22,22,''],[22,22,23,21,'']],
    5:  [[22,22,22,23,'出科考点评切中要点。'],[22,22,22,22,''],[21,22,22,22,'']],
    8:  [[22,22,21,22,'小儿麻醉细节把关严格。'],[21,22,21,21,''],[21,21,21,22,'']],
    15: [[22,21,22,21,'青年老师耐心细致，愿意手把手带教。'],[21,21,21,21,''],[21,21,21,20,'']],
    9:  [[21,21,21,21,''],[20,21,21,20,''],[21,20,20,21,'']],
    10: [[20,20,21,20,''],[20,20,20,20,''],[20,20,20,19,'']],
    11: [[20,20,19,20,''],[19,20,20,19,''],[20,19,19,20,'']],
    12: [[19,19,19,19,'建议增加术中病例原理启发提问。'],[19,19,18,19,''],[18,19,19,18,'']],
    13: [[18,18,18,18,'带教主动性可进一步提高。'],[18,18,18,17,''],[17,18,18,18,'']],
    14: [[17,17,17,17,'希望减少单向讲课，增加床旁实践互动。'],[17,18,16,17,''],[16,17,17,16,'']],
    16: [[23,22,22,22,'返岗后带教认真负责。'],[22,22,22,21,'']],
  };
  const tableA = [];
  let sid = 1;
  Object.entries(taSeed).forEach(([fid, arr]) => {
    arr.forEach(([a1, a2, a3, a4, comm], i) => {
      tableA.push({
        id: sid, fid: +fid, emp_code: idToCode[+fid] || '',
        rater_code: `X2026-${String(sid).padStart(3, '0')}`,
        month: `2026-0${i + 4}`, a1, a2, a3, a4, total: a1 + a2 + a3 + a4,
        valid: true, comments: comm,
      });
      sid++;
    });
  });

  const tbSeed = {
    2:  [[28,38,19,10], [[1,28,38,19,10],[7,28,37,18,10]]],
    1:  [[28,37,18,10], [[2,28,37,19,10],[7,27,37,18,10]]],
    7:  [[27,37,18,10], [[1,28,37,18,10],[8,27,36,18,10]]],
    6:  [[27,37,18,9],  [[2,27,37,18,9], [7,27,36,18,9]]],
    3:  [[27,36,18,9],  [[1,26,36,18,9], [8,27,35,18,9]]],
    4:  [[26,35,18,9],  [[2,26,35,17,9], [7,26,35,18,9]]],
    5:  [[26,35,17,9],  [[1,26,35,17,9], [7,26,34,17,9]]],
    8:  [[26,34,17,9],  [[1,25,34,17,9], [7,25,34,17,9]]],
    15: [[25,34,17,9],  [[7,25,34,17,9], [8,25,33,17,9]]],
    9:  [[25,33,16,9],  [[8,24,33,16,9], [7,24,32,16,9]]],
    10: [[24,32,16,8],  [[8,24,32,16,8], [7,23,32,16,8]]],
    11: [[24,32,16,8],  [[8,23,31,16,8], [7,23,31,16,8]]],
    12: [[23,31,15,8],  [[8,22,30,15,8], [7,22,30,15,8]]],
    13: [[22,30,15,8],  [[8,21,28,14,8], [7,21,29,15,7]]],
    14: [[26,34,16,8],  [[8,20,27,14,7], [7,20,28,14,7]]],
    16: [[25,33,16,9],  [[8,25,33,16,9], [7,25,33,16,9]]],
  };
  const tableB = [];
  let bid = 1;
  Object.entries(tbSeed).forEach(([fid, [selfT, peers]]) => {
    tableB.push({
      id: bid++, fid: +fid, emp_code: idToCode[+fid] || '',
      type: 'self', evalId: +fid, eval_emp_code: idToCode[+fid] || '',
      b1: selfT[0], b2: selfT[1], b3: selfT[2], b4: selfT[3],
      total: selfT[0] + selfT[1] + selfT[2] + selfT[3],
    });
    peers.forEach(([eid, b1, b2, b3, b4]) => {
      tableB.push({
        id: bid++, fid: +fid, emp_code: idToCode[+fid] || '',
        type: 'peer', evalId: eid, eval_emp_code: idToCode[eid] || '',
        b1, b2, b3, b4, total: b1 + b2 + b3 + b4,
      });
    });
  });
  [1, 2, 7].forEach((fid) => tableB.push({
    id: bid++, fid, emp_code: idToCode[fid] || '',
    type: 'peer', evalId: 9, eval_emp_code: idToCode[9] || '',
    b1: 29, b2: 38, b3: 19, b4: 10, total: 96,
  }));

  const tableC = {
    2:  { ethics_deduct:0, ethics_note:'无违规', sched_status:'正常排课', n_skill:2, n_round:2, n_case:1, n_lecture:1, n_super:2, research_detail:'市级住培教学课题PI；核心教学论文', research_score:9, act_note:'教学活动满额30分', exam_deduct:0, norm_deduct:0, norm_note:'出科考与手册审核全部按期完成', meeting_attend:'是', meeting_deduct:0, meeting_note:'教管成员教学例会全勤', super_raw:'14.0', super_note:'Q2/Q3现场督导均≥93分', veto:false, status:'approved', rev_base_code:'2000725', rev_edu_code:'EDU001' },
    1:  { ethics_deduct:0, ethics_note:'无违规', sched_status:'正常排课', n_skill:2, n_round:2, n_case:1, n_lecture:2, n_super:1, research_detail:'省级住培教改立项；核心期刊一作', research_score:9, act_note:'省级评估重点带教示范', exam_deduct:0, norm_deduct:0, norm_note:'教学档案与出科审核全勤达标', meeting_attend:'是', meeting_deduct:0, meeting_note:'主持并全勤参加教管例会', super_raw:'93', super_note:'Q3现场督导93分折算14分', veto:false, status:'approved', rev_edu_code:'EDU001' },
    7:  { ethics_deduct:0, ethics_note:'无违规', sched_status:'正常排课', n_skill:2, n_round:2, n_case:1, n_lecture:1, n_super:1, research_detail:'一作核心教学论文；TEE课程建设', research_score:8, act_note:'TEE技能实操带教突出', exam_deduct:0, norm_deduct:0, norm_note:'考核归档零超时', meeting_attend:'是', meeting_deduct:0, meeting_note:'教管例会全勤', super_raw:'13.0', super_note:'心功能评估教学查房督导良好', veto:false, status:'approved', rev_base_code:'2006022', rev_edu_code:'EDU001' },
    6:  { ethics_deduct:0, ethics_note:'无违规', sched_status:'正常排课', n_skill:2, n_round:2, n_case:1, n_lecture:1, n_super:0, research_detail:'院级技能竞赛一等奖；危机模拟脚本', research_score:8, act_note:'模拟演练带教满额', exam_deduct:0, norm_deduct:1, norm_note:'1次轮转记录补充归档扣1分', meeting_attend:'是', meeting_deduct:0, meeting_note:'教管例会全勤', super_raw:'13.0', super_note:'气道技能工作坊现场督导优良', veto:false, status:'approved', rev_base_code:'2006022', rev_edu_code:'EDU001' },
    3:  { ethics_deduct:0, ethics_note:'无违规', sched_status:'正常排课', n_skill:1, n_round:2, n_case:2, n_lecture:2, n_super:1, research_detail:'院级模拟课程与题库建设', research_score:5, act_note:'产科教学任务完成良好', exam_deduct:0, norm_deduct:2, norm_note:'1次轮转手册审核超时扣2分', meeting_attend:'是', meeting_deduct:0, meeting_note:'教管例会全勤(待交叉复核)', super_raw:'13.5', super_note:'产科麻醉教学查房督导良好', veto:false, status:'pending_cross_review' },
    4:  { ethics_deduct:0, ethics_note:'无违规', sched_status:'正常排课', n_skill:1, n_round:2, n_case:1, n_lecture:1, n_super:2, research_detail:'超声引导神经阻滞规范课件', research_score:4, act_note:'技能培训规范达标', exam_deduct:0, norm_deduct:1, norm_note:'台账核对补录扣1分', meeting_attend:'是', meeting_deduct:0, meeting_note:'负责会议签到且全勤', super_raw:'13.0', super_note:'超声穿刺现场督导良好', veto:false, status:'approved', rev_base_code:'2006022', rev_edu_code:'EDU001' },
    8:  { ethics_deduct:0, ethics_note:'无违规', sched_status:'正常排课', n_skill:1, n_round:2, n_case:1, n_lecture:1, n_super:1, research_detail:'小儿急诊麻醉案例汇编', research_score:6, act_note:'小儿气道培训有序完成', exam_deduct:0, norm_deduct:2, norm_note:'出科资料延迟2日提交扣2分', meeting_attend:'是', meeting_deduct:1, meeting_note:'急诊冲突缺会未书面补审扣1分', super_raw:'13.0', super_note:'小儿麻醉查房现场督导良好', veto:false, status:'approved', rev_base_code:'2006022', rev_edu_code:'EDU001' },
    5:  { ethics_deduct:0, ethics_note:'无违规', sched_status:'正常排课', n_skill:1, n_round:2, n_case:1, n_lecture:1, n_super:1, research_detail:'院级出科考核题库建设', research_score:5, act_note:'配合出科考核与带教', exam_deduct:0, norm_deduct:2, norm_note:'手册审核轻微滞后扣2分', meeting_attend:'否', meeting_deduct:0, meeting_note:'非教管成员不计参会赋分', super_raw:'13.0', super_note:'教学规范及督导反馈良好', veto:false, status:'approved', rev_base_code:'2000725' },
    15: { ethics_deduct:0, ethics_note:'无违规', sched_status:'客观未排课', n_skill:0, n_round:0, n_case:0, n_lecture:0, n_super:0, research_detail:'青年教师微课比赛获奖', research_score:5, act_note:'在岗9月客观未排课按18分及格兜底', exam_deduct:0, norm_deduct:0.5, norm_note:'规范达标(微调0.5分)', meeting_attend:'否', meeting_deduct:0, meeting_note:'非教管成员', super_raw:'13.0', super_note:'腔镜呼吸力学查房督导良好', veto:false, status:'approved', rev_base_code:'2000725' },
    9:  { ethics_deduct:0, ethics_note:'无违规', sched_status:'正常排课', n_skill:1, n_round:1, n_case:1, n_lecture:2, n_super:1, research_detail:'科室临床教学案例整理', research_score:3, act_note:'常规排课活动完成', exam_deduct:0, norm_deduct:1, norm_note:'1次系统审核延迟扣1分', meeting_attend:'否', meeting_deduct:0, meeting_note:'非教管成员', super_raw:'未评分', super_note:'当年未抽检按及格分9分兜底计入', veto:false, status:'approved', rev_base_code:'2000725' },
    10: { ethics_deduct:0, ethics_note:'无违规', sched_status:'正常排课', n_skill:1, n_round:2, n_case:1, n_lecture:1, n_super:0, research_detail:'无', research_score:0, act_note:'完成年度基础带教次数', exam_deduct:3, norm_deduct:2, norm_note:'出科考延期扣3分，手册超时扣2分', meeting_attend:'否', meeting_deduct:0, meeting_note:'非教管成员', super_raw:'12.0', super_note:'现场带教达标', veto:false, status:'approved', rev_base_code:'2000725' },
    11: { ethics_deduct:0, ethics_note:'无违规', sched_status:'正常排课', n_skill:1, n_round:1, n_case:0, n_lecture:2, n_super:0, research_detail:'无', research_score:0, act_note:'日间手术室带教，活动偏少', exam_deduct:3, norm_deduct:2, norm_note:'出科考延期扣3分，规范扣2分', meeting_attend:'否', meeting_deduct:0, meeting_note:'非教管成员', super_raw:'11.5', super_note:'教学设计较完整但互动需加强', veto:false, status:'approved', rev_base_code:'2000725' },
    12: { ethics_deduct:0, ethics_note:'无违规', sched_status:'正常排课', n_skill:0, n_round:2, n_case:1, n_lecture:1, n_super:0, research_detail:'无', research_score:0, act_note:'技能培训次数待补齐', exam_deduct:3, norm_deduct:2, norm_note:'出科考未按期扣3分，规范扣2分', meeting_attend:'否', meeting_deduct:0, meeting_note:'非教管成员', super_raw:'11.5', super_note:'带教小讲课启发提问需改进', veto:false, status:'approved', rev_base_code:'2000725' },
    13: { ethics_deduct:2, ethics_note:'带教态度待改善扣2分', sched_status:'正常排课', n_skill:0, n_round:1, n_case:1, n_lecture:1, n_super:0, research_detail:'无', research_score:0, act_note:'教学活动次数偏少', exam_deduct:6, norm_deduct:4, norm_note:'出科考漏考2次扣6分，规范扣4分', meeting_attend:'否', meeting_deduct:0, meeting_note:'非教管成员', super_raw:'10.5', super_note:'查房组织松散，未严格执行带教规范', veto:false, status:'approved', rev_base_code:'2000725' },
    14: { ethics_deduct:2, ethics_note:'带教规范通报整改扣2分', sched_status:'正常排课', n_skill:0, n_round:1, n_case:1, n_lecture:1, n_super:0, research_detail:'无', research_score:0, act_note:'授课与查房次数不足', exam_deduct:10, norm_deduct:5, norm_note:'出科考核及轮转手册滞后扣分', meeting_attend:'否', meeting_deduct:0, meeting_note:'非教管成员', super_raw:'9.5', super_note:'Q2查房做成小讲课触发附件8，已安排改善辅导', veto:false, status:'approved', rev_base_code:'2000725' },
    16: { ethics_deduct:0, ethics_note:'无违规', sched_status:'客观未排课', n_skill:0, n_round:0, n_case:0, n_lecture:0, n_super:0, research_detail:'返岗病例总结汇报', research_score:2, act_note:'进修返岗在岗5月客观未排课按18分计', exam_deduct:0, norm_deduct:2, norm_note:'返岗衔接期病历审核提示扣2分', meeting_attend:'否', meeting_deduct:0, meeting_note:'非教管成员', super_raw:'未评分', super_note:'未在督导轮转周期内按及格分9分兜底', veto:false, status:'approved', rev_base_code:'2000725' },
  };
  Object.keys(tableC).forEach((fid) => {
    tableC[fid].emp_code = idToCode[+fid] || '';
  });
  const packed = { roster, tableA, tableB, tableC };
  purgeLiYuEvaluateeRecords(packed);
  return { tableA: packed.tableA, tableB: packed.tableB, tableC: packed.tableC };
}

function isBaseDirector(f) {
  return Boolean(f && (Number(f.id) === 1 || f.emp_code === LI_YU_EMP || f.emp_code === 'T001'));
}

function isXuShihao(f) {
  return Boolean(f && (Number(f.id) === 2 || f.emp_code === XU_SHIHAO_EMP));
}

function isFullAdmin(actor) {
  return Boolean(actor && (actor.is_edu_office || actor.is_teaching_group || actor.system_role === 'director' || actor.system_role === 'secretary'));
}

function isEduSideReviewer(actor) {
  return Boolean(actor && actor.is_edu_office);
}

function isSamePerson(a, b) {
  if (!a || !b) return false;
  if (a.emp_code && b.emp_code && a.emp_code === b.emp_code) return true;
  const aId = Number(a.id);
  const bId = Number(b.id);
  return Number.isFinite(aId) && Number.isFinite(bId) && aId > 0 && aId === bId;
}

function actorMatchesEmp(actor, emp) {
  if (!actor || !emp) return false;
  if (actor.emp_code === emp) return true;
  if (emp === LI_YU_EMP && (Number(actor.id) === 1 || actor.emp_code === 'T001')) return true;
  if (emp === XU_SHIHAO_EMP && Number(actor.id) === 2) return true;
  return false;
}

/** 基地主任李宇不作为被评对象。名册、登录和给别人签字的记录都保留。 */
function isScoreEvaluatee(f) {
  return Boolean(f) && !isBaseDirector(f);
}

/**
 * 最终复核人只有李宇。被评人是李宇本人时没有复核人。
 */
function designatedBaseSideCode(tgt) {
  if (!isScoreEvaluatee(tgt)) return '';
  return LI_YU_EMP;
}

function baseSignatureIsValid(code, tgt) {
  if (!code || !isScoreEvaluatee(tgt)) return false;
  if (code === tgt.emp_code) return false;
  return code === LI_YU_EMP;
}

function isDesignatedBaseSideReviewer(actor, tgt) {
  if (!actor || !isScoreEvaluatee(tgt) || isEduSideReviewer(actor) || isSamePerson(actor, tgt)) return false;
  return actorMatchesEmp(actor, LI_YU_EMP);
}

/** 谁可以终审这一位被评人。只有李宇，且不能签自己；科教科、徐时好和其他教管都不能终审。 */
function canFinalReviewEvaluatee(actor, tgt) {
  if (!actor || !isScoreEvaluatee(tgt)) return false;
  if (isSamePerson(actor, tgt)) return false;
  return actorMatchesEmp(actor, LI_YU_EMP);
}

/** 可改任意表B模块的人：基地主任李宇与科教科。韩晓东不再拥有该权限。徐时好只改自己负责的模块。 */
function canOverrideTableCModule(actor) {
  return Boolean(actor && (isEduSideReviewer(actor) || actorMatchesEmp(actor, LI_YU_EMP)));
}

function baseSideWaitingLabel(tgt) {
  if (!isScoreEvaluatee(tgt)) return '基地主任不参与被评分';
  return '基地主任李宇(2000725)';
}

function recusalRequirement(tgt) {
  if (!tgt) return '';
  if (!isScoreEvaluatee(tgt)) return '基地主任不参与被评分';
  return '由基地主任李宇(2000725)复核签字后生效';
}

/**
 * 已生效的旧记录保持生效，不因复核人变化改分。
 * 教管旧双签（指定基地侧 + 科教科）、科教科单独生效、李宇签字都算历史有效。
 * 李宇本人的记录不在这里改状态，删除要走单独的上线脚本。
 */
function legacyApprovalStands(tgt, tc) {
  if (!tc || tc.status !== 'approved' || !tgt) return false;
  if (!isScoreEvaluatee(tgt)) return true;
  const eduOk = tc.rev_edu_code === EDU_ACTOR.emp_code || tc.reviewedByCode === EDU_ACTOR.emp_code;
  const liCode = tc.rev_base_code === LI_YU_EMP && tc.rev_base_code !== tgt.emp_code;
  const liBy = tc.reviewedByCode === LI_YU_EMP && tc.reviewedByCode !== tgt.emp_code;
  if (tgt.is_teaching_group) {
    const oldBase = isXuShihao(tgt) ? LI_YU_EMP : XU_SHIHAO_EMP;
    const oldDual = tc.rev_base_code === oldBase && tc.rev_base_code !== tgt.emp_code && eduOk;
    return Boolean(oldDual || eduOk || liCode || liBy);
  }
  return Boolean(liCode || liBy || eduOk);
}

function normalizeTableCEntry(fid, tc) {
  if (!tc || typeof tc !== 'object') return tc;
  if (
    tc.ethics_deduct !== undefined || tc.sched_status !== undefined || tc.exam_deduct !== undefined
    || tc.ts_ethics || tc.ts_act || tc.ts_norm || tc.ts_meeting || tc.ts_super
    || (tc.c1 === undefined && tc.c2 === undefined)
  ) return tc;
  const c1 = Number(tc.c1 ?? 10);
  const c2 = Number(tc.c2 ?? 24);
  const c3 = Number(tc.c3 ?? 25);
  const c4 = Number(tc.c4 ?? 5);
  const c5 = Number(tc.c5 ?? 9);
  const c6 = Number(tc.c6 ?? 0);
  return {
    ...tc,
    ethics_deduct: +Math.max(0, 10 - Math.min(10, c1)).toFixed(1),
    ethics_note: tc.note || '',
    sched_status: '正常排课', n_skill: 0, n_round: 0, n_case: 0, n_lecture: 0, n_super: Math.min(30, Math.round(c2)),
    research_detail: '', research_score: Math.min(10, Math.max(0, c6)), act_note: '',
    exam_deduct: +Math.max(0, 30 - Math.min(30, c3)).toFixed(1), norm_deduct: 0, norm_note: '',
    meeting_attend: c4 > 0 ? '是' : '否', meeting_deduct: c4 > 0 ? +Math.max(0, 5 - c4).toFixed(1) : 0, meeting_note: '',
    super_raw: String(Math.min(15, Math.max(0, c5))), super_note: '',
  };
}

function reconcileTableCSignatures(tgt, tc) {
  if (!tc || typeof tc !== 'object') return tc;
  if (!isScoreEvaluatee(tgt)) return tc;
  if (tc.status === 'rejected') {
    tc.rev_base_code = ''; tc.rev_base_at = ''; tc.rev_edu_code = ''; tc.rev_edu_at = '';
    return tc;
  }
  if (tc.status === 'approved') {
    if (!legacyApprovalStands(tgt, tc)) {
      tc.status = tgt && tgt.is_teaching_group ? 'pending_cross_review' : 'pending';
    }
    return tc;
  }
  const liSigned = baseSignatureIsValid(tc.rev_base_code, tgt)
    || (tc.reviewedByCode === LI_YU_EMP && tc.reviewedByCode !== tgt.emp_code);
  if (liSigned) {
    tc.status = 'approved';
    if (!tc.rev_base_code) tc.rev_base_code = LI_YU_EMP;
  }
  return tc;
}

/**
 * 删除被评人是李宇的评分。不删除他给别人录入或复核的记录，也不删除名册和账号。
 * 只在明确调用时执行。上线前不要对线上库调用。
 */
function purgeLiYuEvaluateeRecords(state) {
  const removed = {
    tableA: 0, tableB: 0, tableC: 0, tableCPeriods: 0, activities: 0, supervisions: 0, appeals: 0,
  };
  if (!state || typeof state !== 'object') return removed;
  const roster = Array.isArray(state.roster) ? state.roster : [];
  const ids = new Set();
  const codes = new Set();
  roster.forEach((f) => {
    if (!isBaseDirector(f)) return;
    ids.add(Number(f.id));
    if (f.emp_code) codes.add(String(f.emp_code));
  });
  if (!ids.size) {
    ids.add(1);
    codes.add(LI_YU_EMP);
  }
  const isSubject = (fid, emp) => ids.has(Number(fid)) || (emp && codes.has(String(emp)));
  if (Array.isArray(state.tableA)) {
    const before = state.tableA.length;
    state.tableA = state.tableA.filter((row) => !isSubject(row && row.fid, row && row.emp_code));
    removed.tableA = before - state.tableA.length;
  }
  if (Array.isArray(state.tableB)) {
    const before = state.tableB.length;
    state.tableB = state.tableB.filter((row) => !isSubject(row && row.fid, row && row.emp_code));
    removed.tableB = before - state.tableB.length;
  }
  const dropBag = (bag) => {
    if (!bag || typeof bag !== 'object' || Array.isArray(bag)) return 0;
    let n = 0;
    Object.keys(bag).forEach((key) => {
      const rec = bag[key];
      if (isSubject(key, rec && rec.emp_code)) {
        delete bag[key];
        n += 1;
      }
    });
    return n;
  };
  removed.tableC = dropBag(state.tableC);
  if (state.tableCPeriods && typeof state.tableCPeriods === 'object') {
    Object.keys(state.tableCPeriods).forEach((period) => {
      removed.tableCPeriods += dropBag(state.tableCPeriods[period]);
    });
  }
  ['activities', 'supervisions', 'appeals'].forEach((key) => {
    if (!Array.isArray(state[key])) return;
    const before = state[key].length;
    state[key] = state[key].filter((row) => !isSubject(row && (row.faculty_id != null ? row.faculty_id : row.fid), row && row.emp_code));
    removed[key] = before - state[key].length;
  });
  return removed;
}

function isMonthKey(value) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || ''));
}

function isUnscoredSuperRaw(raw) {
  const sRaw = String(raw ?? '').trim();
  return !sRaw || sRaw === '未评分' || sRaw === '未抽检';
}

function convertSuperRawTo15(raw) {
  const sv = Number(String(raw ?? '').trim());
  if (!Number.isFinite(sv)) return 9;
  if (sv > 15) return Math.min(15, Math.max(0, Math.round((sv * 15) / 100)));
  return Math.min(15, Math.max(0, Math.round(sv)));
}

function unscoredFloor15(minRated15) {
  if (minRated15 === undefined || (typeof minRated15 === 'number' && !Number.isFinite(minRated15))) minRated15 = null;
  return (minRated15 === null) ? 9 : Math.max(0, Math.min(9, minRated15 - 1));
}

function round1(n) {
  return Math.round(Number(n) * 10) / 10;
}

function formTotalOf(form) {
  if (!form || typeof form !== 'object') return null;
  const n = Number(form.total);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, n));
}

function monthsInQuarter(quarterKey) {
  const matched = String(quarterKey || '').match(/^(\d{4})-Q([1-4])$/);
  if (!matched) return [];
  const year = matched[1];
  const quarter = Number(matched[2]);
  const start = (quarter - 1) * 3 + 1;
  return [0, 1, 2].map((i) => `${year}-${String(start + i).padStart(2, '0')}`);
}

function monthKeysForPeriod(keys, kind, periodKey) {
  const list = [...keys].filter(isMonthKey).sort();
  if (kind === 'quarter') {
    const allow = new Set(monthsInQuarter(periodKey));
    return list.filter((key) => allow.has(key));
  }
  if (kind === 'year') {
    const year = String(periodKey || '').slice(0, 4);
    return list.filter((key) => key.startsWith(`${year}-`));
  }
  return list;
}

function effectiveSuperRaw(tc, monthKey, useForms) {
  if (!tc) return '';
  if (useForms && monthKey) {
    const forms = tc.super_forms && tc.super_forms[monthKey];
    const rounds = formTotalOf(forms && forms.rounds);
    const caseDisc = formTotalOf(forms && forms.caseDisc);
    if (rounds != null && caseDisc != null) return String(round1((rounds + caseDisc) / 2));
    if (!isUnscoredSuperRaw(tc.super_raw)) return tc.super_raw;
    if (rounds != null) return String(rounds);
    if (caseDisc != null) return String(caseDisc);
    const attachment = tc.super_attachment && tc.super_attachment[monthKey];
    if (attachment && attachment.parsedScore != null && Number.isFinite(Number(attachment.parsedScore))) {
      return String(attachment.parsedScore);
    }
  }
  return tc.super_raw;
}

function snapshotFromRecord(rec, monthKey, useForms) {
  if (!rec || typeof rec !== 'object') return null;
  const stampedMonth = String(rec.eval_month || '') === monthKey
    && rec.period_kind !== 'quarter'
    && rec.period_kind !== 'year';
  if (stampedMonth) {
    const raw = effectiveSuperRaw(rec, monthKey, useForms);
    const rated = !isUnscoredSuperRaw(raw);
    return { raw, rated, c5: rated ? convertSuperRawTo15(raw) : null, present: true };
  }
  const stored = rec.super_monthly && rec.super_monthly[monthKey];
  if (stored && typeof stored === 'object') {
    const raw = stored.raw != null ? stored.raw : stored.super_raw;
    const rated = !isUnscoredSuperRaw(raw);
    return { raw, rated, c5: rated ? convertSuperRawTo15(raw) : null, present: true };
  }
  return null;
}

function recordsForTeacher(state, fid) {
  const recs = [];
  const push = (rec) => { if (rec && typeof rec === 'object') recs.push(rec); };
  const tableC = state && state.tableC;
  if (tableC && typeof tableC === 'object') push(tableC[fid] != null ? tableC[fid] : tableC[String(fid)]);
  const periods = state && state.tableCPeriods;
  if (periods && typeof periods === 'object') {
    Object.values(periods).forEach((bag) => {
      if (!bag || typeof bag !== 'object') return;
      push(bag[fid] != null ? bag[fid] : bag[String(fid)]);
    });
  }
  return recs;
}

function teacherIdsInState(state, extraFid) {
  const ids = new Set();
  const addKeys = (bag) => {
    if (!bag || typeof bag !== 'object') return;
    Object.keys(bag).forEach((id) => ids.add(String(id)));
  };
  addKeys(state && state.tableC);
  if (state && state.tableCPeriods && typeof state.tableCPeriods === 'object') {
    Object.values(state.tableCPeriods).forEach(addKeys);
  }
  if (extraFid != null) ids.add(String(extraFid));
  return [...ids];
}

function teacherMonthSnapshot(state, fid, selfTc, monthKey, useForms) {
  let found = null;
  recordsForTeacher(state, fid).forEach((rec) => {
    if (selfTc && rec === selfTc) return;
    const snap = snapshotFromRecord(rec, monthKey, useForms);
    if (snap) found = snap;
  });
  if (selfTc) {
    const snap = snapshotFromRecord(selfTc, monthKey, useForms);
    if (snap) found = snap;
  }
  return found;
}

function listKnownMonthKeys(state, selfTc) {
  const keys = new Set();
  const absorb = (rec) => {
    if (!rec || typeof rec !== 'object') return;
    Object.keys(rec.super_monthly || {}).forEach((key) => { if (isMonthKey(key)) keys.add(key); });
    if (isMonthKey(rec.eval_month) && rec.period_kind !== 'quarter' && rec.period_kind !== 'year') keys.add(String(rec.eval_month));
  };
  if (state && state.tableC) Object.values(state.tableC).forEach(absorb);
  if (state && state.tableCPeriods) {
    Object.values(state.tableCPeriods).forEach((bag) => {
      if (bag && typeof bag === 'object') Object.values(bag).forEach(absorb);
    });
  }
  absorb(selfTc);
  return [...keys].sort();
}

function monthSupervisionStats(state, monthKey, selfFid, selfTc) {
  let minRated15 = null;
  let ratedCount = 0;
  teacherIdsInState(state, selfFid).forEach((fid) => {
    const snap = teacherMonthSnapshot(state, fid, String(fid) === String(selfFid) ? selfTc : null, monthKey, true);
    if (snap && snap.rated && Number.isFinite(snap.c5)) {
      ratedCount += 1;
      if (minRated15 === null || snap.c5 < minRated15) minRated15 = snap.c5;
    }
  });
  return { minRated15, ratedCount, floor: unscoredFloor15(minRated15) };
}

function periodAverageItemsFromState(state, fid, selfTc, kind, periodKey) {
  const keys = monthKeysForPeriod(listKnownMonthKeys(state, selfTc), kind, periodKey);
  const items = [];
  keys.forEach((monthKey) => {
    const stats = monthSupervisionStats(state, monthKey, fid, selfTc);
    const mine = teacherMonthSnapshot(state, fid, selfTc, monthKey, true);
    if (!mine && stats.ratedCount === 0) return;
    if (mine && mine.rated) {
      items.push({
        month: monthKey,
        rated: true,
        c5: mine.c5,
        raw: mine.raw,
        sourceLabel: `实测督导 (${mine.raw}分)`,
      });
    } else {
      items.push({
        month: monthKey,
        rated: false,
        c5: stats.floor,
        raw: null,
        sourceLabel: stats.minRated15 != null && stats.floor < 9
          ? `未督导 (低于本月最低${stats.minRated15}分)`
          : '未督导 (取及格分)',
      });
    }
  });
  return items;
}

function normalizeMonthlyScoreItems(list, kind, periodKey) {
  const items = (Array.isArray(list) ? list : []).map((it) => ({
    month: String((it && (it.month || it.monthKey)) || ''),
    c5: Number(it && (it.c5 != null ? it.c5 : it.score15)),
    rated: !(it && it.rated === false),
    raw: it && (it.raw != null ? it.raw : it.rawScore),
    sourceLabel: (it && it.sourceLabel) || '',
  })).filter((it) => isMonthKey(it.month) && Number.isFinite(it.c5));
  const allowed = new Set(monthKeysForPeriod(items.map((it) => it.month), kind, periodKey));
  return items.filter((it) => allowed.has(it.month));
}

function legacySupervisionC5(tc) {
  const sRaw = String(tc && tc.super_raw != null ? tc.super_raw : '').trim();
  if (!sRaw || sRaw === '未评分' || sRaw === '未抽检') return 9;
  const sv = Number(sRaw);
  if (!Number.isFinite(sv)) return 9;
  if (sv > 15) return Math.min(15, Math.max(0, Math.round((sv * 15) / 100)));
  return Math.min(15, Math.max(0, Math.round(sv)));
}

function resolveSupervisionC5(tgt, tc, ctx) {
  if (!ctx) {
    return {
      c5: legacySupervisionC5(tc),
      supDetail: { mode: 'legacy', items: [], avg15: null, minRated15: null, floor: null },
    };
  }
  const requested = ctx.periodKind || (tc && tc.period_kind) || 'month';
  const kind = requested === 'quarter' || requested === 'year' ? requested : 'month';
  const periodKey = ctx.periodKey || (tc && tc.eval_month) || '';
  const fid = ctx.fid != null ? ctx.fid : (tgt && tgt.id);
  if (kind === 'quarter' || kind === 'year') {
    const items = ctx.monthlyScores
      ? normalizeMonthlyScoreItems(ctx.monthlyScores, kind, periodKey)
      : (ctx.state ? periodAverageItemsFromState(ctx.state, fid, tc, kind, periodKey) : []);
    if (items.length) {
      const avg15 = round1(items.reduce((sum, it) => sum + Number(it.c5), 0) / items.length);
      return { c5: avg15, supDetail: { mode: 'period_avg', items, avg15, minRated15: null, floor: null } };
    }
    return {
      c5: legacySupervisionC5(tc),
      supDetail: { mode: 'period_fallback', items: [], avg15: null, minRated15: null, floor: null },
    };
  }
  const monthKey = isMonthKey(periodKey) ? periodKey : '';
  const raw = effectiveSuperRaw(tc, monthKey, true);
  if (!isUnscoredSuperRaw(raw)) {
    return {
      c5: convertSuperRawTo15(raw),
      supDetail: { mode: 'rated', items: [], avg15: null, minRated15: null, floor: null },
    };
  }
  let minRated15 = null;
  if (Object.prototype.hasOwnProperty.call(ctx, 'minRated15')) {
    minRated15 = ctx.minRated15 == null ? null : Number(ctx.minRated15);
    if (!Number.isFinite(minRated15)) minRated15 = null;
  } else if (ctx.state && monthKey) {
    minRated15 = monthSupervisionStats(ctx.state, monthKey, fid, tc).minRated15;
  }
  const c5 = unscoredFloor15(minRated15);
  return { c5, supDetail: { mode: 'unrated_floor', items: [], avg15: null, minRated15, floor: c5 } };
}

function sanitizeFormEntry(form, itemCount) {
  if (!form || typeof form !== 'object' || Array.isArray(form)) return null;
  const limit = itemCount || 40;
  const scores = Array.isArray(form.scores)
    ? form.scores.slice(0, limit).map((v) => {
      if (v === '' || v == null) return '';
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(0, n) : '';
    })
    : [];
  let total = formTotalOf(form);
  if (total == null && scores.some((v) => v !== '')) {
    total = round1(scores.reduce((sum, v) => sum + (Number(v) || 0), 0));
  }
  if (total == null && !scores.length) return null;
  return {
    date: String(form.date || '').slice(0, 40),
    topic: String(form.topic || '').slice(0, 200),
    speaker: String(form.speaker || '').slice(0, 80),
    supervisor: String(form.supervisor || '').slice(0, 80),
    scores,
    remarks: Array.isArray(form.remarks) ? form.remarks.slice(0, limit).map((s) => String(s || '').slice(0, 200)) : [],
    summary: String(form.summary || '').slice(0, 1000),
    total: total == null ? 0 : total,
    updatedAt: String(form.updatedAt || '').slice(0, 40),
  };
}

function sanitizeFormsMonth(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rounds = sanitizeFormEntry(raw.rounds, 21);
  const caseDisc = sanitizeFormEntry(raw.caseDisc, 19);
  if (!rounds && !caseDisc) return null;
  return { rounds, caseDisc };
}

function sanitizeAttachmentEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const parsedRaw = raw.parsedScore;
  const parsed = parsedRaw == null || parsedRaw === '' ? null : Number(parsedRaw);
  return {
    name: String(raw.name || raw.fileName || '').slice(0, 180),
    size: Math.max(0, Number(raw.size) || 0),
    parsedScore: Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : null,
    uploadedAt: String(raw.uploadedAt || '').slice(0, 40),
  };
}

function asMonthMap(value) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  Object.entries(value).forEach(([key, val]) => {
    if (isMonthKey(key)) out[key] = val;
  });
  return out;
}

function ensureSuperMaps(cur) {
  if (!cur.super_forms || typeof cur.super_forms !== 'object' || Array.isArray(cur.super_forms)) cur.super_forms = {};
  if (!cur.super_attachment || typeof cur.super_attachment !== 'object' || Array.isArray(cur.super_attachment)) cur.super_attachment = {};
  if (!cur.super_monthly || typeof cur.super_monthly !== 'object' || Array.isArray(cur.super_monthly)) cur.super_monthly = {};
}

function applySupervisionPayload(cur, data, monthKey) {
  ensureSuperMaps(cur);
  const formsIn = asMonthMap(data && data.super_forms);
  if (!Object.keys(formsIn).length && monthKey && data && data.super_forms && (data.super_forms.rounds || data.super_forms.caseDisc)) {
    formsIn[monthKey] = data.super_forms;
  }
  Object.entries(formsIn).forEach(([key, val]) => {
    if (val == null) { delete cur.super_forms[key]; return; }
    const clean = sanitizeFormsMonth(val);
    if (clean) cur.super_forms[key] = clean;
    else delete cur.super_forms[key];
  });
  const attachmentIn = asMonthMap(data && data.super_attachment);
  if (!Object.keys(attachmentIn).length && monthKey && data && data.super_attachment
    && (data.super_attachment.name || data.super_attachment.fileName || data.super_attachment.parsedScore != null)) {
    attachmentIn[monthKey] = data.super_attachment;
  }
  Object.entries(attachmentIn).forEach(([key, val]) => {
    if (val == null) { delete cur.super_attachment[key]; return; }
    const clean = sanitizeAttachmentEntry(val);
    if (clean) cur.super_attachment[key] = clean;
  });
  Object.entries(asMonthMap(data && data.super_monthly)).forEach(([key, val]) => {
    if (!cur.super_monthly[key] && val && typeof val === 'object') cur.super_monthly[key] = val;
  });

  let raw = data && data.super_raw != null ? String(data.super_raw).trim() : String(cur.super_raw || '未评分');
  if (!raw) raw = '未评分';
  if (monthKey) {
    const forms = cur.super_forms[monthKey];
    const rounds = formTotalOf(forms && forms.rounds);
    const caseDisc = formTotalOf(forms && forms.caseDisc);
    if (rounds != null && caseDisc != null) raw = String(round1((rounds + caseDisc) / 2));
    else if (isUnscoredSuperRaw(raw) && rounds != null) raw = String(rounds);
    else if (isUnscoredSuperRaw(raw) && caseDisc != null) raw = String(caseDisc);
    else if (isUnscoredSuperRaw(raw) && cur.super_attachment[monthKey] && cur.super_attachment[monthKey].parsedScore != null) {
      raw = String(cur.super_attachment[monthKey].parsedScore);
    }
    const rated = !isUnscoredSuperRaw(raw);
    let source = 'unscored';
    if (rounds != null && caseDisc != null) source = 'forms_avg';
    else if (rounds != null || caseDisc != null) source = 'form';
    else if (cur.super_attachment[monthKey] && cur.super_attachment[monthKey].parsedScore != null) source = 'attachment';
    else if (rated) source = 'manual';
    cur.super_monthly[monthKey] = { raw, rated, c5: rated ? convertSuperRawTo15(raw) : null, source };
  }
  cur.super_raw = raw || '未评分';
  if (data && data.super_note != null) cur.super_note = String(data.super_note || '').trim();
}

function computeTableC(tgt, tc, ctx) {
  const isTg = Boolean(tgt && tgt.is_teaching_group);
  if (!tc) return { c1: 0, c2: 0, c3: 0, c4: 0, c5: 0, c6: 0, total: 0, combinedNote: '', missingEvidence: false, supDetail: null };
  const c1 = +Math.max(0, 10 - (Number(tc.ethics_deduct) || 0)).toFixed(1);
  let c2 = 0;
  if (tc.sched_status === '客观未排课') {
    c2 = 18;
  } else {
    const pts = (Number(tc.n_skill) || 0) * 7 + (Number(tc.n_round) || 0) * 5 + (Number(tc.n_case) || 0) * 5 + (Number(tc.n_lecture) || 0) * 3 + (Number(tc.n_super) || 0) * 1;
    c2 = +Math.min(30, Math.max(0, pts)).toFixed(1);
  }
  const c3 = +Math.max(0, 30 - (Number(tc.exam_deduct) || 0) - (Number(tc.norm_deduct) || 0)).toFixed(1);
  const att = tc.meeting_attend ?? (isTg ? '是' : '否');
  const c4 = (isTg && att === '是') ? +Math.max(0, 5 - (Number(tc.meeting_deduct) || 0)).toFixed(1) : 0;

  const resolved = resolveSupervisionC5(tgt, tc, ctx);
  const c5 = resolved.c5;
  const c6 = +clamp(Number(tc.research_score) || 0, 0, 10).toFixed(1);
  const total = +Math.min(100, c1 + c2 + c3 + c4 + c5 + c6).toFixed(1);
  const combinedNote = [tc.ethics_note, tc.act_note, tc.norm_note, tc.meeting_note, tc.super_note]
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .join('；') || String(tc.note || '').trim();
  const missingEvidence = (total >= 85 || total < 70) && !combinedNote;
  return { c1, c2, c3, c4, c5, c6, total, combinedNote, missingEvidence, supDetail: resolved.supDetail };
}

function mergeJsonData(snap, d) {
  if (!d || typeof d !== 'object') throw new Error('无效JSON对象');
  const stats = { addedRoster: 0, addedA: 0, addedB: 0, updatedB: 0, addedC: 0, updatedC: 0, skippedUnmapped: 0, blockedEscalation: 0 };
  const localCodeToId = Object.fromEntries(snap.roster.map((r) => [r.emp_code, r.id]));
  const incIdToCode = {};
  if (!snap.passwordHashes || typeof snap.passwordHashes !== 'object') {
    snap.passwordHashes = buildPasswordHashes(snap.roster, null);
  }
  delete snap.passwords;

  if (Array.isArray(d.roster)) {
    d.roster.forEach((r) => {
      if (!r || !r.emp_code) return;
      incIdToCode[r.id] = r.emp_code;
      if (!localCodeToId[r.emp_code]) {
        const newId = ++snap.nextId;
        if (r.system_role && r.system_role !== 'teacher') stats.blockedEscalation++;
        if (r.is_teaching_group) stats.blockedEscalation++;
        snap.roster.push({
          id: newId,
          emp_code: String(r.emp_code).trim(),
          name: String(r.name || '').trim(),
          title: String(r.title || '主治医师'),
          teach_years: Number(r.teach_years) || 3,
          role_label: '新增带教',
          system_role: 'teacher',
          is_teaching_group: false,
          active_months: clamp(Number(r.active_months) || 12, 1, 12),
          trainee_months: Number(r.trainee_months) || 4,
          status: r.status === 'inactive' ? 'inactive' : 'active',
        });
        localCodeToId[r.emp_code] = newId;
        snap.passwordHashes[r.emp_code] = hashPasswordLocal(DEFAULT_INIT_PW);
        stats.addedRoster++;
      }
    });
  }

  const mapFid = (rawId, directCode) => {
    const code = (directCode && String(directCode).trim()) || incIdToCode[rawId];
    return code && localCodeToId[code] ? localCodeToId[code] : null;
  };

  if (Array.isArray(d.tableA)) {
    const existingA = new Set(snap.tableA.map((x) => `${x.fid}|${x.rater_code}|${x.month}|${x.total}`));
    d.tableA.forEach((x) => {
      const fid = mapFid(x.fid, x.emp_code);
      if (!fid) { stats.skippedUnmapped++; return; }
      const key = `${fid}|${x.rater_code}|${x.month}|${x.total}`;
      if (!existingA.has(key)) {
        existingA.add(key);
        snap.tableA.push({ ...x, id: ++snap.nextId, fid, emp_code: snap.roster.find((r) => r.id === fid)?.emp_code || '' });
        stats.addedA++;
      }
    });
  }

  if (Array.isArray(d.tableB)) {
    const bIdx = new Map();
    snap.tableB.forEach((x, i) => bIdx.set(`${x.type}|${x.fid}|${x.evalId}`, i));
    d.tableB.forEach((x) => {
      const fid = mapFid(x.fid, x.emp_code);
      const evalId = mapFid(x.evalId, x.eval_emp_code);
      if (!fid || !evalId) { stats.skippedUnmapped++; return; }
      const key = `${x.type}|${fid}|${evalId}`;
      const mapped = {
        ...x, id: ++snap.nextId, fid, evalId,
        emp_code: snap.roster.find((r) => r.id === fid)?.emp_code || '',
        eval_emp_code: snap.roster.find((r) => r.id === evalId)?.emp_code || '',
      };
      if (!bIdx.has(key)) {
        bIdx.set(key, snap.tableB.length);
        snap.tableB.push(mapped);
        stats.addedB++;
      } else {
        const idx = bIdx.get(key);
        const cur = snap.tableB[idx];
        if (parseTs(mapped.updatedAt) > parseTs(cur.updatedAt)) {
          snap.tableB[idx] = { ...mapped, id: cur.id };
          stats.updatedB++;
        }
      }
    });
  }

  const modGroups = [
    { tsKey: 'ts_ethics', fields: ['ethics_deduct', 'ethics_note'] },
    { tsKey: 'ts_act', fields: ['sched_status', 'n_skill', 'n_round', 'n_case', 'n_lecture', 'n_super', 'research_detail', 'research_score', 'act_note'] },
    { tsKey: 'ts_norm', fields: ['exam_deduct', 'norm_deduct', 'norm_note', 'exam_screenshots'] },
    { tsKey: 'ts_meeting', fields: ['meeting_attend', 'meeting_deduct', 'meeting_note'] },
    { tsKey: 'ts_super', fields: ['super_raw', 'super_note', 'super_forms', 'super_attachment', 'super_monthly'] },
  ];

  if (d.tableC && typeof d.tableC === 'object') {
    Object.entries(d.tableC).forEach(([rawFid, rawInc]) => {
      if (!rawInc || typeof rawInc !== 'object') return;
      const fid = mapFid(+rawFid, rawInc.emp_code);
      if (!fid) { stats.skippedUnmapped++; return; }
      const tgt = snap.roster.find((r) => r.id === fid);
      const cur = snap.tableC[fid];
      const incClean = reconcileTableCSignatures(tgt, { ...normalizeTableCEntry(fid, rawInc), emp_code: tgt?.emp_code || '' });

      if (!cur) {
        snap.tableC[fid] = incClean;
        stats.addedC++;
      } else {
        let changed = false;
        const curNorm = reconcileTableCSignatures(tgt, normalizeTableCEntry(fid, cur));
        const merged = { ...curNorm };
        const incHasPerMod = modGroups.some((mg) => Boolean(incClean[mg.tsKey]));
        const curHasPerMod = modGroups.some((mg) => Boolean(curNorm[mg.tsKey]));
        let newestChangedModTs = 0;
        modGroups.forEach((mg) => {
          const incRawTs = incHasPerMod ? incClean[mg.tsKey] : incClean.updatedAt;
          const curRawTs = curHasPerMod ? curNorm[mg.tsKey] : curNorm.updatedAt;
          const incTs = parseTs(incRawTs);
          const curTs = parseTs(curRawTs);
          const anyDiff = mg.fields.some((fn) => incClean[fn] !== undefined && incClean[fn] !== merged[fn]);
          if (incTs > curTs && anyDiff) {
            mg.fields.forEach((fn) => {
              if (incClean[fn] === undefined) return;
              const val = incClean[fn];
              if (fn === 'exam_screenshots') {
                try {
                  merged[fn] = sanitizeExamScreenshots(val, curNorm.exam_screenshots);
                } catch (_) {
                  merged[fn] = Array.isArray(curNorm.exam_screenshots) ? curNorm.exam_screenshots : [];
                }
                return;
              }
              merged[fn] = (val && typeof val === 'object') ? JSON.parse(JSON.stringify(val)) : val;
            });
            if (incHasPerMod && incRawTs) merged[mg.tsKey] = incRawTs;
            newestChangedModTs = Math.max(newestChangedModTs, incTs);
            changed = true;
          }
        });

        if (incClean.rev_base_code && parseTs(incClean.rev_base_at) > parseTs(merged.rev_base_at)) {
          merged.rev_base_code = incClean.rev_base_code;
          merged.rev_base_at = incClean.rev_base_at || incClean.ts_review || incClean.updatedAt;
          changed = true;
        }
        if (incClean.rev_edu_code && parseTs(incClean.rev_edu_at) > parseTs(merged.rev_edu_at)) {
          merged.rev_edu_code = incClean.rev_edu_code;
          merged.rev_edu_at = incClean.rev_edu_at || incClean.ts_review || incClean.updatedAt;
          changed = true;
        }
        const curRevTs = parseTs(curNorm.ts_review || (!curHasPerMod ? curNorm.updatedAt : 0));
        const incRevTs = parseTs(incClean.ts_review || (!incHasPerMod ? incClean.updatedAt : 0));
        const isExplicitRevAuth = Boolean(
          isScoreEvaluatee(tgt)
          && incClean.reviewedByCode === LI_YU_EMP
          && incClean.reviewedByCode !== tgt.emp_code
        );
        if (isExplicitRevAuth && incRevTs > curRevTs) {
          merged.veto = incClean.veto;
          merged.reviewedByRole = incClean.reviewedByRole;
          merged.reviewedByCode = incClean.reviewedByCode;
          merged.ts_review = incClean.ts_review || incClean.updatedAt;
          if (incClean.status === 'rejected') merged.status = 'rejected';
          else if (merged.status === 'rejected') merged.status = tgt?.is_teaching_group ? 'pending_cross_review' : 'pending';
          changed = true;
        }
        if (newestChangedModTs > 0) {
          if (merged.rev_base_at && parseTs(merged.rev_base_at) < newestChangedModTs) { merged.rev_base_code = ''; merged.rev_base_at = ''; }
          if (merged.rev_edu_at && parseTs(merged.rev_edu_at) < newestChangedModTs) { merged.rev_edu_code = ''; merged.rev_edu_at = ''; }
        }
        reconcileTableCSignatures(tgt, merged);
        if (changed) {
          merged.updatedAt = new Date(Math.max(parseTs(curNorm.updatedAt), parseTs(incClean.updatedAt))).toISOString();
          snap.tableC[fid] = merged;
          stats.updatedC++;
        }
      }
    });
  }
  if (d.teachingSchedules && typeof d.teachingSchedules === 'object' && !Array.isArray(d.teachingSchedules)) {
    if (!snap.teachingSchedules || typeof snap.teachingSchedules !== 'object' || Array.isArray(snap.teachingSchedules)) {
      snap.teachingSchedules = {};
    }
    Object.entries(d.teachingSchedules).forEach(([month, raw]) => {
      try {
        const cur = snap.teachingSchedules[month];
        const clean = sanitizeTeachingSchedule(month, raw, cur);
        if (!clean) return;
        if (!cur || parseTs(clean.updatedAt) >= parseTs(cur.updatedAt)) {
          snap.teachingSchedules[month] = clean;
        }
      } catch (_) {
        stats.skippedUnmapped++;
      }
    });
  }
  if (d.mgmtMeetings && typeof d.mgmtMeetings === 'object' && !Array.isArray(d.mgmtMeetings)) {
    if (!snap.mgmtMeetings || typeof snap.mgmtMeetings !== 'object' || Array.isArray(snap.mgmtMeetings)) {
      snap.mgmtMeetings = {};
    }
    Object.entries(d.mgmtMeetings).forEach(([id, raw]) => {
      try {
        const meetId = String((raw && raw.id) || id || '');
        const cur = snap.mgmtMeetings[meetId] || snap.mgmtMeetings[id];
        const clean = sanitizeMeetingRecord({ ...(raw || {}), id: (raw && raw.id) || id }, cur);
        if (!cur || parseTs(clean.updatedAt) >= parseTs(cur.updatedAt)) {
          snap.mgmtMeetings[clean.id] = clean;
        }
      } catch (_) {
        stats.skippedUnmapped++;
      }
    });
  }
  return stats;
}

function getEffectiveSecret(state) {
  return process.env.AEVAL_TOKEN_SECRET || (state && state.tokenSecret) || 'aeval-ephemeral-fallback';
}

function signToken(empCode, secret) {
  const now = Date.now();
  const payload = { emp_code: String(empCode), iat: now, exp: now + TOKEN_TTL_MS };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', String(secret)).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac('sha256', String(secret)).update(body).digest('base64url');
  if (!timingSafeHexEqual(sig, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!parsed || !parsed.emp_code || !parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function findActorByEmpCode(state, empCode) {
  if (!empCode) return null;
  const code = String(empCode).trim();
  if (code === EDU_ACTOR.emp_code) return { ...EDU_ACTOR };
  const faculty = (state.roster || []).find((f) => f.emp_code === code && f.status === 'active');
  if (faculty) return faculty;
  const stu = (state.students || []).find((s) => s.emp_code === code);
  if (!stu) return null;
  return {
    ...stu,
    system_role: 'resident',
    is_resident: true,
    role_label: '规培学员',
    status: 'active',
    is_teaching_group: false,
    is_edu_office: false,
  };
}

function safeActorSummary(actor) {
  if (!actor) return null;
  return {
    id: actor.id,
    emp_code: actor.emp_code,
    name: actor.name,
    title: actor.title || '',
    role_label: actor.role_label || '',
    system_role: actor.system_role || 'teacher',
    is_teaching_group: Boolean(actor.is_teaching_group),
    is_edu_office: Boolean(actor.is_edu_office),
    is_resident: Boolean(actor.is_resident) || actor.system_role === 'resident',
    anon_code: actor.system_role === 'resident' ? (actor.anon_code || '') : '',
    active_months: actor.active_months || 12,
    trainee_months: actor.trainee_months || 0,
    status: actor.status || 'active',
  };
}

function projectSuperBundle(rawTc, isSelf) {
  const clone = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    try { return JSON.parse(JSON.stringify(value)); } catch (_) { return {}; }
  };
  const forms = clone(rawTc && rawTc.super_forms);
  const attachment = clone(rawTc && rawTc.super_attachment);
  const monthly = clone(rawTc && rawTc.super_monthly);
  if (!isSelf) {
    Object.values(forms).forEach((month) => {
      if (!month || typeof month !== 'object') return;
      ['rounds', 'caseDisc'].forEach((key) => {
        const form = month[key];
        if (!form || typeof form !== 'object') return;
        form.summary = String(form.summary || '').trim() ? '已提交依据' : '';
        form.topic = String(form.topic || '').trim() ? '已提交依据' : '';
        if (Array.isArray(form.remarks)) {
          form.remarks = form.remarks.map((text) => (String(text || '').trim() ? '已提交依据' : ''));
        }
      });
    });
  }
  return { super_forms: forms, super_attachment: attachment, super_monthly: monthly };
}

function projectStateForActor(state, actor) {
  const roster = (state.roster || []).map((f) => ({
    id: f.id,
    emp_code: f.emp_code,
    name: f.name,
    title: f.title,
    teach_years: f.teach_years,
    role_label: f.role_label,
    system_role: f.system_role,
    is_teaching_group: Boolean(f.is_teaching_group),
    active_months: f.active_months,
    trainee_months: f.trainee_months,
    status: f.status,
  }));

  if (actor.system_role === 'resident') {
    const mine = (state.tableA || []).filter((x) => x.rater_code === actor.anon_code);
    return {
      roster,
      tableA: JSON.parse(JSON.stringify(mine)),
      tableB: [],
      tableC: {},
      students: [{ id: actor.id, emp_code: actor.emp_code, name: actor.name, anon_code: actor.anon_code }],
      evalOpenAt: state.evalOpenAt || EVAL_OPEN_AT,
      nextId: Number(state.nextId || 500),
      schemaVersion: 8,
      cloudVersion: Number(state.version || 1),
      updatedAt: state.updatedAt || new Date().toISOString(),
      cloudScoped: 'resident',
    };
  }

  if (isFullAdmin(actor)) {
    const projected = {
      roster,
      tableA: JSON.parse(JSON.stringify(state.tableA || [])),
      tableB: JSON.parse(JSON.stringify(state.tableB || [])),
      tableC: projectAdminTableCMap(state.tableC || {}),
      tableCPeriods: projectAdminTableCPeriods(state.tableCPeriods || {}),
      teachingSchedules: projectTeachingSchedulesMap(state.teachingSchedules || {}),
      mgmtMeetings: projectMgmtMeetingsMap(state.mgmtMeetings || {}),
      evalOpenAt: state.evalOpenAt || EVAL_OPEN_AT,
      nextId: Number(state.nextId || 500),
      schemaVersion: 8,
      cloudVersion: Number(state.version || 1),
      updatedAt: state.updatedAt || new Date().toISOString(),
      cloudScoped: 'admin',
    };
    if (actor.emp_code === MAINTAINER_EMP) {
      projected.students = (state.students || []).map((s) => ({
        id: s.id, emp_code: s.emp_code, name: s.name, anon_code: s.anon_code,
      }));
    }
    return projected;
  }

  // Ordinary teacher: strict privacy scoping
  const selfId = actor.id;
  // 满 3 份才回传评语：仍只数月评。季评、年评计入年度加权，但不提前打开评语。
  const selfValidCount = (state.tableA || []).filter((x) => x.fid === selfId && x.valid && tableAPeriodKind(x) === 'month').length;
  const tableA = (state.tableA || []).map((x) => {
    if (x.fid === selfId) {
      return {
        id: x.id,
        fid: x.fid,
        emp_code: x.emp_code,
        rater_code: 'ANON',
        month: x.month,
        period_kind: tableAPeriodKind(x),
        a1: x.a1,
        a2: x.a2,
        a3: x.a3,
        a4: x.a4,
        total: x.total,
        valid: Boolean(x.valid),
        comments: selfValidCount >= 3 ? (x.comments || '') : '',
        updatedAt: x.updatedAt || '',
      };
    }
    return {
      id: x.id,
      fid: x.fid,
      emp_code: x.emp_code,
      valid: Boolean(x.valid),
      total: x.total,
      period_kind: tableAPeriodKind(x),
    };
  });

  const tableB = (state.tableB || []).map((x) => {
    if (x.evalId === selfId || (x.type === 'self' && x.fid === selfId)) {
      return JSON.parse(JSON.stringify(x));
    }
    return {
      id: x.id,
      fid: x.fid,
      emp_code: x.emp_code,
      type: x.type,
      evalId: x.evalId,
      total: x.total,
      updatedAt: x.updatedAt || '',
    };
  });

  const maskNote = (txt) => (String(txt || '').trim() ? '已提交依据' : '');
  function projectTableC(rawTc, isSelf) {
    if (!rawTc) return rawTc;
    if (isSelf) {
      const selfCopy = JSON.parse(JSON.stringify(rawTc));
      selfCopy.exam_screenshots = projectExamScreenshots(rawTc, true);
      return selfCopy;
    }
    return {
      ethics_deduct: rawTc.ethics_deduct ?? 0,
      ethics_note: maskNote(rawTc.ethics_note),
      sched_status: rawTc.sched_status || '正常排课',
      n_skill: rawTc.n_skill ?? 0,
      n_round: rawTc.n_round ?? 0,
      n_case: rawTc.n_case ?? 0,
      n_lecture: rawTc.n_lecture ?? 0,
      n_super: rawTc.n_super ?? 0,
      research_score: rawTc.research_score ?? 0,
      act_note: maskNote(rawTc.act_note),
      exam_deduct: rawTc.exam_deduct ?? 0,
      norm_deduct: rawTc.norm_deduct ?? 0,
      norm_note: maskNote(rawTc.norm_note),
      exam_screenshots: [],
      meeting_attend: rawTc.meeting_attend || '否',
      meeting_deduct: rawTc.meeting_deduct ?? 0,
      meeting_note: maskNote(rawTc.meeting_note),
      super_raw: rawTc.super_raw ?? '未评分',
      super_note: maskNote(rawTc.super_note),
      ...projectSuperBundle(rawTc, false),
      veto: Boolean(rawTc.veto),
      status: rawTc.status,
      period_kind: rawTc.period_kind,
      eval_month: rawTc.eval_month,
    };
  }
  const tableC = {};
  Object.entries(state.tableC || {}).forEach(([fidKey, rawTc]) => {
    tableC[fidKey] = projectTableC(rawTc, +fidKey === selfId);
  });
  const tableCPeriods = {};
  Object.entries(state.tableCPeriods || {}).forEach(([periodKey, bag]) => {
    const out = {};
    Object.entries(bag || {}).forEach(([fidKey, rawTc]) => {
      out[fidKey] = projectTableC(rawTc, +fidKey === selfId);
    });
    tableCPeriods[periodKey] = out;
  });

  return {
    roster,
    tableA,
    tableB,
    tableC,
    tableCPeriods,
    teachingSchedules: projectTeachingSchedulesMap(state.teachingSchedules || {}),
    nextId: Number(state.nextId || 500),
    schemaVersion: 8,
    cloudVersion: Number(state.version || 1),
    updatedAt: state.updatedAt || new Date().toISOString(),
    cloudScoped: 'teacher',
  };
}

function projectAdminTableCRecord(rawTc) {
  if (!rawTc || typeof rawTc !== 'object' || Array.isArray(rawTc)) return rawTc;
  const copy = JSON.parse(JSON.stringify(rawTc));
  copy.exam_screenshots = projectExamScreenshots(rawTc, true);
  return copy;
}

function projectAdminTableCMap(rawMap) {
  const out = {};
  Object.entries(rawMap || {}).forEach(([fidKey, rawTc]) => {
    out[fidKey] = projectAdminTableCRecord(rawTc);
  });
  return out;
}

function projectAdminTableCPeriods(rawPeriods) {
  const out = {};
  Object.entries(rawPeriods || {}).forEach(([periodKey, bag]) => {
    out[periodKey] = projectAdminTableCMap(bag || {});
  });
  return out;
}

function tableCRecordByFid(bag, fid) {
  if (!bag || typeof bag !== 'object') return null;
  return bag[fid] || bag[String(fid)] || null;
}

function findExamScreenshotRecord(state, fid, shotId, periodKind, periodKey) {
  const bags = [];
  const kind = String(periodKind || '').trim();
  const key = String(periodKey || '').trim();
  if ((kind === 'quarter' || kind === 'year') && key && state.tableCPeriods && state.tableCPeriods[key]) {
    bags.push(state.tableCPeriods[key]);
  }
  bags.push(state.tableC || {});
  if (state.tableCPeriods && typeof state.tableCPeriods === 'object') {
    Object.values(state.tableCPeriods).forEach((bag) => bags.push(bag));
  }
  for (const bag of bags) {
    const rec = tableCRecordByFid(bag, fid);
    const shots = Array.isArray(rec && rec.exam_screenshots) ? rec.exam_screenshots : [];
    const shot = shots.find((item) => item && String(item.id) === String(shotId));
    if (shot) return shot;
  }
  return null;
}

function mediaResponse(item, extra) {
  if (!item || !mediaPayload(item)) throw HttpError(404, '未找到该佐证附件');
  return {
    id: item.id || '',
    name: item.name || '',
    mime: item.mime || '',
    size: item.size || 0,
    uploadedAt: item.uploadedAt || '',
    data: item.data || item.dataUrl,
    mediaAvailable: true,
    ...(extra || {}),
  };
}

function resolveEvidenceMedia(state, actor, payload) {
  if (!actor || actor.system_role === 'resident') {
    throw HttpError(403, '权限隔离：规培学员不可读取考核佐证附件');
  }
  const kind = String((payload && (payload.kind || payload.type)) || '').trim();
  if (kind === 'exam_screenshot') {
    const fid = Number(payload.fid);
    if (!Number.isFinite(fid)) throw HttpError(400, '缺少被评师资');
    if (!isFullAdmin(actor) && Number(actor.id) !== fid) {
      throw HttpError(403, '权限隔离：仅可查看出科考本人截图佐证');
    }
    const shotId = String(payload.id || payload.shot_id || '').trim();
    if (!shotId) throw HttpError(400, '缺少截图编号');
    const shot = findExamScreenshotRecord(state, fid, shotId, payload.period_kind, payload.month || payload.period_key);
    return mediaResponse(shot, { kind, fid, id: shotId });
  }
  if (kind === 'schedule_file') {
    const month = String(payload.month || '').trim();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw HttpError(400, '授课安排月份无效');
    const rec = state.teachingSchedules && state.teachingSchedules[month];
    return mediaResponse(rec && rec.file, { kind, month });
  }
  if (kind === 'meeting_photo' || kind === 'meeting_minutes') {
    if (!isFullAdmin(actor)) throw HttpError(403, '权限隔离：仅教管可查看会议拍照与纪要附件');
    const meetingId = String(payload.meeting_id || payload.id || '').trim();
    const rec = state.mgmtMeetings && (state.mgmtMeetings[meetingId] || Object.values(state.mgmtMeetings).find((item) => item && item.id === meetingId));
    if (!rec) throw HttpError(404, '未找到该次教管会议记录');
    if (kind === 'meeting_minutes') {
      return mediaResponse(rec.minutesFile, { kind, meeting_id: meetingId });
    }
    const photoId = String(payload.photo_id || payload.shot_id || '').trim();
    const photos = Array.isArray(rec.photos) ? rec.photos : [];
    const photo = photos.find((item) => item && String(item.id) === photoId) || photos[Number(payload.index)];
    return mediaResponse(photo, { kind, meeting_id: meetingId, id: photo && photo.id });
  }
  throw HttpError(400, '未知的佐证附件类型');
}

function parseOriginUrl(origin) {
  const raw = String(origin || '').trim();
  if (!raw) return null;
  try {
    return new URL(raw);
  } catch (_) {
    return null;
  }
}

function isCloudBaseStaticHostingOrigin(origin) {
  const parsed = parseOriginUrl(origin);
  if (!parsed) return false;
  const host = String(parsed.hostname || '').toLowerCase();
  const proto = String(parsed.protocol || '').toLowerCase();
  if (proto !== 'https:') return false;
  return host === 'tcloudbaseapp.com' || host.endsWith('.tcloudbaseapp.com');
}

function isAllowedFrontendOrigin(origin) {
  const parsed = parseOriginUrl(origin);
  if (!parsed) return false;
  const host = String(parsed.hostname || '').toLowerCase();
  const proto = String(parsed.protocol || '').toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1') {
    return proto === 'http:' || proto === 'https:';
  }
  if (proto !== 'https:') return false;
  if (host === 'lyhgxlbl-netizen.github.io') return true;
  return isCloudBaseStaticHostingOrigin(origin);
}

function makeCorsHeaders(requestOrigin) {
  const originCfg = process.env.AEVAL_CORS_ORIGIN;
  if (originCfg === 'none') {
    return {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    };
  }
  const incomingOrigin = requestOrigin || corsOriginStore.getStore() || '';
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Eval-Token',
  };
  // CloudBase HTTP Gateway already injects ACAO / Max-Age for *.tcloudbaseapp.com.
  // Returning them here concatenates into an invalid duplicate header.
  if (isCloudBaseStaticHostingOrigin(incomingOrigin)) {
    return headers;
  }
  const allowOrigin = originCfg || '*';
  headers['Access-Control-Allow-Origin'] = allowOrigin;
  headers['Access-Control-Max-Age'] = '86400';
  if (allowOrigin !== '*') headers.Vary = 'Origin';
  return headers;
}

function headerLookup(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  const target = String(name || '').toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (String(key).toLowerCase() !== target) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item != null && String(item).trim()) return String(item).trim();
      }
      continue;
    }
    if (value != null && typeof value !== 'object' && String(value).trim()) {
      return String(value).trim();
    }
  }
  return '';
}

function isCorsPreflight(method, headers) {
  if (String(method || '').toUpperCase() === 'OPTIONS') return true;
  return headerLookup(headers, 'access-control-request-method') !== '';
}

function corsPreflightResult(requestOrigin) {
  return {
    statusCode: 204,
    headers: makeCorsHeaders(requestOrigin),
    body: '',
  };
}

function jsonResp(statusCode, payload) {
  return {
    statusCode,
    headers: makeCorsHeaders(),
    body: JSON.stringify(payload),
  };
}

function HttpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function resolveAction(method, rawPath, query, bodyObj) {
  if (bodyObj && typeof bodyObj.action === 'string' && bodyObj.action.trim()) {
    return bodyObj.action.trim();
  }
  if (query && typeof query.action === 'string' && query.action.trim()) {
    return query.action.trim();
  }
  const cleanPath = String(rawPath || '/').split('?')[0].replace(/\/+$/, '') || '/';
  const routeMap = {
    '/health': 'health',
    '/aeval-api': method === 'GET' ? 'health' : '',
    '/aeval-api/health': 'health',
    '/public-roster': 'public_roster',
    '/aeval-api/public-roster': 'public_roster',
    '/resident/table-a': 'resident_table_a',
    '/aeval-api/resident/table-a': 'resident_table_a',
    '/resident/roster-import': 'resident_roster_import',
    '/aeval-api/resident/roster-import': 'resident_roster_import',
    '/auth/login': 'auth_login',
    '/aeval-api/auth/login': 'auth_login',
    '/auth/change-password': 'auth_change_password',
    '/aeval-api/auth/change-password': 'auth_change_password',
    '/sync/state': 'sync_state',
    '/aeval-api/sync/state': 'sync_state',
    '/evidence/media': 'evidence_media_get',
    '/aeval-api/evidence/media': 'evidence_media_get',
    '/table-a/toggle-valid': 'table_a_toggle_valid',
    '/aeval-api/table-a/toggle-valid': 'table_a_toggle_valid',
    '/table-b/save': 'table_b_save',
    '/aeval-api/table-b/save': 'table_b_save',
    '/table-c/module': 'table_c_module',
    '/teaching-schedule-save': 'teaching_schedule_save',
    '/teaching-schedule-delete': 'teaching_schedule_delete',
    '/mgmt-meeting-save': 'mgmt_meeting_save',
    '/mgmt-meeting-delete': 'mgmt_meeting_delete',
    '/aeval-api/table-c/module': 'table_c_module',
    '/aeval-api/teaching-schedule-save': 'teaching_schedule_save',
    '/aeval-api/teaching-schedule-delete': 'teaching_schedule_delete',
    '/aeval-api/mgmt-meeting-save': 'mgmt_meeting_save',
    '/aeval-api/mgmt-meeting-delete': 'mgmt_meeting_delete',
    '/table-c/review': 'table_c_review',
    '/aeval-api/table-c/review': 'table_c_review',
    '/table-c/veto': 'table_c_veto',
    '/aeval-api/table-c/veto': 'table_c_veto',
    '/roster/add': 'roster_add',
    '/aeval-api/roster/add': 'roster_add',
    '/roster/edit-code': 'roster_edit_code',
    '/aeval-api/roster/edit-code': 'roster_edit_code',
    '/roster/reset-pw': 'roster_reset_pw',
    '/aeval-api/roster/reset-pw': 'roster_reset_pw',
    '/roster/cycle-months': 'roster_cycle_months',
    '/aeval-api/roster/cycle-months': 'roster_cycle_months',
    '/roster/toggle-status': 'roster_toggle_status',
    '/aeval-api/roster/toggle-status': 'roster_toggle_status',
    '/admin/clear-data': 'admin_clear_data',
    '/aeval-api/admin/clear-data': 'admin_clear_data',
    '/admin/purge-liyu-evaluatee': 'admin_purge_liyu_evaluatee',
    '/aeval-api/admin/purge-liyu-evaluatee': 'admin_purge_liyu_evaluatee',
    '/admin/seed-demo': 'admin_seed_demo',
    '/aeval-api/admin/seed-demo': 'admin_seed_demo',
    '/admin/merge-json': 'admin_merge_json',
    '/aeval-api/admin/merge-json': 'admin_merge_json',
    '/admin/import-json': 'admin_import_json',
    '/aeval-api/admin/import-json': 'admin_import_json',
  };
  if (cleanPath === '/' && method === 'GET') return 'health';
  return routeMap[cleanPath] || '';
}

function decodeFormComponent(text) {
  try {
    return decodeURIComponent(String(text).replace(/\+/g, ' '));
  } catch (_) {
    return String(text);
  }
}

// 简单请求的正文是 action=...&payload=...&token=...，不是 JSON。
// 网关有时原样转发，有时先解析成对象且 payload 仍是 JSON 字符串。
function parseFormUrlEncoded(text) {
  const source = String(text || '').trim();
  if (!source || source.startsWith('{') || source.startsWith('[')) return null;
  if (!source.includes('=')) return null;
  const out = {};
  for (const part of source.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const key = decodeFormComponent(eq === -1 ? part : part.slice(0, eq)).trim();
    const val = eq === -1 ? '' : decodeFormComponent(part.slice(eq + 1));
    if (!key || Object.prototype.hasOwnProperty.call(out, key)) continue;
    out[key] = val;
  }
  if (!Object.prototype.hasOwnProperty.call(out, 'action')
    && !Object.prototype.hasOwnProperty.call(out, 'payload')
    && !Object.prototype.hasOwnProperty.call(out, 'token')) {
    return null;
  }
  return out;
}

function promoteStringPayload(bodyObj) {
  if (!bodyObj || typeof bodyObj !== 'object' || Array.isArray(bodyObj)) return bodyObj;
  if (typeof bodyObj.payload !== 'string') return bodyObj;
  const trimmed = bodyObj.payload.trim();
  if (!trimmed) return bodyObj;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.assign({}, bodyObj, { payload: parsed });
    }
  } catch (_) {}
  return bodyObj;
}

function extractToken(headers, query, bodyObj) {
  const lowerHeaders = {};
  Object.entries(headers || {}).forEach(([k, v]) => {
    lowerHeaders[String(k).toLowerCase()] = v;
  });
  const xTok = lowerHeaders['x-eval-token'];
  if (xTok && typeof xTok === 'string') return xTok.trim();
  const auth = lowerHeaders.authorization;
  if (auth && typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  if (bodyObj && typeof bodyObj.token === 'string') return bodyObj.token.trim();
  if (query && typeof query.token === 'string') return query.token.trim();
  return '';
}

function createHandler(store) {
  function requireAuth(state, token) {
    const claims = verifyToken(token, getEffectiveSecret(state));
    if (!claims) throw HttpError(401, '登录状态已失效，请重新登录');
    const actor = findActorByEmpCode(state, claims.emp_code);
    if (!actor) throw HttpError(401, '账号不存在或已停用');
    return actor;
  }

  return async function handleHttpRequest({ method = 'GET', path = '/', query = {}, headers = {}, bodyText = '', bodyObj: directBody = null }) {
    const stuffedHeaders = directBody && typeof directBody === 'object' ? directBody.headers : null;
    const requestOrigin = headerLookup(headers, 'origin') || headerLookup(stuffedHeaders, 'origin');
    return corsOriginStore.run(requestOrigin, () => handleHttpRequestInner({
      method, path, query, headers, bodyText, directBody, stuffedHeaders,
    }));
  };

  async function handleHttpRequestInner({ method = 'GET', path = '/', query = {}, headers = {}, bodyText = '', directBody = null, stuffedHeaders = null }) {
    // 预检必须在动作路由之前返回。网关漏掉 httpMethod 时会把 OPTIONS 收成普通 POST，
    // 只认 Access-Control-Request-Method 才能避免 404「未识别接口动作: /」。
    if (isCorsPreflight(method, headers) || isCorsPreflight('', stuffedHeaders)) {
      return corsPreflightResult();
    }
    const upperMethod = String(method).toUpperCase();

    let bodyObj = directBody;
    if (!bodyObj && bodyText) {
      const trimmed = String(bodyText).trim();
      if (trimmed) {
        let parsed = null;
        let jsonOk = false;
        try {
          parsed = JSON.parse(trimmed);
          jsonOk = true;
        } catch (_) {
          parsed = parseFormUrlEncoded(trimmed);
        }
        if (!jsonOk && !parsed) return jsonResp(400, { ok: false, error: '请求 JSON 格式无效' });
        if (parsed && typeof parsed === 'object') bodyObj = parsed;
      }
    }
    bodyObj = promoteStringPayload(bodyObj);
    if (!bodyObj || typeof bodyObj !== 'object') bodyObj = {};

    const action = resolveAction(upperMethod, path, query, bodyObj);
    const payload = (bodyObj.payload && typeof bodyObj.payload === 'object') ? bodyObj.payload : bodyObj;
    const token = extractToken(headers, query, bodyObj);

    try {
      if (action === 'health') {
        const s = await store.getState(createInitialState);
        return jsonResp(200, {
          ok: true,
          service: 'aeval-api',
          storage: store.mode || 'unknown',
          schemaVersion: 8,
          rosterCount: (s.roster || []).filter((r) => r.status === 'active').length,
          tableACount: (s.tableA || []).length,
          tableBCount: (s.tableB || []).length,
          tableCCount: Object.keys(s.tableC || {}).length,
          version: Number(s.version || 1),
          updatedAt: s.updatedAt || '',
        });
      }

      if (action === 'public_roster') {
        const s = await store.getState(createInitialState);
        const activeRoster = (s.roster || [])
          .filter((f) => f.status === 'active')
          .map((f) => ({
            id: f.id,
            emp_code: f.emp_code,
            name: f.name,
            title: f.title,
            role_label: f.role_label,
            active_months: f.active_months,
            trainee_months: f.trainee_months,
            is_teaching_group: Boolean(f.is_teaching_group),
            status: f.status,
          }));
        return jsonResp(200, {
          ok: true,
          roster: activeRoster,
          tableACount: (s.tableA || []).length,
          version: Number(s.version || 1),
          updatedAt: s.updatedAt || '',
        });
      }

      if (action === 'resident_table_a') {
        if (upperMethod !== 'POST') throw HttpError(405, '仅支持 POST 提交表A评价');
        if (!token) throw HttpError(401, '请先使用学员账号登录后再评价');
        const fid = Number(payload.fid);
        let monthRaw = String(payload.month || '').trim();
        const kindRaw = String(payload.period_kind || '').trim();
        if (!monthRaw && (!kindRaw || kindRaw === 'month')) {
          monthRaw = new Date().toISOString().slice(0, 7);
        }
        const period = normalizeTableAPeriod(monthRaw, kindRaw);
        const month = period.month;
        const periodKind = period.kind;
        const comments = String(payload.comments || '').trim();
        if (hasPii(comments)) throw HttpError(400, '触发隐私脱敏红线：禁止录入手机号/身份证/患者住院号');

        let a1 = Number(payload.a1);
        let a2 = Number(payload.a2);
        let a3 = Number(payload.a3);
        let a4 = Number(payload.a4);
        let itemScores = null;

        if (payload.item_scores && typeof payload.item_scores === 'object') {
          const cleanItems = {};
          const dimSums = [0, 0, 0, 0];
          let all20 = true;
          for (let s = 0; s < 4; s++) {
            for (let q = 0; q < 5; q++) {
              const k = `${s}_${q}`;
              const v = Number(payload.item_scores[k]);
              if (!Number.isInteger(v) || v < 1 || v > 5) {
                all20 = false;
                break;
              }
              cleanItems[k] = v;
              dimSums[s] += v;
            }
          }
          if (!all20) throw HttpError(400, '表A逐题评分必须包含全部20题且每题为1-5分');
          [a1, a2, a3, a4] = dimSums;
          itemScores = cleanItems;
        } else {
          const dims = [a1, a2, a3, a4];
          if (dims.some((v) => !Number.isFinite(v) || v < 0 || v > 25)) {
            throw HttpError(400, '表A四个维度分值必须在 0-25 之间');
          }
          a1 = +a1.toFixed(1);
          a2 = +a2.toFixed(1);
          a3 = +a3.toFixed(1);
          a4 = +a4.toFixed(1);
        }
        const total = +(a1 + a2 + a3 + a4).toFixed(1);

        const out = await store.mutateState(createInitialState, (draft) => {
          ensureResidentAccounts(draft);
          if (Date.now() < Date.parse(draft.evalOpenAt)) {
            throw HttpError(403, '评价尚未开放。开始时间为北京时间 2026-12-25 00:00');
          }
          const actor = requireAuth(draft, token);
          if (actor.system_role !== 'resident' || !actor.anon_code) {
            throw HttpError(403, '请使用学员账号登录后再提交评价');
          }
          const raterCode = actor.anon_code;
          const tgt = (draft.roster || []).find((f) => f.id === fid && f.status === 'active');
          if (!tgt) throw HttpError(404, '未找到对应在岗带教老师');
          if (!isScoreEvaluatee(tgt)) throw HttpError(403, '基地主任不参与被评分');
          const samePeriod = (draft.tableA || []).filter((x) => (
            x.rater_code === raterCode
            && x.valid !== false
            && tableAPeriodKind(x) === periodKind
            && String(x.month) === month
          ));
          if (periodKind === 'month' && samePeriod.length) {
            const same = samePeriod.find((x) => x.fid === fid && Number(x.total) === total);
            if (same) return { noWrite: true, result: { record: same, deduplicated: true } };
            throw HttpError(409, '本月月评已提交，对象是当月这一位带教老师');
          }
          if (periodKind !== 'month') {
            const sameTeacher = samePeriod.find((x) => x.fid === fid);
            if (sameTeacher) {
              if (Number(sameTeacher.total) === total) {
                return { noWrite: true, result: { record: sameTeacher, deduplicated: true } };
              }
              throw HttpError(409, periodKind === 'quarter' ? '这位老师的本季评价已提交' : '这位老师的本年评价已提交');
            }
          }
          const rec = {
            id: ++draft.nextId,
            fid,
            emp_code: tgt.emp_code,
            rater_code: raterCode,
            month,
            period_kind: periodKind,
            a1,
            a2,
            a3,
            a4,
            ...(itemScores ? { item_scores: itemScores } : {}),
            total,
            valid: true,
            comments,
            updatedAt: new Date().toISOString(),
            is_user_entry: true,
          };
          draft.tableA.push(rec);
          return { result: { record: rec, deduplicated: false } };
        });
        return jsonResp(200, {
          ok: true,
          message: `已提交并实时同步至云端（总分 ${total}）`,
          record: {
            id: out.result.record.id,
            fid: out.result.record.fid,
            emp_code: out.result.record.emp_code,
            month: out.result.record.month,
            period_kind: tableAPeriodKind(out.result.record),
            total: out.result.record.total,
            rater_code: out.result.record.rater_code,
            updatedAt: out.result.record.updatedAt,
          },
          version: out.state.version,
        });
      }

      if (action === 'auth_login') {
        if (upperMethod !== 'POST') throw HttpError(405, '仅支持 POST 登录');
        const empCode = String(payload.emp_code || '').trim();
        const password = String(payload.password || '').trim();
        if (!empCode || !password) throw HttpError(400, '请输入工号和密码');

        const ensured = await store.mutateState(createInitialState, (draft) => {
          ensureResidentAccounts(draft);
          return { result: { ensured: true } };
        });
        const s = ensured.state;
        const actor = findActorByEmpCode(s, empCode);
        if (!actor) throw HttpError(401, '工号不存在或已停用，请核对工号');
        const stored = (s.passwordHashes && s.passwordHashes[actor.emp_code]) || '';
        if (!verifyPasswordLocal(password, stored)) {
          throw HttpError(401, '密码错误（初始密码为 88888888）');
        }
        const issued = signToken(actor.emp_code, getEffectiveSecret(s));
        return jsonResp(200, {
          ok: true,
          token: issued,
          actor: safeActorSummary(actor),
          isDefaultPassword: password === DEFAULT_INIT_PW && !actor.is_edu_office,
          state: projectStateForActor(s, actor),
          version: Number(s.version || 1),
        });
      }

      if (action === 'resident_roster_import') {
        if (upperMethod !== 'POST') throw HttpError(405, '仅支持 POST 导入学员名册');
        if (!token) throw HttpError(401, '请先登录');
        const rows = Array.isArray(payload.students) ? payload.students : [];
        const rotate = payload.rotate === true;
        let summary = null;
        let updatedActor = null;
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (actor.emp_code !== MAINTAINER_EMP) throw HttpError(403, '仅系统维护管理员可导入学员名册');
          summary = importResidentRoster(draft, rows, rotate);
          return { result: summary };
        });
        return jsonResp(200, {
          ok: true,
          message: `已导入学员名册 ${summary.imported} 人，新匿名编码只保存在云端`,
          summary,
          state: projectStateForActor(out.state, updatedActor),
        });
      }

      if (action === 'sync_state') {
        const ensured = await store.mutateState(createInitialState, (draft) => {
          ensureResidentAccounts(draft);
          return { result: { ensured: true } };
        });
        const s = ensured.state;
        const actor = requireAuth(s, token);
        return jsonResp(200, {
          ok: true,
          actor: safeActorSummary(actor),
          state: projectStateForActor(s, actor),
          version: Number(s.version || 1),
        });
      }

      if (action === 'evidence_media_get') {
        if (!token) throw HttpError(401, '请先登录');
        const s = await store.getState(createInitialState);
        const actor = requireAuth(s, token);
        const media = resolveEvidenceMedia(s, actor, payload);
        return jsonResp(200, { ok: true, ...media });
      }

      if (upperMethod !== 'POST') throw HttpError(405, '写操作仅支持 POST');

      if (action === 'auth_change_password') {
        const oldPw = String(payload.old_password || '').trim();
        const newPw = String(payload.new_password || '').trim();
        if (newPw.length < 6) throw HttpError(400, '新密码长度至少为 6 位');
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          if (actor.is_edu_office) throw HttpError(403, '科教科统一复核账号不支持前端修改密码');
          const stored = (draft.passwordHashes && draft.passwordHashes[actor.emp_code]) || '';
          if (!verifyPasswordLocal(oldPw, stored)) throw HttpError(400, '原密码不正确');
          if (!draft.passwordHashes) draft.passwordHashes = {};
          draft.passwordHashes[actor.emp_code] = hashPasswordLocal(newPw);
          return { result: { emp_code: actor.emp_code } };
        });
        return jsonResp(200, { ok: true, message: '个人登录密码已加密修改并同步云端！', version: out.state.version });
      }

      if (action === 'table_a_toggle_valid') {
        const recId = Number(payload.id);
        let updatedActor;
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (!isFullAdmin(actor)) throw HttpError(403, '权限隔离：仅全权限教管可审核表A有效性');
          const row = (draft.tableA || []).find((x) => x.id === recId);
          if (!row) throw HttpError(404, '表A记录不存在');
          if (!actor.is_edu_office && row.fid === actor.id) {
            throw HttpError(403, '利益回避拦截：不可修改本人学员评价有效性');
          }
          row.valid = !row.valid;
          row.updatedAt = new Date().toISOString();
          return { result: { id: row.id, valid: row.valid } };
        });
        return jsonResp(200, {
          ok: true,
          message: out.result.valid ? '已恢复该条评价有效' : '已设为无效剔除',
          state: projectStateForActor(out.state, updatedActor),
        });
      }

      if (action === 'table_b_save') {
        const type = payload.type === 'peer' ? 'peer' : 'self';
        const b1 = +clamp(Math.round(Number(payload.b1) * 2) / 2, 0, 30).toFixed(1);
        const b2 = +clamp(Math.round(Number(payload.b2) * 2) / 2, 0, 40).toFixed(1);
        const b3 = +clamp(Math.round(Number(payload.b3) * 2) / 2, 0, 20).toFixed(1);
        const b4 = +clamp(Math.round(Number(payload.b4) * 2) / 2, 0, 10).toFixed(1);
        if ([b1, b2, b3, b4].some((v) => !Number.isFinite(v))) throw HttpError(400, '表B评分参数无效');
        const total = +(b1 + b2 + b3 + b4).toFixed(1);
        let updatedActor;

        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (actor.is_edu_office) throw HttpError(403, '科教科复核员不参与表B自评或互评');
          const fid = type === 'self' ? actor.id : Number(payload.fid);
          if (type === 'peer' && fid === actor.id) throw HttpError(403, '利益回避：同行互评不可对本人评分');
          const tgt = (draft.roster || []).find((f) => f.id === fid && f.status === 'active');
          if (!tgt) throw HttpError(404, '未找到对应在岗师资');
          if (!isScoreEvaluatee(tgt)) throw HttpError(403, '基地主任不参与被评分');

          draft.tableB = (draft.tableB || []).filter((x) => {
            if (type === 'self') return !(x.fid === actor.id && x.type === 'self');
            return !(x.fid === fid && x.type === 'peer' && x.evalId === actor.id);
          });
          draft.tableB.push({
            id: ++draft.nextId,
            fid,
            emp_code: tgt.emp_code,
            type,
            evalId: actor.id,
            eval_emp_code: actor.emp_code,
            b1, b2, b3, b4,
            total,
            updatedAt: new Date().toISOString(),
            is_user_entry: true,
          });
          return { result: { type, fid, total } };
        });
        return jsonResp(200, {
          ok: true,
          message: type === 'self'
            ? `表B自评已云端保存（${total}分）`
            : `表B同行互评已云端保存（${total}分）`,
          state: projectStateForActor(out.state, updatedActor),
        });
      }

      if (action === 'table_c_module') {
        const fid = Number(payload.fid);
        const modKey = String(payload.module || '').trim();
        const modMeta = TABLE_C_MODULES.find((m) => m.key === modKey);
        if (!modMeta) throw HttpError(400, '未知的表B分工模块');
        const data = (payload.data && typeof payload.data === 'object') ? payload.data : payload;
        const piiTexts = [];
        const collectPiiText = (value, key) => {
          if (value == null) return;
          if (key === 'data' || key === 'dataUrl') return;
          if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
            piiTexts.push(String(value));
            return;
          }
          if (Array.isArray(value)) { value.forEach((item) => collectPiiText(item)); return; }
          if (typeof value === 'object') {
            Object.entries(value).forEach(([childKey, childVal]) => collectPiiText(childVal, childKey));
          }
        };
        collectPiiText(data);
        for (const v of piiTexts) {
          if (hasPii(v)) throw HttpError(400, '触发隐私红线拦截：严禁录入患者信息或手机号');
        }

        let updatedActor;
        let savedTotal = 0;
        let tgtLabel = '';
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (!isFullAdmin(actor)) throw HttpError(403, '权限隔离：仅授权教管可录入表B');
          ensureResidentAccounts(draft);
          assertMgmtSubmissionOpen(draft);
          const tgt = (draft.roster || []).find((f) => f.id === fid);
          if (!tgt) throw HttpError(404, '未找到对应师资');
          if (!isScoreEvaluatee(tgt)) throw HttpError(403, '基地主任不参与被评分');
          if (actor.id === tgt.id) throw HttpError(403, '利益回避硬拦截：严禁修改本人表B评分');
          const canEdit = actor.id === modMeta.ownerId || canOverrideTableCModule(actor);
          if (!canEdit) throw HttpError(403, '权限隔离：仅该模块责任人或基地主任/科教科可修改');

          const nowIso = new Date().toISOString();
          const baseDefault = {
            ethics_deduct: 0, ethics_note: '', sched_status: '正常排课',
            n_skill: 0, n_round: 0, n_case: 0, n_lecture: 0, n_super: 0,
            research_detail: '', research_score: 0, act_note: '',
            exam_deduct: 0, norm_deduct: 0, norm_note: '',
            meeting_attend: tgt.is_teaching_group ? '是' : '否', meeting_deduct: 0, meeting_note: '',
            super_raw: '未评分', super_note: '', veto: false,
            status: tgt.is_teaching_group ? 'pending_cross_review' : 'pending',
          };
          const periodTarget = tableCPeriodTarget(draft, payload);
          const cur = { ...(periodTarget.bag[fid] || baseDefault) };

          if (modKey === 'ethics') {
            cur.ethics_deduct = clamp(Number(data.ethics_deduct || 0), 0, 10);
            cur.ethics_note = String(data.ethics_note || '').trim();
          } else if (modKey === 'activity_research') {
            cur.sched_status = data.sched_status === '客观未排课' ? '客观未排课' : '正常排课';
            cur.n_skill = Math.max(0, parseInt(data.n_skill || '0', 10) || 0);
            cur.n_round = Math.max(0, parseInt(data.n_round || '0', 10) || 0);
            cur.n_case = Math.max(0, parseInt(data.n_case || '0', 10) || 0);
            cur.n_lecture = Math.max(0, parseInt(data.n_lecture || '0', 10) || 0);
            cur.n_super = Math.max(0, parseInt(data.n_super || '0', 10) || 0);
            cur.research_detail = String(data.research_detail || '').trim();
            cur.research_score = clamp(Number(data.research_score || 0), 0, 10);
            cur.act_note = String(data.act_note || '').trim();
          } else if (modKey === 'norm_exam') {
            cur.exam_deduct = clamp(Number(data.exam_deduct || 0), 0, 30);
            cur.norm_deduct = clamp(Number(data.norm_deduct || 0), 0, 30);
            cur.norm_note = String(data.norm_note || '').trim();
            if (Object.prototype.hasOwnProperty.call(data, 'exam_screenshots')) {
              try {
                cur.exam_screenshots = sanitizeExamScreenshots(data.exam_screenshots, cur.exam_screenshots);
              } catch (err) {
                throw HttpError(400, err.message || '出科考截图校验失败');
              }
            } else if (!Array.isArray(cur.exam_screenshots)) {
              cur.exam_screenshots = [];
            }
          } else if (modKey === 'meeting') {
            cur.meeting_attend = tgt.is_teaching_group ? (data.meeting_attend === '是' ? '是' : '否') : '否';
            cur.meeting_deduct = clamp(Number(data.meeting_deduct || 0), 0, 5);
            cur.meeting_note = String(data.meeting_note || '').trim();
          } else if (modKey === 'supervision') {
            const monthKey = (periodTarget.kind === 'month' && isMonthKey(periodTarget.key)) ? periodTarget.key : '';
            applySupervisionPayload(cur, data, monthKey);
          }

          cur[modMeta.tsKey] = nowIso;
          cur.updatedAt = nowIso;
          cur.emp_code = tgt.emp_code;
          cur.is_user_entry = true;
          cur.status = tgt.is_teaching_group ? 'pending_cross_review' : 'pending';
          cur.reviewedByRole = null;
          cur.reviewedByCode = null;
          cur.rev_base_code = '';
          cur.rev_base_at = '';
          cur.rev_edu_code = '';
          cur.rev_edu_at = '';
          stampTableCPeriod(cur, periodTarget);

          periodTarget.bag[fid] = cur;
          savedTotal = computeTableC(tgt, cur, {
            state: draft,
            fid: tgt.id,
            periodKind: periodTarget.kind,
            periodKey: periodTarget.key || cur.eval_month || '',
          }).total;
          tgtLabel = `${tgt.emp_code} ${tgt.name}`;
          return { result: { total: savedTotal } };
        });
        return jsonResp(200, {
          ok: true,
          message: `已保存「${tgtLabel}」的 ${modMeta.label}（总计 ${savedTotal.toFixed(1)}分，待复核生效）`,
          state: projectStateForActor(out.state, updatedActor),
        });
      }

      if (action === 'teaching_schedule_save' || action === 'teaching_schedule_delete') {
        const month = String(payload.month || '').trim();
        if (!isMonthKey(month)) throw HttpError(400, '授课安排月份无效，请使用 YYYY-MM');
        let updatedActor;
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (!isFullAdmin(actor)) throw HttpError(403, '权限隔离：仅授权教管可维护授课安排佐证');
          ensureResidentAccounts(draft);
          assertMgmtSubmissionOpen(draft);
          const owner = TABLE_C_MODULES.find((m) => m.key === 'activity_research');
          const canEdit = actor.id === owner.ownerId || canOverrideTableCModule(actor);
          if (!canEdit) throw HttpError(403, '权限隔离：仅教学活动模块责任人或基地主任/科教科可修改授课安排');
          if (!draft.teachingSchedules || typeof draft.teachingSchedules !== 'object' || Array.isArray(draft.teachingSchedules)) {
            draft.teachingSchedules = {};
          }
          if (action === 'teaching_schedule_delete') {
            delete draft.teachingSchedules[month];
            return { result: { month, deleted: true } };
          }
          const incoming = (payload.schedule && typeof payload.schedule === 'object') ? payload.schedule : payload;
          const piiTexts = [incoming.note];
          (Array.isArray(incoming.rows) ? incoming.rows : []).forEach((row) => {
            if (!row || typeof row !== 'object') return;
            piiTexts.push(row.date, row.kind, row.teacher, row.topic, row.note);
          });
          if (incoming.file && incoming.file.name) piiTexts.push(incoming.file.name);
          for (const v of piiTexts) {
            if (hasPii(v)) throw HttpError(400, '触发隐私红线拦截：严禁录入患者信息或手机号');
          }
          let clean;
          try {
            clean = sanitizeTeachingSchedule(month, {
              ...incoming,
              month,
              updatedAt: new Date().toISOString(),
              updatedBy: actor.emp_code,
            }, draft.teachingSchedules[month]);
          } catch (err) {
            throw HttpError(400, err.message || '授课安排校验失败');
          }
          if (!clean) delete draft.teachingSchedules[month];
          else draft.teachingSchedules[month] = clean;
          return { result: { month, saved: Boolean(clean) } };
        });
        return jsonResp(200, {
          ok: true,
          message: action === 'teaching_schedule_delete'
            ? `已删除 ${month} 授课安排佐证`
            : `已保存 ${month} 每月授课安排佐证`,
          state: projectStateForActor(out.state, updatedActor),
        });
      }

      if (action === 'mgmt_meeting_save' || action === 'mgmt_meeting_delete') {
        let updatedActor;
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (!isFullAdmin(actor)) throw HttpError(403, '权限隔离：仅授权教管可维护会议佐证');
          ensureResidentAccounts(draft);
          assertMgmtSubmissionOpen(draft);
          const owner = TABLE_C_MODULES.find((m) => m.key === 'meeting');
          const canEdit = actor.id === owner.ownerId || canOverrideTableCModule(actor);
          if (!canEdit) throw HttpError(403, '权限隔离：仅会议模块责任人或基地主任/科教科可修改会议拍照与纪要');
          if (!draft.mgmtMeetings || typeof draft.mgmtMeetings !== 'object' || Array.isArray(draft.mgmtMeetings)) {
            draft.mgmtMeetings = {};
          }
          const meetId = String(payload.id || (payload.meeting && payload.meeting.id) || '').trim();
          if (action === 'mgmt_meeting_delete') {
            if (!meetId || !draft.mgmtMeetings[meetId]) throw HttpError(404, '未找到该次教管会议记录');
            delete draft.mgmtMeetings[meetId];
            return { result: { id: meetId, deleted: true } };
          }
          const incoming = (payload.meeting && typeof payload.meeting === 'object') ? payload.meeting : payload;
          const piiTexts = [incoming.title, incoming.minutesText, incoming.minutes];
          if (incoming.minutesFile && incoming.minutesFile.name) piiTexts.push(incoming.minutesFile.name);
          (Array.isArray(incoming.photos) ? incoming.photos : []).forEach((photo) => {
            if (photo && photo.name) piiTexts.push(photo.name);
          });
          for (const v of piiTexts) {
            if (hasPii(v)) throw HttpError(400, '触发隐私红线拦截：严禁录入患者信息或手机号');
          }
          const nextId = String(incoming.id || meetId || `meet_${Date.now()}`).slice(0, 48);
          if (!draft.mgmtMeetings[nextId] && Object.keys(draft.mgmtMeetings).length >= MEETING_MAX_COUNT) {
            throw HttpError(400, `教管会议记录最多保存 ${MEETING_MAX_COUNT} 次`);
          }
          let clean;
          try {
            clean = sanitizeMeetingRecord({
              ...incoming,
              id: nextId,
              updatedAt: new Date().toISOString(),
              updatedBy: actor.emp_code,
            }, draft.mgmtMeetings[nextId]);
          } catch (err) {
            throw HttpError(400, err.message || '会议记录校验失败');
          }
          draft.mgmtMeetings[clean.id] = clean;
          return { result: { id: clean.id } };
        });
        return jsonResp(200, {
          ok: true,
          message: action === 'mgmt_meeting_delete' ? '已删除该次教管会议佐证' : '已保存教管会议拍照与纪要',
          state: projectStateForActor(out.state, updatedActor),
        });
      }

      if (action === 'table_c_review') {
        const fid = Number(payload.fid);
        const dec = payload.decision === 'rejected' ? 'rejected' : 'approved';
        let updatedActor;
        let msg = '';
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          const tgt = (draft.roster || []).find((f) => f.id === fid);
          if (!tgt) throw HttpError(404, '表B记录或师资不存在');
          if (!isScoreEvaluatee(tgt)) throw HttpError(403, '基地主任不参与被评分，不能对其复核签字');
          if (isSamePerson(actor, tgt)) throw HttpError(403, '利益回避硬拦截：严禁审批本人表B评分');
          if (!canFinalReviewEvaluatee(actor, tgt)) {
            throw HttpError(403, '最终复核仅限基地主任李宇(2000725)。科教科、徐时好及其他教管不能终审');
          }

          const periodTarget = tableCPeriodTarget(draft, payload);
          const cur = periodTarget.bag[fid];
          if (!cur) throw HttpError(404, '表B记录不存在');
          const nowIso = new Date().toISOString();

          if (dec === 'rejected') {
            cur.status = 'rejected';
            cur.emp_code = tgt.emp_code;
            cur.updatedAt = nowIso;
            cur.ts_review = nowIso;
            cur.reviewedByRole = actor.system_role;
            cur.reviewedByCode = actor.emp_code;
            cur.rev_base_code = '';
            cur.rev_base_at = '';
            cur.rev_edu_code = '';
            cur.rev_edu_at = '';
            cur.is_user_entry = true;
            msg = `已由 ${actor.emp_code} ${actor.name} 退回重评（既往签核已清零）`;
            return { result: { status: cur.status } };
          }

          cur.rev_base_code = actor.emp_code;
          cur.rev_base_at = nowIso;
          cur.status = 'approved';
          msg = `已由基地主任李宇复核签字，「${tgt.emp_code} ${tgt.name}」表B通过并生效`;
          cur.emp_code = tgt.emp_code;
          cur.updatedAt = nowIso;
          cur.ts_review = nowIso;
          cur.reviewedByRole = actor.system_role;
          cur.reviewedByCode = actor.emp_code;
          cur.is_user_entry = true;
          return { result: { status: cur.status } };
        });
        return jsonResp(200, {
          ok: true,
          message: msg,
          status: out.result.status,
          state: projectStateForActor(out.state, updatedActor),
        });
      }

      if (action === 'table_c_veto') {
        const fid = Number(payload.fid);
        let updatedActor;
        let vetoed = false;
        let tgtObj = null;
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          const tgt = (draft.roster || []).find((f) => f.id === fid);
          if (!tgt) throw HttpError(404, '师资不存在');
          tgtObj = tgt;
          if (!isScoreEvaluatee(tgt)) throw HttpError(403, '基地主任不参与被评分');
          if (isSamePerson(actor, tgt)) throw HttpError(403, '利益回避硬拦截：严禁对本人判定一票否决');
          if (!canFinalReviewEvaluatee(actor, tgt)) throw HttpError(403, '一票否决仅限基地主任李宇(2000725)执行');
          const periodTarget = tableCPeriodTarget(draft, payload);
          const cur = periodTarget.bag[fid];
          if (!cur) throw HttpError(400, '请先录入该师资表B数据');
          const nowIso = new Date().toISOString();
          cur.veto = !cur.veto;
          cur.updatedAt = nowIso;
          cur.ts_review = nowIso;
          cur.reviewedByRole = actor.system_role;
          cur.reviewedByCode = actor.emp_code;
          vetoed = cur.veto;
          return { result: { veto: cur.veto } };
        });
        return jsonResp(200, {
          ok: true,
          message: `已${vetoed ? '触发' : '解除'}「${tgtObj.emp_code} ${tgtObj.name}」一票否决`,
          state: projectStateForActor(out.state, updatedActor),
        });
      }

      if (action === 'roster_add') {
        const empCode = String(payload.emp_code || '').trim();
        const name = String(payload.name || '').trim();
        const title = String(payload.title || '主治医师').trim();
        const activeMonths = clamp(Number(payload.active_months ?? payload.months ?? 12), 1, 12);
        if (!empCode || !name) throw HttpError(400, '工号和姓名必填');
        let updatedActor;
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (!isFullAdmin(actor)) throw HttpError(403, '权限不足：仅全权限教管可维护名册');
          if ((draft.roster || []).some((r) => r.emp_code === empCode) || empCode === EDU_ACTOR.emp_code) {
            throw HttpError(409, '工号已存在');
          }
          draft.roster.push({
            id: ++draft.nextId,
            emp_code: empCode,
            name,
            title,
            teach_years: 3,
            role_label: '新增带教',
            system_role: 'teacher',
            is_teaching_group: false,
            active_months: activeMonths,
            trainee_months: 4,
            status: 'active',
          });
          if (!draft.passwordHashes) draft.passwordHashes = {};
          draft.passwordHashes[empCode] = hashPasswordLocal(DEFAULT_INIT_PW);
          return { result: { emp_code: empCode } };
        });
        return jsonResp(200, { ok: true, message: '已新增师资并同步云端（初始密码 88888888）', state: projectStateForActor(out.state, updatedActor) });
      }

      if (action === 'roster_edit_code') {
        const fid = Number(payload.id);
        const newCode = String(payload.emp_code || '').trim();
        if (!newCode) throw HttpError(400, '新工号不能为空');
        let updatedActor;
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (!isFullAdmin(actor)) throw HttpError(403, '权限不足');
          const f = (draft.roster || []).find((x) => x.id === fid);
          if (!f) throw HttpError(404, '师资不存在');
          if (newCode !== f.emp_code && ((draft.roster || []).some((x) => x.emp_code === newCode) || newCode === EDU_ACTOR.emp_code)) {
            throw HttpError(409, '该工号已存在');
          }
          const oldCode = f.emp_code;
          if (!draft.passwordHashes) draft.passwordHashes = {};
          const oldHash = draft.passwordHashes[oldCode] || hashPasswordLocal(DEFAULT_INIT_PW);
          delete draft.passwordHashes[oldCode];
          f.emp_code = newCode;
          draft.passwordHashes[newCode] = oldHash;
          (draft.tableA || []).forEach((x) => { if (x.fid === fid) x.emp_code = newCode; });
          (draft.tableB || []).forEach((x) => {
            if (x.fid === fid) x.emp_code = newCode;
            if (x.evalId === fid) x.eval_emp_code = newCode;
          });
          if (draft.tableC && draft.tableC[fid]) draft.tableC[fid].emp_code = newCode;
          return { result: { emp_code: newCode } };
        });
        return jsonResp(200, { ok: true, message: `工号已更新为 ${newCode}`, state: projectStateForActor(out.state, updatedActor) });
      }

      if (action === 'roster_reset_pw') {
        const fid = Number(payload.id);
        let updatedActor;
        let label = '';
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (!isFullAdmin(actor)) throw HttpError(403, '权限不足');
          const f = (draft.roster || []).find((x) => x.id === fid);
          if (!f) throw HttpError(404, '师资不存在');
          if (!draft.passwordHashes) draft.passwordHashes = {};
          draft.passwordHashes[f.emp_code] = hashPasswordLocal(DEFAULT_INIT_PW);
          label = `${f.emp_code} ${f.name}`;
          return { result: { emp_code: f.emp_code } };
        });
        return jsonResp(200, { ok: true, message: `已将 ${label} 的密码重置为 88888888`, state: projectStateForActor(out.state, updatedActor) });
      }

      if (action === 'roster_cycle_months') {
        const fid = Number(payload.id);
        let updatedActor;
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (!isFullAdmin(actor)) throw HttpError(403, '权限不足');
          const f = (draft.roster || []).find((x) => x.id === fid);
          if (!f) throw HttpError(404, '师资不存在');
          f.active_months = f.active_months === 12 ? 9 : f.active_months === 9 ? 5 : 12;
          return { result: { active_months: f.active_months } };
        });
        return jsonResp(200, { ok: true, message: '已调整在岗月数', state: projectStateForActor(out.state, updatedActor) });
      }

      if (action === 'roster_toggle_status') {
        const fid = Number(payload.id);
        let updatedActor;
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (!isFullAdmin(actor)) throw HttpError(403, '权限不足');
          const f = (draft.roster || []).find((x) => x.id === fid);
          if (!f) throw HttpError(404, '师资不存在');
          f.status = f.status === 'active' ? 'inactive' : 'active';
          return { result: { status: f.status } };
        });
        return jsonResp(200, { ok: true, message: '已切换在岗状态', state: projectStateForActor(out.state, updatedActor) });
      }

      if (action === 'admin_clear_data') {
        let updatedActor;
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (!isFullAdmin(actor)) throw HttpError(403, '权限不足');
          draft.tableA = [];
          draft.tableB = [];
          draft.tableC = {};
          draft.tableCPeriods = {};
          draft.teachingSchedules = {};
          draft.mgmtMeetings = {};
          return { result: { cleared: true } };
        });
        return jsonResp(200, { ok: true, message: '云端已重置为初始待评状态（保留16位师资名册与密码）', state: projectStateForActor(out.state, updatedActor) });
      }

      if (action === 'admin_purge_liyu_evaluatee') {
        let updatedActor;
        let removed = null;
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (actor.emp_code !== LI_YU_EMP && actor.emp_code !== MAINTAINER_EMP) {
            throw HttpError(403, '仅基地主任或系统维护账号可在上线时删除李宇作为被评人的历史评分');
          }
          removed = purgeLiYuEvaluateeRecords(draft);
          return { result: removed };
        });
        return jsonResp(200, {
          ok: true,
          message: '已删除李宇作为被评人的历史评分，他给别人录入或复核的记录仍保留',
          removed,
          state: projectStateForActor(out.state, updatedActor),
        });
      }

      if (action === 'admin_seed_demo') {
        let updatedActor;
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (!isFullAdmin(actor)) throw HttpError(403, '权限不足');
          const demo = buildDemoSeedData(draft.roster);
          draft.tableA = demo.tableA;
          draft.tableB = demo.tableB;
          draft.tableC = demo.tableC;
          draft.teachingSchedules = {};
          draft.mgmtMeetings = {};
          return { result: { seeded: true } };
        });
        return jsonResp(200, { ok: true, message: '云端已载入 16 位师资演练示例数据', state: projectStateForActor(out.state, updatedActor) });
      }

      if (action === 'admin_merge_json') {
        const incData = payload.data || payload;
        let updatedActor;
        let stats;
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (!isFullAdmin(actor)) throw HttpError(403, '权限不足');
          stats = mergeJsonData(draft, incData);
          return { result: stats };
        });
        return jsonResp(200, {
          ok: true,
          stats,
          message: `云端合并完成：表A+${stats.addedA} 表B+${stats.addedC}(更${stats.updatedC})`,
          state: projectStateForActor(out.state, updatedActor),
        });
      }

      if (action === 'admin_import_json') {
        const inc = payload.data || payload;
        if (!inc || !Array.isArray(inc.roster)) throw HttpError(400, '无效JSON格式：缺少 roster');
        let updatedActor;
        const out = await store.mutateState(createInitialState, (draft) => {
          const actor = requireAuth(draft, token);
          updatedActor = actor;
          if (!isFullAdmin(actor)) throw HttpError(403, '权限不足');
          const preservedHashes = { ...(draft.passwordHashes || {}) };
          inc.roster.forEach((r) => {
            if (r && r.emp_code && !preservedHashes[r.emp_code]) {
              preservedHashes[r.emp_code] = hashPasswordLocal(DEFAULT_INIT_PW);
            }
          });
          if (!preservedHashes[EDU_ACTOR.emp_code]) preservedHashes[EDU_ACTOR.emp_code] = hashPasswordLocal(DEFAULT_INIT_PW);
          const cleanTableC = {};
          if (inc.tableC && typeof inc.tableC === 'object') {
            Object.keys(inc.tableC).forEach((k) => {
              const tgt = inc.roster.find((r) => r.id === +k);
              cleanTableC[k] = reconcileTableCSignatures(tgt, normalizeTableCEntry(+k, inc.tableC[k]));
            });
          }
          draft.roster = inc.roster;
          draft.tableA = Array.isArray(inc.tableA) ? inc.tableA : [];
          draft.tableB = Array.isArray(inc.tableB) ? inc.tableB : [];
          draft.tableC = cleanTableC;
          draft.teachingSchedules = sanitizeTeachingSchedulesMap(inc.teachingSchedules);
          try {
            draft.mgmtMeetings = sanitizeMgmtMeetingsMap(inc.mgmtMeetings);
          } catch (err) {
            throw HttpError(400, err.message || '教管会议记录校验失败');
          }
          draft.nextId = Number(inc.nextId || 500);
          draft.passwordHashes = preservedHashes;
          return { result: { imported: true } };
        });
        return jsonResp(200, { ok: true, message: '云端整库导入成功（已保留账号登录密码）', state: projectStateForActor(out.state, updatedActor) });
      }

      throw HttpError(404, `未识别接口动作: ${action || path}`);
    } catch (err) {
      const code = Number(err.statusCode) || 500;
      return jsonResp(code, { ok: false, error: err.message || '服务端异常' });
    }
  };
}

module.exports = {
  DEFAULT_INIT_PW,
  EDU_ACTOR,
  TABLE_C_MODULES,
  EVAL_OPEN_AT,
  MGMT_EVAL_OPEN_AT,
  LI_YU_EMP,
  XU_SHIHAO_EMP,
  canonicalOpenAt,
  canonicalMgmtOpenAt,
  mgmtSubmissionAllowed,
  isScoreEvaluatee,
  designatedBaseSideCode,
  baseSignatureIsValid,
  isDesignatedBaseSideReviewer,
  canFinalReviewEvaluatee,
  legacyApprovalStands,
  purgeLiYuEvaluateeRecords,
  canOverrideTableCModule,
  recusalRequirement,
  createInitialState,
  createInitialRosterAndPasswords,
  buildDemoSeedData,
  hashPasswordLocal,
  verifyPasswordLocal,
  reconcileTableCSignatures,
  normalizeTableCEntry,
  computeTableC,
  tableAPeriodKind,
  normalizeTableAPeriod,
  mergeJsonData,
  projectStateForActor,
  sanitizeExamScreenshots,
  sanitizeTeachingSchedule,
  signToken,
  verifyToken,
  TOKEN_TTL_MS,
  createHandler,
  makeCorsHeaders,
  isAllowedFrontendOrigin,
  isCloudBaseStaticHostingOrigin,
  isCorsPreflight,
  corsPreflightResult,
  resolveEvidenceMedia,
};
