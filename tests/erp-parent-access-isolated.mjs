// 모회사 유치 현황만 볼 사람 지정의 DB 계약. 합성 자료만 쓰는 격리 PostgreSQL에서 실행한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID as uuid } from 'node:crypto';
import { createCompensationDatabase, OPS, LEAD, WORKER, EXTERNAL } from './helpers/erp-parent-compensation-db.mjs';
import { ACCESS_MIGRATION, QUICK_MIGRATION, TOPIC_MIGRATION, MEMO_GROUP_MIGRATION, HANDOFF_MIGRATION } from './helpers/erp-parent-pipeline-db.mjs';

const db = await createCompensationDatabase({ topics:false });
const lead = { actor:LEAD };
const rejects = (promise, code) => assert.rejects(promise, error => String(error.message).includes(code), code);
const denied = promise => rejects(promise, 'ERP_FORBIDDEN');
const save = (p_id, p_revision, p_data, options) => db.rpc('erp_sales_parent_save', { p_id, p_revision, p_data }, options);
const list = options => db.rpc('erp_sales_parent_list', {}, options);
const detail = (p_id, options) => db.rpc('erp_sales_parent_detail', { p_id }, options);
const access = options => db.rpc('erp_sales_parent_access', {}, options);
const set = (p_profile_id, p_level, p_expected = null, options) => db.rpc('erp_sales_parent_set_access', { p_profile_id, p_level, p_expected }, options);
const menu = async actor => (await db.as(actor, 'authenticated', 'select public.get_my_menu_authority() as result'))[0].result;
const grantOf = async id => (await access()).grants.find(g => g.profile_id === id);
const quick = (p_prospect_id, p_revision, p_data, options, p_id = uuid()) =>
  db.rpc('erp_sales_parent_quick_record', { p_id, p_prospect_id, p_revision, p_data }, options);
const note = (p_id, p_note, options) => db.rpc('erp_sales_parent_quick_note', { p_id, p_request:uuid(), p_note }, options);
const undo = (p_id, options) => db.rpc('erp_sales_parent_quick_undo', { p_id }, options);
const record = (p_prospect_id, options, data = {}) => db.rpc('erp_sales_parent_record_activity', { p_id:uuid(), p_prospect_id,
  p_data:{ channel:'phone', kind:'followup', salesperson:'가상 수행자', counterpart:'가상 창구', note:'가상 통화',
    occurred_at:new Date(Date.now() - 60000).toISOString(), ...data } }, options);

