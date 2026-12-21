import { erpUpdates, updateRoles } from './erp-updates.mjs';

const labels={operations_manager:'운영총괄',ceo:'대표이사',super_admin:'시스템 관리',
  promotion_lead:'운영팀장',department_lead:'부서팀장',field_lead:'현장반장',
  logistics_lead:'물류팀장',worker_support_lead:'근로지원팀장',promotion_staff:'홍보직원'};
const el=(tag,value='',cls='')=>{
  const node=document.createElement(tag);node.textContent=value;if(cls)node.className=cls;return node;
};
const button=(label,fn,quiet=true)=>{
  const node=el('button',label,'button'+(quiet?' button-quiet':''));node.type='button';node.onclick=fn;return node;
};
const roleCodes=ctx=>(ctx?.actual_roles||[]).map(r=>r.code??r).filter(r=>updateRoles.includes(r));
const intersects=(a,b)=>a.some(r=>b.includes(r));
export function entriesForRole(roles,manager=false){
  return erpUpdates.filter(u=>manager||intersects(u.roles,roles))
    .sort((a,b)=>b.date.localeCompare(a.date));
}
export function receiptState(update,receipt){
  return update.action&&receipt?.completed_at?'조치 완료 보고':receipt?.acknowledged_at
    ?(update.action?'조치 필요':'확인 완료'):'미확인';
}
export function pendingCounts(updates,receipts){
  const map=new Map(receipts.map(r=>[r.key,r]));
  return {unread:updates.filter(u=>!map.get(u.key)?.acknowledged_at).length,
    action:updates.filter(u=>u.action&&!map.get(u.key)?.completed_at).length};
}
const production=()=>['taejang.co.kr','www.taejang.co.kr'].includes(location.hostname);
const openMenu=key=>window.TaejangDashboard?.openMenu(key);
const permitted=key=>{
  const app=window.TaejangApp,reg=window.TaejangPlatformNavigationRegistry;
  const base=reg?.roleAllows(reg?.byKey(key),app?.getRoute?.(),app)??false;
  return window.TaejangMenuAuthority?.allowed(key,base)??base;
};

function session(root){
  const app=window.TaejangApp;
  const context=()=>app?.getAccessContext?.();
  const ctx=context(),uid=ctx?.id,roles=roleCodes(ctx),route=app?.getRoute?.();
  const manager=roles.includes('operations_manager')&&route==='operations_manager';
  const eligible=()=>uid&&ctx?.account_status==='active'&&!ctx?.role_simulation?.active&&roles.length;
  if(!eligible())return null;
  const roleKey=[...roles].sort().join(',');
  const valid=()=>root.isConnected&&app===window.TaejangApp&&uid===context()?.id
    &&context()?.account_status==='active'&&!context()?.role_simulation?.active
    &&roleKey===[...roleCodes(context())].sort().join(',')&&route===app?.getRoute?.();
  const events=new AbortController();
  const dispose=()=>{root.replaceChildren();root.remove();events.abort();observer.disconnect();};
  const observer=new MutationObserver(()=>{if(!root.isConnected)dispose();});
  observer.observe(root.parentNode,{childList:true});
  for(const event of ['taejang-app-ready','taejang-capabilities-changed','taejang-menu-authority-changed'])
    document.addEventListener(event,()=>{if(!valid())dispose();},{signal:events.signal});
  document.getElementById('logout-button')?.addEventListener('click',dispose,{signal:events.signal});
  window.addEventListener('pagehide',dispose,{signal:events.signal});
  return {app,uid,roles,manager,valid,live:production(),dispose};
}

async function readStatus(s,updates,team=false){
  if(!s.live)return {own:[],team:[]};
  const keys=updates.map(u=>u.key), own=[], byId=new Map();
  // Read in bounded batches so a growing history remains available.
  for(let i=0;i<keys.length;i+=200){
    const data=await s.app.rpc('get_erp_update_status',{p_keys:keys.slice(i,i+200),p_team:team});
    if(!Array.isArray(data?.own)||(team&&!Array.isArray(data?.team)))throw Error('ERP_UPDATE_INVALID_RESPONSE');
    own.push(...data.own);
    for(const member of data.team||[]){
      if(!byId.has(member.id))byId.set(member.id,{...member,receipts:[]});
      byId.get(member.id).receipts.push(...member.receipts);
    }
  }
  return {own,team:[...byId.values()]};
}

