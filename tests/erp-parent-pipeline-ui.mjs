import test from 'node:test';
import assert from 'node:assert/strict';
import { salesToday, companyGroup, sortItems, attention, activityDefaults, unconfirmedLabel, isComplete, supportsCrm, schedule, matchesCompany, totals, byPerformer, STAGES, stageValue, isFinished, resultText, uniquePeople, replyDay } from '../app/assets/erp-parent-pipeline.mjs';
import { allAgreed, changeText, recordType, sortTopics, waitingText } from '../app/assets/erp-parent-topics.mjs';
import { agentCompanies, agentCounts, linkedAgents } from '../app/assets/erp-parent-agents.mjs';
import { callRows, salesRows } from '../app/assets/erp-parent-leads-xlsx.mjs';
import { callStopped, retryScheduled, stopCondition, callRank, callTally, needsCall, phoneParts, rosterFacts, telNumber } from '../app/assets/erp-parent-quick.mjs';
import { estimate } from '../app/assets/erp-parent-estimate.mjs';

test('전화만 해 본 회사는 관심이나 다른 실제 접촉이 있을 때만 협의 진행으로 간다', () => {
  const confirmed = { state:'confirmed' };
  const called = { status:'active', info_source:'경남경총 회원사', memo:'[1차 등기우편 발송 완료]', contact_count:1, last_contact_at:'2026-12-22T01:00:00Z',
    engaged_count:0, calls:{ count:1, today:{ talked:1 }, last:{ result:'talked' } }, stages:{ contact:confirmed } };
  assert.equal(companyGroup(called), 'mail');
  assert.equal(companyGroup({ ...called, engaged_count:1 }), 'active');
  assert.equal(companyGroup({ ...called, kind_counts:{ reply:1 } }), 'active');
  assert.equal(companyGroup({ ...called, stages:{ contact:confirmed, review:{ state:'progress' } } }), 'active');
  assert.equal(companyGroup({ ...called, calls:{ count:0 } }), 'active');
  assert.ok(!matchesCompany(called, '2026-12-22', { mailing:'pending' }), '통화한 회사는 미회신이 아니다');
});

test('오늘 걸 곳은 새 회사, 지난날 부재중, 다시 전화할 날이 된 회사다', () => {
  const day = '2026-12-22';
  const make = (result, extra) => ({ status:'active', phone:'055-000-0001', calls:result ? { count:1, today:{}, last:{ result } } : { count:0, today:{}, last:null }, ...extra });
  const due = make('callback', { next_action_on:day }), fresh = make(), absent = make('absent');
  for (const item of [due, fresh, absent]) assert.ok(needsCall(item, day));
  const later = make('callback', { next_action_on:'2026-12-23' });
  const done = make('absent', { calls:{ count:2, today:{ absent:1 }, last:{ result:'absent' } } });
  for (const item of [later, done, make('talked'), make('refused'), make('wrong_number'), make('', { status:'hold' })]) assert.ok(!needsCall(item, day));
  // 번호가 없으면 새로 걸 곳에서 뺀다. 이미 통화했거나 약속한 날이 됐으면 번호 칸이 비어도 남긴다.
  for (const phone of ['', '미상', undefined]) {
    assert.ok(!needsCall(make('', { phone }), day));
    assert.ok(needsCall(make('absent', { phone }), day) && needsCall(make('callback', { phone, next_action_on:day }), day));
  }
  assert.equal(callRank(make('', { phone:'' }), day), 3);
  assert.deepEqual([due, fresh, absent, done, make('refused'), make('wrong_number')].map(item => callRank(item, day)), [0,1,2,3,4,5]);
  assert.deepEqual(callTally([due, fresh, done, make('', { calls:{ count:3, today:{ talked:1, refused:1, wrong_number:1 }, last:{ result:'talked' } } })], () => true, day),
    { total:4, talked:2, absent:1, wrong:1, left:2 });
});

