'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const JSZip = require('../app/assets/vendor/jszip-3.10.1.min.js');
const core = require('../app/assets/monthly-client-document-core.js');
const docx = require('../app/assets/monthly-client-document-docx.js');

const companies = [
  { id: 'beomhan', key: '범한메카텍', enabled: true, name: '범한메카텍 주식회사', share: 19, cap: 7, override: 6, pay: 7, seq: 1, note: '' },
  { id: 'samhyeon', key: '삼현', enabled: true, name: '주식회사 삼현', share: 19, cap: 7, override: '', pay: 10, seq: 2, note: '' },
  { id: 'cheongwoo-bj', key: '청우비제이', enabled: true, name: '주식회사 청우 비제이', share: 13, cap: 5, override: '', pay: 10, seq: 3, note: '' },
  { id: 'hyundai-bng-steel', key: '현대비앤지스틸', enabled: true, name: '현대비앤지스틸 주식회사', share: 17.5, cap: 7, override: '', pay: 10, seq: 4, note: '' },
];
const common = () => ({
  year: 2026, month: 9, docDate: '2026-09-30', perfDate: '2026-09-22', place: '창원 팔용근린공원 일원',
  safety: 'outdoor', severe: 20, mildF: 0, mildM: 3, base: 1295000, rate: 70, note: '',
  extras: [{ name: '환경보호 캠페인 버스킹', description: '시민 대상 환경보호 인식 개선을 위한 거리 공연' }],
});

test('September 2026 four-company calculation golden matches the supplied source values', () => {
  const expected = [
    [41, 7, 6, 906500, 5439000, 543900, 5982900],
    [41, 7, 7, 906500, 6345500, 634550, 6980050],
    [41, 5, 5, 906500, 4532500, 453250, 4985750],
    [41, 7, 7, 906500, 6345500, 634550, 6980050],
  ];
  assert.deepEqual(companies.map(company => {
    const result = core.calculate(common(), company);
    return [result.totalCredit, result.calculatedHeadcount, result.appliedHeadcount, result.unitPrice,
      result.supplyAmount, result.vatAmount, result.totalAmount];
  }), expected);
});

test('October 2026 scenario keeps the source numbering, weekday, no-program output and DOCX filename', async () => {
  const input = { ...common(), month: 10, docDate: '2026-10-30', perfDate: '2026-10-20', extras: [] };
  const result = core.calculate(input, companies[0]);
  const content = core.buildContent(input, companies[0], result);
  assert.equal(result.supplyAmount, 5439000);
  assert.equal(result.vatAmount, 543900);
  assert.equal(result.totalAmount, 5982900);
  assert.equal(content.simple.SEQ, '2026-10-01');
  assert.equal(content.simple.PERF, '2026년 10월 20일(화)');
  assert.doesNotMatch(content.simple.C2, /버스킹/);
  assert.match(content.simple.C2, /지역사회 환경정비/);
  assert.equal(content.listC.length, 2);
  assert.match(content.listC[0], /야외 현장 안전교육/);
  assert.match(content.listC[1], /지역사회 환경정비/);
  assert.equal(docx.filename(input, [companies[0]]), '26년 10월_범한메카텍_공문+견적서+결과보고서.docx');
});

test('DOCX source wording restores reduced quote punctuation and outdoor safety check', () => {
  const input = common();
  const reduced = core.buildContent(input, companies[0], core.calculate(input, companies[0])).simple;
  assert.match(reduced.Q1, /용역 제공 기준\)에 의거하며, 귀사 지분율 19(?:\.0)?%/);
  assert.doesNotMatch(reduced.Q1, /,,/);
  assert.equal(reduced.R_SAFE, '· 작업 전 야외 현장 안전교육 실시 및 보호장구 점검, 참석 확인 서명 징구');
  for (const note of [null, 1, {}]) assert.throws(() => core.calculate({ ...input, note }, companies[0]), /INVALID_COMMON_NOTE/);
});

test('additional program fields are trimmed before saving while preserving internal spaces and rejecting description-only rows', () => {
  const normalized = core.normalizeCommon({ ...common(), extras: [
    { name: '  환경 보호  캠페인  ', description: '  시민 대상  거리 공연  ' },
  ] });
  assert.deepEqual(normalized.extras, [{ name: '환경 보호  캠페인', description: '시민 대상  거리 공연' }]);
  assert.throws(() => core.normalizeCommon({ ...common(), extras: [{ name: '  ', description: ' 설명 ' }] }), /INVALID_EXTRA_0/);
});

