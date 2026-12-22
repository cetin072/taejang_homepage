import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createParentDatabase, OPS, LEAD } from './helpers/erp-parent-pipeline-db.mjs';
import { attention, isComplete, sortItems } from '../app/assets/erp-parent-pipeline.mjs';

const db = await createParentDatabase();
let count = 0;
const check = async (name, work) => { await work(); count++; console.log('ok -', name); };
const rejects = (promise, code) => assert.rejects(promise, error => String(error.message).includes(code), code);
const save = (id, revision, data) => db.rpc('erp_sales_parent_save', { p_id:id, p_revision:revision, p_data:data });
const stage = (row, key, state, on, note) => db.rpc('erp_sales_parent_save_stage',
  { p_id:row.id, p_revision:row.revision, p_stage:key, p_state:state, p_on:on, p_note:note });
const activity = (id, company, data) => db.rpc('erp_sales_parent_record_activity', { p_id:id, p_prospect_id:company, p_data:
  { channel:'phone', salesperson:'영업자 가', note:'가상 통화', counterpart:'', next_action:'', next_action_on:'', ...data } });
const ago = days => new Date(Date.now() - days * 86400000).toISOString();
const ledgers = async () => JSON.stringify(await db.query(`select
  (select count(*) from public.erp_sales_parties) parties,(select count(*) from public.erp_sales_contracts) contracts,
  (select count(*) from public.erp_sales_transactions) sales,(select jsonb_agg(d order by company_id) from public.monthly_client_document_company_defaults d) docs`));

