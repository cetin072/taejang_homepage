const assert = require('node:assert/strict');
const test = require('node:test');
const core = require('../app/assets/payroll-month-end-core.js');

function payrollReply() {
  const header = [
    [null,'사원번호','성  명','기본급','직책수당','월차수당','식대','자가운전보조금','야간근로수당','기타수당','국민연금','건강보험','장기요양보험','소득세','지방소득세','미제출비과세'],
    [null,'입 사 일','직  위','보육수당',null,null,null,null,null,null,'고용보험','국민연금정산',null,null,null,'공제합계'],
    [null,'퇴 사 일','부  서',null,null,null,null,null,null,'지급합계',null,null,null,null,'농특세','차인지급액'],
  ];
  const row = (id,name) => [
    [null,id,name,'1,200,000',null,null,'50,000',null,null,null,null,'35,000'],
    [null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,'35,000'],
    [null,null,null,null,null,null,null,null,null,'1,250,000',null,null,null,null,null,'1,215,000'],
  ];
  return [{matrix:[[null,'2026년 10월분 급여대장'],[null,'지급일 : 2026년 10월 31일'],
    ...header,...row('0017','가상 직원'),[],...header,...row('0018','가상 퇴사자')]}];
}

test('tax reply supports its three-line layout and repeated print headers', () => {
  const reply = core.parseTaxLedger(payrollReply(),'2026-10');
  assert.deepEqual(reply[0],{tax_id:'17',name:'가상 직원',gross:1250000,deduction:35000,net:1215000,
    earnings:[{label:'기본급',amount:1200000},{label:'식대',amount:50000}],deductions:[{label:'건강보험',amount:35000}]});
  assert.equal(reply.length,2);
  assert.throws(() => core.parseTaxLedger(payrollReply(),'2026-09'),/급여월/);
  const inconsistent = payrollReply();
  inconsistent[0].matrix[5][6] = '50,001';
  assert.throws(() => core.parseTaxLedger(inconsistent,'2026-10'),/합계/);
  const duplicate = payrollReply();
  duplicate[0].matrix[12][1] = '017';
  assert.throws(() => core.parseTaxLedger(duplicate,'2026-10'),/중복/);
});

test('comparison puts amount, identity and missing recipients ahead of matches', () => {
  const reply = core.parseTaxLedger(payrollReply(),'2026-10');
  const correct = {tax_id:'17',name:'가상 직원',gross:1250000,deduction:35000};
  const changed = {...reply[1],deduction:36000};
  assert.deepEqual(core.compare([correct,changed],reply).map(row => row.status),['금액 차이','일치']);
  assert.deepEqual(core.compare([{...correct,name:'다른 직원'}],reply).map(row => row.status),['이름 불일치','ERP 대상 없음']);
});

test('past payroll ledger fills blanks without overwriting current ERP values or operator edits', () => {
  const reference = core.parsePriorTaxLedger(payrollReply(),'2026-11');
  assert.equal(reference.month,'2026-10');
  assert.equal(core.previousMonth('2027-01'),'2026-12');
  assert.throws(() => core.parsePriorTaxLedger(payrollReply(),'2026-10'),/이전 달/);
  const attendance = [{employee_id:'TJ-17',name:'가상 직원',hired_on:'2025-05-01',gross:1300000,deduction:null,basis:'',
    days:[{date:'2026-10-31',label:'근무 기록'},{date:'2026-11-02',label:'근무 기록'},
      {date:'2026-11-28',label:'예정 근무'}]}];
  const [row] = core.prepareDraftRows(attendance,[],reference,'2026-11-26');
  assert.equal(row.tax_id,'17');
  assert.equal(row.gross,1300000);
  assert.equal(row.deduction,35000);
  assert.equal(row.referenceMonth,'2026-10');
  assert.match(row.basis,/당월 ERP 산출 지급합계.*2026-10 세무대장 공제합계 참고/);
  assert.match(row.basis,/출근부 2026-11-26 기준 \(근무 1일 · 예정 근무 1일\)/);
  const [edited] = core.prepareDraftRows(attendance,[{...row,selected:false,deduction:'0',basis:'직접 입력',
    edited:new Set(['deduction','basis'])}],reference,'2026-11-27');
  assert.equal(edited.deduction,'0');
  assert.equal(edited.basis,'직접 입력');
  assert.equal(edited.selected,false);
  const [zero] = core.prepareDraftRows([{...attendance[0],deduction:0}],[],reference,'2026-11-26');
  assert.equal(zero.deduction,0);
  assert.equal(zero.referenceMonth,'');
});

test('previous payroll leaves ambiguous identities and new hires for review', () => {
  const reference = core.parsePriorTaxLedger(payrollReply(),'2026-11');
  const employee = {employee_id:'TJ-17',name:'가상 직원',days:[]};
  const [namesake, other] = core.prepareDraftRows([employee,{...employee,employee_id:'TJ-23'}],[],reference,'2026-11-26');
  assert.equal(namesake.tax_id,undefined);
  assert.equal(other.gross,undefined);
  const [newHire] = core.prepareDraftRows([{...employee,hired_on:'2026-11-01'}],[],reference,'2026-11-26');
  assert.equal(newHire.tax_id,undefined);
  const [conflict] = core.prepareDraftRows([{...employee,tax_id:'99'}],[],reference,'2026-11-26');
  assert.equal(conflict.tax_id,'99');
  assert.equal(conflict.gross,undefined);
  const [play] = core.prepareDraftRows([{...employee,name:'[PLAY-REVIEW] Google Play Reviewer',gross:10}],[],reference,'2026-11-26');
  assert.equal(play.selected,false);
  const revision = {draft:{rows:[{...employee,tax_id:'17'}]},review:{reply:reference.rows}};
  assert.equal(core.confirmedReference('2026-10',revision),null);
  const confirmed = core.confirmedReference('2026-10',{...revision,confirmed_at:'2026-11-01'});
  const matched = core.prepareDraftRows([employee,{...employee,employee_id:'TJ-23'}],[],confirmed,'2026-11-26');
  assert.equal(matched[0].tax_id,'17');
  assert.equal(matched[1].tax_id,undefined);
});