test('strict ISO dates are timezone independent and reject impossible days', () => {
  assert.equal(core.dateLabel('2026-09-22').kor, '2026년 9월 22일(화)');
  assert.equal(core.dateLabel('2026-10-20').kor, '2026년 10월 20일(화)');
  for (const date of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-9-22', '']) {
    assert.throws(() => core.validateDate(date), /INVALID_DATE/);
  }
});

test('invalid calculation inputs and client/contract overages are blocked', () => {
  for (const [key, value] of [['share', 101], ['share', -1], ['cap', 1.5], ['override', -1], ['override', 2.5], ['seq', 0]]) {
    const company = { ...companies[0], [key]: value };
    assert.throws(() => core.calculate(common(), company));
  }
  for (const [key, value] of [['month', 13], ['severe', -1], ['mildM', 1.5], ['rate', 101], ['base', Infinity]]) {
    assert.throws(() => core.calculate({ ...common(), [key]: value }, companies[0]));
  }
  assert.ok(core.calculate(common(), { ...companies[0], override: 8 }).warnings.length);
  assert.ok(core.calculate(common(), { ...companies[0], cap: 5 }).warnings.length);
});

test('browser-style DOCX runtime uses the global JSZip without root reference errors', async () => {
  const rootDir = path.resolve(__dirname, '..');
  const source = await fs.readFile(path.join(rootDir, 'app/assets/monthly-client-document-docx.js'), 'utf8');
  const template = JSON.parse(await fs.readFile(path.join(rootDir, 'app/assets/monthly-client-document-template.json'), 'utf8'));
  const packageBytes = await fs.readFile(path.join(rootDir, 'app/assets/monthly-client-document-package.zip'));
  const context = {
    JSZip,
    MonthlyClientDocumentCore: core,
    console,
  };
  context.globalThis = context;
  vm.runInNewContext(source, context, { filename: 'monthly-client-document-docx.js' });
  assert.equal(typeof context.MonthlyClientDocumentDocx?.createDocx, 'function');
  const buffer = await context.MonthlyClientDocumentDocx.createDocx({
    template,
    packageBytes,
    common: common(),
    companies: [companies[0]],
    type: 'nodebuffer',
  });
  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 1000);
});

