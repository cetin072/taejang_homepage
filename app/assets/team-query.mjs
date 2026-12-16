// Search only the existing director board. Never inspect notes or interview data.
const queryPending = t => ['new','doing','decision','issue','review'].includes(t.stage);
const queryDecision = t => ['issue','decision','review'].includes(t.stage);
const queryDayMs = 86400000;
const queryDays = (end,start) => (Date.parse(end)-Date.parse(start))/queryDayMs;
function queryUpdatedDay(t){
 const at=Date.parse(t.last_event?.at);
 return Number.isFinite(at)?new Date(at+9*3600000).toISOString().slice(0,10):'';
}
function queryOrder(today){
 // Match the director's existing queue, then the earliest deadline.
 const priority=t=>({issue:0,decision:1,review:2}[t.stage]??
  (t.due<today||t.stage==='new'&&queryDays(today,queryUpdatedDay(t))>=2?3:4));
 return (a,b)=>a.stage==='closed'&&b.stage==='closed'
  ?Date.parse(b.last_event.at)-Date.parse(a.last_event.at)
  :priority(a)-priority(b)||a.due.localeCompare(b.due);
}

export function searchTasks(board,query){
 if(board?.seat!=='director')return {items:[],label:'전무 전용'};
 const {today,tasks}=board;
 const filters=[],labels=[];
 function add(label,test){labels.push(label);filters.push(test)}
 const input=String(query??'').normalize('NFC').toLowerCase().replace(/[?!.,？]/g,' ').replace(/\s+/g,' ').trim();
 let text=input;
 // Remove only whole, recognized phrases. All other words must match the title.
 function take(pattern,accept){
  text=text.replace(new RegExp('(?:^| )('+pattern.source+')(?= |$)','g'),(_,match,...parts)=>{
   accept(match,...parts.slice(0,-2));return ' ';
  }).replace(/ +/g,' ').trim();
 }
 take(/(물류|운영·홍보|운영|홍보|현장 ?지원|현장|전무)(?:팀장?|담당)?(?:에서|의|이|은|는)?/,(_,team)=>{
  const seat=team==='물류'?'shipping':team.startsWith('현장')?'field':team==='전무'?'director':'office';
  add(team,t=>t.seat===seat);
 });
 let stage,periodLabel;
 function only(key,label){stage=key;add(label,t=>t.stage===key)}
 take(/(?:아직 )?(?:인수 (?:안 ?한|못 ?한|안 ?된)|미인수|인수 ?대기)/,()=>only('new','인수 대기'));
 take(/(?:내가 )?결정(?:할|해야 할| ?요청| ?대기| ?필요)?/,()=>only('decision','결정 요청'));
 take(/(?:내가 )?(?:결과 )?검토(?:할|해야 할| ?대기| ?요청)?/,()=>only('review','결과 검토'));
 take(/문제(?: ?보고)?/,()=>only('issue','문제 보고'));
 take(/진행 ?중(?:인)?/,()=>only('doing','진행 중'));
 take(/(?:개선 )?제안/,()=>only('idea','개선 제안'));
 take(/완료(?:된|한)?/,()=>only('closed','완료'));
 take(/(?:([1-9]\d{0,3})일 ?이상 )?(기한 ?초과|지연|늦은|대기)(?:된|중)?/,(_,n,kind)=>{
  const waiting=kind==='대기',days=Number(n||1);
  add(days+'일 이상 '+(waiting?'대기':'지연'),t=>waiting
   ?['new','decision','issue','review'].includes(t.stage)&&queryDays(today,queryUpdatedDay(t))>=days
   :queryPending(t)&&queryDays(today,t.due)>=days);
 });
 take(/(오늘|어제|내일|이번 ?주|다음 ?주)(?:까지)?/, (match,period)=>{
  const weekStart=-((new Date(today).getUTCDay()+6)%7);
  const range=period.endsWith('주');
  const first=range?weekStart+(period.startsWith('다음')?7:0):{오늘:0,어제:-1,내일:1}[period];
  const completed=stage==='closed';
  periodLabel=match+(completed?' 완료':' 마감');
  add(periodLabel,t=>{
   const day=queryDays(completed?queryUpdatedDay(t):t.due,today);
   return (completed||queryPending(t))&&(match.endsWith('까지')||day>=first)&&day<=first+(range?6:0);
  });
 });
 take(/마감(?:인|하는)?|미완료|진행|전체/,()=>add('미완료',queryPending));
 take(/일|업무|업무들|건|것|목록|보여 ?줘|보여주세요|알려 ?줘|찾아 ?줘/,()=>{});
 if(text){
  const words=text.split(' ');
  add('업무명 검색',t=>{
   const title=t.title.normalize('NFC').toLowerCase();
   return words.every(w=>title.includes(w));
  });
 }
 const items=tasks.filter(t=>(stage||queryPending(t))&&filters.every(test=>test(t)));
 const parts=periodLabel?labels.filter(label=>label!=='완료'&&label!=='미완료'):labels;
 return {items:items.sort(queryOrder(today)),label:[...new Set(parts)].join(' · ')||'진행 업무'};
}

export function directorSummary(board){
 if(board?.seat!=='director')return '';
 const {today,tasks}=board;
 const open=tasks.filter(queryPending).sort(queryOrder(today));
 const closed=tasks.filter(t=>t.stage==='closed'&&queryUpdatedDay(t)===today).length;
 const waiting=open.filter(queryDecision);
 const late=open.filter(t=>t.due<today);
 const lines=[
  today+' 팀 업무',
  '오늘 완료 '+closed+'건 · 미완료 '+open.length+'건',
  '결정·검토·문제 보고 '+waiting.length+'건 · 기한 초과 '+late.length+'건 (7일 이상 '+late.filter(t=>queryDays(today,t.due)>=7).length+'건)',
 ];
 const focus=open.filter(t=>queryDecision(t)||t.due<=today||t.stage==='new'&&queryDays(today,queryUpdatedDay(t))>=2);
 if(focus.length){
  lines.push('','먼저 확인할 업무'+(focus.length>3?' (총 '+focus.length+'건 중 3건)':''));
  for(const t of focus.slice(0,3)){
   const reason={issue:'문제 보고',decision:'결정 요청',review:'결과 검토',new:'인수 대기',doing:'진행 중'}[t.stage];
   lines.push('· '+reason+' / '+t.due+' 마감 / '+t.title);
  }
 }
 return lines.join('\n');
}