test('명단 메모의 대표·주소와 걸 수 있는 번호를 읽는다', () => {
  assert.deepEqual(rosterFacts('출처\n대표: 김가상\n이가상 / 직위: 대표이사\n공장장 (명단 기재, 미확인)\n주소: 가상도  가상시 1 (가상동)\n인원: 1'),
    { name:'김가상, 이가상', person:'김가상, 이가상 대표이사, 공장장', address:'가상도 가상시 1 (가상동)' });
  assert.deepEqual(rosterFacts('자유 메모'), { name:'', person:'', address:'' });
  for (const [text, tel] of [['(055) 000-0001','0550000001'],['(055) 0000-0002','05500000002'],['(055)-000-0004','0550000004'],['(055)000-0005','0550000005'],
    ['02-000-0006 (내선 12)','020000006'],['055-000-0007 / 010-0000-0008','0550000007'],['1588-0009','15880009'],['미상','']]) assert.equal(telNumber(text), tel, text);
  // 번호가 둘 이상일 때만 나누고 번호마다 따로 건다.
  const parts = text => phoneParts(text).map(part => [part.text, part.tel]);
  for (const text of ['055-000-0007 / 010-0000-0008','055-000-0007, 010-0000-0008','055-000-0007 010-0000-0008','055-000-0007\n010-0000-0008'])
    assert.deepEqual(parts(text), [['055-000-0007','0550000007'],['010-0000-0008','01000000008']], text);
  assert.deepEqual(parts('대표 (055) 000-0001 (내선 12) / 팩스 055-000-0002'), [['대표 (055) 000-0001 (내선 12)','0550000001'],['팩스 055-000-0002','0550000002']]);
  assert.deepEqual(parts('(055) 000-0001 (055) 000-0002'), [['(055) 000-0001','0550000001'],['(055) 000-0002','0550000002']]);
  assert.deepEqual(parts('055-000-0001 (FAX 055-000-0002)'), [['055-000-0001','0550000001'],['(FAX 055-000-0002)','0550000002']]);
  assert.deepEqual(parts('055-000-0001 (내선 12) 팩스 055-000-0002'), [['055-000-0001 (내선 12)','0550000001'],['팩스 055-000-0002','0550000002']]);
  assert.deepEqual(parts('02-000-0006 / 내선 12'), [['02-000-0006 / 내선 12','020000006']]);
  assert.deepEqual([parts('미상'), parts(''), parts(undefined)], [[['미상','']], [['','']], [['','']]]);
});

test('영업 그룹은 기존 모회사를 제외하고 등재 대기는 협의 진행에 남긴다', () => {
  const item = { status:'active', info_source:'경남경총 회원사', memo:'[1차 등기우편 발송 완료]' };
  const confirmed = { state:'confirmed' };
  assert.equal(companyGroup(item), 'mail');
  assert.equal(companyGroup({ ...item, contact_count:1 }), 'active');
  assert.equal(companyGroup({ ...item, kind_counts:{ reply:1 } }), 'active');
  assert.equal(companyGroup({ ...item, stages:{ register:confirmed } }), 'active');
  assert.equal(companyGroup({ ...item, status:'hold' }), 'paused');
  assert.equal(companyGroup({ ...item, status:'closed' }), 'paused');
  assert.equal(companyGroup({ ...item, status:'closed', status_note:'기존 모회사 · 제외' }), null);
  assert.equal(companyGroup({ ...item, document_company_id:'id' }), null);
  assert.equal(companyGroup({ ...item, stages:{ register:confirmed, contract:confirmed, payment:confirmed } }), 'active');
});

test('내부 활동은 회사의 외부 창구와 다음 일정을 복사하지 않음', () => {
  const company = { counterpart:'대외 창구', next_action:'다시 전화', next_action_on:'2026-12-29' };
  for (const kind of ['introduction', 'report', 'handoff']) {
    assert.deepEqual(activityDefaults(company, kind), { counterpart:'', next_action:'', next_action_on:'' });
  }
  assert.deepEqual(activityDefaults(company, 'contact'), company);
});

const today = '2026-12-22';
const post = { status:'active', info_source:'출처 경남경총 회원사 명단', memo:'[1차 등기우편 발송 완료]',
  stages:{ material:{ state:'progress', note:'가상 발송' } } };

