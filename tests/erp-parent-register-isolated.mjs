// 완료 회사의 월간 용역 서류 등재. In-process PostgreSQL with synthetic companies only.
import core from '../app/assets/monthly-client-document-core.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createParentDatabase, REGISTER_MIGRATION, OPS, LEAD } from './helpers/erp-parent-pipeline-db.mjs';

const db = await createParentDatabase({ register:false });
let count = 0;
const check = async (name, work) => { await work(); count++; console.log('ok -', name); };
const rejects = (promise, code) => assert.rejects(promise, error => String(error.message).includes(code), code);
const seoulMonth = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Seoul' }).slice(0, 7);
const month = offset => {
  const date = new Date(`${seoulMonth}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return { p_year:date.getUTCFullYear(), p_month:date.getUTCMonth() + 1, key:date.toISOString().slice(0, 7) };
};
const at = offset => { const { key, ...args } = month(offset); return args; };
const doc = (name, args) => db.rpc('monthly_client_documents_' + name, args);
const payload = (offset, companies, extra = {}) => {
  const { p_year, p_month, key } = month(offset);
  return { common:{ year:p_year, month:p_month, docDate:`${key}-10`, perfDate:`${key}-14`, perfDates:[`${key}-14`], workDescription:'가상 작업',
    place:'가상 장소', safety:'outdoor', severe:20, mildF:0, mildM:3, base:1295000, rate:70, note:'', extras:[], ...extra },
    companies:companies.map(({ startMonth, ...c }) => c) };
};
const save = (offset, companies, revision = 0, extra) => doc('save', { ...at(offset), p_payload:payload(offset, companies, extra), p_expected_revision:revision });
const attempt = async work => { try { return { ok:await work() }; } catch (error) { return { code:error.code, message:error.message }; } };
const clearMonth = offset => { const m = month(offset); return db.raw(`delete from public.monthly_client_document_sets where year=${m.p_year} and month=${m.p_month}`); };
const rowText = async offset => { const m = month(offset);
  return (await db.query('select s::text as row from public.monthly_client_document_sets s where year=$1 and month=$2', [m.p_year, m.p_month]))[0]?.row; };

// Everything the four existing companies can do: saved results, snapshots and rejection codes.
async function battery() {
  const defaults = await doc('company_defaults'), out = { defaults, get:await doc('get') };
  const change = (index, patch) => defaults.map((c, i) => i === index ? { ...c, ...patch } : c);
  const { key:dropped, ...withoutKey } = defaults[1];
  const cases = { three:defaults.slice(0, 3), five:[...defaults, { ...defaults[0], id:'fifth', key:'다섯째', seq:5 }],
    pipelineId:change(1, { id:`parent-${OPS}` }), duplicateId:change(1, { id:'beomhan', key:defaults[0].key }), wrongKey:change(1, { key:'다른 약칭' }),
    duplicateSequence:change(1, { seq:1 }), reversed:[...defaults].reverse(), withoutKey:[defaults[0], withoutKey, ...defaults.slice(2)],
    share:change(1, { share:101 }), disabled:change(1, { enabled:false }) };
  for (const [name, companies] of Object.entries(cases)) { out[name] = await attempt(() => save(6, companies)); await clearMonth(6); }
  out.noArray = await attempt(() => doc('save', { ...at(6), p_payload:{ ...payload(6, defaults), companies:null }, p_expected_revision:0 }));
  out.saved = await save(6, change(0, { override:7, note:'회사별 문구' }));
  out.stale = await attempt(() => save(6, defaults, 9));
  out.confirmed = await doc('confirm', { ...at(6), p_expected_revision:1 });
  out.immutable = await attempt(() => save(6, defaults, 2));
  out.copied = await doc('copy_previous', at(7));
  out.copyAgain = await attempt(() => doc('copy_previous', at(7)));
  out.unconfirmed = await doc('unconfirm', { ...at(6), p_expected_revision:2 });
  await clearMonth(6);
  out.overCap = [await save(6, change(0, { override:8 })), await attempt(() => doc('confirm', { ...at(6), p_expected_revision:1 }))];
  await clearMonth(6); await clearMonth(7);
  const staged = { noticeDate:`${month(6).key}-10`, quoteDate:'', reportDate:'', actualPerfDates:[], serviceType:'env', promotion:{ status:'none' },
    photoSets:[], safety:{ mode:'indoor_hq' } };
  out.staged = [await save(6, defaults, 0, staged), await attempt(() => save(6, defaults.slice(1), 1, staged)), await doc('confirm', { ...at(6), p_expected_revision:1 })];
  await clearMonth(6);
  out.saveDefaults = await doc('save_company_defaults', { p_company_defaults:defaults });
  for (const [name, list] of Object.entries({ three:cases.three, five:cases.five, wrongKey:cases.wrongKey, pipelineId:cases.pipelineId }))
    out['defaults ' + name] = await attempt(() => doc('save_company_defaults', { p_company_defaults:list }));
  return JSON.stringify(out, null, 1);
}

try {
  const four = await doc('company_defaults');
  // Fixed months from before this change: last month and this month are confirmed.
  for (const offset of [-1, 0]) { await save(offset, four); await doc('confirm', { ...at(offset), p_expected_revision:1 }); }
  const confirmedBefore = [await rowText(-1), await rowText(0)];
  const before = await battery();
  await db.raw(readFileSync(REGISTER_MIGRATION, 'utf8'));

  await check('신규 0곳: 기존 4곳의 기본값·저장·계산·확정·복사·오류가 변경 전과 동일', async () => {
    assert.equal(await battery(), before);
    assert.deepEqual([await rowText(-1), await rowText(0)], confirmedBefore);
    assert.ok((await db.query('select start_month from public.monthly_client_document_company_defaults')).every(r => r.start_month === null));
  });

  await check('계산식 구간은 이전 정의와 글자까지 동일, 표를 읽는 함수는 immutable이 아님', async () => {
    const formula = file => { const text = readFileSync('supabase/migrations/' + file, 'utf8').replaceAll('\r\n', '\n');
      return [text.slice(text.indexOf("  v_severe := "), text.indexOf("  if jsonb_typeof(p_payload->'companies')")),
        text.slice(text.indexOf("    v_ids := array_append(v_ids,v_company_id);\n    if jsonb_typeof(v_company->'enabled')"), text.indexOf('  return v_result;'))]; };
    const now = formula(REGISTER_MIGRATION.split('/').at(-1));
    assert.ok(now.every(part => part.length > 400));
    assert.deepEqual(now, formula('20261026050441_monthly_document_performance_v2.sql'));
    const kinds = await db.query("select provolatile::text v from pg_proc where proname in ('monthly_client_documents_calculate','monthly_client_documents_calculate_v2')");
    assert.deepEqual(kinds.map(r => r.v), ['v', 'v']);
  });

  const parties = Object.fromEntries(['가', '나', '다'].map(k => [k, randomUUID()]));
  for (const [i, [name, id]] of Object.entries(parties).entries()) await db.raw(`insert into public.erp_sales_parties(id,name,kind,business_number,relationships,created_by,updated_by)
    values('${id}','${name}회사 주식회사','company','000000000${i}',array['customer'],'${OPS}','${OPS}')`);
  const prospect = async (id, party, stages = ['contract', 'payment', 'register']) => {
    let row = await db.rpc('erp_sales_parent_save', { p_id:id, p_revision:0, p_data:{ name:'후보 ' + id.slice(0, 6), party_id:party || '' } });
    for (const stage of stages) row = await setStage(row, stage, 'confirmed');
    return row;
  };
  const setStage = (row, stage, state) => db.rpc('erp_sales_parent_save_stage', { p_id:row.id, p_revision:row.revision, p_stage:stage, p_state:state,
    p_on:`${month(-1).key}-01`, p_note:'가상 근거' });
  const register = (row, data = {}, options) => db.rpc('erp_sales_parent_register_client', { p_id:row.id, p_revision:row.revision,
    p_data:{ key:'가회사', name:'', share:'10', cap:'5', pay:'10', seq:'', start:month(2).key, ...data } }, options);
  const companies = async () => JSON.stringify(await db.query('select * from public.monthly_client_document_company_defaults order by company_id'));
  let a = await prospect(randomUUID(), parties.가);
  const untouched = await companies();

  await check('권한·메뉴 회수·역할 체험·익명 거부', async () => {
    await rejects(register(a, {}, { actor:LEAD }), 'ERP_FORBIDDEN');
    await rejects(register(a, {}, { actor:null, role:'anon' }), 'permission denied');
    const monthly = "where code='monthly_client_documents.manage'";
    await db.raw(`update public.platform_capabilities set active=false ${monthly}`);
    await rejects(register(a), 'ERP_DOCUMENT_LINK_FORBIDDEN');
    assert.equal((await db.rpc('erp_sales_parent_list')).documents, null);
    await db.raw(`update public.platform_capabilities set active=true ${monthly}`);
    const denied = await db.query("select prosrc from pg_proc where proname='private_menu_denied'");
    assert.ok(denied.length, 'menu revocation check exists');
    await db.raw(`create or replace function public.private_menu_denied(p_menu_key text) returns boolean language sql stable security definer set search_path='' as $$select p_menu_key='monthly_client_documents.manage'$$`)
      .catch(async () => { throw new Error('private_menu_denied signature changed'); });
    await rejects(register(a), 'ERP_DOCUMENT_LINK_FORBIDDEN');
    await db.raw(`create or replace function public.private_menu_denied(p_menu_key text) returns boolean language sql stable security definer set search_path='' as $$${denied[0].prosrc}$$`);
    await db.raw(`insert into public.role_simulation_modes values('${OPS}','promotion_lead',now()+interval '1 hour',now())`);
    await rejects(register(a), 'ERP_FORBIDDEN');
    await db.raw('delete from public.role_simulation_modes');
  });

  await check('완료 3단계·진행 상태·거래처 연결·revision 조건 거부', async () => {
    await rejects(register({ ...a, revision:a.revision - 1 }), 'ERP_REVISION_CONFLICT');
    const two = await prospect(randomUUID(), parties.나, ['contract', 'payment']);
    await rejects(register(two), 'ERP_PARENT_NOT_COMPLETE');
    const unlinked = await prospect(randomUUID(), null);
    await rejects(register(unlinked, { name:'무연결 회사' }), 'ERP_PARENT_PARTY_REQUIRED');
    const held = await db.rpc('erp_sales_parent_save', { p_id:unlinked.id, p_revision:unlinked.revision,
      p_data:{ name:'보류 후보', party_id:parties.다, status:'hold', status_note:'가상 사유' } });
    await rejects(register(held), 'ERP_PARENT_NOT_COMPLETE');
    const active = await db.rpc('erp_sales_parent_save', { p_id:held.id, p_revision:held.revision, p_data:{ name:'후보', party_id:parties.다 } });
    await db.raw(`update public.erp_sales_parties set document_company_id='samhyeon' where id='${parties.다}'`);
    await rejects(register(active), 'ERP_PARENT_PARTY_LINKED');
    await db.raw(`update public.erp_sales_parties set document_company_id=null where id='${parties.다}'`);
  });

  await check('입력값·약칭·법인명·순번·지분 합계 거부', async () => {
    for (const data of [{ key:'' }, { key:'가/나' }, { key:'가'.repeat(21) }, { name:'가'.repeat(41) }, { share:'0' }, { share:'1e1' }, { share:'10.1234' },
      { cap:'0' }, { cap:'1.5' }, { pay:'366' }, { seq:'0' }, { start:'2027-13' }, { start:'' }]) await rejects(register(a, data), 'ERP_PARENT_REGISTER_INVALID');
    await rejects(register(a, { key:' 삼 현 ' }), 'ERP_PARENT_CLIENT_DUPLICATE');
    await rejects(register(a, { name:'주식회사삼현' }), 'ERP_PARENT_CLIENT_DUPLICATE');
    await rejects(register(a, { seq:'4' }), 'ERP_PARENT_SEQUENCE_TAKEN');
    await rejects(register(a, { share:'31.501' }), 'ERP_PARENT_SHARE_EXCEEDED');
  });

  await check('시작 월: 과거·확정 월·단계 진행·발송 기록이 있는 달 거부', async () => {
    await rejects(register(a, { start:month(-1).key }), 'ERP_PARENT_START_PAST');
    await rejects(register(a, { start:month(0).key }), 'ERP_PARENT_MONTH_LOCKED');
    assert.deepEqual((await db.rpc('erp_sales_parent_list')).documents, { next_sequence:5, share_total:68.5, start_month:month(1).key });
    await save(3, four);
    const where = `where year=${month(3).p_year} and month=${month(3).p_month}`;
    await db.raw(`update public.monthly_client_document_sets set stage='performed' ${where}`);
    await rejects(register(a), 'ERP_PARENT_MONTH_LOCKED');
    await db.raw(`update public.monthly_client_document_sets set stage='notice' ${where};
      insert into private.monthly_dispatch_receipts(set_id,revision,company_id,step,digest,sent_by)
      select id,1,'beomhan',1,repeat('a',64),'${OPS}' from public.monthly_client_document_sets ${where}`);
    await rejects(register(a), 'ERP_PARENT_MONTH_LOCKED');
    await db.raw('delete from private.monthly_dispatch_receipts');
    await clearMonth(3);
    assert.equal(await companies(), untouched, 'rejected requests change nothing');
  });

  // Drafts that already exist on both sides of the start month.
  await save(1, four); await save(2, four);
  const pid = 'parent-' + a.id;
  const ledgers = async () => JSON.stringify(await db.query(`select (select count(*) from public.erp_sales_contracts) c,(select count(*) from public.erp_sales_transactions) t,
    (select count(*) from public.monthly_client_document_sets) m`));

  await check('등재: 거래처 연결·이력·재전송 멱등, 자료 자동 생성 없음', async () => {
    const ledgerBefore = await ledgers(), drafts = [await rowText(1), await rowText(2)];
    const stale = a;
    a = await register(stale);
    assert.equal(a.document_company_id, pid);
    assert.equal(a.document_start_month, month(2).key);
    assert.deepEqual(await register(stale), a, 'same request returns the same result');
    await rejects(register(stale, { share:'11' }), 'ERP_PARENT_ALREADY_REGISTERED');
    await rejects(register(a, { key:'다른약칭' }), 'ERP_PARENT_ALREADY_REGISTERED');
    const added = (await doc('company_defaults')).at(-1);
    assert.deepEqual(added, { id:pid, key:'가회사', name:'가회사 주식회사', share:10, cap:5, override:null, pay:10, seq:5, note:'', enabled:true, startMonth:month(2).key });
    const [party] = await db.query('select document_company_id,revision from public.erp_sales_parties where id=$1', [parties.가]);
    assert.deepEqual(party, { document_company_id:pid, revision:2 });
    assert.ok((await db.rpc('erp_sales_bootstrap')).documentCompanies.some(c => c.id === pid));
    const history = await db.query("select entity_kind,action,before_data,after_data from public.erp_sales_history where action='register_client' or (entity_kind='party' and action='update')");
    assert.equal(history.length, 2, 'one party link and one registration entry');
    for (const entry of history) {
      assert.deepEqual(entry.before_data, { document_company_id:null });
      assert.deepEqual(entry.after_data, { document_company_id:pid });
    }
    assert.equal(await ledgers(), ledgerBefore);
    assert.deepEqual([await rowText(1), await rowText(2)], drafts, 'saved drafts are not rewritten');
    assert.deepEqual([await rowText(-1), await rowText(0)], confirmedBefore, 'confirmed months stay byte-identical');
  });

  await check('등재 뒤 완료 단계 되돌림·거래처 변경·서류 연결 해제 차단, 근거 보완은 허용', async () => {
    for (const stage of ['contract', 'payment', 'register']) for (const state of ['none', 'progress'])
      await rejects(setStage(a, stage, state), 'ERP_PARENT_REGISTERED_LOCKED');
    for (const party_id of ['', parties.나]) await rejects(db.rpc('erp_sales_parent_save', { p_id:a.id, p_revision:a.revision, p_data:{ name:'가', party_id } }), 'ERP_PARENT_REGISTERED_LOCKED');
    await rejects(db.raw(`update public.erp_sales_parties set document_company_id=null where id='${parties.가}'`), 'ERP_PARENT_REGISTERED_LOCKED');
    a = await setStage(a, 'payment', 'confirmed');
    a = await setStage(a, 'verbal', 'progress');
    a = await db.rpc('erp_sales_parent_save', { p_id:a.id, p_revision:a.revision, p_data:{ name:'가', party_id:parties.가, memo:'가상 메모' } });
    assert.equal(a.document_company_id, pid);
  });

  const five = await doc('company_defaults');
  await check('시작 월 전은 4곳, 시작 월부터 5곳만 저장·확정 (구버전 탭 차단)', async () => {
    assert.equal((await save(1, four, 1)).payload.companies.length, 4);
    await rejects(save(1, five, 2), 'INVALID_COMPANIES');
    await rejects(save(2, four, 1), 'INVALID_COMPANIES');
    await rejects(doc('confirm', { ...at(2), p_expected_revision:1 }), 'INVALID_COMPANIES');
    await rejects(save(2, [...five, { ...five[4], id:'parent-' + randomUUID(), seq:6 }], 1), 'INVALID_COMPANIES');
    await rejects(save(2, [...four, { ...four[0], seq:5 }], 1), 'COMPANY_ID_MISMATCH');
    await rejects(save(2, five.map(c => c.id === pid ? { ...c, key:'다른 약칭' } : c), 1), 'COMPANY_ID_MISMATCH');
    await rejects(save(2, five.map(({ key, ...c }) => c.id === pid ? c : { ...c, key }), 1), 'COMPANY_ID_MISMATCH');
    await save(2, five, 1);
    const confirmed = await doc('confirm', { ...at(2), p_expected_revision:2 });
    const old = JSON.parse(before).confirmed.calculationSnapshot;
    const strip = ({ yearMonth, ...rest }) => rest;
    assert.deepEqual(confirmed.calculationSnapshot.slice(1, 4).map(strip), old.slice(1).map(strip), 'existing amounts do not move');
    // 총 산입 41명 × 10% = 4명, 906,500원 × 4명
    assert.deepEqual(confirmed.calculationSnapshot[4], { companyId:pid, yearMonth:month(2).key, totalCredit:41, calculatedHeadcount:4, appliedHeadcount:4,
      unitPrice:906500, supplyAmount:3626000, vatAmount:362600, totalAmount:3988600, reduced:false });
    await doc('confirm', { ...at(1), p_expected_revision:2 });
    assert.equal((await doc('get_month', at(1))).calculationSnapshot.length, 4);
  });

  await check('전월 복사: 시작 월에 신규를 기본값으로 포함, 이후 달은 중복 없음', async () => {
    await clearMonth(2);
    const copied = await doc('copy_previous', at(2));
    const { startMonth, ...added } = five[4];
    assert.deepEqual(copied.payload.companies.at(-1), added);
    assert.deepEqual(copied.payload.companies.map(c => c.id), five.map(c => c.id));
    const next = await doc('copy_previous', at(3));
    assert.deepEqual(next.payload.companies, copied.payload.companies);
    await clearMonth(3);
  });

  await check('신규 id의 발송 원본 경로·1~3차 발송 기록', async () => {
    const draft = await doc('get_month', at(2));
    // The monthly override occupies the next registration's default sequence.
    draft.payload.companies[0].seq = 6;
    await save(2, draft.payload.companies, 1);
    await save(3, draft.payload.companies);
    const { revision } = await doc('confirm', { ...at(2), p_expected_revision:2 });
    const digest = 'b'.repeat(64);
    const file = (step, id = pid) => `sent/${month(2).key}/${id}/${revision}/${step}/${digest}.pdf`;
    const upload = path => db.as(OPS, 'authenticated', "insert into storage.objects values('monthly-client-documents',$1,'{\"mimetype\":\"application/pdf\",\"size\":1024}')", [path]);
    await rejects(upload(file(1, 'parent-' + randomUUID())), 'row-level security');
    const complete = step => db.rpc('monthly_dispatch_complete', { ...at(2), p_expected_revision:revision, p_company:pid, p_step:step, p_digest:digest });
    await rejects(complete(1), 'MISSING_DISPATCH_FILE');
    await upload(file(1)); await complete(1);
    await upload(file(2)); await complete(2);
    assert.equal((await db.as(OPS, 'authenticated', 'select name from storage.objects')).length, 2);
    await complete(3);
    const status = await db.rpc('monthly_dispatch_status', { ...at(2), p_expected_revision:revision, p_with_parts:true });
    assert.deepEqual(status.receipts.map(r => [r.company, r.step]), [[pid, 1], [pid, 2], [pid, 3]]);
  });

  await check('두 번째 등재: 순번·지분은 기존 등재분까지 합산, 진행된 달 이후만 가능', async () => {
    let b = (await db.rpc('erp_sales_parent_list')).items.find(i => i.party_id === parties.나);
    b = await setStage(b, 'register', 'confirmed');
    await rejects(register(b, { key:'가 회사' }), 'ERP_PARENT_CLIENT_DUPLICATE');
    await rejects(register(b, { key:'나회사', share:'21.6', start:month(3).key }), 'ERP_PARENT_SHARE_EXCEEDED');
    await rejects(register(b, { key:'나회사' }), 'ERP_PARENT_MONTH_LOCKED');
    b = await register(b, { key:'나회사', share:'21.5', start:month(3).key });
    const all = await doc('company_defaults');
    assert.deepEqual(all.map(c => c.seq), [1, 2, 3, 4, 5, 6]);
    assert.equal((await save(4, all)).payload.companies.length, 6);
    await rejects(doc('save_company_defaults', { p_company_defaults:five }), 'INVALID_COMPANY_DEFAULTS');
    assert.equal((await doc('save_company_defaults', { p_company_defaults:all }))[5].startMonth, month(3).key);
  });

  await check('월별 순번 충돌 시 기존 초안과 전월 복사 모두 신규 회사만 재배정하고 저장·확정', async () => {
    const prior = await rowText(2);
    const defaults = await doc('company_defaults');
    const draft = await doc('get_month', at(3));
    const saved = draft.payload.companies;
    const merged = [...saved, ...core.missingCompanies(saved, defaults)];
    assert.deepEqual(merged.map(c => c.seq), [6, 2, 3, 4, 5, 1]);
    assert.equal(defaults.at(-1).seq, 6);
    assert.deepEqual(core.missingCompanies(saved, [...defaults, { id:'extra', seq:1 }]).map(c => c.seq), [7, 1]);
    await save(3, merged, draft.revision);
    await doc('confirm', { ...at(3), p_expected_revision:2 });
    await clearMonth(3);
    const copied = await doc('copy_previous', at(3));
    const byId = companies => Object.fromEntries(companies.map(c => [c.id, c]));
    assert.deepEqual(byId(copied.payload.companies), byId(payload(3, merged).companies));
    await save(3, copied.payload.companies, copied.revision);
    await doc('confirm', { ...at(3), p_expected_revision:2 });
    assert.equal(await rowText(2), prior);
  });

  await check('id 형식·기존 4곳 짝·시작일 제약', async () => {
    const insert = (id, key, start) => db.raw(`insert into public.monthly_client_document_company_defaults values('${id}','${key}','제약 확인',1,1,null,1,90,'${OPS}',now(),${start})`);
    await rejects(insert('other', '제약', "'2099-01-01'"), 'company_key_check');
    await rejects(insert('parent-' + randomUUID(), '제약', 'null'), 'company_key_check');
    await rejects(insert('parent-' + randomUUID(), '제약', "'2099-01-02'"), 'start_month');
    await rejects(insert('parent-' + randomUUID(), '범한 메카텍', "'2099-01-01'"), 'company_key_unique');
    await rejects(db.raw("update public.monthly_client_document_company_defaults set company_key='바꾼 약칭' where company_id='samhyeon'"), 'company_key_check');
    assert.deepEqual([await rowText(-1), await rowText(0)], confirmedBefore);
  });

  await check('새해 전월 복사는 해당 연도 부담기초액을 사용하고, 설정이 없으면 이전 금액을 유지', async () => {
    const rolloverDb = await createParentDatabase();
    try {
      await rolloverDb.raw(readFileSync('supabase/migrations/20261225104500_monthly_documents_2027_levy_base.sql', 'utf8'));
      const settings = await rolloverDb.rpc('monthly_client_documents_get');
      assert.equal(settings.baseAmountByYear[2027], 1342000);
      const companies = settings.defaults.map(({ startMonth, ...company }) => ({ ...company, enabled: true }));
      const saveDecember = (year, base) => rolloverDb.rpc('monthly_client_documents_save', {
        p_year: year, p_month: 12, p_expected_revision: 0,
        p_payload: { companies, common: {
          year, month: 12, docDate: `${year}-12-10`, perfDate: `${year}-12-14`, perfDates: [`${year}-12-14`],
          workDescription: '합성 작업', place: '합성 장소', safety: 'outdoor', severe: 20, mildF: 0, mildM: 3,
          base, rate: 70, note: '', extras: [{ name: '합성 프로그램', description: '합성 설명' }],
        } },
      });
      await saveDecember(2026, 1295000);
      const january = await rolloverDb.rpc('monthly_client_documents_copy_previous', { p_year: 2027, p_month: 1 });
      assert.equal(january.payload.common.base, 1342000);
      assert.deepEqual(january.payload.common.extras, []);
      assert.deepEqual(january.payload.common.perfDates, ['']);
      assert.equal(january.payload.common.workDescription, '');
      await saveDecember(2027, 1370000);
      const nextJanuary = await rolloverDb.rpc('monthly_client_documents_copy_previous', { p_year: 2028, p_month: 1 });
      assert.equal(nextJanuary.payload.common.base, 1370000);
    } finally {
      await rolloverDb.close();
    }
  });
  console.log(`parent register isolated checks: ${count} passed`);
} finally { await db.close(); }