try {
  // 운영에 올리는 순서 그대로 적용한다.
  for (const file of [TOPIC_MIGRATION, QUICK_MIGRATION]) await db.raw(readFileSync(file, 'utf8'));
  await db.raw(`create table public.positions(id uuid primary key default gen_random_uuid(),name text);
    alter table public.profiles add column position_id uuid references public.positions(id);
    insert into public.positions(name) values('가상 팀장');
    update public.profiles set position_id=(select id from public.positions) where id='${LEAD}';`);
  const agent = await db.rpc('erp_sales_save_master', { p_kind:'agent', p_data:{ name:'가상 영업자 다', phone:'000', memo:'가상 보상 메모' } });
  const client = await db.company('가상 계약사');
  const id = client.id;
  const first = (await detail(id)).prospect;
  await save(id, first.revision, { ...first, reward_candidate:'가상 대상자', phone:'055-000-1234' });
  const ownerCall = uuid();
  await quick(id, (await detail(id)).prospect.revision, { result:'talked', note:'운영총괄 통화' }, {}, ownerCall);
  await db.agreement(db.terms(client));
  const revision = async () => (await detail(id)).prospect.revision;
  const strip = value => { const { access_manager, ...rest } = value; return rest; };
  const reads = async () => [strip(await list()), await detail(id), strip(await db.rpc('erp_sales_parent_agents', {})),
    await db.rpc('erp_sales_parent_materials', { p_id:id })];

  const before = await reads();
  const grants = await db.query(`select p.oid::regprocedure::text name, p.proacl::text acl, p.prosecdef, p.provolatile from pg_proc p
    where p.proname like 'erp_sales_parent%' order by 1`);
  const sql = readFileSync(ACCESS_MIGRATION, 'utf8');
  // 예상한 권한 확인이 없는 함수가 있으면 표와 함수가 하나도 남지 않는다.
  const [{ def }] = await db.query("select pg_get_functiondef('public.erp_sales_parent_materials(uuid)'::regprocedure) def");
  await db.raw(def.replace("private.erp_sales_guard('read')", "private.erp_sales_guard( 'read')"));
  await rejects(db.raw(sql), 'ERP_PARENT_ACCESS_PATCH');
  await db.raw('rollback');
  assert.equal((await db.query("select to_regclass('private.erp_parent_access') t"))[0].t, null);
  await db.raw(def);
  await db.raw(sql);
  assert.deepEqual(await reads(), before, '운영총괄의 응답은 그대로다');
  assert.equal((await list()).access_manager, true);
  assert.deepEqual((await db.query(`select p.oid::regprocedure::text name, p.proacl::text acl, p.prosecdef, p.provolatile from pg_proc p
    where p.proname like 'erp_sales_parent%' and p.proname not in ('erp_sales_parent_access','erp_sales_parent_set_access') order by 1`)), grants);
  console.log('ok - 권한 확인만 정확히 교체, 예상과 다르면 전체 취소, 운영총괄 응답·함수 권한 불변');

  const quickDenied = async () => {
    const now = await revision();
    await denied(quick(id, now, { result:'talked' }, lead));
    await denied(note(ownerCall, '메모', lead));
    await denied(undo(ownerCall, lead));
    assert.equal(await revision(), now);
  };
  await quickDenied();
  // 지정 전, 권한 없는 지정, 지정할 수 없는 계정.
  await denied(list(lead));
  assert.deepEqual((await menu(LEAD)).decisions, []);
  await denied(access(lead));
  await denied(set(LEAD, 'record', null, lead));
  await rejects(db.rpc('erp_sales_parent_access', {}, { actor:LEAD, role:'anon' }), 'permission denied');
  await rejects(db.as(LEAD, 'authenticated', 'select * from private.erp_parent_access'), 'permission denied');
  assert.deepEqual((await access()).accounts.map(a => [a.id, a.position]), [[LEAD, '가상 팀장'], [WORKER, '']]);
  await rejects(set(EXTERNAL, 'view'), 'ERP_PARENT_ACCESS_TARGET');
  await rejects(set(OPS, 'view'), 'ERP_PARENT_ACCESS_TARGET');
  await rejects(set(uuid(), 'view'), 'ERP_NOT_FOUND');
  await rejects(set(LEAD, 'admin'), 'ERP_INVALID_INPUT');
  console.log('ok - 미지정·익명·직접 표 접근 차단, 지정은 운영총괄만, 활동 중인 직원만');

  // 보기만.
  await set(LEAD, 'view');
  await set(LEAD, 'view');
  const view = await list(lead);
  assert.equal(view.can_write, false);
  assert.equal(view.limited, true);
  assert.equal(view.access_manager, undefined);
  assert.equal(view.documents, null);
  assert.deepEqual(view.parties, []);
  assert.equal(view.items.length, before[0].items.length);
  // 바로 기록이 더한 번호와 최근 기록은 그대로 보이고, 한 줄에는 약속한 항목만 있다.
  const shownRow = view.items.find(item => item.id === id);
  const ownerRow = before[0].items.find(item => item.id === id);
  assert.deepEqual([shownRow.phone, shownRow.recent.note, shownRow.calls.count, shownRow.quick], ['055-000-1234', '운영총괄 통화', 1, null]);
  assert.equal(ownerRow.reward_candidate, '가상 대상자');
  assert.deepEqual(shownRow, { ...ownerRow, reward_candidate:'', quick:null });
  const seen = await detail(id, lead);
  assert.deepEqual(seen.agreement_people, []);
  assert.equal(before[1].agreement_people.length > 0, true);
  const agents = await db.rpc('erp_sales_parent_agents', {}, lead);
  assert.equal(agents.agents.find(a => a.id === agent.id).memo, '');
  assert.deepEqual(agents.agreements, []);
  assert.deepEqual(agents.agents.map(a => a.id), before[2].agents.map(a => a.id));
  for (const answer of [view, seen, agents]) assert.doesNotMatch(JSON.stringify(answer), /가상 대상자|가상 보상 메모/);
  await db.rpc('erp_sales_parent_materials', { p_id:id }, lead);
  const authority = await menu(LEAD);
  assert.equal(authority.can_manage, false);
  assert.deepEqual(authority.decisions.map(d => [d.menu_key, d.allowed]), [['crm.parent_pipeline', true]]);
  assert.deepEqual((await menu(WORKER)).decisions, []);
  await denied(record(id, lead));
  await denied(save(id, await revision(), { name:'변경' }, lead));
  await quickDenied();
  console.log('ok - 보기만: 목록·상세·자료·영업자 조회와 메뉴 하나, 보상·원장·서류 정보 제외, 저장 차단');

  // 기록까지. 이전 지정을 보지 못한 화면의 변경은 거절한다.
  await rejects(set(LEAD, 'record'), 'ERP_REVISION_CONFLICT');
  await set(LEAD, 'record', (await grantOf(LEAD)).id);
  assert.equal((await list(lead)).can_write, true);
  // 바로 기록: 전화 완료, 메모 추가, 되돌리기. 수행자는 로그인한 본인이다.
  await rejects(note(ownerCall, '남의 기록', lead), 'ERP_PARENT_QUICK_LOCKED');
  await rejects(undo(ownerCall, lead), 'ERP_PARENT_QUICK_LOCKED');
  const start = (await detail(id)).prospect;
  const [{ name }] = await db.query('select display_name name from public.profiles where id=$1', [LEAD]);
  await rejects(quick(id, start.revision, { result:'talked', salesperson:'다른 사람' }, lead), 'ERP_INVALID_INPUT');
  const call = uuid();
  const called = await quick(id, start.revision, { result:'talked', note:'지정된 사람 통화' }, lead, call);
  assert.deepEqual([called.reward_candidate, called.quick.id, called.recent.salesperson, called.calls.count], ['', call, name, start.calls.count + 1]);
  assert.deepEqual(await db.query('select recorded_by from private.erp_parent_activities where id=$1 union select recorded_by from private.erp_parent_quick_records where id=$1', [call]), [{ recorded_by:LEAD }]);
  const noted = await note(call, '덧붙임', lead);
  assert.deepEqual([noted.reward_candidate, noted.recent.note], ['', '지정된 사람 통화\n덧붙임']);
  // 운영총괄도 다른 사람의 기록은 고치거나 되돌리지 못한다.
  assert.equal((await detail(id)).prospect.quick, null);
  await rejects(note(call, '남의 기록'), 'ERP_PARENT_QUICK_LOCKED');
  await rejects(undo(call), 'ERP_PARENT_QUICK_LOCKED');
  const undone = await undo(call, lead);
  assert.deepEqual([undone.reward_candidate, undone.calls.count, undone.recent.note, undone.stages], ['', start.calls.count, '운영총괄 통화', start.stages]);
  assert.equal((await detail(id)).prospect.reward_candidate, '가상 대상자');
  assert.deepEqual(await db.query("select action, actor_id from public.erp_sales_history where entity_id=$1 and action in ('append_note','undo_quick') order by id", [call]),
    [{ action:'append_note', actor_id:LEAD }, { action:'undo_quick', actor_id:LEAD }]);
  console.log('ok - 바로 기록: 전화 완료·메모 추가·되돌리기는 본인 기록만, 수행자는 로그인한 사람');
  const topic = uuid();
  const row = await record(id, lead, { kind:'reply', topic_id:topic, side:'them', topic_title:'가상 안건' });
  assert.equal(row.reward_candidate, '');
  const loose = uuid();
  await db.rpc('erp_sales_parent_record_activity', { p_id:loose, p_prospect_id:id, p_data:{ channel:'phone', kind:'followup',
    salesperson:'가상 수행자', note:'안건 없는 통화', occurred_at:new Date(Date.now() - 120000).toISOString() } }, lead);
  await db.rpc('erp_sales_parent_link_activity', { p_activity_id:loose, p_revision:await revision(), p_topic_id:topic, p_side:'us' }, lead);
  await db.rpc('erp_sales_parent_save_topic', { p_id:topic, p_revision:1, p_data:{ conclusion:'가상 결론', status:'agreed' } }, lead);
  await db.rpc('erp_sales_parent_save_stage', { p_id:id, p_revision:await revision(), p_stage:'inclusion', p_state:'progress', p_on:null, p_note:'' }, lead);
  await db.rpc('erp_sales_parent_save_materials', { p_id:id, p_revision:0, p_draft:{} }, lead);
  const seenRow = (await detail(id, lead)).prospect;
  await save(id, seenRow.revision, { ...seenRow, owner:'가상 실무', party_id:null, reward_candidate:'바꾼 대상자' }, lead);
  let kept = (await detail(id)).prospect;
  assert.deepEqual([kept.owner, kept.party_id, kept.reward_candidate], ['가상 실무', client.party.id, '가상 대상자']);
  const added = uuid();
  await save(added, 0, { name:'가상 새 회사', party_id:client.party.id, reward_candidate:'몰래' }, lead);
  kept = (await detail(added)).prospect;
  assert.deepEqual([kept.name, kept.party_id, kept.reward_candidate], ['가상 새 회사', null, '']);
  assert.equal((await db.query('select count(*)::int n from private.erp_parent_activities where recorded_by=$1', [LEAD]))[0].n, 2);
  console.log('ok - 기록까지: 활동·협의·단계·회사 정보·자료 저장, 거래처 연결과 영업비 대상자는 보존');

  // 독립 메모·수동 분류: 운영 담당자, 기록 권한, 보기 전용, 익명 경계를 확인한다.
  await db.raw(readFileSync(MEMO_GROUP_MIGRATION, 'utf8'));
  await db.raw(readFileSync(HANDOFF_MIGRATION, 'utf8'));
  const memoId = uuid();
  const memoCompany = uuid();
  await save(memoCompany, 0, { name:'가상 재개사', status:'hold', status_note:'고용 충족 확인',
    employment_status:'fulfilled', phone:'055-000-1111', next_action:'고용 충족 여부 재확인', next_action_on:'2027-06-28' });
  const mcDetail = () => detail(memoCompany);
  const beforeMemo = await mcDetail();
  const memoParams = { p_id:memoId, p_prospect_id:memoCompany, p_revision:beforeMemo.prospect.revision, p_note:'경비실 번호 수정', p_stage:'review' };
  const memoSave = (params, options) => db.rpc('erp_sales_parent_memo_save', params, options);
  const groupSave = (params, options) => db.rpc('erp_sales_parent_set_group', params, options);
  await memoSave(memoParams, lead);
  await memoSave(memoParams, lead);
  await rejects(memoSave(memoParams), 'ERP_REQUEST_REUSE');
  await rejects(memoSave({ ...memoParams, p_note:'다른 내용' }, lead), 'ERP_REQUEST_REUSE');
  const noteState = await mcDetail();
  assert.equal(noteState.activities.length, 1);
  assert.equal(noteState.activities[0].note, '[메모] 경비실 번호 수정');
  assert.equal(noteState.activities[0].salesperson, name);
  assert.equal(noteState.activities[0].call_result, '');
  assert.equal(noteState.activities[0].stage, 'review');
  await rejects(memoSave({ ...memoParams, p_stage:'contract' }, lead), 'ERP_REQUEST_REUSE');
  await rejects(memoSave({ ...memoParams, p_id:uuid(), p_stage:'invalid' }, lead), 'ERP_INVALID_INPUT');
  for (const key of ['calls','contact_count','engaged_count','stages','counterpart','status','next_action','next_action_on','employment_status','phone','memo'])
    assert.deepEqual(noteState.prospect[key], beforeMemo.prospect[key], key);
  const groupParams = { p_id:memoCompany, p_revision:noteState.prospect.revision, p_group:'mail', p_reason:'', p_recheck:false };
  await rejects(groupSave(groupParams, lead), 'ERP_PARENT_RECHECK_REQUIRED');
  await denied(groupSave(groupParams, { actor:WORKER }));
  await denied(memoSave({ ...memoParams, p_id:uuid() }, { actor:WORKER }));
  await rejects(memoSave({ ...memoParams, p_id:uuid() }, { actor:LEAD, role:'anon' }), 'permission denied');
  await rejects(groupSave(groupParams, { actor:LEAD, role:'anon' }), 'permission denied');
  await db.rpc('erp_sales_parent_set_access',{ p_profile_id:WORKER, p_level:'view', p_expected:null });
  await denied(groupSave(groupParams, { actor:WORKER }));
  await denied(memoSave({ ...memoParams, p_id:uuid() }, { actor:WORKER }));
  await db.rpc('erp_sales_parent_set_access',{ p_profile_id:WORKER, p_level:null, p_expected:(await grantOf(WORKER)).id });
  const reopened = await groupSave({ ...groupParams, p_recheck:true }, lead);
  assert.equal(reopened.work_group, 'mail');
  assert.equal(reopened.status, 'active');
  assert.equal(reopened.employment_status, 'unknown');
  assert.equal(reopened.status_note, '고용 충족 확인');
  assert.deepEqual((await mcDetail()).activities, noteState.activities);
  for (const key of ['calls','contact_count','engaged_count','stages','counterpart','next_action','next_action_on','phone','memo'])
    assert.deepEqual(reopened[key], beforeMemo.prospect[key], key);
  await rejects(groupSave({ ...groupParams, p_recheck:true }, lead), 'ERP_REVISION_CONFLICT');
  const negotiating = await groupSave({ ...groupParams, p_revision:reopened.revision, p_group:'active' }, lead);
  assert.equal(negotiating.work_group,'active');
  await rejects(groupSave({ ...groupParams, p_revision:negotiating.revision, p_group:'closed' }, lead), 'ERP_PARENT_REASON_REQUIRED');
  const closed = await groupSave({ ...groupParams, p_revision:negotiating.revision, p_group:'closed', p_reason:'다음 분기 재검토' }, lead);
  assert.equal(closed.status,'closed');
  assert.deepEqual((await mcDetail()).activities,noteState.activities);
  console.log('ok - 독립 메모: 작성자·재시도·권한·원문·카운트 보존 / 분류: 충족 확인 재개·단계·일정·권한 보존');

  const transfer = (args, who=lead) => db.rpc('erp_sales_parent_handoff',args,who);
  const hand = {p_id:uuid(),p_prospect_id:memoCompany,p_revision:closed.revision,p_owner:'후임',p_note:'재검토 후 전화',p_group:'mail'};
  await denied(transfer(hand,{actor:WORKER}));
  await rejects(transfer(hand,{actor:LEAD,role:'anon'}),'permission denied');
  await rejects(transfer({...hand,p_revision:closed.revision-1}),'ERP_REVISION_CONFLICT');
  await rejects(transfer({...hand,p_note:' '}),'ERP_INVALID_INPUT');
  await rejects(transfer({...hand,p_id:memoId}),'ERP_REQUEST_REUSE');
  assert.deepEqual((await mcDetail()).prospect,closed);
  const handed = await transfer(hand);
  assert.equal(handed.work_group,'mail');
  assert.equal(handed.status,'active');
  assert.equal(handed.owner,'후임');
  assert.equal(handed.status_note,'다음 분기 재검토');
  for (const key of ['calls','contact_count','engaged_count','stages','counterpart','next_action','next_action_on','phone','memo','recontact_condition'])
    assert.deepEqual(handed[key],closed[key],key);
  await transfer(hand);
  await rejects(transfer({...hand,p_note:'수정'}),'ERP_REQUEST_REUSE');
  const handedDetail = await mcDetail();
  assert.equal(handedDetail.activities.length,2);
  assert.equal(handedDetail.activities[0].salesperson,name);
  assert.match(handedDetail.activities[0].note,/후임에게 인계/);
  await rejects(transfer({...hand,p_id:uuid(),p_revision:handed.revision,p_group:''}),'ERP_PARENT_SAME_OWNER');
  console.log('ok - 재개와 담당자 인계 원자 저장, 권한·충돌·재시도·이력 유지');

  // 이 화면의 RPC 말고는 매출·보상·서류·영업자·지정 기능이 하나도 열리지 않는다.
  const open = new Set(['list','detail','agents','materials','save','save_stage','record_activity','save_topic','link_activity','save_materials',
    'quick_record','quick_note','quick_undo','memo_save','set_group','handoff']
    .map(name => 'erp_sales_parent_' + name));
  const functions = await db.query(`select p.proname name, p.pronargs n, p.proargtypes::oid[]::regtype[]::text[] types from pg_proc p
    where p.pronamespace='public'::regnamespace and has_function_privilege('authenticated', p.oid, 'execute')
      and (p.proname like 'erp%' or p.proname like 'monthly%') order by 1`);
  let checked = 0;
  for (const { name, types } of functions) {
    // *_ready는 설치 여부만 알리는 기존 확인 함수다.
    if (open.has(name) || name.endsWith('_ready')) continue;
    const outcome = await db.as(LEAD, 'authenticated', `select to_jsonb(public.${name}(${types.map(t => 'null::' + t).join(',')})) as result`)
      .then(rows => rows[0]?.result ?? null, error => error.message);
    assert.ok(outcome === null || outcome === false || /FORBIDDEN/.test(outcome), `${name}: ${JSON.stringify(outcome)}`);
    checked++;
  }
  assert.ok(checked > 40, String(checked));
  for (const name of ['erp_sales_parent_compensation','erp_sales_parent_register_client','erp_sales_save_master','erp_sales_parent_assign'])
    assert.ok(functions.some(f => f.name === name), name);
  const guarded = await db.query(`select p.proname name, p.prosrc like '%private.erp_parent_guard(%' granted from pg_proc p
    where p.pronamespace='public'::regnamespace and p.proname like 'erp_sales_parent%'`);
  assert.deepEqual(new Set(guarded.filter(f => f.granted).map(f => f.name)), open);
  console.log(`ok - 다른 매출·보상·서류·영업자·지정 RPC ${checked}개 차단`);

  // 계정 중지와 역할 시뮬레이션.
  await db.raw(`update public.profiles set account_status='suspended' where id='${LEAD}'`);
  await denied(list(lead));
  assert.equal((await grantOf(LEAD)).active, false);
  await db.raw(`update public.profiles set account_status='active' where id='${LEAD}';
    insert into public.role_simulation_modes(profile_id,role_code,expires_at) values('${LEAD}','operations_manager',now()+interval '1 hour')`);
  await denied(list(lead));
  assert.deepEqual((await menu(LEAD)).decisions, []);
  await db.raw('delete from public.role_simulation_modes');
  await list(lead);
  console.log('ok - 중지된 계정과 역할 시뮬레이션 중에는 차단');

  // 해제는 바로 적용되고 이력은 남는다.
  await set(LEAD, null, (await grantOf(LEAD)).id);
  await set(LEAD, null);
  await denied(list(lead));
  await denied(detail(id, lead));
  await denied(record(id, lead));
  await quickDenied();
  assert.deepEqual((await menu(LEAD)).decisions, []);
  assert.deepEqual(await db.query('select level, revoked_at is not null ended from private.erp_parent_access where profile_id=$1 order by granted_at', [LEAD]),
    [{ level:'view', ended:true }, { level:'record', ended:true }]);
  assert.deepEqual((await db.query("select action, after_data->>'level' level, actor_id from public.erp_sales_history where entity_kind='parent_access' and entity_id in (select id from private.erp_parent_access where profile_id=$1) order by id", [LEAD]))
    .map(h => [h.action, h.level, h.actor_id]), [['grant','view',OPS],['change','record',OPS],['revoke',null,OPS]]);
  console.log('ok - 해제 즉시 차단, 지정·변경·해제 이력 보존');
} finally { await db.close(); }
