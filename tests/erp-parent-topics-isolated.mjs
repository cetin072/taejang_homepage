// 안건별 협의와 영업자 연결의 DB 계약. 합성 자료만 쓰는 격리 PostgreSQL에서 실행한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID as uuid } from 'node:crypto';
import { createCompensationDatabase, OPS, LEAD } from './helpers/erp-parent-compensation-db.mjs';
import { TOPIC_MIGRATION } from './helpers/erp-parent-pipeline-db.mjs';

const db = await createCompensationDatabase({ topics:false });
const rejects = (promise, code) => assert.rejects(promise, error => String(error.message).includes(code), code);
const detail = async (p_id, options) => db.rpc('erp_sales_parent_detail', { p_id }, options);
const save = (p_id, p_revision, p_data) => db.rpc('erp_sales_parent_save', { p_id, p_revision, p_data });
const record = (p_prospect_id, data, p_id = uuid(), options) => db.rpc('erp_sales_parent_record_activity', { p_id, p_prospect_id,
  p_data:{ channel:'phone', kind:'followup', salesperson:'가상 수행자', counterpart:'가상 창구', note:'가상 기록', occurred_at:at(0), ...data } }, options);
const topic = (p_id, p_revision, p_data, options) => db.rpc('erp_sales_parent_save_topic', { p_id, p_revision, p_data }, options);
const link = (p_activity_id, p_revision, p_topic_id, p_side, p_title, options) => db.rpc('erp_sales_parent_link_activity',
  { p_activity_id, p_revision, p_topic_id, p_side, ...(p_title && { p_title }) }, options);
const assign = (p_prospect_id, p_data, p_id = uuid(), options) => db.rpc('erp_sales_parent_assign', { p_id, p_prospect_id, p_data }, options);
const end = (p_id, p_on, options) => db.rpc('erp_sales_parent_end_assignment', { p_id, p_on }, options);
const at = minutes => new Date(Date.now() - minutes * 60000).toISOString();
const table = name => db.query(`select * from ${name} t order by to_jsonb(t)::text`);
const kept = ['private.erp_parent_prospects','private.erp_parent_stages','public.erp_sales_assignments',
  'private.erp_parent_agreements','public.erp_sales_agents','public.erp_sales_parties'];
const snapshot = async names => Object.fromEntries(await Promise.all(names.map(async name => [name, await table(name)])));
const find = async (company, id) => (await detail(company)).topics.find(t => t.id === id);

