(() => {
  'use strict';
  const ui=window.TaejangStaffInformationUI; let options=null; let guidance=[]; let schedules=[];
  let replaceDraft, revision = 0;
  const message=(value,error=false)=>ui.message('guidance-admin-message',value,error);
  function updateTargets(selected=''){ui.fillTargetSelect(ui.element('guidance-scope'),ui.element('guidance-target'),options,selected);}
  function renderOptions(){if(!options)return;ui.fillSelect(ui.element('guidance-category'),Object.entries(ui.GUIDANCE_CATEGORIES).map(([id,name])=>({id,name})));ui.fillScopeSelect(ui.element('guidance-scope'),options);updateTargets();ui.fillSelect(ui.element('guidance-related-guide'),options.work_guides.filter(item=>item.status==='published'),'연결하지 않음');ui.fillSelect(ui.element('guidance-related-schedule'),schedules,'연결하지 않음');}
  function preview(){const p=ui.element('guidance-preview');p.replaceChildren(ui.text('p',ui.GUIDANCE_CATEGORIES[ui.element('guidance-category').value]||'분류','card-kicker'),ui.text('h3',ui.element('guidance-title-input').value.trim()||'안내 제목'),ui.text('p',ui.element('guidance-summary').value||'짧고 쉬운 설명을 적어주세요.','card-body'));}
  function action(label,run){const b=ui.text('button',label,'button button-quiet');b.type='button';b.addEventListener('click',run);return b;}
  function renderList() {
    const list = ui.element('guidance-admin-list');
    list.hidden = false;
    list.replaceChildren();
    if (!guidance.length) {
      list.append(ui.text('p', '등록된 안내가 없습니다.', 'empty'));
      return;
    }
    guidance.forEach(item => {
      const card = ui.adminRecordCard(item);
      const category = ui.GUIDANCE_CATEGORIES[item.category];
      const status = ui.STATUS[item.status] + (item.is_featured ? ' · 상단 고정' : '');
      card.append(
        ui.text('p', `${category} · ${status}`, 'card-kicker'),
        ui.text('h3', item.title),
        ui.text('p', `수정일: ${ui.formatDateTime(item.updated_at)}`, 'help'),
        action('안내 수정', () => replaceDraft(() => fill(item)))
      );
      list.append(card);
    });
  }
  function reset(){ui.element('guidance-form').reset();ui.element('guidance-id').value='';ui.element('guidance-display-order').value='0';ui.element('guidance-status').value='draft';renderOptions();preview();}
  function fill(item){ui.element('guidance-id').value=item.id;ui.element('guidance-category').value=item.category;ui.element('guidance-title-input').value=item.title||'';ui.element('guidance-summary').value=item.summary_easy||'';ui.element('guidance-body').value=item.body_easy||'';ui.element('guidance-location').value=item.location_text||'';ui.element('guidance-help-contact').value=item.help_contact_label||'';ui.element('guidance-help-method').value=item.help_method_text||'';ui.element('guidance-related-guide').value=item.related_work_guide_id||'';ui.element('guidance-related-schedule').value=item.related_schedule_id||'';ui.element('guidance-link-url').value=item.related_link_url||'';ui.element('guidance-link-label').value=item.related_link_label||'';ui.element('guidance-scope').value=item.target_scope;updateTargets(ui.targetId(item));ui.element('guidance-display-order').value=item.display_order;ui.element('guidance-featured').checked=Boolean(item.is_featured);ui.element('guidance-status').value=item.status;ui.element('guidance-effective-from').value=item.effective_from||'';ui.element('guidance-effective-until').value=item.effective_until||'';ui.element('guidance-reason').value='';preview();ui.element('guidance-form').scrollIntoView({behavior:'smooth',block:'start'});}
  function canManageGuidance() {
    const app = window.TaejangApp;
    return app.hasCapabilityContract?.() ? app.can?.('guidance.manage') : app.isTodayManager();
  }
  async function load({ preserveDraft = false } = {}) {
    if (!canManageGuidance()) return;
    const refresh = ui.element('refresh-guidance-admin');
    const request = ++revision;
    refresh.disabled = true;
    message('안내 목록을 불러오고 있습니다.');
    try {
      const data = options || await window.TaejangApp.rpc('get_today_board_admin_options');
      const [rows, scheduleRows] = await Promise.all([
        window.TaejangApp.rpc('list_manageable_staff_guidance', {p_limit: 200}),
        preserveDraft && options ? schedules : window.TaejangApp.rpc('list_manageable_schedules', {p_include_past: true, p_limit: 200})
      ]);
      if (request !== revision || !canManageGuidance()) return false;
      if (!Array.isArray(rows) || !Array.isArray(scheduleRows)) throw new Error('INVALID_LIST');
      const initial = !options;
      options = data;
      guidance = rows;
      if (initial || !preserveDraft) {
        schedules = scheduleRows.map(item => ({id: item.id, title: item.title}));
        // Only the related schedule choices change on refresh. Rebuilding
        // every selector here would clear the selected department or worker.
        if (initial) renderOptions();
        else if (!ui.element('guidance-related-schedule').value) {
          ui.fillSelect(ui.element('guidance-related-schedule'), schedules, '연결하지 않음');
        }
      }
      renderList();
      document.dispatchEvent(new CustomEvent('taejang-guidance-admin-loaded'));
      message('');
      return true;
    } catch { if (request === revision) message('안내 목록을 불러오지 못했습니다. 잠시 후 다시 시도하세요.', true); }
    finally { if (request === revision) refresh.disabled = false; }
  }
  function payload() {
    const linkUrl = ui.element('guidance-link-url').value.trim();
    const linkLabel = ui.element('guidance-link-label').value.trim();
    if (Boolean(linkUrl) !== Boolean(linkLabel)) throw new Error('LINK_PAIR_REQUIRED');
    if (linkUrl && !ui.safeHttpsUrl(linkUrl)) throw new Error('INVALID_HTTPS_LINK');
    return {
      p_guidance_id: ui.element('guidance-id').value || null,
      p_category: ui.element('guidance-category').value,
      p_title: ui.element('guidance-title-input').value,
      p_summary_easy: ui.element('guidance-summary').value,
      p_body_easy: ui.element('guidance-body').value,
      p_location_text: ui.element('guidance-location').value,
      p_help_contact_label: ui.element('guidance-help-contact').value,
      p_help_method_text: ui.element('guidance-help-method').value,
      p_related_work_guide_id: ui.element('guidance-related-guide').value || null,
      p_related_schedule_id: ui.element('guidance-related-schedule').value || null,
      p_related_link_url: linkUrl || null,
      p_related_link_label: linkLabel || null,
      ...ui.targetPayload(ui.element('guidance-scope'),ui.element('guidance-target')),
      p_display_order: Number(ui.element('guidance-display-order').value),
      p_is_featured: ui.element('guidance-featured').checked,
      p_status: ui.element('guidance-status').value,
      p_effective_from: ui.element('guidance-effective-from').value || null,
      p_effective_until: ui.element('guidance-effective-until').value || null,
      p_change_reason: ui.element('guidance-reason').value
    };
  }

  function bind() {
    replaceDraft = ui.bindAdminEditor({
      key: 'guidance', rpc: 'save_staff_guidance', payload, reset, load, message,
      success: '안내를 저장했습니다.',
      failure: code => code === 'TARGET_REQUIRED' ? '대상을 선택해주세요.'
        : code === 'LINK_PAIR_REQUIRED' ? '링크 표시명과 HTTPS 주소를 함께 입력해주세요.'
        : code === 'INVALID_HTTPS_LINK' ? '관련 링크는 올바른 HTTPS 주소만 사용할 수 있습니다.'
        : code.startsWith('FORBIDDEN') ? '이 범위 또는 관련 자료를 수정할 권한이 없습니다.'
        : '저장 결과를 확인하지 못했습니다. 다시 저장하기 전에 안내 목록을 확인해 주세요.'
    });
    ui.element('guidance-scope').addEventListener('change', () => updateTargets());
    ui.element('guidance-form').addEventListener('input', preview);
  }
  document.addEventListener('taejang-app-ready',async()=>{
    if (!canManageGuidance()) return;
    bind();
    reset();
    document.addEventListener('taejang-open-guidance-admin', load);
    if (!ui.element('guidance-admin-panel').hidden) await load();
  },{once:true});
})();
