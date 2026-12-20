export function fromInquiry(C,settings,r){
 const draft=C.draft(settings);
 draft.dropoff='';
 for(const line of draft.lines){
  line.quantity=0;
  if(line.key==='innerBox'){
   line.option=r.box;line.unitPrice=settings.boxes[r.box];line.quantity=r.qty;
  }
  if(line.key==='ship'){
   line.option='ship-'+r.ship;line.unitPrice=settings.shipping[r.ship];line.quantity=r.qty;
  }
  if((line.key==='repack'&&r.repack)||(line.key==='individualLabel'&&r.label))line.quantity=r.qty;
 }
 if(r.insert){
  const [option,label,unitPrice,unit]=C.ADDONS.find(([key])=>key==='insert');
  draft.lines.push({key:'extra-'+crypto.randomUUID(),stage:5,kind:'extra',quantity:r.qty,label:label+' ('+unit+')',unitPrice,option});
 }
 if(r.height)draft.lines.push({key:'extra-'+crypto.randomUUID(),stage:5,label:'박스 높이 조절 재포장',kind:'extra',
  quantity:r.qty,unitPrice:C.optionalRate(settings,'boxHeightRepack'),option:'box-height-repack'});
 return draft;
}

function node(tag,text){
 const n=document.createElement(tag);n.textContent=text;return n;
}
function action(parent,label,run){
 const b=node('button',label);b.type='button';b.className='lg-btn';
 b.onclick=async()=>{
  if(b.disabled)return;
  b.disabled=true;
  try{await run();}
  catch{if(parent.isConnected)parent.append(node('p','처리 여부를 확인해 주세요. 연결 상태나 권한을 확인한 후 다시 시도하세요.'));}
  finally{b.disabled=false;}
 };
 parent.append(b);
 return b;
}
export async function inbox(host,rpc,load,C){
 const panel=node('section','');panel.className='lg-panel';host.append(panel);
 panel.append(node('h3','홈페이지 문의 · 미처리 최근 100건'),node('p','고객이 보낸 접수번호를 대조하세요. 고객과 발송지는 직접 선택합니다.'));
 try{
  const rows=await rpc('list');
  if(!rows.length)panel.append(node('p','새 문의가 없습니다.'));
  for(const row of rows){
   const r=row.request,box=node('article','');box.className='lg-card';
   box.append(node('strong',row.id),node('p',new Date(row.created_at).toLocaleString('ko-KR')+' · '+
    [r.mode==='export'?'배대지 발송':'쇼핑몰 출고',r.qty+'건',C.BOXES[r.box],(r.ship+1)+'구간',r.repack&&'재포장',r.height&&'높이 조절',r.label&&'내부 서류·송장 추가 부착',r.insert&&'유입물 추가 작업 (인쇄물 동봉)'].filter(Boolean).join(' · ')));
   action(box,'견적 초안 불러오기',()=>load(r));
   action(box,'처리 완료',async()=>{
    if(!confirm('이 문의를 미처리 목록에서 제외할까요?'))return;
    await rpc('close',row.id);box.remove();
   });
   panel.append(box);
  }
 }catch{panel.append(node('p','문의함을 불러오지 못했습니다. 연결과 권한을 확인하세요.'));}
}

