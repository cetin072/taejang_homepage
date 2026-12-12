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
