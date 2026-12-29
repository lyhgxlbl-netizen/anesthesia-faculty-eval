'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { createLocalStore, resolveCloudBaseInitOptions, cloudBaseUpdatePayload, isEmptyPlainObject } = require('./storage');
const {
  createHandler,
  signToken,
  verifyToken,
  TOKEN_TTL_MS,
  isAllowedFrontendOrigin,
  isCloudBaseStaticHostingOrigin,
  TABLE_C_MODULES,
  computeTableC,
  createInitialState,
  projectStateForActor,
  createInitialRosterAndPasswords,
  designatedBaseSideCode,
  reconcileTableCSignatures,
  canFinalReviewEvaluatee,
  purgeLiYuEvaluateeRecords,
  buildDemoSeedData,
  tableAPeriodKind,
  EDU_ACTOR,
  mergeJsonData,
  EVAL_OPEN_AT,
  MGMT_EVAL_OPEN_AT,
  canonicalOpenAt,
  canonicalMgmtOpenAt,
  mgmtSubmissionAllowed,
} = require('./core');
const { createServer, main } = require('./index');

function jsonBody(res) {
  return res.body ? JSON.parse(res.body) : {};
}

function medianOf(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return +(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2).toFixed(1);
}

// Mirrors docs/index.html evaluateAll for the annual summary only.
// Table B self/peer stays out of the 50/50 total, but its presence still marks a faculty as started.
// Valid month, quarter, and year table A rows each count as one vote.
// Approved month table C plus approved quarter/year table C periods are averaged the same way.
function facultyTableCRecords(state, fid) {
  const records = [];
  const tableC = state.tableC || {};
  const monthly = tableC[fid] || tableC[String(fid)];
  if (monthly) records.push(monthly);
  Object.values(state.tableCPeriods || {}).forEach((bag) => {
    if (!bag || typeof bag !== 'object') return;
    const rec = bag[fid] != null ? bag[fid] : bag[String(fid)];
    if (rec) records.push(rec);
  });
  return records;
}
function annualSummaryRows(state) {
  const roster = (state.roster || []).filter((f) => f.status === 'active' && f.emp_code !== '2000725' && f.emp_code !== 'T001' && Number(f.id) !== 1);
  const tableA = state.tableA || [];
  const tableB = state.tableB || [];
  const validMeans = [];
  roster.forEach((f) => {
    const va = tableA.filter((x) => x.fid === f.id && x.valid);
    if (va.length >= 3) validMeans.push(va.reduce((sum, x) => sum + Number(x.total), 0) / va.length);
  });
  const deptMedian = medianOf(validMeans);
  const rows = roster.map((f) => {
    const approved = facultyTableCRecords(state, f.id).filter((tc) => tc && tc.status === 'approved');
    let mgmtScore = null;
    let veto = false;
    if (approved.length) {
      const totals = approved.map((tc) => computeTableC(f, tc).total);
      mgmtScore = +(totals.reduce((sum, n) => sum + Number(n), 0) / totals.length).toFixed(1);
      veto = approved.some((tc) => tc.veto);
    }
    const selfArr = tableB.filter((x) => x.fid === f.id && x.type === 'self');
    const peerArr = tableB.filter((x) => x.fid === f.id && x.type === 'peer');
    const va = tableA.filter((x) => x.fid === f.id && x.valid);
    const hasAnyRawEval = va.length > 0 || selfArr.length > 0 || peerArr.length > 0 || mgmtScore !== null;
    const rawA = va.length ? +(va.reduce((sum, x) => sum + Number(x.total), 0) / va.length).toFixed(1) : null;
    const dataInsuff = hasAnyRawEval && va.length < 3;
    const effA = !hasAnyRawEval ? null : (dataInsuff ? (deptMedian ?? rawA) : rawA);
    const comps = [[effA, 0.5], [mgmtScore, 0.5]];
    const pw = comps.reduce((sum, [v, w]) => sum + (v !== null && w > 0 ? w : 0), 0);
    const total = pw > 0
      ? +(comps.reduce((sum, [v, w]) => sum + (v !== null && w > 0 ? v * w : 0), 0) / pw).toFixed(1)
      : null;
    const coreComplete = mgmtScore !== null && effA !== null;
    return {
      id: f.id,
      effA,
      mgmtScore,
      total,
      dataInsuff,
      veto,
      eligible: f.active_months >= 6 && !veto && total !== null && coreComplete,
      trainee_months: f.trainee_months || 0,
    };
  });
  const ranked = rows.filter((r) => r.eligible).sort((a, b) =>
    (b.total - a.total)
    || ((b.mgmtScore || 0) - (a.mgmtScore || 0))
    || ((b.effA || 0) - (a.effA || 0))
    || ((b.trainee_months || 0) - (a.trainee_months || 0))
    || (a.id - b.id));
  const rankById = new Map(ranked.map((r, idx) => [r.id, idx + 1]));
  return rows
    .map((r) => ({ ...r, rank: rankById.get(r.id) || null }))
    .sort((a, b) => a.id - b.id);
}

function assertCorsPreflight(res, label, expectedOrigin) {
  assert.strictEqual(
    res.statusCode,
    204,
    `${label}: expected 204, got ${res.statusCode} ${res.body || ''}`,
  );
  assert.strictEqual(res.body || '', '', label);
  const allow = res.headers['Access-Control-Allow-Origin'];
  const maxAge = res.headers['Access-Control-Max-Age'];
  if (expectedOrigin && isCloudBaseStaticHostingOrigin(expectedOrigin)) {
    assert.strictEqual(allow, undefined, `${label}: CloudBase origin must omit ACAO, got ${allow}`);
    assert.strictEqual(maxAge, undefined, `${label}: CloudBase origin must omit Max-Age, got ${maxAge}`);
  } else {
    assert.strictEqual(allow, '*', `${label}: ${allow}`);
    assert.strictEqual(maxAge, '86400', `${label}: ${maxAge}`);
  }
  assert.match(res.headers['Access-Control-Allow-Methods'] || '', /OPTIONS/);
  assert.match(res.headers['Access-Control-Allow-Headers'] || '', /Content-Type/);
  assert.match(res.headers['Access-Control-Allow-Headers'] || '', /X-Eval-Token/);
  assert.ok(!String(res.body || '').includes('未识别接口动作'), label);
}