test('Excel preserves the cutoff and separates planned attendance from unresolved attendance', () => {
  const capture = {buildTableWorkbookXlsx: sheets => sheets};
  const draft = {cutoff:'2026-10-28',rows:[{employee_id:'TJ-000017',tax_id:'17',name:'가상 직원',staff:true,
    gross:1250000,deduction:35000,basis:'기본급과 식대',
    days:[{date:'2026-10-27',label:'확인 필요'},{date:'2026-10-29',label:'예정 근무',minutes:240}]}]};
  const [ledger,attendance]=core.draftWorkbook('2026-10',draft,1,capture);
  assert.match(ledger.note,/2026-10-28/);
  assert.equal(ledger.rows[0][6],1215000);
  assert.deepEqual(attendance.rows[0].slice(2),['확인 필요','예정 근무 (240)']);
});

function incentiveFixture() {
  const first = {employee_id:'E1',name:'동명이인',staff:true,gross:123,tax_id:'비공개번호',basis:'내부메모',
    settlement:{amount:200,reason:'정산사유'},days:[
      {date:'2026-11-30',label:'확정 근무'},{date:'2026-12-01',label:'확정 근무'},
      {date:'2026-12-02',label:'근무 기록'},{date:'2026-12-03',label:'확인 필요'},
      {date:'2026-12-30',label:'예정 근무'},{date:'2026-12-31',label:'예정 연차'}
    ]};
  const latest = {id:'a',revision:3,payroll_month:'2026-12-01',confirmed_at:'2027-01-04',
    draft:{cutoff:'2026-12-25',rows:[first,{employee_id:'E2',name:first.name,staff:true,days:[]},
      {employee_id:'E3',name:'임원검수',staff:false,days:[]}]},
    review:{attendance:{differences:[{employee_id:'E1',date:'2026-12-02',before:'민감정보'}]}}};
  const publication = {id:'a',revision:3,slips:[
    {employee_id:'E2',name:first.name,gross:0},
    {employee_id:'E1',name:first.name,gross:1250000,deductions:[{label:'세부공제'}]}]};
  return {latest,publication};
}

test('장려금 검토 초안은 사번별 확정 급여와 해당 월 근태를 구분하고 신청 판단은 비워 둔다',()=>{
  const {latest,publication}=incentiveFixture();
  const [sheet]=core.incentiveWorkbook('2026-12',latest,publication,{buildTableWorkbookXlsx:s=>s});
  assert.equal(sheet.rows.length,2);
  const row=sheet.rows.find(r=>r[0]==='E1');
  assert.deepEqual(row.slice(0,7),['E1','동명이인',1250000,1,1,2,1]);
  assert.deepEqual(row.slice(-2),[null,null]);
  assert.match(row.join(' '),/근태 변경/);
  assert.match(row.join(' '),/전월 정산/);
  const empty=sheet.rows.find(r=>r[0]==='E2');
  assert.equal(empty[2],0);
  assert.match(empty.join(' '),/근태 자료 없음/);
  assert.match(sheet.note,/2026-12-25/);
  const bytes=core.incentiveWorkbook('2026-12',latest,publication,require('../app/assets/attendance-monthly-xlsx.js'));
  assert.equal(Buffer.from(bytes).subarray(0,2).toString(),'PK');
  assert.doesNotMatch(Buffer.from(bytes).toString(),/비공개번호|내부메모|정산사유|민감정보|세부공제|임원검수|2026-11-30/);
});

test('장려금 초안은 재정산 중이거나 급여월, 사번, 인원, 금액, 날짜가 맞지 않으면 내보내지 않는다',()=>{
  for(const change of [
    l=>l.confirmed_at=null, l=>l.payroll_month='2026-11-01', (l,p)=>p.id='b',
    (l,p)=>p.slips.pop(), (l,p)=>p.slips[0].employee_id='E1',
    (l,p)=>p.slips[0].gross=null, (l,p)=>p.slips[0].name='다른 직원',
    l=>l.draft.rows[0].days.push(l.draft.rows[0].days[1])
  ]){
    const {latest,publication}=incentiveFixture();
    change(latest,publication);
    assert.throws(()=>core.incentiveWorkbook('2026-12',latest,publication,{buildTableWorkbookXlsx:s=>s}),/확정|사번|근태/);
  }
});

test('payroll board separates bank confirmation, staff issuance and draft revisions',()=>{
 const row={employee_id:'one',name:'가상',tax_id:'1',days:[],gross:12,deduction:2};
 const publication={id:'a',revision:1,issued:{one:'issued',other:'ignored'},slips:[row,{employee_id:'two'}]};
 const latest={id:'a',revision:1,confirmed_at:'2026-12-31',draft:{rows:[row]},review:{reply:[row]}};
 const args={latest,publication,month:'2026-12',selected:[row],loaded:true};
 const steps=core.payrollProgress(args);
 assert.equal(steps.length,6);
 assert.equal(steps[4].status,'이체 별도 확인');
 assert.equal(steps[5].status,'1/2명 교부');
 const revised=core.payrollProgress({...args,latest:{...latest,id:'b',confirmed_at:null},review:{reply:[{...row,gross:22}]}});
 assert.equal(revised[3].tone,'alert');
 assert.equal(revised[4].tone,'wait');
 assert.match(revised[5].status,/이전 v1/);
});

test('급여 요약은 잘못된 금액을 부분 합계로 표시하지 않는다',()=>{
  const row={gross:'1,000',deduction:-20};
  assert.deepEqual(core.payTotals([row]),{gross:1000,deduction:-20,net:1020,invalid:0});
  for(const extra of [{deduction:''},{gross:'12,00'},{deduction:1001},{net:0}])
    assert.deepEqual(core.payTotals([row,{...row,...extra}]),{invalid:1});
  assert.equal(core.payTotals([]).net,undefined);
});