test('출처와 표식을 함께 확인하고 자료 단계와 회신 활동을 구분한다', () => {
  const matches = (item, mailing) => matchesCompany(item, today, { mailing });
  assert.ok(matchesCompany(post, today, { search:'경남경총' }));
  assert.ok(matches({ ...post, memo:'' }, 'members'));
  assert.ok(!matches({ ...post, memo:'' }, 'sent'));
  assert.ok(!matches({ ...post, info_source:'' }, 'pending'));
  assert.ok(matches(post, 'pending'));
  assert.deepEqual(attention(post, today), ['직접 대화 기록 없음', '다음 행동 없음']);
  for (const item of [{ ...post, stages:{ material:{ state:'confirmed' } } }, { ...post, kind_counts:{ reply:1 } }]) {
    assert.ok(matches(item, 'sent'));
    assert.ok(!matches(item, 'pending'));
  }
  assert.equal(post.stages.material.state, 'progress');
  assert.equal(isComplete(post), false);
});

test('직접 접촉했거나 구두 확정 이후로 진행한 회사는 미회신에서 빠진다', () => {
  const contacted = { ...post, name:'가상회사', contact_count:1 };
  assert.equal(companyGroup(contacted), 'active');
  const pending = (item, extra) => matchesCompany({ ...post, name:'가상회사', ...item }, today, { mailing:'pending', ...extra });
  assert.ok(!pending({ contact_count:1 }));
  assert.ok(!pending({ last_contact_at:'2026-12-20T00:00:00Z' }));
  for (const key of ['verbal','contract','payment','register','inclusion']) {
    assert.ok(!pending({ stages:{ ...post.stages, [key]:{ state:'progress' } } }), key);
    assert.ok(pending({ stages:{ ...post.stages, [key]:{ state:'none' } } }), key + ' 되돌림');
  }
  assert.ok(pending({}, { search:'가상' }));
  assert.ok(!pending({}, { search:'다른' }));
  assert.ok(pending({}, { untouched:'none' }));
});

test('대량 발송 명단보다 기존 후속 회사를 먼저 표시하고 당일 일정은 유지한다', () => {
  const batch = Array.from({ length:110 }, (_, i) => ({ ...post, name:'가상' + i }));
  const existing = Array.from({ length:6 }, (_, i) => ({ status:'active', name:'후속' + i,
    last_contact_at:'2026-12-20T00:00:00Z', next_action:'전화' }));
  const due = { ...post, name:'당일', next_action_on:today };
  assert.deepEqual(sortItems([...batch, ...existing, due], today).slice(0, 7), [due, ...existing]);
});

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

test('통합 검색은 등록 주소의 구·도로명으로 찾고 영업자 검색은 섞지 않는다', () => {
  const item = { name:'가상 제조사', owner:'김담당', memo:'주소: 경남 창원시 성산구 가상로 12\n다른 지역 진해구 방문 예정' };
  const find = (search, role, leadAddress, company = item) => matchesCompany(company, today, { search, role }, leadAddress);
  assert.ok(find('성산구'));
  assert.ok(find(' 창원시성산구  '));
  assert.ok(find('가상로 12'));
  assert.equal(find('진해구'), false, '주소가 아닌 자유 메모는 검색하지 않는다');
  assert.equal(find('성산구', 'owner'), false);
  assert.ok(find('김담당', 'owner'));
  assert.ok(find('의창구', '', '경남 창원시 의창구 가상길 5'));
  assert.equal(find('성산구', '', '경남 창원시 의창구 가상길 5'), false, '연결된 최신 주소가 우선한다');
  assert.ok(find('성산구', '', ''));
  assert.equal(find('성산구', '', undefined, { name:'주소 미확인', memo:null }), false);
  assert.ok(find('가상 제조사'));
  assert.ok(find('  '));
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
  assert.equal(unconfirmedLabel(item, 'review'), '시작 전');
  assert.equal(unconfirmedLabel({ kind_counts:{ report:1 } }, 'contact'), '시작 전');
  assert.equal(isComplete(item), false);
  assert.deepEqual(item.stages, {});
});