test('DOCX generation replaces every token and does not mix companies in single-company files', async () => {
  const root = path.resolve(__dirname, '..');
  const template = JSON.parse(await fs.readFile(path.join(root, 'app/assets/monthly-client-document-template.json'), 'utf8'));
  const packageBytes = await fs.readFile(path.join(root, 'app/assets/monthly-client-document-package.zip'));
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'monthly-client-docx-'));
  const expectedNames = companies.map(company => company.name);
  try {
    for (let index = 0; index < companies.length; index += 1) {
      const company = companies[index];
      const buffer = await docx.createDocx({ JSZip, template, packageBytes, common: common(), companies: [company], type: 'nodebuffer' });
      const zip = await JSZip.loadAsync(buffer);
      const xml = await zip.file('word/document.xml').async('string');
      assert.ok(xml.includes(company.name));
      assert.ok(xml.includes(`2026-09-0${index + 1}`));
      assert.ok(xml.includes('906,500'));
      assert.ok(xml.includes('야외 현장 안전교육'));
      assert.ok(xml.includes('보호장구 점검, 참석 확인 서명 징구'));
      assert.ok(xml.includes('창원 팔용근린공원 일원'));
      assert.ok(xml.includes('2026. 9. 30.'));
      assert.ok(xml.includes('2026년 9월 22일(화)'));
      if (index === 0) {
        assert.ok(xml.includes('5,439,000'));
        assert.ok(xml.includes('용역 제공 기준)에 의거하며, 귀사 지분율'));
        assert.ok(!xml.includes('의거하며,,'));
      }
      if (index === 1) assert.ok(xml.includes('6,345,500'));
      if (index === 2) assert.ok(xml.includes('4,532,500'));
      if (index === 3) assert.ok(xml.includes('6,345,500'));
      assert.ok(xml.includes('환경보호 캠페인 버스킹'));
      assert.equal((xml.match(/<w:sectPr/g) || []).length, 3, 'one C/Q/R section per output page');
      assert.doesNotMatch(xml, /\{\{\w+\}\}/);
      expectedNames.filter(name => name !== company.name).forEach(name => assert.ok(!xml.includes(name), `${name} leaked into ${company.key}`));
      const filename = path.join(scratch, `${company.id}.docx`);
      await fs.writeFile(filename, buffer);
      assert.ok((await fs.stat(filename)).size > 1000);
      assert.match(xml, /<w:sectPr/);
    }
    const all = await docx.createDocx({ JSZip, template, packageBytes, common: common(), companies, type: 'nodebuffer' });
    const allZip = await JSZip.loadAsync(all);
    const allXml = await allZip.file('word/document.xml').async('string');
    for (const company of companies) assert.ok(allXml.includes(company.name));
    assert.equal((allXml.match(/<w:sectPr/g) || []).length, 12, 'four C/Q/R groups preserve 12 document sections');
    assert.doesNotMatch(allXml, /\{\{\w+\}\}/);
    assert.equal(docx.filename(common(), companies, 4), '26년 9월_모회사 4사 전체_공문+견적서+결과보고서.docx');
    const added = { ...companies[1], id: 'parent-00000000-0000-4000-8000-000000000005', key: 'E사', name: '가상마 주식회사', seq: 5 };
    assert.equal(docx.filename(common(), [...companies, added], 5), '26년 9월_모회사 5사 전체_공문+견적서+결과보고서.docx');
    const partial = docx.filename(common(), companies, 5);
    assert.doesNotMatch(partial, /전체/, 'four of five companies must never be labelled as all');
    for (const company of companies) assert.ok(partial.includes(company.key));
    assert.equal(core.calculate(common(), added).companyId, added.id);
    assert.throws(() => core.calculate(common(), { ...added, id: 'parent-new' }), /INVALID_COMPANY/);
    const october = { ...common(), month: 10, docDate: '2026-10-30', perfDate: '2026-10-20', extras: [] };
    const octoberBuffer = await docx.createDocx({ JSZip, template, packageBytes, common: october, companies, type: 'nodebuffer' });
    const octoberZip = await JSZip.loadAsync(octoberBuffer);
    const octoberXml = await octoberZip.file('word/document.xml').async('string');
    companies.forEach(company => assert.ok(octoberXml.includes(company.name)));
    assert.equal((octoberXml.match(/<w:sectPr/g) || []).length, 12);
    assert.match(octoberXml, /2026년 10월 20일\(화\)/);
    assert.doesNotMatch(octoberXml, /버스킹|\{\{\w+\}\}/);
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
});