test('전월 대비는 사번으로 동명이인을 구분하고 실지급이 같은 지급·공제 변동도 표시한다',()=>{
  const row={employee_id:'a',name:'가상',gross:100,deduction:10};
  const old=[row,{...row,employee_id:'b'}];
  const current=[{...row,gross:110,deduction:20},{...row,employee_id:'c'}];
  assert.deepEqual(core.payChanges(current,old).map(r=>r.kind),['금액 변동','당월만','전월만']);
  assert.deepEqual(core.payChanges(old,old),[]);
  assert.equal(core.payChanges([row,row],old),null);
});

test('이체 대조는 직급·입사일순 초안을 따르며 세무 회신과 미연결 행을 보존한다',()=>{
  const draft=[{tax_id:'9'},{tax_id:'1'}];
  const reply=[{tax_id:'1',net:100},{tax_id:'009',net:200},{tax_id:'20',net:300}];
  assert.deepEqual(core.inDraftOrder(draft,reply).map(r=>r.net),[200,100,300]);
  assert.deepEqual(reply.map(r=>r.net),[100,200,300]);
});

test('ledger import follows shifted headers and distinguishes new, repeated and unmatched values', () => {
  const sheets = payrollReply();
  sheets[0].matrix = sheets[0].matrix.map(row => row.slice(1));
  const reference = core.parsePriorTaxLedger(sheets,'2026-11');
  const roster = [{employee_id:'TJ-17',name:'가상 직원',hired_on:'2025-05-01',gross:1300000,days:[]}];
  const cutoff = '2026-11-26';
  const preview = (rows,ref) => core.previewPriorLedger(roster,rows,ref,cutoff);
  const first = preview(core.prepareDraftRows(roster,[],null,cutoff),reference);
  assert.equal(first.filled,1);
  assert.equal(first.rows[0].deduction,35000);
  assert.equal(preview(first.rows,reference).hasNewValue,false);
  assert.equal(preview(first.rows,{...reference,rows:reference.rows.slice(1)}).hasNewValue,false);
  reference.rows[0].deduction = 37000;
  const replacement = preview(first.rows,reference);
  assert.equal(replacement.hasNewValue,true);
  assert.equal(replacement.replaced,1);
  assert.equal(replacement.rows[0].gross,1300000);
  assert.equal(first.rows[0].deduction,35000);
});

test('ERP draft is a prior reference only, matched by immutable employee id and name', () => {
  const employee = {employee_id:'TJ-17',tax_id:'0017',name:'가상 직원',gross:1200000,deduction:31000,days:[]};
  const sheets = core.draftWorkbook('2026-10',{rows:[employee],cutoff:'2026-10-26'},1,{
    buildTableWorkbookXlsx:items=>items.map(s=>({matrix:[[s.title],[s.note],s.headers,...s.rows]}))
  });
  const parse = () => core.parsePriorTaxLedger(sheets,'2026-11');
  const prior = parse();
  const fill = overrides => core.prepareDraftRows([{...employee,gross:1300000,deduction:null,...overrides}],[],prior,'2026-11-26')[0];
  assert.equal(fill({}).gross,1300000);
  assert.equal(fill({}).deduction,31000);
  assert.match(fill({}).basis,/ERP 초안/);
  assert.equal(fill({employee_id:'OTHER'}).deduction,null);
  assert.equal(fill({name:'다른 직원'}).deduction,null);
  assert.equal(fill({tax_id:'18'}).deduction,null);
  assert.throws(()=>core.parseTaxLedger(sheets,'2026-10'),/세무사/);
  assert.throws(()=>core.parsePriorTaxLedger(sheets,'2026-10'),/이전 달/);
  assert.throws(()=>core.parsePriorTaxLedger([...sheets,...payrollReply()],'2026-11'),/여러 개/);
  const matrix = sheets[0].matrix;
  matrix.push(matrix[3]);
  assert.throws(parse,/중복/);
  matrix.pop();
  matrix[3][6] = 0;
  assert.throws(parse,/4행/);
});

test('월중 예상 · 근무일, 연차, 주휴와 결근 반영, 전월 공제만 참고',()=>{
  require('../app/assets/payroll-engine.js');
  require('../app/assets/payroll-weekly-holiday-policy.js');
  const days=Array.from({length:31},(_,i)=>{
    const date='2026-12-'+String(i+1).padStart(2,'0');
    const weekday=new Date(date).getUTCDay();
    const label=[0,6].includes(weekday)?'휴무':i===23?'예정 연차':i>=22?'예정 근무':'근무 기록';
    return {date,label,minutes:180};
  });
  const row={employee_id:'A',tax_id:'7',name:'가상',hired_on:'2026-06-01',hourly:10000,daily_hours:3,
    days,reference_gross:123,reference_deduction:15000};
  const calc=()=>core.prepareDraftRows([row],[],null,'2026-12-23')[0];
  assert.equal(calc().gross,780000);
  assert.equal(calc().deduction,15000);
  assert.equal(calc().selected,true);
  days[7].label='결근';
  assert.equal(calc().gross,720000);
  days[7].label='확인 필요';
  assert.equal(core.forecast(row,'2026-12-23'),null);
  assert.equal(calc().gross,123);
});
test('입력 오류 전체 표시와 신규 입사자 누락 방지',()=>{
  const r={name:'가상',employee_id:'A',hired_on:'2026-12-02',days:[{date:'2026-12-03',label:'근무 기록'}],reference_gross:null};
  assert.equal(core.prepareDraftRows([r],[],null,'2026-12-22')[0].selected,true);
  assert.equal(core.inputIssues([r,{...r,name:'가상2'}]).length,2);
  assert.ok(core.inputIssues([{...r,tax_id:'01'},{...r,tax_id:'1'}]).every(x=>x.includes('중복')));
});
test('승인 취소와 재조회는 정산 전 원금으로 돌아가고 재승인을 요구한다',()=>{
  const r={employee_id:'A',name:'가상',gross:100000,days:[],candidate:{source:'v1'}};
  const settlement=core.decide(r,'-30000','결근');
  const saved={...r,gross:70000,settlement,edited:new Set(['gross'])};
  assert.throws(()=>core.decide(saved,-30000,'중복'));
  assert.throws(()=>core.decide(r,-30000,' '));
  assert.equal(core.decide(r,0,'이미 처리').amount,0);
  const [fresh]=core.prepareDraftRows([r],[saved],null,'2026-12-23');
  assert.equal(fresh.gross,100000);
  assert.equal(fresh.settlement,undefined);
  assert.match(core.inputIssues([fresh])[0],/정산 승인/);
});

