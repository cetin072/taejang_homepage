const seats={office:'운영·홍보',shipping:'물류',field:'현장지원',director:'전무'};
const stages={new:'인수 대기',doing:'진행 중',decision:'결정 요청',issue:'문제 보고',review:'결과 검토',closed:'완료'};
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
   const error=e?.message==='STALE'?'다른 담당자가 먼저 변경했습니다. 입력을 복사한 뒤 창을 닫고 새로고침해 주세요.':'처리 결과를 확인하지 못했습니다. 입력을 복사한 뒤 다시 열어 저장 여부를 확인하세요.';
   if(dialog.open)msg.textContent=error;
   else{root.hidden=false;bar.replaceChildren(el('span','업무 현황을 불러오지 못했습니다.'),button('다시 시도',refresh))}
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
  body.append(el('h3',t.title),el('p','완료 기준 · '+t.goal),el('small',modes[t.requires_review]));
  if(taskNote(t))body.append(el('p',noteHeading(t)+taskNote(t),'td-note'));
  if(stage==='issue')body.append(el('p','승인 조건 변경, 예산 초과, 기한 지연 등 진행이 어려운 사유와 필요한 결정을 알려 주세요.'));
  if(stage==='closed')body.append(el('p','결과를 남기면 바로 종결됩니다. 조건이 바뀌었거나 처리하지 못했다면 문제 보고를 이용하세요.'));
  body.append(f);
  field(f,'note',t.stage==='new'?'이해한 내용과 첫 행동':label+' 내용','textarea').maxLength=1200;
  save(f,label,values=>rpc('move',{id:t.id,revision:t.revision,stage,...values}));
 }
 function draw(){
  const director=board.seat==='director';
  const open=board.tasks.filter(t=>t.stage!=='closed');
  const done=board.tasks.filter(t=>t.stage==='closed'&&kstDay.format(new Date(t.last_event.at))===board.today);
  done.sort((a,b)=>Date.parse(b.last_event.at)-Date.parse(a.last_event.at));
  const late=t=>t.stage!=='closed'&&t.due<board.today;
  const rank=t=>director
    ?({issue:0,decision:1,review:2}[t.stage]??(late(t)?3:4))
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
   ['done','오늘 완료',done]
  ];
  const head=el('div','','td-head'),metrics=el('div','','td-metrics'),rows=el('div','','td-rows');
  const title=el('h2',director?'팀 업무 현황':seats[board.seat]+' 업무');
  head.append(title,button('새로고침',refresh),button('업무 등록',create,true));
  for(const [id,label,items] of filters){
   const b=button('',()=>{filter=id;draw();bar.querySelector('[aria-pressed=true]')?.focus({preventScroll:true})});
   b.className='td-metric';b.dataset.kind=id;b.setAttribute('aria-pressed',String(filter===id));
   b.append(el('span',label),el('strong',String(items.filter(t=>team==='all'||t.seat===team).length)));
   metrics.append(b);
  }
  const toolbar=el('div','','td-tools');
  toolbar.append(el('h3',filter==='all'?'우선 처리할 업무':filters.find(f=>f[0]===filter)[1]));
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
   detail.append(el('strong',task.title),desc,el('small',modes[task.requires_review]));
   const due=task.stage==='closed'
    ?el('span',new Date(task.last_event.at).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Seoul'})+' 완료')
    :el('span',task.due===board.today?'오늘 마감':task.due.slice(5).replace('-','.')+(late(task)?' 초과':' 마감'),late(task)?'late':'');
   const meta=el('div','','td-meta');meta.append(el('span',seats[task.seat]),due);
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
    late:'기한이 지난 업무가 없습니다.',
    today:'오늘 마감할 업무가 없습니다.',
    done:'오늘 완료한 업무가 없습니다.'
   };
   rows.append(el('p',empty[filter],'td-empty'));
  }
  if(subset.length>5)rows.append(button('해당 업무 '+subset.length+'건 모두 보기',()=>list(null,subset)));
  bar.replaceChildren(head,metrics,toolbar,rows);
  if(['director','field'].includes(board.seat)){
   const footer=el('div','','td-interviews');
   footer.append(el('strong','근로자 면담'),button('면담 작성',()=>run(interview)));
   if(director)footer.append(button('면담 원문',()=>run(records)));
   bar.append(footer);
  }
 }
 function refresh(){return run(update)}
 function save(form,label,fn){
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
    try{await fn(Object.fromEntries(new FormData(form)))}
    finally{hint.textContent=''}
    dirty=false;msg.textContent='';dialog.scrollTop=0;
    body.replaceChildren(el('p','저장했습니다.'));
    if(label==='결정 전달')body.append(el('p','결정이 전달되어 담당자의 진행 업무로 돌아갔습니다.'));
    try{await update()}catch{msg.textContent='저장은 완료됐습니다. 창을 닫고 업무 현황을 새로고침해 주세요.'}
   });
  }
  form.append(hint,button(label,submit,true));
  form.onsubmit=e=>{e.preventDefault();submit()};
 }
 function create(){
  show('업무 등록');const form=el('form');body.append(form);
  field(form,'seat','담당','text',board.seat==='director'?{'':'담당 선택',...seats}:{[board.seat]:seats[board.seat]});
  field(form,'title','업무명').maxLength=160;
  field(form,'goal','완료 기준과 제출할 결과','textarea').maxLength=1200;
  field(form,'due','기한','date').value=localTime().slice(0,10);
  field(form,'requires_review','완료 방식','text',modes);
  const id=crypto.randomUUID();
  save(form,'등록',data=>rpc('create',{...data,id,requires_review:data.requires_review==='true'}));
 }
 function list(id,items=board.tasks){
  show(id!=null?'업무 상세':'팀 업무');
  if(!items.length)body.append(el('p','등록된 업무가 없습니다.'));
  for(const t of items.filter(t=>id==null||t.id===id).sort((a,b)=>Number(a.stage==='closed')-Number(b.stage==='closed'))){
   const card=el('article'),late=t.stage!=='closed'&&t.due<board.today;
   card.append(el('strong',seats[t.seat]+' · '+stages[t.stage]+' · '+t.due+(late?' 기한 초과':''),late?'late':''),
    el('h3',t.title),el('p','완료 기준 · '+t.goal),el('small',modes[t.requires_review]));
   if(taskNote(t))card.append(el('p',noteHeading(t)+taskNote(t),'td-note'));
   const history=el('details');history.append(el('summary','처리 이력'));
   for(const event of t.events)history.append(el('p',[new Date(event.at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}),event.undo?'완료 확인 취소':stages[event.stage],event.note].filter(Boolean).join(' · ')));
   card.append(history);
   for(const [stage,label] of Object.entries(actionsFor(t)))card.append(button(label,()=>move(t,stage,label)));
   body.append(card);
  }
  body.append(el('small','완료한 업무는 최근 7일간 표시합니다.'));
 }
 async function interview(){
  const roster=await rpc('roster');if(!valid())return;
  show('면담일지 · 이번 주 미면담 '+roster.filter(p=>!p.done).length+'명');
  const form=el('form');form.autocomplete='off';
  body.append(el('p','재촉하지 말고 들은 대로 적어 주세요. 안전사고·학대·자해 관련 이야기가 나오면 즉시 면담을 멈추고 전무에게 보고하세요.','late'),form);
  field(form,'person','근로자','text',{'':'직원 선택',...Object.fromEntries(roster.map(p=>[p.person,p.name+(p.done?' · 이번 주 면담함':'')]))});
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
  field(group,'follow','다음 확인일','date',null,false);
  action.onchange=()=>{group.disabled=group.hidden=action.value!=='있음'};action.onchange();
  const id=crypto.randomUUID();
  form.append(el('p','제출 후 원문은 전무만 다시 볼 수 있습니다.'));
  save(form,'확인 후 제출',data=>rpc('submit',{...data,id}));
 }
 async function records(){
  const rows=await rpc('index');if(!valid())return;
  show('면담 원문 · 전무 전용');
  if(!rows.length)body.append(el('p','접수된 면담이 없습니다.'));
  const grouped=new Map();
  for(const r of rows){
   if(!grouped.has(r.person))grouped.set(r.person,[]);
   grouped.get(r.person).push(r);
  }
  for(const group of grouped.values()){
   const card=el('article');card.append(el('h3',group[0].name+' · '+group.length+'회'));
   if(group.length>1)card.append(button('최근 두 면담 비교',()=>run(()=>compare(group))));
   for(const r of group)card.append(button([r.held.slice(0,10),r.kind,r.checked?'확인함':'미확인',r.follow?'후속 '+r.follow:''].join(' · '),()=>run(()=>read(r))));
   body.append(card);
  }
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
  const {original:o,checked,writer}=await rpc(op,{id:r.id});if(!valid())return;
  show(r.name+' · '+o.kind+' 면담');
  body.append(el('p',[o.held.replace('T',' '),o.place,o.shift,writer].join(' · ')));
  for(const [k,q] of Object.entries(questions))body.append(el('h3',q+' '+(o[k+'State']||'')),el('p',o[k]||'미기재'));
  body.append(el('h3','조치 · '+o.action),el('p',[o.site&&'현장 해결',o.report&&'전무 보고',o.family&&'보호자 연락',o.support&&'근로지원인 협의',o.result,o.follow].filter(Boolean).join(' · ')));
  if(!checked)body.append(button('원문 확인 기록',()=>run(()=>read(r,'confirm')),true));
  body.append(button('목록',()=>run(records)));
 }
 await refresh();
}