test('표시 단계는 7칸이고 자료 근거만으로는 제안·협의를 진행까지만 표시한다', () => {
  assert.deepEqual(STAGES.map(s => s.label), ['접촉','제안·협의','구두 확정','계약','출자금','주주명부','산입 시작']);
  for (const state of ['progress','confirmed']) {
    const item = { stages:{ material:{ state, on:'2026-12-01' } } };
    assert.equal(stageValue(item, 'review').state, 'progress');
    assert.equal(item.stages.review, undefined);
  }
  assert.equal(stageValue({ stages:{ material:{ state:'none' } } }, 'review').state, 'none');
  const own = { state:'none', note:'되돌림' };
  assert.equal(stageValue({ stages:{ review:own, material:{ state:'confirmed' } } }, 'review'), own);
  assert.equal(companyGroup(post), 'mail', '파생된 진행은 우편 후속 분류를 바꾸지 않는다');
});

test('산입·증자분·월간 등재가 모두 끝나기 전까지 목록과 일정에 남고 기존 모회사는 제외한다', () => {
  const stages = Object.fromEntries(['contract','payment','register'].map(key => [key, { state:'confirmed' }]));
  const done = { id:'x', status:'active', stage_model:7, stages, next_action:'공단 등록 확인', next_action_on:today };
  const registered = { ...done, document_company_id:'parent-x' };
  assert.equal(isComplete(registered), true);
  assert.equal(isFinished(registered), false);
  assert.equal(companyGroup(registered), 'active');
  assert.equal(schedule(registered, today).due, 'today');
  assert.deepEqual(attention({ ...registered, last_contact_at:'2026-12-21T00:00:00Z' }, today), []);
  const counted = { ...registered, stages:{ ...stages, inclusion:{ state:'confirmed' } } };
  assert.equal(companyGroup(counted), null);
  assert.equal(schedule(counted, today), null);
  const paid = step => ({ ...counted, stages:{ ...counted.stages, payment:{ state:'confirmed', step } } });
  assert.equal(isFinished(paid('full')), true);
  for (const open of [paid('first'), { ...counted, document_company_id:null }]) {
    assert.equal(isComplete(open), true);
    assert.equal(isFinished(open), false);
    assert.equal(companyGroup(open), 'active');
    assert.equal(schedule(open, today).due, 'today');
  }
  assert.equal(companyGroup({ ...registered, document_company_id:'other' }), null);
  assert.equal(companyGroup({ ...registered, status_note:'기존 모회사 · 제외' }), null);
  assert.equal(companyGroup({ ...registered, stage_model:undefined }), null, '이전 서버에서는 종전처럼 제외한다');
});

test('저장 안내는 서버가 돌려준 실제 단계로 쓴다', () => {
  const row = stages => ({ stages });
  assert.equal(resultText(row({ contract:{ state:'progress', step:'draft' } }), 'contract_draft'), '계약 · 초안 발송');
  assert.equal(resultText(row({ contract:{ state:'progress', step:'final' } }), 'contract_draft'), '단계는 최신 상태(계약 · 최종안 합의) 유지');
  assert.equal(resultText(row({ contract:{ state:'confirmed', step:'' } }), 'contract_draft'), '단계는 최신 상태(계약 · 확인) 유지');
  assert.equal(resultText(row({ material:{ state:'progress' } }), 'sent'), '제안·협의 · 진행');
  assert.match(resultText(row({}), 'notice'), /진행표 유지/);
  assert.equal(resultText(row({}), ''), '');
});

test('묶음으로 적힌 상대는 표시에서 한 번만 세고 회신 확인일은 주말을 피한다', () => {
  assert.deepEqual(uniquePeople(['가 부장','나 전무','나 전무 / 가 부장']), ['가 부장','나 전무']);
  assert.deepEqual(uniquePeople(['김·박']), ['김·박']);
  assert.equal(replyDay('2026-12-24'), '2026-12-28');
  assert.equal(replyDay('2026-12-23'), '2026-12-28');
  assert.equal(replyDay('2026-12-21'), '2026-12-24');
});