const performance = () => ({...common(),month:10,docDate:'2026-10-30',perfDate:'2026-10-14',perfDates:['2026-10-14','2026-10-23'],place:'합성 검수 농원',workDescription:'농원 작업 구역 정돈과 제초',extras:[]});
test('v2 monthly content repeats every service date, place and variable work without fixed park or optional busking',()=>{
 const input=performance(), content=core.buildContent(input,companies[0],core.calculate(input,companies[0]));
 for(const text of [content.simple.C4,content.simple.Q3,content.simple.PERF]){assert.match(text,/14/);assert.match(text,/23/);}
 for(const text of [content.simple.C4,content.simple.Q3,content.simple.PLACE])assert.match(text,/농원/);
 assert.match(content.listC.join(' '),/작업 구역 정돈과 제초/);assert.match(content.listR.join(' '),/작업 구역 정돈과 제초/);
 assert.doesNotMatch(JSON.stringify(content),/공원|거리 일원|보행로|버스킹/);
 assert.match(content.listC[0],/안전교육/);assert.throws(()=>core.calculate({...input,safety:'none'},companies[0]),/INVALID_SAFETY/);
 assert.equal(core.calculate(input,companies[0]).appliedHeadcount,6);assert.equal(core.calculate(input,{...companies[0],override:7}).appliedHeadcount,7);
 assert.equal(companies[0].override,6,'changing one month must not rewrite company defaults');
});
test('v2 service dates reject duplicate, impossible, mismatched primary and missing-ready values while preserving incomplete drafts',()=>{
 for(const patch of [{perfDates:['2026-10-14','2026-10-14']},{perfDates:['2026-10-14','2026-02-30']},{perfDates:['2026-10-23']},{perfDates:['2026-10-14','']}])assert.throws(()=>core.validateCommon({...performance(),...patch}));
 const draft={...performance(),docDate:'',perfDate:'',perfDates:[''],workDescription:''};assert.deepEqual(core.normalizeCommon(draft,{requireReady:false}),draft);
 const partial={...draft,perfDates:['','2026-10-23']};assert.deepEqual(core.normalizeCommon(partial,{requireReady:false}),partial);
});
test('layout limits preserve long draft text and reject output instead of truncating or adding pages',async()=>{
 const input={...performance(),workDescription:'긴한글내용'.repeat(100)};
 assert.deepEqual(core.normalizeCommon(input,{requireReady:false}).workDescription,input.workDescription);
 assert.ok(core.layoutWarnings(input,companies).length);
 const template=JSON.parse(await fs.readFile(path.join(__dirname,'../app/assets/monthly-client-document-template.json'),'utf8'));
 const packageBytes=await fs.readFile(path.join(__dirname,'../app/assets/monthly-client-document-package.zip'));
 await assert.rejects(docx.createDocx({JSZip,template,packageBytes,common:input,companies:[companies[0]],type:'nodebuffer'}),/3쪽/);
 assert.ok(core.layoutWarnings({...performance(),workDescription:'줄\n'.repeat(7)},companies).length,'explicit line breaks consume layout space');
 assert.ok(core.layoutWarnings({...performance(),place:'장소\t탭'},companies).length,'tab expansion cannot silently overflow');
 assert.ok(core.layoutWarnings(performance(),[{...companies[0],name:'합성\n회사'}]).length,'company names cannot expand into arbitrary lines');
});
test('legacy confirmed output retains the original template and new output reserves a real stamp space without a seal image',async()=>{
 const legacy=JSON.parse(await fs.readFile(path.join(__dirname,'../app/assets/monthly-client-document-template-v1.json'),'utf8'));
 const current=JSON.parse(await fs.readFile(path.join(__dirname,'../app/assets/monthly-client-document-template.json'),'utf8'));
 const packageBytes=await fs.readFile(path.join(__dirname,'../app/assets/monthly-client-document-package.zip'));
 assert.ok(docx.supportsTemplate('claude-template-1'));assert.ok(docx.supportsTemplate('client-template-2'));
 for(const [template,input,expected] of [[legacy,common(),'직인생략'],[current,performance(),'(직인)']]){
  const bytes=await docx.createDocx({JSZip,template,packageBytes,common:input,companies:[companies[0]],type:'nodebuffer'});
  const zip=await JSZip.loadAsync(bytes),xml=await zip.file('word/document.xml').async('string');assert.ok(xml.includes(expected));
  if(template.version)assert.doesNotMatch(xml,/직인생략|공원·거리|보행로/);
  const original=await JSZip.loadAsync(packageBytes);assert.deepEqual(Object.keys(zip.files).filter(p=>p.startsWith('word/media/')),Object.keys(original.files).filter(p=>p.startsWith('word/media/')));
 }
});

test('planning uses the employee mix, fractional hours and the grant threshold before and after hiring',async()=>{
  const {worker,operating,cohort}=await import('../app/assets/parent-capacity-cost.mjs');
  const {creditOf}=await import('../app/assets/parent-capacity-core.mjs');
  const x={hours:3,days:5,wage:10700,pension:5,health:3.595,care:13.9,employment:1.15,
    accident:1,welfare:60000,material:50000,reserve:47500,baseline:22662500,others:0,extraLabor:0,baseFixed:0,duty:3.3};
  [700000,900000,350000,500000].forEach((v,i)=>{x['rate'+i]=v});
  assert.deepEqual([creditOf({severe:20,mildM:3}),creditOf({severe:20,mildM:3},Math.ceil)],[41,42]);
  const w=worker(x);
  assert.deepEqual([w.wage,w.cost,w.grants[0]],[836893,1158195,502135]);
  const base=operating(x,[cohort(2,3,5,3,0,x),cohort(0,20,5,3,0,x)]);
  assert.deepEqual([base.budget.paid,base.budget.amount,base.cost],[22,10742700,26638485]);
  assert.equal(cohort(2,1,5,2,0,x).count,0,'경증은 월 60시간 미만이면 산입하지 않는다');
});

test('candidate demand uses the combined staff threshold and does not subtract below zero',async()=>{
  const {obligation}=await import('../app/assets/parent-capacity-cost.mjs');
  assert.deepEqual(obligation(330,4,3,3.3),{before:10,after:11,need:8});
  assert.equal(obligation(49,0,0,3.3).need,0);
  assert.equal(obligation(145,0,5,3.3).need,0);
});