const appliedTime=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
export async function members(host,rpc,customers,read){
 const panel=node('section','');panel.className='lg-panel';host.append(panel);
 panel.append(node('h3','회원 승인'),node('p','신청자 본인을 먼저 확인하세요. 기존 고객은 등록된 연락처로 확인하세요.'));
 try{
  const rows=await rpc('members');
  if(!rows.length)panel.append(node('p','신청한 회원이 없습니다.'));
  for(const row of rows){
   const card=node('article','');card.className='lg-card lg-member';
   const current=customers.find(c=>c.id===row.customer_id);
   const applied=Date.parse(row.applied_at);
   const status=node('strong',({approved:'승인 · '+(current?.name||'연결됨'),blocked:'거절 또는 중지',pending:'승인 대기'})[row.status]);
   const head=node('div','');head.className='lg-toolbar';
   head.append(node('h4','신청 상호명 / 이름 · '+row.company),status);
   card.append(head,node('p','이메일 · '+row.email),node('p','신청일 · '+(Number.isFinite(applied)?appliedTime.format(applied)+' (한국시간)':'—')));
   const feedback=node('p','');feedback.setAttribute('role','status');feedback.className='lg-status error';feedback.hidden=true;
   function warn(message){feedback.textContent=message;feedback.hidden=false;}
   async function decide(cmd,proof){
    if(panel.inert)return;
    panel.inert=true;
    try{
     await rpc(cmd,row.uid,proof);
    }catch(error){
     const reason=String(error?.message||error);
     if(reason.includes('LOGISTICS_DUPLICATE_CUSTOMER'))warn('같은 이름의 고객이 이미 있습니다. 기존 고객을 확인하세요.');
     else if(reason.includes('LOGISTICS_INVALID'))warn('고객명을 1~60자로 입력하세요.');
     else if(reason.includes('STALE'))warn('이미 처리된 신청입니다. 새로고침해 주세요.');
     else warn('처리 결과를 확인하지 못했습니다. 새로고침 후 승인 상태를 확인하세요.');
     panel.inert=false;
     return;
    }
    if(!panel.isConnected)return;
    try{
     if(cmd==='approve_new')customers=(await read()).customers;
     if(panel.isConnected){panel.remove();await members(host,rpc,customers,read);}
    }catch{
     panel.inert=false;
     panel.replaceChildren(node('p','승인 완료 · 고객 목록은 새로고침해 주세요.'));
    }
   }
   if(!current&&row.status!=='approved'){
    const existing=node('div','');existing.className='lg-member-fields';
    const select=node('select','');select.setAttribute('aria-label','연결할 ERP 고객');
    select.add(new Option('거래처를 직접 선택하세요',''));
    for(const c of customers)select.add(new Option(c.name,c.id));
    existing.append(select);
    action(existing,'연결 승인',async()=>{
     const c=customers.find(c=>c.id===select.value);
     if(!c){warn('연결할 거래처를 선택하세요.');select.focus();return;}
     if(confirm(row.email+' 회원에게 '+c.name+' 거래처의 전체 이용 내역과 견적서를 공개할까요?'))await decide('approve',c.id);
    }).classList.add('lg-primary');
    if(row.status==='pending'){
     const choices=node('div','');choices.className='lg-actions';
     const fresh=node('div','');fresh.className='lg-member-fields';
     const label=node('label','신규 고객명'),input=node('input','');
     input.value=row.company;label.append(input);fresh.append(label);
     action(fresh,'등록 및 승인',async()=>{
      const name=input.value.trim();
      if(!name||[...name].length>60){warn(name?'고객명은 60자까지 입력하세요.':'고객명을 입력하세요.');input.focus();return;}
      if(confirm('신청자 본인을 확인하셨나요?\n'+row.email+'\n신규 고객 ‘'+name+'’ · 잔액 0원으로 등록하고 승인할까요?'))await decide('approve_new',name);
     }).classList.add('lg-primary');
     function choose(create){
      feedback.hidden=true;fresh.hidden=!create;existing.hidden=create;
      linked.setAttribute('aria-pressed',String(!create));added.setAttribute('aria-pressed',String(create));
     }
     const linked=action(choices,'기존 고객',()=>choose(false));
     const added=action(choices,'신규 고객',()=>choose(true));
     linked.disabled=!customers.length;choose(!customers.length);
     card.append(choices,fresh);
    }
    card.append(existing);
   }
   card.append(feedback);
   if(row.status!=='blocked')action(card,row.status==='approved'?'조회 중지':'가입 거절',async()=>{
    if(confirm(row.email+' 회원의 접근을 막을까요?'))await decide('block',null);
   });
   panel.append(card);
  }
 }catch{panel.append(node('p','신청 목록을 불러오지 못했습니다.'));}
}

