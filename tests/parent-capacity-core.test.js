const test=require('node:test');
const assert=require('node:assert/strict');

// 가상의 회사와 지분만 쓴다. 실제 주주명부는 저장소에 두지 않는다.
const load=()=>import('../app/assets/parent-capacity-core.mjs');
const person=(id,shares,min=11)=>({id,name:id,parent:false,shares,min});
const parent=(id,shares,need,more={})=>({id,name:id,parent:true,shares,need,cap:null,limit:null,...more});
const register=()=>[person('개인',4000),parent('가',2000,8),parent('나',2000,8),parent('다',2000,8)];
const planned=plan=>Object.fromEntries(plan.rows.map(r=>[r.id,r.planned]));

test('산정 인원과 지분으로 버림 산입하고 계약 상한 기준의 증감 인원을 알려 준다',async()=>{
  const {creditOf,current}=await load();
  assert.equal(creditOf({severe:20,mildM:3,mildF:1}),42);
  assert.equal(creditOf({severe:20,mildM:3},Math.ceil),42);
  const rows=current([person('개인',4000),parent('가',1900,6,{cap:7}),parent('나',1750,7),parent('다',2350,9,{cap:9})],41);
  assert.deepEqual(rows.map(r=>r.counted),[0,7,7,9]);
  assert.deepEqual([rows[1].applied,rows[1].nextAt],[7,null]);
  assert.deepEqual([rows[2].keepAt,rows[2].nextAt],[40,46]);
});

test('50% 초과 지배사업주는 다른 모회사 몫을 뺀 나머지를 가지며 증감 기준도 계산한다',async()=>{
  const {countedOf,current}=await load();
  assert.deepEqual(countedOf(30,[6000,2000,2000],10000,[true,true,false]),[24,6,0]);
  const [big]=current([parent('가',6000,30),person('개인',4000)],30);
  assert.deepEqual([big.counted,big.keepAt,big.nextAt],[30,30,31]);
});

test('총 발행주식이 따로 있으면 주주 합계가 아니라 그 값으로 지분을 계산한다',async()=>{
  const {current}=await load();
  assert.equal(current([parent('가',2000,8)],40,10000)[0].counted,8);
});

test('신규 모회사는 증자로 받고 개인은 지금 주식을 지키며 남는 신주는 지정한 사람이 가진다',async()=>{
  const {allocate}=await load();
  const holders=[...register(),person('소액',0,1),parent('신규',0,2)];
  const plan=allocate(holders,{credit:40,total:100000,mode:'keep'});
  assert.equal(plan.feasible,true);
  assert.deepEqual(planned(plan),{개인:34000,가:20000,나:20000,다:20000,소액:1000,신규:5000});
  assert.deepEqual([plan.issue,plan.transfer],[90000,0]);
  assert.equal(planned(allocate(holders,{credit:40,total:100000,taker:'소액'})).소액,24000);
});

test('개인 지분은 행 순서와 무관하고 증자가 없으면 최소치를 넘는 몫에 비례해 양도한다',async()=>{
  const {allocate}=await load();
  const persons=[person('갑',1000,5),person('을',3000,5)];
  const make=list=>planned(allocate([...list,parent('가',6000,20),parent('신규',0,3)],{credit:30,total:10000,mode:'keep'}));
  assert.deepEqual(make(persons),make([...persons].reverse()));
  assert.deepEqual([make(persons).갑,make(persons).을],[723,1610]);
});

test('계약 상한이 목표보다 작으면 불가이고 지분 사유와 구분한다',async()=>{
  const {allocate,requiredCredit,minimumTotal}=await load();
  const holders=[person('개인',4000),parent('가',3000,8,{cap:6}),parent('나',3000,8)];
  const plan=allocate(holders,{credit:40,total:10000});
  assert.equal(plan.feasible,false);
  assert.equal(plan.capReasons.length,1);
  assert.deepEqual(plan.shareReasons,[]);
  assert.equal(plan.rows[1].applied,6);
  assert.ok(requiredCredit(holders,{total:10000})<=40);
  assert.equal(minimumTotal(holders,{credit:40}),null);
});

test('지분 상한과 정확히 같은 지분은 초과가 아니다',async()=>{
  const {allocate}=await load();
  const holders=[person('개인',10000),parent('가',0,23,{limit:2.3})];
  assert.equal(allocate(holders,{credit:1000,total:100000,mode:'min'}).feasible,true);
});

