import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const ts = createRequire(new URL('../mobile/package.json', import.meta.url))('typescript');
const source = readFileSync(new URL('../mobile/src/features/team/desk.ts', import.meta.url), 'utf8');
const desk = {};
vm.runInNewContext(ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: desk });

const today = '2026-12-15';
const sample = {
  id: '00000000-0000-4000-8000-000000000007', seat: 'shipping', title: '재고 점검',
  due: today, goal: '입고 내역 대조', requires_review: false,
};
function task(stage, values = {}) {
  const event = { stage, at: '2026-12-14T15:00:00Z', note: '기록' };
  return { ...sample, revision: 3, stage, last_event: event, events: [event], ...values };
}
const board = (seat, tasks = []) => ({ seat, tasks, today, unstaffed: [] });
function client(data, error = null) {
  const calls = [];
  return { calls, rpc: async (name, payload) => {
    calls.push([name, structuredClone(payload)]);
    return { data, error };
  } };
}

test('mobile team inbox uses server scope and distinguishes denied access from failed refresh', async () => {
  const db = client(board('office', [task('new', { seat: 'office' })]));
  const visible = await desk.loadDesk(db);
  assert.equal(visible.seat, 'office');
  assert.equal(visible.tasks.length, 1);
  assert.deepEqual(db.calls, [['team_desk_v1', { op: 'board', data: {} }]]);
  assert.equal(await desk.loadDesk(client(null)), null);
  assert.equal(await desk.loadDesk(client(null, { code: '42501' })), null);
  await assert.rejects(desk.loadDesk(client(board('constructor'))), /INVALID_BOARD/);
  await assert.rejects(desk.loadDesk(client(null, { code: '503' })));
  await assert.rejects(desk.loadDesk({ rpc: async () => { throw new Error('offline'); } }));
});

test('team home separates access denial, actual zero counts and failed summary reads', async () => {
  const empty = { action: 0, late: 0, today: 0, fresh: 0, decisions: 0, purchases: 0 };
  assert.deepEqual(await desk.loadInbox(client(empty)), empty);
  assert.equal(await desk.loadInbox(client(null)), null);
  assert.equal(await desk.loadInbox(client(null, { code: '42501' })), null);
  await assert.rejects(desk.loadInbox(client(null, { code: '503' })));
  await assert.rejects(desk.loadInbox(client({ ...empty, purchases: -1 })), /INVALID_INBOX/);
  await assert.rejects(desk.loadInbox(client({})), /INVALID_INBOX/);
});

test('director action count stays unknown until purchase approvals load, including on failed reads', async () => {
  assert.equal(desk.listCount('director', 'action', 0, undefined), null);
  assert.equal(desk.listCount('director', 'action', 0, null), null);
  assert.equal(desk.listCount('director', 'action', 0, []), 0);
  assert.equal(desk.listCount('director', 'action', 2, [{ id: 'a' }]), 3);
  assert.equal(desk.listCount('director', 'open', 3, null), 3);
  assert.equal(desk.listCount('shipping', 'action', 2, null), 2);
  await assert.rejects(desk.approvals(client({})), /INVALID_APPROVALS/);
});

test('mobile counts follow actionable work per seat and KST completion day, not the device day', () => {
  const past = '2026-12-14';
  const tasks = ['new', 'doing', 'issue', 'decision', 'review', 'idea', 'closed', 'declined']
    .map(stage => task(stage, { id: stage, due: stage === 'doing' ? today : past }));
  tasks.push(task('closed', { id: 'previous', last_event: { stage: 'closed', at: '2026-12-14T14:59:59Z' } }));
  const shipping = board('shipping', tasks);
  const director = board('director', [...tasks, task('new', { id: 'own', seat: 'director' })]);
  const ids = (b, filter) => Array.from(desk.rowsFor(b, filter), t => t.id).sort();
  assert.equal(desk.rowsFor(director, 'action')[0].stage, 'issue');
  assert.equal(desk.rowsFor(shipping, 'action')[0].stage, 'new');
  assert.deepEqual(ids(shipping, 'action'), ['doing', 'new']);
  assert.deepEqual(ids(director, 'action'), ['decision', 'idea', 'issue', 'own', 'review']);
  assert.deepEqual(ids(shipping, 'open'), ['decision', 'doing', 'idea', 'issue', 'new', 'review']);
  assert.deepEqual(ids(shipping, 'done'), ['closed']);
  assert.deepEqual(structuredClone(desk.counts(shipping)), { action: 2, late: 4 });
  assert.deepEqual(structuredClone(desk.counts(director)), { action: 5, late: 4 });
});

