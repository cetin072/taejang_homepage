(() => {
  'use strict';
  const node = (tag, text, cls) => {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (cls) element.className = cls;
    return element;
  };
  function action(label, run) {
    const button = node('button', label, 'button button-quiet');
    button.type = 'button';
    button.onclick = run;
    return button;
  }
  function select(items, selected) {
    const control = node('select');
    for (const item of items) control.add(new Option(item.name, item.id));
    if (selected != null) control.value = selected;
    return control;
  }
  function field(name, control) {
    const label = node('label', null, 'org-field');
    label.append(node('span', name), control);
    return label;
  }
  function input(value = '') {
    const control = node('input');
    control.required = true;
    control.maxLength = 60;
    control.value = value;
    return control;
  }
  function check(label, checked) {
    const box = node('input');
    box.type = 'checkbox';
    box.checked = Boolean(checked);
    const wrapper = node('label', null, 'org-check');
    wrapper.append(box, document.createTextNode(label));
    return { box, wrapper };
  }
  const displayTitle = m => m.position_name || m.title;
  function teamRole(m, count) {
    if (!m?.position_name) return '';
    const role = m.placement_role || (count > 1 ? m.title : '');
    return role === m.position_name ? '' : role;
  }
  async function open(root, returnToList, backLabel = '← 직원 목록') {
    const rpc = (name, args) => window.TaejangApp.rpc(name, args);
    let chart, site, editing = false, pending = false;
    const errorText = e => e?.message || '조직도를 불러오지 못했습니다.';
    async function refresh() {
      chart = await rpc('get_employee_org_chart');
      // Older servers may include review accounts in the placement picker.
      const visible = row => !/^\s*\[PLAY-REVIEW\]/i.test(row.full_name || row.name || '');
      chart = {...chart, people:(chart.people || []).filter(visible),
        placements:chart.placements.filter(visible), automatic:(chart.automatic || []).filter(visible)};
      // Derived placements never acquire a revision or enter the edit RPC.
      const assigned = new Set(chart.placements.map(m => m.person_id));
      for (const row of chart.automatic || []) {
        if (assigned.has(row.person_id)) continue;
        assigned.add(row.person_id);
        chart.placements.push({ ...row, automatic: true });
      }
      if (site === undefined) site = '';
      if (!chart.can_edit) editing = false;
      if (root.isConnected) draw();
    }
    function formDialog(title, build, operation) {
      const dialog = node('dialog', null, 'org-dialog');
      const form = node('form');
      const heading = node('h3',title);
      heading.id = 'org-dialog-title';
      dialog.setAttribute('aria-labelledby',heading.id);
      const error = node('p', '', 'message error');
      error.hidden = true;
      error.setAttribute('role','alert');
      const cancel = action('취소', () => dialog.close());
      const submit = node('button',operation === 'remove' ? '배치 해제' : '저장','button');
      submit.type = 'submit';
      const buttons = node('div', null, 'org-actions');
      buttons.append(cancel, submit);
      form.append(heading);
      const values = build(form);
      form.append(error, buttons);
      dialog.append(form);
      root.append(dialog);
      dialog.addEventListener('cancel', event => { if (pending) event.preventDefault(); });
      dialog.addEventListener('close', () => dialog.remove(), {once:true});
      form.onsubmit = async event => {
        event.preventDefault();
        if (pending) return;
        pending = true;
        cancel.disabled = submit.disabled = true;
        try {
          await rpc('save_employee_org_chart', { p_action:operation, p_values:values() });
          dialog.close();
          try { await refresh(); }
          catch { if (root.isConnected) showLoadError('저장했습니다. 최신 조직도를 다시 불러와 주세요.'); }
        } catch (e) { error.textContent = errorText(e); error.hidden = false; }
        finally { pending = false; cancel.disabled = submit.disabled = false; }
      };
      dialog.showModal();
    }
    function create(kind) {
      const label = kind === 'unit' ? '부서' : '근무지';
      formDialog(label + ' 추가', form => {
        const name = input();
        form.append(field(label+' 이름',name));
        return () => ({name:name.value.trim()});
      },kind);
    }
    function placement(unit, item, candidate) {
      formDialog(item ? '배치 수정' : '직원 넣기', form => {
        const team = select(chart.units, unit?.id);
        if (!unit) {
          team.add(new Option('부서를 선택하세요',''),0);
          team.value = '';
          team.required = true;
        }
        const person = select(chart.people, item?.person_id);
        person.required = true;
        if (candidate) person.value = candidate.id;
        if (!item && !candidate) { person.add(new Option('직원을 선택하세요',''),0); person.value=''; }
        else person.disabled = true;
        const count = item ? chart.placements.filter(m => m.person_id === item.person_id).length : 0;
        const job = input(item ? teamRole(item,count) || displayTitle(item) : '');
        const defaultSite = site || chart.sites.find(s=>s.name.replace(/\s/g,'')==='창원본사')?.id || chart.sites[0]?.id;
        const worksite = select(chart.sites,item?.site_id || defaultSite);
        if (candidate) {
          if (candidate.position_name && !item?.position_name) job.value = candidate.position_name;
          if (candidate.worksite_id) worksite.value = candidate.worksite_id;
          else if (!item) {
            worksite.add(new Option('근무지를 선택하세요',''),0);
            worksite.value = '';
          }
          worksite.required = true;
          form.append(node('p','직원명부에서 가져온 직책과 근무지를 확인하세요.','help'));
        } else if (!item) person.addEventListener('change', () => {
          const selected = chart.people.find(member => member.id === person.value);
          job.value = selected?.position_name || '';
          worksite.value = selected?.worksite_id || defaultSite || '';
        });
        form.append(node('p','등록 직원의 공식 직책은 직원 관리에서 자동 연동됩니다. 이 입력은 부서별 배치 역할과 외부 구성원 직책에 사용됩니다.','help'),
          node('p','한 부서만 배치하면 일치하는 인사 주부서가 자동 변경됩니다. 겸직·부서명 불일치는 직원 관리에서 확인하세요.','help'));
        const lead = check('책임자·강사로 표시',item && item.sort_order<=10);
        const remote = check('재택근무',item?.remote_work);
        form.append(field('부서',team),field('구성원',person),field('직책',job),field('근무지',worksite),lead.wrapper,remote.wrapper);
        return () => ({id:item?.id,revision:item?.revision,person_id:person.value,unit_id:team.value,
          title:job.value.trim(), site_id:worksite.value,lead:lead.box.checked,remote_work:remote.box.checked});
      },item ? 'edit' : 'add');
    }
    function remove(unit, item) {
      formDialog('배치 해제', form => {
        form.append(node('p',item.full_name+' 님의 '+unit.name+' 배치를 해제합니다. 한 부서가 남으면 일치하는 주부서로 변경됩니다. 모두 해제하면 기존 인사부서가 표시됩니다.'));
        return () => ({id:item.id,revision:item.revision});
      },'remove');
    }
    function card(unit, members, placements, siteNames) {
      const section = node('article',null,'org-unit org-'+unit.kind);
      const heading = node('header',null,'org-unit-head');
      heading.append(node('h3',unit.name),node('span',members.length+'명','org-count'));
      section.append(heading);
      const list = node('ul',null,'org-members');
      for (const m of members) {
        const li = node('li',null,'org-person');
        const identity = node('div',null,'org-identity');
        const role = teamRole(m,placements.get(m.person_id).length);
        identity.append(node('strong',m.full_name),node('span',displayTitle(m),'org-role'));
        if (role) identity.append(node('span','부서 역할: '+role,'org-tag'));
        if (m.automatic) identity.append(node('span','자동','org-tag'));
        if (m.external_instructor) identity.append(node('span','외부 강사','org-tag'));
        if (m.concurrent_work_assistant && !displayTitle(m).includes('근로지원인') && !role.includes('근로지원인')) identity.append(node('span','근로지원인','org-tag'));
        if (m.remote_work) identity.append(node('span','재택','org-tag'));
        if (placements.get(m.person_id).length>1) identity.append(node('span','겸직','org-tag'));
        if (!site && (chart.sites.length>1 || !m.site_id)) identity.append(node('small',siteNames.get(m.site_id) || '근무지 미지정'));
        li.append(identity);
        if (editing) {
          const buttons=node('div',null,'org-row-actions');
          if (m.automatic) {
            const candidate = chart.people.find(p => p.id === m.person_id);
            if (candidate) buttons.append(action('배치 지정',()=>placement(unit.id ? unit : null,null,candidate)));
          } else buttons.append(action('수정',()=>placement(unit,m)),action('해제',()=>remove(unit,m)));
          li.append(buttons);
        }
        list.append(li);
      }
      section.append(list);
      if (!members.length) section.append(node('p','배치된 구성원이 없습니다.','org-empty'));
      else if (members.every(m=>displayTitle(m).endsWith('강사'))) section.append(node('p','직원 배치 미정','org-empty'));
      if (editing && unit.id) section.append(action('직원 넣기',()=>placement(unit)));
      return section;
    }
    // Use all placements, even when the visible chart is filtered by site.
    // The current HR title is already displayed; only legacy responses still need title review.
    // Roles on separate teams may intentionally differ from the HR title.
    function placementReview(placements, siteNames) {
      const list = node('div', null, 'org-review-list');
      for (const person of chart.people) {
        const assigned = placements.get(person.id) || [];
        if (assigned[0]?.automatic || assigned.length > 1 || (!person.position_name && !person.worksite_id)) continue;
        const current = assigned[0];
        const changedTitle = !current?.position_name && person.position_name && person.position_name !== current?.title;
        const changedSite = person.worksite_id && person.worksite_id !== current?.site_id;
        if (current && !changedTitle && !changedSite) continue;
        const unit = current && chart.units.find(u => u.id === current.unit_id);
        const row = node('div', null, 'org-person');
        const info = node('div', null, 'org-review-info');
        info.append(node('strong',person.name), node('span',current ? '배치 차이' : '미배치','org-tag'));
        if (current) info.append(node('p',['조직도',unit?.name,displayTitle(current),siteNames.get(current.site_id)].filter(Boolean).join(' · ')));
        info.append(node('p',['직원명부',person.position_name || '직책 미지정',siteNames.get(person.worksite_id) || '근무지 미지정'].join(' · ')));
        const review = action(current ? '변경 검토' : '배치하기', () => placement(unit,current,person));
        row.append(info,review);
        list.append(row);
      }
      if (!list.childElementCount) return;
      const label = '전체 근무지 배치 확인 ' + list.childElementCount + '명';
      if (!editing) return action(label, () => {
        editing = true;
        draw();
        root.querySelector('.org-review summary')?.focus();
      });
      const panel = node('details', null, 'org-review');
      panel.open = true;
      panel.append(node('summary',label),
        node('p','여러 부서에 배치된 구성원은 각 부서에서 확인하세요.','help'),list);
      return panel;
    }
    function draw() {
      const bar = node('header',null,'employee-toolbar');
      const heading = node('h2','부서 및 직책');
      heading.tabIndex=-1;
      heading.dataset.employeeOrganizationHeading='1';
      const controls=node('div',null,'org-actions');
      if (chart.can_edit) controls.append(action(editing?'편집 마치기':'조직도 편집',()=>{ editing=!editing;draw(); }));
      controls.append(action(backLabel,returnToList));
      bar.append(heading,controls);
      const filter = select([{id:'',name:'전체 근무지'},...chart.sites],site);
      filter.onchange=()=>{site=filter.value;draw();root.querySelector('select')?.focus();};
      const visible=chart.placements.filter(m=>!site || m.site_id===site);
      const total=new Set(visible.map(m=>m.person_id)).size;
      const tools=node('div',null,'org-filters');
      tools.append(field('근무지',filter),node('span','구성원 '+total+'명','org-total'));
      if(editing) tools.append(action('부서 추가',()=>create('unit')),action('근무지 추가',()=>create('site')));
      const top=node('div',null,'org-top'), teams=node('div',null,'org-teams');
      const placements = new Map();
      for (const row of chart.placements) {
        if (!placements.has(row.person_id)) placements.set(row.person_id, []);
        placements.get(row.person_id).push(row);
      }
      const siteNames=new Map(chart.sites.map(s=>[s.id,s.name]));
      for(const unit of chart.units) {
        const members=visible.filter(m=>m.unit_id===unit.id);
        if(site && !members.length && chart.placements.some(m=>m.unit_id===unit.id) && !editing) continue;
        (unit.kind==='team'?teams:top).append(card(unit,members,placements,siteNames));
      }
      const pending = visible.filter(m => m.automatic && !m.unit_id);
      for (const department of new Set(pending.map(m => m.department))) {
        const members = pending.filter(m => m.department === department);
        teams.append(card({name:department || '부서 미배정',kind:'team'},members,placements,siteNames));
      }
      const review = chart.can_edit && placementReview(placements, siteNames);
      root.replaceChildren(bar,tools);
      if (review) root.append(review);
      if (editing) root.append(node('p','단일 배치는 인사 주부서와 자동 연결됩니다. 겸직은 직원 관리에서 주부서를 선택하세요.','help'));
      root.append(top,teams);
      if (!visible.length) root.append(node('p','표시할 배치가 없습니다.','org-empty'));
    }
    function showLoadError(message) {
      root.replaceChildren(node('p',message,'message error'),action('다시 불러오기',load),action(backLabel,returnToList));
    }
    async function load(){
      root.replaceChildren(node('p','조직도를 불러오고 있습니다.','message'));
      try { await refresh(); root.querySelector('h2')?.focus({preventScroll:true}); }
      catch(e) { if (root.isConnected) showLoadError('조직도를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
    }
    await load();
  }
  window.TaejangEmployeeOrganization = {open};
})();