test('정산이 든 전월 실제 합계는 비교용으로 보존하고 다음 초안에는 원금만 참고',()=>{
  const employee={employee_id:'T1',name:'가상',tax_id:'7',days:[]};
  const ref=core.confirmedReference('2026-11',{confirmed_at:'2026-11-30',
    draft:{rows:[{...employee,settlement:{base:100000,amount:-30000}}]},
    review:{reply:[{tax_id:'7',name:'가상',gross:70000,deduction:0}]}});
  assert.equal(ref.rows[0].gross,70000);
  const [next]=core.prepareDraftRows([employee],[],ref,'2026-12-22');
  assert.equal(next.gross,100000);
});

test('명세서와 엑셀의 정산 근거는 재저장해도 한 번만 표시하며 취소 시 제거한다',()=>{
  const row={name:'가상',staff:true,gross:825000,deduction:500,tax_id:'7',basis:'기본급 858000원',candidate:{}};
  assert.equal(core.inputIssues([row]).length,1);
  row.settlement={amount:-33000,reason:'전월 결근'};
  assert.equal(core.inputIssues([row]).length,0);
  const saved={...row,basis:core.settlementBasis(row)};
  assert.equal(saved.basis,'기본급 858000원 / 전월 정산 -33000원 · 전월 결근');
  assert.equal(core.settlementBasis(saved),saved.basis);
  assert.equal(core.settlementBasis(saved,true),row.basis);
  assert.match(core.inputIssues([{...row,basis:'가'.repeat(599)}])[0],/600자/);
});

test('저장 전·후 초안의 엑셀은 명세서와 같은 금액과 정산 사유를 한 번만 출력한다',()=>{
  const row={employee_id:'T1',tax_id:'7',name:'가상',days:[],staff:true,gross:825000,deduction:500,
    settlement:{amount:-33000,reason:'전월 결근'},basis:'기본급 858000원'};
  for(const basis of [row.basis,core.settlementBasis(row)]) {
    const [ledger]=core.draftWorkbook('2026-12',{cutoff:'2026-12-22',rows:[{...row,basis}]},1,
      {buildTableWorkbookXlsx:sheets=>sheets});
    assert.deepEqual(ledger.rows[0].slice(4),[825000,500,824500,'기본급 858000원 / 전월 정산 -33000원 · 전월 결근']);
  }
});

test('주휴일 기준 월 경계, 유급휴일과 결근, 정상 근무 보정, 중도 입사',()=>{
  require('../app/assets/payroll-engine.js');
  require('../app/assets/payroll-weekly-holiday-policy.js');
  const days=Array.from({length:32},(_,i)=>{
    const day=new Date(Date.UTC(2026,11,i));
    const date=day.toISOString().slice(0,10);
    const label=[0,6].includes(day.getUTCDay())?'휴무':i===25?'유급휴일':i===1?'정상 근무 보정':i>22?'예정 근무':'근무 기록';
    return {date,label,minutes:180};
  });
  const row={employee_id:'test',hired_on:'2026-06-01',days,daily_hours:3,hourly:10320,fixed_week:true};
  const calc=(updates={})=>core.forecast({...row,...updates},'2026-12-22');
  assert.equal(calc().gross,81*10320);
  assert.equal(calc({fixed_week:false}),null);
  assert.equal(calc({daily_hours:2}).gross,46*10320);
  assert.equal(calc({hired_on:'2026-12-10',days:days.slice(10)}).gross,54*10320);
  days[14].label='결근';
  assert.equal(calc().gross,75*10320);
  days[0].label='결근';
  assert.equal(calc().gross,72*10320);
  for (const d of days.slice(7,12)) d.label="연차";
  assert.equal(calc().gross,69*10320);
  assert.match(calc().note,/주휴 1주 확인 필요/);
  assert.equal(calc({salary:2000000,meal:100000}).gross,2100000);
});

test('임시저장은 사번 기준으로 빈칸·선택·수동값을 유지하고 자동 산출값은 갱신',()=>{
  const row={employee_id:'A',name:'가상',days:[],selected:true,salary:2000000,
    gross:123,deduction:'',tax_id:'88',edited:new Set(['deduction','tax_id'])};
  const progress=JSON.parse(JSON.stringify(core.progressRows([row])));
  assert.deepEqual(progress,[{employee_id:'A',selected:true,edits:{tax_id:'88',deduction:''}}]);
  const [r]=core.restoreProgress([{...row,gross:null,deduction:99}],progress,'2026-12-22');
  assert.equal(r.gross,2000000);
  assert.equal(r.deduction,'');
  assert.equal(r.selected,true);
  assert.throws(()=>core.restoreProgress([],progress,'2026-12-22'),/직원 목록/);
});

