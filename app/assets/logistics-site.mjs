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
  b.disabled=true;
  try{await run();}
  catch{if(parent.isConnected)parent.append(node('p','처리 여부를 확인해 주세요. 연결 상태나 권한을 확인한 후 다시 시도하세요.'));}
  finally{b.disabled=false;}
 };
 parent.append(b);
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
    [r.mode==='export'?'배대지 발송':'쇼핑몰 출고',r.qty+'건',C.BOXES[r.box],(r.ship+1)+'구간',r.repack&&'재포장',r.height&&'높이 조절',r.label&&'송장'].filter(Boolean).join(' · ')));
   action(box,'견적 초안 불러오기',()=>load(r));
   action(box,'처리 완료',async()=>{
    if(!confirm('이 문의를 미처리 목록에서 제외할까요?'))return;
    await rpc('close',row.id);box.remove();
   });
   panel.append(box);
  }
 }catch{panel.append(node('p','문의함을 불러오지 못했습니다. 연결과 권한을 확인하세요.'));}
}

export async function members(host,rpc,customers){
 const panel=node('section','');panel.className='lg-panel';host.append(panel);
 panel.append(node('h3','회원 승인'),node('p','신청 상호는 고객이 입력한 값입니다. 기존 거래처 연락처로 본인을 확인한 뒤 연결하세요. 승인하면 지난 거래와 확정 견적도 공개됩니다.'));
 try{
  const rows=await rpc('members');
  if(!rows.length)panel.append(node('p','신청한 회원이 없습니다.'));
  for(const row of rows){
   const card=node('article','');card.className='lg-card';
   const current=customers.find(c=>c.id===row.customer_id);
   card.append(node('h4',row.company+' · '+row.email),node('p',({approved:'승인 · '+(current?.name||'연결됨'),blocked:'거절 또는 중지',pending:'승인 대기'})[row.status]));
   async function decide(action,id){
    card.inert=true;
    try{
     await rpc(action,row.uid,id);
     if(panel.isConnected){panel.remove();await members(host,rpc,customers);}
    }finally{card.inert=false;}
   }
   if(!current&&row.status!=='approved'){
    const select=node('select','');select.setAttribute('aria-label','연결할 ERP 고객');
    select.add(new Option('거래처를 직접 선택하세요',''));
    for(const c of customers)select.add(new Option(c.name,c.id));
    card.append(select);
    action(card,'연결 승인',async()=>{
     const c=customers.find(c=>c.id===select.value);
     if(!c){select.focus();return;}
     if(confirm(row.email+' 회원에게 '+c.name+' 거래처의 전체 이용 내역과 견적서를 공개할까요?'))await decide('approve',c.id);
    });
   }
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
  panel.append(node('h3','충전 관리 · 미처리 '+pending.length+'건'),
   node('p','입금 예정 합계 '+won(pending.reduce((sum,r)=>sum+r.principal,0))+' · 보너스 제외'),
   node('p','신청 당시 계좌에서 입금자와 실제 입금액을 대조한 뒤 승인하세요. 같은 송금을 수동 충전과 중복 처리하지 마세요.'));
  const settings=node('details','');
  settings.append(node('summary',bank?'현재 입금계좌 · '+bankText(bank):'입금계좌 미등록 · 고객 신청 중지'));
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
  panel.append(settings);
  const history=node('details','');history.append(node('summary','처리 내역 '+(rows.length-pending.length)+'건'));
  const states={reported:'입금 확인 요청',waiting:'입금 대기',review:'확인 필요',approved:'충전 완료',cancelled:'취소',reversed:'충전 정정'};
  for(const r of rows){
   const card=node('article','');card.className='lg-card';
   card.append(node('h4','#'+r.number+' · '+r.name+' · '+states[r.status]),
    node('p',new Date(r.created).toLocaleString('ko-KR')+' · 입금자 '+r.payer+' · '+bankText(r.bank)),
    node('strong','입금 '+won(r.principal)+' + 보너스 '+won(r.bonus)+' = '+won(r.principal+r.bonus)));
   if(r.reviewed)card.append(node('p',r.reviewer+' · '+new Date(r.reviewed).toLocaleString('ko-KR')));
   if(!pending.includes(r)){history.append(card);continue;}
   const field=node('label','실제 입금액 (원)'),input=node('input','');
   input.inputMode='numeric';field.append(input);card.append(field);
   async function decide(cmd,message){
    if(!confirm(message))return;
    card.inert=true;
    try{await rpc('topup.'+cmd,r.id,cmd==='approve'?input.value:null);await refresh();}
    finally{card.inert=false;}
   }
   action(card,'입금 확인 · 충전 승인',async()=>{
    if(input.value!==String(r.principal)){alert('실제 입금액이 신청액과 일치해야 합니다.');input.focus();return;}
    await decide('approve',r.name+' · '+r.payer+' 입금 '+won(r.principal)+' 확인\n보너스 포함 '+won(r.principal+r.bonus)+'을 충전할까요?');
   });
   if(r.status!=='review')action(card,'확인 필요',()=>decide('review','입금 정보 확인이 필요한 신청으로 표시할까요?'));
   action(card,'신청 취소',()=>decide('cancel','실제 입금 여부를 확인하셨나요? 신청 취소는 계좌 환불을 처리하지 않습니다.'));
   panel.append(card);
  }
  panel.append(history);
 }catch{panel.append(node('p','충전 관리 정보를 불러올 수 없습니다. 새로고침해 주세요.'));}
}