test('staff see tomorrow ahead of future intake without losing assignments', () => {
  const b = { ...board('shipping', [
    task('new', { due: '2027-01-15' }), task('doing', { due: '2027-01-11' }),
    task('doing', { due: '2027-01-10' }), task('new', { due: '2027-01-09' }),
  ]), today: '2027-01-10' };
  for (const filter of ['action', 'open']) {
    const rows = desk.rowsFor(b, filter);
    assert.deepEqual(Array.from(rows, t => t.due.slice(-2)), ['09','10','11','15']);
    assert.deepEqual(Array.from(rows, t => desk.dueTomorrow(b,t)), [false,false,true,false]);
  }
  assert.equal(desk.dueTomorrow({ ...b, today: '2027-01-09' }, b.tasks[1]), false);
  assert.equal(desk.dueTomorrow(b, task('closed', { due: '2027-01-11' })), false);
});

test('a normal purchase closes without a second director sign-off, reviewed work returns for confirmation', () => {
  const actions = (seat, stage, requires_review = false) =>
    Array.from(desk.actionsFor(board(seat), task(stage, { requires_review })), a => a.stage).sort();
  assert.deepEqual(actions('shipping', 'new'), ['doing']);
  assert.deepEqual(actions('shipping', 'doing'), ['closed', 'decision', 'issue']);
  assert.deepEqual(actions('shipping', 'doing', true), ['decision', 'issue', 'review']);
  for (const stage of ['decision', 'issue']) {
    assert.deepEqual(actions('shipping', stage), []);
    assert.deepEqual(actions('director', stage), ['doing']);
  }
  assert.deepEqual(actions('director', 'idea'), ['declined', 'new']);
  assert.deepEqual(actions('director', 'review', true), ['closed', 'doing']);
  for (const seat of ['shipping', 'director']) assert.deepEqual(actions(seat, 'closed'), []);
  for (const seat of ['field', 'office']) {
    assert.deepEqual(actions(seat, 'new'), []);
    assert.deepEqual(actions(seat, 'doing'), []);
    assert.deepEqual(actions(seat, 'review', true), []);
  }
});

test('assignment and progress preserve the server revision and do not copy task history into writes', async () => {
  const db = client(true);
  await desk.createTask(db, { ...sample, title: '  재고 점검  ', goal: ' 입고 내역 대조 ', events: ['private'] });
  await desk.sendMove(db, task('new'), 'doing', '  수량 확인  ');
  await desk.sendMove(db, task('review', { requires_review: true }), 'closed', '');
  const { id } = sample;
  assert.deepEqual(db.calls, [
    ['team_desk_v1', { op: 'create', data: sample }],
    ['team_desk_v1', { op: 'move', data: { id, revision: 3, stage: 'doing', note: '수량 확인' } }],
    ['team_desk_v1', { op: 'move', data: { id, revision: 3, stage: 'closed', note: '' } }],
  ]);
});

test('office completion submits a checklist atomically, never as a plain move', async () => {
  const db = client(true);
  const job = task('doing', { seat: 'office', title: '[공단] 공단 서류 제출' });
  const checks = [0, 1, 2, 3];
  await assert.rejects(desk.sendMove(db, job, 'closed', '접수 확인', [0, 1, 3]), /CHECKS_REQUIRED/);
  await desk.sendMove(db, job, 'closed', '접수 확인', checks);
  assert.deepEqual(db.calls, [['office_check_v1', { op: 'complete', data: {
    id: job.id, revision: 3, stage: 'closed', note: '접수 확인', checks,
  } }]]);
});

test('invalid notes do not write and a stale revision is never silently retried', async () => {
  const db = client(null, { message: 'STALE' });
  await assert.rejects(desk.createTask(db, { ...sample, title: ' ' }), /INVALID/);
  await assert.rejects(desk.createTask(db, { ...sample, goal: '가'.repeat(1201) }), /INVALID/);
  for (const note of ['  ', '가'.repeat(1201)]) {
    await assert.rejects(desk.sendMove(db, task('doing'), 'closed', note));
  }
  assert.equal(db.calls.length, 0);
  await assert.rejects(desk.sendMove(db, task('doing'), 'closed', '정리 완료'));
  assert.equal(db.calls.length, 1);
});

