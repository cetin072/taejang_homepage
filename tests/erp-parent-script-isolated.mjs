// 통화 스크립트 게시 판의 DB 계약. 합성 자료만 쓰는 격리 PostgreSQL에서 실행한다.
import assert from 'node:assert/strict';
import { createCompensationDatabase, OPS, LEAD, WORKER } from './helpers/erp-parent-compensation-db.mjs';

const db = await createCompensationDatabase();
const rejects = (promise, code) => assert.rejects(promise, error => String(error.message).includes(code), code);
const read = (options, p_version = null) => db.rpc('erp_sales_parent_script', { p_version }, options);
const publish = (p_expected, p_body, p_note = '', options) => db.rpc('erp_sales_parent_publish_script', { p_expected, p_body, p_note }, options);
const lead = { actor:LEAD };
try {
  await db.raw(`create table public.positions(id uuid primary key default gen_random_uuid(),name text);
    alter table public.profiles add column position_id uuid references public.positions(id);`);
  const empty = await read();
  assert.deepEqual([empty.version, empty.body, empty.can_edit, empty.versions], [0, '', true, []]);
  const first = await publish(0, '\r\n# 가상 전화\r\n"안녕하세요"\n', ' 첫 판 ');
  assert.deepEqual([first.version, first.body, first.published_by, first.versions[0].note], [1, '# 가상 전화\n"안녕하세요"', 'Synthetic Ops', '첫 판']);
  // 응답을 놓친 같은 게시는 판을 더하지 않고, 예전 판에서 고친 내용은 덮지 않는다.
  assert.equal((await publish(0, first.body)).version, 1);
  await publish(1, '둘째 내용');
  // 40001이면 PostgREST가 시간 초과까지 다시 시도해 충돌 안내가 화면에 닿지 않는다.
  await assert.rejects(publish(1, '늦은 내용'), error => error.message.includes('ERP_REVISION_CONFLICT') && error.code === 'P0001');
  await rejects(publish(null, '판 번호 없음'), 'ERP_REVISION_CONFLICT');
  assert.equal((await read()).body, '둘째 내용');
  assert.equal((await read({}, 1)).body, first.body);
  // 되돌리기도 새 판이며 지난 판은 그대로 남는다.
  assert.deepEqual((await publish(2, first.body, '1판으로 되돌림')).versions.map(v => v.version), [3, 2, 1]);
  for (const [body, note] of [['  \n', ''], [null, ''], ['가'.repeat(40001), ''], ['본문', '가'.repeat(201)]]) await rejects(publish(3, body, note), 'ERP_INVALID_INPUT');
  await rejects(read({}, 99), 'ERP_NOT_FOUND');

  // 지정 전에는 못 보고, 보기만은 지금 판만 읽는다. 기록까지는 게시와 지난 판도 된다. 해제하면 바로 막힌다.
  await rejects(read(lead), 'ERP_FORBIDDEN');
  for (const level of ['view','record']) {
    const old = (await db.rpc('erp_sales_parent_access')).grants[0]?.id ?? null;
    await db.rpc('erp_sales_parent_set_access', { p_profile_id:LEAD, p_level:level, p_expected:old });
    const seen = await read(lead);
    const record = level === 'record';
    assert.deepEqual([seen.version, seen.body, seen.can_edit, seen.versions.length], [3, first.body, record, record ? 3 : 0], level);
    if (!record) {
      await rejects(read(lead, 1), 'ERP_FORBIDDEN');
      await rejects(publish(3, '권한 없는 게시', '', lead), 'ERP_FORBIDDEN');
    } else {
      assert.equal((await read(lead, 2)).body, '둘째 내용');
      const mine = await publish(3, '직원이 고친 내용', '통화 반영', lead);
      assert.deepEqual([mine.version, mine.published_by], [4, 'Synthetic Lead']);
    }
  }
  await db.rpc('erp_sales_parent_set_access', { p_profile_id:LEAD, p_level:null, p_expected:(await db.rpc('erp_sales_parent_access')).grants[0].id });
  await rejects(read(lead), 'ERP_FORBIDDEN');
  await rejects(publish(4, '해제 뒤 게시', '', lead), 'ERP_FORBIDDEN');
  await rejects(read({ actor:WORKER }), 'ERP_FORBIDDEN');
  await assert.rejects(read({ actor:'', role:'anon' }), /permission denied/);
  await assert.rejects(db.as(OPS, 'authenticated', 'select * from private.erp_parent_scripts'), /permission denied/);
  assert.equal((await read()).version, 4);
  console.log('ok - 통화 스크립트 게시·충돌·되돌리기·지난 판 보존과 보기만·기록까지 권한');
} finally { await db.close(); }
