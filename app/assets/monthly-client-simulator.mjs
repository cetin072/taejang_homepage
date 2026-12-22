import {printErpPdf} from './erp-pdf.mjs';
// Planning only. Monetary values are KRW and ownership is allocated in basis points.
const sign=n=>(n>0?'+':'')+won(n);
const fixedItems=[['rent','임차료'],['maintenance','관리비'],['telecom','통신비'],['cctv','CCTV'],['security','세콤·경비'],['misc','기타 고정비']];
const sum = xs => xs.reduce((a,b)=>a+b,0);
const won = n => Math.round(n).toLocaleString('ko-KR')+'원';
const bp = n => Math.round(n*100);
const pct = n => (n/100).toFixed(2)+'%';
const count = (total,share) => Math.floor(total*share/10000);
const tax = income => Math.round(Math.max(0,income)*.11 + Math.max(0,income-200000000)*.11);

export function worker(x) {
  const weekly=x.hours*x.days;
  const holiday=weekly>=15?weekly/5:0;
  const factor=weekly>=15?6:5;
  const paid=weekly===40?209:weekly*factor*365/420;
  const wage=weekly===40?209*x.wage:Math.ceil(weekly*factor*365*x.wage/420);
  const health=Math.round(wage*x.health/100);
  const premiums=[Math.round(Math.floor(wage/1000)*10*x.pension),health,
    Math.round(health*x.care/100),Math.round(wage*x.employment/100),Math.round(wage*x.accident/100)];
  const retirement=weekly>=15?Math.round(wage/12):0;
  const cost=wage+sum(premiums)+retirement+x.welfare+x.material+x.reserve;
  const grants=types.map((_,i)=>Math.min(x['rate'+i],Math.floor(wage*.6)));
  return {weekly,holiday,paid,wage,premiums,retirement,cost,grants};
}
const types=['중증 남성','중증 여성','경증 남성','경증 여성'];
function grantBudget(groups,others,rate){
  const staff=others+sum(groups.map(g=>g.count));
  const threshold=Math.ceil(staff*Math.round(rate*1000)/100000);
  let remaining=threshold,amount=0,paid=0,excluded=0;
  const parts=groups.map(g=>{
    const available=Math.max(0,g.count-g.skip);
    const offset=Math.min(available,remaining);
    remaining-=offset;
    const people=available-offset;
    const value=people*g.unit.grants[g.type];
    paid+=people;amount+=value;excluded+=Math.min(g.count,g.skip);
    return {people,value};
  });
  return {staff,threshold,amount,paid,excluded,parts};
}
export function cohort(type,n,days,hours,skip,x){
  const unit=worker({...x,hours,days});
  const count=type>=2&&hours*days*365/84<60?0:n;
  return {type,n,count,skip,unit};
}
export function operating(x,groups){
  const total=f=>sum(groups.map(g=>g.n*f(g.unit)));
  const pay=total(u=>u.wage),insurance=total(u=>sum(u.premiums)),retire=total(u=>u.retirement);
  const ops=total(()=>x.welfare+x.material+x.reserve);
  const cost=pay+insurance+retire+ops+x.baseFixed+x.extraLabor;
  const budget=grantBudget(groups,x.others,x.duty);
  return {pay,insurance,retire,ops,cost,budget,profit:x.baseline+budget.amount-cost};
}
export function creditOf(groups,round){
  let twice=0,once=0,male=0,female=0;
  for(const g of groups){
    if(g.type<2){
      if(g.unit.weekly*365>=60*84)twice+=g.count;
      else once+=g.count;
    }else if(g.type===2)male+=g.count;
    else female+=g.count;
  }
  const total=twice*2+once+female+round(male/2);
  return {total,twice,once,male,female};
}
function comparePlan(x,n,unit){
 const nums=types.map((_,i)=>x['mix'+i]);
 const extra=n-sum(nums);
 if(extra<0)return null;
 nums[x.fill]+=extra;
 const short=x.hours*x.days*365/84<60;
 const more=[2,3,0,1].map(i=>({type:i,count:short&&i>=2?0:nums[i],skip:x['skip'+i],unit}));
 const all=[...x.groups,...more];
 const delta=creditOf(all,x.round).total-x.credit;
 const budget=grantBudget(all,x.others,x.duty);
 const eligible=sum(budget.parts.slice(x.groups.length).map(p=>p.people));
 return {nums,delta,eligible,grant:budget.amount-x.base.budget.amount,budget};
}
export function compare(x,targets,unit=worker(x)) {
  const budget=10000-bp(x.keep);
  const cap=bp(x.ceiling);
  function model(n,limit,manual) {
    const plan=comparePlan(x,n,unit);
    if(!plan)return null;
    const total=x.credit+plan.delta;
    if(!total)return null;
    const maxShares=Math.floor(x.capital/1000*limit/10000);
    const maxUnits=Math.floor(maxShares*10000/(x.capital/1000));
    const shares=manual||targets.map(t=>Math.ceil(Math.min(t,count(total,maxUnits))*10000/total));
    const used=sum(shares);
    if(used>budget)return null;
    const stock=x.capital/1000;
    if(sum([...shares,bp(x.ceo),bp(x.director),bp(x.other)].map(v=>Math.ceil(stock*v/10000)))>stock)return null;
    const applied=shares.map((s,i)=>Math.min(targets[i],count(total,s)));
    const gaps=targets.map((t,i)=>t-applied[i]);
    const billed=sum(applied);
    const sales=billed*x.price;
    const increase=sales-x.baseline;
    const {eligible,grant,nums,delta}=plan;
    const expense=n*unit.cost+x.overhead;
    const profit=increase+grant-expense;
    const annual=profit*12;
    const after=annual-(tax(x.income+annual)-tax(x.income));
    return {budget:plan.budget,n,nums,delta,total,shares,used,free:budget-used,applied,gaps,billed,sales,increase,eligible,grant,expense,profit,after};
  }
  let limited=null,partial=null,full=null;
  // Serve existing contracts first. For new companies offer up to the cap,
  // then compare feasible whole hiring counts under this allocation rule.
  for(let n=0;n<=200;n++){
    const candidate=model(n,cap);
    if(candidate&&!candidate.gaps.slice(0,x.existingCount??4).some(Boolean)){
      if(!partial||partial.profit<candidate.profit)partial=candidate;
      if(!limited&&!candidate.gaps.some(Boolean))limited=candidate;
    }
    if(!full && targets.every(t=>t<=x.credit+n*2))full=model(n,10000);
    if(limited&&full)break;
  }
  return [limited,partial,full,model(x.hires,10000,targets.map((_,i)=>bp(x['share'+i])))];
}

export function obligation(staff,added,direct,duty){
  const required=n=>n<50?0:Math.floor(n*duty/100+1e-9);
  const before=required(staff),after=required(staff+added);
  return {before,after,need:Math.max(0,after-direct)};
}

function suffix(i){
  let letters='';
  for(let n=i+1;n>0;n=Math.floor((n-1)/26))letters=String.fromCharCode(65+(n-1)%26)+letters;
  return '신규 '+letters+'사';
}
function formatAmount(input){
  const raw=input.value;
  if(!/^[0-9,]*$/.test(raw))return;
  const before=raw.slice(0,input.selectionStart).replaceAll(',','').length;
  const digits=raw.replaceAll(',','');
  if(!digits||digits.length>15)return;
  const formatted=Number(digits).toLocaleString('ko-KR');
  let pos=0,left=before;
  while(pos<formatted.length&&left>0)if(formatted[pos++]!==',')left--;
  input.value=formatted;
  input.setSelectionRange(pos,pos);
}
// The monthly form stores one severe total. Use the reviewed split only for its matching month and counts.
export function initialStaffGroups({year,month,severe,mildM,mildF}){
  if(+year===2026 && +month===12 && severe===20 && mildM===2 && mildF===0){
    const femaleSevere=5;
    return {asOf:'2026. 12. 17.',rows:[[2,mildM],[0,severe-femaleSevere],[1,femaleSevere],[3,mildF]]};
  }
  const rows=[[2,mildM],[0,severe]];
  if(mildF)rows.push([3,mildF]);
  return {asOf:null,rows};
}

