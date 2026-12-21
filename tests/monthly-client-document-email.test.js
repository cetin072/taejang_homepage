'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const email = require('../app/assets/monthly-client-document-email.js');

// Supplied September mail numbers. Company/location below are synthetic labels,
// not verified September contract or location data.
function fixture() {
  return {
    monthly: {
      yearMonth: '2026-09', serviceDate: '2026-09-22', serviceLocation: '[TEST] 수행 장소',
      safetyEducation: 'outdoor', programs: [{ name: '환경보호 캠페인 버스킹', enabled: true }],
    },
    company: { id: 'test-a', name: '[TEST] 회사 A', attachmentLabel: '01. 26년 9월 장애인 고용산입 현황 및 용역비 안내_[TEST] 회사 A' },
    calculation: {
      yearMonth: '2026-09', companyId: 'test-a', totalCredit: 41, equityRate: 17.5,
      appliedHeadcount: 7, supplyAmount: 6345500, vatIncludedAmount: 6980050, unitPrice: 906500,
    },
    includePhotos: true,
  };
}

test('user supplied September mail golden: numbers, weekday and core wording', () => {
  const output = email.generate(fixture());
  assert.equal(output.subject, '[태장] 2026년 9월 장애인 고용산입 현황 및 용역 수행 자료 송부');
  for (const expected of [
    '농업회사법인 태장 주식회사 김형철 전무이사입니다.', '당사 총 산입 41명에',
    '귀사 지분율 17.5%', '고용산입 인원은 7명입니다.', '공급가액 6,345,500원(부가가치세 별도)',
    '합계 6,980,050원입니다.', '단가 906,500원 × 산입 7명', '2026년 9월 22일(화)',
    '야외 현장 안전교육', '환경보호 캠페인 버스킹', '시민 대상 인식 개선 활동',
    '현장 사진은 압축파일로 함께 보내드립니다.', '세금계산서는 별도 발행할 예정',
  ]) assert.ok(output.body.includes(expected), expected);
  assert.deepEqual(output.attachments, ['1. 01. 26년 9월 장애인 고용산입 현황 및 용역비 안내_[TEST] 회사 A 1부', '2. 9월 현장 사진자료 압축파일 1건']);
});

test('removing or disabling a program removes every busking mention', () => {
  for (const programs of [[], [{ name: '환경보호 캠페인 버스킹', enabled: false }]]) {
    const input = fixture(); input.monthly.programs = programs;
    const body = email.generate(input).body;
    assert.match(body, /지역사회 환경정화 용역과 야외 현장 안전교육을 수행했습니다\./);
    assert.doesNotMatch(body, /버스킹|시민 대상 인식 개선/);
  }
});

test('indoor video education replaces outdoor wording', () => {
  const input = fixture(); input.monthly.safetyEducation = 'indoor_video';
  const body = email.generate(input).body;
  assert.match(body, /실내 안전교육\(영상 교육\)/); assert.doesNotMatch(body, /야외/);
});

test('photos OFF removes photo paragraph, ESG paragraph and ZIP attachment together', () => {
  const input = fixture(); input.includePhotos = false;
  const output = email.generate(input);
  assert.doesNotMatch(output.body, /사진|압축파일|ESG|홍보 연계/);
  assert.equal(output.attachments.length, 1);
  assert.match(output.body, /9월 장애인 고용산입 현황 및 용역비 안내/);
});

test('October scenario changes every month, date, weekday and filename without September text', () => {
  const input = fixture();
  input.monthly = { ...input.monthly, yearMonth: '2026-10', serviceDate: '2026-10-22', programs: [], safetyEducation: 'indoor' };
  input.calculation.yearMonth = '2026-10'; input.company.attachmentLabel = '10월 장애인 고용산입 현황 및 용역비 안내_[TEST] 회사 A';
  const output = email.generate(input);
  assert.match(output.subject, /2026년 10월/); assert.match(output.body, /2026년 10월 22일\(목\)/);
  assert.match(output.body, /10월 현장 사진자료/); assert.doesNotMatch(output.body, /9월|2026-09|버스킹/);
});

test('changing company never mixes company, amounts or attachment from previous generation', () => {
  const first = fixture(); const before = email.generate(first); const second = fixture();
  second.company = { id: 'test-b', name: '[TEST] 회사 B', pdfFilename: '2026-09_[TEST] 회사 B_공문견적결과보고서.pdf' };
  second.calculation = { ...second.calculation, companyId: 'test-b', equityRate: 10, appliedHeadcount: 4, supplyAmount: 3626000, vatIncludedAmount: 3988600 };
  const after = email.generate(second);
  assert.equal(after.companyId, 'test-b');
  assert.match(after.body, /고용산입 인원은 4명/); assert.match(after.body, /3,626,000원/);
  assert.match(after.body, /3,988,600원/); assert.match(after.body, /지분율 10%/);
  assert.doesNotMatch(after.body, /회사 A|6,345,500|6,980,050|17\.5%/);
  assert.equal(email.generate(first).body, before.body);
});

