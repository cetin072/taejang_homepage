// 발굴 명단의 DB 계약. 합성 자료만 쓰는 격리 PostgreSQL에서 실행한다.
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { createCompensationDatabase, OPS, LEAD, WORKER } from './helpers/erp-parent-compensation-db.mjs';

const db = await createCompensationDatabase();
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
  const old = uuid();
  await db.rpc('erp_sales_parent_save', { p_id:old, p_revision:0, p_data:{ name:'㈜가상 기존', memo:'원래 메모' } });
  const before = await db.query('select * from private.erp_parent_prospects order by id');

  const rows = [
    { name:'가상부산 주식회사', region:'부산', city:'남구', industry:'제조업', employee_count:500, duty_count:15, disabled_count:1, repeat_years:10, source:'가상 공표' },
    { name:'주식회사 가상경남소', region:'경남', city:'창원시', industry:'제조업', employee_count:200, levy_paid:10000000, source:'가상 납부' },
    { name:'주식회사 가상경남대', region:'경남', city:'김해시', industry:'건설업', employee_count:900, levy_paid:300000000, source:'가상 납부', address:'가상로 1' },
    { name:'가상서울', region:'서울', city:'중구', industry:'건설업', employee_count:3000, duty_count:93, disabled_count:0, source:'가상 공표' },
    { name:'가상미상', region:'경남', city:'창원시', industry:'교육', employee_count:5000, employee_basis:'pension', source:'가상 연금' },
    { name:'가상충족', region:'경남', city:'창원시', employee_count:400, duty_count:12, disabled_count:12, source:'가상 공표' },
    { name:'가상 기존', region:'경남', city:'창원시', employee_count:150, levy_paid:20000000, source:'가상 납부' }
  ];
  assert.deepEqual(await load(rows), { added:7, updated:0 });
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
    [{ job:'short' }, 2], [{ job:'unknown' }, 3], [{ repeat:'3' }, 1], [{ levy:'any' }, 4], [{ levy:'100' }, 3], [{ size:'1000' }, 2],
    [{ industry:'건설업' }, 2], [{ search:'(주) 가상 경남' }, 2], [{ search:'주식회사' }, 0], [{ grade:'4' }, 2], [{ place:'linked' }, 1], [{ place:'all' }, 7]]) {
    assert.equal((await list(filter)).total, expected, JSON.stringify(filter));
  }
  for (const bad of [{ place:'x' }, { page:'-1' }, { grade:'9' }, { size:'7' }, { sort:'x;drop' }, []]) await rejects(list(bad), 'ERP_INVALID_INPUT');
  assert.deepEqual(names(await list({ sort:'size' })).slice(0, 2), ['가상미상','가상서울']);

  // 다시 올리면 숫자만 갱신하고 빈 값은 지우지 않는다.
  assert.deepEqual(await load([{ name:'(주)가상경남대', region:'경남', city:'김해시', employee_count:950, source:'가상 갱신' }]), { added:0, updated:1 });
  const again = (await list({ search:'가상경남대' })).items[0];
  assert.deepEqual([again.employee_count, again.levy_paid, again.address], [950, 300000000, '가상로 1']);
  for (const bad of [[], [{ name:'', region:'경남' }], [{ name:'가', region:'경남', employee_count:-1 }], [{ name:'가', region:'경남', employee_count:'많음' }], [{ name:'가' }],
    [{ name:'가', region:'경남', repeat_years:5 }], Array(501).fill(rows[0]), { name:'가' }]) await rejects(load(bad), 'ERP_INVALID_INPUT');
  await rejects(load([rows[0], rows[0]]), 'ERP_PARENT_LEAD_REPEATED');
  assert.equal((await list({ place:'all' })).stored, 7);

  // 후보로 등록. 같은 요청은 한 번만 만들고, 고용 상태는 단정하지 않는다.
  const p_prospect_id = uuid();
  const made = await register(again.id, { p_prospect_id });
  assert.deepEqual([made.id, made.name, made.employee_count, made.employment_status, made.status], [p_prospect_id, '(주)가상경남대', 950, 'unknown', 'active']);
  assert.match(made.memo, /주소: 가상로 1/);
  assert.equal((await register(again.id, { p_prospect_id })).id, p_prospect_id);
  await rejects(register(again.id), 'ERP_PARENT_LEAD_LINKED');
  await rejects(settle(again.id, 'excluded', '사유'), 'ERP_PARENT_LEAD_LINKED');
  assert.equal((await db.query('select count(*)::int n from private.erp_parent_prospects'))[0].n, 2);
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
  await rejects(settle(seoul.id, 'excluded', ' '), 'ERP_PARENT_REASON_REQUIRED');
  await settle(seoul.id, 'excluded', '너무 멂');
  await rejects(register(seoul.id), 'ERP_PARENT_LEAD_EXCLUDED');
  await load([rows[3]]);
  assert.equal((await list({ place:'excluded' })).total, 1, '다시 올려도 제외가 풀리지 않는다');
  await settle(seoul.id, null);
  assert.equal((await list({ place:'excluded' })).total, 0);

  // 권한: 지정 전에는 못 보고, 보기만은 읽기만, 기록까지는 등록·정리까지. 올리기는 운영총괄만 한다.
  await rejects(list({}, lead), 'ERP_FORBIDDEN');
  for (const level of ['view','record']) {
    const grant = (await db.rpc('erp_sales_parent_access')).grants[0]?.id ?? null;
    await db.rpc('erp_sales_parent_set_access', { p_profile_id:LEAD, p_level:level, p_expected:grant });
    const seen = await list({}, lead);
    assert.deepEqual([seen.can_write, seen.can_import], [level === 'record', false], level);
    await rejects(load([rows[0]], lead), 'ERP_FORBIDDEN');
    if (level === 'view') {
      await rejects(settle(seoul.id, 'excluded', '사유', null, lead), 'ERP_FORBIDDEN');
      await rejects(register(seoul.id, {}, lead), 'ERP_FORBIDDEN');
    } else assert.equal((await register(seoul.id, {}, lead)).name, '가상서울');
  }
  await rejects(list({}, { actor:WORKER }), 'ERP_FORBIDDEN');
  await assert.rejects(list({}, { actor:'', role:'anon' }), /permission denied/);
  await assert.rejects(db.as(OPS, 'authenticated', 'select * from private.erp_parent_leads'), /permission denied/);

  // 실제 규모에서도 목록이 바로 나온다.
  for (let i = 0; i < 6; i++) await load(Array.from({ length:500 }, (_, n) => ({ name:`가상대량${i}-${n}`, region:'부산', city:'북구', employee_count:80 + n })));
  const started = performance.now();
  const page = await list({ region:'부산', page:'2' });
  const took = performance.now() - started;
  assert.deepEqual([page.items.length, page.total], [50, 3001]);
  assert.ok(took < 2500, `목록 ${took}ms`);
  console.log(`ok - 발굴 명단 중요도·필터·올리기·등록·고용 충족·제외와 권한 (3천 곳 ${Math.round(took)}ms)`);
} finally { await db.close(); }
