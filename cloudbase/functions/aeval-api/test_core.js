'use strict';

const assert = require('assert');
const { createLocalStore } = require('./storage');
const { createHandler } = require('./core');
const { createServer, main } = require('./index');

function jsonBody(res) {
  return res.body ? JSON.parse(res.body) : {};
}

async function runTests() {
  const store = createLocalStore(null);
  const handle = createHandler(store);

  // 1. CORS OPTIONS preflight & health
  const opt = await handle({ method: 'OPTIONS', path: '/' });
  assert.strictEqual(opt.statusCode, 204);
  assert.strictEqual(opt.headers['Access-Control-Allow-Origin'], '*');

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

  // 3. Resident Table A anonymous submit + PII guard + Chinese code guard + item_scores recompute
  const badName = await handle({
    method: 'POST',
    path: '/resident/table-a',
    bodyObj: { fid: 5, rater_code: '张三', month: '2026-12', a1: 22, a2: 22, a3: 22, a4: 22 },
  });
  assert.strictEqual(badName.statusCode, 400);

  const badPii = await handle({
    method: 'POST',
    path: '/resident/table-a',
    bodyObj: { fid: 5, rater_code: 'X2026-101', month: '2026-12', a1: 22, a2: 22, a3: 22, a4: 22, comments: '联系电话13812345678' },
  });
  assert.strictEqual(badPii.statusCode, 400);

  const itemScores = {};
  for (let s = 0; s < 4; s++) for (let q = 0; q < 5; q++) itemScores[`${s}_${q}`] = 4; // 20 * 4 = 80
  const okTa = await handle({
    method: 'POST',
    path: '/resident/table-a',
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
  assert.strictEqual(jsonBody(okSelf).state.tableB.length, 1);

  // Add 2 more Table A for id=5 -> 3 valid evals -> now comments unlock!
  for (const code of ['X2026-202', 'X2026-203']) {
    const r = await handle({
      method: 'POST',
      path: '/resident/table-a',
      bodyObj: { fid: 5, rater_code: code, month: '2026-12', a1: 21, a2: 22, a3: 22, a4: 21, comments: `反馈-${code}` },
    });
    assert.strictEqual(r.statusCode, 200);
  }
  const tSync3 = await handle({ method: 'GET', path: '/sync/state', headers: tHeaders });
  assert.strictEqual(tSync3.statusCode, 200);
  const tSync3Data = jsonBody(tSync3);
  assert.strictEqual(tSync3Data.state.tableA.filter((x) => x.comments).length, 3);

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

  // 5. Table C dual-sign joint review enforcement
  const dirLogin = jsonBody(await handle({ method: 'POST', path: '/auth/login', bodyObj: { emp_code: '2000725', password: '88888888' } }));
  const eduLogin = jsonBody(await handle({ method: 'POST', path: '/auth/login', bodyObj: { emp_code: 'EDU001', password: '88888888' } }));
  const dirH = { 'X-Eval-Token': dirLogin.token };
  const eduH = { 'X-Eval-Token': eduLogin.token };

  // Director enters ethics for teaching-group member id=3 (王静)
  const modSave = await handle({
    method: 'POST',
    path: '/table-c/module',
    headers: dirH,
    bodyObj: { fid: 3, module: 'ethics', ethics_deduct: 0, ethics_note: '师德规范无异常' },
  });
  assert.strictEqual(modSave.statusCode, 200);
  assert.strictEqual(jsonBody(modSave).state.tableC['3'].status, 'pending_cross_review');

  // First signature (base director 2000725): MUST stay pending_cross_review until EDU001 countersigns!
  const firstSign = await handle({
    method: 'POST',
    path: '/table-c/review',
    headers: dirH,
    bodyObj: { fid: 3, decision: 'approved' },
  });
  assert.strictEqual(firstSign.statusCode, 200);
  assert.strictEqual(jsonBody(firstSign).status, 'pending_cross_review');

  // Second signature (EDU001): MUST transition to approved!
  const secondSign = await handle({
    method: 'POST',
    path: '/table-c/review',
    headers: eduH,
    bodyObj: { fid: 3, decision: 'approved' },
  });
  assert.strictEqual(secondSign.statusCode, 200);
  assert.strictEqual(jsonBody(secondSign).status, 'approved');
  assert.strictEqual(jsonBody(secondSign).state.tableC['3'].rev_base_code, '2000725');
  assert.strictEqual(jsonBody(secondSign).state.tableC['3'].rev_edu_code, 'EDU001');

  // Editing module clears dual-sign back to pending_cross_review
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
  assert.strictEqual(editedTc.rev_edu_code, '');

  // Director cannot review self (id=1)
  await handle({
    method: 'POST',
    path: '/table-c/module',
    headers: eduH,
    bodyObj: { fid: 1, module: 'ethics', ethics_deduct: 0, ethics_note: '科教科直填' },
  });
  const dirSelfRev = await handle({
    method: 'POST',
    path: '/table-c/review',
    headers: dirH,
    bodyObj: { fid: 1, decision: 'approved' },
  });
  assert.strictEqual(dirSelfRev.statusCode, 403);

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
    assert.strictEqual(body.tableACount, 3);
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

  console.log('ALL CLOUDBASE AEVAL-API CORE TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