export async function mountUpdateSummary(anchor){
  if(!anchor?.isConnected)return;
  const root=el('section','','dashboard-section');root.setAttribute('aria-label','ERP 업데이트 요약');
  anchor.after(root);const s=session(root);
  if(!s){root.remove();return;}
  const updates=entriesForRole(s.roles);
  const title=el('h3','ERP 업데이트'),status=el('p',s.live?'확인 상태를 불러오는 중…':'미리보기 · 실제 확인 기록은 저장하지 않습니다.','help');
  const actions=el('div','','quick-links');
  actions.append(button('업데이트 확인',()=>openMenu('erp.updates')));
  root.append(title,status,actions);
  if(!s.live)return;
  try{
    const result=await readStatus(s,updates);
    if(!s.valid())return;
    const count=pendingCounts(updates,result.own);
    status.textContent=count.unread||count.action
      ?'미확인 '+count.unread+'건 · 조치 필요 '+count.action+'건':'확인하거나 조치할 새 업데이트가 없습니다.';
  }catch{if(s.valid())status.textContent='확인 상태를 불러오지 못했습니다. 업데이트 화면에서 다시 확인하세요.';}
}

function queueTaskDraft(s,update){
  if(!s.valid()||!s.live||!s.manager||!update.action)return;
  const expires=Date.now()+60000;
  const consume=(uid,today)=>{
    if(window.TaejangERPUpdateDraft===consume)delete window.TaejangERPUpdateDraft;
    if(uid!==s.uid||Date.now()>expires||window.TaejangApp!==s.app
      ||s.app.getAccessContext?.()?.role_simulation?.active)return null;
    return {seat:update.seat,title:'ERP 업데이트 확인: '+update.title,
      goal:update.action+' ERP 업데이트 화면에서 조치 완료 보고를 남겨 주세요.',
      due:today,requires_review:true,source:update.date+' '+update.title,warnings:[]};
  };
  window.TaejangERPUpdateDraft=consume;
  openMenu('dashboard');
}

