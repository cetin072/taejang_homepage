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
    if(candidate&&!candidate.gaps.slice(0,x.existingCount??4).some(Boolean)){
      if(!partial||partial.profit<candidate.profit)partial=candidate;
      if(!candidate.gaps.some(Boolean))limited=candidate;
    }
    if(!full && targets.every(t=>t<=x.credit+n*x.multiplier))full=model(n,10000);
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
export function mountSimulator(root,common,companies){
  const {projectCompany,esc}=window.MonthlyClientDocumentCore;
  const base=companies.map(c=>projectCompany(common,c));
  const active=base.map((b,i)=>companies[i].enabled?b.appliedHeadcount:0);
  const existing=companies.map(c=>esc(c.name));
  const amountIds=new Set(['baseline','price','overhead','income','wage','welfare','material','reserve','limit','currentCost','currentGrant']);
  const fields=rows=>rows.map(([id,label,value,max=100000000,step=1,min=0])=>{
    const amount=amountIds.has(id);
    const attrs=amount?'type="text" inputmode="numeric" data-money data-max="'+max+'" data-min="'+min+'" maxlength="19"':
      'type="number" min="'+min+'" max="'+max+'" step="'+step+'"';
    return `<label class="mcd-field"><span>${label}</span><input ${attrs} name="${id}" value="${amount?value.toLocaleString('ko-KR'):value}" autocomplete="off" ${value===''?'':'required'}></label>`;
  }).join('');
  const group=(title,rows)=>`<details><summary>${title}</summary><div class="ps-grid">${fields(rows)}</div></details>`;
  const rate=(id,label,value)=>[id,label+' (%)',value,100,.001];
  const head=(id,label,value)=>[id,label,value,10000];
  const box=document.createElement('div');
  box.innerHTML=`
    <header class="mcd-header"><h2>모회사 고용·손익 시뮬레이터</h2>
    <p>${common.year}년 ${common.month}월 정기 용역 입력 기준 · 부가세 제외 · 2027년 예산 가정</p>
    <p>이 화면에서만 계산합니다. 월 자료 변경, 메뉴 이탈 또는 새로고침 시 입력값이 초기화됩니다.</p></header>
    <section class="mcd-panel">
      <h3>01　현재 태장 현황</h3>
      <p>월 자료에서 가져온 값입니다. 변경해도 원본은 유지됩니다.</p>
      <div class="ps-grid">${fields([
        head('actual','장애인 근로자 실인원 (명)',common.severe+common.mildF+common.mildM),
        head('credit','현재 산입인원 (명)',base[0].totalCredit),
        ['baseline','현재 월 용역 매출 (원)',sum(active)*base[0].unitPrice,100000000000],
        ['price','계획 1인당 용역비 (원)',base[0].unitPrice]
      ])}</div>
      <p>실인원과 고용 인정 인원은 다릅니다. 총 산입은 공단 확인값을 사용하세요.</p>
      <details><summary>현재 월 손익도 함께 비교하기</summary>
        <p>용역에 해당하는 금액만 입력하세요. 두 금액을 모두 입력하면 채용 전후의 월 세전이익을 함께 표시합니다.</p>
        <div class="ps-grid">${fields([['currentGrant','현재 월 고용장려금 (원)','',100000000000],['currentCost','현재 월 총비용 (원)','',100000000000]])}</div>
      </details>
      <details><summary>기존 모회사 · 현재 계약과 목표 수정</summary>
        ${existing.map((name,i)=>`<div class="ps-existing"><div><b>${name}</b><p>현재 ${active[i]}명 · 지분 ${companies[i].share}%</p></div>${fields([head('target'+i,name+' 목표 (명)',active[i])])}</div>`).join('')}
      </details>
    </section>
    <section class="mcd-panel">
      <div class="ps-bar"><h3>02　신규 모회사</h3><button type="button" class="button ps-add">＋ 신규 회사 추가</button></div>
      <p>회사명은 선택입니다. 직접 고용은 산입 기준으로 입력하세요. 소수점은 회사별로 버립니다.</p>
      <div class="ps-rate">${fields([rate('duty','민간 의무고용률',3.3)])}<strong class="ps-total"></strong></div>
      <div class="ps-list"></div>
      <div class="ps-bar"><button type="button" class="ps-undo" hidden>마지막 삭제 취소</button><button type="button" class="ps-more" hidden>＋ 회사 더 추가</button></div>
    </section>
    <section class="mcd-panel">
      <h3>03　채용과 지분 조건</h3>
      <div class="ps-grid">${fields([['keep','개인 등 유보 지분 (%)',11,100,.01],['ceiling','기업별 지분 상한 (%)',20,100,.01],
        ['overhead','월 추가 공통비 (원)',900000],['income','기존 연 과세표준 (원)',0,20000000000]])}</div>
      ${group('근무·보험·고용장려금',[
        ['hours','하루 근무시간',3,8,.5,.5],['days','주 근무일',5,5,1,1],['wage','시급 (원)',10700,100000,1,1],
        ['multiplier','추가 1인당 산입',2,2,1,1],head('excluded','추가 장려금 미지급 인원',1),
        ['limit','장려금 1인 상한 (미수령 0)',700000],rate('pension','사업주 국민연금',5),rate('health','사업주 건강보험',3.595),
        rate('care','건강보험료 대비 장기요양',13.9),rate('employment','사업주 고용보험',1.15),rate('accident','산재보험 추정',1),
        ['welfare','월 복리후생비',60000],['material','월 재료·교육·관리비',50000],['reserve','월 기타 예비비',47500]
      ])}
    </section>
    <p class="ps-error" role="alert"></p><div class="ps-unit"></div>
    <h3>04　채용안 비교</h3><p>비교할 안을 누르면 회사별 필요 지분과 손익을 확인할 수 있습니다.</p>
    <div class="ps-options"></div>
    <details class="mcd-panel ps-manual"><summary>직접 설정 · 추가 채용과 회사별 지분</summary>
      <div class="ps-grid">${fields([['hires','추가 채용 (명)',0,200],...existing.map((name,i)=>['share'+i,name+' (%)',0,100,.01])])}</div>
    </details>
    <div class="ps-result" aria-live="polite"></div>
    <details class="mcd-panel"><summary>계산 가정과 확인할 사항</summary>
    <p>신규 목표는 (상시인원 + 태장 합산 인원) × 의무고용률에서 소수점을 버리고 직접 고용 산입을 뺍니다. 합산 인원은 지분 변경 시 다시 확인하세요. 기존사는 입력한 계약 목표를 기준으로 합니다.</p>
    <p>자동안은 지분을 0.01%씩 올림해 필요한 최소치만 배정합니다. 미배정 지분은 별도 협의가 필요합니다. 상한 내 수익안은 기존 목표를 유지하고 신규사별 상한까지 적용 가능한 조합 중 추가 채용 0~200명을 비교합니다. 일부 회사만 우선 배정하려면 직접 설정을 사용하세요.</p>
    <p>주 15시간 이상 개근과 1년 이상 근속을 가정해 주휴와 퇴직금을 반영합니다. 월 유급시간은 올림합니다. 보험은 전원 가입 추정치입니다. 장려금은 추가 실인원에서 미지급 인원을 뺀 뒤 월 임금의 60%와 지급 상한 중 낮은 금액을 적용합니다.</p>
    <p>세후는 12개월 유지와 일반법인 과표 2억 원까지 11%, 초과분 22%를 가정한 증분입니다. 세액감면은 제외합니다. 산입·장려금·지분은 계약 전 공단과 검토하세요.</p></details>`;
  root.replaceChildren(box);
  const find=s=>box.querySelector(s);

  const output=find('.ps-result'),options=find('.ps-options'),unit=find('.ps-unit');
  const titles=['상한 내 전원 충족','상한 내 수익 비교','상한 해제 전원 충족','직접 설정'];
  const lines=rows=>rows.map(([k,v])=>`<div class="ps-line"><span>${k}</span><strong>${won(v)}</strong></div>`).join('');
  let selected=2;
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
      <details><summary>참여 후 합산 인원 조정</summary><p>모회사 상시근로자 수에 더해질 태장 근로자 예상치입니다. 지분 변경 시 직접 확인하세요.</p>
        ${fields([head('added'+id,'추가 상시인원 (명)',0)])}</details>
      <div class="ps-need" aria-live="polite"></div>`;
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
  function render(){
    const inputs=[...box.querySelectorAll('input[name]')];
    const byName=Object.fromEntries(inputs.map(i=>[i.name,i]));
    const x={existingCount:existing.length};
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
    const names=[...existing],targets=existing.map((_,i)=>x['target'+i]);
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
      targets.push(invalid?0:need);
      if(invalid){
        result.textContent=staff<1?'상시근로자 수를 입력하세요.':'상시인원과 직접 고용 산입을 확인하세요.';
        if(staff||direct||added)error ||= title+' 입력값을 확인하세요.';
      }else{
        result.innerHTML=`<span>의무 ${before}명${added?' → '+after+'명':''}</span><span>직접 ${direct}명</span><strong>태장 필요 ${need}명</strong>`;
        if(staff<50)result.textContent+=' · 50인 미만, 참여 요건 확인 필요';
      }
    });
    find('.ps-more').hidden=rows.length<2;
    find('.ps-total').textContent=error?'입력 확인 필요':rows.length?'신규 필요 '+sum(targets.slice(existing.length))+'명 · 기존 목표 '+sum(targets.slice(0,existing.length))+'명':'신규 회사를 추가해 주세요.';
    if(x.credit>x.actual*2)error ||= '산입인원이 실인원의 두 배를 초과합니다. 현재 태장 현황을 확인하세요.';
    find('.ps-error').textContent=error;
    if(error){
      unit.replaceChildren();
      options.replaceChildren();
      output.textContent=error;
      return;
    }
    const w=worker(x);
    const models=compare(x,targets,w);
    const timeWarning=x.multiplier===2&&x.hours*x.days*365/84<60;
    const expanded=unit.querySelector('details')?.open;
    unit.innerHTML=`<section class="mcd-panel"><h3>근로자 1인당 월 비용</h3>
      ${lines([['회사 총부담',w.cost],['장려금 지급 시 실부담',w.cost-w.grant]])}
      <details><summary>급여와 보험료 상세</summary>${lines([
        ['급여 · 유급 '+w.paid+'시간',w.wage],...['국민연금','건강보험','장기요양','고용보험','산재보험'].map((v,i)=>[v,w.premiums[i]]),
        ['퇴직급여 충당',w.retirement],['복리후생·관리·예비비',x.welfare+x.material+x.reserve],['장려금 1인 예상',w.grant]
      ])}</details><p>중증 2배 산입은 월 소정근로 60시간 이상 등 요건을 매월 확인하세요.</p></section>`;
    if(expanded)unit.querySelector('details').open=true;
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
    output.innerHTML=`<section class="mcd-panel"><h3>${titles[selected]} · 채용 후 실인원 ${x.actual+m.n}명 · 산입 ${m.total}명</h3>
      <p>목표 ${sum(targets)}명 중 ${m.billed}명 충족 · 기업 지분 ${pct(m.used)} · 미배정 ${pct(m.free)}</p>
      ${above.length?`<p class="ps-note">지분 상한 초과 · ${above.join(', ')}</p>`:''}
      ${gaps.length?`<p class="ps-note">${gaps.join(', ')} 부족 · 직접 고용이나 추가 출자 후 합산 의무인원을 다시 확인하세요.</p>`:''}
      <div class="ps-scroll"><table><thead><tr><th>참여기업</th><th>목표</th><th>지분</th><th>산입</th><th>부족</th><th>월 용역비</th></tr></thead>
      <tbody>${names.map((name,i)=>`<tr><th>${name}</th><td>${targets[i]}</td><td>${pct(m.shares[i])}</td><td>${m.applied[i]}</td><td>${m.gaps[i]}</td><td>${won(m.applied[i]*x.price)}</td></tr>`).join('')}</tbody></table></div>
      ${selected===3?'':'<button class="button" type="button">이 안을 직접 조정</button>'}</section>
      <section class="mcd-panel"><h3>기준 월 대비 예상 손익</h3>${lines([
        ...(byName.currentCost.value&&byName.currentGrant.value?[['현재 월 세전이익',x.baseline+x.currentGrant-x.currentCost],['계획 월 세전이익',x.baseline+x.currentGrant-x.currentCost+m.profit]]:[]),
        ['계획 월매출',m.sales],['월매출 증감',m.increase],['추가 고용장려금 · '+m.eligible+'명',m.grant],
        ['추가 인건비·운영비',-m.expense],['장려금 제외 월 세전 증감',m.profit-m.grant],['월 세전 증감',m.profit],
        ['연 세전 증감',m.profit*12],['연 법인세·지방세 영향',m.after-m.profit*12],['연 세후 증감',m.after]
      ])}</section>`;
    const adjust=output.querySelector('button');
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
    options.children[selected].focus({preventScroll:true});
  };
  box.oninput=e=>{
    if(e.target.hasAttribute('data-money'))formatAmount(e.target);
    if(e.target.closest('.ps-manual'))selected=3;
    render();
  };
  render();
}