test('mail uses supplied calculation outputs unchanged, without its own money calculation', () => {
  const input = fixture(); input.calculation.appliedHeadcount = 5;
  input.calculation.supplyAmount = 1234567; input.calculation.vatIncludedAmount = 1358024;
  const output = email.generate(input);
  assert.match(output.body, /1,234,567원/); assert.match(output.body, /1,358,024원/);
  assert.match(output.body, /906,500원 × 산입 5명/);
  assert.equal(input.calculation.supplyAmount, 1234567);
});

test('stale calculation from another company or month is rejected', () => {
  for (const change of [{ companyId: 'test-b' }, { yearMonth: '2026-10' }]) {
    const input = fixture(); Object.assign(input.calculation, change);
    assert.throws(() => email.generate(input), /CALCULATION_DOCUMENT_MISMATCH/);
  }
});

test('strict date validation and weekday stay independent of timezone', () => {
  assert.equal(email.dateLabel('2026-09-22'), '2026년 9월 22일(화)');
  assert.equal(email.dateLabel('2028-02-29'), '2028년 2월 29일(화)');
  for (const date of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-9-22', '', null, '2026-09-22T00:00:00Z']) {
    assert.throws(() => email.dateLabel(date), /INVALID_SERVICE_DATE/);
  }
});