test('company shortcut previews the advance notice and quote in one document without actual dates', async () => {
  const assets = path.join(__dirname, '../app/assets');
  const ui = await fs.readFile(path.join(assets, 'monthly-client-documents.js'), 'utf8');
  assert.match(ui, /button\('공문 \+ 견적서 합본',\(\)=>openCompanyOutput\(company,'advance'\),true\)/);
  assert.match(ui, /advance\.disabled=!company\.enabled/);
  assert.match(ui, /if\(selectedDocument\)preview\.click\(\)/);
  const input = common();
  const bytes = await docx.createDocx({
    JSZip, type:'nodebuffer', companies:[companies[0]], stage:'advance', plan:'three_step',
    template: JSON.parse(await fs.readFile(path.join(assets, 'monthly-client-document-template-stages.json'), 'utf8')),
    packageBytes: await fs.readFile(path.join(assets, 'monthly-client-document-package.zip')),
    settings:{contract_basis_text:'계약 별첨2(용역 제공 기준)'},
    common:{...input, noticeDate:input.docDate, quoteDate:input.docDate, perfDates:[input.perfDate],
      actualPerfDates:[], reportDate:'', safety:{mode:'outdoor'}, promotion:{status:'none'}, photoSets:[],
      serviceType:'custom', customService:{item:'환경정화',report:'환경정화',work:['환경정화']}}
  });
  const xml = await (await JSZip.loadAsync(bytes)).file('word/document.xml').async('string');
  assert.equal((xml.match(/<w:sectPr\b/g) || []).length, 2);
  const content = xml.replace(/<[^>]+>/g,'');
  assert.match(content, /문서번호:.*견적번호:/s);
  assert.doesNotMatch(content, /■ 수행 개요|작성일자:|삼현/);
});

test('December staff mix is editable without changing monthly documents or later visits',async()=>{
  const {initialStaffGroups,cohort}=await import('../app/assets/parent-capacity-cost.mjs');
  const common=Object.freeze({year:2026,month:12,severe:20,mildM:2,mildF:0});
  const {rows}=initialStaffGroups(common);
  assert.deepEqual(rows,[[2,2],[0,15],[1,5],[3,0]]);
  const groups=rows.map(([type,n])=>cohort(type,n,5,3,0,{wage:10320}));
  assert.equal(groups.reduce((total,g)=>total+g.n,0),22);
  rows[0][1]=0;
  assert.equal(initialStaffGroups(common).rows[0][1],2);
  for(const override of [{month:11},{year:2027},{severe:21},{mildM:3},{mildF:1}]){
    const other={...common,...override};
    const result=initialStaffGroups(other);
    assert.equal(result.asOf,null);
    assert.equal(result.rows.reduce((sum,[,n])=>sum+n,0),other.severe+other.mildM+other.mildF);
  }
});

