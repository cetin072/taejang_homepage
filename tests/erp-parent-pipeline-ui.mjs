import test from 'node:test';
import assert from 'node:assert/strict';
import { activityDefaults, unconfirmedLabel, isComplete, supportsCrm, schedule, matchesCompany, totals, byPerformer } from '../app/assets/erp-parent-pipeline.mjs';

test('내부 활동은 회사의 외부 창구와 다음 일정을 복사하지 않음', () => {
  const company = { counterpart:'대외 창구', next_action:'다시 전화', next_action_on:'2026-12-29' };
  for (const kind of ['introduction', 'report', 'handoff']) {
    assert.deepEqual(activityDefaults(company, kind), { counterpart:'', next_action:'', next_action_on:'' });
  }
  assert.deepEqual(activityDefaults(company, 'contact'), company);
});

const today = '2026-12-22';
const hold = { status:'hold', provider:'타사', provider_end_on:'2027-01-21' };

test('목록 최상위 숫자 버전 2만 CRM 입력 허용', () => {
  for (const list of [null, {}, { items:[{ crm_version:2 }] }, { crm_version:'2' }, { crm_version:3 }]) {
    assert.equal(supportsCrm(list), false);
  }
  assert.equal(supportsCrm({ crm_version:2 }), true);
});

test('타사 만료 30일 전부터 알림, 한국 날짜 기준 실제 접촉 후 새 일정 우선', () => {
  assert.equal(schedule(hold, '2026-12-21').due, 'planned');
  assert.equal(schedule(hold, today).due, 'today');
  const next = { ...hold, next_action_on:'2027-01-10' };
  const tomorrow = '2026-12-23';
  assert.equal(schedule({ ...next, last_contact_at:'2026-12-21T14:59:59Z' }, tomorrow).due, 'late');
  const after = schedule({ ...next, last_contact_at:'2026-12-21T15:00:00Z' }, tomorrow);
  assert.equal(after.on, '2027-01-10');
  assert.equal(after.due, 'planned');
  assert.match(after.reminders[0], /재접촉 완료/);
  assert.equal(schedule({ ...hold, next_action_on:'2026-12-19' }, today).on, '2026-12-19');
});

test('고용 충족 재확인은 지정일, 없으면 확인 90일 후 또는 미정', () => {
  const company = { status:'hold', employment_status:'fulfilled' };
  assert.equal(schedule(company, today).due, 'unknown');
  company.verified_on = '2026-09-23';
  assert.equal(schedule(company, today).due, 'today');
  assert.equal(schedule({ ...company, next_action_on:'2027-01-12' }, today).due, 'planned');
  assert.equal(schedule({ ...company, status:'closed' }, today), null);
  const stages = Object.fromEntries(['contract','payment','register'].map(key => [key, { state:'confirmed' }]));
  assert.equal(schedule({ status:'active', stages }, today), null);
});

test('규모·미접촉·갱신 경계와 역할별 검색', () => {
  const company = { employee_count:100, verified_on:'2026-09-23', owner:'김담당', referrer:'최소개', salespeople:['이수행'], people:['구매팀'] };
  const match = (criteria, extra) => matchesCompany({ ...company, ...extra }, today, criteria);
  assert.ok(match({ size:'large', refresh:true, untouched:true }));
  assert.ok(!match({ size:'large' }, { employee_count:99 }));
  assert.ok(!match({ refresh:true }, { verified_on:'2026-09-24' }));
  assert.ok(match({ size:'unknown', refresh:true }, { employee_count:null, verified_on:null }));
  assert.ok(!match({ size:'unknown' }, { employee_count:0 }));
  assert.ok(!match({ untouched:true }, { contact_count:1 }));
  assert.ok(match({ role:'performer', search:'수행' }));
  assert.ok(!match({ role:'owner', search:'소개' }));
  assert.ok(match({ role:'referrer', search:'소개' }));
  assert.ok(match({ search:'구매팀' }));
});

test('상대 문자열은 분리하지 않고 회사별 집계 합산, 실제 수행자별 최신순', () => {
  const item = { contact_count:3, contact_people:1, people:['김·박'] };
  assert.deepEqual(totals([item, item]), { companies:2, contacts:6, people:2 });
  const groups = byPerformer([
    { salesperson:'가', occurred_at:'2026-12-10', kind:'report' },
    { salesperson:'나', occurred_at:'2026-12-12', kind:'contact' },
    { salesperson:'가', occurred_at:'2026-12-11', kind:'handoff' }
  ]);
  assert.deepEqual(groups.get('가').map(a => a.kind), ['handoff','report']);
});

test('접촉·발송 기록이 있으면 확인 대기로 설명하되 단계를 변경하지 않음', () => {
  const item = { contact_count:1, kind_counts:{ first_material:1 }, stages:{} };
  assert.equal(unconfirmedLabel(item, 'contact'), '기록 있음 · 확인 전');
  assert.equal(unconfirmedLabel(item, 'material'), '발송 기록 · 수신 미확인');
  assert.equal(unconfirmedLabel(item, 'review'), '미착수');
  assert.equal(unconfirmedLabel({ kind_counts:{ report:1 } }, 'contact'), '미착수');
  assert.equal(isComplete(item), false);
  assert.deepEqual(item.stages, {});
});
