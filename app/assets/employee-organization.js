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
  async function open(root, returnToList, backLabel = '← 직원 목록') {
    const rpc = (name, args) => window.TaejangApp.rpc(name, args);
    let chart, site, editing = false, pending = false;
    const errorText = e => e?.message || '조직도를 불러오지 못했습니다.';
    async function refresh() {
      chart = await rpc('get_employee_org_chart');
      if (site === undefined) site = chart.sites.length === 1 ? chart.sites[0].id : '';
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
    function placement(unit, item) {
      formDialog(item ? '배치 수정' : '직원 넣기', form => {
        const team = select(chart.units, unit.id);
        const person = select(chart.people, item?.person_id);
        person.required = true;
        if (!item) { person.add(new Option('직원을 선택하세요',''),0); person.value=''; }
        else person.disabled = true;
        const job = input(item?.title || '');
        const defaultSite = site || chart.sites.find(s=>s.name.replace(/\s/g,'')==='창원본사')?.id || chart.sites[0]?.id;
        const worksite = select(chart.sites,item?.site_id || defaultSite);
        if (!item) person.addEventListener('change', () => {
          const selected = chart.people.find(member => member.id === person.value);
          job.value = selected?.position_name || '';
          worksite.value = selected?.worksite_id || defaultSite || '';
        });
        const lead = check('책임자·강사로 표시',item && item.sort_order<=10);
        const remote = check('재택근무',item?.remote_work);
        form.append(field('부서',team),field('구성원',person),field('직책',job),field('근무지',worksite),lead.wrapper,remote.wrapper);
        return () => ({id:item?.id,revision:item?.revision,person_id:person.value,unit_id:team.value,
          title:job.value.trim(), site_id:worksite.value,lead:lead.box.checked,remote_work:remote.box.checked});
      },item ? 'edit' : 'add');
    }
    function remove(unit, item) {
      formDialog('배치 해제', form => {
        form.append(node('p',item.full_name+' 님의 '+unit.name+' 배치를 해제합니다. 직원명부와 다른 부서 배치는 유지됩니다.'));
        return () => ({id:item.id,revision:item.revision});
      },'remove');
    }
    function card(unit, members, counts, siteNames) {
      const section = node('article',null,'org-unit org-'+unit.kind);
      const heading = node('header',null,'org-unit-head');
      heading.append(node('h3',unit.name),node('span',members.length+'명','org-count'));
      section.append(heading);
      const list = node('ul',null,'org-members');
      for (const m of members) {
        const li = node('li',null,'org-person');
        const identity = node('div',null,'org-identity');
        identity.append(node('strong',m.full_name),node('span',m.title,'org-role'));
        if (m.concurrent_work_assistant && !m.title.includes('근로지원인')) identity.append(node('span','근로지원인','org-tag'));
        if (m.remote_work) identity.append(node('span','재택','org-tag'));
        if (counts.get(m.person_id)>1) identity.append(node('span','겸직','org-tag'));
        if (chart.sites.length>1 && !site) identity.append(node('small',siteNames.get(m.site_id)));
        li.append(identity);
        if (editing) {
          const buttons=node('div',null,'org-row-actions');
          buttons.append(action('수정',()=>placement(unit,m)),action('해제',()=>remove(unit,m)));
          li.append(buttons);
        }
        list.append(li);
      }
      section.append(list);
      if (!members.length) section.append(node('p','배치된 구성원이 없습니다.','org-empty'));
      else if (members.every(m=>m.title.endsWith('강사'))) section.append(node('p','직원 배치 미정','org-empty'));
      if (editing) section.append(action('직원 넣기',()=>placement(unit)));
      return section;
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
      const counts=new Map(), siteNames=new Map(chart.sites.map(s=>[s.id,s.name]));
      for(const m of chart.placements) counts.set(m.person_id,1+(counts.get(m.person_id)||0));
      for(const unit of chart.units) {
        const members=visible.filter(m=>m.unit_id===unit.id);
        if(site && !members.length && chart.placements.some(m=>m.unit_id===unit.id) && !editing) continue;
        (unit.kind==='team'?teams:top).append(card(unit,members,counts,siteNames));
      }
      root.replaceChildren(bar,tools,top,teams);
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