try {
  const ledgerBefore = await ledgers();
  const a = randomUUID(), b = randomUUID();
  let rowA;

  await check('운영총괄 외 계정·익명·직접 표 접근·역할 체험 차단', async () => {
    await rejects(db.rpc('erp_sales_parent_list', {}, { actor:LEAD }), 'ERP_FORBIDDEN');
    await rejects(db.rpc('erp_sales_parent_save', { p_id:a, p_revision:0, p_data:{ name:'A사' } }, { actor:LEAD }), 'ERP_FORBIDDEN');
    await rejects(db.rpc('erp_sales_parent_list', {}, { actor:null, role:'anon' }), 'permission denied');
    await rejects(db.as(OPS, 'authenticated', 'select * from private.erp_parent_prospects'), 'permission denied');
    await db.raw(`insert into public.role_simulation_modes values('${OPS}','promotion_lead',now()+interval '1 hour',now())`);
    await rejects(db.rpc('erp_sales_parent_list'), 'ERP_FORBIDDEN');
    await db.raw('delete from public.role_simulation_modes');
  });

  await check('회사 등록, 재전송 멱등, 이름 중복 거절', async () => {
    rowA = await save(a, 0, { name:'A사', next_action:'자료 준비' });
    assert.equal(rowA.contact_count, 0);
    assert.equal((await save(a, 0, { name:'A사', next_action:'자료 준비' })).revision, 1);
    await rejects(save(randomUUID(), 0, { name:' a 사' }), 'ERP_PARENT_DUPLICATE');
    await rejects(save(b, 0, { name:'B사', status:'hold' }), 'ERP_PARENT_REASON_REQUIRED');
  });

  await check('확인됨은 날짜·근거 필수, 완료는 세 요건 모두 순서 무관', async () => {
    await rejects(stage(rowA, 'register', 'confirmed', '2026-12-01', ''), 'ERP_PARENT_EVIDENCE_REQUIRED');
    await rejects(stage(rowA, 'register', 'confirmed', null, '가상 근거'), 'ERP_PARENT_EVIDENCE_REQUIRED');
    await rejects(stage(rowA, 'register', 'confirmed', '2099-01-01', '가상 근거'), 'ERP_PARENT_EVIDENCE_REQUIRED');
    const stale = rowA;
    rowA = await stage(rowA, 'register', 'confirmed', '2026-12-01', '가상 주주명부 확인');
    await rejects(stage(stale, 'payment', 'progress', null, ''), 'ERP_REVISION_CONFLICT');
    rowA = await stage(rowA, 'payment', 'confirmed', '2026-12-02', '가상 입금 확인');
    assert.equal(isComplete(rowA), false);
    rowA = await stage(rowA, 'contract', 'progress', null, '계약서 전달');
    assert.equal(isComplete(rowA), false);
    rowA = await stage(rowA, 'contract', 'confirmed', '2026-12-03', '가상 계약서 수령');
    assert.equal(isComplete(rowA), true);
  });

  await check('접촉 횟수·마지막 접촉일 자동 계산과 다음 행동 갱신', async () => {
    await save(b, 0, { name:'B사' });
    const first = randomUUID();
    let row = await activity(first, b, { occurred_at:ago(1), next_action:'방문 일정 확인', next_action_on:'2027-01-05' });
    assert.equal(row.contact_count, 1);
    assert.equal(row.next_action, '방문 일정 확인');
    assert.equal((await activity(first, b, { occurred_at:(await db.rpc('erp_sales_parent_detail',{p_id:b})).activities[0].occurred_at,
      next_action:'방문 일정 확인' })).contact_count, 1, 'retry does not duplicate');
    await rejects(activity(first, b, { occurred_at:ago(1), note:'다른 내용' }), 'ERP_REQUEST_REUSE');
    row = await activity(randomUUID(), b, { occurred_at:ago(30), next_action:'오래된 기록' });
    assert.equal(row.contact_count, 2);
    assert.equal(row.next_action, '방문 일정 확인', 'backdated entry keeps the newer next action');
    assert.ok(Date.parse(row.last_contact_at) > Date.now() - 2 * 86400000);
    row = await activity(randomUUID(), b, { occurred_at:ago(0) });
    assert.equal(row.next_action, '', 'newest entry without a next action leaves it blank');
    await rejects(activity(randomUUID(), b, { occurred_at:ago(-2) }), 'ERP_INVALID_INPUT');
    await rejects(activity(randomUUID(), b, { occurred_at:ago(0), salesperson:' ' }), 'ERP_INVALID_INPUT');
  });

  await check('14일·다음 행동 없음 우선 정렬, 보류·종료·완료 제외', async () => {
    const today = '2026-12-22';
    const item = (name, extra) => ({ name, status:'active', stages:{}, next_action:'다음', last_contact_at:'2026-12-20T03:00:00Z', ...extra });
    const items = [item('정상'), item('13일', { last_contact_at:'2026-12-09T03:00:00Z' }), item('14일', { last_contact_at:'2026-12-08T03:00:00Z' }),
      item('행동없음', { next_action:' ' }), item('기록없음', { last_contact_at:null }), item('보류', { status:'hold', last_contact_at:null }),
      item('종료', { status:'closed', next_action:'' }), item('완료', { last_contact_at:null, stages:{ contract:{state:'confirmed'}, payment:{state:'confirmed'}, register:{state:'confirmed'} } })];
    assert.deepEqual(sortItems(items, today).slice(0, 3).map(i => i.name), ['기록없음', '14일', '행동없음']);
    for (const name of ['정상', '13일', '보류', '종료', '완료']) assert.deepEqual(attention(items.find(i => i.name === name), today), []);
  });

  await check('거래처 원장 연결은 재사용만 하고 원장·매출·월간 서류는 불변', async () => {
    assert.equal(await ledgers(), ledgerBefore);
    const party = randomUUID();
    await db.raw(`insert into public.erp_sales_parties(id,name,kind,business_number,relationships,created_by,updated_by)
      values('${party}','C사','company','0000000000',array['customer'],'${OPS}','${OPS}')`);
    const list = await db.rpc('erp_sales_parent_list');
    assert.deepEqual(list.parties.map(p => p.name), ['C사']);
    const linked = await save(randomUUID(), 0, { name:'임의 이름', party_id:party });
    assert.equal(linked.name, 'C사');
    await rejects(save(randomUUID(), 0, { name:'D사', party_id:party }), 'ERP_PARENT_DUPLICATE');
    const before = await ledgers();
    await stage(linked, 'contract', 'confirmed', '2026-12-01', '가상 계약');
    assert.equal(await ledgers(), before);
    assert.ok((await db.query("select count(*)::int n from public.erp_sales_history where entity_kind='parent_prospect'"))[0].n >= 6);
  });
  console.log(`parent pipeline isolated checks: ${count} passed`);
} finally { await db.close(); }