test('목표 미정인 모회사는 최소치 방식에서도 지금 지분을 지킨다',async()=>{
  const {allocate}=await load();
  const holders=[person('개인',6350),parent('가',1900,null),parent('나',1750,7)];
  assert.equal(planned(allocate(holders,{credit:41,total:10000,mode:'min'})).가,1900);
});

test('개인 최소 지분을 넘기면 채용으로 늘려야 할 산정 인원을 구한다',async()=>{
  const {allocate,requiredCredit}=await load();
  const holders=[...register(),parent('라',0,8),parent('마',0,8)];
  const options={total:100000,mode:'min',personMin:11};
  assert.equal(allocate(holders,{...options,credit:40}).feasible,false);
  const required=requiredCredit(holders,options);
  assert.equal(allocate(holders,{...options,credit:required}).feasible,true);
  assert.equal(allocate(holders,{...options,credit:required-1}).feasible,false);
});

test('양수도 없는 최소 자본금은 기존 주식을 줄이지 않는다',async()=>{
  const {allocate,minimumTotal}=await load();
  const holders=[...register(),parent('신규',0,2)];
  const options={credit:40,mode:'keep'};
  const total=minimumTotal(holders,options);
  assert.equal(allocate(holders,{...options,total}).transfer,0);
  assert.ok(allocate(holders,{...options,total:total-100}).transfer>0);
});

test('무작위 1,000건: 가능하다고 한 안은 목표·상한·합계·최소 지분을 모두 지킨다',async()=>{
  const {allocate,countedOf}=await load();
  let seed=7;
  const random=n=>(seed=(seed*48271)%2147483647)%n;
  let feasible=0;
  for(let round=0;round<1000;round++){
    const holders=[];
    for(let i=0;i<1+random(3);i++)holders.push(person('p'+i,random(4000),random(12)));
    for(let i=0;i<1+random(6);i++)holders.push(parent('c'+i,random(2500),random(5)?random(12):null,{cap:random(3)?null:random(14),limit:random(3)?null:5+random(60)}));
    if(!holders.some(h=>h.shares))continue;
    const before=holders.reduce((a,h)=>a+h.shares,0);
    const options={credit:1+random(80),total:before+random(2)*random(100000),mode:random(2)?'keep':'min',personMin:random(20)};
    const plan=allocate(holders,options);
    for(const r of plan.rows)assert.ok([r.planned,r.counted,r.applied].every(Number.isFinite),`round ${round}`);
    if(!plan.feasible)continue;
    feasible++;
    const shares=plan.rows.map(r=>r.planned);
    assert.equal(shares.reduce((a,b)=>a+b,0),plan.total,`round ${round} total`);
    assert.ok(shares.every(s=>s>=0),`round ${round} negative`);
    const counted=countedOf(options.credit,shares,plan.total,holders.map(h=>h.parent));
    holders.forEach((h,i)=>{
      if(!h.parent){assert.ok(shares[i]*100>=plan.total*h.min,`round ${round} min`);return;}
      if(h.need!==null)assert.ok(Math.min(counted[i],h.cap??Infinity)>=h.need,`round ${round} need`);
      if(h.limit!==null)assert.ok(shares[i]*100<=plan.total*h.limit,`round ${round} limit`);
    });
  }
  assert.ok(feasible>100,`only ${feasible} feasible`);
});

test('바꾼 값은 그 달부터 이어지고 이전 달은 그대로이며 같은 값으로 되돌리면 기록이 지워진다',async()=>{
  const {emptyDoc,stateAt,setValue,changeCount,creditAt}=await load();
  const base={month:'2026-12',staff:{severe:20,severeShort:0,mildF:0,mildM:2,others:0},common:{base:1000,rate:70,issued:10000,credit:0},holders:[person('개인',8000),parent('가',2000,8)]};
  let doc=setValue(base,emptyDoc(),'2027-02',{group:'holders',id:'가',key:'need',value:9});
  doc=setValue(base,doc,'2027-01',{group:'staff',key:'severe',value:21});
  assert.deepEqual(['2026-12','2027-01','2027-02','2027-05'].map(m=>[creditAt(stateAt(base,doc,m)),stateAt(base,doc,m).holders[1].need]),
    [[41,8],[43,8],[43,9],[43,9]]);
  assert.equal(changeCount(doc,'2027-02'),1);
  doc=setValue(base,doc,'2027-02',{group:'holders',id:'가',key:'need',value:8});
  assert.deepEqual(Object.keys(doc.changes),['2027-01']);
  doc=setValue(base,doc,'2027-03',{group:'holders',id:'가',key:'gone',value:true});
  assert.deepEqual([stateAt(base,doc,'2027-02').holders.length,stateAt(base,doc,'2027-03').holders.length],[2,1]);
  assert.equal(base.holders[1].need,8);
});

