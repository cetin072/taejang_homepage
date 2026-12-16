// Planning only. Monetary values are KRW and ownership is allocated in basis points.
const sum = xs => xs.reduce((a,b)=>a+b,0);
const won = n => Math.round(n).toLocaleString('ko-KR')+'원';
const bp = n => Math.round(n*100);
const pct = n => (n/100).toFixed(2)+'%';
const count = (total,share) => Math.floor(total*share/10000);
const tax = income => Math.round(Math.max(0,income)*.11 + Math.max(0,income-200000000)*.11);

export function worker(x) {
  const weekly=x.hours*x.days;
  const paid=Math.ceil((weekly+(weekly>=15?weekly/5:0))*365/84);
  const wage=paid*x.wage;
  const health=Math.round(wage*x.health/100);
  const premiums=[Math.round(Math.floor(wage/1000)*10*x.pension),health,
    Math.round(health*x.care/100),Math.round(wage*x.employment/100),Math.round(wage*x.accident/100)];
  const retirement=weekly>=15?Math.round(x.wage*weekly/5*30/12):0;
  const cost=wage+sum(premiums)+retirement+x.welfare+x.material+x.reserve;
  const grant=Math.min(x.limit,Math.floor(wage*.6));
  return {paid,wage,premiums,retirement,cost,grant};
}

export function compare(x,targets,unit=worker(x)) {
  const budget=10000-bp(x.keep);
  const cap=bp(x.ceiling);
  function model(n,limit,manual) {
    const total=x.credit+n*x.multiplier;
    if(!total)return null;
    const shares=manual||targets.map(t=>Math.ceil(Math.min(t,count(total,limit))*10000/total));
    const used=sum(shares);
    if(used>budget)return null;
    const applied=shares.map((s,i)=>Math.min(targets[i],count(total,s)));
    const gaps=targets.map((t,i)=>t-applied[i]);
    const billed=sum(applied);
    const sales=billed*x.price;
    const increase=sales-x.baseline;
    const eligible=Math.max(0,n-x.excluded);
    const grant=unit.grant*eligible;
    const expense=n*unit.cost+x.overhead;
    const profit=increase+grant-expense;
    const annual=profit*12;
    const after=annual-(tax(x.income+annual)-tax(x.income));
    return {n,total,shares,used,free:budget-used,applied,gaps,billed,sales,increase,eligible,grant,expense,profit,after};
  }
  let limited=null,partial=null,full=null;
  // Serve existing contracts first. For new companies offer up to the cap,
  // then compare feasible whole hiring counts under this allocation rule.
  for(let n=0;n<=200;n++){
    const candidate=model(n,cap);
    if(candidate&&!candidate.gaps.slice(0,4).some(Boolean)){
      if(!partial||partial.profit<candidate.profit)partial=candidate;
      if(!candidate.gaps.some(Boolean))limited=candidate;
    }
    if(!full && targets.every(t=>t<=x.credit+n*x.multiplier))full=model(n,10000);
    if(limited&&full)break;
  }
  return [limited,partial,full,model(x.hires,10000,targets.map((_,i)=>bp(x['share'+i])))];
}

