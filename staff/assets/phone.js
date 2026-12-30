'use strict';
window.mountStaffPhone = function (root, user, rpc, logout, demo = false, mediaUrl = null) {
  const readOnly = !demo && (!['taejang.co.kr','www.taejang.co.kr'].includes(location.hostname)
    || user.capabilities?.includes('attendance.qa_validate') || user.role_simulation?.active);
  const node = (tag, text = '', cls = '') => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = cls;
    return el;
  };
  const panel = node('main');
  const status = node('p');
  status.setAttribute('role','status');
  let busy = false;
  let view = 'home';
  let failures = 0;
  async function run(task) {
    if (busy) return;
    busy = true;
    status.textContent = '';
    root.setAttribute('aria-busy','true');
    try { await task(); }
    catch {
      status.textContent = '처리 결과를 확인하지 못했습니다. 연결을 확인하고 다시 조회해 주세요.';
      status.scrollIntoView({block:'nearest'});
    } finally {
      busy = false;
      root.removeAttribute('aria-busy');
    }
  }
  function button(label, task, cls = '') {
    const el = node('button', label, cls);
    el.disabled = !task;
    el.onclick = () => run(task);
    return el;
  }
  function link(label, href) {
    const a = node('a',label);
    a.href = href;
    return a;
  }
  function write(label, task, cls) {
    return button(label, readOnly ? null : task, cls);
  }
  const header = node('header');
  const brand = node('strong');
  brand.append(node('span','泰張 '),'태장');
  header.append(brand, button('설정',settings));
  const nav = node('nav');
  const homeTab = button('출퇴근',home);
  const leaveTab = button('내 연차',leave);
  homeTab.prepend(node('small','✓'));
  leaveTab.prepend(node('small','▦'));
  nav.append(homeTab,leaveTab);
  const footer = node('footer');
  footer.append(link('홈페이지','https://taejang.co.kr'),link('블로그','https://blog.naver.com/taejang-official'),link('유튜브','https://youtube.com/@taejangofficial'));
  root.replaceChildren(header);
  if (demo || readOnly) root.append(node('p',demo?'체험용 · 실제 근태와 연차에 반영되지 않습니다.':'조회 전용 · 실제 기록은 저장할 수 없습니다.','hint'));
  root.append(status,panel,footer,nav);
  root.hidden = false;
  function display(name,...items) {
    view = name;
    panel.replaceChildren(...items);
    homeTab.setAttribute('aria-current',String(view === 'home'));
    leaveTab.setAttribute('aria-current',String(view === 'leave'));
    window.scrollTo(0,0);
  }
  function settings() {
    display('settings',node('h1','설정'),node('p',user.display_name || '태장 직원'),
      node('p','Safari 공유 → 홈 화면에 추가 → 웹 앱으로 열기'),
      node('p','출퇴근 버튼을 누를 때만 위치를 확인합니다. 새 공지는 홈 화면에서 확인하세요.'),
      button(demo?'체험 초기화':'로그아웃',logout));
    if (!demo) panel.append(link('업무 플랫폼 열기','/app/'),link('비밀번호 변경','/staff/change-password.html'));
  }
  const time = value => value ? new Date(value).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Asia/Seoul'}) : '—';
  const done = e => ['recorded','corrected','exception_approved'].includes(e?.status);
  function next(day) {
    if (!day?.work_date || day.attendance_required !== true || day.is_workday !== true || done(day.clock_out)) return null;
    const type = done(day.clock_in) ? 'clock_out' : 'clock_in';
    if (type === 'clock_in' && day.clock_in_available === false) return null;
    return !day[type] || day[type].status === 'exception_rejected' ? type : null;
  }
  function chip(label,event) {
    return node('b',label+' '+(done(event)?time(event.event_at):event?.status==='exception_pending'?'확인 중':'—'));
  }
  async function home() {
    const card = node('article');
    const refresh = button('새로고침',home);
    const notice = button('공지사항',notices,'notice');
    display('home',card,notice,refresh);
    card.append(node('p','오늘 기록을 불러오는 중…'));
    if (!demo && user.capabilities?.includes('promotion.write')) panel.append(link('홍보 업무 열기','/app/'));
    try {
      const day = await rpc('get_my_attendance_today');
      if (!day?.work_date) throw Error();
      const type = next(day);
      const label = type ? (type==='clock_in'?'출근하기':'퇴근하기')
        : done(day.clock_out)?'퇴근 완료':day.attendance_required===false?'근태 대상 아님'
        : day.is_workday===false?'오늘은 휴무일':day.clock_in_available===false&&!done(day.clock_in)?time(day.clock_in_available_at)+'부터 출근 가능':'기록 확인 중';
      const action = write(label,type ? () => record(day,type,card) : null,'primary clock');
      const detail = day.remote_work?'재택근무':day.field_work?.[type]?'현장근무':demo?'가상 출퇴근 체험':readOnly?'조회 전용':'누르면 위치를 확인합니다';
      if (type) action.append(node('small',detail));
      const pair = node('div','','pair');
      pair.append(chip('출근',day.clock_in),chip('퇴근',day.clock_out));
      card.replaceChildren(node('small',day.work_date.replaceAll('-','. ')+'  ·  '+(user.display_name||'직원')+'님'),action,pair);
      const work = day.work_schedule;
      if (work?.starts_at && work.ends_at) card.append(node('small','오늘 근무  '+time(work.starts_at)+' ~ '+time(work.ends_at)));
    } catch { card.replaceChildren(node('p','출퇴근 기록을 불러오지 못했습니다. 새로고침해 주세요.')); }
    try {
      const list = await rpc('get_my_notice_list',{p_limit:20});
      const count = list.filter(n=>n.is_new||n.is_changed||(n.requires_acknowledgement&&!n.acknowledged)).length;
      if (!demo && navigator.setAppBadge && window.Notification?.permission==='granted') {
        navigator.setAppBadge(count).catch(()=>{});
      }
      notice.append(node('small',count?'확인할 공지 '+count+'건  ›':'전체 보기  ›'));
    } catch { notice.append(node('small','목록 다시 확인 ›')); }
  }
  async function record(day,type,card) {
    if (type==='clock_out' && !confirm('지금 퇴근하시겠습니까?')) return;
    const args = {p_event_type:type,p_latitude:null,p_longitude:null,p_accuracy_m:null};
    const current = async () => {
      const latest = await rpc('get_my_attendance_today');
      return latest.work_date===day.work_date && next(latest)===type;
    };
    function uncertain(code) {
      status.textContent = '위치가 불분명합니다. 창가나 출입구에서 다시 눌러 주세요.';
      if (++failures < 2 || card.querySelector('.exception')) return;
      card.append(write('관리자 확인 요청',async()=>{
        if (!confirm('관리자에게 출퇴근 확인을 요청할까요?')) return;
        if (!await current()) return home();
        const result = await rpc('request_attendance_exception',{...args,p_failure_code:code});
        if (!result?.ok && result?.code!=='EXCEPTION_PENDING') throw Error();
        await home();
      },'exception'));
    }
    card.querySelector('.exception')?.remove();
    if (!demo && !day.remote_work && !day.field_work?.[type]) {
      status.textContent = '현재 위치를 확인하고 있습니다…';
      try {
        const {coords} = await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,
          {enableHighAccuracy:true,maximumAge:0,timeout:15000}));
        Object.assign(args,{p_latitude:coords.latitude,p_longitude:coords.longitude,p_accuracy_m:coords.accuracy});
      } catch (e) {
        if (e.code===2 || e.code===3) return uncertain(e.code===2?'POSITION_UNAVAILABLE':'TIMEOUT');
        status.textContent = '위치 접근을 허용한 뒤 다시 눌러 주세요.';
        return;
      }
    }
    status.textContent = '기록을 확인하는 중…';
    if (!await current()) { await home(); status.textContent='기록이 변경되어 다시 불러왔습니다.'; return; }
    const result = await rpc('record_attendance_event',args);
    if (result?.code==='LOCATION_UNCERTAIN') return uncertain(result.code);
    failures = 0;
    await home();
    status.textContent = result?.ok ? '기록이 저장되었습니다.' : result?.code==='OUTSIDE_GEOFENCE' ?
      '등록된 근무지에서만 출퇴근할 수 있습니다.' : '저장 여부를 확인해 주세요. 문제가 계속되면 관리자에게 문의하세요.';
  }
  async function notices() {
    const list = await rpc('get_my_notice_list',{p_limit:20});
    display('notices',node('h1','공지사항'));
    if (!list.length) panel.append(node('p','등록된 공지가 없습니다.'));
    for (const item of list) {
      panel.append(button((item.is_new?'새 공지 · ':'')+item.title,async()=>{
        const args = {p_notice_id:item.id};
        const n = await rpc('get_my_notice_detail',args);
        const card = node('article');
        card.append(node('h2',n.title),node('p',n.body_easy||n.summary||''));
        for (const text of [n.body_document,n.location,n.materials]) if (text) card.append(node('p',text));
        if (mediaUrl) {
          for (const file of n.media || []) {
            if (!file.mime_type?.startsWith('image/')) continue;
            const image = node('img');
            image.alt = file.alt_text || '공지 첨부 이미지';
            image.style.maxWidth = '100%';
            image.referrerPolicy = 'no-referrer';
            card.append(image);
            mediaUrl(file.storage_path).then(url=>{ image.src=url; }).catch(()=>image.replaceWith(node('p','이미지를 불러오지 못했습니다.')));
          }
        }
        if (n.requires_acknowledgement && !n.acknowledged) card.append(write('공지 확인',async()=>{
          const r = await rpc('acknowledge_notice',{...args,p_notice_version:n.version_no});
          if (!r?.ok) {status.textContent='최신 공지를 다시 확인해 주세요.';return;}
          await notices();
        },'primary'));
        if (n.acknowledged) card.append(node('small','확인 완료'));
        display('detail',card,button('목록으로',notices));
      }));
    }
  }
  async function leave() {
    const data = await rpc('get_my_leave_context');
    display('leave',node('h1','내 연차'),node('h2',data.configured?'남은 연차 '+data.remaining+'일':'연차 설정을 확인해 주세요.'));
    const portions = {full:'하루',first_half:'전반차',second_half:'후반차'};
    const states = {approved:'승인',pending:'대기',rejected:'반려',cancelled:'취소'};
    function editor(request) {
      const card = node('article');
      const date = node('input');
      date.type='date';
      date.min=data.earliest_date;
      date.value=request?.work_date||date.min;
      date.required=true;
      date.setAttribute('aria-label','연차 사용일');
      const portion = node('select');
      portion.setAttribute('aria-label','연차 구분');
      for (const [key,label] of Object.entries(portions)) portion.add(new Option(label,key));
      portion.value=request?.portion||'full';
      const reason = node('input');
      reason.placeholder='변경 사유';
      const approved=request?.status==='approved';
      const id = crypto.randomUUID();
      async function submit(cancel) {
        if (!cancel && !date.reportValidity()) return;
        if (approved && !reason.value.trim()) {reason.focus();return;}
        const day = {date:date.value,portion:portion.value};
        if (!confirm((cancel?request.work_date:day.date+' '+portions[day.portion])+' 연차를 '+(cancel?'취소':request?'변경':'신청')+'할까요?')) return;
        const result = approved ? await rpc('request_my_leave_change',{p_id:id,p_request_id:request.id,p_action:cancel?'cancel':'amend',p_new_work_date:cancel?null:day.date,p_new_portion:cancel?null:day.portion,p_reason:reason.value.trim()})
          : cancel ? await rpc('cancel_my_leave_request',{p_request_id:request.id})
          : request ? await rpc('edit_my_pending_leave',{p_request_id:request.id,p_id:id,p_work_date:day.date,p_portion:day.portion})
          : await rpc('submit_my_leave_request',{p_id:id,p_days:[day]});
        if (!result?.ok) throw Error();
        await leave();
      }
      card.append(node('h2',request?'연차 변경':'연차 신청'),date,portion);
      if (approved) card.append(reason);
      card.append(write(request?'변경 요청':'신청하기',()=>submit(false),'primary'));
      if (request) card.append(write('취소 요청',()=>submit(true)),button('돌아가기',leave));
      return card;
    }
    if (data.configured && !readOnly) panel.append(editor());
    panel.append(node('h2','신청 내역'));
    if (!data.requests.length) panel.append(node('p','신청 내역이 없습니다.'));
    for (const r of data.requests) {
      const card = node('article');
      card.append(node('p',r.work_date+' · '+portions[r.portion]+' · '+states[r.status]));
      if (data.change_requests?.some(c=>c.request_id===r.id && c.status==='pending')) card.append(node('small','변경 검토 중'));
      else if (!readOnly && ['pending','approved'].includes(r.status)) card.append(button('변경 · 취소',()=>display('edit',editor(r))));
      panel.append(card);
    }
  }
  document.addEventListener('visibilitychange',()=>{
    if (!document.hidden && view==='home') run(home);
  });
  window.addEventListener('storage',event=>{
    if (!demo && (!event.key || event.key==='taejang-staff-session-v1')) location.reload();
  });
  run(home);
};