test('부담금은 상시 100명 미만이면 없고 고용 수준이 낮을수록 가산한다',async()=>{
  const {levy,dutyRate}=await load();
  const input={base:1000,rate:3.3,minimumMonthly:2000};
  assert.equal(levy({...input,staff:99,employed:0}),0);
  assert.equal(levy({...input,staff:500,employed:13}),3*1000);
  assert.equal(levy({...input,staff:500,employed:9}),7*1060);
  assert.equal(levy({...input,staff:500,employed:0}),16*2000);
  assert.deepEqual(['2026-12','2027-01','2029-01'].map(dutyRate),[3.1,3.3,3.5]);
});

test('1호 한도를 넘는 첫 달에서 준비 기간을 거꾸로 세고 단계를 나눈다',async()=>{
  const {secondSite,addMonths}=await load();
  assert.equal(addMonths('2027-03',-6),'2026-09');
  const rows=[{month:'2026-12',heads:22,companies:4},{month:'2027-09',heads:30,companies:7}];
  assert.deepEqual(secondSite(rows,{capacity:40,maxCompanies:9,today:'2026-12'}),{level:0,over:null,start:null,row:null});
  assert.equal(secondSite(rows,{capacity:36,today:'2026-12'}).level,1);
  const far=secondSite(rows,{maxCompanies:6,today:'2026-12'});
  assert.deepEqual([far.level,far.over,far.start],[1,'2027-09','2027-03']);
  assert.equal(secondSite(rows,{maxCompanies:6,today:'2027-04'}).level,2);
  assert.equal(secondSite(rows,{capacity:25,today:'2027-09'}).level,3);
});

test('월 자료는 모회사 지분과 적용 인원으로 바꾸고 개인 지분은 합산한다',async()=>{
  const {fromMonthly}=await import('../app/assets/parent-capacity.mjs');
  const input=fromMonthly({year:2026,month:12,severe:20,mildF:0,mildM:2,base:1000,rate:100},
    [{name:'가',share:19,cap:6,enabled:true},{name:'나',share:17.5,cap:7,enabled:false}],()=>({appliedHeadcount:6}));
  assert.equal(input.month,'2026-12');
  assert.deepEqual(input.holders.map(h=>[h.shares,h.need]),[[6350,undefined],[1900,6],[1750,null]]);
});

test('불러온 파일은 아는 항목만 숫자로 받고 잘못된 달은 버린다',async()=>{
  const {readDoc}=await import('../app/assets/parent-capacity.mjs');
  const doc=readDoc(JSON.stringify({added:[{id:'x1',name:'가',parent:true,shares:'10',extra:'<b>'}],
    changes:{'2027-01':{staff:{severe:'21'},holders:{x1:{need:null,cap:'<img>'}}},'엉뚱':{staff:{severe:1}}}}));
  assert.deepEqual(doc.added,[{id:'x1',name:'가',parent:true,shares:10}]);
  assert.deepEqual(doc.changes,{'2027-01':{staff:{severe:21},holders:{x1:{need:null,cap:0}}}});
  assert.throws(()=>readDoc('{}'));
});

test('계획 파일의 추가 주주는 식별자와 이름, 구분, 보유 주식이 있어야 하며 식별자는 겹칠 수 없다',async()=>{
  const {readDoc}=await import('../app/assets/parent-capacity.mjs');
  const h={id:'후보',name:'가상 후보',parent:true,shares:0};
  const read=(added,changes={})=>readDoc(JSON.stringify({added,changes}),[{id:'persons'}]);
  for(const key of Object.keys(h)) assert.throws(()=>read([{...h,[key]:undefined}]));
  for(const shares of [null,'',false,-1,0.5,'오류']) assert.throws(()=>read([{...h,shares}]));
  assert.throws(()=>read([h,h]));
  assert.throws(()=>read([{...h,id:'persons'}]));
  assert.throws(()=>read([],[]));
  assert.deepEqual(read([h]).added,[h]);
});

