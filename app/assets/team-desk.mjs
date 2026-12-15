const seats={office:'운영·홍보',shipping:'물류',field:'현장지원',director:'전무'};
const stages={new:'인수 대기',doing:'진행 중',decision:'결정 요청',issue:'문제 보고',review:'결과 검토',closed:'완료',idea:'개선 제안',declined:'미채택'};
const frequencies={daily:'매 근무일',weekly:'매주',monthly:'매월'};
const weekdays={1:'월요일',2:'화요일',3:'수요일',4:'목요일',5:'금요일'};
const cycle=r=>r.frequency==='weekly'?'매주 '+weekdays[r.slot]:r.frequency==='monthly'?'매월 '+r.slot+'일':frequencies.daily;
const isIdea=t=>['idea','declined'].includes(t.stage);
const finished=t=>['closed','declined'].includes(t.stage);
const summary=t=>isIdea(t)?'제안한 실행 기한 '+t.due:(t.rule_id?'반복 · ':'')+modes[t.requires_review];
const modes={false:'담당자 완료로 종결',true:'전무 검토 후 종결'};
const kstDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'});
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
export async function mountDesk(anchor){
 const app=window.TaejangApp;
 const identity=()=>app.getAccessContext?.();
 const uid=identity()?.id;
 if(!anchor.isConnected||!uid||identity().role_simulation?.active)return;
 const root=el('section','','tdesk'),bar=el('div','','tdesk-bar');
 const dialog=el('dialog','','tdesk-window'),body=el('div'),msg=el('p');
 msg.setAttribute('role','status'); dialog.setAttribute('aria-label','업무 및 면담 관리');
 root.hidden=true;root.setAttribute('aria-label','팀 업무');anchor.after(root);
 const feedback=el('div','','td-feedback');feedback.setAttribute('role','status');
 root.append(feedback,bar,dialog);
 if(!document.getElementById('tdesk-style')){
  const css=el('link');css.rel='stylesheet';css.id='tdesk-style';css.href='/app/assets/team-desk.css';document.head.append(css);
 }
 let board,busy=false,dirty=false;
 const care=(op,data={})=>app.rpc('field_desk_v1',{op,data});
 const valid=()=>root.isConnected&&app===window.TaejangApp&&uid===identity()?.id&&identity()?.account_status==='active'&&!identity()?.role_simulation?.active;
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
  dialog.close();body.replaceChildren();dirty=false;discard.hidden=true;
  body.hidden=false;closeButton.hidden=false;msg.textContent='';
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
   const error=e?.message==='UNSTAFFED'?'해당 팀에 연결된 재직자가 없습니다. 다른 담당을 선택하세요.':
    e?.message==='STALE'?'다른 담당자가 먼저 변경했습니다. 창을 닫고 최신 내용을 확인하세요.':'처리 결과를 확인하지 못했습니다. 다시 열어 저장 여부를 확인하세요.';
   if(dialog.open)msg.textContent=error;
   else if(board&&bar.childElementCount){
    const alert=el('div',error);alert.append(button('닫기',()=>alert.remove()));feedback.append(alert);
   }else{root.hidden=false;bar.replaceChildren(el('span','업무 현황을 불러오지 못했습니다.'),button('다시 시도',refresh))}
  }finally{lock(false)}
 }
 function show(title){
  dirty=false;body.replaceChildren(el('h2',title));if(!dialog.open)dialog.showModal();dialog.scrollTop=0;
 }
 async function update(){
  const data=await rpc('board');
  if(!valid()||!data){dispose();return}
  board=data;
  root.hidden=false;
  root.dataset.ready='true';
  draw();
 }
 let filter='all',team='all';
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
 function move(t,stage,label){
  if(t.stage==='review'&&stage==='closed')return confirmReview(t);
  show(label);
  const f=el('form');
  body.append(el('h3',t.title),el('p','완료 기준 · '+t.goal),el('small',summary(t)));
  if(stage==='new')body.append(el('p',seats[t.seat]+' 팀의 인수 대기로 전환합니다. 기존 제안과 결정 내용은 이력에 남습니다.'));
  if(taskNote(t))body.append(el('p',noteHeading(t)+taskNote(t),'td-note'));
  if(stage==='issue')body.append(el('p','승인 조건 변경, 예산 초과, 기한 지연 등 진행이 어려운 사유와 필요한 결정을 알려 주세요.'));
  if(stage==='closed')body.append(el('p','결과를 남기면 바로 종결됩니다. 조건이 바뀌었거나 처리하지 못했다면 문제 보고를 이용하세요.'));
  body.append(f);
  field(f,'note',t.stage==='new'?'이해한 내용과 첫 행동':label+' 내용','textarea').maxLength=1200;
  save(f,label,values=>rpc('move',{id:t.id,revision:t.revision,stage,...values}));
 }
 function draw(){
  const director=board.seat==='director';
  const open=board.tasks.filter(t=>!finished(t)&&!isIdea(t));
  const ideas=board.tasks.filter(t=>t.stage==='idea');
  const done=board.tasks.filter(t=>t.stage==='closed'&&kstDay.format(new Date(t.last_event.at))===board.today);
  done.sort((a,b)=>Date.parse(b.last_event.at)-Date.parse(a.last_event.at));
  const late=t=>!finished(t)&&!isIdea(t)&&t.due<board.today;
  const waiting=t=>['new','decision','issue','review'].includes(t.stage)
   ?(Date.parse(board.today)-Date.parse(kstDay.format(new Date(t.last_event.at))))/86400000:0;
  const stalled=open.filter(t=>waiting(t)>=2);
  const rank=t=>director
    ?({issue:0,decision:1,review:2}[t.stage]??(late(t)||waiting(t)>=2?3:4))
    :t.stage==='new'?0:late(t)?1:t.due===board.today?2:3;
  open.sort((a,b)=>rank(a)-rank(b)||a.due.localeCompare(b.due));
  const filters=[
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
  const title=el('h2',director?'팀 업무 현황':seats[board.seat]+' 업무');
  head.append(title,button('새로고침',refresh),button('업무 보고',()=>run(async()=>{
   await update();if(valid())reportDesk();
  })),button('반복 업무',rules),button('업무 등록',()=>create(),true));
  for(const [id,label,items] of filters){
   const b=button('',()=>{filter=id;draw();bar.querySelector('[aria-pressed=true]')?.focus({preventScroll:true})});
   b.className='td-metric';b.dataset.kind=id;b.setAttribute('aria-pressed',String(filter===id));
   b.append(el('span',label),el('strong',String(items.filter(t=>team==='all'||t.seat===team).length)));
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
  more.title='최근 완료 건과 전체 처리 이력';
  toolbar.append(more);
  rows.setAttribute('aria-live','polite');
  for(const task of subset.slice(0,5)){
   const row=el('div','','td-row');
   const tag=el('span',stages[task.stage],'td-tag');tag.dataset.stage=task.stage;
   const detail=button('',()=>list(task.id));detail.className='td-detail';
   const desc=el('span',taskNote(task)||task.goal);
   if(task.stage==='review')desc.className='td-result';
   detail.append(el('strong',task.title),desc,el('small',summary(task)));
   const due=task.stage==='closed'
    ?el('span',new Date(task.last_event.at).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Seoul'})+' 완료')
    :el('span',task.due===board.today?'오늘 마감':task.due.slice(5).replace('-','.')+(late(task)?' 초과':' 마감'),late(task)?'late':'');
   const meta=el('div','','td-meta');meta.append(el('span',seats[task.seat]));
   if(!isIdea(task))meta.append(due);
   if(waiting(task)>=2)meta.append(el('small',waiting(task)+'일 대기','late'));
   const links=el('div','','td-actions');
   for(const [stage,label] of Object.entries(actionsFor(task)))links.append(button(label,()=>move(task,stage,label)));
   if(!links.childElementCount)links.append(button('상세 보기',()=>list(task.id)));
   row.append(tag,detail,meta,links);rows.append(row);
  }
  if(!subset.length){
   const empty={
    all:'진행 중인 업무가 없습니다.',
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
   const held=open.filter(t=>missing.includes(t.seat));
   const alert=el('div','','td-vacant');
   alert.append(el('strong','담당자 연결 필요 · '+missing.map(s=>seats[s]).join(', ')));
   if(held.length)alert.append(button('남은 업무 '+held.length+'건',()=>list(null,held)));
   head.after(alert);
  }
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
 function create(op='create'){
  const repeat=op==='rule',idea=op==='idea',director=board.seat==='director';
  show(repeat?'새 반복 업무':idea?'개선 제안':'업무 등록');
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
    ['office','환경정화 활동 계획','후보 장소와 일정, 참여 인원, 준비 사항을 정리해 상신합니다.','monthly',1],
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
  if(director){
   const caption=field(form,'bulletin','관리자 단톡 공유 문구 (선택)','text',null,false);
   caption.maxLength=100;caption.placeholder='개인정보 없이 작성 · 비워두면 공유 안 함';
   form.append(el('small','마감일이 된 인수 대기·진행 중 업무만 브리핑에 불러올 수 있습니다.'));
  }
  const id=crypto.randomUUID();
  save(form,repeat?'반복 등록':idea?'제안 보내기':'등록',async data=>{
   delete data.example;
   if(repeat)data.slot=Number(data.slot||1);
   await rpc(op,{...data,id,requires_review:data.requires_review==='true'});
   filter=idea?'ideas':'all';team='all';
  });
 }
 function list(id,items=board.tasks){
  show(id!=null?'업무 상세':'팀 업무');
  if(!items.length)body.append(el('p','등록된 업무가 없습니다.'));
  for(const t of items.filter(t=>id==null||t.id===id).sort((a,b)=>Number(finished(a))-Number(finished(b)))){
   const card=el('article'),late=!finished(t)&&!isIdea(t)&&t.due<board.today;
   card.append(el('strong',seats[t.seat]+' · '+stages[t.stage]+' · '+t.due+(late?' 기한 초과':''),late?'late':''),
    el('h3',t.title),el('p','완료 기준 · '+t.goal),el('small',summary(t)));
   if(taskNote(t))card.append(el('p',noteHeading(t)+taskNote(t),'td-note'));
   const history=el('details');history.append(el('summary','처리 이력'));
   for(const event of t.events){
    const state=event.from_seat?seats[event.from_seat]+' → '+seats[event.seat]:event.undo?'완료 확인 취소':stages[event.stage];
    history.append(el('p',[new Date(event.at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}),state,event.note].filter(Boolean).join(' · ')));
   }
   card.append(history);
   if(board.seat==='director'&&['new','doing'].includes(t.stage))card.append(button('담당 변경',()=>handoff(t)));
   for(const [stage,label] of Object.entries(actionsFor(t)))card.append(button(label,()=>move(t,stage,label)));
   body.append(card);
  }
  body.append(el('small','완료 업무와 미채택 제안은 최근 7일간 표시합니다.'));
 }
 // The board includes at least the last seven days of closures plus every open item.
 // Keep internal detail on screen. The printed copy starts with totals only.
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