try {
  const company = uuid(), other = uuid(), oldActivity = uuid();
  await save(company, 0, { name:'가상 협의 회사', referrer:'가상 영업자 가', next_action:'기존 할 일', next_action_on:'2027-01-05' });
  await save(other, 0, { name:'가상 다른 회사' });
  const past = { note:'안건 이전 통화', occurred_at:at(600), next_action:'기존 할 일', next_action_on:'2027-01-05' };
  await record(company, past, oldActivity);
  const client = await db.company('가상 기존 모회사');
  await db.rpc('erp_sales_assign_agent', { p_party_id:client.party.id, p_agent_id:db.agents[0].id,
    p_relationship:'management', p_starts_on:'2026-01-01', p_reason:'가상 관리' });
  await db.agreement(db.terms(client));

  const before = await snapshot([...kept, 'private.erp_parent_activities']);
  const listed = await db.rpc('erp_sales_parent_list');
  assert.equal(listed.topics, undefined);
  await db.raw(readFileSync(TOPIC_MIGRATION, 'utf8'));
  const after = await snapshot([...kept, 'private.erp_parent_activities']);
  for (const row of after['private.erp_parent_activities']) {
    assert.equal(row.topic_id, null); assert.equal(row.side, ''); assert.equal(row.next_turn, '');
    delete row.topic_id; delete row.side; delete row.next_turn;
  }
  assert.deepEqual(after, before);
  const list = await db.rpc('erp_sales_parent_list');
  assert.equal(list.topics, true);
  for (const item of list.items) {
    assert.deepEqual(item.topics, { ours:0, waiting:0, agreed:0, hold:0 });
    const { topics, agents, ...rest } = item;
    assert.deepEqual(agents, item.id === client.id ? [{ name:'가상 영업자 가', role:'management' }] : [], '원장 담당도 검색 이름에 든다');
    assert.deepEqual(rest, listed.items.find(row => row.id === item.id));
  }
  assert.equal((await db.query("select count(*)::int n from pg_proc where proname='erp_sales_parent_record_activity'"))[0].n, 1);
  let row = await record(company, past, oldActivity);
  assert.equal(row.revision, 2, '이전 화면의 재전송은 그대로 멱등이다');
  const plain = uuid();
  row = await record(company, { ...past, note:'이전 화면의 새 활동', occurred_at:at(590) }, plain);
  assert.deepEqual(row.stages, {}, '안건 없는 활동은 제안·협의를 바꾸지 않는다');
  assert.deepEqual((await db.query("select after_data from public.erp_sales_history where entity_id=$1", [plain]))[0].after_data,
    { prospect_id:company, kind:'followup', stage:'' });
  await rejects(record(company, { note:'가'.repeat(501) }), 'ERP_INVALID_INPUT');
  console.log('ok - 기존 회사·활동·단계·담당·약정 보존, 이전 화면 호출 호환');

  const people = uuid(), firstId = uuid();
  const first = { topic_id:people, topic_title:'참여 인원', side:'them', kind:'reply', outcome:'discussion', note:'첫 줄\n' + '가'.repeat(1990),
    occurred_at:at(500), expected_revision:row.revision };
  const contacts = row.contact_count;
  row = await record(company, first, firstId);
  assert.equal(row.revision, first.expected_revision + 3, '활동 한 건과 접촉·제안 협의 단계');
  assert.equal(row.stages.review.state, 'progress');
  assert.equal(row.contact_count, contacts + 1);
  assert.deepEqual([row.next_action, row.next_action_on], ['기존 할 일','2027-01-05'], '할 일을 보내지 않으면 유지한다');
  assert.deepEqual(row.topics, { ours:1, waiting:0, agreed:0, hold:0 });
  assert.deepEqual(await record(company, first, firstId), row);
  for (const patch of [{ topic_title:'다른 제목' }, { topic_status:'hold' }, { topic_conclusion:'다른 결론' }, { side:'us', outcome:'' }]) {
    await rejects(record(company, { ...first, ...patch }, firstId), 'ERP_REQUEST_REUSE');
  }
  assert.equal((await db.query('select count(*)::int n from private.erp_parent_topics'))[0].n, 1);
  console.log('ok - 새 안건과 첫 기록을 한 번에 저장, 같은 요청 재시도와 다른 내용 재사용 거절, 여러 줄 2000자');

  const stateBefore = await snapshot(['private.erp_parent_topics','private.erp_parent_activities','private.erp_parent_prospects']);
  const fresh = { topic_id:uuid(), topic_title:'새 안건', side:'them' };
  for (const [data, code] of [[{ ...fresh, topic_title:' 참여  인원 ' }, 'ERP_PARENT_TOPIC_DUPLICATE'],
    [{ ...fresh, expected_revision:1 }, 'ERP_REVISION_CONFLICT'], [{ ...fresh, note:' ' }, 'ERP_INVALID_INPUT'],
    [{ ...fresh, note:'가'.repeat(2001) }, 'ERP_INVALID_INPUT'], [{ ...fresh, topic_status:'agreed' }, 'ERP_PARENT_CONCLUSION_REQUIRED'],
    [{ ...fresh, side:'' }, 'ERP_INVALID_INPUT'], [{ side:'them' }, 'ERP_INVALID_INPUT'], [{ topic_title:'안건 ID 없음' }, 'ERP_INVALID_INPUT'],
    [{ ...fresh, side:'internal' }, 'ERP_INVALID_INPUT'], [{ ...fresh, kind:'report' }, 'ERP_INVALID_INPUT'],
    [{ ...fresh, outcome:'attempt' }, 'ERP_INVALID_INPUT'], [{ topic_id:uuid(), side:'them' }, 'ERP_NOT_FOUND'],
    [{ topic_id:people, topic_title:'참여 인원', side:'them' }, 'ERP_REQUEST_REUSE']]) await rejects(record(company, data), code);
  await rejects(record(other, { topic_id:people, side:'them' }), 'ERP_NOT_FOUND');
  assert.deepEqual(await snapshot(Object.keys(stateBefore)), stateBefore);
  console.log('ok - 기록이 실패하면 안건도 남지 않고 다른 회사의 안건에는 기록할 수 없음');

  const say = async (side, minutes, data = {}) => {
    row = await record(company, { topic_id:people, side, occurred_at:at(minutes), ...(side === 'internal' && { kind:'report' }), ...data });
    return (await find(company, people)).state;
  };
  const count = () => row.contact_count;
  let n = count();
  assert.equal(await say('us', 400, { channel:'mail' }), 'waiting');
  assert.equal(count(), n, '우리 쪽 발송은 접촉이 아니다');
  assert.equal((await detail(company)).activities.find(a => a.side === 'us').outcome, 'notice');
  assert.equal(await say('internal', 300), 'waiting', '내부 메모는 차례를 바꾸지 않는다');
  assert.equal(count(), n, '내부 메모는 접촉이 아니다');
  assert.equal(await say('them', 200, { channel:'mail', kind:'reply' }), 'ours');
  assert.equal(count(), n + 1, '상대 의견 수신은 접촉이다');
  assert.equal(await say('us', 100, { outcome:'discussion' }), 'waiting');
  assert.equal(count(), n + 2, '우리 답변이라도 통화는 접촉이다');
  assert.equal(await say('them', 450), 'waiting', '늦게 입력한 지난 기록은 현재 차례를 바꾸지 않는다');
  assert.deepEqual((await db.rpc('erp_sales_parent_list')).items.find(i => i.id === company).topics, row.topics);
  row = await record(company, { topic_id:people, side:'us', channel:'mail', next_action:'회신 확인', next_action_on:'2027-01-10' });
  assert.equal(row.next_action, '회신 확인');
  console.log('ok - 마지막 방향으로 차례 계산, 내부 메모·발송 제외와 상대 의견 접촉 집계');

  await db.rpc('erp_sales_parent_save_stage', { p_id:other, p_revision:1, p_stage:'review', p_state:'confirmed', p_on:db.today, p_note:'가상 근거' });
  const review = (await detail(other)).prospect.stages.review;
  const otherTopic = uuid();
  await record(other, { topic_id:otherTopic, topic_title:'계약 문구', side:'us', channel:'mail', topic_conclusion:'초안 검토', topic_status:'hold' });
  assert.deepEqual((await detail(other)).prospect.stages.review, review, '이미 확인한 단계는 바꾸지 않는다');
  assert.deepEqual((await detail(other)).prospect.topics, { ours:0, waiting:0, agreed:0, hold:1 });
  console.log('ok - 제안·협의는 미착수일 때만 진행으로 변경');

  let current = await find(company, people);
  await rejects(topic(people, current.revision, { status:'agreed' }), 'ERP_PARENT_CONCLUSION_REQUIRED');
  const agree = { status:'agreed', conclusion:'2명 참여' };
  row = await topic(people, current.revision, agree);
  assert.deepEqual(row.topics, { ours:0, waiting:0, agreed:1, hold:0 });
  assert.equal(row.stages.review.state, 'progress', '모두 합의해도 단계는 자동으로 확인되지 않는다');
  assert.deepEqual(await topic(people, current.revision, agree), row, '응답을 놓친 같은 요청');
  await rejects(topic(people, current.revision, { status:'hold' }), 'ERP_REVISION_CONFLICT');
  current = await find(company, people);
  for (const bad of [{}, { status:'done' }, { title:'' }, { title:null }, { owner:'x' }, { conclusion:'가'.repeat(301) }]) {
    await rejects(topic(people, current.revision, bad), 'ERP_INVALID_INPUT');
  }
  row = await record(company, { topic_id:people, side:'them', topic_status:'open', topic_conclusion:'3명으로 다시 요청' });
  assert.equal((await find(company, people)).state, 'ours', '합의한 안건을 기록하면서 다시 연다');
  const events = async () => (await detail(company)).topic_events.filter(e => e.topic_id === people);
  assert.deepEqual((await events()).map(e => [e.from_status, e.status, e.conclusion, e.by]),
    [['open','agreed','2명 참여','Synthetic Ops'], ['agreed','open','3명으로 다시 요청','Synthetic Ops']], '합의와 재협의가 차례로 남는다');

  // 차례는 기록할 때 지정하거나 기록 없이 바꿀 수 있고, 뒤의 새 기록이 다시 정한다.
  row = await record(company, { topic_id:people, side:'them', next_turn:'waiting', note:'다음 주에 답을 주겠다고 함' });
  current = await find(company, people);
  assert.deepEqual([current.state, current.last_side], ['waiting','them']);
  const turnBack = { turn:'ours', reason:'우리가 먼저 자료 준비' };
  const turned = await topic(people, current.revision, turnBack);
  assert.deepEqual(await topic(people, current.revision, turnBack), turned, '응답을 놓친 차례 변경');
  await rejects(topic(people, current.revision, { ...turnBack, reason:'다른 사유' }), 'ERP_REVISION_CONFLICT');
  assert.equal(turned.contact_count, row.contact_count);
  assert.equal(turned.topics.ours, 1);
  current = await find(company, people);
  assert.equal(current.state, 'ours');
  assert.deepEqual((await events()).at(-1).turn + (await events()).at(-1).reason, 'ours우리가 먼저 자료 준비');
  await record(company, { topic_id:people, side:'us', channel:'mail', occurred_at:at(90) });
  assert.equal((await find(company, people)).state, 'ours', '늦게 입력한 지난 기록은 직접 바꾼 차례를 덮지 않는다');
  await record(company, { topic_id:people, side:'us', channel:'mail', occurred_at:at(0) });
  assert.equal((await find(company, people)).state, 'waiting', '새 기록이 차례를 다시 정한다');
  await rejects(topic(people, current.revision, { reason:'바뀐 것 없음' }), 'ERP_PARENT_TOPIC_UNCHANGED');
  await rejects(topic(people, current.revision, { status:'hold', turn:'ours' }), 'ERP_INVALID_INPUT');
  await rejects(topic(people, current.revision, { turn:'x' }), 'ERP_INVALID_INPUT');
  await rejects(record(company, { topic_id:people, side:'internal', kind:'report', next_turn:'ours' }), 'ERP_INVALID_INPUT');
  await rejects(record(company, { next_turn:'ours' }), 'ERP_INVALID_INPUT');
  await topic(people, current.revision, { status:'agreed', conclusion:'3명 참여', reason:'상대 승인' });
  assert.ok((await find(company, people)).agreed_at);
  row = await topic(people, current.revision + 1, { status:'open', turn:'ours' });
  assert.equal((await find(company, people)).state, 'ours');
  assert.equal((await find(company, people)).agreed_at, null);
  for (const change of ['update private.erp_parent_topic_events set reason=\'x\'', 'delete from private.erp_parent_topic_events']) {
    await rejects(db.raw(change), 'ERP_HISTORY_IMMUTABLE');
  }
  console.log('ok - 다음 차례 지정, 기록 없는 차례 변경, 합의일과 추가 전용 변경 이력');
  const audits = await db.query("select * from public.erp_sales_history where entity_kind in ('parent_topic','parent_activity')");
  assert.ok(audits.length > 10);
  assert.doesNotMatch(JSON.stringify(audits), /참여 인원|2명 참여|3명|첫 줄|자료 준비|상대 승인/, '감사에는 원문을 복제하지 않는다');
  console.log('ok - 합의·보류·다시 열기, 결론 필수, revision 충돌과 감사 원문 제외');

  const original = async () => (({ topic_id, side, next_turn, ...a }) => a)((await db.query('select * from private.erp_parent_activities where id=$1', [oldActivity]))[0]);
  const origin = await original(), price = uuid();
  await rejects(link(oldActivity, row.revision - 1, people, 'them'), 'ERP_REVISION_CONFLICT');
  await rejects(link(oldActivity, row.revision, otherTopic, 'them'), 'ERP_NOT_FOUND');
  await rejects(link(oldActivity, row.revision, null, 'them'), 'ERP_INVALID_INPUT');
  await rejects(link(uuid(), 1, people, 'them'), 'ERP_NOT_FOUND');
  const linked = await link(oldActivity, row.revision, price, 'us', '월 용역비');
  assert.equal(linked.contact_count, row.contact_count, '연결은 접촉 집계를 바꾸지 않는다');
  assert.deepEqual(linked.stages, row.stages);
  assert.deepEqual(await link(oldActivity, row.revision, price, 'us', '월 용역비'), linked);
  assert.equal((await find(company, price)).state, 'waiting');
  assert.deepEqual(await original(), origin);
  row = await link(oldActivity, linked.revision, null, '');
  assert.equal((await find(company, price)).state, 'ours');
  assert.deepEqual(await original(), origin);
  assert.equal((await db.query("select count(*)::int n from public.erp_sales_history where entity_id=$1 and action='link_topic'", [oldActivity]))[0].n, 2);
  console.log('ok - 기존 활동의 안건 연결·해제는 원문과 집계를 바꾸지 않고 감사에 남음');

  const [ga, na] = db.agents, linkId = uuid();
  assert.deepEqual((await detail(company)).referrer_agent, { id:ga.id, name:ga.name });
  assert.deepEqual((await detail(company)).assignments, [], '이름이 같아도 자동으로 연결하지 않는다');
  const untouched = await snapshot(kept.slice(2));
  const referral = { agent_id:ga.id, role:'referral', starts_on:'2026-12-01', memo:'가상 소개' };
  await assign(company, referral, linkId);
  assert.equal((await assign(company, referral, linkId)).assignments.length, 1);
  await rejects(assign(company, { ...referral, memo:'다름' }, linkId), 'ERP_REQUEST_REUSE');
  await rejects(assign(company, referral), 'ERP_PARENT_ASSIGNMENT_DUPLICATE');
  await assign(company, { ...referral, role:'sales' });
  let state = await assign(company, { ...referral, agent_id:na.id });
  assert.equal(state.assignments.length, 3, '여러 명과 여러 역할');
  for (const patch of [{ role:'support' }, { starts_on:'2999-01-01' }, { starts_on:'' }, { agent_id:'' }]) {
    await rejects(assign(company, { ...referral, ...patch }), 'ERP_INVALID_INPUT');
  }
  await rejects(assign(company, { ...referral, agent_id:uuid() }), 'ERP_PARENT_AGENT');
  await rejects(end(linkId, '2026-11-30'), 'ERP_PARENT_ASSIGNMENT_DATE');
  await rejects(end(linkId, '2999-01-01'), 'ERP_PARENT_ASSIGNMENT_DATE');
  await end(linkId, '2026-12-10');
  await end(linkId, '2026-12-10');
  await rejects(end(linkId, '2026-12-11'), 'ERP_PARENT_ASSIGNMENT_ENDED');
  state = await assign(company, { ...referral, starts_on:'2026-12-20' });
  assert.equal(state.assignments.filter(a => a.agent_id === ga.id && a.role === 'referral').length, 2, '종료한 뒤 다시 연결');
  assert.equal(state.assignments.at(-1).ends_on, '2026-12-10', '종료한 이력은 남는다');
  // 역할 변경은 종료와 새 연결이 함께 남거나 함께 실패한다.
  const change = (p_id, p_new_id, p_role, p_on, options) => db.rpc('erp_sales_parent_change_assignment', { p_id, p_new_id, p_role, p_on }, options);
  const links = async () => (await detail(company)).assignments;
  const sales = (await links()).find(a => !a.ends_on && a.role === 'sales'), moved = uuid();
  const beforeChange = await links();
  await rejects(change(sales.id, uuid(), 'referral', db.today), 'ERP_PARENT_ASSIGNMENT_DUPLICATE');
  await rejects(change(sales.id, uuid(), 'sales', db.today), 'ERP_INVALID_INPUT');
  await rejects(change(sales.id, uuid(), 'management', '2999-01-01'), 'ERP_PARENT_ASSIGNMENT_DATE');
  assert.deepEqual(await links(), beforeChange, '실패하면 기존 연결도 종료되지 않는다');
  state = await change(sales.id, moved, 'management', db.today);
  assert.deepEqual(await change(sales.id, moved, 'management', db.today), state, '같은 요청 재시도');
  assert.equal(state.assignments.length, beforeChange.length + 1);
  assert.equal(state.assignments.find(a => a.id === sales.id).ends_on, db.today);
  const created = state.assignments.find(a => a.id === moved);
  assert.deepEqual([created.agent_id, created.role, created.starts_on, created.memo], [ga.id, 'management', db.today, sales.memo]);
  await rejects(change(sales.id, uuid(), 'management', db.today), 'ERP_PARENT_ASSIGNMENT_ENDED');
  assert.deepEqual(state.prospect.agents, [{ name:ga.name, role:'management' }, { name:ga.name, role:'referral' }, { name:na.name, role:'referral' }]);
  assert.deepEqual(await snapshot(kept.slice(2)), untouched);
  console.log('ok - 영업자 역할별 연결, 진행 중 중복 차단, 종료 이력, 약정·거래처 담당 불변');

  await assign(client.id, { agent_id:na.id, role:'management', starts_on:'2026-12-01' });
  await db.raw(`update private.erp_parent_prospects set status='closed',status_note='기존 모회사' where id='${client.id}'`);
  const agents = await db.rpc('erp_sales_parent_agents');
  const mine = agent => agents.links.filter(l => l.agent_id === agent.id && l.prospect_id === client.id).map(l => [l.source, l.role]);
  assert.deepEqual(mine(ga), [['ledger','management']]);
  assert.deepEqual(mine(na), [['company','management']]);
  assert.deepEqual(agents.agreements, [{ prospect_id:client.id, agent_id:ga.id, status:'draft', roles:['referral','sales'] }]);
  const existing = await detail(client.id);
  assert.deepEqual(existing.agreement_people, [{ agent_id:ga.id, name:ga.name, status:'draft', roles:['referral','sales'] }]);
  assert.doesNotMatch(JSON.stringify(existing), /"value"|"cap"|2000000/);
  // 기존 모회사에도 관리 기록을 남길 수 있고 상태·단계·일정은 그대로다.
  const managed = await record(client.id, { note:'가상 관리 통화', next_action:existing.prospect.next_action, next_action_on:existing.prospect.next_action_on });
  assert.deepEqual([managed.status, managed.status_note, managed.stages, managed.next_action], ['closed','기존 모회사',existing.prospect.stages,existing.prospect.next_action]);
  assert.doesNotMatch(JSON.stringify(agents), /"value"|"cap"|2000000/, '금액은 약정 조회에서만 본다');
  assert.equal(agents.agents.find(a => a.id === ga.id).last_activity_at, null);
  await record(company, { salesperson:ga.name, occurred_at:at(30) });
  const active = async () => (await db.rpc('erp_sales_parent_agents')).agents.find(a => a.id === ga.id).last_activity_at;
  assert.ok(await active());
  await db.rpc('erp_sales_save_master', { p_kind:'agent', p_data:{ name:ga.name } });
  assert.equal(await active(), null, '동명이인이면 활동을 추정하지 않는다');
  assert.equal((await detail(company)).referrer_agent, null);
  assert.equal((await detail(company)).referrer_matches, 2);
  console.log('ok - 영업자별 기존 모회사 포함 목록, 출처 구분과 약정 유무');

  const ready = await db.company('가상 등재 회사');
  await assign(ready.id, { agent_id:na.id, role:'sales', starts_on:'2026-12-01' });
  await record(ready.id, { topic_id:uuid(), topic_title:'시작 시기', side:'them' });
  const documents = (await db.rpc('erp_sales_parent_list')).documents;
  await db.raw('update public.monthly_client_document_company_defaults set equity_share=equity_share*0.9');
  const registered = await db.rpc('erp_sales_parent_register_client', { p_id:ready.id, p_revision:(await detail(ready.id)).prospect.revision,
    p_data:{ key:'가상등재', name:'가상 등재 회사', share:1, cap:3, pay:30, seq:documents.next_sequence, start:documents.start_month } });
  assert.ok(registered);
  const later = await detail(ready.id);
  assert.equal(later.prospect.document_company_id, 'parent-' + ready.id);
  assert.equal(later.assignments[0].agent_id, na.id);
  assert.equal(later.topics.length, 1);
  await assign(ready.id, { agent_id:na.id, role:'management', starts_on:db.today });
  console.log('ok - 월간 서류 등재 뒤에도 같은 회사에 안건과 영업자 연결 유지');

  const lead = { actor:LEAD }, anon = { actor:null, role:'anon' };
  for (const [options, code] of [[lead, 'ERP_FORBIDDEN'], [anon, 'permission denied']]) {
    await rejects(topic(people, 1, { status:'hold' }, options), code);
    await rejects(link(oldActivity, 1, people, 'them', undefined, options), code);
    await rejects(assign(company, referral, uuid(), options), code);
    await rejects(end(linkId, '2026-12-10', options), code);
    await rejects(change(linkId, uuid(), 'management', '2026-12-10', options), code);
    await rejects(db.rpc('erp_sales_parent_agents', {}, options), code);
  }
  for (const name of ['erp_parent_topics','erp_parent_topic_events','erp_parent_assignments']) {
    await rejects(db.as(OPS, 'authenticated', 'select * from private.' + name), 'permission denied');
    assert.equal((await db.query(`select relrowsecurity from pg_class where oid='private.${name}'::regclass`))[0].relrowsecurity, true);
  }
  for (const name of ['erp_parent_topic_rows(uuid)','erp_parent_agreement_people()','erp_parent_topic_put(uuid,uuid,boolean,text,text,text,timestamp with time zone,text,text)']) {
    assert.equal((await db.query('select has_function_privilege($1,$2,$3) ok', ['authenticated','private.' + name,'execute']))[0].ok, false);
  }
  console.log('ok - 다른 역할·익명·직접 표 접근 차단');
} finally { await db.close(); }