test('필요 인원만 바꾸면 지분·채용·계약 변경이 이어서 정해지고 여유 인원을 지킨다',async()=>{
  const {propose,countedOf}=await load();
  const state=(need,cap=null)=>({month:'2027-01',staff:{severe:20,mildM:2},common:{base:1000,rate:70,issued:10000,credit:0},
    holders:[person('갑',3000,5),person('을',1000,1),parent('가',3000,8,{cap}),parent('나',3000,8),parent('후보',0,need)]});
  const small=propose(state(2,6),{margin:2,total:100000});
  assert.deepEqual([small.demand,small.hires,small.design,small.contracts.length],[18,0,39,1]);
  assert.equal(small.plan.feasible,true);
  const shares=small.plan.rows.map(r=>r.planned);
  countedOf(39,shares,100000,small.plan.rows.map(r=>r.parent)).slice(2).forEach((n,i)=>assert.ok(n>=[8,8,2][i]));
  assert.ok(Math.abs(shares[0]/shares[1]-3)<.001);
  assert.equal(small.plan.transfer,0);
  const large=propose(state(30),{margin:2,total:100000});
  assert.ok(large.hires>0&&large.plan.feasible&&large.heads===22+large.hires);
});

const holderOf=(id,shares,need,extra={})=>({id,name:id,parent:true,shares,need,cap:null,limit:null,...extra});
const baseOf=holders=>({month:'2026-12',staff:{severe:20,severeShort:0,mildF:0,mildM:2,others:0},
  common:{base:1295000,rate:70,issued:10000,credit:0},
  holders:[{id:'p',name:'개인',parent:false,shares:10000-holders.reduce((a,h)=>a+h.shares,0),min:10},...holders]});

test('지분 상한은 늘리는 지분만 막고, 상한 때문에 생기는 채용을 알려 준다',async()=>{
  const {allocate,propose}=await load();
  const state={month:'2027-01',staff:{severe:20,mildM:2},common:{base:1000,rate:70,issued:10000,credit:0},
    holders:baseOf([holderOf('보유',3000,8),holderOf('후보',0,12)]).holders};
  const free=allocate(state.holders,{credit:41,total:100000,mode:'keep',ceiling:20});
  assert.equal(free.shareReasons.filter(r=>r.startsWith('보유')).length,0,'이미 30%인 곳은 유지할 수 있다');
  assert.ok(free.shareReasons.some(r=>r.startsWith('후보')));
  const plan=propose(state,{total:100000,ceiling:20});
  assert.ok(plan.hires>0&&plan.byCeiling&&plan.plan.feasible);
  assert.ok(plan.plan.rows.find(r=>r.id==='후보').pct<=20.001);
  assert.equal(propose(state,{total:100000}).hires,0);
});

test('지금 지분으로 충분하면 안을 만들지 않고, 확정 뒤 늘리면 양도 없이 신주로 푼다',async()=>{
  const {computePlan}=await import('../app/assets/parent-capacity.mjs');
  const base=baseOf([holderOf('가',1900,7),holderOf('나',1700,6)]);
  const quiet=computePlan(base,{added:[],changes:{},settings:{}},'2026-12','2026-12');
  assert.deepEqual([quiet.main.changed,quiet.main.hires,quiet.total,quiet.main.ours.now],[false,0,10000,64]);
  const grown={added:[holderOf('새',0,null)],changes:{'2027-01':{holders:{'새':{need:3}}}},settings:{}};
  const first=computePlan(base,grown,'2027-01','2026-12').main;
  assert.ok(first.changed&&first.plan.transfer===0&&first.plan.total===100000);
  const applied=JSON.parse(JSON.stringify(grown));
  applied.changes['2027-01'].common={issued:first.plan.total};
  for(const r of first.plan.rows)applied.changes['2027-01'].holders[r.id]={...applied.changes['2027-01'].holders[r.id],shares:r.planned};
  applied.changes['2027-02']={holders:{'새':{need:8}}};
  const next=computePlan(base,applied,'2027-02','2026-12').main;
  assert.ok(next.changed&&next.plan.feasible);
  assert.equal(next.plan.transfer,0);
  assert.ok(next.plan.total>first.plan.total);
});

