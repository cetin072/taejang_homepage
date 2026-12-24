import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { applyParentCrm, createParentDatabase, OPS, LEAD } from './helpers/erp-parent-pipeline-db.mjs';

const db = await createParentDatabase();
const id = randomUUID(), legacy = randomUUID();
const save = (p_id, p_revision, p_data, options) =>
  db.rpc('erp_sales_parent_save', { p_id, p_revision, p_data }, options);
const detail = p_id => db.rpc('erp_sales_parent_detail', { p_id });
const activity = (p_id, p_data, p_prospect_id = id, options) =>
  db.rpc('erp_sales_parent_record_activity', { p_id, p_prospect_id, p_data }, options);
const base = { channel:'phone', salesperson:'A', counterpart:'X', note:'가상 기록', occurred_at:'2025-01-01T00:00:00Z' };
const crm = { referrer:'추천인', owner:'담당자', employee_count:100, employment_status:'shortfall',
  provider:'가상 업체', provider_end_on:'2027-01-01', info_source:'가상 출처', verified_on:'2025-01-01',
  recontact_condition:'갱신 전' };
const sameFields = (row, expected) => {
  for (const [key,value] of Object.entries(expected)) assert.deepEqual(row[key], value, key);
};

try {
  await save(legacy, 0, { name:'기존 회사', memo:'기존 메모' });
  const oldId = randomUUID();
  await activity(oldId, base, legacy);
  await applyParentCrm(db);
  const old = await detail(legacy);
  sameFields(old.prospect, { memo:'기존 메모', employee_count:null, employment_status:'unknown',
    crm_version:2, contact_count:1, kind_counts:{ contact:1 }, people:['X'] });
  sameFields(old.activities[0], { kind:'contact', stage:'', salesperson:'A' });
  assert.equal((await activity(oldId, base, legacy)).revision, old.prospect.revision);
  console.log('ok - 기존 회사와 활동 이관, 구 화면 재전송');

  await assert.rejects(save(id, 0, { name:'후보' }, { actor:LEAD }), /ERP_FORBIDDEN/);
  await assert.rejects(activity(randomUUID(), base, legacy, { actor:LEAD }), /ERP_FORBIDDEN/);
  await assert.rejects(db.rpc('erp_sales_parent_list', {}, { actor:null, role:'anon' }), /permission denied/);
  await assert.rejects(db.as(OPS,'authenticated','select * from private.erp_parent_activities'), /permission denied/);
  const company = { name:'후보', ...crm };
  let row = await save(id, 0, company);
  sameFields(row, { ...company, crm_version:2, contact_people:0, people:[], salespeople:[], kind_counts:{} });
  assert.deepEqual(await save(id, 0, company), row);
  for (const key of Object.keys(crm)) {
    await assert.rejects(save(id, 0, { ...company, [key]:null }), /ERP_REQUEST_REUSE/);
  }
  await assert.rejects(save(randomUUID(), 0, company), /ERP_PARENT_DUPLICATE/);
  for (const patch of [{ employee_count:-1 }, { employee_count:1.2 }, { employment_status:'bad' },
    { verified_on:'infinity' }, { provider_end_on:'2025-02-30' }]) {
    await assert.rejects(save(id, row.revision, { ...company, ...patch }), /ERP_INVALID_INPUT/);
  }
  row = await save(id, row.revision, { name:'후보', memo:'구 화면' });
  sameFields(row, crm);
  await assert.rejects(save(id, 1, company), /ERP_REVISION_CONFLICT/);
  const cleared = { employee_count:null, verified_on:'', provider_end_on:null, owner:'', employment_status:'fulfilled' };
  row = await save(id, row.revision, { ...company, ...cleared });
  sameFields(row, { ...crm, ...cleared, verified_on:null });
  console.log('ok - 권한, CRM 필드별 재사용 차단, 검증, 구 화면 보존과 명시적 초기화');

  const firstId = randomUUID();
  const first = { ...base, kind:'first_material', stage:'material', next_action:'재통화', next_action_on:'2025-01-02',
    expected_revision:row.revision };
  row = await activity(firstId, first);
  assert.equal(row.revision, first.expected_revision + 1);
  assert.deepEqual(await activity(firstId, first), row);
  const afterFirst = await detail(id);
  const staleId = randomUUID();
  await assert.rejects(activity(staleId, { ...first, next_action:'이전 화면의 일정' }),
    { code:'40001', message:'ERP_REVISION_CONFLICT' });
  assert.deepEqual(await detail(id), afterFirst);
  assert.deepEqual(await db.query("select 1 from public.erp_sales_history where entity_id=$1", [staleId]), []);
  console.log('ok - 활동 버전 충돌 시 일정·활동·감사 보존, 같은 요청 재시도 허용');
  for (const patch of [{ counterpart:'Y' }, { next_action:'변경' }, { next_action_on:'2025-01-03' },
    { next_action_on:null }, { kind:'meeting' }, { stage:'review' }, { salesperson:'B' }]) {
    await assert.rejects(activity(firstId, { ...first, ...patch }), /ERP_REQUEST_REUSE/);
  }
  for (const patch of [{ kind:'bad' }, { stage:'bad' }]) {
    await assert.rejects(activity(randomUUID(), { ...base, ...patch }), /ERP_INVALID_INPUT/);
  }
  assert.deepEqual((await detail(id)).prospect, row);
  const history = await db.query("select actor_id, after_data from public.erp_sales_history where entity_kind='parent_activity' and entity_id=$1",[firstId]);
  assert.deepEqual(history, [{ actor_id:OPS, after_data:{ prospect_id:id, kind:'first_material', stage:'material' } }]);
  console.log('ok - 동일 UUID의 창구·일정·분류 변경 거부, 감사 중복과 원문 복제 방지');

  const kinds = ['contact','followup','reply','meeting','introduction','report','handoff'];
  // Older clients still submit new activities without expected_revision.
  const priorRevision = row.revision;
  for (const [index,kind] of kinds.entries()) {
    const internal = index >= 4;
    row = await activity(randomUUID(), { ...base, kind, salesperson:internal ? 'C' : 'B',
      counterpart:internal ? '내부' : ['X',' Y ','','Y'][index], occurred_at:'2025-01-02T0'+index+':00:00Z',
      next_action:kind === 'meeting' ? '후속' : '' });
    assert.equal(row.revision, priorRevision + index + 1);
  }
  sameFields(row, { contact_count:5, contact_people:2, people:['X','Y'], salespeople:['A','B','C'],
    last_salesperson:'B', counterpart:'Y', next_action:'후속', stages:{},
    kind_counts:Object.fromEntries([...kinds,'first_material'].map(k => [k,1])) });
  assert.equal(Date.parse(row.last_contact_at), Date.parse('2025-01-02T03:00:00Z'));
  const list = await db.rpc('erp_sales_parent_list');
  assert.equal(list.crm_version, 2);
  assert.deepEqual(list.items.find(item => item.id === id), row);
  const { activities } = await detail(id);
  assert.equal(activities.length, 8);
  sameFields(activities.at(-1), { kind:'first_material', stage:'material', salesperson:'A' });
  console.log('ok - 회사별 접촉 상대·실제 수행자·종류 집계와 목록·상세 계약');

  for (const scheduled of [false, true]) {
    const prospect = randomUUID();
    await save(prospect, 0, { name:scheduled ? '보고 일정 있음' : '보고 일정 없음' });
    const record = (hour, data) => activity(randomUUID(),
      { ...base, occurred_at:'2025-01-03T'+hour+':00:00+09:00', ...data }, prospect);
    await record('09', { counterpart:'A', next_action:'기존 일정' });
    const reportPlan = scheduled ? { next_action:'보고 일정', next_action_on:'2025-01-05' } : {};
    await record('11', { kind:'report', counterpart:'내부 보고 대상', ...reportPlan });
    const meetingPlan = { next_action:'미팅 일정', next_action_on:'2025-01-04' };
    const result = await record('10', { kind:'meeting', counterpart:'B', ...meetingPlan });
    const expected = { counterpart:'B', ...(scheduled ? reportPlan : meetingPlan) };
    sameFields(result, { ...expected, contact_count:2, contact_people:2, people:['A','B'] });
    assert.equal(Date.parse(result.last_contact_at), Date.parse('2025-01-03T10:00:00+09:00'));
    sameFields((await detail(prospect)).activities[0], { kind:'report', counterpart:'내부 보고 대상' });
    sameFields(await record('08', { counterpart:'과거 창구', next_action:'과거 일정' }), expected);
  }
  console.log('ok - 내부 보고 일정 유무에 따른 지연 입력 미팅의 창구·일정 갱신과 보고 대상 보존');

  // PostgreSQL now() stays fixed across the UI minute boundary.
  await db.raw('begin');
  const minute = (await db.query("select date_trunc('minute',now()) as t"))[0].t;
  const current = new Date(minute).toISOString();
  const prior = new Date(Date.parse(current) - 60000).toISOString();
  const plan = { next_action:'수동 일정', next_action_on:'2027-01-01' };
  row = await save(id, row.revision, { ...company, ...plan });
  for (const next_action of ['', '과거 일정']) {
    row = await activity(randomUUID(), { ...base, occurred_at:prior, next_action });
    sameFields(row, plan);
  }
  row = await activity(randomUUID(), { ...base, occurred_at:current, next_action:'같은 분 일정' });
  assert.equal(row.next_action, '같은 분 일정');
  const fresh = randomUUID();
  await save(fresh, 0, { name:'신규', ...plan });
  row = await activity(randomUUID(), { ...base, occurred_at:current, next_action:'신규 일정' }, fresh);
  assert.equal(row.next_action, '신규 일정');
  await db.raw('commit');
  await db.rpc('erp_sales_parent_save_stage', { p_id:fresh, p_revision:row.revision,
    p_stage:'review', p_state:'progress', p_on:null, p_note:'가상 근거' });
  const snapshots = await db.query("select before_data,after_data from public.erp_sales_history where entity_kind='parent_prospect' and entity_id <> $1",[legacy]);
  assert.ok(snapshots.some(s => s.after_data.stages.review?.state === 'progress'));
  assert.doesNotMatch(JSON.stringify(snapshots), /추천인|담당자|가상 출처|가상 근거|salespeople|counterpart/);
  console.log('ok - 과거 기록의 최신 일정 덮어쓰기 차단과 등록·수정 직후 같은 분 활동 반영');
  await checkResults(db);
  await checkStageSteps(db);
} finally {
  await db.close();
}