test('세무 검토용만 당월 신규 사번·공제 공란 허용, 0원과 구별', () => {
  const exporter={buildTableWorkbookXlsx:sheets=>sheets[0]};
  const worker={employee_id:'E1',name:'신규',staff:true,hired_on:'2026-12-10',gross:'123,000',basis:'근무',tax_id:'',deduction:''};
  const exportRows=rows=>core.adviserWorkbook('2026-12',rows,'2026-12-22',exporter).rows;
  const rows=exportRows([worker,{...worker,employee_id:'E2',deduction:'0'}]);
  assert.deepEqual(rows[0].slice(4,7),[123000,null,null]);
  assert.deepEqual(rows[1].slice(4,7),[123000,0,123000]);
  assert.equal(rows[0][1],'');
  assert.match(rows[0][9],/사번·공제/);
  assert.equal(core.inputIssues([worker]).length,1);
  for (const patch of [{hired_on:'2026-11-30'},{gross:''},{tax_id:'X'},{deduction:'abc'},{deduction:150000},{basis:''},{candidate:{}}])
    assert.throws(()=>exportRows([{...worker,...patch}]));
  assert.throws(()=>exportRows([{...worker,tax_id:'1'},{...worker,tax_id:'01'}]));
  assert.throws(()=>exportRows([]));
});

test('고정 식대는 월급 예상에 한 번만 포함하고 기존 산출액은 보존',()=>{
  const row={salary:2100000,meal:100000};
  assert.equal(core.forecast(row,'2027-01-10').gross,2200000);
  assert.equal(core.forecast({...row,gross:2200000},'2027-01-10'),null);
});

test('퇴사자의 전월 마지막 평일은 주휴에만 반영하고 검토용 파일은 빈 공제를 보존',()=>{
  require('../app/assets/payroll-engine.js');
  require('../app/assets/payroll-weekly-holiday-policy.js');
  const exporter=require('../app/assets/attendance-monthly-xlsx.js');
  const dates=['2026-11-30','2026-12-01','2026-12-02','2026-12-03','2026-12-04'];
  const employee={employee_id:'E9',name:'가상',staff:true,hired_on:'2026-06-01',departed_on:'2026-12-07',
    daily_hours:4,hourly:12000,fixed_week:true,days:dates.map((date,i)=>({date,minutes:240,label:i===0?'정상 근무 보정':'확정 근무'}))};
  assert.equal(core.forecast(employee,'2026-12-22').gross,5*4*12000);
  const bytes=core.adviserWorkbook('2026-12',[{...employee,hired_on:'2026-12-01',gross:240000,basis:'검토'}],'2026-12-22',exporter);
  const xml=Buffer.from(bytes).toString('utf8');
  assert.match(xml,/사번·공제 요청/);
  assert.match(xml,/<c r="F4"[^>]*\/>/);
  assert.match(xml,/<c r="G4"[^>]*\/>/);
});

test('정식 초안은 신규 2명 미정 항목을 null로 보존하고 기존 직원은 검증한다',()=>{
  const emp={employee_id:'A',hired_on:'2026-12-10',tax_id:'',deduction:'',gross:'100,000',basis:'근무',staff:true,days:[]};
  const roster=[emp,{...emp,employee_id:'B',tax_id:null,deduction:null},
    {...emp,employee_id:'C',tax_id:'12',deduction:'0',hired_on:'2026-11-10'}];
  const rows=core.draftPayload(roster,'2026-12');
  assert.deepEqual(rows.map(r=>[r.tax_id,r.deduction]),[[null,null],[null,null],['12',0]]);
  const saved=rows.map((r,i)=>({...roster[i],...r}));
  assert.equal(saved.filter(core.pendingTax).length,2);
  const [sheet]=core.draftWorkbook('2026-12',{cutoff:'2026-12-21',rows:saved},1,{buildTableWorkbookXlsx:s=>s});
  assert.deepEqual(sheet.rows.map(r=>r.slice(5,7)),[[null,null],[null,null],[0,100000]]);
  assert.deepEqual(core.draftPayload(saved,'2026-12'),rows);
  for(const patch of [{hired_on:'2026-11-30'},{gross:''},{tax_id:'oops'},{deduction:'-x'},{gross:'-1'},{deduction:100001},{candidate:{}}])
    assert.throws(()=>core.draftPayload([{...emp,...patch}],'2026-12'));
  assert.throws(()=>core.draftPayload([{...emp,tax_id:'01'},{...emp,employee_id:'B',tax_id:'1'}],'2026-12'));
  assert.equal(core.draftPayload([{...emp,tax_id:'1',deduction:100}],'2026-12').some(core.pendingTax),false);
});

test('25명 저장본 재조회 후 정식 초안 XLSX에서 신규 두 줄만 공란, 실제 무공제는 숫자 0',()=>{
  const exporter=require('../app/assets/attendance-monthly-xlsx.js');
  const roster=Array.from({length:25},(_,i)=>({employee_id:'E'+i,name:'직원'+i,staff:true,
    hired_on:i<23?'2026-11-01':'2026-12-10',tax_id:i<23?String(i+1):'',deduction:i<23?0:'',
    gross:200000,basis:'근무',days:[{date:'2026-12-01',label:'확정 근무',minutes:180}]}));
  const rows=core.draftPayload(roster,'2026-12').map((r,i)=>({...roster[i],...r}));
  const saved=JSON.parse(JSON.stringify({rows,cutoff:'2026-12-21'}));
  const xml=Buffer.from(core.draftWorkbook('2026-12',saved,1,exporter)).toString('utf8');
  for(const i of [27,28]) for(const c of ['B','F','G']) assert.ok(xml.includes('<c r="'+c+i+'" s="0"/>'));
  assert.match(xml,/<c r="F26" s="0"><v>0<\/v>/);
  assert.match(xml,/<c r="G26" s="0"><v>200000<\/v>/);
  assert.match(xml,/근태 기준일 2026-12-21/);
  assert.match(xml,/이체용 사용 금지/);
});

test('회신 자동 연결은 기존 값을 유지하며 파일 교체 시 이전 연결이 남지 않는다',()=>{
  const draft=[{employee_id:'a',tax_id:null,deduction:null,gross:120000,name:'가상'},
    {employee_id:'b',tax_id:'42',deduction:1000,gross:110000,name:'기존'}];
  const first=core.reviewRows(draft,{auto_tax:{a:{tax_id:'41',deduction:0},b:{tax_id:'88',deduction:700}}});
  assert.equal(first[0].deduction,0);
  assert.deepEqual(first[1],draft[1]);
  const other=core.reviewRows(draft,{auto_tax:{a:{tax_id:'43',deduction:100}}});
  assert.equal(other[0].tax_id,'43');
  assert.equal(draft[0].tax_id,null);
  assert.equal(draft[0].deduction,null);
  assert.ok(core.compare(other,[other[1],other[0]]).every(r=>r.status==='일치'));
});

