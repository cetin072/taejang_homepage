const seats={office:'운영·홍보',shipping:'물류',field:'현장지원',director:'전무'};
const stages={new:'인수 대기',doing:'진행 중',decision:'결정 요청',issue:'문제 보고',review:'결과 검토',closed:'완료',idea:'개선 제안',declined:'미채택'};
const frequencies={daily:'매 근무일',weekly:'매주',monthly:'매월'};
const weekdays={1:'월요일',2:'화요일',3:'수요일',4:'목요일',5:'금요일'};
const cycle=r=>r.frequency==='weekly'?'매주 '+weekdays[r.slot]:r.frequency==='monthly'?'매월 '+r.slot+'일':frequencies.daily;
const isIdea=t=>['idea','declined'].includes(t.stage);
const finished=t=>['closed','declined'].includes(t.stage);
const summary=t=>isIdea(t)?'제안한 실행 기한 '+t.due:(t.rule_id?'반복 · ':'')+modes[t.requires_review];
const modes={false:'담당자 완료 시 자동 종결',true:'전무 검토 후 종결'};
const kstDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'});
// board.today is a Seoul calendar date supplied by team_desk_v1.
const tomorrow=today=>new Date(Date.parse(today)+86400000).toISOString().slice(0,10);
const ordinary=t=>['new','doing'].includes(t.stage);
export function priorityTasks(board,pinned){
 const next=tomorrow(board.today);
 return board.tasks.filter(t=>!finished(t)&&!isIdea(t)&&(
  board.seat!=='director'||!ordinary(t)||!t.due||t.due<=next||pinned(t.id)
 ));
}
const overdue=(t,today)=>!finished(t)&&!isIdea(t)&&!!t.due&&t.due<today;
export function directorReviewTasks(board){
 if(board.seat!=='director')return [];
 const noon=Date.parse(board.today+'T12:00:00+09:00');
 const midnight=Date.parse(tomorrow(board.today)+'T00:00:00+09:00');
 return board.tasks.filter(t=>{
  if(t.stage==='decision'||overdue(t,board.today))return true;
  if(t.stage!=='issue')return false;
  // last_event is the latest stage transition, not an edit or a comment.
  const reported=Date.parse(t.last_event?.at);
  return reported>=noon&&reported<midnight;
 });
}
function noteHeading(t){
 if(['review','closed'].includes(t.stage))return '제출 결과 · ';
 if(t.stage==='issue')return '보고 내용 · ';
 return '최근 기록 · ';
}
function taskNote(t){
 return (['review','closed'].includes(t.stage)&&t.result_note)||t.last_event.note||'';
}
const questions={body:'요즘 몸은 좀 어떠세요?',work:'일하는 건 어떠세요? 어려운 거 있어요?',wish:'회사에 바라는 점 있으세요?',extra:'그 밖에 하고 싶은 말씀 있으세요?'};
const el=(tag,label='',className='')=>Object.assign(document.createElement(tag),{textContent:label,className});
const localTime=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,16);
const rpc=(op,data={})=>window.TaejangApp.rpc('team_desk_v1',{op,data});
function field(form,key,title,type='text',choices=null,required=true){
 const label=el('label',title), input=el(choices?'select':type==='textarea'?'textarea':'input');
 if(choices)for(const [value,name] of Object.entries(choices))input.add(new Option(name,value));
 else if(type!=='textarea')input.type=type;
 input.name=key; input.required=required;
 label.append(input);form.append(label);return input;
}
const options=values=>Object.fromEntries(['',...values].map(v=>[v,v||'선택하세요']));
function button(label,run,primary=false){
 const b=el('button',label,'button'+(primary?' primary':''));
 b.type='button';b.onclick=run;return b;
}
// Never upload the source file or its location metadata. Bound both dimensions and bytes.
async function resultJpeg(file){
 if(!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size>20*1024*1024)throw Error('INVALID_PHOTO');
 const image=await createImageBitmap(file);
 try{
  const canvas=el('canvas'),ctx=canvas.getContext('2d');
  for(const side of [1440,1024,768,512]){
   const ratio=Math.min(1,side/Math.max(image.width,image.height));
   canvas.width=Math.max(1,Math.round(image.width*ratio));
   canvas.height=Math.max(1,Math.round(image.height*ratio));
   ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
   ctx.drawImage(image,0,0,canvas.width,canvas.height);
   for(const quality of [.84,.66]){
    const url=canvas.toDataURL('image/jpeg',quality);
    if(url.startsWith('data:image/jpeg;base64,')&&atob(url.split(',')[1]).length<=200000)return url;
   }
  }
  throw Error('INVALID_PHOTO');
 }finally{image.close()}
}
export async function mountDesk(anchor){
 const app=window.TaejangApp;
 const identity=()=>app.getAccessContext?.();
 const uid=identity()?.id;
 if(!anchor.isConnected||!uid||identity().role_simulation?.active)return;
 const roleKey=()=>JSON.stringify(['actual_roles','effective_roles'].map(key=>
  (identity()?.[key]||[]).map(role=>role.code??role).sort()));
 const roles=roleKey();
 const root=el('section','','tdesk'),bar=el('div','','tdesk-bar');
 const dialog=el('dialog','','tdesk-window'),body=el('div'),msg=el('p');
 msg.setAttribute('role','status'); dialog.setAttribute('aria-label','업무 및 면담 관리');
 root.hidden=true;root.setAttribute('aria-label','팀 업무');anchor.after(root);
 const feedback=el('div','','td-feedback');feedback.setAttribute('role','status');
 root.append(feedback,bar,dialog);
 if(!document.getElementById('tdesk-style')){
  const css=el('link');css.rel='stylesheet';css.id='tdesk-style';css.href='/app/assets/team-desk.css';document.head.append(css);
 }
 let board,busy=false,dirty=false,previousTask;
 const care=(op,data={})=>app.rpc('field_desk_v1',{op,data});
 const valid=()=>root.isConnected&&app===window.TaejangApp&&uid===identity()?.id&&identity()?.account_status==='active'&&!identity()?.role_simulation?.active&&roles===roleKey();
 const dispose=()=>{dialog.close();root.remove();observer.disconnect();events.abort()};
 const observer=new MutationObserver(()=>{if(!root.isConnected)dispose()});
 observer.observe(root.parentNode,{childList:true});
 const events=new AbortController();
 for(const e of ['taejang-app-ready','taejang-capabilities-changed','taejang-menu-authority-changed'])
  document.addEventListener(e,()=>{if(!valid())dispose()},{signal:events.signal});
 document.getElementById('logout-button')?.addEventListener('click',dispose,{signal:events.signal});
 window.addEventListener('pagehide',dispose,{signal:events.signal});
 const discard=el('div','','td-discard');
 discard.hidden=true;
 const finish=()=>{
  discard.hidden=true;
  body.hidden=false;closeButton.hidden=false;msg.textContent='';
  if(previousTask){
   const saved=previousTask;previousTask=null;
   closeButton.textContent='닫기';
   body.replaceChildren(...saved.nodes);dirty=saved.dirty;dialog.scrollTop=saved.scroll;
   saved.trigger.focus({preventScroll:true});
   return;
  }
  dialog.close();body.replaceChildren();dirty=false;
 };
 const resume=()=>{
  discard.hidden=true;body.hidden=false;closeButton.hidden=false;
  body.querySelector('textarea,input,select')?.focus();
 };
 discard.append(el('h2','작성 중인 내용이 있습니다.'),
  button('계속 작성',resume,true),button('저장하지 않고 닫기',finish));
 const close=()=>{
  if(busy){msg.textContent='처리 중입니다. 잠시 기다려 주세요.';return}
  if(!dirty)return finish();
  if(!discard.hidden)return resume();
  body.hidden=true;discard.hidden=false;closeButton.hidden=true;dialog.scrollTop=0;
  discard.querySelector('button').focus();
 };
 dialog.oncancel=e=>{e.preventDefault();close()};
 dialog.oninput=()=>{dirty=true};
 const closeButton=button('닫기',close);
 dialog.append(closeButton,msg,discard,body);
 function lock(value){
  busy=value;body.inert=value;bar.inert=value;
  for(const b of feedback.querySelectorAll('button'))b.disabled=value;
 }
 async function run(fn){
  if(busy||!valid())return;
  lock(true);msg.textContent='';
  try{await fn()}
  catch(e){
   if(!valid()||e?.code==='42501'){dispose();return}
   const error=e?.message==='PHOTO_CAPACITY'?'사진 보관 한도에 도달했습니다. 사진을 빼고 글만 등록할 수 있습니다.':
    e?.message==='INVALID_PHOTO'?'사진을 확인해 주세요. 다른 사진을 선택하거나 사진 없이 등록할 수 있습니다.':
    e?.message==='OVER_LIMIT'?'승인 한도를 넘었습니다. 변경 금액을 재상신해 주세요.':
    e?.message==='INVALID_RECEIPT'?'웹 주소나 카드번호 없이 증빙의 보관 위치만 적어 주세요.':
    e?.message==='INVALID'?'날짜와 입력 내용을 확인하세요. 카드번호 등 긴 숫자는 입력할 수 없습니다.':
    e?.message==='CHECKLIST_TYPE'?'체크리스트가 연결된 업무 분류는 바꿀 수 없습니다. 제목 앞의 분류를 확인하세요.':
    e?.message==='CHECKS_REQUIRED'?'완료 전 네 항목을 모두 확인해 주세요.':
    e?.code==='23505'?'이미 등록된 업무입니다. 새로고침 후 기존 업무를 열어 주세요.':
    e?.message==='UNSTAFFED'?'해당 팀에 연결된 재직자가 없습니다. 다른 담당을 선택하세요.':
    e?.message==='STALE'?'다른 담당자가 먼저 변경했습니다. 창을 닫고 최신 내용을 확인하세요.':'처리 결과를 확인하지 못했습니다. 다시 열어 저장 여부를 확인하세요.';
   if(dialog.open)msg.textContent=error;
   else if(board&&bar.childElementCount){
    const alert=el('div',error);alert.append(button('닫기',()=>alert.remove()));feedback.append(alert);
   }else{root.hidden=false;bar.replaceChildren(el('span','업무 현황을 불러오지 못했습니다.'),button('다시 시도',refresh))}
  }finally{if(!valid())dispose();else lock(false)}
 }
 function show(title){
  dirty=false;body.replaceChildren(el('h2',title));if(!dialog.open)dialog.showModal();dialog.scrollTop=0;
 }
 async function update(){
  const data=await rpc('board');
  if(!valid()||!data){dispose();return}
  if(board&&board.seat!==data.seat){filter='all';team='all'}
  board=data;
  root.hidden=false;
  root.dataset.ready='true';
  draw();
 }
 let filter='all',team='all',toolsOpen=false;
 // Browser preference only. No task content or RPC changes.
 const pinKey=id=>'team-desk:always:'+uid+':'+id;
 function pinned(id){
  try{return localStorage.getItem(pinKey(id))==='1'}catch{return false}
 }
 function pin(id,on){
  try{
   if(on)localStorage.setItem(pinKey(id),'1');
   else localStorage.removeItem(pinKey(id));
   return true;
  }catch{
   msg.textContent='이 브라우저에 항상 표시 설정을 저장하지 못했습니다.';
   return false;
  }
 }
 // Refresh a dashboard left open overnight without disturbing unsaved forms.
 const resumeDay=()=>{
  if(board&&!document.hidden&&!dialog.open&&board.today<kstDay.format(new Date()))refresh();
 };
 document.addEventListener('visibilitychange',resumeDay,{signal:events.signal});
 window.addEventListener('focus',resumeDay,{signal:events.signal});
 // The same transitions drive the dashboard and full history.
 function actionsFor(t){
  if(board.seat===t.seat){
   if(t.stage==='new')return {doing:'인수'};
   if(t.stage==='doing'){
    const submit=t.requires_review?{review:'결과 제출'}:{closed:'업무 완료'};
    return {...submit,decision:'결정 요청',issue:'문제 보고'};
   }
  }
  if(board.seat==='director'){
   if(t.stage==='idea')return {new:'업무로 채택',declined:'미채택'};
   if(t.stage==='decision'||t.stage==='issue')return {doing:'결정 전달'};
   if(t.stage==='review')return {closed:'완료 확인',doing:'보완 요청'};
  }
  return {};
 }
 // A director confirms a submitted result without another form. The RPC
 // rechecks the revision, actor and deadline on undo, even on stale tabs.
 function confirmReview(t){
  return run(async()=>{
   if(dialog.open)finish();
   const line=el('div'),status=el('span','완료 처리 중…');
   line.append(status);feedback.append(line);
   let receipt;
   try{
    receipt=await rpc('move',{id:t.id,revision:t.revision,stage:'closed',note:''});
   }catch(error){
    if(error?.code==='42501')throw error;
    status.textContent='완료 여부를 확인하지 못했습니다. 새로고침 후 확인해 주세요.';
    line.append(button('새로고침',()=>{line.remove();refresh()}));return;
   }
   if(!valid())return;
   // Render only the acknowledged transition. Waiting for another board
   // request would consume the server's short undo window.
   const closed={stage:'closed',note:'',at:receipt?.at||new Date().toISOString()};
   board.tasks=board.tasks.map(task=>task.id===t.id?
    {...t,stage:'closed',revision:t.revision+1,last_event:closed,events:[...t.events,closed]}:task);
   draw();
   status.textContent=t.title+' · 완료 확인 (10초 내 취소 가능)';
   const undo=button('실행 취소',()=>run(async()=>{
    clearTimeout(expiry);
    undo.remove();
    try{
     await rpc('move',{id:t.id,revision:t.revision+1,stage:'review',note:''});
     status.textContent=t.title+' · 검토 대기로 되돌렸습니다.';
    }catch(error){
     if(error?.code==='42501')throw error;
     status.textContent='취소 가능 시간이 지났거나 처리 결과가 변경되었습니다. 현재 상태를 확인해 주세요.';
    }
    setTimeout(()=>line.remove(),5000);
    await update();
   }));
   line.append(undo);
   const expiry=setTimeout(()=>line.remove(),10000);
   line.scrollIntoView({block:'nearest'});
  });
 }
 const purchases=(op,data={})=>app.rpc('purchase_desk_v1',{op,data});
 const money=n=>Number(n).toLocaleString('ko-KR')+'원';
 const buyStages={pending:'승인 대기',approved:'구매 진행',closed:'구매 완료',declined:'반려·취소'};
 const buyOps={request:'구매 요청',approve:'승인',decline:'반려',revise:'조건 변경',finish:'입고 완료',cancel:'취소',card:'법인카드'};
 const cards={director:'전무 보관',held:'사용 중',returned:'반납 완료'};
 function officeBar(director){
  const row=el('div','','td-office');
  const status=button(director?'구매 관리':'구매 내역',openPurchases);
  row.append(status);
  if(!director)row.append(button('구매 요청',()=>buyForm('request')));
  if(director||board.seat==='office')row.append(button('인사·행정',officeDesk));
  const tip=el('span','구매 현황 확인 중…');
  row.append(tip);
  if(director)bar.querySelector('.td-rows').after(row);
  else bar.querySelector('.td-metrics').before(row);
  if(director){
   const usage=el('span','사진 용량 확인 중…','td-note');
   usage.setAttribute('role','status');row.append(usage);
   app.rpc('task_updates_v1',{op:'photo_usage',data:{}}).then(value=>{
    if(!valid()||!usage.isConnected)return;
    if(!Number.isFinite(value?.bytes))throw Error('UNAVAILABLE');
    const size=(value.bytes/1000000).toFixed(1);
    usage.textContent='사진 '+size+' / 500MB'+(value.blocked?' · 신규 사진 중단':value.warning?' · 용량 주의, 450MB부터 사진 제한':'');
    if(value.retry)usage.textContent+=' · 사진 저장소 재시도 중';
    if(value.warning||value.retry||value.blocked)usage.className='td-attention';
   }).catch(()=>{usage.textContent='사진 용량 확인 불가'});
  }
  const snapshot=board;
  snapshot.buyCounts??=purchases('summary');
  snapshot.buyCounts.then(counts=>{
   if(!valid()||!row.isConnected)return;
   const {pending,approved,held}=counts;
   if(director&&pending>0){
    const approvals=button('구매 승인 '+pending+'건',openPurchases);
    approvals.classList.add('td-buy-alert');
    bar.querySelector('.td-tools h3').after(approvals);
   }
   tip.textContent=[pending&&(director?'구매 승인 필요 ':'구매 승인 대기 ')+pending+'건',approved&&'구매 진행 '+approved+'건',held&&'카드 미반납 '+held+'건'].filter(Boolean).join('  ·  ')||'진행 중인 구매 없음';
   if(director&&pending||!director&&approved||held)tip.className='td-attention';
  }).catch(()=>{tip.textContent='구매 현황 미확인 · 새로고침해 주세요.'});
 }
 function openPurchases(){
  return run(async()=>{
   const items=await purchases('list');
   if(valid())purchaseList(items);
  });
 }
 function purchaseList(items){
  const director=board.seat==='director';
  show(director?'구매 관리':'구매 내역');
  const nav=el('div','','td-report-tabs'),report=el('div'),results=el('div');
  const totals=el('div','','td-buy-totals');
  const inProgress=p=>['pending','approved'].includes(p.stage);
  const sets={open:['진행',inProgress],held:['카드 미반납',p=>p.card==='held'],closed:['완료',p=>p.stage==='closed'],declined:['반려·취소',p=>p.stage==='declined']};
  let tab='open';
  const months=[...new Set([board.today.slice(0,7),...items.filter(p=>p.paid_on).map(p=>p.paid_on.slice(0,7))])].sort().reverse();
  const month=field(report,'month','지출 기준월','text',Object.fromEntries(months.map(m=>[m,m.replace('-','년 ')+'월'])));
  month.value=board.today.slice(0,7);
  const teamPick=director?field(report,'team','팀','text',{all:'전체 팀',office:seats.office,shipping:seats.shipping,field:seats.field}):null;
  function render(){
   const subset=items.filter(p=>!teamPick||teamPick.value==='all'||teamPick.value===p.seat);
   const paid=subset.filter(p=>p.stage==='closed'&&p.paid_on.slice(0,7)===month.value);
   totals.replaceChildren(el('strong',money(paid.reduce((sum,p)=>sum+p.actual,0))),el('span','법인카드 지출 · '+paid.length+'건'));
   nav.replaceChildren();results.replaceChildren();
   for(const [key,[name,test]] of Object.entries(sets)){
    const rows=key==='closed'?paid:subset.filter(test);
    const b=button(name+' '+rows.length,()=>{tab=key;render()});
    b.setAttribute('aria-pressed',String(tab===key));b.classList.toggle('primary',tab===key);nav.append(b);
    if(tab!==key)continue;
    if(!rows.length)results.append(el('p',name+' 건이 없습니다.','td-note'));
    if(key==='closed')rows.sort((a,b)=>b.paid_on.localeCompare(a.paid_on));
    if(key==='open')rows.sort((a,b)=>Number(a.stage===(director?'approved':'pending'))-Number(b.stage===(director?'approved':'pending')));
    for(const p of rows)results.append(purchaseCard(p));
   }
  }
  report.className='td-cycle';report.onchange=()=>{dirty=false;render()};
  if(!director)body.append(button('구매 요청',()=>buyForm('request'),true));
  body.append(report,totals,el('small','기준월은 완료 건과 지출 합계에만 적용됩니다. 이곳에서 완료한 구매의 결제일 기준입니다.'),nav,results);
  render();
 }
 function purchaseCard(p){
  const card=el('article'),links=el('div','','td-actions');
  const director=board.seat==='director',held=p.card==='held';
  const pending=p.stage==='pending',approved=p.stage==='approved';
  const date=p.paid_on?'결제 '+p.paid_on:'결정 기한 '+p.due;
  card.append(el('strong',seats[p.seat]+' · '+buyStages[p.stage]+' · '+date,pending&&p.due<board.today?'late':''),
   el('h3',p.item+'  '+p.qty+' · '+money(p.actual??p.amount)),el('p',p.vendor+(p.stock?' · 재고 '+p.stock:'')));
  const requested=p.events.findLast(e=>['request','revise'].includes(e.op));
  if(approved&&requested?.note)card.append(el('p','요청 · '+requested.note));
  if(p.note)card.append(el('p',p.note,'td-note'));
  if(p.receipt)card.append(el('p','영수증 보관 위치 · '+p.receipt));
  if(held||approved||p.stage==='closed')card.append(el('p','법인카드 · '+cards[p.card],held?'late':''));
  const action=(name,op,primary=false)=>links.append(button(name,()=>buyForm(op,p),primary));
  if(director&&pending){action('구매 승인','approve',true);action('반려','decline')}
  if(!director&&approved){action('구매 완료','finish',true);action('조건 변경·재상신','revise')}
  if(approved||held)action(held?'카드 반납':'카드 인계','card');
  if(!director&&(pending||approved))action('요청 취소','cancel');
  if(!director&&!pending&&!approved)action('같은 품목 재구매','request');
  const log=el('details');log.append(el('summary','구매 이력'));
  for(const e of p.events){
   const terms=['request','revise'].includes(e.op)?[e.item,e.qty,e.vendor,'재고 '+(e.stock||'미입력'),'기한 '+e.due]:[];
   log.append(el('p',[new Date(e.at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}),seats[e.seat],buyOps[e.op],
    e.op==='card'?cards[e.card]:money(e.actual??e.amount),...terms,e.note].filter(Boolean).join(' · ')));
  }
  card.append(links,log);return card;
 }
 function buyForm(op,p={},revised){
  const request=op==='request',edit=request||op==='revise',close=op==='finish';
  const ref=request?{id:crypto.randomUUID()}:{id:p.id,revision:p.revision};
  const returning=p.card==='held';
  const title={request:'구매 요청',approve:'구매 승인',decline:'구매 반려',revise:'조건 변경·재상신',finish:'구매 완료',card:returning?'카드 반납':'카드 인계',cancel:'요청 취소'}[op];
  show(title);
  if(!request)body.append(el('h3',p.item+' · '+p.qty),el('p',p.vendor+' · '+(p.approved?'승인 한도 ':'요청 금액 ')+money(p.amount)));
  const f=el('form');
  body.append(el('small','법인카드 구매 기록용입니다. 카드번호와 개인정보는 입력하지 마세요.'),f);
  const pair=()=>{const group=el('div','','td-cycle');f.append(group);return group};
  const text=(group,key,name,limit,required=true)=>{
   const x=field(group,key,name,'text',null,required);x.maxLength=limit;x.value=p[key]||'';return x;
  };
  const amount=(group,key,name,value)=>{
   const x=field(group,key,name,'number');x.min=1;x.max=999999999;x.step=1;x.inputMode='numeric';x.value=value||'';return x;
  };
  if(edit){
   if(p.id&&request)f.append(el('p','기존 품목을 불러왔습니다. 재고와 금액을 다시 확인하세요. 새 승인이 필요합니다.','td-note'));
   text(f,'item','품목',120);text(f,'vendor','구매처',120);
   const q=pair();const stock=text(q,'stock','현재 재고 (선택)',60,false);if(request)stock.value='';
   text(q,'qty','구매 수량과 단위',60);
   const group=pair();amount(group,'amount','예상 총액 (원)',revised||p.amount);
   const due=field(group,'due','결정 기한','date');due.min=board.today;due.value=request||p.due<board.today?board.today:p.due;
  }else if(close){
   f.append(el('p','구매처·수량·금액 조건이 달라지면 결제 전에 재상신하세요. 한도 이내에서 더 저렴하게 구매한 경우에는 바로 완료할 수 있습니다.','td-note'));
   const group=pair(),actual=amount(group,'actual','실제 결제액 (원)');
   const paid=field(group,'paid_on','결제일','date');paid.min=p.approved_on;paid.max=paid.value=board.today;
   const warning=el('p','','late');warning.setAttribute('role','status');f.append(warning);
   actual.oninput=()=>{
    warning.textContent=Number(actual.value)>p.approved?'승인 한도를 초과했습니다. 결제 전 승인을 다시 받으세요.':'';
    actual.setCustomValidity(warning.textContent);
   };
   f.append(button('금액·조건 재상신',()=>{
    const memo=f.elements.note.value;
    buyForm('revise',p,actual.value);
    if(memo)body.querySelector('[name=note]').value=memo;
    dirty=true;
   }));
   text(f,'receipt','영수증 보관 위치',120).placeholder='예) 12월 물류 증빙철 4쪽';
   for(const [id,label] of [['received','입고 확인'],['stocked','재고 반영 확인']]){
    const check=field(f,id,label,'checkbox');check.parentElement.prepend(check);
   }
  }else if(op==='card'){
   f.append(el('p',returning?'이 구매 건의 카드 반납을 기록합니다.':seats[p.seat]+' 담당자에게 카드를 전달한 뒤 기록하세요. 승인 금액은 유지됩니다.'));
  }else if(op==='approve')f.append(el('p','승인한 조건대로 처리하면 추가 확인 없이 종결됩니다.','td-note'));
  const required=['decline','cancel','revise'].includes(op);
  const note=field(f,'note',required?'사유':'메모 (선택)','textarea',null,required);note.maxLength=600;
  if(revised>p.amount)note.value='예상 금액이 '+money(p.amount)+'에서 '+money(revised)+'으로 변경되었습니다.';
  save(f,title,async values=>{
   if(close){values.received=values.received==='on';values.stocked=values.stocked==='on'}
   if(op==='card')values.card=returning?'returned':'held';
   await purchases(op,{...values,...ref});
  },()=>{
   if(close)body.append(el('p','구매가 종결됐습니다. 추가 승인은 필요 없습니다.'+(returning?' 카드 반납을 기록해 주세요.':'')));
   body.append(button('구매 내역 보기',openPurchases));
  });
 }
 // Checklist positions are stable across handoffs. Keep names, leave reasons and source
 // documents in their own ERP modules. The team board only needs a date and case number.
 const officePlans={
  입사:{title:'입사 준비',links:['employee.manage','employee.new','account.approval','leave.manage','attendance.view'],steps:[
   '계약서 작성·서명 확인','직원 등록과 소속·근무반 확인','직원앱 계정과 출퇴근 대상 확인','첫 업무와 안내 담당자 지정']},
  퇴사:{title:'퇴사 인계',links:['employee.manage','attendance.view'],steps:[
   '퇴사일과 마지막 근무일 확인','남은 업무를 이관하고 인수 확인','퇴사 처리와 계정 접근 종료 확인','퇴사 이후 출근 알림 제외 확인']},
  근태:{title:'근태 확인',links:['attendance.view','attendance.correct'],steps:[
   '출근부와 실제 근무조 대조','퇴사·연차·외근 여부 확인','누락 기록 확인 및 필요시 보정 요청','출근부에 최종 반영 확인']},
  연차:{title:'연차 대조',links:['leave.manage','attendance.view'],steps:[
   '수기 신청과 앱 신청 내역 대조','동일인·날짜·시간대 중복 확인','기존 신청 처리 또는 누락 건 등록','승인 결과와 출근부 반영 확인']},
  공단:{title:'공단 서류 제출',links:[],steps:[
   '대상 기간과 제출 기한 확인','제출 서류와 서명 대조','공단에 제출하고 접수 여부 확인','접수증 보관과 보완 요청 확인']},
  환경정화:{title:'환경정화 용역',links:['monthly_client_documents.manage','daily_briefing.manage'],steps:[
   '후보지·추천 이유·일정·인원·준비물·비용 정리','결정 요청 후 전무의 장소·일정 확정 확인','현장 담당자에게 일정과 준비 사항 전달','실행 후 용역 결과 보고서 확인']},
  홍보:{title:'홍보물 제작',links:['promotion.write','promotion.publication'],steps:[
   '게시처와 제작·발행 마감 확인','원고와 이미지 사용 범위 확인','시안 검토와 필요한 승인 확인','게시 주소 또는 납품 결과 확인']}
 };
 function officeType(t){
  return Object.keys(officePlans).find(key=>t.title.startsWith('['+key+'] '));
 }
 function officeRepeats(){
  return ['공단','환경정화','홍보'].map(key=>['office','['+key+'] '+officePlans[key].title,
   officePlans[key].steps.join(' → '),'monthly',1]);
 }
 function officeState(t){
  return t.events?.findLast(evt=>Array.isArray(evt.checks))?.checks||[];
 }
 function officeDesk(){
  if(!['director','office'].includes(board.seat))return;
  show('인사·행정');
  const current=board.tasks.filter(t=>officeType(t)&&!finished(t)&&!isIdea(t)).sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'));
  const choices=el('div','','td-roster');
  const follow=el('div','','td-office');
  body.append(follow,el('h3','새 업무 시작'),choices);
  // Reuse the original management card permissions. Leave details stay in that menu.
  const allowed=(menu,capability)=>['operations_manager','promotion_lead'].includes(app.getRoute?.())&&
   app.can?.(capability)===true&&window.TaejangMenuAuthority?.allowed(menu,true)!==false;
  const attendance=()=>allowed('attendance.view','attendance.admin_view');
  const leave=()=>allowed('leave.manage','leave.manage');
  if(attendance()||leave()){
   follow.textContent='출근·연차 확인 중…';
   app.rpc('get_management_attention_cards').then(data=>{
    if(!follow.isConnected||!valid())return;
    follow.replaceChildren();
    if(data.work_date!==board.today)return;
    if(attendance()&&data.attendance_allowed&&data.missing_clock_ins.length)
     follow.append(button('출근 미기록 '+data.missing_clock_ins.length+'명 확인',()=>officeNew('근태')));
    if(leave()&&data.leave_allowed&&data.pending_leaves.length){
     const seen=new Set();
     const duplicate=data.pending_leaves.some(r=>{
      if(!r.employee_uuid||!r.work_date)return false;
      const key=r.employee_uuid+'|'+(r.new_work_date||r.work_date);
      if(seen.has(key))return true;
      seen.add(key);return false;
     });
     follow.append(button('연차 대기 '+data.pending_leaves.length+'건 대조',()=>officeNew('연차')));
     if(duplicate)follow.append(el('small','같은 직원·날짜의 요청이 겹칩니다. 연차 관리에서 확인하세요.','late'));
    }
   }).catch(()=>{if(follow.isConnected)follow.textContent='출근·연차 현황은 해당 메뉴에서 확인하세요.'});
  }
  for(const [key,plan] of Object.entries(officePlans))choices.append(button(plan.title,()=>officeNew(key)));
  if(board.seat==='director')choices.append(button('매월 반복 설정',()=>create('rule')));
  body.append(el('h3','진행 업무 '+current.length+'건'));
  if(!current.length)body.append(el('p','처리 중인 행정 업무가 없습니다.'));
  for(const t of current){
   const line=button('',()=>list(t.id));line.className='td-report-row';
   line.append(el('strong',t.title),el('span',seats[t.seat]+' · '+stages[t.stage]+' · '+officeState(t).length+'/4 확인'),
    el('small',t.due+(t.due<board.today?' 기한 초과':' 마감'),t.due<board.today?'late':''));
   body.append(line);
  }
 }
 function officeNew(key){
  const plan=officePlans[key];
  show(plan.title);
  body.append(el('p','운영·홍보팀에 등록합니다. 이름·사유는 원래 메뉴에만 보관하고 같은 날 여러 건이면 건 번호를 구분하세요.','td-note'));
  const form=el('form'),group=el('div','','td-cycle'),preview=el('p');
  body.append(form);form.append(group);
  const date=field(group,'date','기준일 또는 제출일','date');
  date.value=board.today;date.min='0001-01-01';date.max='9999-12-31';
  const days=field(group,'days','업무 마감','text',{'0':'당일','1':'1일 전','3':'3일 전','7':'7일 전','14':'14일 전'});
  const seq=field(group,'seq','건 번호','number');seq.min=1;seq.max=99;seq.value=1;
  const checklist=el('ol','','td-office-preview');
  for(const step of plan.steps)checklist.append(el('li',step));
  form.append(preview,checklist);
  const duplicate=el('div');form.append(duplicate);
  const id=crypto.randomUUID();
  let title,due;
  save(form,'행정 업무 등록',async()=>{
   predict();if(submit.disabled)throw Error('STALE');
   await rpc('create',{id,seat:'office',title,due,requires_review:false,goal:plan.steps.join(' → ')+'\n기준일 '+date.value+' · '+days.selectedOptions[0].text});
   filter='all';team='all';
  },()=>body.append(button('등록한 업무 보기',()=>list(id))));
  const submit=form.querySelector('button.primary');
  function predict(){
   duplicate.replaceChildren();preview.textContent='';submit.disabled=true;
   if(!date.validity.valid||!seq.validity.valid)return;
   title='['+key+'] '+plan.title+' · '+date.value+' · '+Number(seq.value)+'번';
   const when=new Date(date.valueAsNumber-Number(days.value)*86400000);
   if(when.getUTCFullYear()<1)return;
   due=when.toISOString().slice(0,10);
   preview.textContent='업무 마감 '+due+' · 달력일 기준'+(due<board.today?' · 기한 초과':'');
   preview.className=due<board.today?'late':'';
   const existing=board.tasks.find(t=>t.title===title&&!isIdea(t));
   if(existing){
    duplicate.append(el('p','같은 업무가 있습니다. '+stages[existing.stage]+' · '+existing.due),
     button('기존 업무 보기',()=>list(existing.id)));
   }else submit.disabled=false;
  }
  group.oninput=group.onchange=predict;predict();
 }
 function officeBoxes(t,form,required){
  const box=el('fieldset','','td-office-steps'),checked=officeState(t);
  box.append(el('legend',required?'완료 전 모두 확인해 주세요':'처리한 항목만 선택하세요'));
  officePlans[officeType(t)].steps.forEach((step,index)=>{
   const input=el('input'),label=el('label');
   Object.assign(input,{type:'checkbox',name:'office'+index,value:String(index),checked:checked.includes(index),required});
   label.append(input,el('span',step));box.append(label);
  });
  form.append(box);
 }
 function checkCompletion(t,form){
  if(officeType(t))officeBoxes(t,form,true);
 }
 function officeChecks(t,card){
  const key=officeType(t);
  if(!key)return;
  const plan=officePlans[key],checked=officeState(t),details=el('details');
  details.append(el('summary','처리 항목 '+checked.length+'/4 확인'));
  plan.steps.forEach((step,index)=>details.append(el('p',(checked.includes(index)?'확인 · ':'남음 · ')+step)));
  card.append(details);
  if(t.stage==='doing'&&t.seat===board.seat)card.append(button('진행 기록',()=>{
   show('진행 기록');
   const form=el('form');
   body.append(el('h3',t.title),form);officeBoxes(t,form,false);
   save(form,'진행 저장',values=>app.rpc('office_check_v1',{op:'progress',data:{id:t.id,revision:t.revision,
    checks:plan.steps.map((_,i)=>i).filter(i=>Object.hasOwn(values,'office'+i))}}),
    ()=>body.append(button('업무로 돌아가기',()=>list(t.id))));
  }));
  for(const menu of plan.links){
   const dashboard=window.TaejangDashboard;
   if(!dashboard?.openMenu)continue;
   const item=window.TaejangPlatformNavigationRegistry?.byKey(menu);
   let label;
   if(item?.sidebarParent==='employee.manage'){
    if(!dashboard.canOpenEmployeeAction?.(menu))continue;
    label=item.label;
   }else{
    const link=document.querySelector('#app-nav [data-menu-key="'+menu+'"]');
    if(!link||link.dataset.capabilityDenied||link.dataset.roleHidden==='1'||link.dataset.navSuppressed==='1'||
      link.getAttribute('aria-disabled')==='true'||(link.hidden&&link.dataset.sectionCollapsed!=='1'))continue;
    label=link.textContent.trim();
   }
   card.append(button(label+' 열기',()=>{
    if(!valid()||dirty||busy)return;
    finish();window.TaejangDashboard.openMenu(menu);
   }));
  }
 }
 function updatesButton(t){
  const updates=(op,extra={})=>app.rpc('task_updates_v1',{op,data:{id:t.id,...extra}});
  const trigger=button('댓글·결과 사진',()=>run(openThread));
  async function openThread(){
   const posts=await updates('list');
   if(!valid()||!dialog.open||(!previousTask&&!trigger.isConnected))return;
   // Keep a partly written decision/report in memory only for this dialog.
   previousTask??={nodes:[...body.childNodes],dirty,scroll:dialog.scrollTop,trigger};
   show('댓글·결과 사진');closeButton.textContent='업무로 돌아가기';
   body.append(el('h3',t.title),el('p','전무와 현재 담당 팀이 볼 수 있습니다. 담당 변경 시 새 팀에 인계됩니다.','td-note'));
   body.append(el('p','일반 사진은 60일 후 삭제됩니다. 중요 증빙은 전무가 보존 지정할 수 있습니다.','td-note'));
   if(!finished(t))compose();
   body.append(el('h3','댓글 '+posts.length+'건'));
   for(const post of posts){
    const row=el('article','','td-comment');
    row.append(el('strong',seats[post.seat]+' · '+new Date(post.at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})),el('p',post.note));
    if(post.expired)row.append(el('span','사진 보관 기간 만료','td-note'));
    if(post.photo){
     if(board.seat==='director'){
      const hold=button('',()=>run(async()=>{
       const retain=!post.retained;
       if(!retain&&!window.confirm('보존을 해제하면 촬영본은 등록 후 60일이 지났을 때 삭제됩니다. 해제할까요?'))return;
       await updates('retain_photo',{post:post.id,retain});
       post.retained=retain;paint();
      }));
      const paint=()=>{
       hold.textContent=post.retained?'중요 증빙 보존 중 · 해제':'중요 증빙으로 보존';
       hold.setAttribute('aria-pressed',String(!!post.retained));
      };
      paint();row.append(hold);
     }else if(post.retained)row.append(el('span','중요 증빙 보존 중','td-note'));
     const picture=el('img','','td-result-photo');picture.alt='업무 결과 사진';
     const toggle=button('사진 보기',()=>run(async()=>{
      if(picture.isConnected){
       picture.remove();picture.removeAttribute('src');toggle.textContent='사진 보기';return;
      }
      const jpeg=await updates('photo',{post:post.id});
      if(!valid()||!row.isConnected||!dialog.open)return;
      picture.src='data:image/jpeg;base64,'+jpeg;row.append(picture);toggle.textContent='사진 접기';
     }));
     row.append(toggle);
    }
    body.append(row);
   }
  }
  function compose(){
   const form=el('form'),post=crypto.randomUUID();
   const note=field(form,'note','진행 상황 또는 결과 (600자 이내)','textarea');note.maxLength=600;
   note.placeholder='면담 내용, 얼굴, 개인정보는 올리지 마세요.';
   const input=field(form,'photo','결과 사진 한 장 (선택)','file',null,false);
   input.accept='image/jpeg,image/png,image/webp';
   const preview=el('div'),warning=el('p','','late');
   warning.setAttribute('role','alert');
   let jpeg;
   const remove=button('사진 빼기',()=>{
    input.value='';input.setCustomValidity('');jpeg=undefined;preview.replaceChildren();warning.textContent='';
   });
   input.onchange=()=>run(async()=>{
    const file=input.files[0];jpeg=undefined;preview.replaceChildren();warning.textContent='';
    input.setCustomValidity('');
    if(!file)return;
    warning.textContent='사진 준비 중…';
    try{
     const src=await resultJpeg(file);
     if(!valid()||!form.isConnected||!dialog.open)return;
     jpeg=src.split(',')[1];
     const picture=el('img','','td-result-photo');picture.alt='등록할 사진';picture.src=src;
     preview.append(picture,remove);warning.textContent='';
    }catch{
     warning.textContent='20MB 이하의 JPG, PNG, WebP 사진을 선택해 주세요.';
     input.setCustomValidity(warning.textContent);preview.append(remove);
    }
   });
   form.append(warning,preview);
   save(form,'댓글 등록',values=>updates('post',{revision:t.revision,post,note:values.note.trim(),...(jpeg?{jpeg}:{})}),
    ()=>body.append(el('p','댓글이 등록됐습니다. 업무 상태는 그대로입니다.'),button('댓글 확인',()=>run(openThread))));
   body.append(form);
  }
  return trigger;
 }
 function move(t,stage,label){
  if(t.stage==='review'&&stage==='closed')return confirmReview(t);
  show(label);
  const f=el('form');
  body.append(el('h3',t.title),el('p','완료 기준 · '+t.goal),el('small',summary(t)));
  if(stage==='new')body.append(el('p',seats[t.seat]+' 팀의 인수 대기로 전환합니다. 기존 제안과 결정 내용은 이력에 남습니다.'));
  if(taskNote(t))body.append(el('p',noteHeading(t)+taskNote(t),'td-note'));
  if(stage==='issue')body.append(el('p','승인 조건 변경, 예산 초과, 기한 지연 등 진행이 어려운 사유와 필요한 결정을 알려 주세요.'));
  if(stage==='closed')body.append(el('p','결과를 남기면 바로 종결됩니다. 조건이 바뀌었거나 처리하지 못했다면 문제 보고를 이용하세요.'));
  body.append(updatesButton(t),f);
  field(f,'note',t.stage==='new'?'이해한 내용과 첫 행동':label+' 내용','textarea').maxLength=1200;
  if(officeType(t)&&t.stage==='doing'&&['closed','review'].includes(stage)){
   checkCompletion(t,f);
   save(f,label,values=>app.rpc('office_check_v1',{op:'complete',data:{id:t.id,revision:t.revision,
    stage,note:values.note,checks:[0,1,2,3].filter(i=>Object.hasOwn(values,'office'+i))}}));
  }else save(f,label,values=>rpc('move',{id:t.id,revision:t.revision,stage,...values}));
 }
 function draw(){
  const director=board.seat==='director';
  const open=priorityTasks(board,pinned);
  const next=tomorrow(board.today);
  const ideas=board.tasks.filter(t=>t.stage==='idea');
  const done=board.tasks.filter(t=>t.stage==='closed'&&kstDay.format(new Date(t.last_event.at))===board.today);
  done.sort((a,b)=>Date.parse(b.last_event.at)-Date.parse(a.last_event.at));
  const late=t=>overdue(t,board.today);
  const waiting=t=>['new','decision','issue','review'].includes(t.stage)
   ?(Date.parse(board.today)-Date.parse(kstDay.format(new Date(t.last_event.at))))/86400000:0;
  const stalled=open.filter(t=>waiting(t)>=2);
  const rank=t=>director
    ?({issue:0,decision:1,review:2}[t.stage]??(late(t)||waiting(t)>=2?3:4))
    :late(t)?0:t.due===board.today?1:t.due===next?2:t.stage==='new'?3:4;
  open.sort((a,b)=>rank(a)-rank(b)||(a.due||'9999').localeCompare(b.due||'9999'));
  const filters=[
   ...(director?[['attention','확인 목록',directorReviewTasks({...board,tasks:open})]]:[]),
   ['all','진행 업무',open],
   ...(director?[
    ['mine','결정 필요',open.filter(t=>t.stage==='decision')],
    ['issue','문제·지연',open.filter(t=>t.stage==='issue'||late(t))],
    ['review','결과 검토',open.filter(t=>t.stage==='review')]
   ]:[
    ['mine','인수 대기',open.filter(t=>t.stage==='new')],
    ['late','기한 초과',open.filter(late)],
    ['today','오늘 마감',open.filter(t=>t.due===board.today)]
   ]),
   ['ideas','개선 제안',ideas],['done','오늘 완료',done]
  ];
  const head=el('div','','td-head'),metrics=el('div','','td-metrics'),rows=el('div','','td-rows');
  const title=el('h2',director?'우선 업무':seats[board.seat]+' 업무');
  root.classList.toggle('td-director',director);
  const tools=director?el('div','','td-utilities'):head;
  head.append(title);
  tools.append(button('새로고침',refresh),button('업무 보고',()=>run(async()=>{
   await update();if(valid())reportDesk();
  })));
  if(director)tools.append(button('경영분석',()=>run(openFlow)));
  tools.append(button('반복 업무',rules));
  if(director){
   tools.append(button('전무 비서',()=>run(openAssistant)));
   const toggle=button('업무 도구',()=>{
    toolsOpen=!toolsOpen;
    toggle.setAttribute('aria-expanded',String(toolsOpen));
   });
   toggle.classList.add('td-tools-toggle');
   toggle.setAttribute('aria-expanded',String(toolsOpen));
   head.append(toggle,tools);
  }
  head.append(button('업무 등록',()=>create(),true));
  metrics.setAttribute('role','group');
  metrics.setAttribute('aria-label','업무 상태별 보기');
  for(const [id,label,items] of filters){
   const b=button('',()=>{filter=id;draw();bar.querySelector('[aria-pressed=true]')?.focus({preventScroll:true})});
   b.className='td-metric';b.dataset.kind=id;b.setAttribute('aria-pressed',String(filter===id));
   const count=items.filter(t=>team==='all'||t.seat===team).length;
   b.classList.toggle('td-zero',!count);
   b.append(el('span',label),el('strong',String(count)));
   metrics.append(b);
  }
  const toolbar=el('div','','td-tools');
  toolbar.append(el('h3',filter==='all'?'우선 처리할 업무':filters.find(f=>f[0]===filter)[1]));
  const waitingHere=stalled.filter(t=>team==='all'||t.seat===team);
  if(filter==='all'&&waitingHere.length)toolbar.append(button('2일 이상 대기 '+waitingHere.length+'건',()=>list(null,waitingHere)));
  if(filter==='ideas'&&!director)toolbar.append(button('새 개선 제안',()=>create('idea'),true));
  if(director){
   const pick=el('select');pick.setAttribute('aria-label','담당 팀');
   for(const [key,name] of Object.entries({all:'모든 팀',...seats})){
    pick.add(new Option(name,key));
   }
   pick.value=team;pick.onchange=()=>{team=pick.value;draw();bar.querySelector('select').focus({preventScroll:true})};
   toolbar.append(pick);
  }
  const subset=filters.find(f=>f[0]===filter)[2].filter(t=>team==='all'||team===t.seat);
  const more=button('전체 이력',()=>run(async()=>{await update();if(valid())list()}));
  more.title='마감이 남은 업무와 최근 완료 건을 포함한 전체 처리 이력';
  toolbar.append(more);
  rows.setAttribute('aria-live','polite');
  if(filter==='attention'){
   const guide=el('p','오늘 낮 12시부터 접수한 문제와 모든 결정 대기·기한 초과 업무입니다. 이전 문제는 ‘문제·지연’에서 확인하세요.','td-review-guide');
   guide.append(el('small','문제 보고 → 결정 요청 → 결과 검토 → 기타 순으로, 각 그룹은 기한순입니다. 긴급도는 직접 판단하세요.'));
   rows.append(guide);
  }
  for(const task of subset.slice(0,5)){
   const row=el('div','','td-row');
   const tag=el('span',stages[task.stage],'td-tag');tag.dataset.stage=task.stage;
   const detail=button('',()=>list(task.id));detail.className='td-detail';
   const desc=el('span',taskNote(task)||task.goal);
   if(task.stage==='review')desc.className='td-result';
   detail.append(el('strong',task.title));
   if(director){
    detail.setAttribute('aria-label',task.title+' 상세 보기');
    if(taskNote(task))detail.append(desc);
   }else detail.append(desc,el('small',summary(task)));
   const due=task.stage==='closed'
    ?el('span',new Date(task.last_event.at).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Seoul'})+' 완료')
    :!task.due?el('span','기한 없음')
    :!director&&task.due===next?el('strong','내일 마감','td-deadline')
    :el('span',task.due===board.today?'오늘 마감':task.due.slice(5).replace('-','.')+(late(task)?' 초과':' 마감'),late(task)?'late':'');
   const meta=el('div','','td-meta');meta.append(el('span',seats[task.seat]));
   if(!isIdea(task))meta.append(due);
   if(waiting(task)>=2)meta.append(el('small',waiting(task)+'일 대기','late'));
   const links=el('div','','td-actions');
   for(const [stage,label] of Object.entries(actionsFor(task)))links.append(button(label,()=>move(task,stage,label)));
   if(!links.childElementCount)links.append(button('상세 보기',()=>list(task.id)));
   if(canEdit(task))links.append(button('지시 수정',()=>editInstruction(task)));
   row.append(tag,detail,meta,links);rows.append(row);
  }
  if(filter==='done')rows.append(button('오늘 종결한 구매 보기',()=>run(async()=>{
   const items=(await purchases('list')).filter(p=>p.stage==='closed'&&(team==='all'||p.seat===team)&&
    p.events.some(e=>e.op==='finish'&&kstDay.format(new Date(e.at))===board.today));
   if(!valid())return;
   show('오늘 종결한 구매 '+items.length+'건');
   for(const p of items)body.append(purchaseCard(p));
  })));
  if(!subset.length){
   const empty={
    attention:'현재 확인할 업무가 없습니다.',
    all:director?'지금 표시할 업무가 없습니다. 마감이 남은 업무는 전체 이력에서 확인하세요.':'진행 중인 업무가 없습니다.',
    mine:director?'결정할 업무가 없습니다.':'인수할 업무가 없습니다.',
    issue:'보고된 문제나 지연된 업무가 없습니다.',
    review:'검토할 결과가 없습니다.',
    ideas:director?'검토할 제안이 없습니다.':'개선할 점이 있다면 전무에게 제안해 보세요.',
    late:'기한이 지난 업무가 없습니다.',
    today:'오늘 마감할 업무가 없습니다.',
    done:'오늘 완료한 업무가 없습니다.'
   };
   rows.append(el('p',empty[filter],'td-empty'));
  }
  if(subset.length>5)rows.append(button('해당 업무 '+subset.length+'건 모두 보기',()=>list(null,subset)));
  bar.replaceChildren(head,metrics,toolbar,rows);
  if(director&&board.unstaffed?.length){
   const missing=board.unstaffed;
   const held=board.tasks.filter(t=>!finished(t)&&!isIdea(t)&&missing.includes(t.seat));
   const alert=el('div','','td-vacant');
   alert.append(el('strong','담당자 연결 필요 · '+missing.map(s=>seats[s]).join(', ')));
   if(held.length)alert.append(button('남은 업무 '+held.length+'건',()=>list(null,held)));
   head.after(alert);
  }
  officeBar(director);
  if(['director','field'].includes(board.seat))fieldPanel(director);
 }
 function refresh(){return run(update)}
 function save(form,label,fn,afterSave){
  // Embedded previews may disallow form navigation and native confirmation dialogs.
  const hint=el('p','','late');hint.setAttribute('role','alert');
  function submit(){
   if(busy)return;
   const invalid=[...form.elements].find(n=>n.willValidate&&
    (!n.validity.valid||(n.required&&!n.value.trim())));
   if(invalid){
    hint.textContent=invalid.name==='note'?'내용을 입력해 주세요.':'필수 항목을 확인해 주세요.';
    invalid.focus();return;
   }
   hint.textContent='처리 중입니다…';
   run(async()=>{
    let result;
    try{result=await fn(Object.fromEntries(new FormData(form)))}
    finally{hint.textContent=''}
    if(!valid())return;
    dirty=false;msg.textContent='';dialog.scrollTop=0;
    body.replaceChildren(el('p','저장했습니다.'));
    afterSave?.(result);
    if(label==='결정 전달')body.append(el('p','결정이 전달되어 담당자의 진행 업무로 돌아갔습니다.'));
    if(label==='업무로 채택')body.append(el('p','제안한 팀의 인수 대기 목록에 추가했습니다.'));
    if(label==='담당 변경')body.append(el('p','새 담당자의 인수 대기 목록으로 옮겼습니다.'));
    if(label==='반복 등록')body.append(button('반복 일정 확인',rules));
    try{await update()}catch{msg.textContent='저장은 완료됐습니다. 창을 닫고 업무 현황을 새로고침해 주세요.'}
   });
  }
  form.append(hint,button(label,submit,true));
  form.onsubmit=e=>{e.preventDefault();submit()};
 }
 function canEdit(t){
  return board.seat==='director'&&['new','doing'].includes(t.stage);
 }
 function editInstruction(t){
  show('지시 수정');
  const form=el('form');
  body.append(el('p',seats[t.seat]+' · '+t.due+' 마감 · '+stages[t.stage]),
   el('p','담당자와 진행 상태는 그대로 유지됩니다.'+(t.rule_id?' 이번 회차에만 적용됩니다.':''),'td-note'),form);
  const title=field(form,'title','업무명'),goal=field(form,'goal','지시 내용 및 완료 기준','textarea');
  title.maxLength=160;title.value=t.title;
  goal.maxLength=1200;goal.rows=6;goal.value=t.goal;
  save(form,'수정 저장',data=>app.rpc('edit_team_instruction_v1',{data:{id:t.id,revision:t.revision,...data}}));
  title.focus();
 }
 function handoff(t){
  show('담당 변경');
  const f=el('form'),choices={...seats};delete choices[t.seat];
  body.append(el('h3',t.title),el('p',seats[t.seat]+' 담당 업무입니다. 기존 처리 이력까지 새 담당자에게 전달합니다.'),
   el('p','이 업무 한 건만 인수 대기로 바뀝니다. 반복 일정과 면담 권한은 유지됩니다.','td-note'),f);
  const picker=field(f,'seat','새 담당','text',{'':'담당 선택',...choices});
  markVacancies(picker);
  field(f,'note','변경 이유와 이어서 할 일','textarea').maxLength=1200;
  save(f,'담당 변경',data=>rpc('handoff',{id:t.id,revision:t.revision,...data}));
 }
 function markVacancies(select){
  for(const option of select.options)if(board.unstaffed?.includes(option.value)){
   option.text+=' · 미연결';option.disabled=true;
  }
 }
 function rules(){
  show('반복 업무');
  const own=board.seat==='director';
  const items=board.rules||[];
  body.append(el('p','대시보드를 열거나 새로고침하면 해당 회차가 등록됩니다. 미완료 건이 있으면 그 업무를 이어서 처리합니다.','td-note'));
  if(own)body.append(button('새 반복 업무',()=>create('rule'),true));
  if(!items.length)body.append(el('p','등록된 반복 업무가 없습니다.'));
  for(const r of items){
   const card=el('article');
   const pending=board.tasks.find(t=>t.rule_id===r.id&&!finished(t));
   card.append(el('small',seats[r.seat]+' · '+cycle(r)),el('h3',r.title),
    el('p',r.goal),el('strong',r.active?'다음 예정일 '+r.next_due:'일시 중지 중'),el('p',modes[r.requires_review]));
   if(pending)card.append(button('진행 건 보기 · '+stages[pending.stage],()=>list(pending.id)));
   if(own)card.append(button(r.active?'일시 중지':'다시 시작',()=>run(async()=>{
    await rpc('toggle',{id:r.id,revision:r.revision,active:!r.active});
    await update();if(valid())rules();
   })));
   body.append(card);
  }
  if(own)body.append(el('small','일시 중지해도 기존 업무는 남습니다. 중지 기간의 업무는 소급 등록하지 않습니다.'));
 }
 // Optional tools are loaded only on demand. Registration and approval always use the existing RPCs.
 async function openAssistant(){
  await update();
  if(!valid()||board.seat!=='director')return;
  const [{parseInstruction},{searchTasks,directorSummary}]=await Promise.all([
   import('./team-instruction.mjs'),import('./team-query.mjs')
  ]);
  if(!valid())return;
  show('전무 비서');
  const nav=el('div','','td-assist-nav'),panel=el('div','','td-assist');
  body.append(nav,panel);
  const tabs=['지시 초안','업무 찾기','보고 초안'];
  const panes=tabs.map(()=>el('section'));
  function select(i){
   if(dirty){msg.textContent='작성 중입니다. 내용을 저장하거나 닫은 뒤 이동해 주세요.';return}
   msg.textContent='';
   panes.forEach((p,n)=>{p.hidden=n!==i;nav.children[n].setAttribute('aria-pressed',String(n===i))});
   dialog.scrollTop=0;
  }
  tabs.forEach((name,i)=>nav.append(button(name,()=>select(i))));
  panel.append(...panes);select(0);
  const [draft,lookup,report]=panes;
  const input=field(draft,'instruction','지시할 내용을 한 문장으로 적어 주세요.','textarea');
  input.autocomplete='off';input.maxLength=1200;
  input.placeholder='물류팀장에게 이번 주 금요일까지 포장재 재고 확인하고 부족 수량을 표로 보고해 줘.';
  const tip=el('p','휴대폰 키보드의 마이크로 받아쓸 수 있습니다. 담당과 기한이 분명하지 않으면 직접 선택하세요.','td-asof');
  const source=el('div'),info=el('p','','td-asof');info.setAttribute('role','status');
  const importButton=button('내 업무수첩에서 선택',async()=>{
   const token=app.getSession?.()?.access_token;
   if(!token||!valid()){info.textContent='업무수첩을 열 수 없습니다. 문장을 직접 입력해 주세요.';return}
   importButton.disabled=true;info.textContent='내 미완료 업무를 확인하고 있습니다.';
   const live=()=>valid()&&dialog.open&&source.isConnected&&app.getSession?.()?.access_token===token;
   try{
    const response=await fetch('/api/personal-worklog?view=titles',{
     headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)
    });
    if(!response.ok)throw Error();
    const data=await response.json();
    if(!live()){if(source.isConnected)info.textContent='세션이 바뀌었습니다. 다시 선택해 주세요.';return}
    if(!data.connected||!Array.isArray(data.titles))throw Error();
    if(!data.titles.length){info.textContent='미완료 업무가 없습니다.';return}
    info.textContent='내 미완료 업무 제목만 표시합니다.'+(data.limited?' 최근 50건을 불러왔습니다.':'');
    const dismiss=()=>{source.replaceChildren();info.textContent='';importButton.hidden=false};
    const choices=el('div','','td-private-titles');
    importButton.hidden=true;
    for(const title of data.titles){
     const pick=button(title,()=>{
      if(!live()){dismiss();return}
      const combined=[input.value.trim(),title].filter(Boolean).join(' ');
      if(combined.length>input.maxLength){info.textContent='기존 문장과 합쳐 1,200자를 넘습니다. 내용을 줄여 주세요.';return}
      input.value=combined;dirty=true;dismiss();input.focus();
     });
     pick.className='td-report-row';choices.append(pick);
    }
    source.append(el('small','선택한 제목을 입력문 뒤에 붙입니다. 개인정보는 초안에서 빼 주세요.'),choices,button('목록 닫기',dismiss));
   }catch{if(live())info.textContent='업무수첩 연결을 확인할 수 없습니다. 문장을 직접 입력해 주세요.'}
   finally{if(source.isConnected)importButton.disabled=false}
  });
  draft.append(tip,importButton,info,source,button('초안 만들기',()=>{
   const text=input.value.trim();
   if(!text){info.textContent='지시할 내용을 입력해 주세요.';input.focus();return}
   create('create',{...parseInstruction(text,board.today),source:text});
  },true));
  const query=field(lookup,'query','궁금한 업무나 제목을 입력하세요.','search',null,false);
  query.autocomplete='off';query.maxLength=100;
  const examples=el('div','','td-assist-examples'),count=el('p','','td-asof'),results=el('div');
  count.setAttribute('role','status');
  function search(){
   const {items,label}=searchTasks(board,query.value);
   count.textContent=label+' · '+items.length+'건';
   results.replaceChildren();
   if(!items.length)results.append(el('p','조건에 맞는 업무가 없습니다. 기간이나 검색어를 줄여 보세요.'));
   for(const t of items){
    const row=button('',()=>{
     list(t.id);
    });
    row.className='td-report-row';
    row.append(el('small',seats[t.seat]+' · '+stages[t.stage]+' · '+t.due+' 마감'),el('strong',t.title));
    results.append(row);
   }
  }
  query.oninput=e=>{e.stopPropagation();search()};
  for(const q of ['내가 결정할 일','아직 인수 안 한 업무','7일 이상 지연','물류팀 이번 주 마감','오늘 완료']){
   examples.append(button(q,()=>{query.value=q;search()}));
  }
  lookup.append(examples,count,results,el('small','완료된 업무는 최근 7일까지만 조회합니다.'));search();
  const memo=field(report,'summary','전무 검토용 · 팀 업무 기준','textarea',null,false);
  memo.value=directorSummary(board);memo.rows=11;memo.autocomplete='off';
  const copyStatus=el('p','','td-asof');copyStatus.setAttribute('role','status');
  report.append(el('p','업무명이 포함됩니다. 공유할 내용을 직접 다듬으세요. 면담 내용과 개인 일정은 포함하지 않습니다.','td-asof'),
   button('초안 복사',async()=>{
    try{await navigator.clipboard.writeText(memo.value);copyStatus.textContent='복사했습니다.'}
    catch{memo.focus();memo.select();copyStatus.textContent='선택된 내용을 직접 복사해 주세요.'}
   },true),copyStatus);
 }
 function prepareDraft(form,draft){
  const {seat,title,goal,due,requires_review}=form.elements;
  const unavailable=board.unstaffed?.includes(draft.seat);
  seat.value=unavailable?'':draft.seat;
  title.value=draft.title;goal.value=draft.goal;due.min=board.today;due.value=draft.due;
  requires_review.value=String(draft.requires_review);
  const original=el('details');original.append(el('summary','입력한 문장 보기'),el('p',draft.source));
  const notice=el('div','','td-draft-hint');
  notice.append(el('strong','아래 항목만 담당자에게 전달됩니다.'),original);
  const warnings=[...draft.warnings];
  if(unavailable)warnings.push('해당 팀에 연결된 계정이 없습니다. 담당자를 다시 선택하세요.');
  if(warnings.length)notice.append(el('p',warnings.join(' ')));
  form.before(notice);
  const duplicate=el('p','','late');
  duplicate.setAttribute('role','status');
  const normalized=s=>s.replace(/\s+/g,'').toLowerCase();
  const check=()=>{
   const match=board.tasks.find(t=>!finished(t)&&!isIdea(t)&&t.seat===seat.value&&normalized(t.title)===normalized(title.value));
   duplicate.hidden=!match;
   duplicate.textContent=match?'같은 담당자에게 같은 이름의 업무가 있습니다. 기존 마감일은 '+match.due+'입니다.':'';
  };
  form.append(duplicate);form.addEventListener('input',check);check();
  dirty=true;
 }
 function create(op='create',draft=null){
  const repeat=op==='rule',idea=op==='idea',director=board.seat==='director';
  show(draft?'지시 내용 확인':repeat?'새 반복 업무':idea?'개선 제안':'업무 등록');
  const form=el('form');
  if(idea)body.append(el('p','전무가 채택하면 우리 팀의 인수 대기로 전환됩니다.','td-note'));
  body.append(form);
  const seat=field(form,'seat','담당','text',director?{'':'담당 선택',...seats}:{[board.seat]:seats[board.seat]});
  markVacancies(seat);
  const title=field(form,'title',idea?'제안 제목':'업무명');title.maxLength=160;
  const goal=field(form,'goal',idea?'바꾸고 싶은 점과 기대하는 결과':'완료 기준과 제출할 결과','textarea');goal.maxLength=1200;
  if(repeat){
   const group=el('div','','td-cycle');form.append(group);
   const freq=field(group,'frequency','반복 주기','text',frequencies);
   const pick=el('div');group.append(pick);
   freq.onchange=()=>{
    pick.replaceChildren();
    if(freq.value==='weekly')field(pick,'slot','요일','text',weekdays);
    if(freq.value==='monthly'){
     const day=field(pick,'slot','날짜 (1~31일)','number');day.min=1;day.max=31;day.value=1;
    }
   };
   const start=field(group,'starts','시작일','date');start.min=start.value=board.today;
   form.append(el('small','근무일은 월~금 중 등록된 공휴일을 제외한 날입니다. 주·월간 일정이 휴일이면 다음 근무일로 옮기고, 짧은 달은 말일을 기준으로 합니다.'));
   const examples=[
    ['office','출근 현황 확인과 아침 브리핑','근태 누락을 확인하고 관리자 단톡에 오늘 일정과 지원 요청을 공유합니다.','daily',1],
    ...officeRepeats(),
    ['shipping','주문·출고 마감 점검','플레이오토와 바로물류에서 미출고 건과 다음 조치만 기록합니다.','daily',1],
    ['shipping','재고 실사','장부와 실물 재고를 비교해 차이와 보충 필요량을 기록합니다.','monthly',25],
    ['field','1층 현장 안전 확인','작업 공간과 동선을 확인하고 필요한 조치와 지원 요청을 남깁니다.','daily',1],
    ['field','주간 면담 점검','면담일지에서 미면담 인원과 다음 일정을 확인합니다. 업무에는 면담 원문과 이름을 적지 않습니다.','weekly',5]
   ];
   const example=field(form,'example','빠른 시작 · 선택한 예시로 아래 내용을 채웁니다','text',{'':'직접 작성',...Object.fromEntries(examples.map((v,i)=>['e'+i,v[1]]))},false);
   form.prepend(example.parentElement);
   example.onchange=()=>{
    if(!example.value)return;
    const [s,t,g,f,n]=examples[Number(example.value.slice(1))];
    seat.value=board.unstaffed?.includes(s)?'':s;title.value=t;goal.value=g;freq.value=f;freq.onchange();
    if(form.elements.slot)form.elements.slot.value=n;
   };
  }else field(form,'due',idea?'희망 실행 기한':'기한','date').value=board.today;
  if(!idea)field(form,'requires_review','완료 방식','text',modes);
  let always;
  if(director&&op==='create'){
   const label=el('label','대시보드에 항상 표시 (이 브라우저)');
   always=el('input');always.type='checkbox';label.prepend(always);
   form.append(label,el('small','기본은 마감 전날부터 표시합니다. 전체 이력에서 변경할 수 있습니다.'));
  }
  if(director&&!draft){
   const caption=field(form,'bulletin','관리자 단톡 공유 문구 (선택)','text',null,false);
   caption.maxLength=100;caption.placeholder='개인정보 없이 작성 · 비워두면 공유 안 함';
   form.append(el('small','마감일이 된 인수 대기·진행 중 업무만 브리핑에 불러올 수 있습니다.'));
  }
  if(draft)prepareDraft(form,draft);
  const id=crypto.randomUUID();
  save(form,draft?'확인 후 지시':repeat?'반복 등록':idea?'제안 보내기':'등록',async data=>{
   delete data.example;
   if(repeat)data.slot=Number(data.slot||1);
   await rpc(op,{...data,id,requires_review:data.requires_review==='true'});
   filter=idea?'ideas':'all';team='all';
  },()=>{
   if(always?.checked)pin(id,true);
   if(always)body.append(button('등록한 업무 보기',()=>list(id)));
  });
  if(draft)form.onsubmit=e=>e.preventDefault();
 }
 function list(id,items=board.tasks){
  show(id!=null?'업무 상세':'팀 업무');
  if(!items.length)body.append(el('p','등록된 업무가 없습니다.'));
  for(const t of items.filter(t=>id==null||t.id===id).sort((a,b)=>Number(finished(a))-Number(finished(b)))){
   const card=el('article'),late=!finished(t)&&!isIdea(t)&&!!t.due&&t.due<board.today;
   card.append(el('strong',seats[t.seat]+' · '+stages[t.stage]+' · '+(t.due||'기한 없음')+(late?' 기한 초과':''),late?'late':''),
    el('h3',t.title),el('p','완료 기준 · '+t.goal),el('small',summary(t)));
   if(board.seat==='director'&&ordinary(t)){
    const toggle=button('',()=>{
     if(!valid()||!pin(t.id,!pinned(t.id)))return;
     msg.textContent='';paint();draw();
    });
    const paint=()=>{
     const on=pinned(t.id);
     toggle.textContent=on?'항상 표시 해제':'항상 표시';
     toggle.setAttribute('aria-pressed',String(on));
    };
    paint();card.append(toggle,el('small','이 브라우저에 저장 · 기본은 마감 전날부터 표시'));
   }else if(board.seat!=='director'&&ordinary(t)&&t.due===tomorrow(board.today)){
    card.append(el('strong','내일 마감','td-deadline'));
   }
   if(taskNote(t))card.append(el('p',noteHeading(t)+taskNote(t),'td-note'));
   const history=el('details');history.append(el('summary','처리 이력'));
   for(const event of t.events){
    const state=event.from_seat?seats[event.from_seat]+' → '+seats[event.seat]:event.undo?'완료 확인 취소':stages[event.stage];
    history.append(el('p',[new Date(event.at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}),state,event.note].filter(Boolean).join(' · ')));
   }
   officeChecks(t,card);
   card.append(history,updatesButton(t));
   if(canEdit(t))card.append(button('지시 수정',()=>editInstruction(t)));
   if(board.seat==='director'&&['new','doing'].includes(t.stage))card.append(button('담당 변경',()=>handoff(t)));
   for(const [stage,label] of Object.entries(actionsFor(t)))card.append(button(label,()=>move(t,stage,label)));
   body.append(card);
  }
  body.append(el('small','완료 업무와 미채택 제안은 최근 7일간 표시합니다.'));
 }
 // The board includes at least the last seven days of closures plus every open item.
 // Keep internal detail on screen. The printed copy starts with totals only.
 async function openFlow(){
  await update();
  if(!valid()||board.seat!=='director')return;
  const {teamFlow}=await import('./team-flow.mjs');
  if(!valid())return;
  const snapshot=board, now=Date.now(), flow=teamFlow(snapshot,now);
  if(!flow)return;
  const pct=(n,d)=>d?Math.round(n*100/d)+'%':'—';
  const duration=h=>h==null?'계산할 기록 없음':h<1?Math.floor(h*60)+'분':Math.floor(h)+'시간 '+Math.floor(h*60%60)+'분';
  const tabNames=['지금 확인','최근 7일','면담·고충'];
  let selected=0;
  function render(index){
   selected=index;
   show('경영분석');
   const nav=el('div','','td-assist-nav'),panel=el('section','','td-flow');
   tabNames.forEach((name,n)=>{
    const tab=button(name,()=>render(n));
    tab.setAttribute('aria-pressed',String(n===index));nav.append(tab);
   });
   body.append(nav,panel);
   const hint=text=>panel.append(el('p',text,'td-asof'));
   function drill(label,items){
    show(label+' · '+items.length+'건');
    body.append(button('경영분석으로',()=>render(selected)));
    for(const t of items){
     const row=button('',()=>{
      list(t.id);
      body.querySelector('h2').after(button('분석 목록으로',()=>drill(label,items)));
     });
     row.className='td-report-row';
     const age=t.stage==='decision'?(now-Date.parse(t.last_event.at))/3600000:null;
     row.append(el('small',seats[t.seat]+' · '+stages[t.stage]+' · '+t.due+' 기한'+
      (Number.isFinite(age)&&age>=0?' · '+duration(age)+' 대기':'')),el('strong',t.title));
     body.append(row);
    }
   }
   function link(label,items,caption=''){
    const row=button('',()=>drill(label,items));
    row.disabled=!items.length;row.className='td-flow-link';
    row.append(el('span',label),el('strong',items.length+'건'));
    if(caption)row.append(el('small',caption));
    return row;
   }
   if(index===0){
    const scope=el('div','','td-flow-focus');
    const label=flow.issues.length?'문제 보고':flow.decisions.length?'전무 결정 대기':flow.reviews.length?'결과 검토':
     flow.late.length?'기한 초과':flow.unaccepted.length?'인수 지연':'';
    const first=flow.issues[0]||flow.decisions[0]||flow.reviews[0]||flow.late[0]||flow.unaccepted[0];
    if(first){
     const go=button(first.title+' ›',()=>{list(first.id);body.querySelector('h2').after(button('경영분석으로',()=>render(0)))});
     scope.append(el('small','먼저 확인 · '+seats[first.seat]+' · '+label),go);
    }else scope.append(el('strong','현재 결정·검토 대기나 지연 업무가 없습니다.'));
    const grid=el('div','','td-flow-grid');
    grid.append(link('전무 결정 대기',flow.decisions,flow.decisions.length?'평균 '+duration(flow.waitHours):'대기 없음'),
     link('문제 보고',flow.issues),link('결과 검토',flow.reviews),link('인수 지연',flow.unaccepted,'배정 후 2일 이상'),
     link('기한 초과',flow.late),link('보완 진행',flow.rework));
    panel.append(scope,grid);
    hint('전체 팀 기준 · 한 업무가 여러 항목에 표시될 수 있습니다.');
    const buy=button('구매 관리 열기',openPurchases);
    panel.append(buy);
    snapshot.buyCounts.then(c=>{
     if(valid()&&buy.isConnected)buy.textContent='구매 승인 대기 '+c.pending+'건 · 구매 관리';
    }).catch(()=>{});
    panel.append(el('h3','팀별 미완료 업무 · '+flow.open.length+'건'));
    for(const [seat,name] of Object.entries(seats)){
     const tasks=flow.open.filter(t=>t.seat===seat);
     const row=link(name,tasks);
     const track=el('span','','td-flow-track'),fill=el('span');
     track.setAttribute('aria-hidden','true');
     fill.style.width=(100*tasks.length/(flow.open.length||1))+'%';track.append(fill);
     row.classList.add('td-flow-team');row.firstChild.after(track);
     if(snapshot.unstaffed?.includes(seat))row.append(el('small','담당 계정 미연결'));
     panel.append(row);
    }
    hint('개선 제안은 채택한 뒤 업무량에 포함됩니다. 인수 지연은 한국 날짜 기준이며 휴일도 포함합니다.');
   }else if(index===1){
    hint(flow.since+' ~ '+snapshot.today+' · 한국시간');
    function ratio(label,part,all,description){
     const row=link(label,all,description);
     row.classList.add('td-flow-rate');
     row.querySelector('strong').textContent=pct(part.length,all.length);
     row.firstChild.after(el('span',all.length?part.length+' / '+all.length+'건':'대상 없음'));
     panel.append(row);
    }
    ratio('기한 준수율',flow.onTime,flow.completed,'최근 7일 완료 건 중 기한 내 제출 또는 완료한 비율입니다. 검토 업무는 최종 제출일로 계산합니다.');
    ratio('보완 요청률',flow.returned,flow.reviewed,'검토를 마친 업무 중 한 번이라도 보완을 요청한 비율입니다. 같은 업무는 한 번만 셉니다.');
    ratio('반복 업무 이행률',flow.repeatDone,flow.repeatDue,'기간 중 어제까지 마감한 반복 업무 중 현재 완료한 비율입니다. 실제 생성된 건만 셉니다.');
    panel.append(el('h3','다시 살펴볼 업무'));
    const gaps=el('div','','td-flow-grid'),good=new Set(flow.onTime);
    gaps.append(link('기한 후 완료',flow.completed.filter(t=>!good.has(t))),link('보완 요청',flow.returned),
     link('반복 미완료',flow.repeatDue.filter(t=>!finished(t))),link('개선 제안 대기',flow.ideas,'현재 전체'));
    panel.append(gaps,el('h3','개선 제안 실적'));
    const ideas=el('div','','td-flow-grid');
    ideas.append(link('기간 중 채택',flow.adopted),link('기간 중 실행 완료',flow.implemented));
    panel.append(ideas);
    hint('채택일과 완료일을 따로 집계합니다. 비율을 누르면 계산에 포함된 업무를 볼 수 있습니다.');
   }else{
    const result=el('div','','td-flow-focus');
    result.setAttribute('role','status');result.textContent='고충 처리 건수를 확인하고 있습니다.';
    panel.append(result);
    hint('누적 고충 면담 중 조치가 필요했던 건을 기준으로 합니다. 현장 해결과 후속 조치 완료를 합산합니다.');
    panel.append(button('후속 조치 목록',()=>run(followups)),button('면담 원문',()=>run(records)));
    run(async()=>{
     try{
      const {total,resolved}=await app.rpc('team_grievance_summary_v1',{});
      if(!valid()||!result.isConnected)return;
      if(!Number.isInteger(total)||!Number.isInteger(resolved)||resolved<0||total<resolved)throw Error();
      result.replaceChildren(el('strong','고충 해결률 '+pct(resolved,total)),
       el('span',total?'총 '+total+'건 · 해결 '+resolved+'건 · 미해결 '+(total-resolved)+'건':'조치가 필요한 고충 기록이 없습니다.'));
     }catch(error){
      if(error?.code==='42501')throw error;
      if(valid()&&result.isConnected)result.textContent='집계를 불러오지 못했습니다. 면담·고충을 다시 눌러 주세요.';
     }
    });
   }
  }
  render(0);
 }
 function reportDesk(mode){
  const director=board.seat==='director', today=board.today;
  const monday=new Date(Date.parse(today)-((new Date(today).getUTCDay()+6)%7)*86400000).toISOString().slice(0,10);
  const weekEnd=new Date(Date.parse(monday)+6*86400000).toISOString().slice(0,10);
  const time=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
  mode??=time<'15:00'?'am':'pm';
  const headings={am:'아침',pm:'퇴근 전',week:'주간보고'};
  if(director)headings.paper='대표 보고용';
  show(director?'팀 업무 보고':'내 팀 업무 보고');
  const nav=el('div','','td-report-tabs');
  for(const [value,label] of Object.entries(headings)){
   const tab=button(label,()=>{
    if(dirty){msg.textContent='편집 중입니다. 인쇄 후 닫기를 눌러 주세요.';return}
    reportDesk(value);
   },mode===value);
   tab.setAttribute('aria-pressed',String(mode===value));nav.append(tab);
  }
  body.append(nav,el('p',today+' · '+time+' 기준','td-asof'));
  const open=board.tasks.filter(t=>!finished(t)&&!isIdea(t));
  const closed=board.tasks.filter(t=>t.stage==='closed');
  const stamp=t=>kstDay.format(new Date(t.last_event.at));
  const completed=closed.filter(t=>stamp(t)>=monday&&stamp(t)<=today);
  const overdue=open.filter(t=>t.due<today);
  const due=open.filter(t=>t.due===today);
  const decisions=open.filter(t=>['decision','issue','review'].includes(t.stage));
  const teams=director?Object.keys(seats):[board.seat];
  const own=(rows,key)=>rows.filter(t=>t.seat===key);
  const count=(rows,key)=>own(rows,key).length;
  const weekLabel=monday+' ~ '+today;
  const completion=completed.filter(t=>stamp(t)===today);
  if(mode==='paper'){
   const lines=['태장 주간 업무보고',weekLabel,'',
    '이번 주 완료 '+completed.length+'건  ·  기한 초과 '+overdue.length+'건  ·  결정·검토 대기 '+decisions.length+'건',''];
   for(const k of teams)lines.push(seats[k]+'   완료 '+count(completed,k)+'건 / 오늘 마감 '+count(due,k)+'건 / 이월 '+count(overdue,k)+'건');
   lines.push('','주요 성과','','','협의가 필요한 사항','');
   const draft=el('textarea','','td-paper');
   draft.setAttribute('aria-label','대표 보고용 초안');draft.value=lines.join('\n');draft.rows=15;
   draft.oninput=()=>{dirty=true};
   body.append(el('p','기본 초안은 건수만 담습니다. 성과와 협의 사항을 정리한 뒤 인쇄하세요. 편집 내용은 저장되지 않습니다.','td-note'),draft);
   const print=button('인쇄 / PDF 저장',()=>{
    if(!valid()||!draft.value.trim())return;
    const page=el('section',draft.value,'td-print-report');
    document.body.append(page);
    try{window.print()}finally{page.remove()}
   },true);
   body.append(print);
   return;
  }
  function group(title,items){
   if(!items.length)return;
   const part=el('section','','td-report-group');
   part.append(el('h3',title+' · '+items.length+'건'));
   for(const t of items){
    const row=button('',()=>list(t.id));row.className='td-report-row';
    row.append(el('strong',t.title),el('small',seats[t.seat]+' · '+stages[t.stage]+' · '+
      (finished(t)?stamp(t)+' 완료':t.due+(t.due<today?' 기한 초과':' 마감'))));
    if(taskNote(t)||!finished(t))row.append(el('span',taskNote(t)||t.goal));
    part.append(row);
   }
   body.append(part);
  }
  if(mode==='week'){
   body.append(el('p',weekLabel+'\n완료 '+completed.length+'건 · 이월 '+overdue.length+'건','td-note'));
   for(const k of teams){
    const section=el('div',seats[k]+'   완료 '+count(completed,k)+'건 · 미완료 '+count(open,k)+'건','td-team');
    body.append(section);
    group('이번 주 결과',own(completed,k));
    group('해결할 문제와 결정',own(decisions,k));
    group('이어서 할 일',own(open,k).filter(t=>!decisions.includes(t)&&t.due<=weekEnd));
    group('다음 주 이후',own(open,k).filter(t=>!decisions.includes(t)&&t.due>weekEnd));
   }
   return;
  }
  body.append(el('p','오늘 완료 '+completion.length+'건 · 오늘 마감 '+due.length+'건 · 이전 기한 미완료 '+overdue.length+'건','td-note'));
  group(director?'전무 결정·검토 필요':'전무 답변 대기',decisions);
  const remaining=open.filter(t=>!decisions.includes(t));
  group('기한 초과 · 원래 기한 유지',remaining.filter(t=>t.due<today));
  group(mode==='am'?'오늘 우선 업무':'오늘 마감 전 남은 일',remaining.filter(t=>t.due===today));
  group('먼저 인수할 예정 업무',remaining.filter(t=>t.due>today&&t.stage==='new'));
  if(mode==='pm'){
   group('오늘 완료한 결과',completion);
   group('이어서 진행할 일',remaining.filter(t=>t.due>today&&t.stage!=='new'));
  }
  if(!body.querySelector('.td-report-group'))body.append(el('p','현재 이 보고에 표시할 업무가 없습니다.'));
 }
 function fieldPanel(director){
  const footer=el('section','','td-field');
  const top=el('div','','td-interviews');
  const urgent=button('긴급 보고',()=>fieldRequest(true));urgent.classList.add('td-urgent');
  top.append(el('strong','현장지원'),button('현장 요청',()=>fieldRequest(false)),urgent);
  const privateArea=el('div','','td-private'),links=el('div','','td-actions');
  const weekly=button('주간 면담',()=>run(weeklyRoster));
  const next=button('후속 조치',()=>run(followups));
  const counts=el('div','','td-stats');
  counts.append(weekly,next);
  links.append(button('면담 작성',()=>run(()=>interview()),true));
  if(director)links.append(button('면담 원문',()=>run(records)));
  privateArea.append(counts,links);footer.append(top,privateArea);bar.append(footer);
  // Filters redraw the panel. Reuse only the counts from this board refresh.
  board.careCounts??=care('summary').catch(()=>null);
  board.careCounts.then(s=>{
   if(!s||!valid()||!footer.isConnected)return;
   weekly.textContent='주간 면담 · '+(s.total-s.pending)+'/'+s.total+'명';
   if(director&&s.total>0&&s.pending>=0&&s.pending<=s.total){
    const progress=el('span','','td-flow-track');
    const fill=el('span');
    fill.style.width=((s.total-s.pending)*100/s.total)+'%';
    progress.setAttribute('aria-hidden','true');
    progress.append(fill);
    weekly.append(progress);
   }
   next.textContent='후속 조치 · '+s.open+'건';
   if(s.due){next.append(el('span','오늘까지 '+s.due+'건','td-deadline'))}
  });
 }
 function fieldRequest(urgent){
  show(urgent?'긴급 현장보고':'현장 요청');
  const form=el('form'),hint=el('p','','td-note');
  if(urgent)body.append(el('p','먼저 현장을 안전하게 확보하고 전무에게 직접 연락하세요. 이 기록은 전화나 긴급 신고를 대신하지 않습니다.','late'));
  body.append(hint,form);
  const kind=urgent?null:field(form,'kind','요청 구분','text',{instructor:'강사 요청',facility:'시설 관리',vehicle:'차량·물품 운행'});
  const explain=()=>{
   const fallback=board.unstaffed?.includes('field');
   hint.textContent=urgent?'전무의 문제·지연 목록에 즉시 등록합니다.':
    kind.value==='instructor'?'운영·홍보팀에 전달합니다. 인수한 팀장이 필요할 때 전무에게 결정을 요청합니다.':
    fallback?'현장지원 계정이 연결되기 전에는 전무가 직접 인수합니다.':'현장지원팀의 인수 대기에 등록합니다.';
  };
  if(kind)kind.onchange=explain;
  explain();
  field(form,'title',urgent?'발생 장소와 상황':'요청 제목').maxLength=140;
  field(form,'goal',urgent?'현재 조치와 필요한 지원':'요청 사항과 완료 기준','textarea').maxLength=1200;
  if(!urgent)field(form,'due','기한','date').value=board.today;
  form.append(el('p','일반 업무로 남습니다. 면담 원문, 건강 정보, 개인 연락처를 적지 마세요.'));
  const id=crypto.randomUUID();
  save(form,urgent?'긴급 보고 등록':'요청 등록',values=>care('request',{...values,id,kind:urgent?'urgent':values.kind}),result=>{
   filter=urgent&&board.seat==='director'?'issue':'all';team='all';
   body.append(el('p',urgent?'전무의 결정 대기 목록에 등록했습니다. 직접 연락 여부를 확인하세요.':seats[result.seat]+' 담당자의 인수 대기에 등록했습니다.'));
  });
 }
 async function weeklyRoster(){
  const rows=await rpc('roster');if(!valid())return;
  const pending=rows.filter(r=>!r.done);
  show('이번 주 면담 현황');
  const progress=el('progress');
  progress.max=rows.length||1;progress.value=rows.length-pending.length;
  progress.setAttribute('aria-label','이번 주 면담 인원');
  body.append(el('p','면담 완료 '+progress.value+'명 · 미면담 '+pending.length+'명 / 전체 '+rows.length+'명'),progress);
  for(const [title,people] of [['미면담',pending],['면담 완료',rows.filter(r=>r.done)]]){
   body.append(el('h3',title+' '+people.length+'명'));
   const group=el('div','','td-roster');
   for(const row of people)group.append(button(row.name+' · '+(row.done?'추가 면담':'작성'),()=>run(()=>interview(row.person))));
   body.append(group);
  }
 }
 async function followups(){
  const rows=await care('followups');if(!valid())return;
  const director=board.seat==='director';
  show('면담 후속 조치');
  const open=rows.filter(r=>!r.closed).sort((a,b)=>a.due.localeCompare(b.due));
  body.append(el('p','미해결 '+open.length+'건 · 오늘까지 '+open.filter(r=>r.due<=board.today).length+'건','td-note'));
  if(!open.length)body.append(el('p','현재 처리할 후속 조치가 없습니다.'));
  for(const r of open){
   const card=el('article');
   card.append(el('strong',r.due+' · '+seats[r.owner],r.due<=board.today?'late':''),el('h3',r.name),
    el('p',r.instruction||'원문을 확인하고 필요한 조치를 정해 주세요.'));
   if(director)card.append(button('관련 원문',()=>run(()=>read(r))),button('담당·기한 변경',()=>followForm(r,true)));
   card.append(button('조치 완료',()=>followForm(r,false),true));
   body.append(card);
  }
  if(!director)return;
  const closed=rows.filter(r=>r.closed);
  const saved=el('details');saved.append(el('summary','완료 이력 '+closed.length+'건'));
  for(const r of closed){
   const card=el('article');card.append(el('strong',r.name+' · '+kstDay.format(new Date(r.closed))),
    el('p',r.result),button('관련 원문',()=>run(()=>read(r))));saved.append(card);
  }
  body.append(saved);
 }
 function followForm(r,assign){
  show(assign?'담당·기한 변경':'조치 완료');
  const form=el('form');form.autocomplete='off';body.append(el('h3',r.name),form);
  if(assign){
   const owner=field(form,'owner','담당','text',{director:'전무',field:'현장지원팀장'});
   markVacancies(owner);owner.value=board.unstaffed?.includes(r.owner)?'director':r.owner;
   const due=field(form,'due','다음 확인일','date');due.min=board.today;due.value=r.due<board.today?board.today:r.due;
   form.append(el('p','현장지원팀에는 직원 이름과 아래 지시, 기한만 보입니다. 면담 원문을 옮겨 적지 마세요.','td-note'));
   const instruction=field(form,'instruction','확인할 사항 또는 다음 질문','textarea');
   instruction.maxLength=1200;instruction.value=r.instruction||'';
  }else{
   if(r.instruction)form.append(el('p',r.instruction));
   field(form,'result','실제 조치와 결과','textarea').maxLength=1200;
  }
  save(form,assign?'변경 저장':'결과 저장',data=>care(assign?'assign':'resolve',{...data,id:r.id,revision:r.revision}),
   ()=>body.append(button('후속 조치 목록',()=>run(followups))));
 }
 async function interview(person){
  const roster=await rpc('roster');if(!valid())return;
  show('면담일지 · 이번 주 미면담 '+roster.filter(p=>!p.done).length+'명');
  const form=el('form');form.autocomplete='off';
  body.append(el('p','재촉하지 말고 들은 대로 적어 주세요. 안전사고·학대·자해 관련 이야기가 나오면 즉시 면담을 멈추고 전무에게 보고하세요.','late'),form);
  const worker=field(form,'person','근로자','text',{'':'직원 선택',...Object.fromEntries(roster.map(p=>[p.person,p.name+(p.done?' · 이번 주 면담함':'')]))});
  if(person)worker.value=person;
  field(form,'held','면담 일시','datetime-local').value=localTime();
  field(form,'place','장소');
  field(form,'shift','소속','text',options(['오전반','오후반']));
  field(form,'kind','구분','text',options(['정기','수시','고충']));
  for(const [key,title] of Object.entries(questions)){
   form.append(el('h3',title));
   if(key!=='extra')field(form,key+'State','상태','text',options(['좋음','보통','힘듦','미응답']));
   field(form,key,'근로자가 한 말','textarea',null,key!=='extra');
  }
  const action=field(form,'action','조치 필요 여부','text',options(['없음','있음']));
  const group=el('fieldset');form.append(group);
  for(const [k,v] of Object.entries({site:'현장 해결',report:'전무 보고',family:'보호자 연락',support:'근로지원인 협의'}))field(group,k,v,'checkbox',null,false);
  field(group,'result','조치 내용과 결과','textarea');
  const resolved=field(group,'resolved','조치 상태','text',{no:'후속 확인 필요',yes:'현장 조치로 해결'});
  const follow=field(group,'follow','다음 확인일','date');follow.value=follow.min=board.today;
  resolved.onchange=()=>{follow.disabled=follow.parentElement.hidden=resolved.value==='yes'};
  group.append(el('small','미해결 건은 전무의 비공개 후속 조치 목록에 등록됩니다.'));
  action.onchange=()=>{group.disabled=group.hidden=action.value!=='있음'};action.onchange();
  const id=crypto.randomUUID();
  form.append(el('p','제출 후 원문은 전무만 다시 볼 수 있습니다.'));
  save(form,'확인 후 제출',data=>rpc('submit',{...data,id}));
 }
 async function records(){
  const rows=await rpc('index');if(!valid())return;
  show('면담 원문 · 전무 전용');
  if(!rows.length){body.append(el('p','접수된 면담이 없습니다.'));return}
  const find=field(body,'findPerson','이름으로 면담 이력 찾기','search',null,false);
  find.autocomplete='off';
  const counter=el('p');counter.setAttribute('role','status');body.append(counter);
  const grouped=new Map();
  for(const r of rows){
   if(!grouped.has(r.person))grouped.set(r.person,[]);
   grouped.get(r.person).push(r);
  }
  const cards=[];
  for(const group of grouped.values()){
   const card=el('article');card.append(el('h3',group[0].name+' · '+group.length+'회'));
   cards.push([group[0].name,card]);
   if(group.length>1)card.append(button('최근 두 면담 비교',()=>run(()=>compare(group))));
   for(const r of group)card.append(button([r.held.slice(0,16).replace('T',' '),r.kind,r.checked?'확인함':'미확인'].join(' · '),()=>run(()=>read(r))));
   body.append(card);
  }
  const search=()=>{
   let count=0;
   for(const [name,card] of cards){
    card.hidden=!name.includes(find.value.trim());if(!card.hidden)count++;
   }
   counter.textContent=count+'명 표시 · 전체 '+rows.length+'건';
  };
  find.oninput=e=>{e.stopPropagation();search()};search();
 }
 async function compare(group){
  const recent=group.slice(0,2).reverse();
  const pair=await Promise.all(recent.map(r=>rpc('read',{id:r.id})));
  if(!valid())return;
  show(group[0].name+' · 이전 기록과 비교');
  const flagged=[];
  for(const [k,label] of [['body','몸 상태'],['work','업무 어려움'],['wish','회사에 바라는 점']]){
   if(pair.every(r=>r.original[k+'State']==='힘듦'))flagged.push(label+' 항목에 두 번 연속 ‘힘듦’으로 기록됐습니다.');
  }
  const latest=pair[1].original;
  if(latest.action==='있음'&&latest.resolved!=='yes')flagged.push('최근 면담에서 후속 확인을 요청했습니다. 현재 처리 상태는 후속 조치 목록에서 확인하세요.');
  if(flagged.length){
   const box=el('div','','td-draft-hint');
   box.append(el('strong','원문에서 확인할 항목'),el('p',flagged.join('\n')),button('후속 조치 목록',()=>run(followups)));
   body.append(box);
  }
  for(const [key,label] of Object.entries({...questions,result:'조치와 다음 확인일'})){
   const section=el('article');section.append(el('h3',label));
   for(const {original:o} of pair){
    section.append(el('strong',o.held.slice(0,10)+' · '+(o[key+'State']||'')),
      el('p',key==='result'?[o.action,o.result,o.follow].filter(Boolean).join(' · '):o[key]||'미기재'));
   }
   body.append(section);
  }
  body.append(button('목록',()=>run(records)));
 }
 async function read(r,op='read'){
  const [{original:o,checked,writer},corrections]=await Promise.all([rpc(op,{id:r.id}),care('corrections',{id:r.id})]);
  if(!valid())return;
  show(r.name+' · '+o.kind+' 면담');
  body.append(el('p',[o.held.replace('T',' '),o.place,o.shift,writer].join(' · ')));
  for(const [k,q] of Object.entries(questions))body.append(el('h3',q+' '+(o[k+'State']||'')),el('p',o[k]||'미기재'));
  body.append(el('h3','조치 · '+o.action),el('p',[o.site&&'현장 해결',o.report&&'전무 보고',o.family&&'보호자 연락',o.support&&'근로지원인 협의',o.result,o.follow].filter(Boolean).join(' · ')));
  if(o.resolved==='yes')body.append(el('p','면담 당시 조치 완료'));
  if(corrections.length){
   body.append(el('h3','정정 기록 · 원문 보존'));
   for(const c of corrections)body.append(el('p',new Date(c.at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+'\n'+c.note,'td-note'));
  }
  if(!checked)body.append(button('원문 확인 기록',()=>run(()=>read(r,'confirm')),true));
  else body.append(el('p','확인 완료 · '+kstDay.format(new Date(checked))));
  body.append(button('면담일지 인쇄',()=>run(async()=>{
   const data=await care('print',{id:r.id});
   if(!valid()||!dialog.open)return;
   const sheet=renderInterviewSheet(data),title=document.title;
   document.body.append(sheet);document.title='태장 면담일지';
   try{window.print()}finally{document.title=title;sheet.remove()}
  })),button('정정 기록 추가',()=>{
   show('정정 기록 추가');
   const form=el('form');form.autocomplete='off';
   body.append(el('p',r.name+' · '+o.held.replace('T',' ')),el('p','제출된 내용은 보존되며 정정 기록이 인쇄본에도 함께 표시됩니다.'),form);
   field(form,'note','정정할 내용과 이유','textarea').maxLength=1200;
   save(form,'정정 저장',data=>care('correct',{...data,id:r.id}),()=>body.append(button('원문 다시 보기',()=>run(()=>read(r)))));
  }));
  if(o.action==='있음'&&o.resolved!=='yes')body.append(button('후속 조치 목록',()=>run(followups)));
  body.append(button('목록',()=>run(records)));
 }
 await refresh();
 if(valid()&&board?.seat==='director'&&typeof window.TaejangERPUpdateDraft==='function'){
  const draft=window.TaejangERPUpdateDraft(uid,board.today);
  if(draft)create('create',draft);
 }
}
function renderInterviewSheet({name,writer,original:o,checked,reviewer,corrections=[]}){
 const sheet=el('section','','td-interview-sheet');
 const when=value=>new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
 const title=el('div','','tis-head');
 title.append(el('strong','농업회사법인 태장 주식회사'),el('span','개인정보 포함 · 대외비'));
 const top=el('div','','tis-top'),approval=el('table','','tis-approval');
 const sign=el('tr'),names=el('tr');
 sign.append(el('th','작성 (면담자)'),el('th','확인 (총괄이사)'));
 names.append(el('td',writer||''),el('td',checked?reviewer||'확인함':''));
 approval.append(sign,names);
 top.append(el('h1','면담일지'),approval);
 sheet.append(title,top);
 function table(label){
  const t=el('table');
  sheet.append(el('h2',label),t);
  return t;
 }
 function row(t,...cells){
  const tr=el('tr');
  if(cells.some(([,v])=>typeof v==='string'&&(v.length>480||v.split('\n').length>12)))tr.className='tis-long';
  for(const [tag,value] of cells)tr.append(el(tag,value??''));
  t.append(tr);
 }
 const basic=table('01   기본 사항');
 basic.className='tis-basic';
 row(basic,['th','면담 일시'],['td',o.held.replace('T',' ')],['th','장소'],['td',o.place]);
 row(basic,['th','근로자 성명'],['td',name],['th','소속'],['td',o.shift]);
 row(basic,['th','면담자'],['td',writer],['th','면담 구분'],['td',o.kind]);
 const interview=table('02   면담 내용');
 interview.className='tis-words';
 const head=interview.createTHead();
 row(head,['th','질문'],['th','상태'],['th','근로자가 한 말 (들은 대로)']);
 for(const [key,label] of Object.entries(questions)){
  row(interview,['td',label],['td',key==='extra'?'—':o[key+'State']],['td',o[key]||'미기재']);
 }
 const action=table('03   조치');
 action.className='tis-action';
 const steps=[o.site&&'현장에서 해결',o.report&&'전무 보고',o.family&&'보호자 연락',o.support&&'근로지원인 협의'];
 row(action,['th','조치 필요'],['td',[o.action,...steps].filter(Boolean).join('  ·  ')]);
 row(action,['th','조치 결과'],['td',o.result||'미기재']);
 row(action,['th','다음 확인일'],['td',o.resolved==='yes'?'조치 완료':o.follow||'미기재']);
 if(corrections?.length){
  const edits=table('04   정정 기록 · 원문 보존');
  edits.className='tis-action';
  for(const {at,note} of corrections)row(edits,['th',when(at)],['td',note]);
 }
 const guide=el('div','','tis-guide');
 guide.append(el('strong','면담 안내'),el('p','1. 근로자가 한 말을 그대로 적으세요. 줄여 쓰거나 해석하지 마세요.'),
  el('p','2. 재촉하지 말고 기다려 주세요. 대답이 없으면 “괜찮아요, 천천히 하세요”라고 말해 주세요.'),
  el('p','3. 안전사고·학대·자해에 관한 이야기가 나오면 면담을 멈추고 즉시 총괄이사에게 보고하세요.'),
  el('p','※ 본 일지는 작성일로부터 3년간 보관합니다. 본 면담에 앞서 ‘개인정보 수집·이용 동의서’를 받아 함께 보관하십시오.'));
 if(checked)guide.append(el('p','확인 기록   '+when(checked)));
 sheet.append(guide);
 return sheet;
}