test('근무시간 설정은 늘어난 직원에게만 적용하고, 안 되는 안은 지금 지분만큼만 매출로 본다',async()=>{
  const {computePlan}=await import('../app/assets/parent-capacity.mjs');
  const base=baseOf([holderOf('가',3000,8),holderOf('나',3000,8)]);
  const at=(hours,changes={})=>computePlan(base,{added:[],changes,settings:{hours}},'2026-12','2026-12').selected;
  assert.equal(at(8).pl.labor,at(3).pl.labor);
  const more={'2026-12':{staff:{severe:21}}};
  assert.ok(at(8,more).pl.labor>at(3,more).pl.labor);
  const broken=computePlan({...base,holders:[...base.holders,holderOf('다',0,500)]},{added:[],changes:{},settings:{}},'2026-12','2026-12').selected;
  assert.equal(broken.plan.feasible,false);
  assert.equal(broken.pl.sales,broken.nowMet*Math.floor(1295000*.7));
});

const confirm=(doc,month,view)=>{
  const {plan,hires,perHire}=view;
  const register={issued:plan.total,shares:Object.fromEntries(plan.rows.map(r=>[r.id,r.planned])),hires};
  if(hires){const kind=perHire===2?'severe':'severeShort';register.staff={[kind]:view.state.staff[kind]+hires};}
  doc.changes[month]={...doc.changes[month],register};
};

test('채용이 필요한 안을 확정하면 채용 인원까지 반영돼 새 안이 다시 생기지 않는다',async()=>{
  const {computePlan,readDoc}=await import('../app/assets/parent-capacity.mjs');
  const base=baseOf([holderOf('가',1500,5),holderOf('나',0,null)]);
  const doc={added:[],changes:{'2027-01':{holders:{'나':{need:10}}}},settings:{}};
  const first=computePlan(base,doc,'2027-01','2026-12').main;
  assert.ok(first.hires>0&&first.plan.feasible);
  confirm(doc,'2027-01',first);
  const after=computePlan(base,readDoc(JSON.stringify(doc)),'2027-01','2026-12');
  assert.deepEqual([after.main.changed,after.main.hires,after.main.nowMet,after.broken],[false,0,15,false]);
  assert.ok(after.record.rows.find(r=>r.id==='나').shares===0,'보고서는 확정 전 명부와 비교한다');
});

test('주식 증감 없이 채용만 필요한 안도 확정 대상이다',async()=>{
  const {computePlan}=await import('../app/assets/parent-capacity.mjs');
  const base=baseOf([holderOf('가',2000,12)]);
  const doc={added:[],changes:{},settings:{capital:10000000,pace:0}};
  const at=()=>computePlan(base,doc,base.month,base.month);
  const first=at();
  assert.equal(first.main.changed,false);
  assert.ok(first.main.hires>0&&first.pending);
  confirm(doc,base.month,first.main);
  assert.equal(at().pending,false);
  assert.equal(at().main.nowMet,12);
});

test('단시간 채용을 확정하고 다시 불러와도 인건비와 장려금이 그대로다',async()=>{
  const {computePlan,readDoc}=await import('../app/assets/parent-capacity.mjs');
  const base=baseOf([holderOf('가',1500,5),holderOf('나',0,10)]);
  for(const hours of [1,2.5]){
    const doc={added:[],changes:{'2027-01':{staff:{severeShort:2}}},settings:{hours,pace:0}};
    const first=computePlan(base,doc,'2027-01','2026-12').selected;
    assert.ok(first.hires>0&&first.perHire===1);
    confirm(doc,'2027-01',first);
    const after=computePlan(base,readDoc(JSON.stringify(doc)),'2027-01','2026-12');
    assert.deepEqual(after.selected.pl,first.pl);
    assert.deepEqual(after.rows.find(r=>r.month==='2027-02').pl,first.pl);
  }
});

test('불가능한 안은 회사별 매출 인원도 현재 지분과 계약 상한으로 제한한다',async()=>{
  const {computePlan}=await import('../app/assets/parent-capacity.mjs');
  const base=baseOf([holderOf('가',3000,8,{cap:6}),holderOf('나',3000,8),holderOf('다',0,500)]);
  const vm=computePlan(base,{added:[],changes:{},settings:{pace:0}},base.month,base.month);
  assert.equal(vm.main.plan.feasible,false);
  const counts=vm.main.now.filter(h=>h.parent).map(h=>h.billable);
  assert.deepEqual(counts,[6,8,0]);
  assert.equal(counts.reduce((a,b)=>a+b,0)*vm.price,vm.selected.pl.sales);
});

