// 바로 기록(전화 결과·방법), 메모 더하기, 되돌리기와 전화번호 옮기기의 DB 계약. 합성 자료만 쓴다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID as uuid } from 'node:crypto';
import { createCompensationDatabase, LEAD } from './helpers/erp-parent-compensation-db.mjs';
import { QUICK_MIGRATION } from './helpers/erp-parent-pipeline-db.mjs';

const db = await createCompensationDatabase({ quick:false });
const rejects = (promise, code) => assert.rejects(promise, error => String(error.message).includes(code), code);
const detail = async (p_id, options) => db.rpc('erp_sales_parent_detail', { p_id }, options);
const save = (p_id, p_revision, p_data) => db.rpc('erp_sales_parent_save', { p_id, p_revision, p_data });
const quick = (p_prospect_id, p_revision, p_data, p_id = uuid(), options) =>
  db.rpc('erp_sales_parent_quick_record', { p_id, p_prospect_id, p_revision, p_data }, options);
const note = (p_id, p_note, p_request = uuid(), options) => db.rpc('erp_sales_parent_quick_note', { p_id, p_request, p_note }, options);
const undo = (p_id, options) => db.rpc('erp_sales_parent_quick_undo', { p_id }, options);
const [{ today, tomorrow, yesterday }] = await db.query(`select d::text today, (d+1)::text tomorrow, (d-1)::text yesterday
  from (select (now() at time zone 'Asia/Seoul')::date d) x`);
const table = name => db.query(`select to_jsonb(t) r from ${name} t order by to_jsonb(t)::text`).then(rows => rows.map(row => row.r));
const kept = ['private.erp_parent_prospects','private.erp_parent_stages','private.erp_parent_activities'];