const won=n=>n.toLocaleString('ko-KR')+'원';
const bankText=b=>[b.bank,b.account,b.holder].join(' · ');
export async function topups(host,rpc){
 const panel=node('section','');panel.className='lg-panel';host.append(panel);
 const refresh=async()=>{
  if(panel.isConnected){panel.remove();await topups(host,rpc);}
 };
 try{
  const {rows,bank,canEdit}=await rpc('topups');
  const pending=rows.filter(r=>['waiting','reported','review'].includes(r.status));
  panel.classList.add('lg-topups');
  const overview=node('div','');overview.className='lg-toolbar';
  overview.append(node('h3','미처리 '+pending.length+'건'),
   node('strong','입금 예정 '+won(pending.reduce((sum,r)=>sum+r.principal,0))));
  panel.append(overview);
  if(pending.length)panel.append(node('p','입금자와 금액을 대조하고, 수동 충전한 건은 다시 승인하지 마세요.'));
  const settings=node('details','');
  settings.append(node('summary',bank?'입금계좌 설정':'입금계좌 미등록 · 고객 신청 중지'));
  if(bank)settings.append(node("p",bankText(bank)));
  if(canEdit){
   const fields={};
   for(const [key,label] of [['bank','은행'],['account','계좌번호 (숫자만)'],['holder','예금주']]){
    const wrap=node('label',label),input=node('input','');
    input.value=bank?.[key]||'';fields[key]=input;wrap.append(input);settings.append(wrap);
   }
   action(settings,'입금계좌 저장',async()=>{
    const next=Object.fromEntries(Object.entries(fields).map(([k,i])=>[k,i.value.trim()]));
    if(!next.bank||!next.holder||!/^[0-9]{6,24}$/.test(next.account)){alert('은행, 계좌번호와 예금주를 확인하세요.');return;}
    if(!confirm(bankText(next)+'\n신규 신청부터 이 계좌를 안내할까요? 기존 신청의 계좌는 유지됩니다.'))return;
    await rpc('topup.bank',null,JSON.stringify(next));await refresh();
   });
  }
  if(!bank)panel.append(settings);
  const history=node('details','');history.append(node('summary','처리 내역 '+(rows.length-pending.length)+'건'));
  const states={reported:'입금 확인 요청',waiting:'입금 대기',review:'확인 필요',approved:'충전 완료',cancelled:'취소',reversed:'충전 정정'};
  for(const r of rows){
   const card=node('article','');card.className='lg-card';
   const title=node('div','');title.className='lg-toolbar';
   title.append(node('h4',r.name+' · #'+r.number),node('span',states[r.status]));
   const amounts=node('div','');amounts.className='lg-topup-amounts';
   for(const [label,value] of [['입금 예정',r.principal],['보너스',r.bonus],['총 충전액',r.principal+r.bonus]]){
    const item=node('div',label);item.append(node('strong',won(value)));amounts.append(item);
   }
   card.append(title,node('small',new Date(r.created).toLocaleString('ko-KR')),
    node('p','입금자 '+r.payer+' · '+bankText(r.bank)),amounts);
   if(r.reviewed)card.append(node('p',r.reviewer+' · '+new Date(r.reviewed).toLocaleString('ko-KR')));
   if(!pending.includes(r)){history.append(card);continue;}
   const field=node('label','실제 입금액 (원)'),input=node('input','');
   input.inputMode='numeric';input.placeholder='숫자만 입력';field.append(input);
   const actions=node('div','');actions.className='lg-topup-actions';
   card.append(field,actions);
   async function decide(cmd,message){
    if(!confirm(message))return;
    card.inert=true;
    try{await rpc('topup.'+cmd,r.id,cmd==='approve'?input.value:null);await refresh();}
    finally{card.inert=false;}
   }
   action(actions,'충전 승인',async()=>{
    if(input.value!==String(r.principal)){alert('실제 입금액이 신청액과 일치해야 합니다.');input.focus();return;}
    await decide('approve',r.name+' · '+r.payer+' 입금 '+won(r.principal)+' 확인\n보너스 포함 '+won(r.principal+r.bonus)+'을 충전할까요?');
   }).classList.add('lg-primary');
   if(r.status!=='review')action(actions,'확인 필요',()=>decide('review','입금 정보 확인이 필요한 신청으로 표시할까요?'));
   action(actions,'신청 취소',()=>decide('cancel','실제 입금 여부를 확인하셨나요? 신청 취소는 계좌 환불을 처리하지 않습니다.'));
   panel.append(card);
  }
  panel.append(history);
  if(bank)panel.append(settings);
 }catch{panel.append(node('p','충전 관리 정보를 불러올 수 없습니다. 새로고침해 주세요.'));}
}