test('undo refers to the acknowledged review revision and propagates late or missing receipts', async () => {
  const reviewed = task('review', { requires_review: true });
  const db = client(true);
  await desk.undoReview(db, reviewed);
  assert.deepEqual(db.calls, [['team_desk_v1', { op: 'move', data: {
    id: reviewed.id, revision: reviewed.revision + 1, stage: 'review', note: '',
  } }]]);
  await assert.rejects(desk.undoReview(client(null, { message: 'INVALID_MOVE' }), reviewed));
  await assert.rejects(desk.undoReview(client(null), reviewed), /NO_RECEIPT/);
});

test('team updates use a stable post ID and retrieve photos only by explicit task and post pair', async () => {
  const job = task('doing');
  const { id, revision } = job;
  const post = '00000000-0000-4000-8000-000000000010';
  const note = '입고 사진';
  const jpeg = '/9j/2Q=='; // Synthetic payload; actual image validation runs in the SQL suite.
  const write = client(true);
  await desk.addPost(write, job, post, ' 입고 사진 ', jpeg);
  assert.deepEqual(write.calls, [['task_updates_v1', { op: 'post', data: { id, revision, post, note, jpeg } }]]);
  await desk.addPost(write, job, post, note, jpeg);
  assert.deepEqual(write.calls[1], write.calls[0]);
  const text = client(true);
  const textPost = '00000000-0000-4000-8000-000000000011';
  await desk.addPost(text, job, textPost, note);
  assert.deepEqual(text.calls, [['task_updates_v1', { op: 'post', data: { id, revision, post: textPost, note } }]]);
  const metadata = [{ id: post, seat: job.seat, at: job.last_event.at, note, photo: true }];
  const list = client(metadata);
  assert.deepEqual(await desk.listPosts(list, id), metadata);
  assert.deepEqual(list.calls, [['task_updates_v1', { op: 'list', data: { id } }]]);
  const photo = client(jpeg);
  assert.equal(await desk.loadPhoto(photo, id, post), jpeg);
  assert.deepEqual(photo.calls, [['task_updates_v1', { op: 'photo', data: { id, post } }]]);
  await assert.rejects(desk.loadPhoto(client(null, { code: '42501' }), id, post));
  await assert.rejects(desk.addPost(client(null, { message: 'STALE' }), job, post, note, jpeg));
});

test('team alert resolution is read-only, checks the response and handles reassignment',async()=>{
 const info={type:'tasks',id:sample.id,revision:2};
 const db=client(info);
 assert.deepEqual(await desk.loadTeamAlert(db,'event'),info);
 assert.deepEqual(db.calls,[['my_team_alert',{p_event:'event'}]]);
 assert.equal(await desk.loadTeamAlert(client(null,{code:'42501'}),'event'),null);
 assert.equal(await desk.loadTeamAlert(client(null),'event'),null);
 await assert.rejects(desk.loadTeamAlert(client(null,{code:'503'}),'event'));
 await assert.rejects(desk.loadTeamAlert(client({type:'tasks',id:sample.id}),'event'));
 for(const type of ['approved','declined']){
   const result={type,item:'상자',note:'사유'};
   assert.deepEqual(await desk.loadTeamAlert(client(result),'event'),result);
 }
});

test('attached field reports use one RPC for each transition and preserve required checks', async () => {
  const photo = { post: '00000000-0000-4000-8000-000000000011', jpeg: '/9j/2Q==' };
  for (const stage of ['closed','review','issue','decision']) {
    const db = client(true);
    const job = task('doing', { requires_review: stage === 'review' });
    await desk.sendMove(db, job, stage, ' 현장 확인 ', [], photo);
    assert.deepEqual(db.calls, [['report_team_photo_v1', { op: 'move',
      data: { id:job.id, revision:job.revision, stage, note:'현장 확인', ...photo } }]]);
  }
  const job = task('doing', { title: '[환경정화] 현장' });
  const db = client(true);
  await assert.rejects(desk.sendMove(db, job, 'review', '정리 완료', [0,1], photo), /CHECKS_REQUIRED/);
  await assert.rejects(desk.sendMove(db, job, 'issue', '  ', [], photo), /INVALID/);
  assert.equal(db.calls.length, 0);
  const checks = [0,1,2,3];
  await desk.sendMove(db, job, 'review', '정리 완료', checks, photo);
  assert.deepEqual(db.calls, [['report_team_photo_v1', { op:'complete',
    data:{ id:job.id, revision:job.revision, stage:'review', note:'정리 완료', checks, ...photo } }]]);
  const failed = client(null, {code:'42501'});
  await assert.rejects(desk.sendMove(failed, job, 'review', '정리 완료', checks, photo), {code:'42501'});
  assert.deepEqual(failed.calls, db.calls, 'no silent fallback to a text-only submission');
});