test('이미 확정한 달에 새 지분안이 생기면 PDF에 계획으로 표시한다',async()=>{
  const {computePlan}=await import('../app/assets/parent-capacity.mjs');
  const {reportHtml}=await import('../app/assets/parent-capacity-report.mjs');
  const base=baseOf([holderOf('가',1500,5),holderOf('나',0,10),holderOf('다',0,null)]);
  const doc={added:[],changes:{},settings:{pace:0}};
  const at=()=>computePlan(base,doc,'2027-01','2026-12');
  confirm(doc,'2027-01',at().main);
  assert.match(reportHtml(at()),/2027년 1월 확정/);
  doc.changes['2027-01'].holders={'다':{need:1}};
  const next=at();
  assert.equal(next.main.changed,true);
  assert.match(reportHtml(next),/2027년 1월 계획/);
  assert.doesNotMatch(reportHtml(next),/2027년 1월 확정/);
});

test('확정 뒤 앞 달에 직접 고친 주식은 확정 기록에도 적용되고 명부 합계는 유지된다',async()=>{
  const {computePlan}=await import('../app/assets/parent-capacity.mjs');
  const {setValue,stateAt}=await load();
  const base=baseOf([holderOf('가',1900,7),holderOf('나',1700,6),holderOf('다',0,null)]);
  let doc={added:[],changes:{'2027-05':{holders:{'다':{need:5}}}},settings:{}};
  confirm(doc,'2027-05',computePlan(base,doc,'2027-05','2026-12').main);
  doc=setValue(base,doc,'2027-05',{group:'holders',id:'가',key:'shares',value:1});
  assert.equal(stateAt(base,doc,'2027-05').holders.find(h=>h.id==='가').shares,1);
  const state=stateAt(base,doc,'2027-06');
  assert.equal(state.holders.find(h=>h.id==='가').shares,1);
});

test('퇴사 대비를 고르면 1명 줄어도 모자라지 않아야 지금 지분으로 충분하다고 본다',async()=>{
  const {computePlan}=await import('../app/assets/parent-capacity.mjs');
  const base=baseOf([holderOf('가',2000,8),holderOf('나',2000,8)]);
  const at=margin=>computePlan(base,{added:[],changes:{},settings:{margin}},'2026-12','2026-12').main;
  assert.equal(at(0).changed,false);
  assert.equal(at(2).changed,true);
});

test('보고서는 회사가 많으면 쪽을 나누고 쪽 번호를 맞춘다',async()=>{
  const {computePlan}=await import('../app/assets/parent-capacity.mjs');
  const {reportHtml}=await import('../app/assets/parent-capacity-report.mjs');
  const base=baseOf(Array.from({length:30},(_,i)=>holderOf('회사'+i,200,1)));
  const html=reportHtml(computePlan(base,{added:[],changes:{},settings:{margin:0}},'2026-12','2026-12'));
  const pages=[...html.matchAll(/<b>(\d+) \/ (\d+)<\/b>/g)].map(m=>[+m[1],+m[2]]);
  assert.ok(pages.length>=4);
  assert.deepEqual(pages,pages.map((_,i)=>[i+1,pages.length]));
});

test('불러온 파일의 설정은 아는 항목과 숫자만 남긴다',async()=>{
  const {readDoc}=await import('../app/assets/parent-capacity.mjs');
  const doc=readDoc(JSON.stringify({added:[],changes:{},settings:{capital:'"><img src=x onerror=alert(1)>',mode:'<b>',margin:'2',hourly:'',grant:'yes',extra:1,ceiling:-3}}));
  assert.deepEqual(doc.settings,{margin:2,hourly:'',grant:false});
  assert.equal(readDoc(JSON.stringify({added:[],changes:{},settings:{capital:'min'}})).settings.capital,'min');
});

test('인증 중증 인원은 끝수를 올리고, 부담금 구간 인원은 끝수를 버린다',async()=>{
  const {certification,levy}=await load();
  assert.equal(certification({severe:4,others:26}).heavyNeed,5);
  assert.equal(certification({severe:4,others:26}).heavyRatio,false);
  assert.equal(certification({severe:16,others:89}).heavyNeed,16);
  // 의무 11명의 1/2은 5.5명이 아니라 5명이다.
  assert.equal(levy({staff:334,employed:5,base:1000,rate:3.3,minimumMonthly:2000}),6*1060);
});

