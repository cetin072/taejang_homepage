const test=require('node:test');
const assert=require('node:assert/strict');

// 가상의 회사와 지분만 쓴다. 실제 주주명부는 저장소에 두지 않는다.
const load=()=>import('../app/assets/parent-capacity-core.mjs');
const person=(shares,keep=11)=>({name:'개인',parent:false,shares,keep});
const parent=(name,shares,need,more={})=>({name,parent:true,shares,need,cap:null,limit:null,from:'',...more});
const register=()=>[person(4000),parent('가',2000,8),parent('나',2000,8),parent('다',2000,8)];

test('산정 인원과 지분으로 버림 산입하고 계약 상한과 증감 기준을 알려 준다',async()=>{
  const {creditOf,current}=await load();
  assert.equal(creditOf({severe:20,mildM:3,mildF:1}),42);
  const rows=current([person(4000),parent('가',1900,6,{cap:6}),parent('나',1750,7),parent('다',2350,9)],41);
  assert.deepEqual(rows.map(r=>r.counted),[0,7,7,9]);
  assert.equal(rows[1].applied,6);
  assert.deepEqual([rows[2].keepAt,rows[2].nextAt],[40,46]);
});

test('50% 초과 지배사업주는 다른 모회사 몫을 뺀 나머지를 가진다',async()=>{
  const {countedOf}=await load();
  assert.deepEqual(countedOf(30,[6000,2000,2000],10000,[true,true,false]),[24,6,0]);
});

test('신규 모회사는 현재 지분 유지안과 최소 지분안으로 배분하고 남는 몫은 개인에게 둔다',async()=>{
  const {allocate}=await load();
  const holders=[...register(),parent('신규',0,2)];
  const keep=allocate(holders,{credit:40,total:100000,mode:'keep'});
  assert.equal(keep.feasible,true);
  assert.deepEqual(keep.rows.map(r=>r.planned),[35000,20000,20000,20000,5000]);
  assert.deepEqual(keep.rows.map(r=>r.applied),[0,8,8,8,2]);
  assert.equal(keep.issue,90000);
  assert.equal(keep.transfer,0);
  const min=allocate([...holders.slice(0,1),parent('가',2000,4),...holders.slice(2)],{credit:40,total:10000,mode:'min'});
  assert.equal(min.rows[1].planned,1000);
  assert.equal(min.transfer,1000);
});

test('개인 최소 지분을 넘기면 채용으로 늘려야 할 산정 인원을 구한다',async()=>{
  const {allocate,requiredCredit}=await load();
  const holders=[...register(),parent('라',0,8),parent('마',0,8)];
  const options={total:100000,mode:'min',personMin:11};
  assert.equal(allocate(holders,{...options,credit:40}).feasible,false);
  const required=requiredCredit(holders,options);
  assert.equal(allocate(holders,{...options,credit:required}).feasible,true);
  assert.equal(allocate(holders,{...options,credit:required-1}).feasible,false);
  assert.equal(requiredCredit([person(4000),parent('가',0,5,{limit:5}),parent('나',0,5,{limit:5})],options),100);
});

test('양수도 없는 최소 자본금은 기존 주식을 줄이지 않는다',async()=>{
  const {allocate,minimumTotal}=await load();
  const holders=[...register(),parent('신규',0,2)];
  const options={credit:40,mode:'keep'};
  const total=minimumTotal(holders,options);
  const plan=allocate(holders,{...options,total});
  assert.equal(total,11500);
  assert.equal(plan.transfer,0);
  assert.ok(allocate(holders,{...options,total:11400}).transfer>0);
});

test('산정 인원별로 지금 지분·계획 지분의 산입과 필요한 최소 지분을 비교한다',async()=>{
  const {allocate,scenarios}=await load();
  const holders=[...register(),parent('신규',0,2)];
  const plan=allocate(holders,{credit:43,total:100000,mode:'keep'});
  const [a,b]=scenarios(holders,plan,[43,50]);
  assert.deepEqual(a.rows.map(r=>r.now),[0,8,8,8,0]);
  assert.deepEqual(b.rows.map(r=>r.now),[0,10,10,10,0]);
  assert.deepEqual([a.rows[4].planned,b.rows[4].planned],[2,2]);
  assert.deepEqual([a.rows[4].needPct,b.rows[4].needPct],[4.652,4]);
});

test('1호 한도를 넘는 첫 적용월에서 준비 기간을 역산한다',async()=>{
  const {secondSite,addMonths}=await load();
  assert.equal(addMonths('2027-03',-6),'2026-09');
  const holders=[...register(),parent('라',0,8,{from:'2027-09'})];
  const options={total:100000,mode:'min',personMin:11};
  const result=secondSite(holders,options,{capacity:40,month:'2026-12'});
  assert.deepEqual(result.steps.map(s=>[s.month,s.demand,s.over]),[['2026-12',24,false],['2027-09',32,false]]);
  const tight=secondSite(holders,options,{capacity:30,month:'2026-12'});
  assert.equal(tight.over,'2027-09');
  assert.equal(tight.start,'2027-03');
});

test('월 자료는 모회사 지분과 적용 인원으로 바꾸고 개인 지분은 합산한다',async()=>{
  const {fromMonthly}=await import('../app/assets/parent-capacity.mjs');
  const input=fromMonthly({year:2026,month:12,severe:20,mildF:0,mildM:2,base:1000,rate:100},
    [{name:'가',share:19,cap:6,enabled:true},{name:'나',share:17.5,cap:7,enabled:false}],()=>({appliedHeadcount:6}));
  assert.equal(input.month,'2026-12');
  assert.deepEqual(input.holders.map(h=>[h.shares,h.need]),[[6350,undefined],[1900,6],[1750,0]]);
});