test('invalid, missing and unsafe numeric values never become a plausible mail', () => {
  for (const value of [null, undefined, '', '7', NaN, Infinity, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const input = fixture(); input.calculation.appliedHeadcount = value;
    assert.throws(() => email.generate(input), /INVALID_APPLIED_HEADCOUNT/);
  }
  for (const equityRate of [-1, 101, '17.5']) {
    const input = fixture(); input.calculation.equityRate = equityRate;
    assert.throws(() => email.generate(input), /INVALID_EQUITY_RATE/);
  }
  const input = fixture(); input.calculation.errors = ['CAP_EXCEEDED'];
  assert.throws(() => email.generate(input), /INVALID_CALCULATION/);
});

test('email attachment display labels are separate from DOCX filenames', () => {
  for (const attachmentLabel of ['10월 장애인 고용산입 현황 및 용역비 안내_[TEST] 회사 A', '9월 다른 회사', '9월 장애인 고용산입 현황 및 용역비 안내_[TEST] 회사 A\nsecret']) {
    const input = fixture(); input.company.attachmentLabel = attachmentLabel;
    assert.throws(() => email.generate(input), /INVALID_ATTACHMENT_LABEL/);
  }
  const input = fixture(); input.company.attachmentLabel = '01. 26년 9월 스캔 문서_[TEST] 회사 A';
  assert.deepEqual(email.generate(input).attachments[0], '1. 01. 26년 9월 스캔 문서_[TEST] 회사 A 1부');
});

test('unknown education, invalid month and ambiguous ON/OFF values are rejected', () => {
  const input = fixture(); input.monthly.safetyEducation = 'unknown';
  assert.throws(() => email.generate(input), /INVALID_SAFETY_EDUCATION/);
  input.monthly.safetyEducation = 'outdoor'; input.includePhotos = 'false';
  assert.throws(() => email.generate(input), /INVALID_INCLUDE_PHOTOS/);
  input.includePhotos = false;
  for (const yearMonth of ['2026-13', '2026-1', '0000-09']) {
    input.monthly.yearMonth = yearMonth;
    assert.throws(() => email.generate(input), /INVALID_YEAR_MONTH/);
  }
});

test('additional program wording uses the natural Korean object particle', () => {
  assert.match(email.activityParagraph('outdoor', [{ name: '음악 연주', enabled: true }]), /음악 연주를 함께 진행/);
  assert.match(email.activityParagraph('indoor', [{ name: '환경 정비', enabled: true }, { name: '문화 공연', enabled: true }]), /환경 정비, 문화 공연을 함께 진행/);
});

test('multiple monthly service dates appear without enabling an optional program', () => {
  const input=fixture();input.monthly={...input.monthly,yearMonth:'2026-10',serviceDate:'2026-10-14',serviceDates:['2026-10-14','2026-10-23'],programs:[]};
  input.calculation.yearMonth='2026-10';input.company.attachmentLabel=input.company.attachmentLabel.replace('9월','10월');const output=email.generate(input);assert.match(output.body,/2026년 10월 14일/);assert.match(output.body,/2026년 10월 23일/);assert.doesNotMatch(output.body,/버스킹/);
});

test('dispatch reflects actual attachments, agreed limits, confirmed work and opt-in photos',()=>{
  const monthly={year:2026,month:11,activities:[{date:'2026-11-18',place:'예정 장소',title:'정화',detail:'계획'}]};
  const company={id:'demo',key:'검수',share:19};
  const calculation={yearMonth:'2026-11',companyId:'demo',totalCredit:41,reduced:true,calculatedHeadcount:7,
    appliedHeadcount:6,supplyAmount:5439000,totalAmount:5982900,unitPrice:906500};
  const options={actual:'2026-11-20',item:'지역사회 환경정화 용역',
    completedActivities:[{place:'수행 장소',title:'정화',detail:'보행로 청소'}]};
  const generate=(documents,includePhotos=false)=>email.dispatch({monthly,company,calculation,options,documents,includePhotos});
  const first=generate(['notice','quote'],true);
  assert.equal(first.subject, '[태장] 2026년 11월 장애인 고용산입 현황 및 용역비 안내');
  assert.equal(generate(['quote']).subject, '[태장] 2026년 11월 견적서 송부');
  assert.match(first.body,/41명.*19\.0%.*7명.*6명.*5,439,000원.*5,982,900원.*906,500원.*18일.*공문·견적서_검수/s);
  assert.doesNotMatch(first.body,/사진|수행 장소/);
  assert.throws(()=>generate(['report']),/실제 수행일/);
  options.confirmedActual=options.actual;
  assert.equal(generate(['report'],true).subject, '[태장] 2026년 11월 용역 수행 결과보고서 송부');
  assert.equal(generate(['notice','quote','report','evidence']).subject, '[태장] 2026년 11월 장애인 고용산입 증빙자료 송부');
  assert.equal(generate(['quote','report']).subject, '[태장] 2026년 11월 견적서·용역 수행 결과보고서 송부');
  assert.match(generate(['quote','report'],true).body,/20일\(금\).*보행로 청소.*ESG.*견적서·용역 수행 결과보고서_검수.*압축파일 1건.*지역사회 환경정화 용역/s);
  assert.doesNotMatch(generate(['report']).body,/예정 장소|압축파일|견적서/);
  assert.match(generate(['notice','quote','report','evidence']).body,/결과보고서·고용산입 증빙/);
});

test('follow-up mail uses the prior notice, confirmed work and pending invoice only',()=>{
  const monthly={year:2026,month:12,activities:[{date:'2026-12-24',title:'미수행'}]};
  const company={id:'demo',key:'검수',share:19};
  const calculation={yearMonth:'2026-12',companyId:'demo',totalCredit:41,reduced:true,calculatedHeadcount:7,
    appliedHeadcount:6,supplyAmount:5439000,totalAmount:5982900,unitPrice:906500};
  const options={actual:'2026-12-18',confirmedActual:'2026-12-18',noticeDate:'2026-12-16',item:'지역사회 환경정화 용역',
    completedActivities:[{place:'창원 공원 일원',title:'지역사회 환경정화',
      detail:'태장 본사에서 실시하는 실내 안전교육, 창원 공원 및 주변 보행로 일원 폐기물 수거 및 환경 정화'}]};
  const body=(documents,extra={})=>email.dispatch({monthly,company,calculation,options,documents,...extra}).body;
  const combined=body(['quote','report'],{priorNotice:true,includePhotos:true});
  assert.match(combined,/12월분 용역 견적서와 12월 용역 수행 결과를 송부드립니다/);
  assert.match(combined,/7명이나,\n귀사와 별도 합의한 산입한도에 따라 귀사에 인정되는 고용산입 인원은 6명입니다.\n\(12월 16일 공문/);
  assert.match(combined,/12월 18일\(금\) 창원 공원 일원에서 수행하였습니다.\n태장 본사에서 실내 안전교육을 실시한 뒤, 공원 및 주변 보행로 일원의 폐기물 수거와 환경정화를 진행했습니다/);
  assert.match(combined,/ESG.*세금계산서는 별도 발행할 예정이며,\n견적서 품목은 이번 회차 용역 내용에 맞춰 ‘지역사회 환경정화 용역’으로 기재했습니다.\n품목 표기나 발행 시기에 요청사항이 있으시면 회신 주시기 바랍니다/s);
  assert.doesNotMatch(combined,/24일|미수행/);
  assert.match(body(['report']),/결과보고서를 송부드립니다.*세금계산서는 별도 발행할 예정이며/s);
  assert.doesNotMatch(body(['report']),/공문으로|견적서|압축파일/);
  assert.doesNotMatch(body(['report'],{includeInvoice:false}),/세금계산서|발행 시기/);
  assert.doesNotMatch(body(['notice','quote','report','evidence']),/세금계산서|발행 시기/);
});