test('월별 용역은 해당 월 확정 인원만 연결하고 기존 초안과 확정본을 보존한다', async () => {
  const {fromMonthly,computePlan,serviceCounts,readDoc}=await import('../app/assets/parent-capacity.mjs');
  const email=require('../app/assets/monthly-client-document-email.js');
  const clients=companies.map((c,i)=>({...c,name:'합성회사'+i,key:'가상'+i,
    share:[19,19,13,19][i],cap:[7,7,5,8][i]}));
  const prev={...common(),month:12,docDate:'2026-12-01',perfDate:'2026-12-12',severe:21,mildM:2};
  const key='2027-01', counts=[7,7,3,8];
  const base=fromMonthly(prev,clients,core.projectCompany);
  const change={common:{credit:43},holders:Object.fromEntries(clients.map((c,i)=>[c.name,{need:counts[i]}]))};
  const planDoc={added:[],settings:{margin:0},changes:{[key]:change}};
  const view=computePlan(base,planDoc,key,key);
  const plan=view.main.plan;
  assert.ok(view.countsPending && plan.feasible);
  const record={status:'confirmed',revision:5,payload:{common:prev,companies:clients}};
  const before=JSON.stringify(record);
  let jan=null, reads=0, confirmations=0;
  const app={hasCapabilityContract:()=>true,can:()=>true,async rpc(name,args){
    if(name==='monthly_client_documents_get')return {defaults:clients};
    if(name==='monthly_client_documents_get_month')return structuredClone(args.p_month===12?record:jan);
    if(name==='monthly_client_documents_equity_get'){
      reads++;
      return {revision:2,doc:readDoc(JSON.stringify(planDoc),base.holders)};
    }
    if(name==='monthly_client_documents_confirm'){confirmations++;return {...jan,status:'confirmed'};}
    if(name==='monthly_client_documents_list')return [];
    throw Error(name);
  }};
  const ui=await fs.readFile(path.join(__dirname,'../app/assets/monthly-client-documents.js'),'utf8');
  const context={document:{addEventListener(){}},window:{TaejangApp:app,MonthlyClientDocumentCore:core},structuredClone};
  // Run the production month loader and confirmation checks without a DOM or remote writes.
  vm.runInNewContext(ui.replace('  window.MonthlyClientDocuments =',`
    drawSummary=render=report=()=>{};
    window.probe={loadData,applyCounts,latestCalculations,confirmMonth,get state(){return state}};
    window.MonthlyClientDocuments =`),context);
  const api=context.window.probe;
  await api.loadData({month:'2026-12'});
  assert.equal(reads,0);
  assert.equal(api.latestCalculations().results[0].calculation.unitPrice,906500);
  await api.loadData({month:key});
  assert.equal(api.state.companies[0].override,6);
  change.register={issued:plan.total,shares:Object.fromEntries(plan.rows.map(r=>[r.id,r.planned])),
    serviceCounts:serviceCounts(base,plan.rows)};
  change.holders[clients[0].name].need=1; // later unconfirmed change
  await api.loadData({month:key});
  assert.deepEqual(Array.from(api.state.companies,c=>c.override),counts);
  const assets=path.join(__dirname,'../app/assets');
  const template=JSON.parse(await fs.readFile(path.join(assets,'monthly-client-document-template-stages.json'),'utf8'));
  const packageBytes=await fs.readFile(path.join(assets,'monthly-client-document-package.zip'));
  const a=api.state.common;
  for (const [i,company] of api.state.companies.entries()) {
    const c=core.calculate(a,company), supply=939400*counts[i], total=supply+supply/10;
    assert.equal(c.totalAmount,total);
    const bytes=await docx.createDocx({JSZip,template,packageBytes,type:'nodebuffer',companies:[company],stage:'quote',plan:'three_step',
      settings:{contract_basis_text:'계약 별첨2'},common:{...a,noticeDate:a.docDate,quoteDate:a.docDate,perfDates:[a.perfDate],
        safety:{mode:'outdoor'},promotion:{status:'none'},photoSets:[],serviceType:'custom',customService:{item:'환경정화',report:'환경정화',work:['환경정화']}}});
    const quote=(await (await JSZip.loadAsync(bytes)).file('word/document.xml').async('string')).replace(/<[^>]+>/g,'');
    const check=text=>{for(const x of ['939,400',counts[i]+'명',supply.toLocaleString('ko-KR'),total.toLocaleString('ko-KR')])assert.ok(text.includes(x),x)};
    check(quote);
    for(const documents of [['notice','quote'],['quote','report'],['notice','quote','report','evidence']])
      check(email.dispatch({monthly:a,company,calculation:c,documents,options:{actual:a.perfDate,confirmedActual:a.perfDate,work:'합성'}}).body);
  }
  jan={year:2027,month:1,status:'draft',revision:1,payload:{common:a,companies:clients}};
  await api.loadData({month:key});
  assert.equal(api.state.companies[0].override,6);
  assert.ok(api.latestCalculations().warnings.some(w=>w.includes('확정 인원')));
  api.applyCounts();
  assert.equal(api.latestCalculations().warnings.length,0);
  api.state.companies[3].cap=7;
  assert.ok(api.latestCalculations().warnings.some(w=>w.includes('계약 상한')));
  jan.payload.companies=clients.map((c,i)=>({...c,override:counts[i]}));
  await api.loadData({month:key});
  const frozen=change.register;
  delete change.register;
  await api.confirmMonth();
  assert.equal(confirmations,0);
  change.register=frozen;
  await api.loadData({month:key});
  await api.confirmMonth();
  assert.equal(confirmations,1);
  await api.loadData({month:'2026-12'});
  assert.equal(api.state.companies[0].override,6);
  assert.equal(JSON.stringify(record),before);
});
