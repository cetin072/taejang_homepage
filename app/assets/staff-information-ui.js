(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.TaejangStaffInformationUI = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SCHEDULE_TYPES = Object.freeze({
    work: '근무', training: '교육', external_activity: '외부활동', holiday: '휴무',
    location_change: '근무장소 변경', special_event: '특별행사',
    transport: '차량·이동', other: '기타 안내'
  });
  const NOTICE_KINDS = Object.freeze({
    safety: '안전', working_hours: '근무시간', work_location: '근무장소',
    training: '교육', external_activity: '외부활동', holiday: '휴무',
    transport: '차량·이동', materials: '준비물', clothing: '복장',
    company_life: '회사생활', general: '일반공지'
  });
  const IMPORTANCE = Object.freeze({ normal: '일반', important: '중요', urgent: '긴급' });
  const GUIDANCE_CATEGORIES = Object.freeze({
    working_hours: '근무시간', breaks_meals: '휴게·식사', places: '장소안내', safety: '안전',
    clothing_supplies: '복장·준비물', absence_contact: '지각·결근', pay_documents: '급여·서류',
    help_request: '도움요청', company_life: '회사생활', other: '기타'
  });
  const STATUS = Object.freeze({ draft: '작성 중', published: '게시', cancelled: '취소', inactive: '사용 중지' });
  const GROUP_ORDER = ['today', 'tomorrow', 'week', 'later'];
  const GROUP_LABELS = Object.freeze({ today: '오늘', tomorrow: '내일', week: '이번 주', later: '그 이후 예정' });

  const element = id => document.getElementById(id);
  const array = value => Array.isArray(value) ? value : [];

  function text(tag, value, className) {
    const node = document.createElement(tag);
    node.textContent = value || '';
    if (className) node.className = className;
    return node;
  }

  function message(id, value, error = false) {
    const node = element(id);
    if (!node) return;
    node.textContent = value || '';
    node.hidden = !value;
    node.classList.toggle('error', Boolean(error));
  }

  function formatDate(value, options = {}) {
    if (!value) return '';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(value))
      ? new Date(`${value}T12:00:00+09:00`)
      : new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      year: options.short ? undefined : 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'long'
    }).format(date);
  }

  function formatTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(date);
  }

  function formatDateTime(value, allDay = false) {
    if (!value) return '';
    return allDay ? formatDate(value) : `${formatDate(value)} ${formatTime(value)}`;
  }

  function formatRange(start, end, allDay = false) {
    if (!start) return '시간 미정';
    const startLabel = formatDateTime(start, allDay);
    if (!end) return startLabel;
    return `${startLabel} ~ ${formatDateTime(end, allDay)}`;
  }

  function kstDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(date);
  }

  function kstTime(value) {
    if (!value) return '';
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false
    }).format(new Date(value));
  }

  function toKstIso(date, time = '00:00') {
    if (!date) return null;
    return `${date}T${time || '00:00'}:00+09:00`;
  }

  function scheduleGroup(value, todayValue) {
    const scheduleDate = kstDate(value);
    const today = new Date(`${todayValue || kstDate(new Date())}T12:00:00+09:00`);
    const target = new Date(`${scheduleDate}T12:00:00+09:00`);
    const days = Math.round((target - today) / 86400000);
    if (days <= 0) return 'today';
    if (days === 1) return 'tomorrow';
    if (days <= 6) return 'week';
    return 'later';
  }

  function setWorkerScreen(name) {
    for (const id of ['general-worker-board', 'work-guide-screen', 'schedule-screen', 'notice-screen', 'guidance-screen']) {
      const node = element(id);
      if (node) node.hidden = id !== name;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function fillSelect(select, items, emptyLabel) {
    if (!select) return;
    const current = select.value;
    select.replaceChildren();
    if (emptyLabel !== undefined) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = emptyLabel;
      select.append(option);
    }
    array(items).forEach(item => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.name || item.title;
      select.append(option);
    });
    if ([...select.options].some(option => option.value === current)) select.value = current;
  }

  function fillScopeSelect(select, options) {
    const scopes = [];
    if (options?.company_allowed) scopes.push({ id: 'company', name: '전체 직원' });
    if (array(options?.departments).length) scopes.push({ id: 'department', name: '부서' });
    if (array(options?.work_groups).length) scopes.push({ id: 'work_group', name: '작업반' });
    if (array(options?.profiles).length) scopes.push({ id: 'profile', name: '개인' });
    fillSelect(select, scopes);
  }

  function fillTargetSelect(scopeSelect, targetSelect, options, selected = '') {
    const scope = scopeSelect.value;
    const items = scope === 'department' ? options?.departments
      : scope === 'work_group' ? options?.work_groups
        : scope === 'profile' ? options?.profiles : [];
    fillSelect(targetSelect, items, scope === 'company' ? '전체 직원' : '대상을 선택하세요');
    targetSelect.disabled = scope === 'company';
    if (selected) targetSelect.value = selected;
  }

  function targetPayload(scopeSelect, targetSelect) {
    const scope = scopeSelect.value;
    const id = scope === 'company' ? null : targetSelect.value;
    if (scope !== 'company' && !id) throw new Error('TARGET_REQUIRED');
    return {
      p_target_scope: scope,
      p_target_department_id: scope === 'department' ? id : null,
      p_target_work_group_id: scope === 'work_group' ? id : null,
      p_target_profile_id: scope === 'profile' ? id : null
    };
  }

  function targetId(record) {
    if (record?.target_scope === 'department') return record.target_department_id || '';
    if (record?.target_scope === 'work_group') return record.target_work_group_id || '';
    if (record?.target_scope === 'profile') return record.target_profile_id || '';
    return '';
  }

  function safeHttpsUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url : null;
    } catch {
      return null;
    }
  }

  function adminRecordCard(item) {
    const card = document.createElement('article');
    card.className = 'admin-record-card';
    if (item.id) card.dataset.recordId = item.id;
    return card;
  }

  // Keep the list's loading/error visibility separate from the chosen view.
  function bindAdminViews(key, form, list) {
    const name = key === 'schedule' ? '일정' : '안내';
    const editor = form.closest('details');
    const preview = element(key + '-preview').closest('details');
    const help = element(key + '-admin-panel').querySelector('.easy-writing-help');
    const records = document.createElement('div');
    const controls = text('div', '', 'admin-view-switch');
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', name + ' 화면 선택');
    const browse = text('button', name + ' 목록');
    const write = text('button', name + ' 작성');
    browse.type = write.type = 'button';
    browse.setAttribute('aria-controls', list.id);
    write.setAttribute('aria-controls', form.id);
    controls.append(browse, write);
    help.before(controls);
    list.before(records);
    records.append(list);

    function show(writing, focus = false) {
      records.hidden = writing;
      help.hidden = editor.hidden = preview.hidden = !writing;
      if (writing) editor.open = true;
      write.textContent = name + (element(key + '-id').value ? ' 수정' : ' 작성');
      browse.setAttribute('aria-pressed', String(!writing));
      write.setAttribute('aria-pressed', String(writing));
      if (focus) {
        (writing ? write : browse).focus({preventScroll: true});
        controls.scrollIntoView({block: 'nearest'});
      }
      if (!writing) window.TaejangOperationsDeleteControls?.sync();
    }
    browse.addEventListener('click', () => { if (!form.inert) show(false); });
    write.addEventListener('click', () => { if (!form.inert) show(true); });
    show(false);
    return show;
  }

  const recordRefresh = new WeakMap();
  function refreshAdminList(list, success) {
    return recordRefresh.get(list)?.(success);
  }

  // Schedule and guidance forms share one write boundary. After an acknowledged
  // write, a failed list refresh is never a reason to submit the write again.
  function bindAdminEditor({ key, rpc, payload, reset, load, afterSave, message, success, failure }) {
    const form = element(key + '-form');
    const list = element(key + '-admin-list');
    const showView = bindAdminViews(key, form, list);
    const submit = form.querySelector('button[type="submit"]');
    const refresh = element('refresh-' + key + '-admin');
    const status = element(key + '-admin-message');
    const feedback = text('p', '', 'message');
    feedback.hidden = true;
    feedback.setAttribute('role', 'status');
    submit.closest('.form-actions').before(feedback);
    const label = submit.textContent;
    const resend = text('button', '다시 저장', 'button button-quiet');
    resend.type = 'button';
    resend.hidden = true;
    submit.after(resend);
    let dirty = false;
    let uncertain = false;

    // A list can be truncated or contain identical titles. Never infer a
    // committed write (or a failed one) from the list alone.
    function clearRecovery() {
      uncertain = false;
      resend.hidden = true;
      submit.formNoValidate = false;
      submit.textContent = label;
    }
    async function send(owner, args) {
      try {
        return await owner.rpc(rpc, args);
      } catch (error) {
        const status = error?.status;
        if (status >= 400 && status < 500 && status !== 408) throw error;
        return null; // Timeout, connection loss or server error after dispatch.
      }
    }
    async function checkList(owner, requested) {
      uncertain = dirty = true;
      submit.formNoValidate = true;
      submit.textContent = '목록 확인 중…';
      resend.hidden = true;
      list.hidden = true;
      showResult('저장 여부를 확인하기 위해 목록을 불러오고 있습니다.');
      const loaded = await load({ preserveDraft: true });
      if (owner !== window.TaejangApp) return;
      if (!loaded) {
        showView(true);
        showResult('저장 여부를 확인하지 못했습니다. 입력은 그대로입니다. 연결을 확인한 뒤 ‘목록 확인’을 눌러 주세요.', true);
        return;
      }
      resend.hidden = !requested;
      showResult(requested
        ? '중복 등록을 막으려면 변경 내용이 반영되지 않았을 때만 다시 저장하세요.'
        : '저장 응답을 받지 못했습니다. ‘목록 확인’을 눌러 저장됐는지 먼저 확인하세요.', true);
      showView(!requested, true);
      if (requested) message('목록에서 저장 여부를 확인하세요. 입력 내용은 작성 화면에 남아 있습니다.');
    }
    resend.addEventListener('click', () => {
      if (!uncertain || form.inert || resend.hidden || !form.reportValidity()) return;
      if (!window.confirm('목록을 확인하셨나요? 이미 저장된 경우 중복될 수 있습니다. 다시 저장할까요?')) return;
      clearRecovery();
      form.requestSubmit(submit);
    });
    function showResult(value, error = false) {
      feedback.textContent = value;
      feedback.hidden = !value;
      feedback.classList.toggle('error', error);
    }
    function warnStale(value) {
      list.hidden = true;
      message('');
      status.hidden = false;
      const retry = text('button', '목록 새로고침', 'button');
      retry.type = 'button';
      retry.addEventListener('click', () => refresh.click());
      status.append(text('strong', value), text('span', '최신 목록을 불러오지 못했습니다.'), retry);
      status.scrollIntoView({block: 'nearest'});
    }
    recordRefresh.set(list, async value => {
      const owner = window.TaejangApp;
      const loaded = await load({ preserveDraft: dirty });
      if (loaded === undefined && window.TaejangApp === owner) warnStale(value);
      return loaded;
    });
    form.addEventListener('input', () => {
      dirty = true;
      if (!form.inert && !uncertain) showResult('');
    });
    function replaceDraft(action) {
      if (form.inert || (dirty && !window.confirm('저장하지 않은 입력을 버리고 계속할까요?'))) return;
      action();
      clearRecovery();
      showResult('');
      dirty = false;
      showView(true, true);
    }
    element('reset-' + key + '-form').addEventListener('click', () => replaceDraft(reset));
    refresh.addEventListener('click', () => uncertain ? submit.click() : load({ preserveDraft: dirty }));
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const owner = window.TaejangApp;
      submit.disabled = form.inert = list.inert = true;
      let saved = false;
      try {
        if (uncertain) return await checkList(owner, true);
        submit.textContent = '저장 중…';
        showResult('저장하고 있습니다.');
        const result = await send(owner, payload());
        if (owner !== window.TaejangApp) return;
        if (result?.ok === false) {
          showResult(failure(result.code || 'SAVE_FAILED'), true);
          return;
        }
        if (result?.ok !== true) return await checkList(owner, false);
        saved = true;
        dirty = false;
        reset();
        const loaded = await refreshAdminList(list, success);
        if (owner !== window.TaejangApp) return;
        showView(false, true);
        if (loaded) message(success);
        showResult(success);
        await afterSave?.();
      } catch (error) {
        if (owner !== window.TaejangApp) return;
        if (saved) {
          showResult(success + ' 화면을 새로고침해 최신 내용을 확인하세요.');
        } else {
          showResult(failure(error?.message || ''), true);
        }
      } finally {
        submit.textContent = uncertain ? '목록 확인' : label;
        submit.disabled = form.inert = list.inert = false;
      }
    });
    return replaceDraft;
  }

  function appendDetail(container, label, value) {
    if (!value) return;
    const row = document.createElement('div');
    row.className = 'detail-row';
    row.append(text('dt', label), text('dd', value));
    container.append(row);
  }

  return {
    SCHEDULE_TYPES, NOTICE_KINDS, IMPORTANCE, GUIDANCE_CATEGORIES, STATUS, GROUP_ORDER, GROUP_LABELS,
    adminRecordCard, bindAdminEditor, refreshAdminList, element, array, text, message, formatDate, formatTime, formatDateTime, formatRange,
    kstDate, kstTime, toKstIso, scheduleGroup, setWorkerScreen, fillSelect,
    fillScopeSelect, fillTargetSelect, targetPayload, targetId, safeHttpsUrl, appendDetail
  };
});