async function checkResults(db) {
 await db.raw(readFileSync('supabase/migrations/20261223053000_erp_parent_activity_results.sql','utf8'));
 const id=randomUUID();
 const company={name:'Sample',owner:'Manager',referrer:'Advisor',reward_candidate:'Advisor'};
 const save=await db.rpc('erp_sales_parent_save',{p_id:id,p_revision:0,p_data:company});
 assert.equal(save.reward_candidate,'Advisor');
 const request=(kind,outcome)=>({p_id:randomUUID(),p_prospect_id:id,p_data:{kind,outcome,channel:'phone',salesperson:'Visitor',note:'Evidence',occurred_at:new Date().toISOString()}});
 const log=(args,opts)=>db.rpc('erp_sales_parent_record_activity',args,opts);
 const get=()=>db.rpc('erp_sales_parent_detail',{p_id:id});
 await assert.rejects(log(request('report','meeting_received')),/ERP_INVALID_INPUT/);
 await assert.rejects(log(request('contact','connected'),{actor:LEAD}));
 const attempt=await log(request('contact','attempt'));
 assert.equal(attempt.contact_count,0);
 assert.equal(attempt.stages.contact.state,'progress');
 assert.equal((await log(request('report','sent'))).stages.material.state,'progress');
 const call=request('contact','meeting_received');
 call.p_data.expected_revision=(await get()).prospect.revision;
 const row=await log(call);
 assert.equal(row.contact_count,1);
 assert.equal(row.stages.contact.state,'confirmed');
 assert.equal(row.stages.material.state,'confirmed');
 assert.equal(row.stages.review.state,'progress');
 assert.equal((await log(call)).revision,row.revision);
 await assert.rejects(log({...call,p_id:randomUUID()}),/REVISION_CONFLICT/);
 await assert.rejects(log({...call,p_data:{...call.p_data,outcome:'attempt'}}),/REQUEST_REUSE/);
 const again=await log(request('followup','attempt'));
 assert.deepEqual(again.stages,row.stages);
 assert.equal(again.owner,'Manager');
 assert.equal(again.last_salesperson,'Visitor');
 assert.equal(again.reward_candidate,'Advisor');
 assert.equal(again.referrer,'Advisor');
 assert.equal((await get()).activities.length,4);
 assert.equal((await db.rpc('erp_sales_parent_list')).activity_results,true);
 for(const [kind,outcome,expected] of [['report','received',{material:'confirmed'}],['first_material','sent',{material:'progress'}],['contact','connected',{contact:'confirmed'}],['reply','connected_received',{contact:'confirmed',material:'confirmed'}],['meeting','discussion',{contact:'confirmed',review:'progress'}],['report','',{}],['introduction','',{}],['handoff','',{}]]) {
   const p_id=randomUUID();
   await db.rpc('erp_sales_parent_save',{p_id,p_revision:0,p_data:{name:p_id}});
   const a=await log({...request(kind,outcome),p_prospect_id:p_id});
   assert.deepEqual(Object.fromEntries(Object.entries(a.stages).map(([k,v])=>[k,v.state])),expected);
 }
 console.log('PASS activity, retry, roles, permission, stages');
}