try {
  // 1. 번호 옮기기: 줄이 정확히 하나일 때만, revision·수정 시각·메모는 그대로.
  const phones = { '(055) 000-0001':'(055) 000-0001', '(055) 0000-0002':'(055) 0000-0002', '055-000-0003':'055-000-0003',
    '(055)-000-0004':'(055)-000-0004', '(055)000-0005':'(055)000-0005' };
  const ids = new Map();
  for (const [value, expected] of Object.entries(phones)) { const id = uuid(); ids.set(id, expected);
    await save(id, 0, { name:'가상 ' + value, memo:`출처\n대표: 김가상 / 직위: 대표\n전화: ${value}\n주소: 가상도` }); }
  for (const memo of ['번호 없음', '전화: (055) 000-0006\n전화: (055) 000-0007', '비고 전화: 055-000-0008', '전화: ', '전화: ' + '1'.repeat(101)]) {
    const id = uuid(); ids.set(id, ''); await save(id, 0, { name:'가상 ' + ids.size, memo }); }
  const before = await Promise.all(kept.map(table));
  const listed = await db.rpc('erp_sales_parent_list');
  await db.raw(readFileSync(QUICK_MIGRATION, 'utf8'));
  const after = await Promise.all(kept.map(table));
  for (const row of after[0]) { if (ids.has(row.id)) assert.equal(row.phone, ids.get(row.id)); delete row.phone; }
  for (const row of after[2]) { assert.equal(row.call_result, ''); delete row.call_result; }
  assert.deepEqual(after, before);
  const list = await db.rpc('erp_sales_parent_list');
  assert.equal(list.quick, true);
  for (const item of list.items) {
    const { phone, engaged_count, calls, recent, quick:last, ...rest } = item;
    assert.deepEqual([engaged_count, calls, recent, last], [0, { count:0, today:{}, last:null }, null, null]);
    assert.deepEqual(rest, listed.items.find(row => row.id === item.id));
  }
  // 이전 화면처럼 phone 없이 저장하면 번호를 지우지 않는다.
  const [first] = ids.keys();
  let row = (await detail(first)).prospect;
  row = await save(first, row.revision, { name:row.name, memo:row.memo });
  assert.equal(row.phone, '(055) 000-0001');
  row = await save(first, row.revision, { name:row.name, memo:row.memo, phone:' 055-111-2222 ' });
  assert.equal(row.phone, '055-111-2222');
  await rejects(save(first, row.revision, { name:row.name, phone:'1'.repeat(101) }), 'ERP_INVALID_INPUT');
  const fresh = uuid();
  await save(fresh, 0, { name:'가상 새 회사', phone:'055-1' });
  assert.equal((await save(fresh, 0, { name:'가상 새 회사', phone:'055-1' })).phone, '055-1');
  await rejects(save(fresh, 0, { name:'가상 새 회사', phone:'055-2' }), 'ERP_REQUEST_REUSE');
  console.log('ok - 전화번호는 한 줄일 때만 옮기고 기존 행·메모·revision을 바꾸지 않는다');

  // 2. 결과별 집계·단계·일정.
  const make = async (name, data = {}) => { const id = uuid(); await save(id, 0, { name, ...data }); return id; };
  const expected = { absent:[0,0,'progress'], wrong_number:[0,0,'progress'], talked:[1,0,'confirmed'], refused:[1,0,'confirmed'], interested:[1,1,'confirmed'] };
  for (const [result, [contacts, engaged, state]] of Object.entries(expected)) {
    const id = await make('결과 ' + result);
    row = await quick(id, 1, { result });
    assert.deepEqual([row.contact_count, row.engaged_count, row.stages.contact.state, Object.keys(row.stages)], [contacts, engaged, state, ['contact']], result);
    assert.deepEqual([row.calls.count, row.calls.today, row.calls.last.result], [1, { [result]:1 }, result]);
    assert.deepEqual([row.next_action, row.next_action_on], result === 'interested' ? ['자료 발송 · 후속 연락', today] : ['', null]);
    const [activity] = (await detail(id)).activities;
    assert.deepEqual([activity.channel, activity.kind, activity.call_result, activity.salesperson], ['phone','contact',result,'Synthetic Ops']);
    assert.equal(activity.note, { absent:'부재중', wrong_number:'번호 오류', talked:'전화 완료', refused:'거절', interested:'관심 있음' }[result]);
  }
  const back = await make('다시 전화');
  await rejects(quick(back, 1, { result:'callback' }), 'ERP_INVALID_INPUT');
  await rejects(quick(back, 1, { result:'talked', next_action_on:tomorrow }), 'ERP_INVALID_INPUT');
  await rejects(quick(back, 1, { result:'callback', next_action_on:yesterday }), 'ERP_PARENT_QUICK_DATE');
  await rejects(quick(back, 1, { result:'callback', next_action_on:'내일' }), 'ERP_INVALID_INPUT');
  await rejects(quick(back, 1, { result:'없음' }), 'ERP_INVALID_INPUT');
  await rejects(quick(back, 1, { result:'talked', salesperson:'다른 사람' }), 'ERP_INVALID_INPUT');
  row = await quick(back, 1, { result:'callback', next_action_on:tomorrow, counterpart:'박가상 055-000-9999' });
  assert.deepEqual([row.next_action, row.next_action_on, row.counterpart], ['다시 전화', tomorrow, '박가상 055-000-9999']);
  row = await quick(back, row.revision, { result:'absent' });
  assert.equal(row.next_action, '다시 전화', '부재중이면 다시 걸 날을 남긴다');
  row = await quick(back, row.revision, { result:'talked' });
  assert.deepEqual([row.next_action, row.next_action_on, row.calls.count], ['', null, 3], '통화하면 다시 전화 일정을 마친다');
  const promised = await make('약속 회사', { next_action:'[고객 약속 확정] 방문', next_action_on:tomorrow });
  await rejects(quick(promised, 1, { result:'callback', next_action_on:tomorrow }), 'ERP_PARENT_QUICK_PROMISED');
  row = await quick(promised, 1, { result:'talked' });
  assert.equal(row.next_action, '[고객 약속 확정] 방문');
  row = await quick(promised, row.revision, { result:'absent', counterpart:'알아낸 담당' });
  assert.equal(row.counterpart, '알아낸 담당', '부재중이어도 알아낸 담당자를 남긴다');
  console.log('ok - 결과별 접촉 횟수, 접촉 단계, 다음 일정, 담당자');

  // 3. 협의 중 회사의 방법 기록.
  const active = await make('협의 회사', { counterpart:'기존 담당', next_action:'기존 할 일', next_action_on:tomorrow });
  let revision = 1;
  const methods = { phone:['phone','followup','',1], kakao:['other','followup','',2], mail:['mail','followup','notice',2], meeting:['other','meeting','',3], visit:['visit','meeting','',4] };
  for (const [result, [channel, kind, outcome, contacts]] of Object.entries(methods)) {
    row = await quick(active, revision, { result, note:'가상 ' + result });
    revision = row.revision;
    assert.deepEqual([row.contact_count, row.recent.channel, row.recent.kind, row.recent.outcome, row.recent.call_result], [contacts, channel, kind, outcome, ''], result);
    assert.deepEqual([row.next_action, row.counterpart, row.stages], ['기존 할 일','기존 담당',{}]);
  }
  assert.equal(row.engaged_count, 4);
  assert.deepEqual((await detail(active)).activities.map(a => a.note).slice(1, 4), ['[미팅] 가상 meeting','가상 mail','[카톡] 가상 kakao']);
  console.log('ok - 협의 중 회사의 방법 기록은 단계와 일정을 바꾸지 않는다');

  // 4. 재전송, 충돌, 권한.
  const retry = await make('재전송 회사');
  const id = uuid();
  row = await quick(retry, 1, { result:'talked', note:'한 번' }, id);
  assert.deepEqual(await quick(retry, 1, { result:'talked', note:'한 번' }, id), row);
  await rejects(quick(retry, 1, { result:'talked', note:'다름' }, id), 'ERP_REQUEST_REUSE');
  await rejects(quick(active, revision, { result:'talked', note:'한 번' }, id), 'ERP_REQUEST_REUSE');
  await rejects(quick(retry, 1, { result:'absent' }), 'ERP_REVISION_CONFLICT');
  assert.equal((await detail(retry)).activities.length, 1);
  for (const call of [quick(retry, row.revision, { result:'talked' }, uuid(), { actor:LEAD }), note(id, '메모', uuid(), { actor:LEAD }), undo(id, { actor:LEAD })])
    await rejects(call, 'ERP_FORBIDDEN');
  await assert.rejects(db.as(LEAD, 'authenticated', 'select * from private.erp_parent_quick_records'), /permission denied/);
  await assert.rejects(quick(retry, row.revision, { result:'talked' }, uuid(), { role:'anon' }), /permission denied/);

  // 5. 메모 더하기는 같은 활동에 한 번만 붙는다.
  const request = uuid();
  const contacts = row.contact_count;
  row = await note(id, ' 이어서 ', request);
  assert.deepEqual(await note(id, ' 이어서 ', request), row);
  let state = await detail(retry);
  assert.deepEqual([state.activities.length, state.activities[0].note, state.prospect.contact_count, state.prospect.quick.id], [1, '한 번\n이어서', contacts, id]);
  await rejects(note(id, '  '), 'ERP_INVALID_INPUT');
  await rejects(note(id, '가'.repeat(2000)), 'ERP_PARENT_QUICK_LONG');
  const plain = await make('메모 없는 전화');
  const plainId = uuid();
  await quick(plain, 1, { result:'talked' }, plainId);
  await note(plainId, '나중에 적음');
  assert.equal((await detail(plain)).activities[0].note, '나중에 적음', '버튼 이름만 있던 자리에 메모를 넣는다');

  // 6. 되돌리기는 저장 전 값을 되살리고 revision은 올린다.
  row = await undo(plainId);
  state = await detail(plain);
  assert.deepEqual([state.activities.length, row.stages, row.calls.count, row.contact_count, row.quick], [0, {}, 0, 0, null]);
  assert.ok(row.revision > 1);
  assert.deepEqual(await undo(plainId), row, '같은 되돌리기 재전송');
  await rejects(quick(plain, 1, { result:'talked' }, plainId), 'ERP_PARENT_QUICK_UNDONE');
  await rejects(note(plainId, '늦은 메모'), 'ERP_PARENT_QUICK_UNDONE');
  const stage = await make('단계 있던 회사', { next_action:'기존', next_action_on:tomorrow, counterpart:'기존 담당' });
  await db.rpc('erp_sales_parent_save_stage', { p_id:stage, p_revision:1, p_stage:'contact', p_state:'progress', p_on:yesterday, p_note:'직접 적은 근거' });
  const pick = "select to_jsonb(p)-'revision'-'updated_at' p, (select jsonb_agg(to_jsonb(s)) from private.erp_parent_stages s where s.prospect_id=p.id) s from private.erp_parent_prospects p where id=$1";
  const [was] = await db.query(pick, [stage]);
  const stageId = uuid();
  row = await quick(stage, 2, { result:'interested', counterpart:'새 담당', note:'관심' }, stageId);
  assert.equal(row.stages.contact.state, 'confirmed');
  await undo(stageId);
  assert.deepEqual((await db.query(pick, [stage]))[0], was);
  // 그 뒤에 바뀐 회사, 지난 날짜, 다른 사람의 기록은 되돌리지 못한다.
  row = await save(retry, state = (await detail(retry)).prospect.revision, { name:'재전송 회사', memo:'바뀜' });
  assert.equal(row.quick, null);
  await rejects(undo(id), 'ERP_PARENT_QUICK_LOCKED');
  await rejects(note(id, '메모'), 'ERP_PARENT_QUICK_LOCKED');
  const old = await make('어제 전화'), oldId = uuid();
  await quick(old, 1, { result:'talked' }, oldId);
  await db.raw(`update private.erp_parent_quick_records set recorded_at=recorded_at-interval '1 day' where id='${oldId}'`);
  assert.equal((await detail(old)).prospect.quick, null);
  await rejects(undo(oldId), 'ERP_PARENT_QUICK_LOCKED');
  await rejects(undo(uuid()), 'ERP_NOT_FOUND');
  // 감사에는 남기되 원문은 넣지 않는다.
  const audit = await db.query("select action, before_data::text||after_data::text body from public.erp_sales_history where entity_id=any($1) and action in ('append_note','undo_quick')", [[id, plainId, stageId]]);
  assert.deepEqual(audit.map(a => a.action).sort(), ['append_note','append_note','undo_quick','undo_quick']);
  assert.ok(audit.every(a => !/이어서|나중에|관심/.test(a.body)));
  assert.equal((await db.query('select removed->>\'note\' note from private.erp_parent_quick_records where id=$1', [plainId]))[0].note, '나중에 적음');
  console.log('ok - 재전송·충돌·권한, 메모 더하기, 되돌리기와 감사');
  console.log('parent quick record checks passed');
} finally { await db.close(); }