async function runTests() {
  // Lets save-path tests run before the calendar open date. Does not change the
  // product times. The gate test below clears this and checks 2026-12-14 / 2026-12-25.
  if (!process.env.AEVAL_MGMT_OPEN_AT) process.env.AEVAL_MGMT_OPEN_AT = '2020-01-01T00:00:00.000Z';

  const store = createLocalStore(null);
  const handle = createHandler(store);

  // 1. CORS OPTIONS preflight & health
  const opt = await handle({ method: 'OPTIONS', path: '/' });
  assertCorsPreflight(opt, 'handler OPTIONS');

  // 网关把预检收成 POST 时，只要带 Access-Control-Request-Method 就不得进入动作路由。
  const optAsPost = await handle({
    method: 'POST',
    path: '/',
    headers: {
      Origin: 'https://lyhgxlbl-netizen.github.io',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type',
    },
    bodyText: JSON.stringify({ action: 'health', payload: {} }),
  });
  assertCorsPreflight(optAsPost, 'handler POST with preflight header', '*');

  const optTcbHandler = await handle({
    method: 'OPTIONS',
    path: '/',
    headers: {
      Origin: 'https://aeval-sandbox-d8gr5dtlt7c5caffa-1554507969.tcloudbaseapp.com',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type',
    },
  });
  assertCorsPreflight(
    optTcbHandler,
    'handler OPTIONS from CloudBase static hosting',
    'https://aeval-sandbox-d8gr5dtlt7c5caffa-1554507969.tcloudbaseapp.com',
  );

  const stuffedEvent = await handle({
    method: 'POST',
    path: '/',
    headers: {},
    bodyObj: {
      path: '/',
      headers: { 'Access-Control-Request-Method': 'POST' },
    },
  });
  assertCorsPreflight(stuffedEvent, 'handler stuffed event');

  const health = await handle({ method: 'GET', path: '/health' });
  assert.strictEqual(health.statusCode, 200);
  const hData = jsonBody(health);
  assert.strictEqual(hData.ok, true);
  assert.strictEqual(hData.rosterCount, 16);
  assert.strictEqual(hData.tableACount, 0);

  // 2. Public roster returns 16 faculty with zero secrets or evaluations
  const pub = await handle({ method: 'GET', path: '/public-roster' });
  assert.strictEqual(pub.statusCode, 200);
  const pData = jsonBody(pub);
  assert.strictEqual(pData.roster.length, 16);
  assert.strictEqual(pData.passwordHashes, undefined);
  assert.strictEqual(pData.tableA, undefined);

  // 3. Resident Table A requires a student login. The stored code is the fixed account code.
  const anonBlocked = await handle({
    method: 'POST',
    path: '/resident/table-a',
    bodyObj: { fid: 5, rater_code: 'X2026-101', month: '2026-12', a1: 22, a2: 22, a3: 22, a4: 22 },
  });
  assert.strictEqual(anonBlocked.statusCode, 401);

  const maintainer = jsonBody(await handle({
    method: 'POST',
    path: '/auth/login',
    bodyObj: { emp_code: '2004820', password: '88888888' },
  }));
  const importedRes = await handle({
    method: 'POST',
    path: '/resident/roster-import',
    headers: { 'X-Eval-Token': maintainer.token },
    bodyObj: { students: [{ emp_code: 't99001', name: '测试学员' }] },
  });
  assert.strictEqual(importedRes.statusCode, 200);
  const imported = jsonBody(importedRes);
  const assigned = imported.state.students.find((s) => s.emp_code === 't99001');
  assert.match(assigned.anon_code, /^AN-[A-Z2-9]{6}$/);
  assert.strictEqual(imported.state.students.length, 1);

  const otherAdmin = jsonBody(await handle({
    method: 'POST',
    path: '/auth/login',
    bodyObj: { emp_code: '2000725', password: '88888888' },
  }));
  assert.strictEqual(otherAdmin.state.students, undefined);

  const stuLogin = jsonBody(await handle({
    method: 'POST',
    path: '/auth/login',
    bodyObj: { emp_code: 't99001', password: '88888888' },
  }));
  assert.strictEqual(stuLogin.actor.name, '测试学员');
  assert.strictEqual(stuLogin.actor.anon_code, assigned.anon_code);
  assert.strictEqual(stuLogin.actor.is_resident, true);
  assert.strictEqual(stuLogin.state.students.length, 1);
  assert.strictEqual(stuLogin.state.students[0].emp_code, 't99001');
  const stuHeaders = { 'X-Eval-Token': stuLogin.token };

  process.env.AEVAL_EVAL_OPEN_AT = '2099-01-01T00:00:00.000Z';
  const beforeOpen = await handle({
    method: 'POST',
    path: '/resident/table-a',
    headers: stuHeaders,
    bodyObj: { fid: 5, month: '2026-12', a1: 22, a2: 22, a3: 22, a4: 22 },
  });
  assert.strictEqual(beforeOpen.statusCode, 403);
  process.env.AEVAL_EVAL_OPEN_AT = '2020-01-01T00:00:00.000Z';

  const badPii = await handle({
    method: 'POST',
    path: '/resident/table-a',
    headers: stuHeaders,
    bodyObj: { fid: 5, rater_code: 'X2026-101', month: '2026-12', a1: 22, a2: 22, a3: 22, a4: 22, comments: '联系电话13812345678' },
  });
  assert.strictEqual(badPii.statusCode, 400);

  const itemScores = {};
  for (let s = 0; s < 4; s++) for (let q = 0; q < 5; q++) itemScores[`${s}_${q}`] = 4; // 20 * 4 = 80
  const okTa = await handle({
    method: 'POST',
    path: '/resident/table-a',
    headers: stuHeaders,
    bodyObj: {
      fid: 5,
      rater_code: 'X2026-201',
      month: '2026-12',
      a1: 25, a2: 25, a3: 25, a4: 25, // tampered sums ignored when item_scores present
      item_scores: itemScores,
      comments: '超声引导讲解很细致',
    },
  });
  assert.strictEqual(okTa.statusCode, 200);
  assert.strictEqual(jsonBody(okTa).record.total, 80);
  assert.strictEqual(jsonBody(okTa).record.rater_code, assigned.anon_code);
  assert.strictEqual(jsonBody(okTa).record.period_kind, 'month');

  const secondTeacher = await handle({
    method: 'POST',
    path: '/resident/table-a',
    headers: stuHeaders,
    bodyObj: { fid: 9, month: '2026-12', a1: 20, a2: 20, a3: 20, a4: 20 },
  });
  assert.strictEqual(secondTeacher.statusCode, 409);
  assert.match(jsonBody(secondTeacher).error, /当月这一位/);

  // 4. Ordinary teacher login & strict <3 comment masking + zero passwordHashes exposure
  const teacherLogin = await handle({
    method: 'POST',
    path: '/auth/login',
    bodyObj: { emp_code: '2007112', password: '88888888' }, // id=5 黄晓敏 (ordinary teacher)
  });
  assert.strictEqual(teacherLogin.statusCode, 200);
  const tData = jsonBody(teacherLogin);
  assert.strictEqual(tData.actor.id, 5);
  assert.strictEqual(tData.isDefaultPassword, true);
  assert.strictEqual(tData.state.passwordHashes, undefined);
  assert.strictEqual(tData.state.passwords, undefined);
  assert.strictEqual(tData.state.cloudScoped, 'teacher');
  // Since only 1 Table A exists (<3), teacher must NOT receive raw comments
  assert.strictEqual(tData.state.tableA.length, 1);
  assert.strictEqual(tData.state.tableA[0].comments, '');
  assert.strictEqual(tData.state.tableA[0].rater_code, 'ANON');

  const tHeaders = { 'X-Eval-Token': tData.token };
  // Teacher cannot call admin endpoints
  const forbiddenTc = await handle({
    method: 'POST',
    path: '/table-c/module',
    headers: tHeaders,
    bodyObj: { fid: 3, module: 'ethics', ethics_deduct: 0 },
  });
  assert.strictEqual(forbiddenTc.statusCode, 403);

  // Teacher submits self and peer Table B, but blocked from self-peer
  const badPeer = await handle({
    method: 'POST',
    path: '/table-b/save',
    headers: tHeaders,
    bodyObj: { type: 'peer', fid: 5, b1: 25, b2: 35, b3: 18, b4: 9 },
  });
  assert.strictEqual(badPeer.statusCode, 403);

  const okSelf = await handle({
    method: 'POST',
    path: '/table-b/save',
    headers: tHeaders,
    bodyObj: { type: 'self', b1: 27, b2: 36, b3: 18, b4: 9 },
  });
  assert.strictEqual(okSelf.statusCode, 200);
  const selfSaved = jsonBody(okSelf);
  assert.strictEqual(selfSaved.state.tableB.length, 1);
  assert.match(selfSaved.message, /已云端保存/);
  assert.doesNotMatch(selfSaved.message, /5%|15%|权重/);

  // Two other residents each add one monthly eval. One resident cannot stack three monthly scores.
  const moreResidents = await handle({
    method: 'POST',
    path: '/resident/roster-import',
    headers: { 'X-Eval-Token': maintainer.token },
    bodyObj: {
      students: [
        { emp_code: 't99002', name: '测试学员乙' },
        { emp_code: 't99003', name: '测试学员丙' },
      ],
    },
  });
  assert.strictEqual(moreResidents.statusCode, 200, jsonBody(moreResidents).error || '');
  const moreStudents = jsonBody(moreResidents).state.students;
  for (const emp of ['t99002', 't99003']) {
    const stu = moreStudents.find((s) => s.emp_code === emp);
    const login = jsonBody(await handle({
      method: 'POST',
      path: '/auth/login',
      bodyObj: { emp_code: emp, password: '88888888' },
    }));
    const r = await handle({
      method: 'POST',
      path: '/resident/table-a',
      headers: { 'X-Eval-Token': login.token },
      bodyObj: { fid: 5, month: '2026-12', a1: 21, a2: 22, a3: 22, a4: 21, comments: `反馈-${stu.anon_code}` },
    });
    assert.strictEqual(r.statusCode, 200, jsonBody(r).error || '');
  }
  const tSync3 = await handle({ method: 'GET', path: '/sync/state', headers: tHeaders });
  assert.strictEqual(tSync3.statusCode, 200);
  const tSync3Data = jsonBody(tSync3);
  assert.strictEqual(tSync3Data.state.tableA.filter((x) => x.comments).length, 3);

  // Quarter/year table A is stored apart from the monthly row and counts in the 50% average.
  const quarterOne = await handle({
    method: 'POST',
    path: '/resident/table-a',
    headers: stuHeaders,
    bodyObj: { fid: 5, month: '2026-Q4', period_kind: 'quarter', a1: 1, a2: 1, a3: 1, a4: 1, comments: '季评低分不应进年度加权' },
  });
  assert.strictEqual(quarterOne.statusCode, 200, jsonBody(quarterOne).error || '');
  assert.strictEqual(jsonBody(quarterOne).record.period_kind, 'quarter');
  assert.strictEqual(jsonBody(quarterOne).record.month, '2026-Q4');
  const quarterRepeat = await handle({
    method: 'POST',
    path: '/resident/table-a',
    headers: stuHeaders,
    bodyObj: { fid: 5, month: '2026-Q4', period_kind: 'quarter', a1: 5, a2: 5, a3: 5, a4: 5 },
  });
  assert.strictEqual(quarterRepeat.statusCode, 409);
  const quarterNext = await handle({
    method: 'POST',
    path: '/resident/table-a',
    headers: stuHeaders,
    bodyObj: { fid: 11, month: '2026-Q4', period_kind: 'quarter', a1: 5, a2: 5, a3: 5, a4: 5 },
  });
  assert.strictEqual(quarterNext.statusCode, 200, jsonBody(quarterNext).error || '');
  const yearOnly = await handle({
    method: 'POST',
    path: '/resident/table-a',
    headers: stuHeaders,
    bodyObj: { fid: 9, month: '2026-Y', period_kind: 'year', a1: 25, a2: 25, a3: 25, a4: 25 },
  });
  assert.strictEqual(yearOnly.statusCode, 200, jsonBody(yearOnly).error || '');
  const mismatched = await handle({
    method: 'POST',
    path: '/resident/table-a',
    headers: stuHeaders,
    bodyObj: { fid: 12, month: '2026-Q4', period_kind: 'month', a1: 10, a2: 10, a3: 10, a4: 10 },
  });
  assert.strictEqual(mismatched.statusCode, 400);

  const adminSync = jsonBody(await handle({
    method: 'GET',
    path: '/sync/state',
    headers: { 'X-Eval-Token': otherAdmin.token },
  }));
  const teacherAfter = jsonBody(await handle({ method: 'GET', path: '/sync/state', headers: tHeaders }));
  const adminRows = annualSummaryRows(adminSync.state);
  const teacherRows = annualSummaryRows(teacherAfter.state);
  assert.deepStrictEqual(teacherRows, adminRows);
  assert.strictEqual(adminRows.find((r) => r.id === 5).effA, 64);
  assert.strictEqual(adminRows.find((r) => r.id === 9).effA, 64);
  const maskedYear = teacherAfter.state.tableA.find((x) => x.fid === 9);
  assert.strictEqual(maskedYear.period_kind, 'year');
  assert.strictEqual(maskedYear.month, undefined);
  assert.strictEqual(maskedYear.comments, undefined);
  const quarterStillSeparate = adminSync.state.tableA.filter((x) => x.fid === 5 && tableAPeriodKind(x) === 'quarter');
  assert.strictEqual(quarterStillSeparate.length, 1);
  assert.ok(adminSync.state.tableA.filter((x) => x.fid === 5 && tableAPeriodKind(x) === 'month').length >= 3);

  assert.strictEqual(tableAPeriodKind({ month: '2026-12' }), 'month');
  assert.strictEqual(tableAPeriodKind({ month: '2026-Q4' }), 'quarter');
  assert.strictEqual(tableAPeriodKind({ month: '2026-Y' }), 'year');
  const legacyMix = createInitialState();
  legacyMix.tableA = [
    { fid: 5, valid: true, total: 80, month: '2026-12' },
    { fid: 5, valid: true, total: 80, month: '2026-11' },
    { fid: 5, valid: true, total: 80, month: '2026-10' },
    { fid: 5, valid: true, total: 4, month: '2026-Q4' },
    { fid: 9, valid: true, total: 100, month: '2026-Y', period_kind: 'year' },
  ];
  const legacyRows = annualSummaryRows(legacyMix);
  assert.strictEqual(legacyRows.find((r) => r.id === 5).effA, 61);
  assert.strictEqual(legacyRows.find((r) => r.id === 9).effA, 61);
  assert.strictEqual(legacyRows.find((r) => r.id === 9).dataInsuff, true);

  // 教管季评/年评写入 tableCPeriods，不改年度表B。月评仍写入 tableC。
  const periodAdmin = jsonBody(await handle({
    method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2000725', password: '88888888' },
  }));
  const pH = { 'X-Eval-Token': periodAdmin.token };
  const beforeTableC = JSON.stringify(periodAdmin.state.tableC);
  const quarterMgmt = await handle({
    method: 'POST', path: '/table-c/module', headers: pH,
    bodyObj: {
      fid: 11, module: 'ethics', period_kind: 'quarter', month: '2026-Q4',
      data: { ethics_deduct: 1, ethics_note: '季评表B不进年度' },
    },
  });
  assert.strictEqual(quarterMgmt.statusCode, 200, jsonBody(quarterMgmt).error || '');
  const quarterState = jsonBody(quarterMgmt).state;
  assert.strictEqual(quarterState.tableCPeriods['2026-Q4']['11'].ethics_note, '季评表B不进年度');
  assert.strictEqual(quarterState.tableCPeriods['2026-Q4']['11'].period_kind, 'quarter');
  assert.strictEqual(JSON.stringify(quarterState.tableC), beforeTableC);
  const monthMgmt = await handle({
    method: 'POST', path: '/table-c/module', headers: pH,
    bodyObj: {
      fid: 12, module: 'ethics', period_kind: 'month', month: '2026-12',
      data: { ethics_deduct: 0, ethics_note: '月评表B' },
    },
  });
  assert.strictEqual(monthMgmt.statusCode, 200, jsonBody(monthMgmt).error || '');
  assert.strictEqual(jsonBody(monthMgmt).state.tableC['12'].eval_month, '2026-12');
  assert.strictEqual(jsonBody(monthMgmt).state.tableC['12'].ethics_note, '月评表B');
  assert.strictEqual(jsonBody(monthMgmt).state.tableCPeriods['2026-Q4']['11'].ethics_note, '季评表B不进年度');
  const teacherAfterPeriod = jsonBody(await handle({
    method: 'GET', path: '/sync/state', headers: tHeaders,
  }));
  const maskedPeriod = teacherAfterPeriod.state.tableCPeriods['2026-Q4']['11'];
  assert.strictEqual(maskedPeriod.ethics_note, '已提交依据');
  assert.strictEqual(maskedPeriod.status, 'pending');
  assert.ok(!JSON.stringify(teacherAfterPeriod.state).includes('季评表B不进年度'));
  const adminAfterPeriod = jsonBody(await handle({
    method: 'GET', path: '/sync/state', headers: pH,
  }));
  assert.deepStrictEqual(annualSummaryRows(teacherAfterPeriod.state), annualSummaryRows(adminAfterPeriod.state));
  const mix = createInitialState();
  const faculty5 = mix.roster.find((r) => r.id === 5);
  const approvedBase = {
    ethics_deduct: 0, ethics_note: '依据原文不要下发', sched_status: '正常排课',
    n_skill: 2, n_round: 1, n_case: 1, n_lecture: 1, n_super: 0,
    research_score: 4, exam_deduct: 0, norm_deduct: 0,
    meeting_attend: '否', meeting_deduct: 0, super_raw: '12', super_note: '督导原文不要下发',
    veto: false, status: 'approved',
  };
  const monthTc = { ...approvedBase, ethics_deduct: 0 };
  const quarterTc = { ...approvedBase, ethics_deduct: 2, ethics_note: '季评依据原文不要下发' };
  const pendingYear = { ...approvedBase, ethics_deduct: 8, status: 'pending', ethics_note: '未通过依据不要下发' };
  mix.tableC = { 5: monthTc };
  mix.tableCPeriods = { '2026-Q4': { 5: quarterTc }, '2026-Y': { 5: pendingYear } };
  const monthTotal = computeTableC(faculty5, monthTc).total;
  const quarterTotal = computeTableC(faculty5, quarterTc).total;
  const mixedRows = annualSummaryRows(mix);
  assert.strictEqual(mixedRows.find((r) => r.id === 5).mgmtScore, +((monthTotal + quarterTotal) / 2).toFixed(1));
  const projectedMix = projectStateForActor(mix, faculty5);
  assert.strictEqual(projectedMix.tableCPeriods['2026-Q4']['5'].ethics_note, '季评依据原文不要下发');
  const otherTeacher = mix.roster.find((r) => r.id === 11);
  const projectedOther = projectStateForActor(mix, otherTeacher);
  assert.strictEqual(projectedOther.tableCPeriods['2026-Q4']['5'].ethics_note, '已提交依据');
  assert.ok(!JSON.stringify(projectedOther).includes('依据原文不要下发'));
  assert.ok(!JSON.stringify(projectedOther).includes('督导原文不要下发'));
  assert.ok(!JSON.stringify(projectedOther).includes('未通过依据不要下发'));
  assert.deepStrictEqual(annualSummaryRows(projectedOther), annualSummaryRows(mix));

  // Password change flow
  const pwChg = await handle({
    method: 'POST',
    path: '/auth/change-password',
    headers: tHeaders,
    bodyObj: { old_password: '88888888', new_password: 'NewPass2026!' },
  });
  assert.strictEqual(pwChg.statusCode, 200);
  const oldPwRetry = await handle({
    method: 'POST',
    path: '/auth/login',
    bodyObj: { emp_code: '2007112', password: '88888888' },
  });
  assert.strictEqual(oldPwRetry.statusCode, 401);
  const newPwLogin = await handle({
    method: 'POST',
    path: '/auth/login',
    bodyObj: { emp_code: '2007112', password: 'NewPass2026!' },
  });
  assert.strictEqual(newPwLogin.statusCode, 200);
  assert.strictEqual(jsonBody(newPwLogin).isDefaultPassword, false);

  // 5. Table B final review is only 李宇. 科教科、徐时好、其他教管 cannot finish it.
  const dirLogin = jsonBody(await handle({ method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2000725', password: '88888888' } }));
  const eduLogin = jsonBody(await handle({ method: 'POST', path: '/auth/login', bodyObj: { emp_code: 'EDU001', password: '88888888' } }));
  const xuLogin = jsonBody(await handle({ method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2006022', password: '88888888' } }));
  const hanLogin = jsonBody(await handle({ method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2003819', password: '88888888' } }));
  const dirH = { 'X-Eval-Token': dirLogin.token };
  assert.strictEqual(dirLogin.state.cloudScoped, 'admin');
  assert.strictEqual(dirLogin.state.roster.length, 16);
  assert.ok(dirLogin.state.roster.some((row) => row.emp_code === '2000725' && row.name === '李宇'));
  assert.ok(Object.prototype.hasOwnProperty.call(dirLogin.state, 'tableA'));
  assert.ok(Object.prototype.hasOwnProperty.call(dirLogin.state, 'tableC'));
  const eduH = { 'X-Eval-Token': eduLogin.token };
  const xuH = { 'X-Eval-Token': xuLogin.token };
  const hanH = { 'X-Eval-Token': hanLogin.token };

  const modSave = await handle({
    method: 'POST',
    path: '/table-c/module',
    headers: dirH,
    bodyObj: { fid: 3, module: 'ethics', ethics_deduct: 0, ethics_note: '师德规范无异常' },
  });
  assert.strictEqual(modSave.statusCode, 200);
  assert.strictEqual(jsonBody(modSave).state.tableC['3'].status, 'pending_cross_review');

  const xuOnWang = await handle({
    method: 'POST', path: '/table-c/review', headers: xuH,
    bodyObj: { fid: 3, decision: 'approved' },
  });
  assert.strictEqual(xuOnWang.statusCode, 403);
  const eduOnWang = await handle({
    method: 'POST', path: '/table-c/review', headers: eduH,
    bodyObj: { fid: 3, decision: 'approved' },
  });
  assert.strictEqual(eduOnWang.statusCode, 403);
  const hanOnWang = await handle({
    method: 'POST', path: '/table-c/review', headers: hanH,
    bodyObj: { fid: 3, decision: 'approved' },
  });
  assert.strictEqual(hanOnWang.statusCode, 403);
  const liOnWang = await handle({
    method: 'POST', path: '/table-c/review', headers: dirH,
    bodyObj: { fid: 3, decision: 'approved' },
  });
  assert.strictEqual(liOnWang.statusCode, 200);
  assert.strictEqual(jsonBody(liOnWang).status, 'approved');
  assert.strictEqual(jsonBody(liOnWang).state.tableC['3'].rev_base_code, '2000725');
  assert.strictEqual(jsonBody(liOnWang).state.tableC['3'].ethics_note, '师德规范无异常');

  const modEdit = await handle({
    method: 'POST',
    path: '/table-c/module',
    headers: dirH,
    bodyObj: { fid: 3, module: 'norm_exam', exam_deduct: 1, norm_deduct: 0, norm_note: '补充复核' },
  });
  assert.strictEqual(modEdit.statusCode, 200);
  const editedTc = jsonBody(modEdit).state.tableC['3'];
  assert.strictEqual(editedTc.status, 'pending_cross_review');
  assert.strictEqual(editedTc.rev_base_code, '');
  assert.strictEqual(editedTc.ethics_note, '师德规范无异常');

  const blockLi = await handle({
    method: 'POST',
    path: '/table-c/module',
    headers: eduH,
    bodyObj: { fid: 1, module: 'ethics', ethics_deduct: 0, ethics_note: '不能给李宇录入' },
  });
  assert.strictEqual(blockLi.statusCode, 403);
  const dirSelfRev = await handle({
    method: 'POST', path: '/table-c/review', headers: dirH,
    bodyObj: { fid: 1, decision: 'approved' },
  });
  assert.strictEqual(dirSelfRev.statusCode, 403);

  await handle({
    method: 'POST', path: '/table-c/module', headers: dirH,
    bodyObj: { fid: 2, module: 'norm_exam', exam_deduct: 0, norm_deduct: 0, norm_note: '徐时好被评' },
  });
  const xuSelf = await handle({
    method: 'POST', path: '/table-c/review', headers: xuH,
    bodyObj: { fid: 2, decision: 'approved' },
  });
  assert.strictEqual(xuSelf.statusCode, 403);
  const eduOnXu = await handle({
    method: 'POST', path: '/table-c/review', headers: eduH,
    bodyObj: { fid: 2, decision: 'approved' },
  });
  assert.strictEqual(eduOnXu.statusCode, 403);
  const liOnXu = await handle({
    method: 'POST', path: '/table-c/review', headers: dirH,
    bodyObj: { fid: 2, decision: 'approved' },
  });
  assert.strictEqual(liOnXu.statusCode, 200);
  assert.strictEqual(jsonBody(liOnXu).status, 'approved');
  assert.strictEqual(jsonBody(liOnXu).state.tableC['2'].rev_base_code, '2000725');

  await handle({
    method: 'POST', path: '/table-c/module', headers: xuH,
    bodyObj: { fid: 8, module: 'ethics', ethics_deduct: 0, ethics_note: '韩晓东被评' },
  });
  const hanSelf = await handle({
    method: 'POST', path: '/table-c/review', headers: hanH,
    bodyObj: { fid: 8, decision: 'approved' },
  });
  assert.strictEqual(hanSelf.statusCode, 403);
  const xuOnHan = await handle({
    method: 'POST', path: '/table-c/review', headers: xuH,
    bodyObj: { fid: 8, decision: 'approved' },
  });
  assert.strictEqual(xuOnHan.statusCode, 403);
  const eduOnHan = await handle({
    method: 'POST', path: '/table-c/review', headers: eduH,
    bodyObj: { fid: 8, decision: 'approved' },
  });
  assert.strictEqual(eduOnHan.statusCode, 403);
  const liOnHan = await handle({
    method: 'POST', path: '/table-c/review', headers: dirH,
    bodyObj: { fid: 8, decision: 'approved' },
  });
  assert.strictEqual(liOnHan.statusCode, 200);
  assert.strictEqual(jsonBody(liOnHan).status, 'approved');

  await handle({
    method: 'POST', path: '/table-c/module', headers: dirH,
    bodyObj: { fid: 5, module: 'ethics', ethics_deduct: 0, ethics_note: '普通带教依据' },
  });
  const xuOnOrdinary = await handle({
    method: 'POST', path: '/table-c/review', headers: xuH,
    bodyObj: { fid: 5, decision: 'approved' },
  });
  assert.strictEqual(xuOnOrdinary.statusCode, 403);
  const hanOnOrdinary = await handle({
    method: 'POST', path: '/table-c/review', headers: hanH,
    bodyObj: { fid: 5, decision: 'approved' },
  });
  assert.strictEqual(hanOnOrdinary.statusCode, 403);
  const eduOnOrdinary = await handle({
    method: 'POST', path: '/table-c/review', headers: eduH,
    bodyObj: { fid: 5, decision: 'approved' },
  });
  assert.strictEqual(eduOnOrdinary.statusCode, 403);
  const liOnOrdinary = await handle({
    method: 'POST', path: '/table-c/review', headers: dirH,
    bodyObj: { fid: 5, decision: 'approved' },
  });
  assert.strictEqual(liOnOrdinary.statusCode, 200);
  assert.strictEqual(jsonBody(liOnOrdinary).status, 'approved');
  assert.strictEqual(jsonBody(liOnOrdinary).state.tableC['5'].rev_base_code, '2000725');
  assert.strictEqual(jsonBody(liOnOrdinary).state.tableC['5'].ethics_note, '普通带教依据');

  const signRoster = createInitialRosterAndPasswords().roster;
  const byCode = (code) => signRoster.find((r) => r.emp_code === code);
  assert.strictEqual(designatedBaseSideCode(byCode('2006022')), '2000725');
  assert.strictEqual(designatedBaseSideCode(byCode('2003819')), '2000725');
  assert.strictEqual(designatedBaseSideCode(byCode('2004868')), '2000725');
  assert.strictEqual(designatedBaseSideCode(byCode('2000725')), '');
  assert.strictEqual(designatedBaseSideCode(byCode('2007112')), '2000725');
  assert.strictEqual(canFinalReviewEvaluatee(byCode('2006022'), byCode('2007112')), false);
  assert.strictEqual(canFinalReviewEvaluatee(byCode('2000725'), byCode('2007112')), true);
  assert.strictEqual(canFinalReviewEvaluatee(EDU_ACTOR, byCode('2000725')), false);
  assert.strictEqual(canFinalReviewEvaluatee(EDU_ACTOR, byCode('2007112')), false);
  assert.strictEqual(canFinalReviewEvaluatee(byCode('2003819'), byCode('2004868')), false);
  const wangjing = byCode('2004868');
  const liSigned = reconcileTableCSignatures(wangjing, {
    status: 'approved', rev_base_code: '2000725', rev_edu_code: 'EDU001', ethics_deduct: 1,
  });
  assert.strictEqual(liSigned.rev_base_code, '2000725');
  assert.strictEqual(liSigned.status, 'approved');
  assert.strictEqual(liSigned.ethics_deduct, 1);
  const kept = reconcileTableCSignatures(wangjing, {
    status: 'approved', rev_base_code: '2006022', rev_edu_code: 'EDU001', ethics_deduct: 2,
  });
  assert.strictEqual(kept.status, 'approved');
  assert.strictEqual(kept.ethics_deduct, 2);
  assert.strictEqual(kept.rev_edu_code, 'EDU001');
  const ordinaryHan = reconcileTableCSignatures(byCode('2007112'), {
    status: 'approved', rev_base_code: '2003819', reviewedByCode: '2003819', ethics_deduct: 3,
  });
  assert.strictEqual(ordinaryHan.status, 'pending');
  assert.strictEqual(ordinaryHan.ethics_deduct, 3);
  const ordinaryLi = reconcileTableCSignatures(byCode('2007112'), {
    status: 'approved', rev_base_code: '2000725', ethics_deduct: 4,
  });
  assert.strictEqual(ordinaryLi.status, 'approved');
  assert.strictEqual(ordinaryLi.ethics_deduct, 4);
  const directorHistorical = reconcileTableCSignatures(byCode('2000725'), {
    status: 'approved', rev_edu_code: 'EDU001', ethics_deduct: 0, research_score: 9,
  });
  assert.strictEqual(directorHistorical.status, 'approved');
  assert.strictEqual(directorHistorical.research_score, 9);
  const demo = buildDemoSeedData(signRoster);
  assert.strictEqual(demo.tableC['1'], undefined);
  assert.ok(demo.tableA.every((row) => row.fid !== 1));
  assert.ok(demo.tableB.every((row) => row.fid !== 1));
  assert.ok(demo.tableB.some((row) => row.evalId === 1 && row.fid !== 1));
  const purgeFixture = {
    roster: signRoster,
    tableA: [{ fid: 1, emp_code: '2000725', total: 95 }, { fid: 2, emp_code: '2006022', total: 90 }],
    tableB: [
      { fid: 1, emp_code: '2000725', type: 'self', evalId: 1, total: 93 },
      { fid: 2, emp_code: '2006022', type: 'peer', evalId: 1, total: 94 },
    ],
    tableC: {
      1: { emp_code: '2000725', status: 'approved', research_score: 9, rev_edu_code: 'EDU001' },
      2: { emp_code: '2006022', status: 'approved', research_score: 8, rev_base_code: '2000725' },
    },
    tableCPeriods: { '2026-Q4': { 1: { emp_code: '2000725', status: 'pending' }, 5: { emp_code: '2007112', status: 'pending' } } },
  };
  const purged = purgeLiYuEvaluateeRecords(purgeFixture);
  assert.strictEqual(purged.tableA, 1);
  assert.strictEqual(purged.tableC, 1);
  assert.strictEqual(purged.tableCPeriods, 1);
  assert.strictEqual(purgeFixture.tableA.length, 1);
  assert.strictEqual(purgeFixture.tableA[0].fid, 2);
  assert.strictEqual(purgeFixture.tableB.length, 1);
  assert.strictEqual(purgeFixture.tableB[0].evalId, 1);
  assert.strictEqual(purgeFixture.tableC['2'].rev_base_code, '2000725');
  assert.strictEqual(purgeFixture.tableC['2'].research_score, 8);
  assert.strictEqual(purgeFixture.tableC['1'], undefined);
  assert.ok(purgeFixture.roster.some((row) => row.emp_code === '2000725'));

  // Empty tableC must be a field remove. A bare {} is dropped by CloudBase merge and would keep stored scores.
  const removeSentinel = { __op: 'remove' };
  const clearPayload = cloudBaseUpdatePayload(
    { _id: 'main_state_v8', tableA: [], tableB: [], tableC: {}, version: 2 },
    () => removeSentinel,
  );
  assert.strictEqual(clearPayload.tableC, removeSentinel);
  assert.deepStrictEqual(clearPayload.tableA, []);
  assert.ok(!Object.prototype.hasOwnProperty.call(clearPayload, '_id'));
  const keptPayload = cloudBaseUpdatePayload(
    { _id: 'main_state_v8', tableC: { 2: { rev_base_code: '2000725' } } },
    () => removeSentinel,
  );
  assert.strictEqual(keptPayload.tableC['2'].rev_base_code, '2000725');
  function simulateCloudBaseMerge(existing, update) {
    const out = { ...existing };
    Object.entries(update).forEach(([key, value]) => {
      if (value && value.__op === 'remove') {
        delete out[key];
        return;
      }
      if (isEmptyPlainObject(value)) return;
      out[key] = value;
    });
    return out;
  }
  const stored = { tableA: [{ id: 1 }], tableC: { 8: { status: 'approved', ethics_deduct: 0 } } };
  assert.deepStrictEqual(simulateCloudBaseMerge(stored, { tableA: [], tableC: {} }).tableC, stored.tableC);
  const removed = simulateCloudBaseMerge(stored, clearPayload);
  assert.strictEqual(removed.tableC, undefined);
  assert.deepStrictEqual(removed.tableA, []);

  const clearStore = createLocalStore(null);
  const clearHandle = createHandler(clearStore);
  const clearLogin = jsonBody(await clearHandle({
    method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2000725', password: '88888888' },
  }));
  const clearH = { 'X-Eval-Token': clearLogin.token };
  const seeded = await clearHandle({
    method: 'POST', path: '/table-c/module', headers: clearH,
    bodyObj: { fid: 3, module: 'ethics', ethics_deduct: 1, ethics_note: '待清除' },
  });
  assert.strictEqual(seeded.statusCode, 200);
  assert.ok(jsonBody(seeded).state.tableC['3']);
  const cleared = await clearHandle({
    method: 'POST', path: '/admin/clear-data', headers: clearH, bodyObj: {},
  });
  assert.strictEqual(cleared.statusCode, 200);
  assert.deepStrictEqual(jsonBody(cleared).state.tableC, {});
  assert.deepStrictEqual(jsonBody(cleared).state.tableA, []);

  // 5b. Swapped Table C owners + integer supervision points
  // Frontend getModuleForActor resolves the module whose ownerId matches the actor.
  function getModuleForActor(actor) {
    if (!actor) return 'ethics';
    const found = TABLE_C_MODULES.find((m) => m.ownerId === actor.id);
    return found ? found.key : 'ethics';
  }
  const roster = createInitialRosterAndPasswords().roster;
  const linLi = roster.find((r) => r.emp_code === '2010384');
  const liLi = roster.find((r) => r.emp_code === '2004820');
  assert.strictEqual(linLi.id, 4);
  assert.strictEqual(linLi.name, '林立');
  assert.strictEqual(liLi.id, 6);
  assert.strictEqual(liLi.name, '李力');
  assert.strictEqual(getModuleForActor(linLi), 'supervision');
  assert.strictEqual(getModuleForActor(liLi), 'meeting');
  assert.strictEqual(TABLE_C_MODULES.find((m) => m.key === 'meeting').ownerId, 6);
  assert.strictEqual(TABLE_C_MODULES.find((m) => m.key === 'supervision').ownerId, 4);

  const pagesHtml = fs.readFileSync(path.join(__dirname, '../../../docs/index.html'), 'utf8');
  assert.match(pagesHtml, /function getModuleForActor\(actor\)/);
  assert.match(pagesHtml, /key: 'meeting', ownerId: 6/);
  assert.match(pagesHtml, /key: 'supervision', ownerId: 4/);
  assert.match(pagesHtml, /'admin-entry-month'/);
  assert.match(pagesHtml, /'admin-entry-quarter'/);
  assert.match(pagesHtml, /'admin-entry-year'/);
  assert.match(pagesHtml, /function chooseAdminEntry\(kind\)/);
  assert.match(pagesHtml, /'entry-month'/);
  assert.match(pagesHtml, /'entry-quarter'/);
  assert.match(pagesHtml, /'entry-year'/);
  assert.match(pagesHtml, /function chooseResidentEntry\(kind\)/);
  assert.doesNotMatch(pagesHtml, /请选择评价入口/);
  assert.match(pagesHtml, /请选择教管评价入口/);
  assert.match(pagesHtml, /id="resident-entries"/);
  assert.doesNotMatch(pagesHtml, /尚未评价：/);
  assert.match(pagesHtml, /已评 <strong>\$\{prog\.done\}<\/strong> 位，还剩 <strong>\$\{prog\.missing\.length\}<\/strong> 位/);
  assert.match(pagesHtml, /prog \? prog\.missing : active/);
  assert.match(pagesHtml, /function countsInAnnualTableA\(x\)/);
  assert.match(pagesHtml, /按份平均/);
  assert.doesNotMatch(pagesHtml, /不计入年度加权/);
  assert.doesNotMatch(pagesHtml, /年度加权只统计月评/);
  assert.match(pagesHtml, /可查看全科年度汇总、排名、等级与加权总分，以及本人个人评价与PDCA(改进建议)?。/);
  assert.match(pagesHtml, /const DEFAULT_CLOUD_API_URL = 'https:\/\/aeval-sandbox-d8gr5dtlt7c5caffa-1554507969\.ap-shanghai\.app\.tcloudbase\.com\/aeval-api';/);
  assert.match(pagesHtml, /function defaultCloudUrlForLocation\(loc\)/);
  assert.match(pagesHtml, /规培医生、带教师资与教管共用此登录/);
  assert.match(pagesHtml, /2026-12-24T16:00:00\.000Z/);
  assert.match(pagesHtml, /2026-12-13T16:00:00\.000Z/);
  assert.match(pagesHtml, /function mgmtSubmissionsOpen/);
  assert.match(pagesHtml, /教管评价尚未开放。开始时间为北京时间 2026-12-14 00:00/);
  assert.match(pagesHtml, /minRated15 === null\) \? 9 : Math\.max\(0, Math\.min\(9, minRated15 - 1\)\)/);
  assert.match(pagesHtml, /教学查房/);
  assert.match(pagesHtml, /病例讨论/);
  assert.doesNotMatch(pagesHtml, /与安心/);
  assert.doesNotMatch(pagesHtml, /缺督导/);
  assert.doesNotMatch(pagesHtml, /不能评价、录入或复核/);
  assert.doesNotMatch(pagesHtml, /工号登录/);
  assert.match(pagesHtml, /function designatedBaseSideCode\(tgt\)/);
  assert.match(pagesHtml, /function canFinalReviewEvaluatee\(actor, tgt\)/);
  assert.match(pagesHtml, /由基地主任李宇\(2000725\)复核签字后生效/);
  assert.doesNotMatch(pagesHtml, /当前复核要求/);
  assert.doesNotMatch(pagesHtml, /须科教科/);
  assert.doesNotMatch(pagesHtml, /待科教科复核/);
  assert.doesNotMatch(pagesHtml, /\['2000725', '2003819'\]/);
  const webEval = fs.readFileSync(path.join(__dirname, '../../../web/js/views_eval.js'), 'utf8');
  assert.match(webEval, /function canFinalReviewRow\(actor, row\)/);
  assert.doesNotMatch(webEval, /2003819', 'EDU001'/);
  const plain = { is_teaching_group: false };
  const c5Of = (raw) => computeTableC(plain, { super_raw: raw, ethics_deduct: 0, sched_status: '正常排课', research_score: 0 }).c5;
  assert.strictEqual(c5Of('93'), 14);
  assert.strictEqual(c5Of('100'), 15);
  assert.strictEqual(c5Of('0'), 0);
  assert.strictEqual(c5Of('未评分'), 9);
  assert.strictEqual(c5Of('未抽检'), 9);
  assert.strictEqual(c5Of(''), 9);
  assert.strictEqual(c5Of('13.5'), 14);
  assert.strictEqual(c5Of('15'), 15);
  assert.strictEqual(Number.isInteger(c5Of('93')), true);
  assert.strictEqual(c5Of('90'), 14);

  const linLogin = jsonBody(await handle({ method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2010384', password: '88888888' } }));
  const liLogin = jsonBody(await handle({ method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2004820', password: '88888888' } }));
  const linH = { 'X-Eval-Token': linLogin.token };
  const liH = { 'X-Eval-Token': liLogin.token };
  const linSuper = await handle({
    method: 'POST', path: '/table-c/module', headers: linH,
    bodyObj: { fid: 5, module: 'supervision', super_raw: '93', super_note: '百分制整数折算' },
  });
  assert.strictEqual(linSuper.statusCode, 200);
  assert.strictEqual(jsonBody(linSuper).state.tableC['5'].super_raw, '93');
  assert.strictEqual(computeTableC({ is_teaching_group: false }, jsonBody(linSuper).state.tableC['5']).c5, 14);
  const linMeeting = await handle({
    method: 'POST', path: '/table-c/module', headers: linH,
    bodyObj: { fid: 5, module: 'meeting', meeting_attend: '否', meeting_deduct: 0 },
  });
  assert.strictEqual(linMeeting.statusCode, 403);
  const liMeeting = await handle({
    method: 'POST', path: '/table-c/module', headers: liH,
    bodyObj: { fid: 5, module: 'meeting', meeting_attend: '否', meeting_deduct: 0, meeting_note: '会议模块' },
  });
  assert.strictEqual(liMeeting.statusCode, 200);
  const liSuper = await handle({
    method: 'POST', path: '/table-c/module', headers: liH,
    bodyObj: { fid: 5, module: 'supervision', super_raw: '100' },
  });
  assert.strictEqual(liSuper.statusCode, 403);

  // 6. Real HTTP server + SCF exports.main check
  process.env.AEVAL_STORAGE = 'memory';
  const srvRes = createServer({ store });
  await new Promise((resolve) => srvRes.listen(0, '127.0.0.1', resolve));
  const addr = srvRes.address();
  try {
    const resp = await fetch(`http://127.0.0.1:${addr.port}/?action=health`);
    assert.strictEqual(resp.status, 200);
    const body = await resp.json();
    assert.strictEqual(body.ok, true);
    assert.strictEqual(body.tableACount, 6);

    const formResp = await fetch(`http://127.0.0.1:${addr.port}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `action=health&payload=${encodeURIComponent('{}')}`,
    });
    assert.strictEqual(formResp.status, 200);
    const formJson = await formResp.json();
    assert.strictEqual(formJson.ok, true);
    assert.strictEqual(formJson.service, 'aeval-api');

    const optHttp = await fetch(`http://127.0.0.1:${addr.port}/`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://lyhgxlbl-netizen.github.io',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    assert.strictEqual(optHttp.status, 204);
    assert.strictEqual(optHttp.headers.get('access-control-allow-origin'), '*');
    assert.strictEqual(optHttp.headers.get('access-control-max-age'), '86400');
    assert.match(optHttp.headers.get('access-control-allow-methods') || '', /OPTIONS/);
    assert.strictEqual(await optHttp.text(), '');
    const optTcb = await fetch(`http://127.0.0.1:${addr.port}/`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://cloud1-demo.tcloudbaseapp.com',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    assert.strictEqual(optTcb.status, 204);
    assert.strictEqual(optTcb.headers.get('access-control-allow-origin'), null);
    assert.strictEqual(optTcb.headers.get('access-control-max-age'), null);
  } finally {
    srvRes.close();
  }

  const scfEventResp = await main({
    httpMethod: 'GET',
    path: '/health',
    queryStringParameters: { action: 'health' },
    headers: {},
  });
  assert.strictEqual(scfEventResp.statusCode, 200);

  // HTTP 访问：GET + query action=health，path 被折成 /
  const getQueryHealth = await main({
    httpMethod: 'GET',
    path: '/',
    queryStringParameters: { action: 'health' },
    headers: { host: 'aeval.example' },
  });
  assert.strictEqual(getQueryHealth.statusCode, 200);
  assert.strictEqual(jsonBody(getQueryHealth).ok, true);
  assert.strictEqual(jsonBody(getQueryHealth).service, 'aeval-api');

  // query 只出现在 multiValueQueryStringParameters，且 path 不是健康检查路由
  const multiValueHealth = await main({
    httpMethod: 'GET',
    path: '/gateway-collapsed',
    queryStringParameters: null,
    multiValueQueryStringParameters: { action: ['health'] },
    headers: {},
  });
  assert.strictEqual(multiValueHealth.statusCode, 200);
  assert.strictEqual(jsonBody(multiValueHealth).ok, true);

  // 缺 httpMethod 时不得把 query/path 清成空 POST（否则会 404「未识别接口动作: /」）
  const preservedQuery = await main({
    path: '/',
    queryStringParameters: { action: 'public_roster' },
    headers: { host: 'aeval.example' },
    requestContext: { requestId: 'req-synthetic', path: '/' },
  });
  assert.strictEqual(preservedQuery.statusCode, 200, jsonBody(preservedQuery).error || '');
  assert.strictEqual(jsonBody(preservedQuery).roster.length, 16);
  assert.notStrictEqual(jsonBody(preservedQuery).error, '未识别接口动作: /');

  const preservedPath = await main({ path: '/health', headers: {} });
  assert.strictEqual(preservedPath.statusCode, 200);
  assert.strictEqual(jsonBody(preservedPath).service, 'aeval-api');

  // API 网关把 query 放在 queryString 对象，method 只放在 requestContext.httpMethod
  const queryStringObject = await main({
    path: '/',
    queryStringParameters: null,
    queryString: { action: 'public_roster' },
    requestContext: { httpMethod: 'GET', path: '/' },
    headers: {},
  });
  assert.strictEqual(queryStringObject.statusCode, 200);
  assert.strictEqual(jsonBody(queryStringObject).roster.length, 16);

  // 函数 URL：rawQueryString，且 queryStringParameters 为空
  const rawQuery = await main({
    rawPath: '/',
    rawQueryString: 'action=public_roster',
    queryStringParameters: null,
    requestContext: { http: { method: 'GET', path: '/' } },
    headers: {},
  });
  assert.strictEqual(rawQuery.statusCode, 200);
  assert.strictEqual(jsonBody(rawQuery).roster.length, 16);

  // 动作在 body / 事件字段里，path 仍是 /
  const bodyAction = await main({
    path: '/',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'health' }),
    isBase64Encoded: false,
  });
  assert.strictEqual(bodyAction.statusCode, 200);
  assert.strictEqual(jsonBody(bodyAction).ok, true);

  const origin = 'https://lyhgxlbl-netizen.github.io';
  const jsonHealth = await main({
    httpMethod: 'POST',
    path: '/',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'health', payload: {} }),
    isBase64Encoded: false,
  });
  assert.strictEqual(jsonHealth.statusCode, 200, jsonBody(jsonHealth).error || '');
  assert.strictEqual(jsonBody(jsonHealth).ok, true);
  assert.strictEqual(jsonBody(jsonHealth).service, 'aeval-api');

  // 页面改为 urlencoded 简单请求。原始表单正文和「网关已解析成对象、payload 仍是字符串」都要能取到 action/payload/token。
  for (const body of [
    'action=health',
    `action=health&payload=${encodeURIComponent('{}')}`,
    'action=public_roster',
  ]) {
    const formRes = await main({
      httpMethod: 'POST',
      path: '/',
      headers: { 'content-type': 'application/x-www-form-urlencoded', Origin: origin },
      body,
      isBase64Encoded: false,
    });
    assert.strictEqual(formRes.statusCode, 200, `${body} ${jsonBody(formRes).error || ''}`);
    assert.strictEqual(jsonBody(formRes).ok, true);
  }

  const loginForm = `action=auth_login&payload=${encodeURIComponent(JSON.stringify({ emp_code: '2007112', password: '88888888' }))}`;
  const loginFormRes = await main({
    httpMethod: 'POST',
    path: '/',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: loginForm,
    isBase64Encoded: false,
  });
  assert.strictEqual(loginFormRes.statusCode, 200, jsonBody(loginFormRes).error || '');
  assert.strictEqual(jsonBody(loginFormRes).actor.id, 5);
  const issuedTok = jsonBody(loginFormRes).token;
  const syncForm = `action=sync_state&payload=${encodeURIComponent('{}')}&token=${encodeURIComponent(issuedTok)}`;
  const syncFormRes = await main({
    httpMethod: 'POST',
    path: '/',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: syncForm,
    isBase64Encoded: false,
  });
  assert.strictEqual(syncFormRes.statusCode, 200, jsonBody(syncFormRes).error || '');
  assert.strictEqual(jsonBody(syncFormRes).actor.id, 5);

  const gatewayObject = await main({
    httpMethod: 'POST',
    path: '/',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: {
      action: 'auth_login',
      payload: JSON.stringify({ emp_code: '2007112', password: '88888888' }),
      token: 'ignored-by-login',
    },
    isBase64Encoded: false,
  });
  assert.strictEqual(gatewayObject.statusCode, 200, jsonBody(gatewayObject).error || '');
  assert.strictEqual(jsonBody(gatewayObject).actor.id, 5);

  // 浏览器 OPTIONS。状态必须是 204，不能是带 CORS 头的 404。
  assertCorsPreflight(await main({
    httpMethod: 'OPTIONS',
    path: '/',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type',
    },
    body: '',
    isBase64Encoded: false,
  }), 'explicit OPTIONS', '*');

  // 缺 httpMethod，但带预检头。旧逻辑会收成空 POST 并 404「未识别接口动作: /」。
  assertCorsPreflight(await main({
    path: '/',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type',
    },
    body: '{}',
    isBase64Encoded: false,
  }), 'missing httpMethod + Access-Control-Request-Method', '*');

  // 只有预检头，没有 path / httpMethod / body：不能走 callFunction 空 POST。
  assertCorsPreflight(await main({
    headers: {
      origin,
      'access-control-request-method': 'POST',
    },
  }), 'header-only preflight', '*');

  // method 写在 requestContext.httpMethod，顶层 httpMethod 缺失。
  assertCorsPreflight(await main({
    path: '/',
    requestContext: { httpMethod: 'OPTIONS', path: '/' },
    headers: { Origin: origin },
  }), 'requestContext.httpMethod OPTIONS', '*');

  // 预检头优先于 body 里的 action，即使网关把 method 标成 POST。
  assertCorsPreflight(await main({
    httpMethod: 'POST',
    path: '/',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      'Access-Control-Request-Method': 'POST',
    },
    body: JSON.stringify({ action: 'health', payload: {} }),
    isBase64Encoded: false,
  }), 'POST preflight must not route health', '*');

  assertCorsPreflight(await main({
    path: '/',
    multiValueHeaders: {
      origin: [origin],
      'access-control-request-method': ['POST'],
    },
  }), 'multiValueHeaders preflight', '*');

  const eventAction = await main({
    path: '/',
    headers: { host: 'aeval.example' },
    action: 'public_roster',
  });
  assert.strictEqual(eventAction.statusCode, 200);
  assert.strictEqual(jsonBody(eventAction).roster.length, 16);

  // 真正的 callFunction 入参没有 HTTP 字段，仍按 POST + body 处理
  const directCall = await main({
    action: 'auth_login',
    payload: { emp_code: '2007112', password: '88888888' },
  });
  assert.strictEqual(directCall.statusCode, 200);
  assert.strictEqual(jsonBody(directCall).actor.id, 5);

  // 页面必须发 urlencoded 简单请求，不能带自定义头，否则手机会先 OPTIONS 并被网关 404。
  assert.match(pagesHtml, /method = 'POST'/);
  assert.match(pagesHtml, /'Content-Type': 'application\/x-www-form-urlencoded'/);
  assert.match(
    pagesHtml,
    /action=\$\{encodeURIComponent\(action\)\}&payload=\$\{encodeURIComponent\(JSON\.stringify\(payload \|\| \{\}\)\)\}/,
  );
  assert.match(pagesHtml, /&token=\$\{encodeURIComponent\(tok\)\}/);
  assert.doesNotMatch(pagesHtml, /['"]X-Eval-Token['"]/);
  assert.doesNotMatch(pagesHtml, /text\/plain/);
  assert.doesNotMatch(pagesHtml, /headers\['Content-Type'\] = 'application\/json'/);

  // AEVAL_SECRET_* 是可写别名；TCB_SECRET_* 保留名留空时不得挡住它。值均为合成串。
  const aevalSecrets = resolveCloudBaseInitOptions({
    SCF_NAMESPACE: 'ns-synthetic',
    TCB_SECRET_ID: '',
    TCB_SECRET_KEY: '',
    AEVAL_SECRET_ID: ' SID_SYNTHETIC ',
    AEVAL_SECRET_KEY: ' SKEY_SYNTHETIC ',
  });
  assert.strictEqual(aevalSecrets.env, 'ns-synthetic');
  assert.strictEqual(aevalSecrets.secretId, 'SID_SYNTHETIC');
  assert.strictEqual(aevalSecrets.secretKey, 'SKEY_SYNTHETIC');
  assert.strictEqual(aevalSecrets.accessKey, undefined);

  const apiKeyWins = resolveCloudBaseInitOptions({
    TCB_ENV_ID: 'env-synthetic',
    CLOUDBASE_APIKEY: 'apikey-synthetic',
    AEVAL_SECRET_ID: 'SID_SYNTHETIC',
    AEVAL_SECRET_KEY: 'SKEY_SYNTHETIC',
  });
  assert.strictEqual(apiKeyWins.accessKey, 'apikey-synthetic');
  assert.strictEqual(apiKeyWins.secretId, undefined);

  const tencentCloudWins = resolveCloudBaseInitOptions({
    TCB_ENV: 'env-synthetic',
    TENCENTCLOUD_SECRETID: 'tc-sid-synthetic',
    TENCENTCLOUD_SECRETKEY: 'tc-skey-synthetic',
    TENCENTCLOUD_SESSIONTOKEN: 'tc-token-synthetic',
    AEVAL_SECRET_ID: 'SID_SYNTHETIC',
    AEVAL_SECRET_KEY: 'SKEY_SYNTHETIC',
  });
  assert.strictEqual(tencentCloudWins.secretId, 'tc-sid-synthetic');
  assert.strictEqual(tencentCloudWins.secretKey, 'tc-skey-synthetic');
  assert.strictEqual(tencentCloudWins.sessionToken, 'tc-token-synthetic');

  const tcbPairWins = resolveCloudBaseInitOptions({
    TCB_ENV_ID: 'env-synthetic',
    TCB_SECRET_ID: 'tcb-sid-synthetic',
    TCB_SECRET_KEY: 'tcb-skey-synthetic',
    AEVAL_SECRET_ID: 'SID_SYNTHETIC',
    AEVAL_SECRET_KEY: 'SKEY_SYNTHETIC',
  });
  assert.strictEqual(tcbPairWins.secretId, 'tcb-sid-synthetic');
  assert.strictEqual(tcbPairWins.secretKey, 'tcb-skey-synthetic');

  // Ordinary teachers already receive the summary numbers the annual rank uses.
  // Do not widen that payload with names, anon codes, or unmasked comments.
  const rankState = createInitialState();
  rankState.students = [{ id: 901, emp_code: 'SYN99001', name: '合成学员甲', anon_code: 'AN-SYNTH-01' }];
  const ta = (fid, total, comment) => ({
    id: rankState.tableA.length + 1,
    fid,
    emp_code: rankState.roster.find((f) => f.id === fid).emp_code,
    rater_code: `AN-SYN-${fid}-${rankState.tableA.length + 1}`,
    month: '2026-12',
    a1: 20, a2: 20, a3: 20, a4: total - 60,
    total,
    valid: true,
    comments: comment,
  });
  [90, 92, 88].forEach((total) => rankState.tableA.push(ta(1, total, '他人评语不要下发')));
  [80, 82, 84].forEach((total) => rankState.tableA.push(ta(5, total, '本人评语满三份可见')));
  [70, 72, 74].forEach((total) => rankState.tableA.push(ta(11, total, '他人评语不要下发')));
  rankState.tableA.push(ta(9, 60, '单份评语不要下发'));
  [95, 96, 94].forEach((total) => rankState.tableA.push(ta(15, total, '他人评语不要下发')));
  [86, 86, 86].forEach((total) => rankState.tableA.push(ta(16, total, '他人评语不要下发')));
  [78, 78, 78].forEach((total) => rankState.tableA.push(ta(3, total, '待复核评语不要下发')));
  rankState.tableB.push({ id: 1, fid: 4, emp_code: '2010384', type: 'self', evalId: 4, total: 88, b1: 22 });
  const approved = (extra) => ({
    ethics_deduct: 0,
    ethics_note: '合成依据原文',
    sched_status: '正常排课',
    n_skill: 2, n_round: 1, n_case: 1, n_lecture: 1, n_super: 1,
    research_score: 6,
    act_note: '',
    exam_deduct: 1,
    norm_deduct: 1,
    norm_note: '',
    meeting_attend: '否',
    meeting_deduct: 0,
    meeting_note: '',
    super_raw: '12',
    super_note: '督导原文',
    veto: false,
    status: 'approved',
    ...extra,
  });
  rankState.tableC = {
    1: approved({ meeting_attend: '是', meeting_deduct: 1, n_skill: 4, research_score: 10, super_raw: '80' }),
    2: approved({ veto: true, ethics_note: '否决依据原文' }),
    3: approved({ status: 'pending_cross_review', ethics_note: '未通过依据原文' }),
    5: approved({ ethics_note: '本人依据原文', super_note: '本人督导原文' }),
    6: approved({ sched_status: '客观未排课', super_raw: '未评分', ethics_note: '' , super_note: '' }),
    9: approved({ n_skill: 1, research_score: 2, exam_deduct: 4 }),
    11: approved({ n_skill: 1, research_score: 1, exam_deduct: 6, norm_deduct: 4 }),
    15: approved({ n_skill: 3, research_score: 8 }),
    16: approved({ n_skill: 3, research_score: 8 }),
  };
  const viewer = rankState.roster.find((f) => f.emp_code === '2007112');
  const projected = projectStateForActor(rankState, viewer);
  assert.strictEqual(projected.cloudScoped, 'teacher');
  assert.strictEqual(projected.students, undefined);
  assert.strictEqual(projected.passwordHashes, undefined);
  assert.deepStrictEqual(annualSummaryRows(projected), annualSummaryRows(rankState));
  const projectedJson = JSON.stringify(projected);
  assert.ok(!projectedJson.includes('合成学员甲'));
  assert.ok(!projectedJson.includes('AN-SYNTH-01'));
  assert.ok(!projectedJson.includes('SYN99001'));
  assert.ok(!projectedJson.includes('他人评语不要下发'));
  assert.ok(!projectedJson.includes('单份评语不要下发'));
  assert.ok(!projectedJson.includes('合成依据原文'));
  assert.ok(!projectedJson.includes('否决依据原文'));
  assert.ok(projectedJson.includes('本人评语满三份可见'));
  assert.ok(projectedJson.includes('本人依据原文'));
  projected.tableA.filter((x) => x.fid !== viewer.id).forEach((x) => {
    assert.strictEqual(x.comments, undefined);
    assert.strictEqual(x.rater_code, undefined);
    assert.strictEqual(x.a1, undefined);
    assert.strictEqual(typeof x.total, 'number');
    assert.strictEqual(x.valid, true);
  });
  projected.tableA.filter((x) => x.fid === viewer.id).forEach((x) => {
    assert.strictEqual(x.rater_code, 'ANON');
  });
  assert.strictEqual(projected.tableC['1'].ethics_note, '已提交依据');
  assert.strictEqual(projected.tableC['6'].ethics_note, '');
  assert.strictEqual(projected.tableC['5'].ethics_note, '本人依据原文');

  // v3.2 supervision scoring. Two-argument computeTableC stays on the old path.
  const plainTeacher = { id: 5, is_teaching_group: false };
  assert.strictEqual(computeTableC(plainTeacher, { super_raw: '未评分', ethics_deduct: 0, sched_status: '正常排课', research_score: 0 }).c5, 9);
  assert.strictEqual(computeTableC(plainTeacher, {
    super_raw: '80',
    super_forms: { '2026-12': { rounds: { total: 60 }, caseDisc: { total: 40 } } },
    ethics_deduct: 0, sched_status: '正常排课', research_score: 0,
  }).c5, 12);
  const floorOf = (minRated15) => computeTableC(plainTeacher, {
    super_raw: '未评分', ethics_deduct: 0, sched_status: '正常排课', research_score: 0,
    period_kind: 'month', eval_month: '2026-12',
  }, { periodKind: 'month', periodKey: '2026-12', minRated15 }).c5;
  assert.strictEqual(floorOf(null), 9);
  assert.strictEqual(floorOf(10), 9);
  assert.strictEqual(floorOf(9), 8);
  assert.strictEqual(floorOf(8), 7);
  assert.strictEqual(floorOf(0), 0);
  const bothForms = computeTableC(plainTeacher, {
    super_raw: '1',
    ethics_deduct: 0, sched_status: '正常排课', research_score: 0,
    period_kind: 'month', eval_month: '2026-12',
    super_forms: { '2026-12': { rounds: { total: 90 }, caseDisc: { total: 80 } } },
  }, { periodKind: 'month', periodKey: '2026-12', minRated15: null });
  assert.strictEqual(bothForms.c5, 13);
  const quarterAvg = computeTableC(plainTeacher, {
    super_raw: '未评分', ethics_deduct: 0, sched_status: '正常排课', research_score: 0,
    period_kind: 'quarter', eval_month: '2026-Q4',
  }, {
    periodKind: 'quarter',
    periodKey: '2026-Q4',
    monthlyScores: [
      { month: '2026-09', c5: 1, rated: true },
      { month: '2026-10', c5: 14, rated: true },
      { month: '2026-11', c5: 8, rated: false },
      { month: '2026-12', c5: 11, rated: true },
    ],
  });
  assert.strictEqual(quarterAvg.c5, 11);
  assert.strictEqual(quarterAvg.supDetail.mode, 'period_avg');
  assert.strictEqual(quarterAvg.supDetail.items.length, 3);
  const yearAvg = computeTableC(plainTeacher, {
    super_raw: '未评分', ethics_deduct: 0, sched_status: '正常排课', research_score: 0,
    period_kind: 'year', eval_month: '2026-Y',
  }, {
    periodKind: 'year',
    periodKey: '2026-Y',
    monthlyScores: [
      { month: '2026-10', c5: 14, rated: true },
      { month: '2026-11', c5: 13, rated: true },
    ],
  });
  assert.strictEqual(yearAvg.c5, 13.5);

  const supStore = createLocalStore(null);
  const supHandle = createHandler(supStore);
  const supAdmin = jsonBody(await supHandle({
    method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2010384', password: '88888888' },
  }));
  const supHeaders = { 'X-Eval-Token': supAdmin.token };
  const supSaved = await supHandle({
    method: 'POST', path: '/table-c/module', headers: supHeaders,
    bodyObj: {
      fid: 5, module: 'supervision', period_kind: 'month', month: '2026-11',
      data: {
        super_raw: '未评分',
        super_note: '十一月双表',
        super_forms: {
          '2026-11': {
            rounds: { total: 96, scores: [6, 6], summary: '查房优势', topic: '气道', date: '2026-11-10', speaker: '黄晓敏', supervisor: '林立' },
            caseDisc: { total: 90, scores: [5, 10], summary: '讨论不足' },
          },
        },
        super_attachment: { '2026-11': { name: '2026-11_督导_93分.csv', parsedScore: 93, size: 20 } },
      },
    },
  });
  assert.strictEqual(supSaved.statusCode, 200, jsonBody(supSaved).error || '');
  const savedTc = jsonBody(supSaved).state.tableC['5'];
  assert.strictEqual(savedTc.super_raw, '93');
  assert.strictEqual(savedTc.super_forms['2026-11'].rounds.total, 96);
  assert.strictEqual(savedTc.super_forms['2026-11'].caseDisc.total, 90);
  assert.strictEqual(savedTc.super_attachment['2026-11'].parsedScore, 93);
  assert.strictEqual(savedTc.super_monthly['2026-11'].source, 'forms_avg');
  assert.strictEqual(savedTc.super_monthly['2026-11'].c5, 14);
  const supDec = await supHandle({
    method: 'POST', path: '/table-c/module', headers: supHeaders,
    bodyObj: {
      fid: 5, module: 'supervision', period_kind: 'month', month: '2026-12',
      data: { super_raw: '80', super_note: '十二月附件' },
    },
  });
  assert.strictEqual(supDec.statusCode, 200, jsonBody(supDec).error || '');
  const bothMonths = jsonBody(supDec).state.tableC['5'];
  assert.strictEqual(bothMonths.super_monthly['2026-11'].c5, 14);
  assert.strictEqual(bothMonths.super_monthly['2026-12'].c5, 12);
  assert.strictEqual(bothMonths.super_forms['2026-11'].rounds.total, 96);
  const lowPeer = await supHandle({
    method: 'POST', path: '/table-c/module', headers: supHeaders,
    bodyObj: {
      fid: 9, module: 'supervision', period_kind: 'month', month: '2026-12',
      data: { super_raw: '53', super_note: '低分督导' },
    },
  });
  assert.strictEqual(lowPeer.statusCode, 200, jsonBody(lowPeer).error || '');
  const unscoredPeer = await supHandle({
    method: 'POST', path: '/table-c/module', headers: supHeaders,
    bodyObj: {
      fid: 10, module: 'supervision', period_kind: 'month', month: '2026-12',
      data: { super_raw: '未评分', super_note: '' },
    },
  });
  assert.strictEqual(unscoredPeer.statusCode, 200, jsonBody(unscoredPeer).error || '');
  const unscoredState = jsonBody(unscoredPeer).state;
  const floorCtx = {
    state: {
      tableC: {
        5: unscoredState.tableC['5'],
        9: unscoredState.tableC['9'],
        10: unscoredState.tableC['10'],
      },
    },
    fid: 10,
    periodKind: 'month',
    periodKey: '2026-12',
  };
  assert.strictEqual(computeTableC({ id: 10, is_teaching_group: false }, unscoredState.tableC['10'], floorCtx).c5, 7);
  const quarterRecord = {
    ...unscoredState.tableC['5'],
    period_kind: 'quarter',
    eval_month: '2026-Q4',
    super_raw: '未评分',
  };
  const quarterFromState = computeTableC({ id: 5, is_teaching_group: false }, quarterRecord, {
    state: { tableC: unscoredState.tableC },
    fid: 5,
    periodKind: 'quarter',
    periodKey: '2026-Q4',
  });
  assert.strictEqual(quarterFromState.supDetail.mode, 'period_avg');
  assert.ok(quarterFromState.supDetail.items.some((it) => it.month === '2026-11' && it.c5 === 14));
  assert.ok(quarterFromState.supDetail.items.some((it) => it.month === '2026-12' && it.c5 === 12));

  const merged = createInitialState();
  merged.tableC[5] = {
    super_raw: '未评分', super_note: '', status: 'pending',
    ts_super: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  mergeJsonData(merged, {
    roster: merged.roster,
    tableC: {
      5: {
        emp_code: '2007112',
        super_raw: '90',
        super_note: '导入督导',
        super_forms: { '2026-10': { rounds: { total: 90, scores: [6] }, caseDisc: null } },
        super_attachment: { '2026-10': { name: 'a.csv', parsedScore: 90, size: 4 } },
        super_monthly: { '2026-10': { raw: '90', rated: true, c5: 14, source: 'form' } },
        ts_super: '2026-12-02T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
      },
    },
  });
  assert.strictEqual(merged.tableC[5].super_forms['2026-10'].rounds.total, 90);
  assert.strictEqual(merged.tableC[5].super_attachment['2026-10'].parsedScore, 90);
  assert.strictEqual(merged.tableC[5].super_monthly['2026-10'].c5, 14);

  const ordinary = merged.roster.find((f) => f.id === 11);
  const maskedSuper = projectStateForActor(merged, ordinary).tableC['5'];
  assert.strictEqual(maskedSuper.super_monthly['2026-10'].c5, 14);
  assert.strictEqual(maskedSuper.super_forms['2026-10'].rounds.total, 90);
  assert.strictEqual(maskedSuper.super_note, '已提交依据');

  // Split open gates. Resident stays 2026-12-25 Beijing. 教管表B opens 2026-12-14 Beijing.
  const savedEvalEnv = process.env.AEVAL_EVAL_OPEN_AT;
  const savedMgmtEnv = process.env.AEVAL_MGMT_OPEN_AT;
  try {
    delete process.env.AEVAL_EVAL_OPEN_AT;
    delete process.env.AEVAL_MGMT_OPEN_AT;
    const dec14 = Date.parse(MGMT_EVAL_OPEN_AT);
    const dec25 = Date.parse(EVAL_OPEN_AT);
    assert.strictEqual(EVAL_OPEN_AT, '2026-12-24T16:00:00.000Z');
    assert.strictEqual(MGMT_EVAL_OPEN_AT, '2026-12-13T16:00:00.000Z');
    assert.strictEqual(canonicalOpenAt(), EVAL_OPEN_AT);
    assert.strictEqual(canonicalMgmtOpenAt(), MGMT_EVAL_OPEN_AT);
    assert.strictEqual(mgmtSubmissionAllowed(dec14 - 1, dec25), false);
    assert.strictEqual(mgmtSubmissionAllowed(dec14, dec25), true);
    assert.strictEqual(dec14 < dec25, true);
    const gateStore = createLocalStore(null);
    const gateHandle = createHandler(gateStore);
    const maintainerLogin = jsonBody(await gateHandle({
      method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2004820', password: '88888888' },
    }));
    const importedGate = await gateHandle({
      method: 'POST', path: '/resident/roster-import', headers: { 'X-Eval-Token': maintainerLogin.token },
      bodyObj: { students: [{ emp_code: 't99001', name: '测试学员' }] },
    });
    assert.strictEqual(importedGate.statusCode, 200, jsonBody(importedGate).error || '');
    const residentLogin = jsonBody(await gateHandle({
      method: 'POST', path: '/auth/login', bodyObj: { emp_code: 't99001', password: '88888888' },
    }));
    assert.ok(residentLogin.token);
    const residentEarly = await gateHandle({
      method: 'POST', path: '/resident/table-a', headers: { 'X-Eval-Token': residentLogin.token },
      bodyObj: { fid: 5, month: '2026-12', period_kind: 'month', a1: 20, a2: 20, a3: 20, a4: 20 },
    });
    if (Date.now() < dec25) {
      assert.strictEqual(residentEarly.statusCode, 403);
      assert.match(jsonBody(residentEarly).error, /2026-12-25 00:00/);
    } else {
      assert.doesNotMatch(String(jsonBody(residentEarly).error || ''), /2026-12-25 00:00/);
    }
    const directorLogin = jsonBody(await gateHandle({
      method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2000725', password: '88888888' },
    }));
    const mgmtEarly = await gateHandle({
      method: 'POST', path: '/table-c/module', headers: { 'X-Eval-Token': directorLogin.token },
      bodyObj: { fid: 5, module: 'ethics', period_kind: 'month', month: '2026-12', data: { ethics_deduct: 0, ethics_note: '未到教管开放日' } },
    });
    if (Date.now() < dec14) {
      assert.strictEqual(mgmtEarly.statusCode, 403);
      assert.match(jsonBody(mgmtEarly).error, /2026-12-14 00:00/);
    } else {
      assert.strictEqual(mgmtEarly.statusCode, 200, jsonBody(mgmtEarly).error || '');
    }
    const teacherLogin = jsonBody(await gateHandle({
      method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2007112', password: '88888888' },
    }));
    const teacherView = await gateHandle({
      method: 'GET', path: '/sync/state', headers: { 'X-Eval-Token': teacherLogin.token },
    });
    assert.strictEqual(teacherView.statusCode, 200);
    assert.strictEqual(teacherView.body.includes('尚未开放'), false);
    const teacherSubmit = await gateHandle({
      method: 'POST', path: '/table-c/module', headers: { 'X-Eval-Token': teacherLogin.token },
      bodyObj: { fid: 3, module: 'ethics', ethics_deduct: 0 },
    });
    assert.strictEqual(teacherSubmit.statusCode, 403);
    assert.match(jsonBody(teacherSubmit).error, /权限隔离/);
    assert.doesNotMatch(jsonBody(teacherSubmit).error, /2026-12-14/);

    process.env.AEVAL_MGMT_OPEN_AT = '2020-01-01T00:00:00.000Z';
    const mgmtOpen = await gateHandle({
      method: 'POST', path: '/table-c/module', headers: { 'X-Eval-Token': directorLogin.token },
      bodyObj: { fid: 5, module: 'ethics', period_kind: 'month', month: '2026-12', data: { ethics_deduct: 0, ethics_note: '教管已开放' } },
    });
    assert.strictEqual(mgmtOpen.statusCode, 200, jsonBody(mgmtOpen).error || '');
    const residentStillClosed = await gateHandle({
      method: 'POST', path: '/resident/table-a', headers: { 'X-Eval-Token': residentLogin.token },
      bodyObj: { fid: 5, month: '2026-12', period_kind: 'month', a1: 20, a2: 20, a3: 20, a4: 20 },
    });
    if (Date.now() < dec25) {
      assert.strictEqual(residentStillClosed.statusCode, 403);
      assert.match(jsonBody(residentStillClosed).error, /2026-12-25 00:00/);
    } else {
      assert.doesNotMatch(String(jsonBody(residentStillClosed).error || ''), /2026-12-25 00:00/);
    }
  } finally {
    if (savedEvalEnv === undefined) delete process.env.AEVAL_EVAL_OPEN_AT;
    else process.env.AEVAL_EVAL_OPEN_AT = savedEvalEnv;
    if (savedMgmtEnv === undefined) delete process.env.AEVAL_MGMT_OPEN_AT;
    else process.env.AEVAL_MGMT_OPEN_AT = savedMgmtEnv;
  }

  // Token TTL: 7–30 days so WeChat reopen does not force hourly re-login.
  assert.ok(TOKEN_TTL_MS >= 7 * 24 * 3600 * 1000);
  assert.ok(TOKEN_TTL_MS <= 30 * 24 * 3600 * 1000);
  const ttlToken = signToken('2007112', 'ttl-secret');
  const ttlClaims = verifyToken(ttlToken, 'ttl-secret');
  assert.ok(ttlClaims);
  assert.ok(ttlClaims.exp - ttlClaims.iat >= 7 * 24 * 3600 * 1000);
  assert.ok(ttlClaims.exp - ttlClaims.iat <= 30 * 24 * 3600 * 1000 + 1000);

  assert.strictEqual(isAllowedFrontendOrigin('https://lyhgxlbl-netizen.github.io'), true);
  assert.strictEqual(isAllowedFrontendOrigin('https://aeval-xxx.tcloudbaseapp.com'), true);
  assert.strictEqual(isAllowedFrontendOrigin('https://evil.example'), false);
  assert.strictEqual(isCloudBaseStaticHostingOrigin('https://aeval-sandbox-d8gr5dtlt7c5caffa-1554507969.tcloudbaseapp.com'), true);
  assert.strictEqual(isCloudBaseStaticHostingOrigin('https://cloud1-demo.tcloudbaseapp.com'), true);
  assert.strictEqual(isCloudBaseStaticHostingOrigin('https://lyhgxlbl-netizen.github.io'), false);
  assert.strictEqual(isCloudBaseStaticHostingOrigin('http://localhost:8080'), false);
  assert.strictEqual(isCloudBaseStaticHostingOrigin('https://evil.tcloudbaseapp.com.example'), false);

  const tcbOrigin = 'https://aeval-sandbox-d8gr5dtlt7c5caffa-1554507969.tcloudbaseapp.com';
  const tcbHealth = await handle({
    method: 'POST',
    path: '/',
    headers: { Origin: tcbOrigin, 'Content-Type': 'application/json' },
    bodyObj: { action: 'health', payload: {} },
  });
  assert.strictEqual(tcbHealth.statusCode, 200);
  assert.strictEqual(tcbHealth.headers['Access-Control-Allow-Origin'], undefined);
  assert.strictEqual(tcbHealth.headers['Access-Control-Max-Age'], undefined);
  assert.match(tcbHealth.headers['Access-Control-Allow-Methods'] || '', /POST/);

  const tcbMainHealth = await main({
    httpMethod: 'POST',
    path: '/',
    headers: { Origin: tcbOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'health', payload: {} }),
    isBase64Encoded: false,
  });
  assert.strictEqual(tcbMainHealth.statusCode, 200, jsonBody(tcbMainHealth).error || '');
  assert.strictEqual(tcbMainHealth.headers['Access-Control-Allow-Origin'], undefined);
  assert.strictEqual(tcbMainHealth.headers['Access-Control-Max-Age'], undefined);

  assertCorsPreflight(await main({
    httpMethod: 'OPTIONS',
    path: '/',
    headers: {
      Origin: tcbOrigin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type',
    },
    body: '',
    isBase64Encoded: false,
  }), 'CloudBase static hosting OPTIONS', tcbOrigin);

  const ghHealth = await handle({
    method: 'POST',
    path: '/',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    bodyObj: { action: 'health', payload: {} },
  });
  assert.strictEqual(ghHealth.headers['Access-Control-Allow-Origin'], '*');
  assert.strictEqual(ghHealth.headers['Access-Control-Max-Age'], '86400');

  const localHealth = await handle({
    method: 'POST',
    path: '/',
    headers: { Origin: 'http://localhost:8080', 'Content-Type': 'application/json' },
    bodyObj: { action: 'health', payload: {} },
  });
  assert.strictEqual(localHealth.headers['Access-Control-Allow-Origin'], '*');
  assert.strictEqual(localHealth.headers['Access-Control-Max-Age'], '86400');

  const noOriginHealth = await handle({
    method: 'POST',
    path: '/',
    headers: { 'Content-Type': 'application/json' },
    bodyObj: { action: 'health', payload: {} },
  });
  assert.strictEqual(noOriginHealth.headers['Access-Control-Allow-Origin'], '*');
  assert.strictEqual(noOriginHealth.headers['Access-Control-Max-Age'], '86400');

  assert.match(pagesHtml, /localStorage\.setItem\(key, value\)/);
  assert.match(pagesHtml, /CLOUD_TOKEN_KEY/);
  assert.match(pagesHtml, /CLOUD_ACTOR_KEY/);
  assert.match(pagesHtml, /evidence_media_get/);
  assert.match(pagesHtml, /cloudCall\('health'/);
  assert.match(pagesHtml, /src="\.\/evidence_media\.js"/);
  assert.match(pagesHtml, /src="\.\/supervision_sheet\.js"/);
  assert.match(pagesHtml, /src="\.\/hospital-emblem\.png"/);
  assert.doesNotMatch(pagesHtml, /sessionStorage\.setItem\(CLOUD_TOKEN_KEY/);

  console.log('ALL CLOUDBASE AEVAL-API CORE TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
