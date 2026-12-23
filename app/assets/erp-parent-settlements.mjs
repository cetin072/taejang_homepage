const roles={referral:'소개',sales:'성사',support:'공동영업 지원',management:'관리',renewal:'갱신 기여'};
const purposes={new:'신규',expansion:'증원',renewal:'갱신'};
const month=value=>value?.slice(0,7)||'월 미확인';
const index=rows=>new Map(rows.map(row=>[row.id,row]));
const lineKey=row=>[row.agreement_id,row.sale_id,row.agent_id].join('/');
const directionName=direction=>direction==='recover'?'회수':'지급';
const payable=(line,direction,amount)=>line&&!line.blocked&&
 Number(direction==='recover'?line.overpaid:line.amount-line.paid)===amount;

export async function mountParentSettlements(panel,ui){
 const {el,btn,field,formStart,clearEditor,report,rpc,run,money,today,prospectId,canAct,master}=ui;
 const title=el('h3','모회사 영업보상');
 title.tabIndex=-1;
 const filters=el('div','','erp-fields app-authoring');
 const period=field(filters,'service_month','용역월','month');
 const stage=field(filters,'settlement_stage','처리 단계','select','',[
  ['','전체'],['ready','승인 전'],['pending','지급·회수 대기'],['history','완료·취소 이력'],['blocked','조건 확인']
 ]);
 const result=el('div','','erp-compensation-results');
 const notice=el('p','','message');
 notice.setAttribute('role','status');
 const refresh=btn('보상 다시 조회',()=>void run(load));
 filters.append(refresh);
 const read=()=>rpc('erp_sales_parent_compensation',{p_prospect_id:prospectId});
 const help=text=>el('p',text,'help');
 if(prospectId){
  const all=el('a','전체 회사 정산 보기','button');
  all.href='?view=erp_sales.manage';
  filters.append(all);
 }
 panel.replaceChildren(title,help('용역월별 약정에 따라 승인하고 실제 지급·회수 결과를 기록합니다. 송금이나 세금계산서 발행은 실행하지 않습니다.'),filters,notice,result);
 let data;
 async function load(){
  notice.textContent='보상 내역을 조회하고 있습니다.';
  result.replaceChildren();
  data=null;
  try{
   const next=await read();
   if(!panel.isConnected)return;
   data=next;
   render();
  }catch{
   data=null;
   result.replaceChildren();
   notice.textContent='보상 내역을 확인하지 못했습니다. 보상 다시 조회를 눌러 주세요.';
  }
  return title;
 }
 function render(){
  if(!data)return;
  const agreements=index(data.agreements),companies=index(data.companies),agents=index(data.agents),contracts=index(data.contracts);
  const lines=new Map(data.lines.map(line=>[lineKey(line),line]));
  const pending=new Set(data.payouts.filter(row=>!row.outcome).map(lineKey));
  const cards=[];
  result.replaceChildren();
  function card(row,line,status,category,direction,amount,action){
   const agreement=agreements.get(row.agreement_id);
   const company=companies.get(agreement?.prospect_id);
   if(prospectId&&agreement?.prospect_id!==prospectId)return;
   const serviceMonth=month(row.sales_month||line?.sales_month);
   if(period.value&&period.value!==serviceMonth||stage.value&&stage.value!==category)return;
   const contract=contracts.get(agreement?.contract_id);
   const participant=agreement?.participants?.find(item=>item.agent_id===row.agent_id);
   const agent=agents.get(row.agent_id);
   const name=company?.party_name||company?.name||'법인 미확인';
   const person=agent?.name||'영업자 미확인';
   const role=participant?.roles.map(value=>roles[value]||value).join('·')||'역할 미확인';
   const terms=(contract?.title||'계약 미확인')+' · '+(purposes[agreement?.purpose]||'')+' 약정 v'+(agreement?.version??'—');
   const heading=serviceMonth+' · '+name+' · '+person;
   const article=el('article','','erp-compensation-card');
   const summary=el('div','','erp-compensation-summary');
   summary.append(el('h4',heading),el('strong',status+' · '+money(amount)));
   article.append(summary,help(terms+' · '+role+' · '+(participant?.share??'—')+'%'));
   const due=row.due_on||line?.due_on;
   const facts=el('dl');
   function fact(label,value){const item=el('div');item.append(el('dt',label),el('dd',value));facts.append(item);}
   fact('예정일',due||'미정');
   const basis=category==='history'?row.calculation||line:line;
   if(basis){
    fact(category==='history'?'승인 당시 실수금':'실수금',money(basis.net_received));
    fact('산정 기준액',money(basis.basis_amount));
    fact('배분액',money(basis.amount));
    fact('기지급',money(basis.paid));
    if(category!=='history')fact('승인 후 대기액',money(basis.pending));
   }
   article.append(facts);
   if(category==='blocked')article.append(help(line.blocked||'수금 조건과 기존 승인 내역을 확인하세요.'));
   const linked=company&&contract&&participant&&agent;
   const mustCancel=category==='pending'&&(!linked||!payable(line,direction,amount));
   if(mustCancel)article.append(help((!linked?'거래처·계약 또는 영업자 연결을 확인할 수 없습니다.':line?.blocked||'현재 정산액과 승인액이 다릅니다.')+' · 승인 취소 후 다시 확인하세요.'));
   const detail=el('details');
   detail.append(el('summary','약정과 처리 근거'));
   if(agreement){
    const rule=agreement.method==='percent'?agreement.value+'%':money(agreement.value)+' · 전액 수금 시';
    detail.append(help((agreement.group_type==='internal'?'내부':'외부')+' · '+rule+' · '+(agreement.cycle==='monthly'?'매월':'일시')+' · '+month(agreement.start_month)+' ~ '+month(agreement.end_month)),
     help('약정 근거 '+(agreement.reason||'—')+' · 기여 '+(participant?.contribution||'—')),
     help('세무 검토 '+(agreement.tax_evidence||'—')+' · 약정 ID '+agreement.id));
   }
   if(row.id){
    if(row.calculation)detail.append(help('승인 당시 실수금 '+money(row.calculation.net_received)+' · 산정 기준액 '+money(row.calculation.basis_amount)+' · 배분액 '+money(row.calculation.amount)));
    detail.append(help('세무 구분 '+row.tax_category+' · 승인 '+row.approved_at+' · 승인자 '+row.approved_by),
     help('승인·조정 근거 '+row.approval_evidence+' · 기록 ID '+row.id));
    if(row.outcome)detail.append(help(status+' '+row.outcome_on+' · 처리자 '+row.outcome_by+' · '+row.outcome_evidence));
   }
   detail.append(help('매출 ID '+row.sale_id));
   article.append(detail);
   const actions=el('div','','erp-actions');
   if(action&&canAct()&&Number.isSafeInteger(amount)&&amount>0){
    const open=(type,label)=>edit({row,heading,terms,role,direction,amount,type,label,due,line});
    if(linked&&!mustCancel)actions.append(btn(action,()=>open(category==='ready'?'approve':'paid',action),true));
    if(category==='pending')actions.append(btn('승인 취소',()=>open('cancel','승인 취소')));
   }
   if(company){
    const link=el('a','유치 현황·약정 보기','button');
    link.href='?view=crm.parent_pipeline&compensation='+encodeURIComponent(company.id);
    actions.append(link);
   }
   for(const button of [master('party',company?.party_id),master('agent',row.agent_id)])if(button)actions.append(button);
   article.append(actions);
   cards.push({article,due:due||'9999',category});
  }
  for(const row of data.payouts){
   const verb=directionName(row.direction);
   const status=row.outcome==='cancelled'?verb+' 승인 취소':verb+(row.outcome?' 완료':' 대기');
   card(row,lines.get(lineKey(row)),status,row.outcome?'history':'pending',row.direction,Number(row.amount),row.outcome?null:'실제 '+verb+' 확인');
  }
  for(const line of data.lines){
   if(pending.has(lineKey(line))||Number(line.pending)>0)continue;
   const recover=Number(line.overpaid)>0;
   const amount=Number(recover?line.overpaid:line.available);
   if(!line.blocked&&amount===0&&Number(line.paid)>0)continue;
   const ready=!line.blocked&&amount>0;
   card(line,line,ready?(recover?'초과 지급':'지급 예정'):'조건 확인',ready?'ready':'blocked',
    recover?'recover':'pay',ready?amount:Number(line.amount),ready?(recover?'회수 승인':'지급 승인'):null);
  }
  const order=['pending','ready','blocked','history'];
  cards.sort((a,b)=>order.indexOf(a.category)-order.indexOf(b.category)||a.due.localeCompare(b.due));
  const scope=prospectId?(companies.get(prospectId)?.name||'선택한 회사')+' · ':'';
  notice.textContent=scope+(cards.length?'보상 내역 '+cards.length+'건':'해당하는 보상 내역이 없습니다.');
  if(prospectId&&!cards.length&&companies.has(prospectId)){
   const back=el('a','유치 현황·약정 보기','button');
   back.href='?view=crm.parent_pipeline&compensation='+encodeURIComponent(prospectId);
   result.append(back);
  }
  result.append(...cards.map(item=>item.article));
 }
 function edit({row,heading,terms,role,direction,amount,type,label,due,line}){
  if(!canAct()||!panel.isConnected)return;
  const parts=formStart('모회사 영업보상 · '+label);
  if(!parts)return;
  const {f,grid}=parts;
  const verb=directionName(direction);
  const approval=type==='approve',paid=type==='paid';
  const id=approval?crypto.randomUUID():row.id;
  const summary=el('div','','erp-compensation-context');
  summary.append(el('strong',heading),help(terms+' · '+role),help(verb+'액 '+money(amount)+' · 예정일 '+(due||'미정')));
  if(line)summary.append(help('실수금 '+money(line.net_received)+' · 산정 기준액 '+money(line.basis_amount)));
  if(!approval)summary.append(help('세무 구분 '+row.tax_category+' · 승인 근거 '+row.approval_evidence));
  f.insertBefore(summary,grid);
  let tax,date,actual;
  if(approval){
   tax=field(grid,'tax_category','세무 구분','text','',[],true);
   tax.maxLength=100;
   tax.placeholder='세무 검토 결과 입력';
  }else{
   if(paid){
    actual=field(grid,'amount','실제 '+verb+'액 (원)','number','',[],true);
    actual.min=actual.max=String(amount);
    actual.step='1';
   }
   date=field(grid,'on',paid?'실제 '+verb+'일':'승인 취소일','date',today(),[],true);
   date.max=today();
   if(row.approved_at)date.min=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul'}).format(new Date(row.approved_at));
  }
  const evidence=field(grid,'evidence',approval?'승인·조정 근거':paid?(direction==='recover'?'회수 증빙':'송금 증빙'):'승인 취소 사유','textarea','',[],true);
  evidence.placeholder='증빙 문서 번호 또는 확인 근거';
  evidence.maxLength=500;
  const actions=el('div','','erp-actions');
  const save=el('button',label+' 기록','button primary');
  save.type='submit';
  const close=btn('닫기',()=>clearEditor());
  close.dataset.erpEditorClose='';
  const recheck=btn('닫고 최신 이력 조회',()=>{if(clearEditor())void run(load);});
  actions.append(save,close);
  f.append(help(paid?'승인액과 같은 금액만 기록합니다. 실제 처리 결과를 확인하세요.':'운영총괄의 처리 근거가 이력에 남습니다.'),actions);
  f.addEventListener('submit',event=>{
   event.preventDefault();
   if(!canAct()||!panel.isConnected||save.hidden||save.disabled||!f.reportValidity())return;
   if(!evidence.value.trim()||tax&&!tax.value.trim()){
    report('처리 근거와 세무 구분을 확인해 주세요.',true);return;
   }
   const payload={action:type,evidence:evidence.value.trim()};
   if(approval)Object.assign(payload,{agreement_id:row.agreement_id,sale_id:row.sale_id,agent_id:row.agent_id,amount,direction,tax_category:tax.value.trim()});
   else payload.on=date.value;
   if(paid)payload.amount=Number(actual.value);
   if(!window.confirm(heading+' · '+money(amount)+'\n'+label+' 내역을 남길까요? 송금은 실행되지 않습니다.'))return;
   void run(async()=>{
    try{
     const latest=await read();
     if(!canAct()||!panel.isConnected||!f.isConnected)return;
     const current=latest.lines.find(item=>lineKey(item)===lineKey(row));
     const agreement=latest.agreements.find(item=>item.id===row.agreement_id);
     const linked=agreement&&latest.contracts.some(contract=>contract.id===agreement.contract_id&&
      latest.companies.some(company=>company.id===agreement.prospect_id&&company.party_id===contract.party_id));
     const valid=approval
      ?current&&!current.blocked&&Number(current.pending)===0&&current.due_on===row.due_on
       &&Number(current.net_received)===Number(row.net_received)&&Number(current.basis_amount)===Number(row.basis_amount)
       &&Number(direction==='recover'?current.overpaid:current.available)===amount
       &&!latest.payouts.some(item=>lineKey(item)===lineKey(row)&&!item.outcome)
      :(!paid||payable(current,direction,amount))&&latest.payouts.some(item=>item.id===id&&!item.outcome&&item.direction===direction&&Number(item.amount)===amount);
     if(!valid||type!=='cancel'&&!linked){
      save.hidden=true;
      data=latest;render();
      report('내역이 변경되어 저장하지 않았습니다. 필요한 근거를 복사한 뒤 닫고 최신 내역을 확인하세요.',true);
      const select=btn('근거 선택',()=>{evidence.focus();evidence.select();});
      actions.append(select,recheck);
      return select;
     }
     await rpc('erp_sales_parent_settle',{p_id:id,p_data:payload});
    }catch(error){
     if(!f.isConnected||!panel.isConnected)return;
     const reasons={
      ERP_PARENT_SETTLE_RECALCULATE:'정산액이 변경되었습니다. 최신 이력을 조회한 뒤 승인액과 수금 조건을 확인하세요.',
      ERP_PARENT_OUTCOME_DATE:'승인일부터 오늘 사이의 날짜를 입력하세요.',
      ERP_PARENT_TAX_DIRECTION:'세무 구분과 지급·회수 구분을 확인하세요.',
      ERP_PARENT_SETTLE_INPUT:'처리 근거를 500자 이내로 입력하세요.',
      ERP_FORBIDDEN:'운영총괄의 지급 승인 권한을 확인하세요.'
     };
     report(reasons[error?.message]||'처리 결과를 확인하지 못했습니다. 재시도 전에 최신 이력을 조회하세요.',true);
     actions.append(recheck);
     return;
    }
    if(!panel.isConnected||!f.isConnected)return;
    f.dataset.dirty='false';clearEditor();
    await load();report(label+' 내역을 저장했습니다.');
    return title;
   });
  });
 }
 period.addEventListener('change',render);
 stage.addEventListener('change',render);
 await load();
}
