'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { createLocalStore } = require('./storage');
const { createHandler } = require('./core');
const {
  sanitizeExamScreenshots,
  sanitizeTeachingSchedule,
  sanitizeMeetingRecord,
  EXAM_SHOT_MAX_COUNT,
} = require('./evidence');

const TINY_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

function jsonBody(res) {
  return res.body ? JSON.parse(res.body) : {};
}

async function login(handle, emp) {
  const res = await handle({
    method: 'POST', path: '/auth/login',
    bodyObj: { emp_code: emp, password: '88888888' },
  });
  assert.strictEqual(res.statusCode, 200, jsonBody(res).error || '');
  return jsonBody(res);
}

async function run() {
  process.env.AEVAL_MGMT_OPEN_AT = '2020-01-01T00:00:00.000Z';
  const pagesHtml = fs.readFileSync(path.join(__dirname, '../../../docs/index.html'), 'utf8');
  assert.match(pagesHtml, /出科考未完成截图佐证/);
  assert.match(pagesHtml, /每月授课安排表格佐证/);
  assert.match(pagesHtml, /教管会议钉钉视频会议拍照与会议纪要/);
  assert.match(pagesHtml, /evidence_media\.js/);
  assert.match(pagesHtml, /id="exam-shot-file"/);
  assert.match(pagesHtml, /id="evi-modal"/);

  const shots = sanitizeExamScreenshots([{ name: '未完成.png', data: TINY_JPEG }]);
  assert.strictEqual(shots.length, 1);
  assert.ok(shots[0].size > 0);
  assert.throws(() => sanitizeExamScreenshots(new Array(EXAM_SHOT_MAX_COUNT + 1).fill({ data: TINY_JPEG })), /最多/);

  const schedule = sanitizeTeachingSchedule('2026-12', {
    rows: [{ date: '2026-12-02', kind: '小讲课', teacher: '王静', topic: '气道', note: '' }],
    note: '十二月安排',
  });
  assert.strictEqual(schedule.rows[0].teacher, '王静');

  const meeting = sanitizeMeetingRecord({
    id: 'meet_2026-12-10',
    date: '2026-12-10',
    title: '12月教管例会',
    photos: [{ data: TINY_JPEG, name: '钉钉会议.jpg' }],
    minutesText: '讨论出科考进度',
  });
  assert.strictEqual(meeting.month, '2026-12');

  const store = createLocalStore(null);
  const handle = createHandler(store);
  const chen = await login(handle, '2006063');
  const wang = await login(handle, '2004868');
  const liLi = await login(handle, '2004820');
  const liYu = await login(handle, '2000725');
  const xu = await login(handle, '2006022');
  const ordinary = await login(handle, '2007112');

  const saveShot = await handle({
    method: 'POST', path: '/table-c/module',
    headers: { 'X-Eval-Token': chen.token },
    bodyObj: {
      fid: 5, module: 'norm_exam',
      data: {
        exam_deduct: 3, norm_deduct: 0, norm_note: '出科考未完成',
        exam_screenshots: [{ id: 'shot1', name: '未完成.jpg', data: TINY_JPEG }],
      },
    },
  });
  assert.strictEqual(saveShot.statusCode, 200, jsonBody(saveShot).error || '');
  assert.strictEqual(jsonBody(saveShot).state.tableC['5'].exam_screenshots.length, 1);

  const blockedShot = await handle({
    method: 'POST', path: '/table-c/module',
    headers: { 'X-Eval-Token': xu.token },
    bodyObj: { fid: 5, module: 'norm_exam', data: { exam_deduct: 1, exam_screenshots: [] } },
  });
  assert.strictEqual(blockedShot.statusCode, 403);

  const oldClient = await handle({
    method: 'POST', path: '/table-c/module',
    headers: { 'X-Eval-Token': liYu.token },
    bodyObj: { fid: 5, module: 'norm_exam', data: { exam_deduct: 3, norm_deduct: 1, norm_note: '旧客户端不传截图' } },
  });
  assert.strictEqual(oldClient.statusCode, 200, jsonBody(oldClient).error || '');
  assert.strictEqual(jsonBody(oldClient).state.tableC['5'].exam_screenshots.length, 1);

  const selfView = await login(handle, '2007112');
  assert.strictEqual(selfView.state.tableC['5'].exam_screenshots.length, 1);
  const lin = await login(handle, '1991427');
  assert.deepStrictEqual(lin.state.tableC['5'].exam_screenshots, []);
  assert.strictEqual(lin.state.tableC['5'].norm_note, '已提交依据');

  const saveSchedule2 = await handle({
    method: 'POST', path: '/',
    headers: { 'X-Eval-Token': wang.token },
    bodyObj: {
      action: 'teaching_schedule_save',
      payload: {
        month: '2026-12',
        schedule: {
          rows: [{ date: '2026-12-03', kind: '教学查房', teacher: '徐时好', topic: '休克', note: '' }],
          note: '十二月全科安排',
        },
      },
    },
  });
  assert.strictEqual(saveSchedule2.statusCode, 200, jsonBody(saveSchedule2).error || '');
  assert.strictEqual(jsonBody(saveSchedule2).state.teachingSchedules['2026-12'].rows[0].teacher, '徐时好');

  const blockedSchedule = await handle({
    method: 'POST', path: '/',
    headers: { 'X-Eval-Token': chen.token },
    bodyObj: { action: 'teaching_schedule_save', payload: { month: '2026-12', schedule: { note: '不应写入' } } },
  });
  assert.strictEqual(blockedSchedule.statusCode, 403);

  const saveMeeting = await handle({
    method: 'POST', path: '/',
    headers: { 'X-Eval-Token': liLi.token },
    bodyObj: {
      action: 'mgmt_meeting_save',
      payload: {
        meeting: {
          id: 'meet_2026-12-10',
          date: '2026-12-10',
          title: '12月教管例会',
          photos: [{ data: TINY_JPEG, name: '钉钉.jpg' }],
          minutesText: '确认出科考进度与授课安排',
        },
      },
    },
  });
  assert.strictEqual(saveMeeting.statusCode, 200, jsonBody(saveMeeting).error || '');
  assert.ok(jsonBody(saveMeeting).state.mgmtMeetings['meet_2026-12-10']);

  const blockedMeeting = await handle({
    method: 'POST', path: '/',
    headers: { 'X-Eval-Token': wang.token },
    bodyObj: {
      action: 'mgmt_meeting_save',
      payload: { meeting: { id: 'meet_x', date: '2026-12-11', title: '不应写入', minutesText: 'x' } },
    },
  });
  assert.strictEqual(blockedMeeting.statusCode, 403);

  const ordinaryAfter = await login(handle, '2007112');
  assert.strictEqual(ordinaryAfter.state.mgmtMeetings, undefined);
  assert.ok(ordinaryAfter.state.teachingSchedules['2026-12']);

  const directorView = await login(handle, '2000725');
  assert.ok(directorView.state.mgmtMeetings['meet_2026-12-10']);

  console.log('ALL EVIDENCE TESTS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
