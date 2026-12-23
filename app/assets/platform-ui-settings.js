(() => {
  'use strict';

  const state = {
    roleCode: null,
    collapsedSections: new Set(),
    dashboardOrder: [],
    dashboardCustomized: false,
    sidebarSectionOrder: [],
    sidebarMenuOrder: [],
    hiddenMenuKeys: new Set(),
    get editingDashboard() { return dashboardGrid()?.dataset.layoutEditing === '1'; },
    editingSidebar: false,
    sidebarSnapshot: null
  };

  const app = () => window.TaejangApp;
  const el = id => document.getElementById(id);
  const registry = () => window.TaejangPlatformNavigationRegistry;
  const text = (tag,value,className) => {
    const node=document.createElement(tag);
    if(className) node.className=className;
    node.textContent=value ?? '';
    return node;
  };
  const button = (label,handler,quiet=false) => {
    const node=text('button',label,quiet?'button button-quiet':'button');
    node.type='button';
    node.addEventListener('click',handler);
    return node;
  };
  const cleanArray = value => Array.isArray(value) ? value.filter(item => typeof item === 'string' && item.trim()) : [];
  const uniqueArray = value => [...new Set(cleanArray(value))];
  const DASHBOARD_CUSTOM_SENTINEL = '__custom_dashboard_cards__';
  const DASHBOARD_KEY_ALIASES = Object.freeze({
    '홍보 검토 대기':'promotion.review', 'promotion.review.pending':'promotion.review',
    '홍보자료 작성':'promotion.write',
    '보완 요청받은 글':'promotion.revision',
    '중요 홍보 승인':'promotion.review', 'promotion.operations.review':'promotion.review',
    '홍보 상신 검토':'promotion.review', 'promotion.ceo.review':'promotion.review',
    '계정 승인 확인':'account.approval', 'account.signup-requests':'account.approval',
    '근태·급여관리':'payroll.manage',
    '직원관리 요청':'employee.manage', 'employee.change-requests':'employee.manage',
    '팀 직원 관리':'employee.manage', 'employee.team':'employee.manage',
    '오늘 출근부':'attendance.view', 'attendance.today':'attendance.view',
    '공지 등록':'notice.manage',
    '공지 관리':'notice.manage'
  });
  const normalizeDashboardKey = key => DASHBOARD_KEY_ALIASES[key] || key;
  const dashboardOrder = value => [...new Set(
    uniqueArray(value)
      .filter(key=>key!==DASHBOARD_CUSTOM_SENTINEL)
      .map(normalizeDashboardKey)
  )];
  const dashboardCustomized = value => uniqueArray(value).includes(DASHBOARD_CUSTOM_SENTINEL);

  function mergeSavedOrder(saved, master) {
    const masterKeys=uniqueArray(master);
    const result=uniqueArray(saved).filter(key=>masterKeys.includes(key));
    masterKeys.forEach(key=>{
      if(result.includes(key)) return;
      const masterIndex=masterKeys.indexOf(key);
      const previous=[...masterKeys.slice(0,masterIndex)].reverse().find(item=>result.includes(item));
      const next=masterKeys.slice(masterIndex+1).find(item=>result.includes(item));
      if(previous) result.splice(result.indexOf(previous)+1,0,key);
      else if(next) result.splice(result.indexOf(next),0,key);
      else result.push(key);
    });
    return result;
  }

  function normalizeLegacySidebarMenuOrder(value) {
    const saved = uniqueArray(value).filter(key => key !== 'task.manage');
    if (!saved.includes('notice.create')) return saved;
    const next = saved.filter(key => key !== 'notice.create');
    const noticeIndex = next.indexOf('notice.manage');
    const otherIndices = ['monthly_client_documents.manage']
      .map(key => next.indexOf(key)).filter(index => index >= 0);
    if (noticeIndex >= 0 && otherIndices.length && noticeIndex > Math.min(...otherIndices)) {
      next.splice(noticeIndex, 1);
      next.splice(Math.min(...otherIndices), 0, 'notice.manage');
    }
    return next;
  }

  function sidebarSectionKeys() { return registry()?.sections?.().filter(section=>section.key!=='official_channels').map(section=>section.key) || []; }
  function sidebarMenuKeys() { return registry()?.items?.().filter(item=>!item.public && item.section).map(item=>item.key) || []; }
  const sectionOrder = value => registry()?.normalizeSectionOrder?.(value) || uniqueArray(value);
  const collapsedSections = value => registry()?.normalizeCollapsedSections?.(value) || uniqueArray(value);
  function sidebarPreference() {
    return {
      sectionOrder:mergeSavedOrder(sectionOrder(state.sidebarSectionOrder),sidebarSectionKeys()),
      menuOrder:mergeSavedOrder(state.sidebarMenuOrder,sidebarMenuKeys())
    };
  }

  function currentRole() {
    return app()?.getRoute?.() || null;
  }

  function canEditSidebar() {
    return app()?.can?.('platform.navigation.manage') === true;
  }

  function menuKey(node) {
    if (!node) return null;
    const reg=registry();
    const key=node.dataset?.menuKey || reg?.keyForNode?.(node);
    if(key) node.dataset.menuKey=key;
    return key || null;
  }

  function applyRoleVisibility() {
    const nav=el('app-nav');
    if(!nav) return;
    [...nav.querySelectorAll('button,a')].forEach(node => {
      const key=menuKey(node);
      if(!key) return;
      const item=registry()?.byKey?.(key);
      const wasRoleHidden=node.dataset?.roleHidden==='1';
      // Sidebar visibility is per shortcut, even when two views share a server grant.
      const roleHidden=!item?.locked && state.hiddenMenuKeys.has(key);
      if(roleHidden) node.dataset.roleHidden='1';
      else delete node.dataset.roleHidden;
      if(roleHidden) {
        node.hidden=true;
        node.setAttribute('aria-hidden','true');
      } else if(wasRoleHidden && !node.dataset?.capabilityDenied) {
        node.hidden=false;
        node.setAttribute('aria-hidden','false');
      }
    });
    window.TaejangCapabilityUiGates?.refresh?.();
    window.TaejangRoleNavigationPriority?.refreshSectionVisibility?.();
    if (state.editingDashboard) renderDashboardCardPicker();
  }

  function applySectionCollapse() {
    const nav=el('app-nav');
    if(!nav) return;
    [...nav.querySelectorAll(':scope > [data-nav-section-toggle="1"]')].forEach(toggle=>{
      const key=toggle.dataset.sectionKey;
      const collapsed=state.collapsedSections.has(key);
      toggle.setAttribute('aria-expanded',String(!collapsed));
      toggle.classList.toggle('is-collapsed',collapsed);
      const icon=toggle.querySelector('[data-section-chevron]');
      if(icon) icon.textContent=collapsed?'▸':'▾';
      [...nav.querySelectorAll(`:scope > [data-nav-section="${key}"]`)].forEach(node=>{
        if(collapsed) node.dataset.sectionCollapsed='1';
        else delete node.dataset.sectionCollapsed;
        if(collapsed) {
          node.hidden=true;
          node.setAttribute('aria-hidden','true');
        } else if(node.dataset.roleHidden!=='1' && !node.dataset.capabilityDenied) {
          node.hidden=false;
          node.setAttribute('aria-hidden','false');
        }
      });
    });
    window.TaejangCapabilityUiGates?.refresh?.();
    window.TaejangRoleNavigationPriority?.refreshSectionVisibility?.();
  }

  async function saveCollapsedSections() {
    const role=state.roleCode || currentRole();
    if(!role) return null;
    return app().rpc('save_my_sidebar_sections',{
      p_role_code:role,
      p_collapsed_sections:[...state.collapsedSections].sort()
    });
  }

  async function toggleSection(sectionKey) {
    if(!sectionKey) return;
    if(state.collapsedSections.has(sectionKey)) state.collapsedSections.delete(sectionKey);
    else state.collapsedSections.add(sectionKey);
    applySectionCollapse();
    try {
      await saveCollapsedSections();
    } catch(error) {
      if(state.collapsedSections.has(sectionKey)) state.collapsedSections.delete(sectionKey);
      else state.collapsedSections.add(sectionKey);
      applySectionCollapse();
      window.alert(app()?.friendlyError?.(error)||'사이드바 카테고리 상태를 저장하지 못했습니다.');
    }
  }

  async function savePersonal(partial={}) {
    const role=state.roleCode || currentRole();
    if(!role) return null;
    const payload={
      p_role_code:role,
      p_sidebar_collapsed:null,
      p_dashboard_order:Object.prototype.hasOwnProperty.call(partial,'dashboardOrder') ? partial.dashboardOrder : null,
      p_sidebar_section_order:Object.prototype.hasOwnProperty.call(partial,'sidebarSectionOrder') ? partial.sidebarSectionOrder : null,
      p_sidebar_menu_order:Object.prototype.hasOwnProperty.call(partial,'sidebarMenuOrder') ? partial.sidebarMenuOrder : null
    };
    const owner=app();
    const result=await owner.rpc('save_my_ui_preferences',payload);
    if(owner!==app() || role!==currentRole()) return null;
    preferenceRevision++;
    state.dashboardOrder=dashboardOrder(result?.dashboard_order);
    state.dashboardCustomized=dashboardCustomized(result?.dashboard_order);
    state.sidebarSectionOrder=sectionOrder(result?.sidebar_section_order);
    state.sidebarMenuOrder=uniqueArray(result?.sidebar_menu_order);
    applyDashboardOrder();
    window.TaejangRoleNavigationPriority?.reorder?.();
    return result;
  }

  function dashboardCardKey(node) {
    if(!node) return null;
    const existing=node.dataset?.dashboardCardKey;
    const marker = node.dataset?.attendanceCard ? 'attendance.view'
      : node.dataset?.phaseCAccountApprovalCard ? 'account.approval'
        : null;
    const raw=existing || marker || node.dataset?.priorityDashboardCard || node.querySelector('h3')?.textContent?.trim();
    const key=raw ? normalizeDashboardKey(String(raw)) : null;
    if(key) node.dataset.dashboardCardKey=key;
    return key;
  }

  function isDashboardSurface() {
    const target=el('dashboard-main');
    return target?.querySelector(':scope > .dashboard-intro h2')?.textContent?.trim()==='대시보드';
  }

  function dashboardGrid() {
    if(!isDashboardSurface()) return null;
    return el('dashboard-main')?.querySelector(':scope > .dashboard-grid') || null;
  }

  function reorderGridBy(order) {
    const grid=dashboardGrid();
    if(!grid || grid.dataset.layoutEditing==='1') return;
    const children=[...grid.children];
    const rank=new Map(dashboardOrder(order).map((key,index)=>[key,index]));
    const desired=[...children].sort((a,b)=>{
      const ak=dashboardCardKey(a); const bk=dashboardCardKey(b);
      const ai=rank.has(ak)?rank.get(ak):9000;
      const bi=rank.has(bk)?rank.get(bk):9000;
      return ai-bi || children.indexOf(a)-children.indexOf(b);
    });
    if(desired.some((node,index)=>children[index]!==node)) {
      const fragment=document.createDocumentFragment();
      desired.forEach(node=>fragment.append(node));
      grid.append(fragment);
    }
  }

  function applyDashboardOrder() {
    reorderGridBy(state.dashboardOrder);
  }

  function cardOrder() {
    const grid=dashboardGrid();
    if(!grid) return [];
    return uniqueArray([...grid.children].map(dashboardCardKey));
  }

  function moveCard(node,direction) {
    const grid=dashboardGrid();
    if(!grid || !node) return;
    if(direction<0) {
      const prev=node.previousElementSibling;
      if(prev) grid.insertBefore(node,prev);
    } else {
      const next=node.nextElementSibling;
      if(next) grid.insertBefore(next,node);
    }
  }

  function moveCardTo(dragged,target,before=true) {
    const grid=dashboardGrid();
    if(!grid || !dragged || !target || dragged===target) return;
    grid.insertBefore(dragged,before ? target : target.nextElementSibling);
  }

  function bindCardHandle(handle,card) {
    if(handle.dataset.bound==='1') return;
    handle.dataset.bound='1';
    handle.draggable=true;
    handle.addEventListener('dragstart',event=>{
      event.dataTransfer?.setData('text/plain',`dashboard:${dashboardCardKey(card)||''}`);
      event.dataTransfer && (event.dataTransfer.effectAllowed='move');
      card.classList.add('dashboard-card-dragging');
    });
    handle.addEventListener('dragend',()=>card.classList.remove('dashboard-card-dragging'));
    handle.addEventListener('keydown',event=>{
      if(event.key==='ArrowUp' || event.key==='ArrowLeft') { event.preventDefault(); moveCard(card,-1); }
      if(event.key==='ArrowDown' || event.key==='ArrowRight') { event.preventDefault(); moveCard(card,1); }
    });
    handle.addEventListener('pointerdown',event=>{
      if(event.pointerType==='mouse' || !event.target.closest('[data-sidebar-drag-handle]')) return;
      event.preventDefault();
      const finish=up=>{
        const target=document.elementFromPoint(up.clientX,up.clientY)?.closest?.('.dashboard-card');
        if(target && target!==card) moveCardTo(card,target,up.clientY < target.getBoundingClientRect().top + target.getBoundingClientRect().height / 2);
        card.classList.remove('dashboard-card-dragging');
        window.removeEventListener('pointerup',finish,true);
      };
      card.classList.add('dashboard-card-dragging');
      window.addEventListener('pointerup',finish,true);
    });
  }

  function decorateEditableCards() {
    const grid=dashboardGrid();
    if(!grid) return;
    [...grid.children].forEach(card=>{
      dashboardCardKey(card);
      card.classList.add('dashboard-card-editable');
      if(!card.querySelector('[data-dashboard-drag-tools]')) {
        const tools=document.createElement('div');
        tools.className='dashboard-drag-tools';
        tools.dataset.dashboardDragTools='1';
        const handle=text('span','↕ 드래그','dashboard-drag-handle');
        handle.tabIndex=0;
        handle.setAttribute('role','button');
        handle.setAttribute('aria-label','카드 순서 변경. 화살표 키 또는 드래그로 이동');
        const prev=button('←',()=>moveCard(card,-1),true); prev.setAttribute('aria-label','카드 앞으로 이동');
        const next=button('→',()=>moveCard(card,1),true); next.setAttribute('aria-label','카드 뒤로 이동');
        tools.append(handle,prev,next);
        if(currentRole()==='operations_manager') {
          const remove=button('제거',()=>{
            card.remove();
            renderDashboardCardPicker();
          },true);
          remove.setAttribute('aria-label',`${card.querySelector('h3')?.textContent?.trim() || '카드'} 대시보드에서 제거`);
          tools.append(remove);
        }
        card.prepend(tools);
        bindCardHandle(handle,card);
      }
      card.addEventListener('dragover',event=>{
        if(state.editingDashboard && event.dataTransfer?.types.includes('text/plain')) event.preventDefault();
      });
      card.addEventListener('drop',event=>{
        event.preventDefault();
        const key=event.dataTransfer?.getData('text/plain')?.replace(/^dashboard:/,'');
        const grid=dashboardGrid();
        const dragged=[...grid.children].find(item=>dashboardCardKey(item)===key);
        if(dragged && dragged!==card) moveCardTo(dragged,card,event.clientY < card.getBoundingClientRect().top + card.getBoundingClientRect().height / 2);
      });
    });
  }

  function clearEditableCards() {
    const grid=dashboardGrid();
    if(!grid) return;
    grid.dataset.layoutEditing='0';
    [...grid.children].forEach(card=>{
      card.classList.remove('dashboard-card-editable','dashboard-card-dragging');
      card.querySelector('[data-dashboard-drag-tools]')?.remove();
    });
    el('dashboard-main')?.querySelector('[data-dashboard-card-picker]')?.remove();
  }

  function dashboardCardPicker() {
    if(currentRole()!=='operations_manager') return null;
    const intro=el('dashboard-main')?.querySelector(':scope > .dashboard-intro');
    if(!intro) return null;
    let picker=intro.querySelector('[data-dashboard-card-picker]');
    if(!picker) {
      picker=document.createElement('div');
      picker.className='dashboard-card-picker';
      picker.dataset.dashboardCardPicker='1';
      picker.hidden=true;
      intro.append(picker);
    }
    return picker;
  }

  function renderDashboardCardPicker() {
    const picker=el('dashboard-main')?.querySelector('[data-dashboard-card-picker]');
    if(!picker || picker.hidden) return;
    const items=window.TaejangDashboardPriorityCards?.availableCardItems?.() || [];
    const existing=new Set(cardOrder());
    const candidates=items.filter(item=>!existing.has(item.key));
    const heading=text('strong','카드 추가');
    const help=text('p','현재 계정에서 실제로 사용할 수 있는 관리 기능만 표시합니다. 추가한 카드는 저장 후에도 유지됩니다.','help');
    const list=document.createElement('div');
    list.className='dashboard-card-picker-list';
    if(!candidates.length) {
      list.append(text('span','추가할 수 있는 카드가 더 없습니다.','help'));
    } else {
      candidates.forEach(item=>{
        const add=button(`+ ${item.label}`,()=>{
          window.TaejangDashboardPriorityCards?.addCardByKey?.(item.key);
          decorateEditableCards();
          renderDashboardCardPicker();
        },true);
        add.dataset.dashboardAddCard=item.key;
        list.append(add);
      });
    }
    picker.replaceChildren(heading,help,list);
  }

  function toggleDashboardCardPicker() {
    const picker=dashboardCardPicker();
    if(!picker) return;
    picker.hidden=!picker.hidden;
    if(!picker.hidden) renderDashboardCardPicker();
  }

  function dashboardEditorActions() {
    if(!isDashboardSurface()) return null;
    const intro=el('dashboard-main')?.querySelector(':scope > .dashboard-intro');
    if(!intro) return null;
    let wrap=intro.querySelector('[data-dashboard-layout-actions]');
    if(!wrap) {
      wrap=document.createElement('div');
      wrap.className='dashboard-layout-actions';
      wrap.dataset.dashboardLayoutActions='1';
      intro.append(wrap);
    }
    return wrap;
  }

  async function persistDashboardLayout(order, reset) {
    const grid=dashboardGrid();
    const actions=dashboardEditorActions();
    if(!grid || !actions || !state.editingDashboard || actions.inert) return;
    const owner=app();
    const current=()=>owner===app() && dashboardGrid()===grid;
    actions.inert=grid.inert=true;
    try {
      await savePersonal({dashboardOrder:order});
      if(!current()) return;
      clearEditableCards();
      if(reset) {
        document.dispatchEvent(new CustomEvent('taejang-dashboard-refresh'));
      } else {
        window.TaejangDashboardPriorityCards?.sync?.();
        injectDashboardEditor();
      }
    } catch(error) {
      if(current()) window.alert(app()?.friendlyError?.(error) || (reset
        ? '대시보드 기본값을 복원하지 못했습니다.' : '대시보드 순서를 저장하지 못했습니다.'));
    } finally {
      actions.inert=grid.inert=false;
    }
  }

  function saveDashboardLayout() {
    const order=cardOrder();
    return persistDashboardLayout(currentRole()==='operations_manager'
      ? [DASHBOARD_CUSTOM_SENTINEL,...order] : order, false);
  }

  function cancelDashboardLayout() {
    clearEditableCards();
    document.dispatchEvent(new CustomEvent('taejang-dashboard-refresh'));
  }

  function resetDashboardLayout() {
    return persistDashboardLayout([], true);
  }

  function startDashboardLayout() {
    const grid=dashboardGrid();
    if(!grid) return;
    grid.dataset.layoutEditing='1';
    decorateEditableCards();
    injectDashboardEditor();
  }

  function injectDashboardEditor() {
    const grid=dashboardGrid();
    const wrap=dashboardEditorActions();
    if(!grid || !wrap) return;
    applyDashboardOrder();
    wrap.replaceChildren();
    if(state.editingDashboard) {
      if(currentRole()==='operations_manager') wrap.append(button('+ 카드 추가',toggleDashboardCardPicker,true));
      wrap.append(
        button('저장',saveDashboardLayout),
        button('취소',cancelDashboardLayout,true),
        button('기본값',resetDashboardLayout,true)
      );
      decorateEditableCards();
    } else {
      wrap.append(button('대시보드 편집',startDashboardLayout,true));
    }
  }

  function sidebarNav() { return el('app-nav'); }
  function sidebarMenuNode(key) { return sidebarNav()?.querySelector(`[data-menu-key="${key}"]`) || null; }
  function sidebarSectionNode(key) { return sidebarNav()?.querySelector(`[data-nav-section-toggle="1"][data-section-key="${key}"]`) || null; }

  function moveInOrder(order,key,targetKey,before=true) {
    const next=order.filter(item=>item!==key);
    const index=next.indexOf(targetKey);
    if(index<0) return order;
    next.splice(before ? index : index+1,0,key);
    return next;
  }

  function moveSidebarSection(key,targetKey,before=true) {
    const order=sidebarPreference().sectionOrder;
    state.sidebarSectionOrder=moveInOrder(order,key,targetKey,before);
    window.TaejangRoleNavigationPriority?.reorder?.();
  }

  function moveSidebarMenu(key,targetKey,before=true) {
    const reg=registry();
    const section=reg?.byKey?.(key)?.section;
    if(!section || section!==reg?.byKey?.(targetKey)?.section) return;
    const all=sidebarPreference().menuOrder;
    const inSection=all.filter(item=>reg?.byKey?.(item)?.section===section);
    const moved=moveInOrder(inSection,key,targetKey,before);
    let index=0;
    state.sidebarMenuOrder=all.map(item=>reg?.byKey?.(item)?.section===section ? moved[index++] : item);
    window.TaejangRoleNavigationPriority?.reorder?.();
  }

  function sidebarEditorActions() {
    // Goal #340 Human QA: sidebar layout editing is controlled from Settings.
    // Keeping controls out of the sidebar avoids bottom-of-sidebar reflow/jitter.
    el('app-sidebar')?.querySelector('[data-sidebar-layout-actions]')?.remove();
    return null;
  }

  function dropSidebarItem(type,key,candidate,clientY) {
    if(type!=='section' && type!=='menu') return;
    const section=type==='section';
    const target=candidate?.closest(section ? '[data-nav-section-toggle="1"]' : '[data-menu-key]');
    const targetKey=section ? target?.dataset.sectionKey : menuKey(target);
    if(!targetKey || targetKey===key) return;
    const box=target.getBoundingClientRect();
    const before=clientY < box.top + box.height / 2;
    if(section) moveSidebarSection(key,targetKey,before);
    else moveSidebarMenu(key,targetKey,before);
  }

  function bindSidebarHandle(handle,type,key) {
    handle.draggable=true;
    if(handle.dataset.bound==='1') return;
    handle.dataset.bound='1';
    const move=type==='section' ? moveSidebarSection : moveSidebarMenu;
    handle.addEventListener('click',event=>{ event.preventDefault(); event.stopPropagation(); });
    handle.addEventListener('dragstart',event=>{
      event.dataTransfer?.setData('text/plain',`sidebar-${type}:${key}`);
      event.dataTransfer && (event.dataTransfer.effectAllowed='move');
      handle.closest(type==='section' ? '[data-nav-section-toggle]' : '[data-menu-key]')?.classList.add('sidebar-item-dragging');
    });
    handle.addEventListener('dragend',()=>handle.closest(type==='section' ? '[data-nav-section-toggle]' : '[data-menu-key]')?.classList.remove('sidebar-item-dragging'));
    handle.addEventListener('keydown',event=>{
      const previous=event.key==='ArrowUp' || event.key==='ArrowLeft';
      const next=event.key==='ArrowDown' || event.key==='ArrowRight';
      if(!state.editingSidebar || (!previous && !next)) return;
      event.preventDefault();
      const section=type==='section';
      const preference=sidebarPreference();
      const sectionKey=handle.dataset.navSection;
      const order=(section ? preference.sectionOrder : preference.menuOrder).filter(candidate=>{
        const node=section ? sidebarSectionNode(candidate) : sidebarMenuNode(candidate);
        return node && !node.hidden && (section || node.dataset.navSection===sectionKey);
      });
      const index=order.indexOf(key);
      if(index<0) return;
      const target=order[index+(previous?-1:1)];
      if(target) move(key,target,previous);
    });
    handle.addEventListener('pointerdown',event=>{
      if(event.pointerType==='mouse') return;
      event.preventDefault(); event.stopPropagation();
      const owner=handle.closest(type==='section' ? '[data-nav-section-toggle]' : '[data-menu-key]');
      owner?.classList.add('sidebar-item-dragging');
      const finish=up=>{
        if(up.pointerId!==event.pointerId) return;
        if(up.type==='pointerup') dropSidebarItem(type,key,document.elementFromPoint(up.clientX,up.clientY),up.clientY);
        owner?.classList.remove('sidebar-item-dragging');
        window.removeEventListener('pointerup',finish,true);
        window.removeEventListener('pointercancel',finish,true);
      };
      window.addEventListener('pointerup',finish,true);
      window.addEventListener('pointercancel',finish,true);
    });
  }

  function decorateEditableSidebar() {
    const nav=sidebarNav();
    if(!nav) return;
    nav.dataset.layoutEditing='1';
    [...nav.querySelectorAll(':scope > [data-nav-section-toggle="1"]')].forEach(node=>{
      if(node.dataset.sectionKey==='official_channels' || node.querySelector('[data-sidebar-drag-handle]')) return;
      const handle=text('span','⋮⋮','sidebar-drag-handle');
      handle.dataset.sidebarDragHandle='section';
      handle.setAttribute('aria-hidden','true');
      node.append(handle);
      // The actual button must be draggable. A draggable span nested inside
      // a native button does not reliably start real pointer dragging.
      bindSidebarHandle(node,'section',node.dataset.sectionKey);
    });
    [...nav.querySelectorAll(':scope > [data-menu-key][data-nav-section]')].forEach(node=>{
      const key=menuKey(node);
      const item=key ? registry()?.byKey?.(key) : null;
      if(!key || item?.public || node.querySelector('[data-sidebar-drag-handle]')) return;
      const handle=text('span','⋮⋮','sidebar-drag-handle');
      handle.dataset.sidebarDragHandle='menu';
      handle.setAttribute('aria-hidden','true');
      node.append(handle);
      bindSidebarHandle(node,'menu',key);
    });
  }

  function clearEditableSidebar() {
    const nav=sidebarNav();
    if(!nav) return;
    delete nav.dataset.layoutEditing;
    nav.querySelectorAll('[data-sidebar-drag-handle]').forEach(node=>node.remove());
    // Restore normal clickable menus outside edit mode.
    nav.querySelectorAll('[data-bound="1"][draggable="true"]').forEach(node=>{node.draggable=false;});
    nav.querySelectorAll('.sidebar-item-dragging').forEach(node=>node.classList.remove('sidebar-item-dragging'));
  }

  function bindSidebarDropTargets() {
    const nav=sidebarNav();
    if(!nav || nav.dataset.sidebarDropBound==='1') return;
    nav.dataset.sidebarDropBound='1';
    nav.addEventListener('click',event=>{
      if(!state.editingSidebar || event.target.closest('[data-sidebar-drag-handle]')) return;
      event.preventDefault(); event.stopImmediatePropagation();
    },true);
    nav.addEventListener('dragover',event=>{
      if(state.editingSidebar && event.dataTransfer?.types.includes('text/plain')) event.preventDefault();
    });
    nav.addEventListener('drop',event=>{
      if(!state.editingSidebar) return;
      const [kind,key]=String(event.dataTransfer?.getData('text/plain')||'').replace(/^sidebar-/,'').split(':');
      if(!key) return;
      event.preventDefault();
      dropSidebarItem(kind,key,event.target,event.clientY);
    });
  }

  async function saveSidebarLayout() {
    try {
      await savePersonal({sidebarSectionOrder:state.sidebarSectionOrder,sidebarMenuOrder:state.sidebarMenuOrder});
      state.editingSidebar=false;
      clearEditableSidebar();
    } catch(error) { window.alert(app()?.friendlyError?.(error)||'메뉴 순서를 저장하지 못했습니다.'); }
  }

  function cancelSidebarLayout() {
    state.sidebarSectionOrder=state.sidebarSnapshot?.sectionOrder || [];
    state.sidebarMenuOrder=state.sidebarSnapshot?.menuOrder || [];
    state.editingSidebar=false;
    clearEditableSidebar();
    window.TaejangRoleNavigationPriority?.reorder?.();
  }

  async function resetSidebarLayout() {
    try {
      await savePersonal({sidebarSectionOrder:[],sidebarMenuOrder:[]});
      state.editingSidebar=false;
      clearEditableSidebar();
    } catch(error) { window.alert(app()?.friendlyError?.(error)||'기본 메뉴 순서를 복원하지 못했습니다.'); }
  }

  function startSidebarLayout() {
    state.sidebarSnapshot={sectionOrder:state.sidebarSectionOrder.slice(),menuOrder:state.sidebarMenuOrder.slice()};
    state.editingSidebar=true;
    bindSidebarDropTargets();
    decorateEditableSidebar();
  }

  function injectSidebarEditor() {
    sidebarEditorActions();
    if (!canEditSidebar() && state.editingSidebar) {
      state.editingSidebar=false;
      clearEditableSidebar();
    }
  }

  function roleVisibilityMap(context,roleCode) {
    const map=new Map();
    const rows=Array.isArray(context?.visibility)?context.visibility:[];
    rows.filter(row=>row.role_code===roleCode).forEach(row=>map.set(row.menu_key,row.visible!==false));
    return map;
  }

  function settingsCheckbox(item,visible,roleCode) {
    const label=document.createElement('label');
    label.className='platform-settings-check';
    const input=document.createElement('input');
    input.type='checkbox';
    input.value=item.key;
    input.checked=item.locked ? true : visible;
    input.disabled=Boolean(item.locked);
    const copy=document.createElement('span');
    copy.append(text('strong',item.roleLabels?.[roleCode] || item.label),text('small',item.section || '기본'));
    label.append(input,copy);
    return label;
  }

  function sidebarVisibilityCard(context) {
    const card=text('section','','platform-settings-card app-authoring');
    const scope=document.createElement('select');
    scope.className='platform-settings-role-select';
    scope.setAttribute('aria-label','직책·역할 선택');
    const targets=new Map();
    const ordered=[
      ...(context.roles||[]).map(role=>({...role,id:role.code,scope:'role'})),
      ...(context.sidebar_positions||[]).map(position=>({...position,scope:'position'}))
    ].sort((a,b)=>(a.sort_order ?? 9000)-(b.sort_order ?? 9000));
    for(const target of ordered) {
      const value=target.scope==='role' ? target.id : `position:${target.id}`;
      targets.set(value,target);
      scope.append(new Option(target.name,value));
    }

    const account=document.createElement('select');
    account.className='platform-settings-role-select';
    account.setAttribute('aria-label','메뉴를 설정할 직원 계정');
    account.append(new Option('직원을 선택하세요',''));
    if(context.sidebar_accounts?.length && window.TaejangMenuAuthority?.appendAccounts) {
      scope.append(new Option('직원 개인별','profile'));
      window.TaejangMenuAuthority.appendAccounts(account,context.sidebar_accounts);
    }
    const checklist=text('div','','platform-settings-checklist');
    const status=text('p','','help');
    status.setAttribute('role','status');
    const help=text('p','업무 권한이 있는 메뉴에 표시 설정이 적용됩니다. 직원 개인 설정이 직책·역할의 공통 설정보다 우선합니다.','help');
    const actions=text('div','','quick-links');
    const save=button('메뉴 설정 저장',()=>persist(false));
    const reset=button('기본값으로 초기화',()=>persist(true),true);
    actions.append(save,reset);
    card.append(text('h3','직책·역할별 사이드바 메뉴'),scope,account,help,checklist,actions,status);

    function selectedTarget() {
      return scope.value==='profile' ? {scope:'profile',id:account.value} : targets.get(scope.value);
    }

    function selectedOverride(target) {
      return (context.sidebar_overrides||[]).find(row=>row[`${target.scope}_id`]===target.id);
    }

    function renderChecklist() {
      account.hidden=scope.value!=='profile';
      checklist.replaceChildren();
      const target=selectedTarget();
      actions.hidden=!target?.id;
      if(!target?.id) return;
      const isRole=target.scope==='role';
      const roleVisibility=isRole ? roleVisibilityMap(context,target.id) : null;
      const visibility=isRole ? null : selectedOverride(target)?.visibility;
      const groups=new Map();
      const navigation=registry();
      for(const item of navigation.items()) {
        if(item.public || !item.section || item.sidebarParent) continue;
        if(isRole && navigation.visibleForRole?.(item,target.id)===false) continue;
        if(!isRole && item.locked) continue;
        if(!groups.has(item.section)) {
          const group=text('fieldset','','platform-settings-group');
          group.append(text('legend',item.section));
          groups.set(item.section,group);
          checklist.append(group);
        }
        const group=groups.get(item.section);
        if(isRole) {
          group.append(settingsCheckbox(item,roleVisibility.get(item.key) ?? true,target.id));
        } else {
          const label=text('label','','platform-settings-visibility-choice');
          const input=document.createElement('select');
          input.setAttribute('aria-label',item.label);
          input.dataset.visibilityKey=item.key;
          input.append(new Option('기본값 따름',''),new Option('표시','show'),new Option('숨김','hide'));
          input.value=visibility?.[item.key]===true ? 'show' : visibility?.[item.key]===false ? 'hide' : '';
          label.append(text('span',item.label),input);
          group.append(label);
        }
      }
    }

    // Entries moved inside a screen are no longer editable in the sidebar.
    function retainedVisibility(values) {
      return Object.fromEntries([...values].filter(([key])=>registry().byKey(key)?.sidebarParent));
    }

    async function persist(clear) {
      const target=selectedTarget();
      if(!target?.id || save.disabled) return;
      if(clear && !window.confirm('선택한 대상의 메뉴 표시 설정을 기본값으로 되돌릴까요?')) return;
      const controls=[scope,account,save,reset];
      controls.forEach(control=>{control.disabled=true;});
      status.textContent='';
      try {
        if(target.scope==='role') {
          const visibility=Object.fromEntries([...checklist.querySelectorAll('input[type="checkbox"]')]
            .map(input=>[input.value,input.checked]));
          if(!clear) Object.assign(visibility,retainedVisibility(roleVisibilityMap(context,target.id)));
          await app().rpc(clear ? 'reset_role_navigation_visibility' : 'save_role_navigation_visibility',
            clear ? {p_role_code:target.id} : {p_role_code:target.id,p_visibility:visibility});
          context.visibility=(context.visibility||[]).filter(row=>row.role_code!==target.id);
          if(!clear) Object.entries(visibility).forEach(([menu_key,visible])=>{
            context.visibility.push({role_code:target.id,menu_key,visible});
          });
          if(target.id===currentRole()) await loadRoleVisibility();
        } else {
          const existing=selectedOverride(target);
          const visibility=clear ? {} : Object.fromEntries([...checklist.querySelectorAll('[data-visibility-key]')]
            .filter(input=>input.value)
            .map(input=>[input.dataset.visibilityKey,input.value==='show']));
          if(!clear) Object.assign(visibility,retainedVisibility(Object.entries(existing?.visibility||{})));
          const revision=await app().rpc('save_sidebar_visibility_override',{
            p_scope:target.scope,p_target_id:target.id,p_expected_revision:existing?.revision ?? 0,p_visibility:visibility
          });
          context.sidebar_overrides=(context.sidebar_overrides||[]).filter(row=>row!==existing);
          context.sidebar_overrides.push({[`${target.scope}_id`]:target.id,visibility,revision});
          if(target.scope==='position') await loadRoleVisibility();
        }
        renderChecklist();
        status.textContent=clear ? '메뉴 표시 설정을 초기화했습니다.' : '메뉴 표시 설정을 저장했습니다.';
      } catch(error) {
        status.textContent=String(error?.message).includes('SIDEBAR_VISIBILITY_STALE_RELOAD_REQUIRED')
          ? '다른 곳에서 메뉴 설정을 변경했습니다. 설정 화면을 다시 열어 확인해 주세요.'
          : app()?.friendlyError?.(error)||'메뉴 표시 설정을 저장하지 못했습니다.';
      } finally {
        controls.forEach(control=>{control.disabled=false;});
      }
    }

    let previousScope=scope.value, previousAccount=account.value;
    for(const select of [scope,account]) select.addEventListener('change',()=>{
      if(window.TaejangDashboard?.hasFieldChanges?.(checklist) && !window.confirm('저장하지 않은 메뉴 표시 설정을 버리고 대상을 변경할까요?')) {
        scope.value=previousScope;
        account.value=previousAccount;
        return;
      }
      previousScope=scope.value;
      previousAccount=account.value;
      status.textContent='';
      renderChecklist();
    });
    renderChecklist();
    return card;
  }

  async function renderSettings() {
    if(!canEditSidebar()) return;
    const owner=app(), role=currentRole(), main=el('dashboard-main');
    if(!main) return;
    const title=el('desktop-page-title'); if(title) title.textContent='설정';
    const loading=text('p','설정을 불러오고 있습니다.','message');
    // Each visit has its own loading node, even when settings is reopened.
    const current=node=>node.parentNode===main && main===el('dashboard-main')
      && owner===app() && role===currentRole();
    main.replaceChildren(loading);
    try {
      const context=await owner.rpc('get_platform_navigation_settings');
      if(!current(loading) || !canEditSidebar()) return;
      const shell=document.createElement('div'); shell.className='platform-settings-shell';
      const header=document.createElement('header'); header.className='dashboard-intro';
      header.append(text('p','운영총괄 설정','eyebrow'),text('h2','플랫폼 설정'),text('p','직책과 직원별로 보일 메뉴를 정하고 내 화면 배치를 조정합니다.'));
      shell.append(header);
      if (window.TaejangMenuAuthority?.isManager()) {
        const panel=await window.TaejangMenuAuthority.administrationPanel();
        if(!current(loading) || !canEditSidebar()) return;
        shell.append(panel);
      }

      const personal=document.createElement('section'); personal.className='platform-settings-card app-authoring';
      personal.append(
        text('h3','내 화면 옵션'),
        text('p','메뉴 순서 편집은 설정 화면에서만 시작합니다. 일반 사이드바에는 편집 버튼을 두지 않아 업무 중 화면 흔들림을 막습니다.','help')
      );
      if(canEditSidebar()) {
        const sidebarActions=document.createElement('div');
        sidebarActions.className='quick-links';
        if(state.editingSidebar) {
          const persist=async action=>{
            if(sidebarActions.inert) return;
            sidebarActions.inert=true;
            try {
              await action();
              if(current(shell)) await renderSettings();
            } finally { sidebarActions.inert=false; }
          };
          sidebarActions.append(
            button('메뉴 순서 저장',()=>persist(saveSidebarLayout)),
            button('편집 취소',()=>{cancelSidebarLayout();void renderSettings();},true),
            button('기본 순서로',()=>persist(resetSidebarLayout),true)
          );
          personal.append(text('p','왼쪽 사이드바에서 카테고리나 메뉴의 ⋮⋮ 손잡이를 끌거나 방향키로 순서를 바꾼 뒤 저장하세요. 휴대폰에서는 상단 메뉴를 먼저 열어 주세요. 변경한 순서는 내 화면에 저장됩니다.','help'));
        } else {
          sidebarActions.append(button('사이드바 메뉴 순서 편집',()=>{startSidebarLayout();void renderSettings();},true));
        }
        personal.append(sidebarActions);
      }
      if(window.TaejangOperationsDeleteControls?.openArchiveHub) {
        const archive=document.createElement('section');
        archive.className='platform-settings-card app-authoring';
        archive.append(
          text('h3','휴지통'),
          text('p','삭제한 공지·일정·안내와 홍보글은 일반 업무 목록에서 숨기고 여기에서만 확인·복원합니다.','help'),
          button('휴지통 열기',()=>window.TaejangOperationsDeleteControls.openArchiveHub(),true)
        );
        shell.append(archive);
      }

      if(app()?.can?.('employee.sensitive_identity_manage') && window.TaejangEmployeeManagement?.openSensitiveBulkTools) {
        const sensitive=document.createElement('section');
        sensitive.className='platform-settings-card app-authoring';
        sensitive.append(
          text('h3','직원 민감정보 도구'),
          text('p','주민등록번호 일괄등록처럼 평소에는 필요 없는 관리도구를 여기에서만 엽니다.','help'),
          button('주민등록번호 일괄등록 열기',()=>window.TaejangEmployeeManagement.openSensitiveBulkTools(),true)
        );
        shell.append(sensitive);
      }

      shell.append(personal);

      if(app()?.getConfig?.()?.googleIdentityEnabled) {
        const account=document.createElement('section');
        account.className='platform-settings-card app-authoring';
        const google=text('a','Google 계정 연결','button button-quiet');
        google.href='../staff/google-link.html';
        google.dataset.googleIdentity='1';
        account.append(text('h3','내 로그인 계정'),google);
        shell.append(account);
      }


      shell.append(sidebarVisibilityCard(context));

      main.replaceChildren(shell);main.focus();
    } catch(error) {
      if(current(loading)) main.replaceChildren(text('p',owner.friendlyError?.(error)||'설정을 불러오지 못했습니다.','message error'));
    } finally {
      if(current(loading) && !canEditSidebar()) main.replaceChildren(text('p','설정 접근 권한이 변경되었습니다.','message error'));
    }
  }

  let visibilityRevision=0;
  async function loadRoleVisibility() {
    const owner=app(), role=currentRole(), revision=++visibilityRevision;
    if(!role) return;
    const current=()=>owner===app() && role===currentRole() && revision===visibilityRevision;
    try {
      const result=await owner.rpc('get_my_navigation_visibility',{p_role_code:role});
      if(!current()) return;
      state.hiddenMenuKeys=new Set(cleanArray(result?.hidden_menu_keys));
      const denied=new Set();
      for (const row of window.TaejangMenuAuthority?.getSnapshot()?.decisions || []) {
        if (row.allowed) state.hiddenMenuKeys.delete(row.menu_key);
        else {
          denied.add(row.menu_key);
          state.hiddenMenuKeys.add(row.menu_key);
        }
      }
      for(const [key,visible] of Object.entries(result?.sidebar_visibility||{})) {
        if(visible===false) state.hiddenMenuKeys.add(key);
        if(visible===true && !denied.has(key)) state.hiddenMenuKeys.delete(key);
      }
    } catch {
      if(!current()) return;
      state.hiddenMenuKeys=new Set();
    }
    applyRoleVisibility();
  }

  // Ignore reads that started before a newer read or a completed layout save.
  let preferenceRevision=0;
  async function loadPersonalPreferences() {
    const owner=app();
    const revision=++preferenceRevision;
    const current=()=>owner===app() && revision===preferenceRevision && role===currentRole();
    const role=currentRole();
    if(!role) return;
    state.roleCode=role;
    try {
      const result=await owner.rpc('get_my_ui_preferences',{p_role_code:role});
      if(!current()) return;
      state.collapsedSections=new Set(collapsedSections(result?.collapsed_sections));
      state.dashboardOrder=dashboardOrder(result?.dashboard_order);
      state.dashboardCustomized=dashboardCustomized(result?.dashboard_order);
      state.sidebarSectionOrder=sectionOrder(result?.sidebar_section_order);
      state.sidebarMenuOrder=normalizeLegacySidebarMenuOrder(result?.sidebar_menu_order);
    } catch {
      if(!current()) return;
      state.collapsedSections=new Set();
      state.dashboardOrder=[];
      state.dashboardCustomized=false;
      state.sidebarSectionOrder=[];
      state.sidebarMenuOrder=[];
    }
    applySectionCollapse();
    applyDashboardOrder();
    injectDashboardEditor();
    window.TaejangRoleNavigationPriority?.reorder?.();
    injectSidebarEditor();
  }

  function observeNavigation() {
    const nav=el('app-nav');
    if(!nav || nav.dataset.uiPreferenceObserver==='1') return;
    nav.dataset.uiPreferenceObserver='1';
    new MutationObserver(()=>queueMicrotask(()=>{
      applyRoleVisibility();
      applySectionCollapse();
      injectSidebarEditor();
    })).observe(nav,{childList:true,subtree:false});
  }

  function observeDashboard() {
    const main=el('dashboard-main');
    if(!main || main.dataset.uiLayoutObserver==='1') return;
    main.dataset.uiLayoutObserver='1';
    new MutationObserver(()=>queueMicrotask(()=>{
      if(!state.editingDashboard) applyDashboardOrder();
      injectDashboardEditor();
    })).observe(main,{childList:true,subtree:false});
  }

  async function refresh() {
    if(currentRole()==='general_worker' && !window.TaejangMenuAuthority?.hasDelegatedMenus?.()) return;
    observeNavigation();
    observeDashboard();
    await Promise.all([loadPersonalPreferences(),loadRoleVisibility()]);
    applyRoleVisibility();
    applySectionCollapse();
    injectSidebarEditor();
  }

  document.addEventListener('taejang-open-platform-settings',renderSettings);
  function refreshOpenPicker() {
    if (state.editingDashboard) queueMicrotask(renderDashboardCardPicker);
  }
  document.addEventListener('taejang-menu-authority-changed', refreshOpenPicker);
  document.addEventListener('taejang-capabilities-ready', refreshOpenPicker);
  let shellReady = false;
  document.addEventListener('taejang-app-ready', () => { shellReady = true; queueMicrotask(refresh); });
  document.addEventListener('taejang-capabilities-ready', () => { if (shellReady) queueMicrotask(refresh); });
  document.addEventListener('taejang-dashboard-refresh',()=>setTimeout(()=>{applyDashboardOrder();injectDashboardEditor();},80));

  window.TaejangPlatformUiSettings={
    refresh,
    renderSettings,
    hasUnsavedChanges:()=>state.editingSidebar && (
      JSON.stringify(state.sidebarSnapshot.sectionOrder)!==JSON.stringify(state.sidebarSectionOrder)
      || JSON.stringify(state.sidebarSnapshot.menuOrder)!==JSON.stringify(state.sidebarMenuOrder)
    ),
    leaveSettings:()=>{if(state.editingSidebar) cancelSidebarLayout();},
    getDashboardOrder:()=>state.dashboardOrder.slice(),
    isDashboardCustomized:()=>state.dashboardCustomized,
    normalizeDashboardKey,
    getSidebarPreference:()=>sidebarPreference(),
    isDashboardEditing:()=>state.editingDashboard,
    applyRoleVisibility,
    applySectionCollapse,
    toggleSection
  };
})();
