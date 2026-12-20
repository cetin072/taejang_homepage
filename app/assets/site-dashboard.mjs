const kst=new Intl.DateTimeFormat('ko-KR',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Seoul'});
const when=v=>!v||!Number.isFinite(Date.parse(v))?'미확인':v.length===10?v:kst.format(new Date(v));
const day=v=>new Date(+v+32400000).toISOString().slice(0,10);
const review=(d,s,kind)=>d.reviews.find(r=>r.site===s.id && r.kind===kind);
const status=v=>v==null?'미확인':v?'있음':'없음';
export function overdue(at,now=Date.now()){
  const slot=new Date(now-75*60000);
  slot.setUTCMinutes(0,0,0);
  while(![22,1,3,12].includes(slot.getUTCHours()))slot.setUTCHours(slot.getUTCHours()-1);
  return !Number.isFinite(Date.parse(at))||Date.parse(at)<+slot||Date.parse(at)>now;
}
function pendingReview(s){
  return s.id==='barodaebi' && s.stock===0 && !s.next && s.publication.status==='확인 필요'
    && /^물품 원고 [1-9]\d*편 승인 대기(?:$| · )/.test(s.publication.detail);
}
export function warnings(data,s){
  const issues=new Set(s.alerts);
  if(pendingReview(s)){
    issues.delete('원고 소진');
    issues.add('승인 대기');
  }else if(s.repo && s.stock===0)issues.add('원고 소진');
  if(s.run.status==='실패')issues.add('자동화 실패');
  if(s.publication.status==='발행 지연')issues.add('발행 지연');
  if(s.health.status==='실패')issues.add('접속 실패');
  else issues.delete('접속 실패');
  if(s.repo){
    const source=Date.parse(s.sourceAt);
    if(!Number.isFinite(source))issues.add('발행 정보 미수신');
    else if(Date.now()-source>13*3600000)issues.add('발행 정보 갱신 지연');
  }
  if(s.health.status==='지연')issues.add('접속 지연');
  if(s.sitemap.status==='실패')issues.add('사이트맵 확인 실패');
  if(!s.latest)issues.add('최근 공개 글 미확인');
  if(!pendingReview(s)&&['미확정','확인 필요','확인 실패','미연동'].includes(s.publication.status))issues.add('발행 '+s.publication.status);
  if(s.run.status==='확인 실패')issues.add('실행 확인 실패');
  if(s.ads.txt==='불일치')issues.add('판매자 ID 불일치');
  if(review(data,s,'ads')?.value==='조치 필요')issues.add('심사 조치 필요');
  const manual=review(data,s,'schedule');
  if(s.id==='tistory' && (!manual||manual.value==='미확인'||Date.parse(manual.value)<Date.now()))issues.add('예약 재확인');
  return [...issues];
}
export function followUp(s,issues){
  const has=pattern=>issues.some(w=>pattern.test(w));
  if(s.id==='tistory'&&has(/예약 재확인/))return has(/사이트맵 확인 실패/)?'사이트맵과 티스토리 글 관리를 각각 확인하세요.':'티스토리 글 관리에서 예약을 확인하고 결과를 기록하세요.';
  if(has(/접속 실패|사이트맵 확인 실패/))return '접속과 사이트맵을 다시 확인하세요.';
  if(has(/미수신|갱신 지연|실행 확인 실패/))return '발행 기록의 수신 시각과 최근 실행을 대조하세요.';
  if(has(/자동화 실패|발행 지연/))return '운영 글과 실행 이력을 대조한 뒤 누락 단계만 복구하세요.';
  if(has(/승인 대기|검수 대기/))return '대기 중인 버전의 검수 결과를 확인하세요.';
  if(has(/원고 1편 남음/))return '마지막 예약분 발행 전에 다음 원고를 준비하세요.';
  if(has(/원고 소진|원고 부족/))return '검수한 원고를 보충하고 다음 발행일을 확인하세요.';
  if(has(/판매자|심사/))return '판매자 정보와 광고 심사 기록을 확인하세요.';
  return '사이트 상세에서 확인 항목과 다음 예약을 대조하세요.';
}
function el(tag,value,cls){
  const e=document.createElement(tag);
  if(value!=null)e.textContent=value;
  if(cls)e.className=cls;
  return e;
}
function button(label,fn){
  const b=el('button',label);b.type='button';b.onclick=fn;return b;
}
function link(title,url){
  try{
    const u=new URL(url);
    if(u.protocol==='https:'&&!u.username&&!u.password){
      const a=el('a',title);a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';return a;
    }
  }catch{}
  return el('span',title);
}
async function api(app,action){
  const c=app.getConfig();
  const r=await fetch(c.url+'/functions/v1/site-dashboard',{
    method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(action==='refresh'?30000:18000),
    headers:{apikey:c.publishableKey,Authorization:'Bearer '+app.getSession().access_token,'Content-Type':'application/json'},
    body:JSON.stringify({action})
  });
  if(!r.ok)throw Object.assign(Error(),{status:r.status});
  return r.json();
}
export async function summary(header,app){
  const data=await api(app,'read');
  if(!header.isConnected||!data.owner||window.TaejangApp!==app)return;
  const lines=data.sites.flatMap(s=>warnings(data,s).map(w=>s.name+' · '+w));
  if(overdue(data.checkedAt))lines.unshift('정기 점검 지연');
  if(lines.length){
    const a=el('a','사이트 확인 '+lines.length+'건 · '+lines.slice(0,2).join(' / '));
    a.href='?view=strategy.sites';header.append(a);
  }
}
function nextText(d,s){
  if(pendingReview(s))return '승인 전 · 예약 없음';
  if(s.next)return when(s.next.at);
  const v=review(d,s,'schedule')?.value;
  if(!v)return s.id==='tistory'?'수동 확인 필요':s.publication.status==='완료'?'미확정':s.publication.status;
  if(v.includes('T')&&Date.parse(v)<=Date.now())return '지난 예약 · 재확인 필요';
  return '수동 · '+(v.includes('T')?when(v):v);
}
function cell(label,value,note){
  const c=el('div');c.append(el('small',label),value instanceof Node?value:el('strong',value));
  if(note)c.append(el('small',note));return c;
}
function manual(app,data,site,kind,changed){
  const schedule=kind==='schedule';
  const box=el('section'),title=schedule?'다음 예약 확인':'애드센스 심사 확인';
  box.append(el('strong',title));
  const rows=data.reviews.filter(r=>r.site===site.id&&r.kind===kind);
  if(rows.length){
    const past=el('details');past.append(el('summary','수동 기록 '+rows.length+'건'));
    for(const r of rows)past.append(el('p',r.value+' · '+r.reviewer_name+' · '+when(r.checked_at)));
    box.append(past);
  }
  if(!data.owner)return box;
  const field=el('select'),time=el('input'),msg=el('small');
  field.setAttribute('aria-label',title);
  for(const v of schedule?['예약 시각','예약 없음','미확인']:['미확인','미신청','검토 중','승인','조치 필요'])field.add(new Option(v,v));
  if(!schedule)field.value=rows[0]?.value||'미확인';
  time.type='datetime-local';time.setAttribute('aria-label','예약 시각 (한국 시간)');
  field.onchange=()=>{time.hidden=field.value!=='예약 시각'};
  const save=button('확인 기록 저장',async()=>{
    const date=field.value==='예약 시각';
    if(date&&!(Date.parse(time.value+'+09:00')>Date.now())){msg.textContent='앞으로의 예약 시각을 선택하세요.';return}
    save.disabled=true;
    try{
      const result=await app.rpc('site_dashboard_access',{p_action:kind,p_site:site.id,p_value:date?time.value+'+09:00':field.value});
      if(!result?.owner)throw Error();
      changed(result.reviews);
    }catch{msg.textContent='저장하지 못했습니다. 권한과 입력값을 확인하세요.'}
    finally{save.disabled=false}
  });
  box.append(field);if(schedule)box.append(time);box.append(save,msg);
  return box;
}
export function mount(target,app){
  if(!app.getContext()?.can_view_sites||app.getContext()?.role_simulation?.active)return;
  if(!document.querySelector('link[data-sites]')){
    const style=el('link');style.dataset.sites='';style.rel='stylesheet';style.href=new URL('./site-dashboard.css',import.meta.url);document.head.append(style);
  }
  const root=el('section',null,'site-watch'),header=el('div',null,'sw-head'),body=el('div'),notice=el('p','저장된 점검 결과를 불러오는 중입니다.');
  notice.setAttribute('role','status');
  const actor=app.getSession().user.id;
  const alive=()=>root.isConnected&&window.TaejangApp===app&&app.getSession()?.user?.id===actor;
  let data,waiting=false,only=false;
  const check=button('접속 상태 점검',async()=>{
    if(waiting)return;
    waiting=check.disabled=true;
    try{
      notice.textContent='공개 사이트 접속 상태를 확인하고 있습니다.';
      await api(app,'refresh');
      if(alive()&&await read())notice.textContent+=' · 접속 상태 갱신 완료';
    }catch(e){failure(e)}
    finally{waiting=false;check.disabled=!data?.canRefresh}
  });
  const reload=button('저장값 다시 보기',()=>read());
  check.hidden=true;
  check.title='공개 사이트 접속 상태만 다시 확인합니다.';
  header.append(el('h2','자동화 사이트 현황'),reload,check);
  root.append(header,notice,body);target.replaceChildren(root);
  function failure(e){
    if([401,403].includes(e.status)){body.replaceChildren();data=null;check.hidden=true;notice.textContent='접근 권한 또는 로그인 상태를 확인하세요.';return}
    notice.textContent=(e.status===429?'점검은 5분에 한 번 요청할 수 있습니다.':e.status===503?'첫 정기 점검 결과를 기다리고 있습니다.':'조회 또는 요청에 실패했습니다.')+(data?' 이전 결과를 유지합니다.':'');
  }
  async function read(){
    reload.disabled=true;
    try{
      const result=await api(app,'read');
      if(!alive())return;
      data=result;draw();return true;
    }catch(e){if(alive())failure(e);return false}
    finally{reload.disabled=false}
  }
  function draw(openId){
    const d=data, now=new Date(), stale=overdue(d.checkedAt);
    const items=d.sites.map(s=>[s,warnings(d,s)]).sort((a,b)=>b[1].length-a[1].length);
    const issues=items.reduce((n,[,w])=>n+w.length,Number(stale));
    check.hidden=!d.owner;check.disabled=waiting||!d.canRefresh;
    notice.textContent='최근 정기 점검 '+when(d.checkedAt)+' KST · 매일 07시, 10시, 12시, 21시'+(stale?' · 점검 지연 — 최신 상태를 확인하세요.':'')+(d.owner&&d.canRefresh?' · 접속 점검은 원고·예약·사이트맵을 갱신하지 않습니다.':'');
    notice.className=stale?'sw-warn':'';
    const metrics=el('div',null,'sw-metrics');
    metrics.append(cell('등록 사이트',items.length+'곳'),cell('접속 정상',items.filter(([s])=>s.health.status==='정상').length+'곳'),
      cell('오늘 공개 확인',items.filter(([s])=>s.latest?.at&&(s.latest.at.length===10?s.latest.at:day(new Date(s.latest.at)))===day(now)).length+'곳'),
      cell('확인할 항목',issues+'건'));
    const actions=el('div',null,'sw-head');
    const filter=button(only?'전체 보기':'확인 필요만 보기',()=>{only=!only;draw()});
    actions.append(filter,link('애드센스 ↗','https://www.google.com/adsense/'),link('검색 실적 ↗','https://search.google.com/search-console'));
    if(d.owner)actions.append(link('정기 점검 실행 내역 ↗','https://github.com/cetin072/site-ops/actions/workflows/dashboard.yml'));
    body.replaceChildren(metrics,actions);
    const pending=items.filter(([,w])=>w.length);
    if(pending.length||stale){
      const tasks=el('section',null,'sw-tasks');
      tasks.append(el('h3','먼저 확인할 업무'));
      if(stale)tasks.append(el('p','정기 점검이 늦어졌습니다. 마지막 수신 시각을 확인하세요.'));
      for(const [s,w] of pending){
        const item=button(s.name+' · '+w.join(' / '),()=>{
          const row=[...body.querySelectorAll('.sw-row')].find(r=>r.dataset.site===s.id);
          if(row){row.open=true;row.querySelector('summary').focus();row.scrollIntoView({block:'nearest'})}
        });
        const line=el('div');
        line.append(item,el('span',followUp(s,w)));
        tasks.append(line);
      }
      body.append(tasks);
    }
    if(!items.length)body.append(el('p','표시할 수 있는 사이트가 없습니다.'));
    if(only&&!items.some(([,w])=>w.length))body.append(el('p','사이트별 확인 항목이 없습니다.'));
    for(const [s,w] of items){
      if(only&&!w.length)continue;
      const row=el('details',null,'sw-row'),head=el('summary'),detail=el('div',null,'sw-detail');
      row.dataset.site=s.id;row.open=openId===s.id;
      const stock=pendingReview(s)?s.publication.detail.split(' · ')[0]:s.stock==null?'미확인':s.stock+'편 · '+(s.stock>=4?'충분':s.stock>=2?'보충 예정':s.stock?'보충 필요':'소진');
      const badge=cell('사이트',s.name,s.health.status+' · '+s.health.ms+'ms'+(s.healthAt&&Date.parse(s.healthAt)!==Date.parse(d.checkedAt)?' · '+when(s.healthAt):''));
      badge.className=s.health.status==='정상'?'sw-good':'sw-warn';
      head.append(badge,cell('최근 공개',s.latest?.title||'확인 불가',when(s.latest?.at)),
        cell('자동화 실행',s.run.status,when(s.run.at)),cell('다음 예약',nextText(d,s),s.next?.title),
        cell(s.id==='boothfig'?'검수 원고':pendingReview(s)?'검수 대기':'예약 원고',stock),cell('애드센스',review(d,s,'ads')?.value||'미확인',review(d,s,'ads') && when(review(d,s,'ads').checked_at)));
      if(w.length)head.append(el('span',w.join('  ·  '),'sw-warn'));
      const links=el('div',null,'sw-head');
      links.append(link('운영 사이트 ↗',s.home));
      if(s.latest)links.append(link('공개 글 ↗',s.latest.url));
      if(s.run.url)links.append(link('실행 기록 ↗',s.run.url));
      if(s.repo)links.append(link('발행 PR ↗','https://github.com/cetin072/'+s.repo+'/pulls'));
      if(d.owner){
        if(s.id==='tistory'){
          links.append(link('티스토리 글 관리 ↗','https://chocoff.tistory.com/manage/posts/'));
          detail.append(el('p','RSS에는 공개 글만 표시됩니다. 아래 기록은 티스토리의 예약을 변경하지 않습니다.'));
        }
        if(s.sitemap.status==='실패')links.append(link('사이트맵 열기 ↗',s.home+'sitemap.xml'));
        if(['barogyesan','barodaebi','baromulryu'].includes(s.id)){
          const workflow=s.id==='barodaebi'?'barodaebi-scheduled-publish':'scheduled-publish';
          links.append(link('예약 실행 내역 ↗','https://github.com/cetin072/'+s.repo+'/actions/workflows/'+workflow+'.yml'));
          if(s.id==='barodaebi')links.append(link('물품 원고 검수함 ↗','https://knowledge-drafts.barodaebi.pages.dev/drafts/'));
        }
      }
      detail.append(links);
      if(s.repo)detail.append(el('small','발행 정보 수신 '+when(s.sourceAt)));
      detail.append(el('p',s.publication.status+' · '+s.publication.detail),
        el('p','접속 '+s.health.detail+' · 사이트맵 '+s.sitemap.status+' · URL '+(s.sitemap.count??'미확인')),
        el('p','소유권 태그 '+status(s.ads.tag)+' · ads.txt '+s.ads.txt+' · 광고 스크립트 '+status(s.ads.script)+' · 설정 '+(s.ads.enabled==null?'미확인':s.ads.enabled?'ON':'OFF')),
        el('small','공개 코드만 확인합니다. 실제 광고 노출, 수익과 검색 색인은 별도입니다.'));
      const changed=reviews=>{data.reviews=reviews;draw(s.id);notice.textContent+=' · 확인 기록을 저장했습니다.'};
      detail.append(manual(app,d,s,'ads',changed));
      if(s.id==='tistory'||s.id==='boothfig')detail.append(manual(app,d,s,'schedule',changed));
      row.append(head,detail);body.append(row);
    }
    const past=el('div');
    const history=button('이전 점검 이력',async()=>{
      history.disabled=true;
      try{
        const r=await api(app,'history');past.replaceChildren();
        if(!r.history.length||r.partial)past.append(el('p',r.partial?'일부 이력을 불러오지 못했습니다.':'이전 점검이 없습니다.'));
        for(const h of r.history){
          const item=el('details',null,'sw-row sw-history');item.append(el('summary',when(h.checkedAt)+' KST'));
          for(const s of h.sites)item.append(el('p',s.name+' · 접속 '+s.health.status+' · 실행 '+s.run.status+' · '+s.publication.status+' · '+(s.latest?.title||'공개 글 미확인')+' · ads.txt '+s.ads.txt));
          past.append(item);
        }
      }catch(e){failure(e)}finally{history.disabled=false}
    });
    body.append(history,past);
  }
  return read();
}
