// The director's existing board carries every open job and at least seven days of
// closures. Keep the original references for drill-down; never read free text.
export function teamFlow(board,now=Date.now()){
 if(board?.seat!=='director')return null;
 const day=86400000, offset=9*3600000;
 const today=Date.parse(board.today);
 if(!Number.isFinite(today))return null;
 const start=today-6*day;
 const since=new Date(start).toISOString().slice(0,10);
 const recent=at=>at>=start-offset&&at<today+day-offset;
 const out={since,open:[],late:[],unaccepted:[],decisions:[],reviews:[],issues:[],rework:[],
  completed:[],onTime:[],repeatDue:[],repeatDone:[],reviewed:[],returned:[],adopted:[],implemented:[],ideas:[],waitHours:null};
 const entered=new Map(),returnedAt=new Map();
 let totalWait=0,waiting=0;
 for(const t of board.tasks||[]){
  const history=t.events||[];
  const latest=t.last_event??history.at(-1);
  const at=Date.parse(latest?.at),due=Date.parse(t.due);
  let submitted,revision,reviewed=false,returned=false;
  for(let i=0;i<history.length;i++){
   const e=history[i],prev=history[i-1]?.stage;
   if(e.stage==='review'&&!e.undo)submitted=Date.parse(e.at);
   if(prev==='idea'&&e.stage==='new'&&recent(Date.parse(e.at)))out.adopted.push(t);
   if(prev!=='review'||history[i+1]?.undo)continue;
   if(e.stage==='doing')revision=Date.parse(e.at);
   if((e.stage==='doing'||e.stage==='closed')&&recent(Date.parse(e.at))){
    reviewed=true;
    if(e.stage==='doing')returned=true;
   }
  }
  // Each job counts once, even if sent back several times.
  if(reviewed)out.reviewed.push(t);
  if(returned)out.returned.push(t);
  if(t.rule_id&&due>=start&&due<today){
   out.repeatDue.push(t);
   if(t.stage==='closed')out.repeatDone.push(t);
  }
  if(t.stage==='closed'&&recent(at)){
   out.completed.push(t);
   // A late director confirmation must not penalize an on-time submission.
   if((t.requires_review?submitted:at)<due+day-offset)out.onTime.push(t);
   if(history[0]?.stage==='idea')out.implemented.push(t);
  }
  const active=t.stage==='review'&&latest?.undo?submitted:at;
  entered.set(t,Number.isFinite(active)?active:Infinity);
  if(t.stage==='idea')out.ideas.push(t);
  if(!['new','doing','decision','review','issue'].includes(t.stage))continue;
  out.open.push(t);
  if(due<today)out.late.push(t);
  if(t.stage==='new'&&at<today-day-offset)out.unaccepted.push(t);
  if(t.stage==='doing'&&Number.isFinite(revision)){
   out.rework.push(t);
   returnedAt.set(t,revision);
  }
  if(t.stage==='review')out.reviews.push(t);
  if(t.stage==='issue')out.issues.push(t);
  if(t.stage==='decision'){
   out.decisions.push(t);
   if(Number.isFinite(at)&&at<=now){totalWait+=now-at;waiting++}
  }
 }
 if(waiting)out.waitHours=totalWait/waiting/3600000;
 for(const list of [out.open,out.ideas,out.decisions,out.reviews,out.issues,out.unaccepted]){
  list.sort((a,b)=>entered.get(a)-entered.get(b));
 }
 out.rework.sort((a,b)=>returnedAt.get(a)-returnedAt.get(b));
 out.late.sort((a,b)=>a.due.localeCompare(b.due));
 return out;
}