test('필요 산정 인원은 차례로 찾은 값과 같다',async()=>{
  const {requiredCredit,allocate}=await load();
  let seed=11;
  const random=n=>(seed=(seed*48271)%2147483647)%n;
  for(let round=0;round<300;round++){
    const holders=[person('p',1+random(5000),random(15))];
    for(let i=0;i<1+random(5);i++)holders.push(parent('c'+i,random(2500),random(5)?random(12):null,{limit:random(3)?null:5+random(60)}));
    const options={total:100000,mode:random(2)?'keep':'min',personMin:random(20),ceiling:random(2)*20};
    let linear=null;
    for(let credit=1;credit<=2000&&linear===null;credit++)if(!allocate(holders,{...options,credit}).shareReasons.length)linear=credit;
    assert.equal(requiredCredit(holders,options),linear,'round '+round);
  }
});

test('잔여 인수자는 선택한 달부터 이어지고 재조회 후에도 다른 개인의 최소 주식을 지킨다', async()=>{
  const {computePlan,readDoc}=await import('../app/assets/parent-capacity.mjs');
  const base=baseOf([holderOf('가',1000,5),person('소액',300,1)]);
  const doc=readDoc(JSON.stringify({added:[],settings:{capital:100000000,margin:0},
    changes:{'2027-01':{common:{taker:'p'}}}}),base.holders);
  for(const credit of [41,43,45]){
    base.common.credit=credit;
    const at=month=>computePlan(base,doc,month,'2026-12').main;
    assert.equal(at('2026-12').options.taker,undefined);
    const next=at('2027-02');
    assert.equal(next.plan.rows.find(r=>r.id==='소액').planned,1000);
    assert.equal(next.plan.rows.reduce((n,r)=>n+r.planned,0),100000);
  }
});

test('후보 회사가 월간 자료에 법인 표기만 다르게 등재되면 중복을 표시한다', async()=>{
  const {computePlan}=await import('../app/assets/parent-capacity.mjs');
  const base=baseOf([holderOf('주식회사 가상 회사',1400,3)]);
  const doc={added:[{...holderOf('후보',0,2),name:'가상회사㈜'}],settings:{},changes:{}};
  const run=()=>computePlan(base,doc,'2027-01','2026-12');
  assert.equal(run().duplicates.length,1);
  assert.match(run().warnings.map(w=>w.text).join(' '),/중복/);
  doc.added[0].need=0;
  assert.equal(run().duplicates.length,0);
});

test('목표 지분은 월별로 이어지고 자동 복귀, 상한 및 1주 올림을 지킨다', async()=>{
  const {computePlan,readDoc}=await import('../app/assets/parent-capacity.mjs');
  const base=baseOf([holderOf('가',1750,8)]);
  base.common.credit=43;
  const changes={'2027-01':{holders:{가:{targetPct:19.6}}},'2027-03':{holders:{가:{targetPct:null}}}};
  const doc=readDoc(JSON.stringify({added:[],settings:{margin:0},changes}),base.holders);
  const row=m=>computePlan(base,doc,m,'2026-12').main.plan.rows[1];
  assert.equal(row('2027-02').planned,19600);
  assert.equal(row('2027-02').counted,8);
  assert.equal(row('2027-03').planned,18605);
  assert.equal(row('2026-12').targetPct,undefined);
  const {allocate}=await load();
  const plan=t=>allocate([person('p',8250),parent('가',1750,8,{targetPct:t})],{total:10001,credit:43,ceiling:20});
  assert.equal(plan(18.605).rows[1].planned,1861);
  assert.equal(plan(21).feasible,false);
  assert.equal(plan(0).feasible,false);
  changes['2027-01'].holders.가.targetPct=101;
  assert.throws(()=>readDoc(JSON.stringify({added:[],changes})));
});

test('대표 보고와 엑셀은 같은 주식 수로 계산하고 미확정 원본을 변경하지 않는다',async()=>{
  const {computePlan}=await import('../app/assets/parent-capacity.mjs');
  const {executiveReport,workbook}=await import('../app/assets/parent-capacity-export.mjs');
  const base=baseOf([holderOf('=1+1<가>',1750,8,{targetPct:19.6})]);
  base.common.credit=43;
  const doc={added:[],settings:{margin:0},changes:{}};
  const vm=computePlan(base,doc,'2027-01','2026-12');
  const before=JSON.stringify(doc);
  const html=executiveReport(vm);
  assert.match(html,/미확정/);
  assert.match(html,/17,850,000/);
  assert.match(html,/&lt;가&gt;/);
  const zip=await require('../app/assets/vendor/jszip-3.10.1.min.js').loadAsync(await workbook(vm));
  const xml=await zip.file('xl/worksheets/sheet1.xml').async('string');
  assert.match(xml,/<t>=1\+1&lt;가&gt;<\/t>/);
  assert.match(xml,/<v>17850000<\/v>/);
  assert.match(xml,/<f>SUM\(H5:H6\)<\/f>/);
  assert.equal(JSON.stringify(doc),before);
  assert.throws(()=>executiveReport({...vm,broken:true}));
  await assert.rejects(workbook({...vm,duplicates:[{}]}));
});