export async function mountUpdateCenter(container){
  if(!container?.isConnected)return;
  const root=el('section','','employee-management');container.replaceChildren(root);
  const s=session(root);
  if(!s){root.remove();container.append(el('p','실제 ERP 업무 계정으로 로그인한 후 확인해 주세요.','message'));return;}
  const updates=entriesForRole(s.roles,s.manager);
  const mine=entriesForRole(s.roles);
  let data={own:[],team:[]},loading=true,busy=false,failed=false,filter='pending';
  const header=el('header','','employee-toolbar');
  header.append(el('h2','ERP 업데이트'));
  const intro=el('p',s.live?'운영 반영된 기능의 변경 기록입니다. 확인과 후속 조치 완료 보고는 별도로 남습니다.':
    '검수용 미리보기입니다. 운영 반영 전에는 실제 확인 기록과 업무지시를 저장하지 않습니다.','help');
  const status=el('p','불러오는 중…','message');status.setAttribute('role','status');
  const controls=el('div','','quick-links'), list=el('div');
  const summary=el('p','','help');
  root.append(header,intro,summary,controls,status,list);

  function render(){
    if(!s.valid())return;
    const own=new Map(data.own.map(r=>[r.key,r]));
    const counts=pendingCounts(mine,data.own);
    summary.textContent=s.live&&!loading&&!failed
      ?'내 미확인 '+counts.unread+'건 · 내 조치 필요 '+counts.action+'건'
      :'';
    controls.replaceChildren();
    for(const [value,label] of [['pending','미확인·조치 필요'],['week','최근 7일'],['all','전체 기록']]){
      const b=button(label,()=>{filter=value;render();},filter!==value);
      b.setAttribute('aria-pressed',String(filter===value));controls.append(b);
    }
    controls.append(button('새로고침',refresh));
    for(const control of controls.children)control.disabled=busy||loading;
    list.replaceChildren();
    if(loading)return;
    const cutoff=new Date(Date.now()-6*86400000).toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'});
    const visible=updates.filter(u=>{
      if(filter==='all')return true;
      if(filter==='week')return u.date>=cutoff;
      const myPending=intersects(u.roles,s.roles)&&(!own.get(u.key)?.acknowledged_at||(u.action&&!own.get(u.key)?.completed_at));
      const teamPending=s.manager&&data.team.some(p=>intersects(u.roles,p.roles)&&
        (!p.receipts.find(r=>r.key===u.key)?.acknowledged_at||(u.action&&!p.receipts.find(r=>r.key===u.key)?.completed_at)));
      return myPending||teamPending||(s.manager&&!s.live&&u.action);
    });
    if(!visible.length)list.append(el('p','해당 업데이트가 없습니다.','message'));
    for(const u of visible){
      const card=el('section','','dashboard-section');card.dataset.erpUpdateKey=u.key;
      card.append(el('p',u.date+' · '+u.roles.map(r=>labels[r]).join(' · '),'help'),el('h3',u.title),el('p',u.summary));
      if(u.action)card.append(el('p','필요한 조치: '+u.action));
      const ownTarget=intersects(u.roles,s.roles);
      const receipt=own.get(u.key);
      if(ownTarget)card.append(el('p',s.live&&!failed?receiptState(u,receipt):'미리보기 또는 확인 상태 미조회','status-label'));
      if(s.manager&&s.live&&!failed){
        const people=data.team.filter(p=>intersects(u.roles,p.roles));
        const waiting=people.filter(p=>!p.receipts.find(r=>r.key===u.key)?.acknowledged_at);
        const done=people.filter(p=>p.receipts.find(r=>r.key===u.key)?.completed_at);
        const detail=el('details');
        detail.append(el('summary','팀 확인 '+(people.length-waiting.length)+'/'+people.length
          +(u.action?' · 조치 완료 보고 '+done.length+'/'+people.length:'')));
        for(const p of people)detail.append(el('p',p.name+' · '+receiptState(u,p.receipts.find(r=>r.key===u.key))));
        if(!people.length)detail.append(el('p','해당 역할의 활성 계정 없음','help'));
        card.append(detail);
      }
      const actions=el('div','','quick-links');
      if(u.menu!=='erp.updates'){
        const link=button(u.menuLabel+' 열기',()=>{if(s.valid())openMenu(u.menu);});
        link.disabled=!permitted(u.menu);actions.append(link);
        if(link.disabled)card.append(el('p','관련 메뉴 권한이 필요합니다.','help'));
      }
      if(ownTarget&&!receipt?.acknowledged_at) {
        const b=button('확인',()=>mark(u,false),false);b.disabled=busy||failed||!s.live;actions.append(b);
      }
      if(ownTarget&&u.action&&!receipt?.completed_at){
        const b=button('조치 완료 보고',()=>mark(u,true),false);
        b.disabled=busy||failed||!s.live;actions.append(b);
      }
      if(s.manager&&u.action){
        const b=button('업무지시 작성',()=>queueTaskDraft(s,u));
        b.disabled=busy||!s.live;actions.append(b);
      }
      card.append(actions);list.append(card);
    }
  }
  async function refresh(){
    if(busy||!s.valid())return;
    loading=true;failed=false;status.textContent='불러오는 중…';render();
    try{
      const next=await readStatus(s,updates,s.manager);
      if(!s.valid())return;
      data=next;status.textContent=s.live?'':'검수용 화면 · 실제 기록은 저장되지 않습니다.';
    }catch{if(s.valid()){failed=true;data={own:[],team:[]};status.textContent='확인 기록을 불러오지 못했습니다. 새로고침 후 다시 시도하세요.';}}
    finally{loading=false;render();}
  }
  async function mark(update,done){
    if(!s.valid()||!s.live||busy||failed||!mine.includes(update))return;
    if(done&&!window.confirm('실제 후속 조치를 완료했나요? 이 보고는 인사·근태 데이터를 자동 수정하지 않습니다.'))return;
    busy=true;status.textContent='저장 중…';render();
    try{
      const changed=await s.app.rpc('acknowledge_erp_update',{p_key:update.key,p_done:done});
      if(!s.valid())return;
      if(changed?.key!==update.key||!changed.acknowledged_at)throw Error('ERP_UPDATE_INVALID_RESPONSE');
      data.own=data.own.filter(r=>r.key!==update.key).concat(changed);
      const member=data.team.find(p=>p.id===s.uid);
      if(member)member.receipts=member.receipts.filter(r=>r.key!==update.key).concat(changed);
      status.textContent=done?'조치 완료 보고를 저장했습니다.':'확인 기록을 저장했습니다.';
    }catch{if(s.valid()){failed=true;status.textContent='저장 결과를 확인하지 못했습니다. 새로고침 후 상태를 확인해 주세요.';}}
    finally{busy=false;render();}
  }
  await refresh();
}