test('회신 공제액 공란은 신규 직원의 0원으로 자동 확정하지 않는다',()=>{
  const sheets=payrollReply(), m=sheets[0].matrix;
  m[5][11]=m[6][15]=null;
  m[7][15]='1,250,000';
  const pending=[{name:'가상 직원',deduction:null}];
  assert.throws(()=>core.parseTaxLedger(sheets,'2026-10',pending),/공제합계가 비어/);
  m[6][15]=0;
  assert.equal(core.parseTaxLedger(sheets,'2026-10',pending)[0].deduction,0);
});

test('월별 세무사 양식은 빈 공제와 0을 구분하고 상세 합계와 사번을 검증한다',()=>{
  const row={employee_id:'X',tax_id:'003',name:'가상',gross:120000,deduction:1000,
    basis:'계약 월급 100000원 + 식대 20000원 · 변동분 확인',days:[],staff:true};
  const capture={buildTableWorkbookXlsx:(sheets,{cover})=>({matrix:[...cover.layout.top,cover.headers,...cover.rows]})};
  const sheet=core.draftWorkbook('2027-01',{cutoff:'2027-01-22',rows:[row]},1,capture);
  const header=sheet.matrix[3], r=sheet.matrix[4];
  assert.equal(header.filter(h=>h.startsWith('주휴 W')).length,5);
  assert.ok(header.includes('1/1\n금')&&!header.includes('1/2\n토'));
  const read=()=>core.parseTaxLedger([sheet],'2027-01');
  assert.throws(read,/공제 내역/);
  r[header.indexOf('건강보험')]=1000;
  assert.deepEqual(read()[0],{tax_id:'3',name:'가상',gross:120000,deduction:1000,net:119000,
    earnings:[{label:'기본급',amount:100000},{label:'식대',amount:20000}],deductions:[{label:'건강보험',amount:1000}]});
  assert.throws(()=>core.parseTaxLedger([sheet],'2027-02'),/급여월/);
  r[header.indexOf('건강보험')]=0;
  assert.throws(read,/합계/);
  r[header.indexOf('공제계')]=0;
  r[header.indexOf('실지급액')]=120000;
  assert.equal(read()[0].deduction,0);
  assert.deepEqual(core.parsePriorTaxLedger([sheet],'2027-02').rows,read());
  sheet.matrix.splice(5,0,r);
  assert.throws(read,/중복/);
});