test('직원관리 경고는 45명 유지와 43명 배분을 구분하고 저장안을 건드리지 않는다',async()=>{
  const {reserveStatus,fromMonthly,computePlan}=await import('../app/assets/parent-capacity.mjs');
  const base=fromMonthly({year:2026,month:12,severe:20,mildM:2,mildF:0,base:1000,rate:70},
    [{name:'가상사',share:17.5,enabled:true,cap:8}],()=>({appliedHeadcount:8}));
  const doc={added:[],...base.preset},before=JSON.stringify(doc);
  const vm=computePlan(base,doc,'2027-01','2026-12');
  assert.equal(vm.main.credit,43);
  assert.equal(vm.main.design,43);
  const check=(credit,unchecked=0)=>reserveStatus({credit,unchecked,asOf:'2026-12-28'},vm);
  for(const [n,tone] of [[46,'good'],[45,'good'],[44,'watch'],[43,'urgent'],[42,'danger'],[41,'danger'],[0,'danger']])
    assert.equal(check(n).tone,tone);
  assert.match(check(41).detail,/가상사 −1명/);
  assert.doesNotMatch(check(43).note,/목표 미달/);
  assert.equal(check(45,1).tone,'watch');
  assert.equal(check(-1).tone,'unknown');
  assert.equal(reserveStatus(null,vm).tone,'unknown');
  assert.equal(JSON.stringify(doc),before);
});

test('합산 보유분은 다음 달 기초 명부와 일치할 때만 분리하고 개인 고정과 잔여 지정은 해당 월에만 적용한다',async()=>{
  const {stateAt,setValue}=await load();
  const {computePlan,readDoc}=await import('../app/assets/parent-capacity.mjs');
  const base=baseOf([holderOf('가',1800,8)]);
  base.holders[0].id='persons';
  const jan={holders:{persons:{shares:7700,name:'갑'},b:{shares:500,name:'을'}}};
  let doc={added:[person('b',0,5)],changes:{'2027-01':jan},settings:{}};
  const dec='2026-12', owners=d=>stateAt(base,d,dec).holders.filter(h=>!h.parent);
  assert.deepEqual(owners(doc).map(h=>h.shares),[7700,500]);
  const mismatch=structuredClone(doc);
  mismatch.changes['2027-01'].holders.b.shares++;
  assert.deepEqual(owners(mismatch).map(h=>h.shares),[8200,0]);
  const before=stateAt(base,doc,'2027-01');
  doc=setValue(base,doc,dec,{group:'holders',id:'b',key:'fixedPct',value:1});
  doc=setValue(base,doc,dec,{group:'common',key:'monthTaker',value:'persons'});
  doc=readDoc(JSON.stringify(doc),base.holders);
  assert.equal(stateAt(base,doc,dec).common.taker,'persons');
  assert.equal(owners(doc)[1].fixedPct,1);
  const plan=computePlan(base,doc,dec,dec).main.plan;
  assert.equal(planned(plan).b,plan.total/100);
  assert.equal(plan.rows.reduce((n,r)=>n+r.planned,0),plan.total);
  assert.deepEqual(stateAt(base,doc,'2027-01'),before);
  assert.deepEqual(doc.changes['2027-01'],jan);
  assert.equal(base.holders[0].shares,8200);
});

test('개인 지분 전원 고정 시 한 인원에서만 배정 가능한 경우와 잔여 불일치를 구분한다',async()=>{
  const {requiredCredit,allocate}=await load();
  const holders=[{...person('갑',8500),fixedPct:80},parent('가',1500,8)];
  const options={total:100000,mode:'min',ceiling:20};
  assert.deepEqual([39,40,41].map(credit=>allocate(holders,{...options,credit}).feasible),[false,true,false]);
  assert.equal(requiredCredit(holders,options),40);
  assert.equal(requiredCredit(holders,options,39),null);
  holders[0].fixedPct=80.1;
  assert.equal(requiredCredit(holders,options),null);
});