test('협의는 우리 차례를 먼저, 오래 기다린 답을 그다음에 둔다', () => {
  const topic = (title, state, turn_at) => ({ title, state, turn_at });
  const topics = [topic('합의','agreed'), topic('어제','waiting','2026-12-21T03:00:00Z'), topic('보류','hold'),
    topic('오래','waiting','2026-12-10T03:00:00Z'), topic('우리','ours','2026-12-20T03:00:00Z')];
  assert.deepEqual(sortTopics(topics).map(t => t.title), ['우리','오래','어제','보류','합의']);
  assert.equal(waitingText(topics[3], today), '12일째');
  assert.equal(waitingText(topic('한국 시각','waiting','2026-12-21T15:30:00Z'), today), '오늘부터');
  assert.equal(waitingText(topics[4], today), '');
  assert.equal(allAgreed([]), false);
  assert.equal(allAgreed(topics), false);
  assert.equal(allAgreed([topics[0]]), true);
});

test('보내기만 한 답변과 내부 메모는 접촉으로 보내지 않는다', () => {
  assert.equal(recordType('us','mail').outcome, 'notice');
  assert.equal(recordType('us','kakao').outcome, 'notice');
  assert.equal(recordType('us','material').outcome, 'sent');
  assert.equal(recordType('us','phone').outcome, 'discussion');
  assert.deepEqual(recordType('them','mail'), { channel:'mail', kind:'reply', outcome:'discussion' });
  assert.deepEqual(recordType('internal'), { channel:'other', kind:'report', outcome:'' });
});

test('영업자별 회사는 출처를 남기며 한 번만 세고 기존 모회사를 포함한다', () => {
  const items = [{ id:'a', name:'가', status:'active' }, { id:'b', name:'나', status:'closed', status_note:'기존 모회사' }, { id:'c', name:'다', status:'hold' }];
  const link = (source, prospect_id, role, ends_on = null, party_name) => ({ agent_id:'x', source, prospect_id, role, ends_on, party_name });
  const overview = { links:[link('company','a','referral'), link('company','a','sales'), link('ledger','a','sales'),
    link('ledger','b','management'), link('company','c','sales'), link('company','b','sales','2026-12-01'),
    link('ledger',null,'management',null,'원장에만 있는 거래처'), { ...link('company','a','sales'), agent_id:'y' }],
    agreements:[{ agent_id:'x', prospect_id:'b', status:'draft', roles:['sales'] }, { agent_id:'x', prospect_id:'b', status:'approved', roles:['sales'] }] };
  const rows = agentCompanies('x', overview, items, today, companyGroup);
  assert.deepEqual(rows.map(r => r.name), ['가','나','원장에만 있는 거래처','다']);
  assert.deepEqual(rows[0].roles.find(r => r.role === 'sales').sources, ['company','ledger']);
  assert.equal(rows[1].agreement, 'approved');
  assert.deepEqual(agentCounts(rows), { referral:1, acquiring:1, managing:2 });
  const ended = agentCompanies('x', { links:[link('company','a','sales','2026-12-01')], agreements:[] }, items, today, companyGroup);
  assert.equal(ended[0].open, false);
  assert.deepEqual(agentCounts(ended), { referral:0, acquiring:0, managing:0 });
});

test('연결한 영업자는 통합 검색과 영업 담당 필터로 찾는다', () => {
  const item = { name:'가상', owner:'실무 가', referrer:'', salespeople:['실무 가'], agents:[{ name:'유치 나', role:'sales' }, { name:'소개 다', role:'referral' }] };
  const find = (search, role) => matchesCompany(item, today, { search, role });
  assert.ok(find('유치 나'));
  assert.ok(find('유치 나', 'owner'));
  assert.ok(find('소개 다', 'referrer'));
  assert.equal(find('유치 나', 'referrer'), false);
  assert.equal(find('유치 나', 'performer'), false);
  assert.equal(matchesCompany({ ...item, agents:undefined }, today, { search:'유치 나' }), false, '이전 서버의 목록도 그대로 읽는다');
});

test('회사 화면의 영업자는 연결·원장·약정을 역할별로 합치고 끝난 연결은 뺀다', () => {
  const person = (agent_id, extra) => ({ agent_id, name:agent_id, ends_on:null, ...extra });
  const rows = linkedAgents({ assignments:[person('가', { role:'management' }), person('나', { role:'sales', ends_on:'2026-12-01' })],
    ledger_assignments:[person('가', { relationship:'management' }), person('다', { relationship:'acquisition' })],
    agreement_people:[person('가', { status:'approved', roles:['management','renewal'] }), person('라', { status:'draft', roles:['sales'] })] }, today);
  assert.deepEqual(rows.map(r => [r.role, r.name, r.sources]), [['management','가',['company','ledger','agreement']],
    ['sales','다',['ledger']], ['renewal','가',['agreement']], ['sales','라',['draft']]]);
});