async function checkStageSteps(db) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Seoul' });
  const get = p_id => db.rpc('erp_sales_parent_detail', { p_id });
  const setStage = async (p_id, p_stage, p_state, extra = {}, options) => db.rpc('erp_sales_parent_save_stage', { p_id,
    p_revision:(await get(p_id)).prospect.revision, p_stage, p_state, p_on:today, p_note:'가상 근거', ...extra }, options);
  const company = async name => { const p_id = randomUUID(); await db.rpc('erp_sales_parent_save', { p_id, p_revision:0, p_data:{ name } }); return p_id; };
  const log = (p_prospect_id, outcome, minutesAgo = 0, extra = {}) => db.rpc('erp_sales_parent_record_activity', { p_id:randomUUID(), p_prospect_id,
    p_data:{ kind:'contact', outcome, channel:'mail', salesperson:'영업자', counterpart:'상대', note:'가상 활동',
      occurred_at:new Date(Date.now() - minutesAgo * 60000).toISOString(), ...extra } });

  const kept = await company('보존 회사');
  await setStage(kept, 'material', 'confirmed');
  await setStage(kept, 'contract', 'progress');
  const dump = () => db.query('select prospect_id,stage,state,stage_on,note,updated_by,updated_at from private.erp_parent_stages order by 1,2');
  const events = () => db.query('select * from private.erp_parent_activities order by id');
  const prospects = () => db.query('select * from private.erp_parent_prospects order by id');
  const before = [await dump(), await events(), await prospects()];
  await db.raw(readFileSync('supabase/migrations/20261224030000_erp_parent_stage_steps.sql', 'utf8'));
  assert.deepEqual([await dump(), await events(), await prospects()], before);
  const list = await db.rpc('erp_sales_parent_list');
  assert.equal(list.stage_model, 7);
  assert.equal(list.crm_version, 2);
  assert.equal(list.activity_results, true);
  assert.deepEqual((await get(kept)).prospect.stages.contract, { on:today, note:'가상 근거', step:'', state:'progress' });
  console.log('ok - 마이그레이션 전후 회사·단계·활동 보존');

  assert.equal((await db.query("select count(*)::int n from pg_proc where proname='erp_sales_parent_save_stage'"))[0].n, 1);
  await setStage(kept, 'contract', 'progress', { p_step:'negotiating' });
  const old = await setStage(kept, 'contract', 'progress', { p_note:'이전 화면에서 메모만 수정' });
  assert.equal(old.stages.contract.step, 'negotiating', 'p_step 없는 호출은 세부 상태를 유지한다');
  assert.equal((await setStage(kept, 'contract', 'confirmed')).stages.contract.step, '');
  assert.equal((await setStage(kept, 'payment', 'confirmed', { p_step:'first' })).stages.payment.step, 'first');
  assert.equal((await setStage(kept, 'inclusion', 'progress')).stages.inclusion.state, 'progress');
  await assert.rejects(setStage(kept, 'inclusion', 'confirmed', { p_note:'' }), /EVIDENCE_REQUIRED/);
  for (const [stage, state, p_step] of [['contract','confirmed','final'],['payment','progress','first'],['contract','progress','bad'],['verbal','progress','draft']]) {
    await assert.rejects(setStage(kept, stage, state, { p_step }), /ERP_INVALID_INPUT/);
  }
  await assert.rejects(setStage(kept, 'contract', 'progress', {}, { actor:LEAD }), /ERP_FORBIDDEN/);
  await assert.rejects(setStage(kept, 'contract', 'progress', {}, { actor:null, role:'anon' }), /permission denied/);
  await assert.rejects(db.as(OPS, 'authenticated', "select private.erp_parent_is_contact('contact','')"), /permission denied/);
  console.log('ok - 이전 화면의 단계 저장 호환, 세부 상태 검증과 권한');

  const id = await company('계약 회사');
  let row = await log(id, 'verbal_confirmed', 300);
  assert.equal(row.stages.verbal.state, 'confirmed');
  assert.equal(row.contact_count, 1);
  row = await log(id, 'contract_draft', 200, { counterpart:'다른 창구' });
  assert.deepEqual([row.stages.contract.state, row.stages.contract.step], ['progress','draft']);
  assert.equal(row.contact_count, 1, '일방 발송은 접촉이 아니다');
  assert.equal(row.counterpart, '상대');
  row = await log(id, 'contract_final', 60);
  assert.equal(row.stages.contract.step, 'final');
  assert.equal(row.contact_count, 2);
  row = await log(id, 'contract_negotiating', 120);
  assert.equal(row.stages.contract.step, 'final', '지난 활동은 최신 세부 상태를 덮지 않는다');
  row = await log(id, 'contract_negotiating', 0);
  assert.equal(row.stages.contract.step, 'negotiating', '더 최근 활동은 반영한다');
  await setStage(id, 'contract', 'progress', { p_step:'final' });
  row = await log(id, 'contract_draft', 5);
  assert.equal(row.stages.contract.step, 'final', '직접 저장한 뒤의 지난 활동도 덮지 않는다');
  await setStage(id, 'contract', 'confirmed', { p_note:'가상 날인본' });
  row = await log(id, 'contract_draft');
  assert.deepEqual([row.stages.contract.state, row.stages.contract.note], ['confirmed','가상 날인본']);
  const contacts = row.contact_count;
  for (const [outcome, key] of [['payment_requested','payment'],['register_prep','register'],['inclusion_filed','inclusion']]) {
    row = await log(id, outcome);
    assert.equal(row.stages[key].state, 'progress', key + '은 활동만으로 확인되지 않는다');
    assert.equal(row.contact_count, contacts, outcome);
  }
  row = await log(id, 'sent');
  assert.equal(row.contact_count, contacts);
  const stagesBefore = JSON.stringify(row.stages);
  row = await log(id, 'notice', 0, { counterpart:'안내 수신처' });
  assert.deepEqual([row.contact_count, JSON.stringify(row.stages), row.counterpart], [contacts, stagesBefore, '상대'], '일반 안내는 단계와 접촉을 바꾸지 않는다');
  for (const kind of ['reply','meeting','report']) await assert.rejects(log(id, 'notice', 0, { kind }), /ERP_INVALID_INPUT/);
  assert.equal((await log(id, 'connected')).contact_count, contacts + 1, '메일로 받은 회신은 접촉이다');
  await assert.rejects(log(id, 'contract_signed'), /ERP_INVALID_INPUT/);
  await assert.rejects(log(id, 'contract_draft', 0, { kind:'handoff' }), /ERP_INVALID_INPUT/);
  await assert.rejects(log(id, 'contract_draft', 0, { kind:'report' }), /ERP_INVALID_INPUT/);
  assert.equal((await log(id, '', 0, { stage:'inclusion' })).stages.inclusion.state, 'progress');
  console.log('ok - 활동 결과별 단계·접촉 집계, 확인 단계와 최신 세부 상태 보호');
}
