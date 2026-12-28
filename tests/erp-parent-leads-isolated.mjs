// 발굴 명단의 DB 계약. 합성 자료만 쓰는 격리 PostgreSQL에서 실행한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LEAD_REPRESENTATIVE_MIGRATION, LEAD_CALL_QUALITY_MIGRATION } from './helpers/erp-parent-pipeline-db.mjs';
import { randomUUID as uuid } from 'node:crypto';
import { nameKey } from '../app/assets/erp-parent-leads.mjs';
import { createCompensationDatabase, OPS, LEAD, WORKER } from './helpers/erp-parent-compensation-db.mjs';

const db = await createCompensationDatabase({ representative:false });
const rejects = (promise, code) => assert.rejects(promise, error => String(error.message).includes(code), code);
const list = (p_filter = {}, options) => db.rpc('erp_sales_parent_leads', { p_filter }, options);
// 배열 인자는 드라이버가 PostgreSQL 배열로 바꾸므로 JSON 문자열로 넘긴다.
const load = (rows, options) => db.rpc('erp_sales_parent_lead_import', { p_rows:JSON.stringify(rows) }, options);
const register = (p_id, extra = {}, options) => db.rpc('erp_sales_parent_lead_register', { p_id, p_prospect_id:uuid(), p_link:null, p_new:false, ...extra }, options);
const settle = (p_id, p_kind, p_note = '', p_recheck = null, options) => db.rpc('erp_sales_parent_lead_settle', { p_id, p_kind, p_note, p_recheck }, options);
const names = result => result.items.map(item => item.name);
const lead = { actor:LEAD };
try {
  await db.raw(`create table public.positions(id uuid primary key default gen_random_uuid(),name text);
    alter table public.profiles add column position_id uuid references public.positions(id);`);
  // 기존 조사 원문을 보존하고, 명확한 연구 태그의 이름만 독립 칸으로 이관한다.
  const research = [
    {name:'가상 이관 A',region:'경남',employee_count:400,duty_count:12,disabled_count:2,public_body:true,source:'고용노동부 2026.12.18 공표(2025.12 기준) | 2026.12.28 공개자료 조사 | 대표/기관장: 가상대표 (홈페이지 확인) | 전화: 확인 필요',phone:'055-000-0011'},
    {name:'가상 이관 B',region:'경남',source:'2026.12.28 공개자료 조사 | 대표/기관장: 가상기관장 (기관장 확인 필요)'},
    {name:'가상 이관 C',region:'경남',source:'2026.12.28 공개자료 조사 | 대표/기관장 미확인'},
    {name:'가상 이관 D',region:'경남',source:'다른 자료 | 대표/기관장: 가상과거 (과거 자료)'}
  ];
  await load(research);
  const snapshot = await db.query('select id,source,phone from private.erp_parent_leads order by id');
  await db.raw(readFileSync(LEAD_REPRESENTATIVE_MIGRATION, 'utf8'));
  assert.deepEqual(await db.query('select id,source,phone from private.erp_parent_leads order by id'),snapshot);
  const migrated = await db.query('select name,representative_name,representative_status from private.erp_parent_leads order by name');
  assert.deepEqual(migrated.map(r => [r.representative_name,r.representative_status]),[['가상대표','public'],['가상기관장','review'],['','unknown'],['','unknown']]);
  assert.equal((await list({ search:'가상대표' })).total, 1);
  await db.raw(readFileSync(LEAD_CALL_QUALITY_MIGRATION, 'utf8'));
  assert.deepEqual(await db.query('select id,source,phone from private.erp_parent_leads order by id'),snapshot);
  const migratedQuality = (await list({search:'가상이관A'})).items[0];
  assert.deepEqual([migratedQuality.employment_basis_period,migratedQuality.publication_date,migratedQuality.phone_status,migratedQuality.phone_kind,migratedQuality.phone_checked_on,migratedQuality.call_eligible],
    ['2025-12','2026-12-18','review','unknown','2026-12-28',false], '민간 공표 표식의 출자곤란 기관도 민간 기준일만 이관한다');
  assert.match(migratedQuality.phone_source,/전화: 확인 필요/);
  const oldPhoneParams = {p_id:migratedQuality.id,p_expected_phone:migratedQuality.phone,p_expected_status:migratedQuality.phone_status,p_expected_kind:migratedQuality.phone_kind,
    p_expected_checked_on:migratedQuality.phone_checked_on,p_expected_source:migratedQuality.phone_source};
  const savePhoneParams = {...oldPhoneParams,p_phone:'055-000-0012',p_status:'confirmed',p_kind:'department',p_checked_on:db.today,p_source:'가상 인사팀 직접 통화'};
  await rejects(db.rpc('erp_sales_parent_lead_set_phone',{...savePhoneParams,p_checked_on:null}), 'ERP_INVALID_INPUT');
  await rejects(db.rpc('erp_sales_parent_lead_set_phone',{...savePhoneParams,p_source:''}), 'ERP_INVALID_INPUT');
  await rejects(db.rpc('erp_sales_parent_lead_set_phone',savePhoneParams,lead), 'ERP_FORBIDDEN');
  assert.equal((await db.rpc('erp_sales_parent_lead_set_phone',savePhoneParams)).phone_kind,'department');
  await rejects(db.rpc('erp_sales_parent_lead_set_phone',savePhoneParams),'ERP_REVISION_CONFLICT');
  await load([{name:'가상 이관 A',region:'경남',industry:'가상'}]);
  const preserved = (await list({search:'가상이관A'})).items[0];
  assert.deepEqual([preserved.phone_status,preserved.phone_kind,preserved.phone_source,preserved.publication_date],['confirmed','department','가상 인사팀 직접 통화','2026-12-18']);
  await load([{name:'가상 이관 A',region:'경남',phone:'055-000-0013',duty_count:13}]);
  const changed = (await list({search:'가상이관A'})).items[0];
  assert.deepEqual([changed.phone_status,changed.phone_kind,changed.phone_checked_on,changed.phone_source,changed.publication_date],['review','unknown',null,'',null]);
  await load([{name:'가상 이관 A',region:'경남',phone:''}]);
  assert.equal((await list({search:'가상이관A'})).items[0].phone_status,'unknown');
  // 신규 정확 표식도 구조화되며, 없는 공표값·지금 시점의 인원은 채우지 않는다.
  await load([{name:'가상 신규 공표',region:'경남',employee_count:500,duty_count:15,disabled_count:5,source:'고용노동부 2026.12.18 공표(2025.12 기준)'},{name:'가상 신규 미상',region:'경남',employee_count:500,duty_count:15,source:'고용노동부 2026.12.18 공표(2025.12 기준)'}]);
  assert.deepEqual((await list({search:'가상신규'})).items.map(i=>i.publication_date).sort(),['2026-12-18',null]);
  await db.raw('delete from private.erp_parent_leads');
  const old = uuid();
  await db.rpc('erp_sales_parent_save', { p_id:old, p_revision:0, p_data:{ name:'㈜가상 기존', memo:'원래 메모' } });
  const before = await db.query('select * from private.erp_parent_prospects order by id');

  const rows = [
    { name:'가상부산 주식회사', region:'부산', city:'남구', industry:'제조업', employee_count:500, duty_count:15, disabled_count:1, repeat_years:10, source:'가상 공표' },
    { name:'주식회사 가상경남소', region:'경남', city:'창원시', industry:'제조업', employee_count:200, levy_paid:10000000, source:'가상 납부', address:'가상로 2' },
    { name:'주식회사 가상경남대', region:'경남', city:'김해시', industry:'건설업', employee_count:900, levy_paid:300000000, source:'가상 납부', address:'가상로 1' },
    { name:'가상서울', region:'서울', city:'중구', industry:'건설업', employee_count:3000, duty_count:93, disabled_count:0, source:'가상 공표' },
    { name:'가상미상', region:'경남', city:'창원시', industry:'교육', employee_count:5000, employee_basis:'pension', source:'가상 연금' },
    { name:'가상충족', region:'경남', city:'창원시', employee_count:400, duty_count:12, disabled_count:12, source:'가상 공표' },
    { name:'가상 기존', region:'경남', city:'창원시', employee_count:150, levy_paid:20000000, source:'가상 납부' }
  ];
  assert.deepEqual(await load(rows), { added:7, updated:0, unmatched:0 });
  // 후보 원장은 명단을 올려도 바뀌지 않는다.
  assert.deepEqual(await db.query('select * from private.erp_parent_prospects order by id'), before);

  // 부담금 → 지역 → 부담금 규모. 부족하지 않다고 확인된 곳과 모르는 곳은 4순위다.
  const all = await list();
  assert.deepEqual(names(all), ['주식회사 가상경남대','주식회사 가상경남소','가상부산 주식회사','가상서울','가상미상','가상충족']);
  assert.deepEqual(all.items.map(i => i.grade), [1,1,2,3,4,4]);
  assert.deepEqual(all.places, { open:6, linked:1, fulfilled:0, excluded:0, all:7 });
  assert.deepEqual(all.grades, { 1:2, 2:1, 3:1, 4:2 });
  const seoul = all.items.find(i => i.name === '가상서울');
  assert.deepEqual([seoul.disabled_count, seoul.shortage, seoul.scale], [0, 93, 93 * 1295000 * 12]);
  const unknown = all.items.find(i => i.name === '가상미상');
  assert.deepEqual([unknown.disabled_count, unknown.shortage, unknown.rate], [null, null, null]);

  for (const [filter, expected] of [[{ region:'near' }, 5], [{ region:'far' }, 1], [{ region:'경남', city:'김해시' }, 1], [{ job:'zero' }, 1],
    [{ job:'short' }, 2], [{ job:'fit' }, 0], [{ kind:'public' }, 0], [{ kind:'company' }, 6], [{ job:'unknown' }, 3], [{ repeat:'3' }, 1], [{ levy:'any' }, 4], [{ levy:'100' }, 3], [{ size:'1000' }, 2],
    [{ industry:'건설업' }, 2], [{ search:'(주) 가상 경남' }, 2], [{ search:'주식회사' }, 0], [{ grade:'4' }, 2], [{ place:'linked' }, 1], [{ place:'all' }, 7]]) {
    assert.equal((await list(filter)).total, expected, JSON.stringify(filter));
  }
  for (const bad of [{ place:'x' }, { page:'-1' }, { grade:'9' }, { size:'7' }, { kind:'x' }, { sort:'x;drop' }, []]) await rejects(list(bad), 'ERP_INVALID_INPUT');
  assert.deepEqual(names(await list({ sort:'size' })).slice(0, 2), ['가상미상','가상서울']);

  // 다시 올리면 파일에 있는 칸만 바꾼다. 없는 칸은 지키고, 비워 둔 칸은 지운다.
  assert.deepEqual(await load([{ name:'(주)가상경남대', region:'경남', city:'김해시', employee_count:950, source:'가상 갱신' }]), { added:0, updated:1, unmatched:0 });
  const again = (await list({ search:'가상경남대' })).items[0];
  assert.deepEqual([again.employee_count, again.levy_paid, again.address], [950, 300000000, '가상로 1']);
  // 번호 칸만 올리면 번호만 바뀌고, 번호 칸이 없는 파일은 번호를 지우지 않는다.
  await load([{ name:'(주)가상경남대', region:'경남', city:'김해시', phone:' 055-000-0000 ' }]);
  await load([{ name:'(주)가상경남대', region:'경남', city:'김해시', employee_count:950 }]);
  const called = (await list({ search:'가상경남대' })).items[0];
  assert.deepEqual([called.phone, called.levy_paid, called.address, called.source], ['055-000-0000', 300000000, '가상로 1', '가상 갱신']);
  await rejects(load([{ name:'가', region:'경남', phone:'0'.repeat(101) }]), 'ERP_PARENT_LEAD_VALUE');
  await load([{ name:'(주)가상경남대', region:'경남', city:'김해시', representative_name:'가상대표', representative_status:'public' }]);
  await load([{ name:'(주)가상경남대', region:'경남', city:'김해시', employee_count:950 }]);
  const rep = (await list({ search:'가상대표' })).items[0];
  assert.deepEqual([rep.id,rep.representative_name,rep.representative_status,rep.phone],[called.id,'가상대표','public',called.phone]);
  const updateRep = (name,status,options) => db.rpc('erp_sales_parent_lead_set_representative',{
    p_id:rep.id,p_name:name,p_status:status,p_expected_name:'가상대표',p_expected_status:'public'
  },options);
  await rejects(updateRep('가상수정','confirmed',lead),'ERP_FORBIDDEN');
  await rejects(updateRep('가상수정','unknown'),'ERP_INVALID_INPUT');
  await updateRep('가상수정','confirmed');
  await rejects(updateRep('가상오류','review'),'ERP_REVISION_CONFLICT');
  assert.equal((await list({search:'가상수정'})).items[0].representative_status,'confirmed');
  await rejects(load([{name:'가상 잘못',region:'경남',representative_name:'가상',representative_status:'unknown'}]),'ERP_PARENT_LEAD_VALUE');
  await load([{name:'(주)가상경남대',region:'경남',city:'김해시',representative_name:''}]);
  assert.deepEqual([(await list({search:'가상경남대'})).items[0].representative_name,(await list({search:'가상경남대'})).items[0].representative_status],['','unknown']);

  for (const bad of [{ name:'', region:'경남' }, { name:'가', region:'경남', employee_count:-1 }, { name:'가', region:'경남', employee_count:'많음' }, { name:'가' },
    { name:'가', region:'경남', repeat_years:5 }, { name:'가', region:'경남 어딘가' }].map(row => [row])) await rejects(load(bad), 'ERP_PARENT_LEAD_VALUE');
  for (const bad of [[], Array(501).fill(rows[0]), { name:'가' }]) await rejects(load(bad), 'ERP_INVALID_INPUT');
  await rejects(load([rows[0], rows[0]]), 'ERP_PARENT_LEAD_REPEATED');

  await load([{ name:'가상되돌림', region:'부산', employee_count:900, duty_count:27, disabled_count:0, repeat_years:10, levy_paid:5, source:'옛 자료' }]);
  await load([{ name:'가상되돌림', region:'부산', employee_count:150, duty_count:null, disabled_count:null, repeat_years:null, levy_paid:null, source:'새 자료' }]);
  const cleared = (await list({ search:'가상되돌림' })).items[0];
  assert.deepEqual([cleared.employee_count, cleared.shortage, cleared.repeat_years, cleared.levy_paid, cleared.grade], [150, null, null, null, 4]);

  // 다른 회사를 합치거나 잇지 않는다. 100명 미만의 부족 인원은 부담금 근거가 아니다.
  for (const name of ['㈜가상 A-1','가상A1(1공장)','(재)가상.재단','（주）가상','유한회사 가상,B','ABC 주식회사','주식회사'])
    assert.equal((await db.query(`select private.erp_parent_name_key('${name}') as k`))[0].k, nameKey(name), name);
  const twin = uuid();
  await db.rpc('erp_sales_parent_save', { p_id:twin, p_revision:0, p_data:{ name:'가상쌍둥이' } });
  assert.deepEqual(await load([{ name:'가상쌍둥이', region:'서울' }, { name:'가상쌍둥이', region:'부산', city:'남구' }, { name:'가상중공업(1공장)', region:'경남' },
    { name:'가상중공업(2공장)', region:'경남', prospect_name:'없는 후보' }, { name:'가상작은곳', region:'경남', employee_count:80, duty_count:2, disabled_count:0 },
    { name:'가상병원', region:'경남', public_body:true, levy_paid:7 }]), { added:6, updated:0, unmatched:1 });
  const twins = (await list({ search:'가상쌍둥이', place:'all' })).items;
  assert.deepEqual(twins.map(i => i.linked), [null, null]);
  assert.deepEqual((await list({ search:'가상작은곳' })).items.map(i => [i.grade, i.shortage, i.scale]), [[4, 2, 0]]);
  assert.deepEqual([(await list({ kind:'company', grade:'1' })).public_bodies, (await list({ kind:'public' })).total], [1, 1]);
  await rejects(register(twins[0].id), 'ERP_PARENT_LEAD_SIMILAR');
  const third = await register(twins[0].id, { p_new:true });
  assert.equal(third.name, '가상쌍둥이 (부산 남구)');
  // 연결을 풀면 후보는 남고, 다시 올려도 저절로 이어지지 않는다.
  const kept = (await list({ search:'가상기존', place:'linked' })).items[0];
  await rejects(db.rpc('erp_sales_parent_lead_unlink', { p_id:kept.id, p_prospect_id:third.id }), 'ERP_PARENT_LEAD_LINKED');
  await db.rpc('erp_sales_parent_lead_unlink', { p_id:kept.id, p_prospect_id:old });
  await load([rows[6]]);
  assert.equal((await list({ search:'가상기존' })).items[0].place, 'open');
  await register(kept.id, { p_link:old });
  // 후보가 고용 충족이면 명단에서도 순위를 빼고, 기존 모회사는 따로 알린다.
  const p_state = (id, p_revision, more) => db.rpc('erp_sales_parent_save', { p_id:id, p_revision, p_data:{ name:'가상쌍둥이 (부산 남구)', ...more } });
  assert.equal((await list({search:'가상쌍둥이',place:'linked'})).items.find(i=>i.linked?.id===third.id).call_block_reason,'기존 후보');
  const held = await p_state(third.id,third.revision,{status:'hold',status_note:'가상 보류 사유'});
  assert.equal((await list({search:'가상쌍둥이',place:'linked'})).items.find(i=>i.linked?.id===third.id).call_block_reason,'보류');
  const full = await p_state(third.id, held.revision, { employment_status:'fulfilled' });
  assert.deepEqual((await list({ search:'가상쌍둥이', place:'fulfilled' })).items.map(i => i.grade), [0]);
  await p_state(third.id, full.revision, { status:'closed', status_note:'기존 모회사' });
  assert.deepEqual((await list({ search:'가상쌍둥이', place:'linked' })).items.map(i => [i.grade, i.linked.existing,i.call_eligible,i.call_block_reason]), [[0, true,false,'기존 모회사']]);
  const made0 = (await db.query('select count(*)::int n from private.erp_parent_prospects'))[0].n;

  // 후보로 등록. 같은 요청은 한 번만 만들고, 고용 상태는 단정하지 않는다.
  const p_prospect_id = uuid();
  const made = await register(again.id, { p_prospect_id });
  assert.deepEqual([made.id, made.name, made.employee_count, made.employment_status, made.status], [p_prospect_id, '(주)가상경남대', 950, 'unknown', 'active']);
  assert.match(made.memo, /주소: 가상로 1/);
  assert.equal((await register(again.id, { p_prospect_id })).id, p_prospect_id);
  await rejects(register(again.id), 'ERP_PARENT_LEAD_LINKED');
  await rejects(settle(again.id, 'excluded', '사유'), 'ERP_PARENT_LEAD_LINKED');
  assert.equal((await db.query('select count(*)::int n from private.erp_parent_prospects'))[0].n, made0 + 1);
  // 후보 목록에는 이름이 같은 기존 후보까지 중요도가 붙는다.
  const board = await db.rpc('erp_sales_parent_list');
  assert.deepEqual([board.leads[p_prospect_id].grade, board.leads[old].grade, board.leads[old].levy_paid], [1, 1, 20000000]);

  // 이름이 비슷한 후보가 있으면 고르게 한다.
  await load([{ name:'가상 기존 산업', region:'경남', city:'창원시', employee_count:120 }, { name:'가상 기존 물류', region:'경남', city:'창원시', employee_count:130 }]);
  const near = (await list({ search:'가상기존산업' })).items[0];
  assert.deepEqual((await db.rpc('erp_sales_parent_lead_check', { p_id:near.id })).map(s => s.id), [old]);
  await rejects(register(near.id), 'ERP_PARENT_LEAD_SIMILAR');
  assert.equal((await register(near.id, { p_link:old })).id, old);
  assert.equal((await db.query(`select memo from private.erp_parent_prospects where id='${old}'`))[0].memo, '원래 메모');
  const apart = (await list({ search:'가상기존물류' })).items[0];
  assert.equal((await register(apart.id, { p_new:true })).name, '가상 기존 물류');

  // 고용 충족은 재확인일까지 빠졌다가 돌아온다. 제외는 사유가 필요하다.
  const busan = (await list({ search:'가상부산' })).items[0];
  await rejects(settle(busan.id, 'fulfilled', '', db.today), 'ERP_INVALID_INPUT');
  await settle(busan.id, 'fulfilled', '전화로 확인', '2099-01-04');
  assert.deepEqual((await list({ search:'가상부산' })).places, { open:0, linked:0, fulfilled:1, excluded:0, all:1 });
  await db.raw(`update private.erp_parent_leads set recheck_on='${db.today}' where id='${busan.id}'`);
  assert.equal((await list({ search:'가상부산' })).items[0].place, 'open');
  assert.deepEqual([(await list({search:'가상부산'})).items[0].call_eligible,(await list({search:'가상부산'})).items[0].call_block_reason],[false,'고용 재확인']);
  await rejects(settle(seoul.id, 'excluded', ' '), 'ERP_PARENT_REASON_REQUIRED');
  await settle(seoul.id, 'excluded', '너무 멂');
  await rejects(register(seoul.id), 'ERP_PARENT_LEAD_EXCLUDED');
  await load([rows[3]]);
  assert.equal((await list({ place:'excluded' })).total, 1, '다시 올려도 제외가 풀리지 않는다');
  await settle(seoul.id, null);
  await load([{ name:'가상메모', region:'부산', employee_count:300 }]);
  const noted = (await list({ search:'가상메모' })).items[0];
  await settle(noted.id, 'fulfilled', '의무 9명 채움');
  assert.equal((await register(noted.id)).memo, '고용 충족으로 정리했던 회사: 의무 9명 채움');
  assert.equal((await list({ place:'excluded' })).total, 0);

  // 권한: 지정 전에는 못 보고, 보기만은 읽기만, 기록까지는 등록·정리까지. 올리기는 운영총괄만 한다.
  await rejects(list({}, lead), 'ERP_FORBIDDEN');
  for (const level of ['view','record']) {
    const grant = (await db.rpc('erp_sales_parent_access')).grants[0]?.id ?? null;
    await db.rpc('erp_sales_parent_set_access', { p_profile_id:LEAD, p_level:level, p_expected:grant });
    const seen = await list({}, lead);
    assert.deepEqual([seen.can_write, seen.can_import], [level === 'record', false], level);
    await rejects(load([rows[0]], lead), 'ERP_FORBIDDEN');
    await rejects(db.rpc('erp_sales_parent_lead_set_phone',savePhoneParams,lead),'ERP_FORBIDDEN');
    // 납부 기록은 기록 권한부터 보인다. 보기만 하는 사람에게는 금액·출처·순위·정렬·거르기 어디에도 드러나지 않는다.
    const paid = (await list({ place:'all', search:'가상경남소' }, lead)).items[0];
    const marks = (await db.rpc('erp_sales_parent_list', {}, lead)).leads[p_prospect_id];
    const cut = (await list({ place:'all', levy:'any', search:'가상경남소' }, lead)).total;
    assert.deepEqual([paid.levy_paid, paid.source, paid.scale, paid.grade, marks.levy_paid, marks.grade, cut, seen.levy_hidden],
      level === 'view' ? [null, '', 0, 4, null, 4, 0, true] : [10000000, '가상 납부', 10000000, 1, 300000000, 1, 1, false], level);
    if (level === 'view') {
      // 납부 업체만 다르게 비어 있으면 그것이 곧 표시가 된다.
      assert.equal((await list({ place:'all', search:'가상부산' }, lead)).total, 0, '주소가 빈 줄은 보이지 않는다');
      const every = [...(await list({ place:'all' }, lead)).items, ...Object.values((await db.rpc('erp_sales_parent_list', {}, lead)).leads)];
      assert.deepEqual([...new Set(every.map(i => JSON.stringify([i.source, i.employee_basis, i.levy_paid,i.publication_date,i.employment_basis_period,i.phone_source])))], ['["",null,null,null,null,""]']);
      assert.deepEqual([...new Set((await db.query("select info_source from private.erp_parent_prospects where info_source like '발굴%'")).map(r => r.info_source))], ['발굴 명단']);
      for (const name of ['erp_sales_parent_leads','erp_sales_parent_list']) assert.doesNotMatch(JSON.stringify(await db.rpc(name, name.endsWith('leads') ? { p_filter:{ place:'all' } } : {}, lead)), /가상 납부|가상 갱신|300000000/, name);
      await rejects(settle(seoul.id, 'excluded', '사유', null, lead), 'ERP_FORBIDDEN');
      await rejects(register(seoul.id, {}, lead), 'ERP_FORBIDDEN');
      await rejects(db.rpc('erp_sales_parent_lead_unlink', { p_id:kept.id, p_prospect_id:old }, lead), 'ERP_FORBIDDEN');
    } else assert.equal((await register(seoul.id, {}, lead)).name, '가상서울');
  }
  await rejects(list({}, { actor:WORKER }), 'ERP_FORBIDDEN');
  await assert.rejects(list({}, { actor:'', role:'anon' }), /permission denied/);
  await assert.rejects(db.as(OPS, 'authenticated', 'select * from private.erp_parent_leads'), /permission denied/);

  // 통화로 확인한 실제 고용 충족 상태는 원자 저장되고, 재전송은 중복 통화를 만들지 않는다.
  const fulfillCandidate=uuid(), fulfillRequest=uuid();
  const contactCandidate=await db.rpc('erp_sales_parent_save',{p_id:fulfillCandidate,p_revision:0,p_data:{name:'가상 충족 전화 후보',phone:'055-000-0014',memo:'원본 메모'}});
  const fulfillPayload={p_id:fulfillRequest,p_prospect_id:fulfillCandidate,p_revision:contactCandidate.revision,p_data:{counterpart:'가상 인사팀',verified_on:db.today,duty_count:5,disabled_count:5,recheck_on:db.today,note:'가상 통화'}};
  const fulfillment=()=>db.rpc('erp_sales_parent_quick_fulfilled',fulfillPayload);
  await rejects(db.rpc('erp_sales_parent_quick_fulfilled',{...fulfillPayload,p_data:{...fulfillPayload.p_data,disabled_count:4}}),'ERP_INVALID_INPUT');
  await rejects(db.rpc('erp_sales_parent_quick_fulfilled',{...fulfillPayload,p_revision:contactCandidate.revision+1}),'ERP_REVISION_CONFLICT');
  assert.equal((await db.query('select count(*)::int n from private.erp_parent_quick_records where prospect_id=$1',[fulfillCandidate]))[0].n,0);
  const fulfilledCall=await fulfillment();
  assert.deepEqual([fulfilledCall.status,fulfilledCall.employment_status,fulfilledCall.counterpart,fulfilledCall.phone,fulfilledCall.memo,fulfilledCall.verified_on],['hold','fulfilled','가상 인사팀','055-000-0014','원본 메모',db.today]);
  assert.equal((await fulfillment()).revision,fulfilledCall.revision);
  assert.equal((await db.query('select count(*)::int n from private.erp_parent_quick_records where prospect_id=$1',[fulfillCandidate]))[0].n,1);
  await rejects(db.rpc('erp_sales_parent_quick_fulfilled',{...fulfillPayload,p_data:{...fulfillPayload.p_data,note:'다른 요청'}}),'ERP_REQUEST_REUSE');
  await rejects(db.rpc('erp_sales_parent_quick_fulfilled',{...fulfillPayload,p_id:uuid(),p_revision:fulfilledCall.revision}),'ERP_INVALID_INPUT');
  await assert.rejects(db.rpc('erp_sales_parent_quick_fulfilled',fulfillPayload,{actor:'',role:'anon'}),/permission denied/);

  // 실제 규모에서도 목록이 바로 나온다.
  for (let i = 0; i < 6; i++) await load(Array.from({ length:500 }, (_, n) => ({ name:`가상대량${i}-${n}`, region:'부산', city:'북구', employee_count:80 + n })));
  const started = performance.now();
  const page = await list({ region:'부산', page:'2' });
  const took = performance.now() - started;
  assert.deepEqual([page.items.length, page.total], [50, 3002]);
  assert.ok(took < 2500, `목록 ${took}ms`);
  console.log(`ok - 발굴 명단 중요도·필터·올리기·등록·고용 충족·제외와 권한 (3천 곳 ${Math.round(took)}ms)`);
} finally { await db.close(); }