test('안건 변경 줄은 상태·차례·이름·문구 변경을 구분한다', () => {
  const event = extra => ({ from_status:'open', status:'open', turn:'', title:'', conclusion_changed:false, ...extra });
  assert.equal(changeText(event({ status:'agreed', conclusion_changed:true })), '합의로 정리');
  assert.equal(changeText(event({ from_status:'agreed', turn:'ours' })), '다시 협의 · 우리 차례로 변경');
  assert.equal(changeText(event({ status:'hold' })), '보류');
  assert.equal(changeText(event({ conclusion_changed:true, title:'새 이름' })), '안건 이름 변경 · 새 이름 · 결론 수정');
});

test('영업 명단은 발굴 명단과 후보를 한 줄씩 합치고 경남부터 줄 세운다', () => {
  const lead = extra => ({ region:'경남', city:'', industry:'', address:'', source:'', phone:'', employee_count:300, duty_count:null, disabled_count:null, shortage:null, estimate:0, levy_paid:null, public_body:false, place:'open', linked:null, ...extra });
  const rows = salesRows([
    lead({ name:'가상서울', region:'서울', duty_count:9, shortage:7, estimate:7 * 1295000 * 12, phone:'02-000-0000' }),
    lead({ name:'가상납부', levy_paid:60000000, phone:'055-000-0001', linked:{ id:'a' }, place:'linked' }),
    lead({ name:'가상공공', levy_paid:90000000, public_body:true }),
    lead({ name:'가상제외', levy_paid:80000000, place:'excluded' })
  ], [
    { id:'a', name:'가상납부 후보', phone:'055-000-0002', status:'hold', memo:'대표: 김가상 / 직위: 대표이사 (명단)\n주소: 경상남도 가상시' },
    { id:'b', name:'가상부산', phone:'', status:'active', memo:'주소: 부산광역시 가상구', employee_count:100 },
    { id:'c', name:'가상메모', status:'closed', memo:'' }
  ], '2026-12-26', item => item.id === 'a');
  assert.deepEqual(rows.map(r => r.name), ['가상공공','가상제외','가상납부','가상메모','가상부산','가상서울']);
  const paid = rows.find(r => r.name === '가상납부');
  assert.deepEqual([paid.person, paid.phone, paid.levy, paid.need, paid.short, paid.known, paid.note], ['김가상','055-000-0002',6000,9,4,false,['보류','우편']]);
  const seoul = rows.at(-1);
  assert.deepEqual([seoul.phone, seoul.levy, seoul.paid, seoul.short, seoul.known], ['02-000-0000',10878,false,7,true]);
  assert.deepEqual([rows[0].need, rows[0].short, rows[0].note], [null,null,['공공']], '공공의 의무 인원은 어림하지 않는다');
  assert.deepEqual([rows[4].region, rows[4].need, rows[4].short, rows[4].levy], ['부산',3,null,null], '모르는 값은 비운다');
  assert.deepEqual(callRows(rows).map(r => r.name), ['가상납부']);
});

test('1분 제안 계산은 의무·부담금·용역비·출자를 같은 식으로 낸다', () => {
  const r = estimate({ staff:300, employed:2, year:2027, credit:40, capital:100000000 });
  assert.deepEqual([r.rate, r.required, r.shortage, r.people], [3.3, 9, 7, 7]);
  assert.equal(r.price, 939400);
  assert.equal(r.fee, 7 * 939400);
  assert.equal(r.after, 0);
  assert.equal(r.saving, r.now);
  assert.ok(r.now > 0);
  assert.equal(r.pct, 17.5);
  assert.equal(r.investment, 21213000);
  assert.equal(Math.floor(40 * r.pct / 100), 7, '올린 지분율로 필요한 인원이 나온다');
  assert.equal(estimate({ staff:300, employed:0, year:2027, want:8, credit:91, capital:57000000 }).investment, 5500000, '끝수 오차가 없다');
  // 100명 미만은 부담금이 없고, 산정 인원보다 많이 원하면 지분을 내지 않는다.
  const small = estimate({ staff:80, employed:0, year:2026, want:5, credit:4 });
  assert.deepEqual([small.required, small.now, small.pct, small.investment], [2, 0, null, null]);
});