export function mountSimulator(root,common,companies){
  const {projectCompany,esc}=window.MonthlyClientDocumentCore;
  const base=companies.map(c=>projectCompany(common,c));
  const active=base.map((b,i)=>companies[i].enabled?b.appliedHeadcount:0);
  const names=[...companies.map(c=>esc(c.name)),...'ABCD'.split('').map(k=>'신규 '+k+'사')];
  const fields=(rows)=>rows.map(([id,label,value,max=100000000,step=1,min=0])=>
    `<label class="mcd-field"><span>${label}</span><input type="number" name="${id}" min="${min}" max="${max}" step="${step}" value="${value}" required></label>`).join('');
  const group=(title,rows)=>`<details><summary>${title}</summary><div class="ps-grid">${fields(rows)}</div></details>`;
  const rate=(id,label,value)=>[id,label+' (%)',value,100,.001];
  const head=(id,label,value)=>[id,label,value,10000];
  const box=document.createElement('div');
  box.innerHTML=`
    <header class="mcd-header"><h2>모회사 고용·손익 시뮬레이터</h2>
    <p>${common.year}년 ${common.month}월 정기 용역 입력 기준 · 부가세 제외 · 2027년 예산 가정</p>
    <p>이 화면에서만 계산합니다. 월 자료 변경, 메뉴 이탈 또는 새로고침 시 입력값이 초기화됩니다.</p></header>
    <section class="mcd-panel">
      <h3>참여기업 설정</h3>
      <p>${names.slice(0,4).join(' · ')} 순으로 목표 4개와 신규 A~D사 상시인원 4개를 입력하세요. 뒤에 태장 합산 예상 인원 4개를 덧붙일 수 있습니다.</p>
      <div class="ps-quick"><input type="text" aria-label="8개사 빠른 입력" placeholder="기존 목표 4개 / 신규 상시인원 4개" autocomplete="off">
      <button type="button" class="button">일괄 적용</button></div><p role="alert"></p>
      ${group('기존 4개사 목표 인원',active.map((v,i)=>head('target'+i,names[i],v)))}
      <details><summary>신규 4개사 상시인원과 직접 고용</summary>
      <p>상시인원은 태장 합산 전 기준입니다. 합산 인원은 회사별 예상치를 직접 조정하세요. 참여하지 않는 회사는 상시인원을 0으로 둡니다.</p>
      ${[0,1,2,3].map(i=>`<b>${names[4+i]}</b><div class="ps-grid">${fields([
        ['staff'+i,'상시인원',0,1000000],head('direct'+i,'직접 고용 산입',3),head('added'+i,'태장 합산 인원',0)
      ])}</div>`).join('')}</details>
      ${group('계약·지분·세금 기준',[
        head('credit','현재 산입인원',base[0].totalCredit),['baseline','기준 월매출 (원)',sum(active)*base[0].unitPrice,100000000000],
        ['price','1인당 용역비 (원)',base[0].unitPrice],['keep','개인 등 유보 지분 (%)',11,100,.01],
        ['ceiling','기업별 지분 상한 (%)',20,100,.01],rate('duty','의무고용률',3.3),
        ['overhead','추가 공통비 (월)',900000],['income','기존 연 과세표준 (원)',0,20000000000]
      ])}
      ${group('근무·보험·고용장려금',[
        ['hours','하루 근무시간',3,8,.5,.5],['days','주 근무일',5,5,1,1],['wage','시급 (원)',10700,100000,1,1],
        ['multiplier','추가 1인당 산입',2,2,1,1],head('excluded','추가 장려금 미지급 인원',1),
        ['limit','장려금 1인 상한 (미수령 0)',700000],rate('pension','사업주 국민연금',5),rate('health','사업주 건강보험',3.595),
        rate('care','건강보험료 대비 장기요양',13.9),rate('employment','사업주 고용보험',1.15),rate('accident','산재보험 추정',1),
        ['welfare','월 복리후생비',60000],['material','월 재료·교육·관리비',50000],['reserve','월 기타 예비비',47500]
      ])}
    </section>
    <div class="ps-unit"></div>
    <h3>채용안 비교</h3><p>비교할 안을 누르면 회사별 필요 지분과 손익을 확인할 수 있습니다.</p>
    <div class="ps-options"></div>
    <details class="mcd-panel ps-manual"><summary>직접 설정 · 추가 채용과 회사별 지분</summary>
      <div class="ps-grid">${fields([['hires','추가 채용 (명)',0,200],...names.map((name,i)=>['share'+i,name+' (%)',0,100,.01])])}</div>
    </details>
    <div class="ps-result" aria-live="polite"></div>
    <details class="mcd-panel"><summary>계산 가정과 확인할 사항</summary>
    <p>신규 목표는 (상시인원 + 태장 합산 인원) × 의무고용률에서 소수점을 버리고 직접 고용 산입을 뺍니다. 합산 인원은 지분 변경 시 다시 확인하세요. 기존사는 입력한 계약 목표를 기준으로 합니다.</p>
    <p>자동안은 지분을 0.01%씩 올림해 필요한 최소치만 배정합니다. 미배정 지분은 별도 협의가 필요합니다. 상한 내 수익안은 기존 목표를 유지하고 신규사별 상한까지 적용 가능한 조합 중 추가 채용 0~200명을 비교합니다. 일부 회사만 우선 배정하려면 직접 설정을 사용하세요.</p>
    <p>주 15시간 이상 개근과 1년 이상 근속을 가정해 주휴와 퇴직금을 반영합니다. 월 유급시간은 올림합니다. 보험은 전원 가입 추정치입니다. 장려금은 추가 실인원에서 미지급 인원을 뺀 뒤 월 임금의 60%와 지급 상한 중 낮은 금액을 적용합니다.</p>
    <p>세후는 12개월 유지와 일반법인 과표 2억 원까지 11%, 초과분 22%를 가정한 증분입니다. 세액감면은 제외합니다. 산입·장려금·지분은 계약 전 공단과 검토하세요.</p></details>`;
  root.replaceChildren(box);
  const find=s=>box.querySelector(s);
  const inputs=[...box.querySelectorAll('[type=number]')];
  const byName=Object.fromEntries(inputs.map(i=>[i.name,i]));
  const output=find('.ps-result'),options=find('.ps-options'),unit=find('.ps-unit');
  const titles=['상한 내 전원 충족','상한 내 수익 비교','상한 해제 전원 충족','직접 설정'];
  const lines=rows=>rows.map(([k,v])=>`<div class="ps-line"><span>${k}</span><strong>${won(v)}</strong></div>`).join('');
  let selected=2;
  function render(){
    const x=Object.fromEntries(inputs.map(i=>[i.name,i.valueAsNumber]));
    const invalid=inputs.find(i=>!i.validity.valid);
    if(invalid){
      unit.replaceChildren();
      options.replaceChildren();
      output.textContent=invalid.parentElement.textContent+' 입력 범위와 단위를 확인하세요.';
      return;
    }
    const w=worker(x);
    const targets=[0,1,2,3].map(i=>x['target'+i]);
    for(let i=0;i<4;i++){
      const staff=x['staff'+i];
      targets.push(staff?Math.max(0,Math.floor((staff+x['added'+i])*x.duty/100+1e-9)-x['direct'+i]):0);
    }
    const models=compare(x,targets,w);
    const timeWarning=x.multiplier===2&&x.hours*x.days*365/84<60;
    unit.innerHTML=`<section class="mcd-panel"><h3>근로자 1인당 월 비용</h3>
      ${lines([['회사 총부담',w.cost],['장려금 지급 시 실부담',w.cost-w.grant]])}
      <details><summary>급여와 보험료 상세</summary>${lines([
        ['급여 · 주휴 포함 '+w.paid+'시간',w.wage],...['국민연금','건강보험','장기요양','고용보험','산재보험'].map((v,i)=>[v,w.premiums[i]]),
        ['퇴직급여 충당',w.retirement],['복리후생·관리·예비비',x.welfare+x.material+x.reserve],['장려금 1인 예상',w.grant]
      ])}</details><p>중증 2배 산입은 월 소정근로 60시간 이상 등 요건을 매월 확인하세요.</p></section>`;
    if(timeWarning){
      options.replaceChildren();
      output.textContent='월평균 소정근로가 60시간 미만입니다. 근무시간을 확인하거나 1인당 산입을 1로 설정하세요.';
      return;
    }
    if(!models[selected]&&selected!==3)selected=models.findIndex(Boolean);
    if(selected<0)selected=3;
    options.innerHTML=models.map((m,i)=>`<button type="button" aria-pressed="${selected===i}" data-plan="${i}" ${m?'':'disabled'}>
      <span>${titles[i]}</span>${m?`<strong>${won(m.profit)}</strong><small>월 세전 증감</small><span>채용 ${m.n}명 · 부족 ${sum(m.gaps)}명</span>`:'<small>배정 불가</small>'}</button>`).join('');
    const m=models[selected];
    if(!m){output.textContent='지분 합계와 산입인원을 확인하세요. 유보 지분을 합쳐 100%를 넘을 수 없습니다.';return;}
    const gaps=m.gaps.map((v,i)=>v?names[i]+' '+v+'명':'').filter(Boolean);
    const above=m.shares.map((v,i)=>v>bp(x.ceiling)?names[i]:'').filter(Boolean);
    output.innerHTML=`<section class="mcd-panel"><h3>${titles[selected]} · 총 산입 ${m.total}명</h3>
      <p>목표 ${sum(targets)}명 중 ${m.billed}명 충족 · 기업 지분 ${pct(m.used)} · 미배정 ${pct(m.free)}</p>
      ${above.length?`<p class="ps-note">지분 상한 초과 · ${above.join(', ')}</p>`:''}
      ${gaps.length?`<p class="ps-note">${gaps.join(', ')} 부족 · 직접 고용이나 추가 출자 후 합산 의무인원을 다시 확인하세요.</p>`:''}
      <div class="ps-scroll"><table><thead><tr><th>참여기업</th><th>목표</th><th>지분</th><th>산입</th><th>부족</th><th>월 용역비</th></tr></thead>
      <tbody>${names.map((name,i)=>`<tr><th>${name}</th><td>${targets[i]}</td><td>${pct(m.shares[i])}</td><td>${m.applied[i]}</td><td>${m.gaps[i]}</td><td>${won(m.applied[i]*x.price)}</td></tr>`).join('')}</tbody></table></div>
      ${selected===3?'':'<button class="button" type="button">이 안을 직접 조정</button>'}</section>
      <section class="mcd-panel"><h3>기준 월 대비 예상 손익</h3>${lines([
        ['계획 월매출',m.sales],['월매출 증감',m.increase],['추가 고용장려금 · '+m.eligible+'명',m.grant],
        ['추가 인건비·운영비',-m.expense],['장려금 제외 월 세전 증감',m.profit-m.grant],['월 세전 증감',m.profit],
        ['연 세전 증감',m.profit*12],['연 법인세·지방세 영향',m.after-m.profit*12],['연 세후 증감',m.after]
      ])}</section>`;
    const adjust=output.querySelector('button');
    if(adjust)adjust.onclick=()=>{
      byName.hires.value=m.n;
      m.shares.forEach((s,i)=>byName['share'+i].value=s/100);
      selected=3;
      find('.ps-manual').open=true;
      render();
      byName.hires.focus();
    };
  }
  find('.ps-quick button').onclick=()=>{
    const raw=find('.ps-quick input').value.trim().split(/[\s,/]+/);
    const message=find('[role=alert]');
    if(![8,12].includes(raw.length)||raw.some((s,i)=>!/^\d+$/.test(s)||Number(s)>(i>=4&&i<8?1000000:10000))){
      message.textContent='0 이상의 정수 8개 또는 12개를 순서대로 입력하세요.';
      return;
    }
    raw.forEach((v,i)=>{byName[i<4?'target'+i:i<8?'staff'+(i-4):'added'+(i-8)].value=Number(v);});
    message.textContent='목표와 상시인원을 적용했습니다. 신규사의 직접 고용과 태장 합산 인원도 확인하세요.';
    find('details:nth-of-type(2)').open=raw.length===8;
    selected=2;
    render();
  };
  options.onclick=e=>{
    const button=e.target.closest('button');
    if(!button)return;
    selected=Number(button.dataset.plan);
    render();
    options.children[selected].focus({preventScroll:true});
  };
  box.oninput=e=>{
    if(e.target.type!=='number')return;
    if(e.target.closest('.ps-manual'))selected=3;
    render();
  };
  render();
}