test('실제 XLSX 첫 시트는 월별 세무사 양식이고 원본 근태와 설정을 보존한다',()=>{
  const exporter=require('../app/assets/attendance-monthly-xlsx.js');
  const row={employee_id:'E',name:'가상',tax_id:'1',gross:100,deduction:0,staff:true,days:[],
    basis:'계약 월급 100원 · 변동분 확인',hired_on:'2026-01-01'};
  const xml=Buffer.from(core.draftWorkbook('2026-12',{cutoff:'2026-12-25',rows:[row]},2,exporter)).toString();
  assert.match(xml,/name="2026-12" sheetId="1".*설정.*급여대장 초안.*일자별 근태/);
  assert.match(xml,/주휴 W4/);
  assert.doesNotMatch(xml,/주휴 W5/);
  assert.match(xml,/<f>IF\(COUNT\(AY5:BD5\)/);
});

test('월말 만근 가정은 근태 원본을 유지하고 월초 주휴와 월말 예정 근무에 숫자 시간을 쓴다',()=>{
  const days=Array.from({length:32},(_,i)=>{
    const date=new Date(Date.UTC(2026,11,i)),holiday=[0,6].includes(date.getUTCDay());
    return {date:date.toISOString().slice(0,10),label:holiday?'휴무':i===14?'결근':i===25?'유급휴일':
      i===30?'예정 연차':i>21?'예정 근무':'확정 근무',minutes:holiday?null:180};
  });
  const row={employee_id:'A',name:'가상',hired_on:'2026-08-01',staff:true,days,
    tax_id:'99',gross:774000,deduction:0,basis:'예상 기본급 · 근무·연차 21일 + 유급휴일 1일 × 일 3시간 / 주휴 9시간 / 시급 10320원'};
  const capture={buildTableWorkbookXlsx:(sheets,{cover,settings})=>({sheets,cover,settings})};
  const {cover,settings,sheets}=core.draftWorkbook('2026-12',{cutoff:'2026-12-21',rows:[row]},1,capture);
  const values=cover.rows[0];
  assert.deepEqual(values.slice(32,36),[3,3,3,3]);
  assert.equal(values[22],0);
  assert.deepEqual(values.slice(36,43),[66,1,3,3,0,3,9]);
  assert.equal(cover.layout.freeze,11);
  assert.equal(cover.widths.length,values.length);
  assert.equal(settings.rows[0][1],10320);
  assert.equal(days[30].label,'예정 연차');
  assert.equal(sheets[1].rows[0].at(-1),'예정 근무 (180)');
  const xml=Buffer.from(core.draftWorkbook('2026-12',{cutoff:'2026-12-21',rows:[row]},1,
    require('../app/assets/attendance-monthly-xlsx.js'))).toString();
  for(const marker of ['L5','orientation="portrait"','SUM(N5:AJ5)','SUM(AM5:AP5)','설정!$B$5',
    'ROUNDDOWN','설정!$B$10','세무사무실 확인 요청','COUNTIF(N5:Q5,','SUM(N5:Q5)+3']) assert.ok(xml.includes(marker),marker);
  assert.equal(cover.layout.footer.filter(r=>r.length).length,12);
});

test('검토 대기일은 저장된 급여에 이미 포함된 경우에만 예상 시간을 표시한다',()=>{
  const row={employee_id:'B',name:'가상',staff:true,hired_on:'2026-08-01',days:[
    {date:'2026-12-30',label:'확인 필요'},{date:'2026-12-31',label:'예정 근무',minutes:180}
  ]};
  const exportRow=count=>core.draftWorkbook('2026-12',{cutoff:'2026-12-30',rows:[{...row,gross:30960*count,
    basis:'예상 기본급 · 근무·연차 '+count+'일 + 유급휴일 0일 × 일 3시간 / 주휴 0시간 / 시급 10320원'}]},1,
    {buildTableWorkbookXlsx:(_,options)=>options.cover.rows[0]});
  assert.equal(exportRow(1)[34],'확인');
  assert.deepEqual(exportRow(2).slice(34,36),[3,3]);
  assert.match(exportRow(2).at(-1),/12\/30 확인/);
  assert.equal(exportRow(2).at(-8),null);
});

test('급여대장 날짜 색상은 출근과 예정 근무를 통일하고 연차·유급휴일·결근·확인 필요를 구분한다',()=>{
  const labels=['근무 기록','확정 근무','예정 근무','정상 근무 보정','연차','예정 연차','유급휴일','결근','확인 필요'];
  const days=labels.map((label,i)=>({date:'2026-12-'+String([1,2,3,4,7,8,9,10,11][i]).padStart(2,'0'),label,minutes:180}));
  const row={employee_id:'A',name:'가상',staff:true,days,gross:0};
  const {cover,styles}=core.draftWorkbook('2026-12',{cutoff:'2026-12-10',rows:[row]},1,
    {buildTableWorkbookXlsx:(_,options)=>options});
  const fills=styles.split('<fills ')[1].split('</fills>')[0].split('<fill>').slice(1);
  const formats=styles.split('<cellXfs ')[1].split('</cellXfs>')[0].split('<xf ').slice(1);
  const colors=labels.map((_,i)=>{
    const format=formats[cover.layout.style(4,13+i)];
    return fills[Number(format.match(/fillId="(\d+)"/)[1])].match(/rgb="(\w+)"/)?.[1] || 'none';
  });
  assert.deepEqual(colors,['none','none','none','none','FFE3F2FD','FFE3F2FD','FFE2F0D9','FFFFC7CE','FFFFD8B0']);
});

test('세무사 전달용만 사번별로 주민번호와 반을 넣고 일반 초안과 회신에 남기지 않는다',()=>{
  const rows=['B','A','C'].map((employee_id,i)=>({employee_id,name:'가상'+i,staff:i!==2,days:[],
    tax_id:String(i+1),gross:1000,deduction:0,basis:'계약 월급 1000원 · 확인'}));
  const draft={rows,cutoff:'2026-12-25'};
  const original=JSON.stringify(draft);
  const fake=n=>'0'.repeat(6)+'-'+String(n).padStart(7,'0');
  const ids={A:{shift:'오전반',resident:fake(1)},B:{shift:'오후반',resident:fake(2)},C:{resident:fake(3)}};
  const capture={buildTableWorkbookXlsx:(sheets,{cover})=>({sheets,cover})};
  const create=values=>core.draftWorkbook('2026-12',draft,3,capture,[],values);
  const {cover,sheets}=create(ids);
  assert.deepEqual(cover.rows.slice(0,3).map(r=>[r[2],r[5]]),[[fake(2),'오후'],[fake(1),'오전'],[fake(3),'임원']]);
  assert.equal(JSON.stringify(draft),original);
  const ordinary=create();
  const matrix=[...cover.layout.top,cover.headers,...cover.rows];
  for (const row of cover.rows.slice(0,3)) row[cover.headers.indexOf('기본급')+6]=0;
  const reply=core.parseTaxLedger([{matrix}],'2026-12');
  assert.equal(reply.length,3);
  for(const {resident} of Object.values(ids)) assert.ok(!JSON.stringify([sheets,ordinary,reply]).includes(resident));
  for(const bad of [{},{...ids,A:ids.C},{...ids,A:{...ids.A,resident:'***'}},{...ids,D:ids.A}])
    assert.throws(()=>create(bad),/PAYROLL_ADVISER_ROSTER/);
});

test('회신 공제는 사번·이름·지급액·세부 합계 일치 시에만 적용하고 발송본을 보존한다',()=>{
  const reply=core.parseTaxLedger(payrollReply(),'2026-10');
  const rows=reply.map((r,i)=>({employee_id:'E'+i,name:r.name,tax_id:r.tax_id,gross:r.gross,deduction:20000,basis:'초안'}));
  const original=JSON.stringify(rows);
  const first=core.applyReplyDeductions(rows,{reply:[...reply].reverse(),changes:{}});
  assert.equal(first.applied.length,2);
  assert.ok(core.compare(core.reviewRows(rows,first),reply).every(r=>r.status==='일치'));
  assert.equal(JSON.stringify(rows),original);
  assert.deepEqual(core.retainedCorrections(rows,first),{});
  const other=core.applyReplyDeductions(rows,{reply:[{...reply[0],name:'다른 직원'}]});
  assert.deepEqual(other.changes,{});
  assert.throws(()=>core.applyReplyDeductions(rows,{reply:[...reply,reply[0]]}),/중복/);
  for(const error of [{deductions:[]},{net:0},{earnings:[]}]){
    assert.throws(()=>core.applyReplyDeductions(rows,{reply:[{...reply[0],...error}]}),/실지급액/);
  }
  const zero={...reply[0],deductions:[],deduction:0,net:reply[0].gross};
  assert.equal(core.applyReplyDeductions(rows,{reply:[zero]}).changes.E0.deduction,0);
  const refund={...zero,deductions:[{label:'국민연금 정산',amount:-100}],deduction:-100,net:zero.gross+100};
  assert.equal(core.applyReplyDeductions(rows,{reply:[refund]}).changes.E0.deduction,-100);
  const missing=payrollReply();
  missing[0].matrix[6][15]=null;
  assert.throws(()=>core.parseTaxLedger(missing,'2026-10'),/공제합계가 비어/);
});

test('지급 정정은 회신 교체 후에도 보존하며 수정 회신이 도착한 때에만 공제 반영',()=>{
  const [item]=core.parseTaxLedger(payrollReply(),'2026-10');
  const rows=[{employee_id:'E',name:item.name,tax_id:item.tax_id,gross:item.gross,deduction:20000,basis:'초안'}];
  const change={gross:item.gross+1000,deduction:20000,basis:'정정한 근거',reason:'주휴 복원'};
  const before=core.applyReplyDeductions(rows,{reply:[item],changes:{E:change}});
  assert.deepEqual(before.applied,[]);
  assert.equal(core.compare(core.reviewRows(rows,before),before.reply)[0].status,'금액 차이');
  const corrected={...item,gross:change.gross,net:item.net+1000,earnings:[{label:'기본급',amount:change.gross}]};
  const after=core.applyReplyDeductions(rows,{reply:[corrected],changes:core.retainedCorrections(rows,before)});
  assert.deepEqual(after.changes.E,{...change,deduction:item.deduction});
  assert.deepEqual(core.retainedCorrections(rows,after),{E:change});
  assert.equal(core.compare(core.reviewRows(rows,after),after.reply)[0].status,'일치');
});

test('농협 대조표는 해당 월 확정본의 지급 대상만 초안 순서로 담는다',()=>{
  const get=latest=>core.transferWorkbook('2026-12',latest,{buildTableWorkbookXlsx:([s])=>s});
  const row={tax_id:'001',name:'가상',gross:120,deduction:20,net:100};
  const saved={confirmed_at:'2026-12-29',revision:3,payroll_month:'2026-12-01',draft:{rows:[{tax_id:2},{tax_id:1}]},
    review:{reply:[row,{...row,tax_id:'002',name:'임원'}]}};
  assert.deepEqual(get(saved).rows,[[1,'002','임원',100],[2,'001','가상',100]]);
  assert.throws(()=>get({...saved,confirmed_at:null}));
  assert.throws(()=>get({...saved,payroll_month:'2026-11-01'}));
  assert.throws(()=>get({...saved,review:{reply:[row,row]}}));
  assert.throws(()=>get({...saved,review:{reply:[row,{...row,tax_id:2,net:101}]}}));
});

test('직원별 A4 시트와 수식 격리, 중복과 금액 오류 차단',()=>{
  const build=require('../app/assets/attendance-monthly-xlsx.js').buildPayslipWorkbookXlsx;
  const slip={employee_id:'S1',name:'가상/직원',gross:10000,deduction:0,net:10000,earnings:[{label:'기본급',amount:10000}],deductions:[],basis:'=SUM(3) <>&',bank_account:'secret-account'};
  const data={revision:2,slips:[slip,{...slip,employee_id:'S2'}]};
  const xml=new TextDecoder().decode(build('2026-12',data));
  assert.equal(xml.match(/fitToWidth="1" fitToHeight="1"/g).length,3);
  assert.match(xml,/02 가상_직원/);
  assert.match(xml,/=SUM\(3\) &lt;&gt;&amp;/);
  assert.doesNotMatch(xml,/<f>|secret-account/);
  for(const bad of [{employee_id:'S1'},{net:1},{gross:1},{deduction:1},{basis:''}])
    assert.throws(()=>build('2026-12',{revision:2,slips:[slip,{...slip,employee_id:'S2',...bad}]}));
});

test('농협 양식은 확정 실지급액만 담고 계좌 누락·중복·이름 충돌 시 부분 출력을 막는다',()=>{
  globalThis.TaejangPayrollAttendanceXlsx=require('../app/assets/payroll-attendance-xlsx.js');
  const writer=require('../app/assets/payroll-attendance-xls.js');
  const reply=['가상가','가상나','가상다'].map((name,i)=>({tax_id:String(i+1),name,gross:120,deduction:20,net:100}));
  const saved={confirmed_at:'2026-12-31',revision:1,payroll_month:'2026-12-01',draft:{rows:reply},review:{reply}};
  const plan=rows=>core.bankPlan('2026-12',saved,[{sheetName:'급여계좌',matrix:[
    ['성명','지급구분','은행코드','급여계좌','세무 사번','급여월'],...rows]}]);
  const a=['가상가','별도 지급','','',1,'2026-12'];
  const b=['가상나','이체','011','001-234-56789',2,'2026-12'];
  const c=['가상다','이체','경남은행','1234567890123',3,'2026-12'];
  const ok=plan([b,c,a]);
  assert.equal(ok.other,100);
  assert.equal(ok.transfer,200);
  assert.equal(ok.total,300);
  const bytes=writer.buildTransferXls(ok.lines);
  const matrix=writer.parseXlsArrayBuffer(bytes.buffer).sheets.find(s=>s.sheetName==='Sheet1').matrix;
  assert.deepEqual(matrix,[['은행코드/은행명','계좌번호','금액','입금기록사항','메모'],
    ['011','00123456789',100,'태장12월급여','가상나'],['039','1234567890123',100,'태장12월급여','가상다']]);
  for (const bad of [[a,b],[a,b,b,c],[a,b,[c[0],...b.slice(1,4),3,c[5]]],[a,b,[...c.slice(0,3),1234567890123,3,c[5]]],[a,b,[...c.slice(0,4),2,c[5]]]])
    assert.deepEqual(plan(bad).lines,[]);
  assert.throws(()=>plan([[...b.slice(0,5),'2026-11']]));
  assert.throws(()=>writer.buildTransferXls([['011','123456789',0,'','']]));
  const legacy=core.bankPlan('2026-12',saved,[{sheetName:'근로자',matrix:[['성명 ','급여계좌'],['가상나','우리은행 001-234-56789']]}]);
  assert.equal(legacy.plan[1].code,'020');
  assert.equal(legacy.errors.length,2);
});