test('실제 통화 결과와 이후 전화 방침은 구분하고 다른 재접촉 조건을 보존한다', () => {
  const day = '2026-12-28';
  const item = { status:'active', phone:'055-000-1111', calls:{ last:{ result:'talked' } },
    recontact_condition:'담당자 확인 후 연락', next_action:'다시 전화', next_action_on:day };
  const stopped = { ...item, recontact_condition:stopCondition(item,true) };
  assert.equal(stopCondition(stopped,true), stopped.recontact_condition);
  assert.equal(stopCondition(stopped,false), item.recontact_condition);
  assert.equal(callStopped(stopped),true);
  assert.equal(needsCall(stopped,day),false);
  assert.equal(needsCall({ ...item, next_action:'견적 회신 확인' },day),false);
  assert.equal(retryScheduled(stopped),false);
  assert.equal(needsCall(item,day),true);
  assert.equal(needsCall({ ...item, employment_status:'fulfilled' },day),false);
  const refused = { ...item, calls:{ last:{result:'refused'} }, next_action:'자료 확인' };
  assert.ok(callStopped(refused) && !needsCall(refused,day));
  assert.equal(retryScheduled({ ...item, status:'hold' }),false);
  assert.equal(needsCall({ ...item, calls:{...item.calls,today:{talked:1}} },day),false);
});

test('회사의 수동 업무 분류는 단계·통화 이력을 지우지 않으며 새 협의가 생기면 전화 그룹에서 자동 이동한다', () => {
  const row = { status:'active', memo:'[1차 등기우편 발송 완료]', phone:'055-000-0001',
    calls:{ count:2,today:{},last:{result:'talked'} }, contact_count:2, engaged_count:1,
    stages:{ contact:{state:'confirmed'},review:{state:'progress'} } };
  assert.equal(companyGroup(row),'active');
  assert.equal(companyGroup({...row,work_group:'mail',work_group_engaged:1}),'mail');
  assert.ok(needsCall({...row,work_group:'mail',work_group_engaged:1},'2026-12-29'));
  assert.equal(companyGroup({...row,work_group:'mail',work_group_engaged:1,engaged_count:2}),'active');
  assert.equal(companyGroup({...row,work_group:'mail',work_group_engaged:1,status:'hold'}),'paused');
  assert.equal(companyGroup({...row,work_group:'mail',work_group_engaged:1,status_note:'기존 모회사'}),null);
  assert.equal(companyGroup({...row,work_group:'active',engaged_count:0,stages:{contact:{state:'confirmed'}}}),'active');
  assert.equal(needsCall({...row,work_group:'mail',work_group_engaged:1,employment_status:'fulfilled'},'2026-12-29'),false);
});

test('오늘의 영업은 회사별 일정, 답변, 전화 순으로 한 가지 이유만 표시한다', () => {
  const today='2026-12-29';
  const check = extra => salesToday({ status:'active',phone:'055-000-1111',info_source:'발굴 명단', ...extra },today);
  assert.equal(check({}).key,'call');
  assert.equal(check({topics:{ours:2}}).key,'ours');
  assert.equal(check({next_action_on:today,topics:{ours:1}}).key,'today');
  assert.equal(check({next_action_on:'2026-12-28',topics:{ours:1}}).key,'late');
  assert.equal(check({status:'hold',employment_status:'fulfilled',verified_on:'2026-09-30'}).action,'보류 검토 · 내부 재확인');
  for (const row of [{status:'closed',next_action_on:today},{status:'hold'},{document_company_id:'registered'},
    {next_action_on:'2026-12-30',topics:{ours:2}},{topics:{waiting:1}},{calls:{today:{talked:1}}},
    {calls:{last:{result:'wrong_number'}}},{recontact_condition:'[전화 중단]',next_action:'다시 전화',next_action_on:today}])
    assert.equal(check(row),null);
});