export function mountSimulator(root,common,companies,allowed){
  const sourceMonth=common.year+'년 '+common.month+'월';
  const period=common.year+'-'+String(common.month).padStart(2,'0');
  const sourceYear=Number(common.year);
  const {projectCompany,esc}=window.MonthlyClientDocumentCore;
  const base=companies.map(c=>projectCompany(common,c));
  const active=base.map((b,i)=>companies[i].enabled?b.appliedHeadcount:0);
  const existing=companies.map(c=>esc(c.name));
  const existingLabel='기존 '+existing.length+'개사';
  const amountIds=new Set(['capital','rate0','rate1','rate2','rate3','baseline','price','overhead','income','welfare','material','reserve','extraLabor',...fixedItems.map(a=>a[0])]);
  const fields=rows=>rows.map(([id,label,value,max=100000000,step=1,min=0])=>{
    const amount=amountIds.has(id);
    const attrs=amount?'type="text" inputmode="numeric" data-money data-max="'+max+'" data-min="'+min+'" maxlength="19"':
      'type="number" min="'+min+'" max="'+max+'" step="'+step+'"';
    return `<label class="mcd-field"><span>${label}</span><input ${attrs} name="${id}" value="${amount?value.toLocaleString('ko-KR'):value}" autocomplete="off" ${value===''?'':'required'}></label>`;
  }).join('');
  const group=(title,rows)=>`<details><summary>${title}</summary><div class="ps-grid">${fields(rows)}</div></details>`;
  const rate=(id,label,value)=>[id,label+' (%)',value,100,.001];
  const head=(id,label,value)=>[id,label,value,10000];
  const official={2026:10320,2027:10700};
  const current=Number(new Intl.DateTimeFormat('en',{year:'numeric',timeZone:'Asia/Seoul'}).format(new Date()));
  const initial=Math.max(2027,current,sourceYear);
  const years=Array.from({length:initial-2026+3},(_,i)=>2026+i);
  const cache={};
  const getRate=y=>official[y]||cache[y]||0;
  const box=document.createElement('div');
  box.innerHTML=`

    <div class="jump">
      <button type="button" data-jump="current">기존 현황</button><button type="button" data-jump="candidates">모회사</button>
      <button type="button" data-jump="costs">채용·지분</button><button type="button" data-jump="compare">계획 비교</button>
      <button type="button" data-jump="profit">손익</button>
    </div>
    <header class="mcd-header" id="current">
      <div class="ps-bar"><h2>모회사 고용·손익 시뮬레이터</h2>
            <label>적용 연도　<select id="year">${years.map(y=>`<option value="${y}" ${y===initial?'selected':''}>${y}년</option>`).join('')}</select></label>
      <div id="future" hidden><p>미등록 연도는 이전 시급을 적용하지 않습니다. <a href="https://www.minimumwage.go.kr/minWage/policy/decisionMain.do" target="_blank" rel="noopener noreferrer">최저임금위원회 고시 확인</a> 후 해당 연도 시급을 한 번 등록하세요. 보험료율은 별도 확인하세요.</p>
      <label>연도별 고시 시급 (원) <input type="number" id="newRate" min="1" max="1000000" style="max-width:125px"></label> <button class="button" type="button" id="applyRate">등록</button><p id="saved" role="status"></p></div>
</div>
      <p>${sourceMonth} 용역 입력 기준 · 부가세 제외 · <b id="yearHint"></b></p>
      <div class="ps-bar ps-output">
        <small>선택한 계획만 출력합니다. 월 자료 변경이나 메뉴 이탈 시 계산값이 초기화됩니다.</small>
        <div><button type="button" data-output="pdf">PDF 저장</button> <button type="button" data-output="print" class="button">인쇄</button></div>
      </div>
      <p class="ps-feedback" role="status"></p>
    </header>
    <section class="mcd-panel">
      <div class="ps-bar"><h3><i>01</i> ${existingLabel} 현황</h3><small>${sourceMonth} · 자동 계산</small></div>
      <div id="now" aria-live="polite"></div>
      <details id="employees"><summary>기존 직원과 산입 근거 <b id="empBadge"></b></summary>
        <div id="creditMath" class="live"></div>
        <p>입사 순서대로 같은 근무조건을 묶어 입력하세요. 같은 날 입사했다면 경증, 남성, 저임금 순으로 배치합니다. 지급 제외는 장려금에만 적용합니다.</p>
        <div id="cohorts"></div><button class="button" type="button" id="addGroup">＋ 근무조건 추가</button>
        <div class="ps-grid">${fields([head('others','그 외 상시근로자 (명)',0),['extraLabor','그 외 인력 월 총인건비 (원)',0,100000000000]])}</div>
        <p>그 외 인건비는 보험·퇴직 비용 포함액입니다. 태장 소속이 아닌 지원 인력은 제외하세요.</p>
        <label>경증 남성 합산 기준　<select id="rounding"><option value="floor">기존 ERP · 절반 계산 후 소수점 버림</option><option value="ceil">비교용 · 절반 계산 후 소수점 올림</option></select></label>
        <p>중증은 월평균 소정 60시간 이상 2명분, 미만 1명분으로 가정합니다. 경증은 60시간 이상만 포함하고 남성은 전체를 합친 뒤 절반으로 계산합니다. 실제 월별 인정 인원은 공단 자료로 확인하세요.</p>
      </details>
      <details id="fixed"><summary>월 고정비 <b id="fixedBadge"></b></summary>
        <div class="ps-grid three">${fields(fixedItems.map(([key,label])=>[key,label+' (원)',0,100000000000]))}</div>
        <p>관리비에 포함된 항목은 별도로 입력하지 마세요. 기존과 변경 후에 같은 금액을 한 번씩 반영합니다.</p>
        ${fields([['overhead','변경 후에만 추가되는 고정비 (월)',0,100000000000]])}
        <div class="live" id="fixedSum"></div>
      </details>
      <details id="shared"><summary>공통 설정 <b>단가 · 보험 · 장려금</b></summary>
        <p>같은 연도에 기존 직원과 신규 직원이 함께 사용하는 기준입니다. 연도를 바꾸면 시급과 기본 요율이 갱신됩니다.</p>
        <div class="ps-grid three">${fields([['price','계획 1인 월 용역비 (원)',base[0].unitPrice],rate('duty','민간 의무고용률',3.3),['welfare','1인 월 복리후생비',60000],['material','1인 월 재료·교육비',50000],['reserve','1인 월 예비비',47500]])}</div>
        <p>현재 월매출은 기존 계약 인원 × 기존 단가로 유지합니다. 계획 단가를 변경하면 변경안 전체에 반영됩니다.</p>
              ${group('사업주 보험료율 · 예산 가정',[rate('pension','국민연금',5),rate('health','건강보험',3.595),rate('care','건강보험료 대비 장기요양',13.9),rate('employment','고용보험',1.15),rate('accident','산재보험 추정',1)])}
      <details><summary>장려금 단가와 미지급 인원 조정</summary>
      <p>기준인원 증가는 자동 반영합니다. 그 외 지급 제외 사유만 입력하세요. 해당 유형의 채용 수까지만 차감하며 단가 0은 전원 미수령입니다. 실제 지급 여부는 공단 확인이 필요합니다.</p>
      ${types.map((t,i)=>`<div class="ps-grid">${fields([['rate'+i,t+' 단가 (원)',[700000,900000,350000,500000][i]],['skip'+i,t+' 미지급 (명)',0,200]])}</div>`).join('')}</details>
      ${group('연간 세금 추정 조건',[['income','기존 연 과세표준 (원)',0,20000000000]])}

      </details>
      <details><summary>기존 월 손익 상세 <b>현재와 계획 연도</b></summary><div id="detailNow"></div></details>
    </section>
    <section class="mcd-panel" id="candidates">
      <div class="ps-bar"><h3><i>02</i> 모회사별 산입 목표</h3><button type="button" class="button ps-add">＋ 신규 회사</button></div>
      <details><summary>${existingLabel} 목표 수정 <b id="targetBadge"></b></summary>
              ${existing.map((name,i)=>`<div class="ps-existing"><div><b>${name}</b><p>현재 ${active[i]}명 · 지분 ${companies[i].share}%</p><span class="live" id="fee${i}"></span></div>${fields([head('target'+i,name+' 목표 (명)',active[i])])}</div>`).join('')}
      <div class="accent" id="fees"></div></details>

      <p>상시근로자 수와 직접 고용 산입인원으로 목표를 계산합니다. 목표를 바꾸려면 회사별 ‘목표·합산 인원 조정’을 여세요.</p><div class="ps-bar sub"><strong class="ps-total"></strong><small id="planHint"></small></div>
      <div class="ps-list"></div>
      <div class="ps-bar"><button type="button" class="ps-undo" hidden>마지막 삭제 취소</button><button type="button" class="ps-more" hidden>＋ 회사 더 추가</button></div>
    </section>
    <section class="mcd-panel" id="costs">
      <h3><i>03</i> 채용과 지분</h3>
      <div class="ps-grid three">${fields([['hours','신규 직원 하루 근무시간',3,8,.5,.5],['days','주 근무일',5,5,1,1]])}
      <label class="mcd-field"><span>부족분 채용 유형</span><select id="fill">${types.map((t,i)=>`<option value="${i}">${t}</option>`).join('')}</select></label></div>
      <div id="payPreview" class="live"></div>
      <details><summary>유형별 필수 채용 인원 <b id="mixinfo"></b></summary>
        <p>반드시 채용할 인원만 입력하세요. 자동안은 부족한 인원을 위 유형으로 채웁니다.</p>
              <div class="ps-grid">${fields(types.map((t,i)=>['mix'+i,t+' (명)',0,200]))}</div>
      
      </details>
      <details><summary>신규 직원 1인당 월 비용 <b id="unitBadge"></b></summary><div class="ps-unit"></div></details>
      <details><summary>개인 지분과 기업별 상한 <b id="budget"></b></summary>      <div class="ps-grid">${fields([['ceo','대표이사 (%)',10,100,.01],['director','등기이사 (%)',1,100,.01],['other','기타 주주 (%)',0,100,.01],['ceiling','기업별 지분 상한 (%)',20,100,.01]])}</div>

      <label>신주 배정 가정　<select id="priority"><option value="new">신규 모회사 우선</option><option value="old">기존 주주 우선</option></select></label>
      <p>기존 개인 지분은 합산해 표시합니다. 주당 1,000원, 전액 현금 납입 가정입니다. 구주 매입 대금은 매도자에게 지급됩니다.</p></details>
      <div class="capital">${fields([['capital','참여 후 자본금 (원)',10000000,100000000000,1,10000000]])}
      <button type="button" data-cap="10000000">현재 1,000만</button><button type="button" data-cap="100000000">증자 1억</button></div>
      <div id="quickCash" class="live"></div>
    </section>
    <p class="ps-error" role="alert"></p>
    <div id="compare"><h3><i>04</i> 채용안 비교</h3><p>금액은 같은 연도에 ${existingLabel}를 유지할 때와 비교한 월 세전이익 증감입니다.</p></div>
    <div class="ps-options"></div>
    <details class="mcd-panel ps-manual"><summary>직접 설정 · 추가 채용과 회사별 지분</summary>
      <p>자동 배정을 직접 변경할 때만 사용합니다. 총 채용 수에는 유형별 필수 인원이 포함됩니다.</p><div class="ps-grid">${fields([['hires','추가 채용 총인원 (명)',0,200],...existing.map((name,i)=>['share'+i,name+' (%)',0,100,.01])])}</div>
    </details>
    <div class="ps-result" aria-live="polite"></div>
    <details class="mcd-panel"><summary>계산 가정과 확인할 사항</summary>
    <p>신규 목표는 (상시인원 + 태장 합산 인원) × 의무고용률에서 소수점을 버리고 직접 고용 산입을 뺍니다. 합산 인원은 지분 변경 시 다시 확인하세요. 기존사는 입력한 계약 목표를 기준으로 합니다.</p>
    <p>자동 계산 시 지분을 0.01%씩 올림해 필요한 최소치만 배정합니다. 미배정 지분은 별도 협의가 필요합니다. 상한 내 수익안은 기존 목표를 유지하고 신규사별 상한까지 적용 가능한 조합 중 추가 채용 0~200명을 비교합니다. 일부 회사만 우선 배정하려면 직접 설정을 사용하세요.</p>
    <p>임금 기초일수 월 16일 이상, 주 15시간 이상 개근과 1년 이상 근속을 가정해 주휴와 퇴직급여 예산을 반영합니다. 실제 월별 근무일수와 지급요건은 별도 확인하세요. 주 40시간은 월 209시간, 그 외에는 주휴 포함 주당 시간 × 365 ÷ 84를 적용해 마지막에 원 단위로 올립니다. 보험은 전원 가입 추정치입니다. 장려금은 월 임금의 60%와 단가 중 낮은 금액을 적용합니다. 신규 직원은 같은 날 입사한다고 가정합니다.</p>
    <p>세후는 12개월 유지와 일반법인 과표 2억 원까지 11%, 초과분 22%를 가정한 증분입니다. 세액감면은 제외합니다. 산입·장려금·지분은 계약 전 공단과 검토하세요.</p></details>`;
  root.replaceChildren(box);
  const find=s=>box.querySelector(s);

  let latestReport=null;
  const outputButtons=[...box.querySelectorAll('[data-output]')];
  const feedback=find('.ps-feedback');
  function openReport(mode){
    if(!latestReport||!allowed()||!root.isConnected)return;
    feedback.textContent='';
    showReport(root,latestReport,mode,allowed,feedback);
  }
  outputButtons.forEach(button=>button.onclick=()=>openReport(button.dataset.output));
  box.querySelectorAll('[data-jump]').forEach(btn=>btn.onclick=()=>{
    (find('#'+btn.dataset.jump)||find('.ps-error')).scrollIntoView({block:'start'});
  });
  const output=find('.ps-result'),options=find('.ps-options'),unit=find('.ps-unit');
  const titles=['상한 내 전원 충족','상한 내 수익 비교','상한 해제 전원 충족','직접 설정'];
  const lines=rows=>rows.map(([k,v])=>`<div class="ps-line"><span>${k}</span><strong>${won(v)}</strong></div>`).join('');
  let selected=0;
  const list=find('.ps-list'), manual=find('.ps-manual .ps-grid');
  const rows=[];
  let nextId=0,removed;
  function addCompany(){
    const id=nextId++,fallback=suffix(id);
    const card=document.createElement('article');
    card.className='ps-company';
    card.innerHTML=`<div class="ps-bar"><label class="mcd-field"><span>회사명</span><input type="text" maxlength="60" autocomplete="off" placeholder="${fallback}" aria-label="${fallback} 회사명"></label>
      <button type="button" aria-label="${fallback} 삭제">삭제</button></div>
      <div class="ps-inputs">${fields([['staff'+id,'상시근로자 (명)','',1000000],['direct'+id,'직접 고용 산입 (명)',0,2000000]])}</div>
      <details><summary>목표·합산 인원 조정</summary><p>모회사 상시근로자 수에 더해질 태장 근로자 예상치입니다. 지분 변경 시 직접 확인하세요.</p>
        <div class="ps-grid">${fields([head('added'+id,'추가 상시인원 (명)',0),['wish'+id,'산입 목표 (빈칸은 자동)','',10000]])}</div></details>
      <div class="ps-need"></div><div class="offer"></div>`;
    const label=document.createElement('div');
    label.innerHTML=fields([['share'+(existing.length+id),fallback+' (%)',0,100,.01]]);
    const row={id,card,label,fallback,name:card.querySelector('input'),result:card.querySelector('.ps-need')};
    card.querySelector('button').onclick=()=>{
      const index=rows.indexOf(row);
      removed={index,row};
      rows.splice(index,1);
      card.remove();
      label.remove();
      find('.ps-undo').hidden=false;
      render();
    };
    rows.push(row);
    list.append(card);
    manual.append(label);
    render();
    card.querySelector('[name=staff'+id+']').focus();
  }
  find('.ps-add').onclick=find('.ps-more').onclick=addCompany;
  find('.ps-undo').onclick=()=>{
    const {index,row}=removed;
    list.insertBefore(row.card,rows[index]?.card||null);
    manual.insertBefore(row.label,rows[index]?.label||null);
    rows.splice(index,0,row);
    removed=null;
    find('.ps-undo').hidden=true;
    render();
  };
  let groupId=0;
  const groupList=()=>[...find('#cohorts').children];
  function addGroup(type,n){
    const id=groupId++,el=document.createElement('div');
    el.className='cohort';el.dataset.id=id;
    el.innerHTML=`<div class="ps-bar"><select aria-label="장애 유형">${types.map((t,i)=>`<option value="${i}" ${i===type?'selected':''}>${t}</option>`).join('')}</select><button type="button" class="button">위로</button><button type="button" class="button">삭제</button></div>
    <div class="ps-grid">${fields([head('num'+id,'실인원',n),['hr'+id,'하루 시간',3,8,.5,.5],['day'+id,'주 근무일',5,5,1,1],head('omit'+id,'지급 제외',0)])}</div><p></p>`;
    const [up,del]=el.querySelectorAll('button');
    up.onclick=()=>{if(el.previousElementSibling)el.parentNode.insertBefore(el,el.previousElementSibling);render()};
    del.onclick=()=>{el.remove();render()};
    find('#cohorts').append(el);
  }
  const initialStaff=initialStaffGroups(common);
  for(const [type,n] of initialStaff.rows)addGroup(type,n);
  find('#addGroup').onclick=()=>{addGroup(0,0);render()};
  function cashTable(x,m,names){
    const total=x.capital/1000, issue=total-10000;
    // The monthly payload provides company holdings only. Never publish a register in static assets.
    const labels=['개인·기타 합계',...names];
    const holdings=companies.map(c=>bp(c.share));
    const before=[10000-sum(holdings),...holdings];
    const weights=[bp(x.keep),...m.shares];
    const positions=weights.map((weight,i)=>{
      const old=before[i]||0;
      const qty=i===0?sum([x.ceo,x.director,x.other].map(v=>Math.ceil(total*bp(v)/10000))):Math.ceil(total*weight/10000);
      return {name:labels[i],old,qty,weight,need:Math.max(0,qty-old),fresh:0,entrant:i>companies.length};
    });
    const left=total-sum(positions.map(p=>p.qty));

    const entrants=positions.filter(p=>p.entrant), prior=positions.filter(p=>!p.entrant);
    let remain=issue;
    const groups=find('#priority').value==='new'?[entrants,prior]:[prior,entrants];
    for(const group of groups){
      const demand=sum(group.map(p=>p.need)),pool=Math.min(remain,demand);
      let balance=demand,stock=pool;
      for(const p of group){
        p.fresh=balance?Math.round(stock*p.need/balance):0;
        stock-=p.fresh;balance-=p.need;
      }
      remain-=pool;
    }
    const fresh=group=>sum(group.map(p=>p.fresh))*1000;
    const buying=group=>sum(group.map(p=>p.need))*1000;
    const rows=positions.map(p=>`<tr><th>${p.name}</th><td>${pct(p.weight)}</td><td>${p.old.toLocaleString('ko-KR')}</td><td>${p.qty.toLocaleString('ko-KR')}</td><td>${won(p.qty*1000)}</td><td><b>${won(p.need*1000)}</b></td><td>${won(p.fresh*1000)}</td><td>${won((p.need-p.fresh)*1000)}</td><td>${Math.max(0,p.old-p.qty).toLocaleString('ko-KR')}</td></tr>`).join('');
    return {positions,entrants,first:buying(entrants),inflow:fresh(positions),html:`<section class="mcd-panel" id="cash">
      <div class="ps-bar"><h3>최초 참여금과 태장 현금 유입</h3><small>일회성 · 월 손익 제외</small></div>
      <div class="tiles three">${tile('신규사 최초 참여금',won(buying(entrants)))}${tile('신규사 → 구주 매도자',won(buying(entrants)-fresh(entrants)))}${tile('전체 주주 → 태장',won(fresh(positions)))}</div>
      <details id="shareDetail"><summary>주주별 배정과 납입 내역 <b>자본금 ${won(x.capital)}</b></summary>
      ${lines([['신규 모회사 → 태장',fresh(entrants)],['기존·기타 주주 → 태장',fresh(prior)],['미배정 신주 금액',remain*1000],['증자 전액 납입 시 태장 총유입',issue*1000]])}
      <div class="ps-scroll"><table><thead><tr><th>주주</th><th>목표 지분</th><th>현재 주식</th><th>계획 주식</th><th>계획 지분액</th><th>이번 매입액</th><th>태장 납입</th><th>구주 매입</th><th>양도할 주식</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p>기존 자본금 1,000만 원과 정기 용역의 기업별 지분을 기준으로 추정합니다. 개인·기타 주주 간 거래는 제외합니다. 목표 지분에 필요한 주식 수를 올림합니다. 신주는 선택한 우선순위 내에서 비례 배분하고 나머지는 구주 매입으로 가정합니다. 반환이 보장되지 않는 출자금이며 발행 비용은 제외했습니다.</p></details>
      ${left?`<small>미배정 ${left.toLocaleString('ko-KR')}주 · 신주 ${remain}주, 구주 ${left-remain}주</small>`:''}
    </section>`};
  }
  const tile=(label,value)=>`<div><small>${label}</small><strong>${value}</strong></div>`;
  const line=(label,a,b,cost=false)=>`<tr><th>${label}</th><td>${won(a)}</td><td>${won(b)}</td><td class="${a===b?'':(b>a)!==cost?'pos':'neg'}">${sign(b-a)}</td></tr>`;
  function render(){
    const inputs=[...box.querySelectorAll('input[name]')];
    const byName=Object.fromEntries(inputs.map(i=>[i.name,i]));
    const x={existingCount:existing.length};
    latestReport=null;
    outputButtons.forEach(button=>button.disabled=true);
    let error='';
    for(const input of inputs){
      const money=input.hasAttribute('data-money');
      const raw=input.value.replaceAll(',','');
      const value=Number(raw);
      if(!input.validity.valid||(money&&raw!==''&&(!/^\d+$/.test(raw)||value>+input.dataset.max||value<+input.dataset.min))){
        error ||= input.parentElement.textContent+' 입력값을 확인하세요.';
      }
      x[input.name]=value;
    }
    if(x.capital%1000)error||='자본금은 1,000원 단위로 입력하세요.';
    x.baseFixed=sum(fixedItems.map(([id])=>x[id]));
    x.baseline=sum(active)*base[0].unitPrice;
    x.round=find('#rounding').value==='ceil'?Math.ceil:Math.floor;
    find('#fixedBadge').textContent=won(x.baseFixed)+(x.overhead?' / 추가 '+won(x.overhead):'');
    find('#fixedSum').textContent='기존 '+won(x.baseFixed)+' → 변경 후 '+won(x.baseFixed+x.overhead);
    find('#quickCash').textContent='';
    box.querySelectorAll('[data-cap]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.cap===x.capital)));
    find('#planHint').textContent='';
    rows.forEach(row=>row.card.querySelector('.offer').replaceChildren());
    x.fill=+find('#fill').value;
    x.keep=(bp(x.ceo)+bp(x.director)+bp(x.other))/100;
    x.fixed=sum(types.map((_,i)=>x['mix'+i]));
    if(sum(companies.map(c=>bp(c.share)))>10000)error||='정기 용역의 회사별 지분 합계를 확인하세요.';
    if(x.keep>100)error||='개인과 기타 주주 지분이 100%를 넘습니다.';
    if(x.fixed>200)error||='채용 합계(최대 200명)를 확인하세요.';
    find('#budget').textContent='개인·기타 '+pct(bp(x.keep))+'　/　기업 배정 가능 '+pct(10000-bp(x.keep));
    const year=+find('#year').value;
    x.wage=getRate(year);
    find('#yearHint').textContent=year+'년 인건비 · '+(x.wage?won(x.wage)+(official[year]?' 고시 시급':' 등록 시급'):'시급 미등록');
    find('#future').hidden=!!official[year];
    if(!x.wage)error||=year+'년 고시 시급을 등록하면 계산을 시작합니다.';
    const makeGroups=params=>groupList().map(el=>{
      const id=el.dataset.id;
      const g=cohort(+el.querySelector('select').value,x['num'+id],x['day'+id],x['hr'+id],x['omit'+id],params);
      if(g.skip>g.n)error||='기존 직원 지급 제외 수가 해당 그룹 인원을 초과합니다.';
      return g;
    });
    x.groups=makeGroups(x);
    x.actual=sum(x.groups.map(g=>g.n));
    const cr=creditOf(x.groups,x.round);
    x.credit=cr.total;
    find('#empBadge').textContent='실인원 '+x.actual+'명 / 산입 '+x.credit+'명';
    find('#creditMath').textContent='중증 '+cr.twice+'명 × 2 + 단시간 중증 '+cr.once+'명 + 경증 여성 '+cr.female+'명 + 경증 남성 '+cr.male+'명 × 0.5 ('+(x.round===Math.floor?'버림':'올림')+') = '+cr.total+'명';
    x.base=operating(x,x.groups);
    const fixed=comparePlan(x,x.fixed,worker(x));
    find('#mixinfo').textContent='지정 '+x.fixed+'명 · 산입 +'+fixed.delta+'명';
    find('#unitBadge').textContent='';
    const names=[...existing],targets=existing.map((_,i)=>x['target'+i]);
    targets.forEach((v,i)=>{
      const old=active[i]*base[i].unitPrice;
      find('#fee'+i).textContent=byName['target'+i].validity.valid?'현재 '+won(old)+' → 목표 '+won(v*x.price)+' · 차이 '+won(v*x.price-old):'목표를 입력하세요';
    });
    find('#targetBadge').textContent=sum(active)+'명 → '+sum(targets)+'명';
    find('#fees').textContent=existingLabel+' 목표 월매출 '+won(sum(targets)*x.price)+' · 기준 대비 '+won(sum(targets)*x.price-x.baseline);
    const shareInputs=existing.map((_,i)=>byName['share'+i]);
    rows.forEach(({id,card,label,fallback,name,result},i)=>{
      const title=name.value.trim()||fallback;
      names.push(esc(title));
      label.querySelector('span').textContent=title+' (%)';
      card.querySelector('button').setAttribute('aria-label',title+' 삭제');
      const share=label.querySelector('input');
      shareInputs.push(share);
      x['share'+(existing.length+i)]=Number(share.value);
      const staff=x['staff'+id],direct=x['direct'+id],added=x['added'+id];
      const {before,after,need}=obligation(staff,added,direct,x.duty);
      const invalid=staff<1||direct>staff*2||[...card.querySelectorAll('input')].some(k=>!k.validity.valid);
      const requested=byName['wish'+id].value===''?need:x['wish'+id];
      targets.push(invalid?0:requested);
      if(invalid){
        result.textContent=staff<1?'상시근로자 수를 입력하세요.':'상시인원과 직접 고용 산입을 확인하세요.';
        if(staff||direct||added||byName['wish'+id].value!=='')error ||= title+' 입력값을 확인하세요.';
      }else{
        result.innerHTML=`<span>의무 ${before}명${added?' → '+after+'명':''}</span><span>직접 ${direct}명</span><strong>태장 필요 ${need}명</strong>`;
        if(requested!==need)result.textContent+=' · 목표 '+requested+'명';
        if(staff<50)result.textContent+=' · 50인 미만, 참여 요건 확인 필요';
      }
    });
    find('.ps-more').hidden=rows.length<2;
    find('.ps-total').textContent=error?'입력 확인 필요':rows.length?'신규 목표 '+sum(targets.slice(existing.length))+'명 · 기존 목표 '+sum(targets.slice(0,existing.length))+'명':'신규 회사를 추가해 주세요.';
    if(!x.credit&&x.fixed===0&&x.hours*x.days*365/84<60&&x.fill>=2)error||='산입 가능한 직원의 근무시간과 유형을 확인하세요.';
    find('.ps-error').textContent=error;
    box.querySelectorAll('input[name]').forEach(el=>el.setAttribute('aria-invalid',String(!el.validity.valid||el.name==='capital'&&!!(x.capital%1000))));
    if(error){
      find('#payPreview').textContent=error;
      find('#now').textContent=error;
      find('#detailNow').replaceChildren();
      groupList().forEach(el=>el.querySelector('p').textContent='');
      unit.replaceChildren();
      options.replaceChildren();
      output.textContent=error;
      return;
    }
    const w=worker(x);
    const formula=w.weekly===40?'209시간 × '+won(x.wage):'('+w.weekly+' + '+w.holiday+') × 365 ÷ 7 ÷ 12 × '+won(x.wage);
    find('#payPreview').innerHTML=`<b>${year}년 ${official[year]?'최저시급':'등록 시급'} ${won(x.wage)}</b> · 주 ${w.weekly}시간 + 주휴 ${w.holiday}시간<br>월 유급 ${+w.paid.toFixed(4)}시간 · <strong>월 환산 급여 ${won(w.wage)}</strong><br><small>${formula}</small>`;
    const b=x.base,gb=b.budget;
    const ref={...x,wage:getRate(sourceYear),pension:sourceYear===2026?4.75:5,care:sourceYear===2026?13.14:13.9,duty:sourceYear===2026?3.1:3.3};
    const dec=year===sourceYear||!ref.wage?b:operating(ref,makeGroups(ref));
    find('#now').innerHTML=`<div class="tiles">${tile('장애인 실인원',x.actual+'명')}${tile('현재 산입인원',x.credit+'명')}${tile('현재 월 용역 매출',won(x.baseline))}${tile('월 세전이익 추정',won(dec.profit))}</div>
      <p>${initialStaff.asOf ? `초기 인원은 직원 관리 집계(${initialStaff.asOf}) 기준입니다. 입사 순서와 근무시간은 가정값입니다.` : '정기 용역 인원을 기준으로 중증 성별·입사 순서·근무시간을 가정합니다.'} 실제 급여 및 장려금과 다를 수 있습니다. ${ref.wage?'':'기준월 시급 미등록으로 계획 연도 비용을 사용합니다.'} ${x.baseFixed===0?'기존 고정비 ':''}${x.baseFixed===0&&x.extraLabor===0?'및 ':''}${x.extraLabor===0?'기타 인건비 ':''}${!x.baseFixed||!x.extraLabor?'미반영. ':''}</p>`;
    const overview=(v,label)=>`<div><h4>${label}</h4>${lines([['급여',v.pay],['사업주 보험료',v.insurance],['퇴직급여 예산',v.retire],['1인 운영비 합계',v.ops],['기타 인건비',x.extraLabor],['고정비',x.baseFixed],['월 총비용',v.cost],['장려금 '+v.budget.paid+'명',v.budget.amount],['월 세전이익',v.profit]])}</div>`;
    find('#detailNow').innerHTML=`<div class="pair">${overview(dec,(ref.wage?sourceMonth:year+'년')+' 추정')}${year===sourceYear||!ref.wage?'':overview(b,year+'년 기존사 유지')}</div><p>${year}년 상시 ${gb.staff}명 × ${x.duty}% → 기준 ${gb.threshold}명 · 지급 제외 ${gb.excluded}명</p>`;
    groupList().forEach((el,i)=>{
      const g=x.groups[i],p=gb.parts[i];
      el.querySelector('p').textContent='1인 급여 '+won(g.unit.wage)+' · 그룹 총비용 '+won(g.n*g.unit.cost)+' · 장려금 '+p.people+'명 '+won(p.value);
    });
    const models=compare(x,targets,w);
    const ins=sum(w.premiums),labor=w.wage+ins+w.retirement;
    find('#unitBadge').textContent=won(w.cost);
    if(w.weekly*365/84<60)find('#payPreview').append(' · 월평균 60시간 미만으로 신규 중증 1배, 경증 제외 가정');
    unit.innerHTML=`<section>
      <p>${year}년 · 주 ${w.weekly}시간 · 주휴 ${w.holiday}시간 · 월 유급 ${+w.paid.toFixed(4)}시간 · 시급 ${won(x.wage)}</p>
      ${lines([['월 급여',w.wage],...['국민연금','건강보험','장기요양','고용보험','산재보험'].map((v,i)=>[v,w.premiums[i]]),['사업주 4대보험 합계 (장기요양 포함)',ins],['급여 + 보험료',w.wage+ins],['퇴직급여 예산 (주 15시간 이상 월급의 1/12)',w.retirement]])}
      <div class="accent">${lines([['인건비 소계',labor]])}</div>
      ${lines([['재료·교육·관리비',x.material],['복리후생비',x.welfare],['예비비',x.reserve],['운영비 소계',w.cost-labor]])}
      <div class="accent">${lines([['1인당 월 총비용',w.cost]])}</div>
      <p>회사 전체 추가 고정비는 별도입니다. 보험은 전원 가입과 입력 요율을 가정한 예산이며 실제 고지액과 다를 수 있습니다.</p>
      <h3>장려금 지급 시 1인당 월 부담</h3>
      <p>유형별 단가와 월급의 60%(${won(Math.floor(w.wage*.6))}) 중 낮은 금액을 적용합니다. 미지급 시 총비용 전액을 부담합니다.</p>
      ${types.map((t,i)=>lines([[t+' · 장려금 '+won(w.grants[i]),w.cost-w.grants[i]]])).join('')}</section>`;
    if(!models[selected]&&selected!==3)selected=models.slice(0,3).findIndex(Boolean);
    if(selected<0)selected=2;
    options.innerHTML=models.map((m,i)=>`<button type="button" aria-pressed="${selected===i}" data-plan="${i}" ${m?'':'disabled'}>
      <span>${titles[i]}</span>${m?`<strong>${sign(m.profit)}</strong><small>월 세전이익 증감</small><span>채용 ${m.n}명 · 부족 ${sum(m.gaps)}명</span>`:'<small>배정 불가</small>'}</button>`).join('');
    const m=models[selected];
    const openIds=[...output.querySelectorAll('details[open]')].map(d=>d.id);
    if(!m){output.textContent=selected!==3?'현재 조건에서는 자동 배정이 어렵습니다. 개인 지분, 목표 또는 채용 유형을 조정하세요.':x.hires<x.fixed?'직접 설정의 추가 채용 총인원을 지정 채용 '+x.fixed+'명 이상으로 입력하세요.':'주식 수와 산입인원을 확인하세요. 개인 지분을 포함한 주식 수가 발행 주식을 초과할 수 없습니다.';return;}
    const cash=cashTable(x,m,names);
    find('#planHint').textContent=titles[selected]+' 기준';
    find('#quickCash').innerHTML=`신규사 최초 참여금 <b>${won(cash.first)}</b> · 태장 유입 <b>${won(cash.inflow)}</b>　<button type="button">내역 보기</button>`;
    find("#quickCash button").onclick=()=>find("#cash").scrollIntoView({block:"start"});
    rows.forEach(({card,id},i)=>{
      const k=i+existing.length;
      if(!x['staff'+id])return;
      card.querySelector('.offer').innerHTML=`<span>배정 ${m.applied[k]}명 · 지분 ${pct(m.shares[k])}</span><b>최초 참여금 ${won(cash.entrants[i].need*1000)}</b>`;
    });
    const gaps=m.gaps.map((v,i)=>v?names[i]+' '+v+'명':'').filter(Boolean);
    const above=m.shares.map((v,i)=>v>bp(x.ceiling)?names[i]:'').filter(Boolean);
    const existingSales=sum(m.applied.slice(0,existing.length))*x.price;
    const endProfit=b.profit+m.profit;
    const annual=m.profit*12;
    const laborNow=b.pay+b.insurance+b.retire+x.extraLabor;
    output.innerHTML=`<section class="mcd-panel">
      <div class="ps-bar"><h3>${titles[selected]}</h3><small>기업 지분 ${pct(m.used)} · 미배정 ${pct(m.free)}</small></div>
      <div class="tiles">${tile('추가 채용',m.n+'명')}${tile('채용 후 실인원',x.actual+m.n+'명')}${tile('산입인원',x.credit+' → '+m.total+'명')}${tile('배정 / 목표',m.billed+' / '+sum(targets)+'명')}</div>
      ${above.length?`<p class="ps-note">상한 ${x.ceiling}% 초과 · ${above.join(', ')}</p>`:''}
      ${gaps.length?`<p class="ps-note">배정 부족 · ${gaps.join(', ')}</p>`:''}
      <details id="distribution"><summary>채용 구성과 회사별 배정 <b>${names.length}개사</b></summary>
      <p>${types.map((t,i)=>t+' '+m.nums[i]+'명').join(' · ')}<br>신규 장려금 반영 ${m.eligible}명 · 미반영 ${m.n-m.eligible}명</p>
      <div class="ps-scroll"><table><thead><tr><th>회사</th><th>목표</th><th>배정</th><th>부족</th><th>지분</th><th>월 용역비</th><th>신규사 최초 참여금</th></tr></thead>
      <tbody>${names.map((name,i)=>`<tr><th>${name}</th><td>${targets[i]}</td><td>${m.applied[i]}</td><td>${m.gaps[i]}</td><td>${pct(m.shares[i])}</td><td>${won(m.applied[i]*x.price)}</td><td>${i<existing.length?'—':won(cash.entrants[i-existing.length].need*1000)}</td></tr>`).join('')}</tbody></table></div>
      ${selected===3?'':'<button class="button" type="button">이 안을 직접 조정</button>'}</details></section>
      ${cash.html}
      <section class="mcd-panel" id="profit">
        <div class="ps-bar"><h3>${year}년 월 손익 비교</h3><small>${titles[selected]} · 원 / 월</small></div>
        <div class="hero"><div>${existingLabel} 대비 월 세전이익 <b>${m.profit>0?'증가':m.profit<0?'감소':'변동 없음'}</b>
        <strong>${sign(m.profit)}</strong></div><div>연간 세전이익 증감<strong>${sign(annual)}</strong></div></div>
        <table class="pl"><thead><tr><th>구분</th><th>${existingLabel}</th><th>변경 후</th><th>증감</th></tr></thead><tbody>
        ${line('용역 매출',x.baseline,m.sales)}
        ${line('고용장려금',b.budget.amount,m.budget.amount)}
        ${line('인건비',laborNow,laborNow+m.n*labor,true)}
        ${line('운영비',b.ops,b.ops+m.n*(w.cost-labor),true)}
        ${line('고정비',x.baseFixed,x.baseFixed+x.overhead,true)}
        ${line('총비용',b.cost,b.cost+m.expense,true)}
        ${line('세전이익',b.profit,endProfit)}
        </tbody></table>
        <p>세전이익 = 용역 매출 + 고용장려금 − 총비용. 주식 참여금은 제외합니다.</p>
        ${!x.baseFixed||!x.extraLabor?`<p class="ps-note">${[!x.baseFixed?'기존 고정비':'',!x.extraLabor?'그 외 인건비':''].filter(Boolean).join(' · ')}가 0원입니다. 실제 월 지출을 입력하면 양쪽 이익에 반영됩니다.</p>`:''}
        <details id="extraPL"><summary>매출 구성과 장려금 변동</summary>${lines([
          ['기존사 계약 변경액',existingSales-x.baseline],['신규사 용역 매출',m.sales-existingSales],
          ['장려금 변화 · 지급 '+b.budget.paid+'명 → '+m.budget.paid+'명',m.grant],
          ['장려금 변동 제외 시 월 이익 증감',m.profit-m.grant],
          [(ref.wage?sourceMonth:year+'년')+' 대비 월 이익 증감',endProfit-dec.profit]
        ])}<p>장려금 지급기준인원 ${b.budget.threshold}명 → ${m.budget.threshold}명. 기준월 대비 금액에는 연도별 비용 변화가 포함됩니다.</p></details>
        <details id="annualPL"><summary>연간 세후이익 증감 추정 <b>${sign(m.after)}</b></summary>
        ${lines([['연 세전이익 증감',annual],['연 세금 증감',annual-m.after],['연 세후이익 증감',m.after]])}
        <p>월 손익을 12개월 유지하는 경우의 추정입니다. 공통 설정에서 기존 연 과세표준을 조정하세요.</p></details>
        <div class="ps-bar ps-print-bottom"><small>선택한 계획 · A4 보고서</small><div><button type="button" data-report="pdf">PDF 저장</button> <button type="button" class="button" data-report="print">인쇄</button></div></div>
      </section>`;
    output.querySelectorAll('[data-report]').forEach(btn=>btn.onclick=()=>openReport(btn.dataset.report));
    openIds.forEach(id=>{const d=output.querySelector('#'+id);if(d)d.open=true});
    latestReport={year,title:titles[selected],period,sourceMonth,monthProfit:b.profit,
      laborNow,labor,unitCost:w.cost,base:b,model:m,x,cash,targets,existingLabel,
      // Use plain text, never serialized form markup or payroll data.
      names:[...companies.map(c=>c.name),...rows.map(r=>r.name.value.trim()||r.fallback)]};
    outputButtons.forEach(button=>button.disabled=false);
    const adjust=output.querySelector('#distribution button');
    if(adjust)adjust.onclick=()=>{
      byName.hires.value=m.n;
      m.shares.forEach((s,i)=>shareInputs[i].value=s/100);
      selected=3;
      find('.ps-manual').open=true;
      render();
      byName.hires.focus();
    };
  }
  options.onclick=e=>{
    const button=e.target.closest('button');
    if(!button)return;
    selected=Number(button.dataset.plan);
    render();
    options.children[selected]?.focus({preventScroll:true});
  };
  box.querySelectorAll('[data-cap]').forEach(b=>b.onclick=()=>{
    const el=find('[name=capital]');
    el.value=Number(b.dataset.cap).toLocaleString('ko-KR');
    render();
  });
  find('#applyRate').onclick=()=>{
    const y=+find('#year').value,n=+find('#newRate').value;
    if(official[y])return;
    if(!Number.isInteger(n)||n<1||n>1000000){find('#saved').textContent='고시 시급을 원 단위로 입력하세요.';return}
    cache[y]=n;
    find('#saved').textContent='이번 계산에만 적용했습니다.';
    render();
  };
  box.oninput=e=>{
    if(e.target.id==='year'){
      const y=+e.target.value;
      find('#newRate').value=getRate(y)||'';
      find('#saved').textContent='';
      find('[name=duty]').value=y===2026?3.1:y>=2029?3.5:3.3;
      find('[name=pension]').value=Math.min(6.5,4.75+(y-2026)*0.25);
      find('[name=care]').value=y===2026?13.14:13.9;
    }
    if(e.target.id==='newRate'){find('#saved').textContent='등록 버튼을 누르면 적용됩니다.';return}
    if(e.target.name?.startsWith('mix') && +find('[name=hires]').value<sum(types.map((_,i)=>+find('[name=mix'+i+']').value)))find('[name=hires]').value=sum(types.map((_,i)=>+find('[name=mix'+i+']').value));
    if(e.target.hasAttribute('data-money'))formatAmount(e.target);
    if(e.target.closest('.ps-manual'))selected=3;
    render();
  };
  render();
}


// One isolated report for paper and the browser's PDF destination.
function reportHtml(data){
  const {x,base:b,model:m,cash,sourceMonth,title,year,names,targets,unitCost,laborNow,labor,existingLabel}=data;
  const esc=window.MonthlyClientDocumentCore.esc;
  const money=n=>Math.round(n).toLocaleString('ko-KR');
  const signed=n=>(n>0?'+':'')+money(n);
  const groupSize=9;
  const pages=1+Math.ceil(names.length/groupSize);
  const sheet=(n,heading,body)=>`<section>
    <header><b>태장 주식회사</b><span>경영 검토용　 /　 ${sourceMonth} 용역 기준</span></header>
    <h1>${heading}</h1><p>${year}년 계획　·　${title}　·　부가세 제외　·　금액 단위 원</p>
    ${body}
    <footer><span>고용·손익 시뮬레이션　 /　 내부 검토용 추정치</span><b>${n}　/　${pages}</b></footer>
  </section>`;
  const cards=items=>'<div class="cards">'+items.map(([k,v])=>`<div>${k}<strong>${v}</strong></div>`).join('')+'</div>';
  const table=(cols,rows)=>'<table><thead><tr>'+cols.map(k=>'<th>'+k+'</th>').join('')+'</tr></thead><tbody>'+
    rows.map(row=>'<tr>'+row.map(value=>'<td>'+value+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
  const change=(label,v,z)=>[label,money(v),money(z),signed(z-v)];
  let html=sheet(1,'모회사 참여에 따른 월 손익',`
    ${cards([['변경 후 월 세전이익',won(b.profit+m.profit)],['월 세전이익 증감',sign(m.profit)],['연간 세전이익 증감',sign(m.profit*12)]])}
    <h2>${existingLabel} 유지와 변경안 비교</h2>
    ${table(['월 손익',existingLabel,'변경 후','증감'],[
      change('용역 매출',x.baseline,m.sales),change('고용장려금',b.budget.amount,m.budget.amount),
      change('인건비',laborNow,laborNow+m.n*labor),
      change('운영비',b.ops,b.ops+m.n*(unitCost-labor)),
      change('고정비',x.baseFixed,x.baseFixed+x.overhead),
      change('총비용',b.cost,b.cost+m.expense),change('세전이익',b.profit,b.profit+m.profit)
    ])}
    <h2>인원과 채용 조건</h2>
    ${table(['구분','기존','변경 후','증감'],[change('장애인 실인원',x.actual,x.actual+m.n),change('산입인원',x.credit,m.total),change('장려금 지급 예상',b.budget.paid,m.budget.paid)])}
    <p>신규 채용 ${m.n}명　·　하루 ${x.hours}시간, 주 ${x.days}일　·　시급 ${won(x.wage)}　·　1인 월 비용 ${won(unitCost)}</p>
    <aside>월 세전이익은 매출과 장려금에서 총비용을 뺀 금액입니다. 연간 증감은 12개월 유지 가정이며 주식 참여금은 제외합니다. 장려금, 보험료, 퇴직급여는 예산 추정치입니다.
    ${!x.baseFixed||!x.extraLabor?'<br><b>미반영 항목　'+[!x.baseFixed?'기존 고정비':'',!x.extraLabor?'기타 인건비':''].filter(Boolean).join(' · ')+'</b>':''}</aside>`);
  for(let start=0;start<names.length;start+=groupSize){
    const rows=names.slice(start,start+groupSize).map((name,j)=>{
      const i=start+j;
      const pos=cash.positions[i+1];
      return [esc(name),targets[i],m.applied[i],pct(m.shares[i]),money(m.applied[i]*x.price),money(pos.need*1000)];
    });
    html+=sheet(2+start/groupSize,'회사별 산입과 주식 참여금',`
      ${cards([['참여 후 자본금',won(x.capital)],['신규사 최초 참여금',won(cash.first)],['태장 신주 납입 예정액',won(cash.inflow)]])}
      <h2>참여기업별 배정</h2>
      <p>전체 목표 ${sum(targets)}명 중 ${m.billed}명 배정　·　부족 ${sum(m.gaps)}명　·　기업 지분 ${pct(m.used)}　·　미배정 ${pct(m.free)}</p>
      <div class="firms">${table(['기업명','목표','배정','지분','월 용역비','이번 매입액'],rows)}</div>
      <h2>출자와 자금 흐름</h2>
      <p>대표이사 ${pct(bp(x.ceo))}　·　등기이사 ${pct(bp(x.director))}　·　기타 주주 ${pct(bp(x.other))}<br>
      신규사 구주 매입 ${won(sum(cash.entrants.map(p=>p.need-p.fresh))*1000)}　·　증자 전액 납입 시 유입 ${won(x.capital-10000000)}</p>
      <aside>기존사는 추가 매입액, 신규사는 최초 참여금입니다. 주당 1,000원을 가정하며 구주 대금은 매도자에게 지급됩니다. 지분과 산입 결과는 계약 전 별도 확인이 필요합니다.
      ${m.shares.some(v=>v>bp(x.ceiling))?'<br><b>기업별 지분 상한 '+x.ceiling+'%를 초과하는 배정이 있습니다.</b>':''}</aside>`);
  }
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><link rel="stylesheet" href="/app/assets/taejang-ui.css"><style>
    @page{size:A4 portrait;margin:14mm}
    *{box-sizing:border-box}body{margin:0;background:#eef2f0;font:10pt/1.5 "Taejang UI","Malgun Gothic","Noto Sans CJK KR",sans-serif;color:#162f2b;font-variant-numeric:tabular-nums}
    section{margin:12px auto;background:white;width:210mm;min-height:296mm;padding:14mm;display:flex;flex-direction:column}
    header,footer{display:flex;justify-content:space-between;color:#17533e;align-items:center}
    header{padding-bottom:3mm;border-bottom:2pt solid #17533e}header b{font-size:13pt}
    footer{border-top:1px solid #becdc5;font-size:9pt;padding-top:3mm;margin-top:auto}
    h1{font-size:20pt;letter-spacing:-1px;margin:6mm 0 0}h2{font-size:12pt;margin:6mm 0 2mm}
    p{margin:1.5mm 0 3mm;color:#455e56}
    .cards{display:flex;border:1px solid #b9d3c7;background:#eef6f2;padding:4mm 3mm;gap:3mm;margin:2mm 0;color:#174d3c;font-size:9pt}
    .cards div{flex:1}.cards strong{display:block;font-size:13pt;letter-spacing:-.4px}
    table{width:100%;border-collapse:collapse;break-inside:auto}td,th{text-align:right;padding:2.2mm;border-bottom:1px solid #dde5e0}tr{break-inside:avoid}
    th:first-child,td:first-child{text-align:left}th{background:#f2f6f4;color:#214c40}
    section:first-child tbody tr:last-child{font-weight:bold;border-top:1.4pt solid #17533e;color:#17533e}
    .firms table{font-size:9pt}.firms td:first-child{width:31%;overflow-wrap:anywhere;word-break:break-all}
    aside{font-size:9pt;border-left:2pt solid #648d7b;padding:2mm 3mm;margin:3mm 0;color:#445e52}
    @media print{body{background:white}section{width:auto;min-height:266mm;padding:0;margin:0;break-after:page}section:last-child{break-after:auto}}
  </style><body>${html}</body></html>`;
}
function showReport(root,data,mode,allowed,feedback){
  const dialog=document.createElement('dialog');
  dialog.className='ps-report';
  dialog.setAttribute('aria-label','모회사 시뮬레이션 출력');
  dialog.innerHTML='<div class="ps-bar"><b>A4 보고서 미리보기</b><div><button type="button" class="button" disabled>인쇄창 열기</button> <button type="button">닫기</button></div></div><p>PDF 파일은 인쇄창의 대상에서 ‘PDF로 저장’을 선택하세요. 용지는 A4, 머리글과 바닥글은 해제를 권장합니다.</p><iframe title="선택 계획 보고서"></iframe>';
  const [run,close]=dialog.querySelectorAll('button');
  const frame=dialog.querySelector('iframe');
  function print(){
    if(!allowed()||!dialog.isConnected)return;
    try{printErpPdf('태장_모회사_시뮬레이션_'+data.year+'년계획',data.period,undefined,frame.contentWindow);}
    catch{dialog.querySelector('p').textContent='인쇄창을 열지 못했습니다. 브라우저 설정을 확인하고 다시 시도하세요.';}
  }
  close.onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.remove();
  run.onclick=print;
  frame.onload=async()=>{
    if(!frame.contentDocument?.querySelector('section'))return;
    await frame.contentDocument.fonts.ready;
    if(!dialog.isConnected||!allowed())return;
    run.disabled=false;
    if(mode==='print')print();
  };
  try{
    frame.srcdoc=reportHtml(data);
    root.append(dialog);
    dialog.showModal();
  }catch{
    dialog.remove();
    feedback.textContent='보고서를 열지 못했습니다. 다시 시도하세요.';
  }
}
