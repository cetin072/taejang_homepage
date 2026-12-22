(() => {
  'use strict';

  const legacyAllowed = new Set(['promotion_lead', 'operations_manager']);
  const EVIDENCE_SOURCE = 'fingerprint_excel';
  const ALIGNMENT_TOLERANCE_MINUTES = 5;
  const FIELD_WORK_LABEL = '현장근무 내역·확인';
  const FIELD_WORK_ERRORS = {
    FIELD_WORK_ALREADY_RECORDED: '이미 현장 기록이 있습니다. 근태 보정에서 확인해주세요.',
    FIELD_WORK_INELIGIBLE: '휴가·휴무 또는 근태 제외 직원이 포함돼 있습니다.',
    FIELD_WORK_INVALID: '날짜와 시작·종료 시간을 확인해주세요.',
    FIELD_WORK_INCOMPLETE: '현장 퇴근 기록 또는 보정 여부를 확인해주세요.',
    DAY_ALREADY_CONFIRMED: '이미 확정된 출근부입니다.',
    SELF_APPROVAL_FORBIDDEN: '본인 기록은 다른 관리자가 확인해야 합니다.'
  };
  let currentWorkDate = null;
  let requestVersion = 0;
  let activeTab = 'daily';
  const filters = { search: '', reviewOnly: false, accounts: 'normal', department: '', job: '', group: '', leader: '', employment: '', attendance: '' };

  const app = () => window.TaejangApp;
  const route = () => app()?.getRoute?.();
  const can = capability => app()?.hasCapabilityContract?.()
    ? Boolean(app()?.can?.(capability))
    : legacyAllowed.has(route());
  const main = () => document.getElementById('dashboard-main');
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };
  const time = value => value ? new Intl.DateTimeFormat('ko-KR', {
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul'
  }).format(new Date(value)) : '-';
  const good = record => Boolean(record?.event_at)
    && !['exception_pending', 'exception_rejected', 'correction_invalidated'].includes(record?.status);
  const statusText = record => {
    if (!record) return '미처리';
    if (record.status === 'recorded') return 'GPS 확인';
    if (record.status === 'exception_approved') return '관리자 승인';
    if (record.status === 'exception_pending') return '확인 필요';
    if (record.status === 'exception_rejected') return '반려';
    if (record.status === 'corrected') return '관리자 보정';
    if (record.status === 'correction_invalidated') return '무효 처리';
    return record.status;
  };
  const exceptionReason = record => {
    if (!record?.status?.startsWith('exception_')) return '';
    switch (record.failure_code) {
      case 'POSITION_UNAVAILABLE': return 'GPS 위치 확인 실패';
      case 'TIMEOUT': return 'GPS 위치 확인 시간 초과';
      case 'LOCATION_UNCERTAIN': return 'GPS 위치 정확도 부족';
      default: return '';
    }
  };

  const DAY_STATUS_LABELS = Object.freeze({
    work: '정상 근무',
    paid_leave: '유급휴가·월차',
    unpaid_absence: '무급 결근',
    paid_holiday: '유급공휴일',
    off: '근무대상 아님',
    review_required: '상태 확인 필요',
  });
  const dayStatusCode = row => row?.attendance_status?.status || 'work';
  const dayStatusLabel = value => DAY_STATUS_LABELS[value] || '상태 확인 필요';

  function injectStyles() {
    if (document.querySelector('style[data-attendance-admin]')) return;
    const style = document.createElement('style');
    style.dataset.attendanceAdmin = '1';
    style.textContent = `
      .attendance-tabs{display:flex;align-items:center;gap:8px;margin:0 0 14px;flex-wrap:wrap}
      .attendance-tabs .button,.attendance-toolbar :is(.button,input:not([type=checkbox]),select){box-sizing:border-box;min-height:44px}
      .attendance-tabs .button,.attendance-toolbar .button{padding-block:8px;line-height:1.2}
      .attendance-tabs [aria-pressed="true"]{background:#2f6b57;color:white}
      .attendance-heading{margin:0 0 8px;font-size:1.125rem}
      .attendance-compact{border-bottom:1px solid #d9e1dd;padding:8px 12px;background:white}
      .attendance-compact summary{cursor:pointer;display:flex;gap:12px;align-items:center;flex-wrap:wrap;min-height:40px}
      .attendance-compact summary strong{min-width:130px}
      .attendance-compact[data-review="true"]{border-left:4px solid #a56400}
      .attendance-roster-group{display:grid;gap:6px;min-width:0}
      .attendance-roster-heading{display:flex;align-items:center;gap:12px;margin:8px 0 2px;color:var(--app-text,#1b3026);font-size:1rem;font-weight:800}
      .attendance-roster-heading::after{content:"";flex:1;border-top:1px solid #b3c6ba}
      .attendance-table-wrap{overflow:auto;max-height:65vh;border:1px solid #c8d5cd;position:relative}
      .attendance-matrix{border-collapse:separate;border-spacing:0;font-size:13px;background:white}
      .attendance-matrix th,.attendance-matrix td{border-bottom:1px solid #ddd;border-right:1px solid #ddd;padding:8px;min-width:110px;vertical-align:top}
      .attendance-matrix thead th{position:sticky;top:0;z-index:2;background:#edf5ef}
      .attendance-matrix th:first-child{position:sticky;left:0;z-index:1;background:#edf5ef;min-width:140px}
      .attendance-matrix thead th:first-child{z-index:3}
      .attendance-matrix .attendance-roster-divider > *{background:#edf5ef;border-top:1px solid #c8d5cd}
      .attendance-matrix td[data-review="true"]{background:#fff4dc}
      .attendance-matrix td span{display:block;white-space:nowrap}
      .attendance-matrix tbody th span{display:block;margin-top:3px}
      .attendance-detail-tools{margin:12px 0;border:1px solid #c8d5cd;border-radius:10px;padding:10px}
      .attendance-detail-tools>summary{cursor:pointer;font-weight:800;min-height:32px}
      .attendance-toolbar input:not([type=checkbox]),.attendance-toolbar select{max-width:100%;font:inherit;padding:6px 10px;border:1px solid var(--app-border,#c8d5cd);border-radius:8px;background:#fff}
      .attendance-toolbar input[type=checkbox]{width:18px;min-height:18px;height:18px}
      .attendance-summary { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; margin:18px 0; }
      .attendance-summary article { padding:16px; border:1px solid var(--app-border); border-radius:14px; background:#fff; }
      .attendance-summary strong { display:block; margin-top:6px; font-size:28px; }
      .attendance-toolbar { display:flex; flex-wrap:wrap; gap:10px; align-items:end; margin:0 0 14px; padding:14px; border:1px solid var(--app-border); border-radius:12px; background:#fff; }
      .attendance-toolbar label { display:grid; gap:6px; margin:0; min-width:0; font-weight:750; }
      .attendance-toolbar .attendance-review-filter { display:flex; align-items:center; gap:8px; min-height:44px; }
      .attendance-review-filter input { margin:0; }
      .attendance-search-field { flex:1 1 200px; max-width:320px; }
      .attendance-filter-options { flex-basis:100%; min-width:0; }
      .attendance-filter-options summary { width:fit-content; padding:6px 0; color:var(--app-brand,#276247); cursor:pointer; font-weight:750; }
      .attendance-filter-grid { display:grid; gap:12px; grid-template-columns:repeat(auto-fit,minmax(min(100%,140px),1fr)); margin-top:8px; }
      .attendance-filter-note { grid-column:1/-1; }
      .attendance-evidence-help { flex:1 1 260px; margin:0; color:#60746a; font-size:13px; line-height:1.5; }
      .attendance-list { display:grid; gap:10px; }
      .attendance-row { display:grid; grid-template-columns:minmax(120px,1.15fr) 1fr 1fr minmax(150px,.9fr); gap:12px; align-items:center; padding:14px; border:1px solid var(--app-border); border-radius:14px; background:#fff; }
      .attendance-person { font-size:18px; font-weight:900; }
      .attendance-day-status { display:grid; gap:6px; margin-top:9px; font-size:13px; font-weight:700; }
      .attendance-day-status select { width:100%; min-height:38px; padding:6px 8px; border:1px solid #c8d5cd; border-radius:8px; background:#fff; font:inherit; }
      .attendance-day-status .button { width:100%; min-height:36px; padding:6px 9px; }
      .attendance-day-status-note { color:#60746a; font-size:12px; line-height:1.4; font-weight:600; }
      .attendance-cell { font-size:15px; line-height:1.45; }
      .attendance-cell strong { display:block; font-size:17px; }
      .attendance-evidence-line { display:block; margin-top:4px; color:#60746a; font-size:13px; }
      .attendance-review-reason { color:#854d0e; font-weight:700; word-break:keep-all; }
      .attendance-compare { font-size:14px; font-weight:800; line-height:1.45; }
      .attendance-compare[data-review="true"] { color:#9a5c09; }
      .attendance-review-actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:8px; }
      .attendance-unmatched { min-width:0; overflow-wrap:anywhere; margin:14px 0; padding:14px; border:1px solid #e2c68d; border-radius:14px; background:#fff8e9; }
      .attendance-unmatched-list { min-width:0; grid-template-columns:minmax(0,1fr); display:grid; gap:10px; margin-top:10px; }
      .attendance-unmatched-row { min-width:0; width:100%; box-sizing:border-box; display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
      .attendance-unmatched-row > * { min-width:0; max-width:100%; }
      .attendance-unmatched-row select { min-width:0; max-width:100%; flex:1 1 260px; min-height:38px; padding:6px 8px; }
      .attendance-confirmation { margin:14px 0; padding:16px; border:1px solid #aac7b4; border-radius:14px; background:#f5fbf6; }
      .attendance-confirmation[data-confirmed="true"] { border-color:#7da88c; background:#edf8ef; }
      .attendance-confirmation[data-blocked="true"] { border-color:#e2c68d; background:#fff8e9; }
      .attendance-confirmation h3 { margin:0; }
      .attendance-confirmation p { margin:8px 0; line-height:1.5; }
      .attendance-confirmation-actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; }
      .attendance-confirmation-blockers { display:grid; gap:8px; margin:12px 0 0; padding:0; list-style:none; }
      .attendance-confirmation-blockers li { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:9px 10px; border-radius:10px; background:#fff; }
      .attendance-confirmation-blockers [data-resolved="true"] { opacity:.72; }
      .attendance-ledger { margin:14px 0; padding:16px; border:1px solid #c8d5cd; border-radius:14px; background:#fff; }
      .attendance-ledger h3 { margin:0; }
      .attendance-ledger-controls { display:flex; flex-wrap:wrap; gap:10px; align-items:end; margin:12px 0; }
      .attendance-ledger-controls label { display:grid; gap:6px; font-weight:800; }
      .attendance-ledger-controls input[type="date"] { min-height:40px; padding:7px 10px; border:1px solid #ccc; border-radius:10px; font:inherit; }
      .attendance-ledger-controls label:last-of-type { display:flex; align-items:center; gap:7px; min-height:40px; font-weight:700; }
      .attendance-ledger-results { display:grid; gap:8px; margin-top:12px; }
      .attendance-ledger-row { padding:10px; border:1px solid var(--app-border); border-radius:10px; background:#fbfdfb; line-height:1.45; }
      .attendance-ledger-row[data-reopened="true"] { background:#fff8e9; border-color:#e2c68d; }
      .attendance-ledger-row strong { display:block; }
      .attendance-person-day { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:6px 12px; }
      .attendance-person-day .button { min-height:44px; padding-block:8px; }
      .attendance-ledger .attendance-detail-tools p { overflow-wrap:anywhere; }
      .attendance-holiday-work { margin:14px 0; padding:16px; border:1px solid #e2c68d; border-radius:14px; background:#fff8e9; }
      .attendance-holiday-work h3 { margin:0; }
      .attendance-holiday-work p { margin:8px 0 12px; line-height:1.5; }
      .attendance-holiday-work-list { display:grid; gap:8px; }
      .attendance-field-dialog { box-sizing:border-box; width:min(760px,calc(100vw - 24px)); max-height:calc(100dvh - 24px); padding:clamp(12px,3vw,18px); border:1px solid var(--app-border,#cfdcd4); border-radius:16px; color:var(--app-text,#1b3026); }
      .attendance-field-dialog::backdrop { background:rgba(15,23,42,.48); }
      .attendance-field-dialog h2 { margin:0 0 6px; }
      .attendance-field-dialog form,.attendance-field-settings { display:grid; gap:5px; }
      .attendance-field-settings { grid-template-columns:repeat(2,minmax(0,1fr)); }
      .attendance-field-mode { grid-column:1/-1; }
      .attendance-field-dialog fieldset { min-width:0; margin:0; padding:4px 10px 8px; border:1px solid var(--app-border,#cfdcd4); border-radius:10px; }
      .attendance-field-dialog legend { padding:0 4px; font-size:.92rem; font-weight:750; }
      .attendance-field-participants { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); column-gap:8px; max-height:clamp(176px,calc(100dvh - 514px),360px); overflow:auto; padding:4px; }
      .attendance-field-participants small { display:block; font-size:12px; line-height:1.3; }
      .attendance-field-participants label[hidden] { display:none !important }
      .attendance-field-participants label:has(:checked) { background:#e5f3ec; border-radius:6px; }
      .attendance-field-dialog .attendance-field-hint { font-size:13px; line-height:1.4; margin:0; }
      .app-authoring-dialog.attendance-field-dialog .app-authoring-inline :is(input[type=date],input[type=time],input[type=search],input[type=text],input:not([type]),select) {
        --authoring-field-height:38px; padding:5px 8px;
      }
      .app-authoring-dialog.attendance-field-dialog .app-authoring-inline .form-actions { position:sticky; bottom:0; background:white; margin:0; padding:4px 0; }
      .attendance-field-dialog .field-help:not(:empty) { margin:4px 0; font-size:13px; }
      .attendance-field-dialog .attendance-field-settings label { gap:2px; }
      .attendance-field-dialog .error { margin:0; color:#862f29; }
      .attendance-field-dialog .error:empty,.attendance-field-dialog .field-help:empty { position:absolute; clip-path:inset(50%); }
      .attendance-field-dialog .form-actions { justify-content:flex-end; }
      .attendance-field-dialog .form-actions .button { width:auto; }
      @media(min-width:520px){.attendance-field-participants{grid-template-columns:repeat(3,minmax(0,1fr))}}
      @media(min-width:700px){.attendance-field-participants{grid-template-columns:repeat(4,minmax(0,1fr))}}
      @media(max-width:480px){
        .attendance-field-settings .attendance-field-day,.attendance-field-settings .attendance-field-site{grid-column:1/-1}
        .attendance-field-participants{max-height:clamp(148px,calc(100dvh - 573px),300px)}
      }
      @media(max-width:360px){
        :is(#desktop-app-shell,.app-authoring-dialog) .app-authoring-inline .attendance-field-settings input[type="time"]:required { padding-inline:7px; font-size:.875rem; }
      }
      .attendance-holiday-work-row { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:10px 12px; border-radius:10px; background:#fff; }
      .attendance-holiday-work-row strong { display:block; }
      .attendance-holiday-work-row span { color:#60746a; font-size:13px; }
      .attendance-field-work-row { flex-wrap:wrap; padding:12px 14px; }
      .attendance-field-work-copy { display:grid; flex:1 1 220px; gap:4px; min-width:0; overflow-wrap:anywhere; }
      .attendance-field-work-row strong { font-size:18px; line-height:1.35; }
      .attendance-field-work-row span { font-size:15px; line-height:1.45; }
      .attendance-field-work-row .attendance-field-work-times { color:var(--app-text,#173d30); font-weight:700; }
      .attendance-field-work-row .attendance-field-work-state { min-height:32px; display:inline-flex; align-items:center; padding:2px 10px; color:#21583e; background:#eaf2ec; border-radius:8px; font-weight:750; }
      .attendance-field-work-row .attendance-field-work-state[data-waiting] { color:#654717; background:#fbf1da; }
      .attendance-field-work-row .attendance-field-work-select { display:inline-flex; align-items:center; gap:8px; min-height:44px; padding:4px 10px; margin:0; border-radius:8px; background:#eaf2ec; font-size:16px; font-weight:750; cursor:pointer; }
      .attendance-field-work-select input[type="checkbox"] { width:20px; height:20px; min-width:20px; min-height:20px; margin:0; padding:0; accent-color:#276247; }
      .attendance-field-work-select:has(input:focus-visible) { outline:2px solid #276247; outline-offset:3px; }
      .attendance-field-work-help, .attendance-field-work-message { margin:8px 0 12px; font-size:15px; line-height:1.5; }
      .attendance-field-work-message:empty { margin:0; }
      .attendance-field-work-submit { display:flex; flex-wrap:wrap; align-items:center; gap:8px 12px; margin-bottom:10px; }

      .attendance-sync-required { margin:14px 0; padding:14px; border:1px solid #e2c68d; border-radius:14px; background:#fff8e9; line-height:1.5; }
      .attendance-sync-required h3,.attendance-sync-required p { margin:0; }
      .attendance-sync-required p { margin-top:7px; }
      @media(max-width:900px){.attendance-row{grid-template-columns:1fr 1fr}.attendance-person{grid-column:1/-1}}
      @media(max-width:480px){
        .attendance-search-field{max-width:none;flex-basis:100%}
        .attendance-period-toolbar{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
        .attendance-period-toolbar label{grid-column:1/-1}
        .attendance-period-toolbar .button{align-self:stretch;padding-inline:8px}
      }
      @media(max-width:720px){.attendance-summary{grid-template-columns:repeat(2,1fr)}.attendance-row{grid-template-columns:1fr}.attendance-cell,.attendance-compare{padding-top:8px;border-top:1px solid #eee}}
    `;
    document.head.append(style);
  }

  function closeSidebar() {
    document.getElementById('desktop-app-shell')?.classList.remove('sidebar-open');
    document.getElementById('sidebar-toggle')?.setAttribute('aria-expanded', 'false');
  }

  function attendanceContext(source) {
    const version = requestVersion;
    const client = app();
    return () => source.isConnected && version === requestVersion && client === app() && !main()?.hidden;
  }

  function bindDayAction(button, run, failure, progress) {
    button.addEventListener('click', async () => {
      if (!button.isConnected || button.disabled) return;
      const current = attendanceContext(button);
      const label = button.textContent;
      const row = button.closest('.attendance-row');
      const controls = row ? row.querySelectorAll('button:enabled, select:enabled') : [button];
      controls.forEach(control => { control.disabled = true; });
      button.textContent = progress || label + ' 중…';
      button.setAttribute('aria-busy', 'true');
      try {
        const refresh = await run(current);
        if (refresh && current()) await openAttendance(currentWorkDate);
      } catch {
        if (current()) window.alert(failure);
      } finally {
        controls.forEach(control => { control.disabled = false; });
        button.textContent = label;
        button.removeAttribute('aria-busy');
      }
    });
  }

  async function review(eventId, approve) {
    if (!can('attendance.exception_review')) return;
    const result = await app().rpc('review_attendance_exception', { p_event_id: eventId, p_approve: approve });
    if (!result?.ok) throw new Error(result?.code || 'REVIEW_FAILED');
    return true;
  }

  function reviewButtons(record) {
    if (!can('attendance.exception_review') || !record || record.status !== 'exception_pending') return null;
    const wrap = el('div', null, 'attendance-review-actions');
    const approve = el('button', '승인', 'button'); approve.type = 'button';
    const reject = el('button', '반려', 'button button-quiet'); reject.type = 'button';
    bindDayAction(approve, () => review(record.id, true), '출근부 확인을 처리하지 못했습니다.');
    bindDayAction(reject, () => review(record.id, false), '출근부 확인을 처리하지 못했습니다.');
    wrap.append(approve, reject);
    return wrap;
  }

  function cell(label, record, fingerprintValue) {
    const box = el('div', null, 'attendance-cell');
    box.append(
      el('span', label, 'eyebrow'),
      el('strong', `${time(record?.event_at || record?.requested_at)} · ${statusText(record)}`)
    );
    if (fingerprintValue) box.append(el('span', `과거 외부 기록 ${time(fingerprintValue)}`, 'attendance-evidence-line'));
    const reason = exceptionReason(record);
    if (reason) {
      const pending = record.status === 'exception_pending';
      box.append(el('span', pending ? `${reason} · 관리자 승인 필요` : reason,
        pending ? 'attendance-evidence-line attendance-review-reason' : 'attendance-evidence-line'));
    }
    const actions = reviewButtons(record);
    if (actions) box.append(actions);
    return box;
  }

  async function saveDayStatus(row, workDate, select, confirmed, current) {
    if (!can('attendance.correct')) return;
    if (confirmed) {
      window.alert('확정된 날짜는 먼저 “확정 재개방”을 한 뒤 근태 상태를 바꿀 수 있습니다.');
      return;
    }
    const nextStatus = select.value;
    const currentStatus = dayStatusCode(row);
    if (nextStatus === currentStatus) {
      window.alert('현재와 같은 근태 상태입니다.');
      return;
    }
    const reason = window.prompt(
      `${row.display_name || '직원'} · ${dayStatusLabel(currentStatus)} → ${dayStatusLabel(nextStatus)}\n변경 사유를 5자 이상 입력하세요.`
    );
    if (!reason || reason.trim().length < 5) {
      window.alert('근태 상태 변경 사유를 5자 이상 입력해야 합니다.');
      select.value = currentStatus;
      return;
    }
    try {
      const result = await app().rpc('set_attendance_day_status', {
        p_employee_uuid: row.employee_uuid,
        p_work_date: workDate,
        p_attendance_status: nextStatus,
        p_reason: reason.trim(),
        p_note: null,
      });
      if (!current()) return;
      if (!result?.ok) {
        if (result?.code === 'LEAVE_SOURCE_MANAGED') {
          window.alert('승인된 연차에 연결된 근태입니다. 연차 관리에서 확인해주세요.');
        } else if (result?.code === 'DAY_CONFIRMED_REOPEN_REQUIRED') {
          window.alert('확정된 날짜입니다. 먼저 “확정 재개방”을 한 뒤 다시 변경하세요.');
        } else {
          window.alert(`근태 상태를 저장하지 못했습니다. ${result?.code || ''}`);
        }
        select.value = currentStatus;
        return;
      }
      return true;
    } catch (error) {
      if (current()) select.value = currentStatus;
      throw error;
    }
  }

  function dayStatusControl(row, workDate, confirmed) {
    const wrap = el('div', null, 'attendance-day-status app-authoring-inline');
    const current = dayStatusCode(row);
    const select = document.createElement('select');
    select.setAttribute('aria-label', `${row.display_name || '직원'} 근태 상태`);
    [
      ['work', '정상 근무'],
      ['paid_leave', '유급휴가·월차'],
      ['unpaid_absence', '무급 결근'],
      ['paid_holiday', '유급공휴일'],
    ].forEach(([value, label]) => select.append(new Option(label, value, false, value === current)));

    if (!['work', 'paid_leave', 'unpaid_absence', 'paid_holiday'].includes(current)) {
      select.append(new Option(dayStatusLabel(current), current, true, true));
    }

    const button = el('button', '상태 저장', 'button button-quiet');
    button.type = 'button';
    const leaveManaged = Boolean(row?.attendance_status?.leave_request_id);
    const editable = can('attendance.correct') && !confirmed && !leaveManaged;
    select.disabled = !editable;
    button.disabled = !editable;
    bindDayAction(button, isCurrent => saveDayStatus(row, workDate, select, confirmed, isCurrent),
      '근태 상태를 저장하지 못했습니다.', '저장 중…');
    wrap.append(select);
    if (can('attendance.correct')) wrap.append(button);

    const portion=row?.attendance_status?.leave_portion;
    const leaveLabel=({full:'연차(승인)',first_half:'앞 반차(승인)',second_half:'뒤 반차(승인)'})[portion];
    if(leaveLabel&&select.selectedOptions[0])select.selectedOptions[0].textContent=leaveLabel;
    const sourceNote = leaveLabel ? `${leaveLabel} · 취소·수정은 연차 관리에서 처리` : row?.attendance_status?.note;
    wrap.append(el(
      'span',
      confirmed
        ? `${dayStatusLabel(current)} · 확정 재개방 후 변경 가능`
        : sourceNote
          ? `${dayStatusLabel(current)} · ${sourceNote}`
          : dayStatusLabel(current),
      'attendance-day-status-note'
    ));
    return wrap;
  }

  function summaryCard(label, value) {
    const card = el('article');
    card.append(el('span', label), el('strong', String(value)));
    return card;
  }

  function minuteDelta(left, right) {
    if (!left || !right) return null;
    const a = new Date(left).getTime();
    const b = new Date(right).getTime();
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    return Math.round(Math.abs(a - b) / 60000);
  }

  function compareEvidence(row, evidenceRows, fingerprintImported) {
    const status = dayStatusCode(row);
    if (status !== 'work') return { label: dayStatusLabel(status), needsReview: status === 'review_required' };
    const evidence = Array.isArray(evidenceRows) ? evidenceRows : [];
    if (!fingerprintImported) return { label: '앱 근태 기준', needsReview: false };
    if (evidence.length > 1) return { label: `과거 외부 기록 중복 ${evidence.length}건 · 확인`, needsReview: true };
    const fingerprint = evidence[0] || null;
    const appIn = row.clock_in?.event_at || null;
    const appOut = row.clock_out?.event_at || null;
    const fpIn = fingerprint?.clock_in_at || null;
    const fpOut = fingerprint?.clock_out_at || null;
    const appAny = Boolean(appIn || appOut);
    const fpAny = Boolean(fpIn || fpOut);

    if (!appAny && !fpAny) return { label: '양쪽 기록 없음 · 확인', needsReview: true };
    if (!appAny && fpAny) return { label: '과거 외부 기록만 있음 · 확인', needsReview: true };
    if (appAny && !fpAny) return { label: '앱만 있음 · 확인', needsReview: true };

    const deltas = [minuteDelta(appIn, fpIn), minuteDelta(appOut, fpOut)]
      .filter(value => value !== null);
    const missingPair = Boolean(appIn) !== Boolean(fpIn) || Boolean(appOut) !== Boolean(fpOut);
    if (!deltas.length || missingPair) return { label: '출퇴근 일부가 다름 · 확인', needsReview: true };

    const maxDelta = Math.max(...deltas);
    if (maxDelta <= ALIGNMENT_TOLERANCE_MINUTES) {
      return { label: `앱·과거 외부 기록 대체로 일치 (최대 ${maxDelta}분)`, needsReview: false };
    }
    return { label: `앱·과거 외부 기록 시간차 ${maxDelta}분 · 확인`, needsReview: true };
  }

  function makeToolbar(workDate) {
    const toolbar = el('section', null, 'attendance-toolbar');
    const dateLabel = el('label', '확인 날짜');
    const dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.value = workDate;
    dateInput.addEventListener('change', () => {
      if (dateInput.value) void openAttendance(dateInput.value);
    });
    dateLabel.append(dateInput);
    toolbar.append(dateLabel);

    return toolbar;
  }

  let identitySaving = false;
  const employeeIdentityLabel = employee => [employee.display_name || '직원', employee.employee_id || '사번 미등록',
    employee.department_name || '부서 미확인', employee.team_name || '팀 미확인', employee.position_name || '직책 미확인'].join(' · ');
  const mappingError = code => ({
    FORBIDDEN: '직원 연결 권한이 없습니다.',
    SOURCE_IDENTITY_CONFLICT: '같은 번호의 이름 또는 근태 시각이 충돌합니다. 원본을 확인한 뒤 연결을 중지해 주세요.',
    IDENTITY_MAPPING_CHANGED: '기존 연결이 변경되었습니다. 새로 조회한 뒤 다시 확인해 주세요.',
    REPLACEMENT_CONFIRMATION_REQUIRED: '기존 직원 연결 교체를 별도로 확인해야 합니다.',
    CANDIDATE_CHANGED: '일치 후보가 바뀌었습니다. 새로 조회한 뒤 확인해 주세요.',
    INVALID_ATTENDANCE_EMPLOYEE: '재직기간 또는 근태 대상 조건을 확인해 주세요.',
  }[code] || '직원 연결을 저장하지 못했습니다. 새로 조회해 결과를 확인해 주세요.');

  async function saveIdentity(item, employeeUuid, workDate, automatic = false, replace = false) {
    return app().rpc('save_attendance_source_identity_mapping', {
      p_source_system: item.source_system || EVIDENCE_SOURCE,
      p_source_employee_key: item.source_employee_key,
      p_employee_uuid: employeeUuid,
      p_reason: automatic ? '운영팀장 이름 정확 일치 후보 확인 후 일괄 연결' : '운영팀장 과거 외부 근태 직원 연결 확인',
      p_work_date: workDate,
      p_expected_employee_uuid: item.identity?.mapping_employee_uuid || null,
      p_confirm_replace: replace,
      p_auto_candidate: automatic,
    });
  }

  async function connectIdentities(items, workDate, automatic, panel) {
    if (identitySaving || !can('attendance.evidence_import')) return;
    const current = attendanceContext(panel);
    identitySaving = true;
    const controls = [...panel.querySelectorAll('button,select')];
    controls.forEach(control => { control.disabled = true; });
    let saved = 0, failure = '';
    try {
      for (const {item, employeeUuid, replace} of items) {
        const result = await saveIdentity(item, employeeUuid, workDate, automatic, replace);
        if (!result?.ok) { failure = mappingError(result?.code); break; }
        saved += 1;
      }
    } catch { failure = '통신 오류로 연결 결과가 불확실합니다. 새로 조회하여 확인해 주세요.'; }
    finally { identitySaving = false; controls.forEach(control => { control.disabled = false; }); }
    if (!current()) return;
    window.alert('직원 연결 ' + saved + '명 완료 · 중지/미처리 ' + (items.length - saved) + '명' + (failure ? '\n' + failure : ''));
    if (saved > 0 || !failure) await openAttendance(workDate);
  }

  function unmatchedPanel(unmatched, rows, workDate, evidenceData = {}) {
    evidenceData ||= {};
    const evidenceRows = evidenceData.rows || unmatched;
    if (!evidenceRows.length) return null;
    const panel = el('section', null, 'attendance-unmatched');
    panel.append(el('strong', '미연결 과거 외부 기록 ' + unmatched.length + '건 (현재 상태)'),
      el('p', '저장된 과거 기록의 사번이나 사용자번호를 태장 직원과 연결할 수 있습니다.'));
    const batches = evidenceData.batches || [];
    panel.append(el('p', '원본 ' + (evidenceData.raw_row_count ?? evidenceRows.length) + '행 · 비교 근거 ' + evidenceRows.length + '건 · 원본 배치 ' + batches.length + '개. 동일 직원·날짜·시각의 원본은 함께 보존합니다.'));
    const provenance = el('details'); provenance.append(el('summary', '원본 배치와 수집 당시 수치'));
    batches.forEach(batch => provenance.append(el('p', (batch.source_file_name || '파일') + ' · 수집 당시 전체 ' + batch.import_row_count + '행 / 미매칭 ' + batch.import_unmatched_count + '행 · 해시 ' + batch.source_fingerprint)));
    panel.append(provenance);
    // One action per device identity, even if multiple raw rows/batches exist.
    const identities = [...new Map(evidenceRows.map(item => [JSON.stringify([item.source_system,item.source_employee_key || item.id]), item])).values()];
    const safe = identities.filter(item => !item.employee_uuid && item.source_employee_key && item.identity?.candidate_employee_uuid
      && !item.identity.name_reused && !item.identity.time_conflict && !item.identity.mapping_employee_uuid);
    panel.append(el('p', '안전한 이름 일치 후보 ' + safe.length + '명'));
    if (can('attendance.evidence_import') && safe.length) {
      const preview = el('details'); preview.open = true;
      preview.append(el('summary', '일괄 연결 전 직원번호·이름·대상 직원 확인'));
      safe.forEach(item => {
        const candidate = item.identity.candidates.find(employee => employee.employee_uuid === item.identity.candidate_employee_uuid);
        preview.append(el('p', item.source_employee_key + ' · ' + item.source_display_name + ' → ' + employeeIdentityLabel(candidate)));
      });
      const bulk = el('button', '일치 직원 일괄 연결', 'button button-quiet'); bulk.type = 'button';
      bulk.addEventListener('click', () => {
        const lines = safe.map(item => item.source_employee_key + ' · ' + item.source_display_name + ' → ' + employeeIdentityLabel(item.identity.candidates.find(e => e.employee_uuid === item.identity.candidate_employee_uuid)));
        if (!window.confirm('다음 ' + safe.length + '명을 연결합니다. 저장된 과거 자료에도 적용됩니다.\n\n' + lines.join('\n'))) return;
        void connectIdentities(safe.map(item => ({item,employeeUuid:item.identity.candidate_employee_uuid,replace:false})),workDate,true,panel);
      });
      preview.append(bulk); panel.append(preview);
    }
    const list = el('div', null, 'attendance-unmatched-list');
    identities.forEach(item => {
      const context = item.identity;
      const line = el('div', null, 'attendance-unmatched-row');
      line.append(el('span', (item.source_display_name || '이름 없음') + ' · ' + (item.source_employee_key || '외부번호 없음') + ' · 출근 ' + time(item.clock_in_at) + ' / 퇴근 ' + time(item.clock_out_at)));
      if (!context) { line.append(el('span', '직원 명단을 불러오지 못했습니다.')); list.append(line); return; }
      if (context.name_reused || context.time_conflict) {
        line.append(el('strong', context.name_reused ? '연결 중지: 같은 외부 사용자번호의 과거 이름이 다릅니다.' : '연결 중지: 같은 날짜의 출퇴근 시각이 충돌합니다. 자동 확정 불가.'));
        list.append(line); return;
      }
      const currentEmployee = context.employees.find(employee => employee.employee_uuid === item.employee_uuid);
      const currentLabel = currentEmployee ? employeeIdentityLabel(currentEmployee) : ('직원정보 미확인 · ' + item.employee_uuid);
      line.append(el('span', item.employee_uuid ? ('현재 연결: ' + currentLabel) : context.candidates.length > 1 ? '동명이인: 사번·부서·팀·직책을 비교하여 직접 선택해 주세요.' : context.candidates.length === 0 ? '이름 일치 후보 없음 · 재직기간과 등록 정보를 확인해 주세요.' : '이름 정확 일치 후보'));
      if (can('attendance.evidence_import') && item.source_employee_key) {
        const select = document.createElement('select'); select.setAttribute('aria-label', (item.source_display_name || item.source_employee_key) + ' 연결할 직원');
        select.append(new Option('연결할 직원 선택', ''));
        context.employees.forEach(employee => select.append(new Option(employeeIdentityLabel(employee),employee.employee_uuid)));
        const button = el('button', item.employee_uuid ? '직원 연결 변경' : '직원 연결', 'button button-quiet'); button.type = 'button';
        button.addEventListener('click', () => {
          if (!select.value || identitySaving) return;
          const employee = context.employees.find(e => e.employee_uuid === select.value);
          if (!employee || !window.confirm(item.source_employee_key + ' · ' + (item.source_display_name || '') + ' → ' + employeeIdentityLabel(employee) + '\n저장된 과거 자료에도 적용됩니다. 연결하시겠습니까?')) return;
          const replace = Boolean(item.employee_uuid && item.employee_uuid !== select.value);
          if (replace && !window.confirm('기존 직원 연결(' + currentLabel + ')을 다른 직원으로 변경합니다. 과거 근거의 연결도 바뀝니다. 명시적으로 교체하시겠습니까?')) return;
          void connectIdentities([{item,employeeUuid:select.value,replace}],workDate,false,panel);
        });
        line.append(select, button);
      }
      list.append(line);
    });
    const manual = el('details'); manual.append(el('summary', '미매칭 수동 연결·기존 연결 확인/변경'),list); panel.append(manual);
    return panel;
  }

  function confirmationBlockerLabel(blocker) {
    const labels = {
      missing_clock_in: '출근 시간이 없습니다',
      missing_clock_out: '퇴근 시간이 없습니다',
      pending_gps_exception: 'GPS 예외가 아직 처리되지 않았습니다',
      fingerprint_import_missing: '이 날짜의 과거 외부 기록을 확인해주세요',
      fingerprint_missing: '과거 외부 기록이 없습니다',
      fingerprint_ambiguous: '같은 직원의 과거 외부 기록이 여러 건입니다',
      fingerprint_clock_in_missing: '과거 외부 기록의 출근 시간이 없습니다',
      fingerprint_clock_out_missing: '과거 외부 기록의 퇴근 시간이 없습니다',
      clock_in_mismatch: '앱 기록과 과거 외부 기록의 출근 시간 차이가 5분을 넘습니다',
      clock_out_mismatch: '앱 기록과 과거 외부 기록의 퇴근 시간 차이가 5분을 넘습니다',
      external_identity_unmatched: '직원과 연결되지 않은 과거 외부 기록이 있습니다',
      attendance_status_review_required: '근태 상태를 확인해야 합니다',
    };
    const owner = blocker?.display_name ? `${blocker.display_name} · ` : '';
    return `${owner}${labels[blocker?.type] || '확정 전 확인이 필요한 근태 예외'}`;
  }

  function isMissingTimeBlocker(blocker) {
    return blocker?.type === 'missing_clock_in' || blocker?.type === 'missing_clock_out';
  }

  async function fillMissingTimeBlocker(workDate, blocker) {
    if (!can('attendance.correct') || !blocker?.employee_uuid || !isMissingTimeBlocker(blocker)) return;
    const api = window.TaejangAttendanceIntegrity?.addMissingTime;
    if (typeof api !== 'function') {
      window.alert('누락 시간 입력 화면을 준비하지 못했습니다. 근태 보정 메뉴에서 입력해주세요.');
      return;
    }
    const saved = await api({
      employeeUuid: blocker.employee_uuid,
      workDate,
      eventType: blocker.type === 'missing_clock_in' ? 'clock_in' : 'clock_out'
    });
    return saved;
  }

  async function resolveConfirmationBlocker(workDate, blocker) {
    if (!can('attendance.confirm')) return;
    if (isMissingTimeBlocker(blocker)) {
      window.alert('출근·퇴근 누락은 확인 사유만으로 해소할 수 없습니다. 실제 시간을 입력해주세요.');
      return;
    }
    const reason = window.prompt(`${confirmationBlockerLabel(blocker)}\n확정 전 해소 또는 확인 사유를 5자 이상 입력하세요.`);
    if (!reason || reason.trim().length < 5) {
      window.alert('확정 전 예외를 해소할 때는 사유를 5자 이상 입력해야 합니다.');
      return;
    }
    const result = await app().rpc('resolve_attendance_confirmation_exception', {
      p_work_date: workDate,
      p_exception_key: blocker.key,
      p_reason: reason.trim(),
    });
    if (!result?.ok) throw new Error(result?.code || 'EXCEPTION_RESOLVE_FAILED');
    return true;
  }

  async function confirmAttendanceDay(workDate, current) {
    if (!can('attendance.confirm')) return;
    if (!window.confirm('이 날짜의 출근부를 확정할까요? 나중에 수정하려면 확정을 풀고 사유를 남겨야 합니다.')) return;
    const result = await app().rpc('confirm_attendance_day', { p_work_date: workDate });
    if (!current()) return;
    if (!result?.ok) {
      if (result?.code === 'CONFIRMATION_BLOCKED') {
        window.alert(`확정 전에 해결할 항목이 ${result.unresolved_count || 0}건 있습니다.`);
        return true;
      }
      throw new Error(result?.code || 'CONFIRMATION_FAILED');
    }
    window.alert(`출근부를 ${result.revision_no}차 확정했습니다.`);
    return true;
  }

  async function reopenAttendanceDay(workDate, current) {
    if (!can('attendance.confirm')) return;
    const reason = window.prompt('확정을 푸는 사유를 5자 이상 입력하세요.');
    if (!reason || reason.trim().length < 5) {
      window.alert('사유를 5자 이상 입력하세요.');
      return;
    }
    const result = await app().rpc('reopen_attendance_confirmation', {
      p_work_date: workDate,
      p_reason: reason.trim(),
    });
    if (!current()) return;
    if (!result?.ok) throw new Error(result?.code || 'REOPEN_FAILED');
    window.alert(`${result.revision_no}차 확정을 풀었습니다. 수정한 뒤 다시 확정하세요.`);
    return true;
  }

  function confirmationPanel(status, workDate, rows) {
    const panel = el('section', null, 'attendance-confirmation');
    const confirmed = Boolean(status?.is_confirmed);
    const order = new Map(rows.map((row, index) => [row.employee_uuid, index]));
    const blockers = (Array.isArray(status?.blockers) ? status.blockers : []).slice().sort(
      (a, b) => (order.get(a.employee_uuid) ?? rows.length) - (order.get(b.employee_uuid) ?? rows.length)
    );
    const pending = blockers.filter(item => !item?.resolved);
    panel.dataset.confirmed = String(confirmed);
    panel.dataset.blocked = String(!confirmed && pending.length > 0);
    const revision = status?.latest_revision;
    panel.append(
      el('h3', confirmed ? `일일 근태 확정 · ${revision?.revision_no || '-'}차` : '일일 근태 확정'),
      el('p', confirmed
        ? `확정 시각: ${revision?.confirmed_at ? new Date(revision.confirmed_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '-'}`
        : pending.length
          ? `확정 전 확인할 항목이 ${pending.length}건 있습니다.`
          : '이 날짜의 출근부를 확정할 수 있습니다.'),
    );
    if (confirmed) panel.append(folded('확정본 검증 정보', el('p', '확정본 식별값 ' + (revision?.snapshot_fingerprint || '-'))));
    if (blockers.length) {
      const list = el('ul', null, 'attendance-confirmation-blockers');
      blockers.forEach(blocker => {
        const item = el('li');
        item.dataset.resolved = String(Boolean(blocker?.resolved));
        item.append(el('span', blocker.resolved ? `해소됨 · ${confirmationBlockerLabel(blocker)}` : confirmationBlockerLabel(blocker)));
        if (!confirmed && !blocker.resolved && can('attendance.confirm')) {
          const missingTime = isMissingTimeBlocker(blocker);
          const button = el('button', missingTime ? '누락 시간 입력' : '확인 사유 기록', 'button button-quiet');
          button.type = 'button';
          const run = missingTime ? fillMissingTimeBlocker : resolveConfirmationBlocker;
          bindDayAction(button, () => run(workDate, blocker),
            missingTime ? '누락 시간을 입력하지 못했습니다.' : '확정 예외를 기록하지 못했습니다.');
          item.append(button);
        }
        list.append(item);
      });
      panel.append(folded('확정 전 확인 항목 ' + pending.length + '건', list));
    }
    if (can('attendance.confirm')) {
      const actions = el('div', null, 'attendance-confirmation-actions');
      if (confirmed) {
        const reopen = el('button', '확정 풀기', 'button button-quiet');
        reopen.type = 'button';
        bindDayAction(reopen, current => reopenAttendanceDay(workDate, current), '확정을 풀지 못했습니다.', '확정 해제 중…');
        actions.append(reopen);
      } else {
        const confirm = el('button', '하루 전체 확정', 'button');
        confirm.type = 'button';
        confirm.disabled = pending.length > 0;
        bindDayAction(confirm, current => confirmAttendanceDay(workDate, current), '일일 출근부를 확정하지 못했습니다.');
        actions.append(confirm);
      }
      panel.append(actions);
    }
    return panel;
  }

  function monthStart(workDate) {
    return /^\d{4}-\d{2}-\d{2}$/.test(workDate || '') ? `${workDate.slice(0, 7)}-01` : '';
  }

  function confirmedLedgerPanel(workDate) {
    const panel = el('section', null, 'attendance-ledger');
    const startLabel = el('label', '시작일');
    const start = document.createElement('input');
    start.type = 'date'; start.value = monthStart(workDate);
    startLabel.append(start);
    const endLabel = el('label', '종료일');
    const end = document.createElement('input');
    end.type = 'date'; end.value = workDate || '';
    endLabel.append(end);
    const historyLabel = el('label');
    const history = document.createElement('input');
    history.type = 'checkbox';
    historyLabel.append(history, document.createTextNode('이전 확정본 포함'));
    const results = el('div', null, 'attendance-ledger-results');
    const query = el('button', '확정 이력 조회', 'button button-quiet');
    query.type = 'button';
    query.addEventListener('click', async () => {
      if (!start.value || !end.value || start.value > end.value) {
        window.alert('시작일과 종료일을 올바르게 입력하세요.');
        return;
      }
      query.disabled = true;
      results.replaceChildren(el('p', '확정 이력을 불러오는 중입니다.', 'message'));
      try {
        const result = await app().rpc('get_confirmed_attendance_period', {
          p_period_start: start.value,
          p_period_end: end.value,
          p_employee_uuid: null,
          p_include_reopened: history.checked,
        });
        const rows = Array.isArray(result?.rows) ? result.rows : [];
        const summary = el('p', `확정 ${result?.active_confirmed_day_count || 0}일 · 직원 ${result?.employee_count || 0}명 · 확정본 ${result?.revision_count || 0}건`);
        const list = el('div', null, 'attendance-ledger-results');
        if (!rows.length) list.append(el('p', '선택한 기간에는 확정된 근태가 없습니다.', 'empty'));
        rows.forEach(row => {
          const line = el('article', null, 'attendance-ledger-row');
          line.dataset.reopened = String(Boolean(row?.is_reopened));
          const ledgerStatus = row?.record_snapshot?.attendance_status || 'work';
          line.append(
            el('strong', `${row?.work_date || '-'} · ${row?.display_name_at_confirmation || '직원'} · ${row?.revision_no || '-'}차`),
            el('span', `${dayStatusLabel(ledgerStatus)} · 출근 ${time(row?.clock_in_at)} / 퇴근 ${time(row?.clock_out_at)}`),
            el('span', row?.is_reopened ? `확정 풀림 · ${row?.reopen_reason || '사유 기록됨'}` : '현재 확정본', 'attendance-evidence-line'),
            folded('검증 정보', el('p', `기록 ${row?.record_fingerprint || '-'} · 확정본 ${row?.revision_snapshot_fingerprint || '-'}`))
          );
          list.append(line);
        });
        results.replaceChildren(summary, list, folded('기간 검증 정보', el('p', '기간 식별값 ' + (result?.period_fingerprint || '-'))));
      } catch {
        results.replaceChildren(el('p', '확정 근태 대장을 불러오지 못했습니다.', 'message error'));
      } finally {
        query.disabled = false;
      }
    });
    const controls = el('div', null, 'attendance-ledger-controls');
    controls.append(startLabel, endLabel, historyLabel, query);
    panel.append(
      el('h3', '일일 확정 이력'),
      controls,
      results
    );
    return panel;
  }

  async function toggleHolidayWork(row, workDate, enabled, current) {
    if (!can('attendance.correct')) return;
    const action = enabled ? '휴일근무 지정' : '휴일근무 지정 해제';
    const reason = window.prompt(action + ' 사유를 입력하세요.');
    if (!reason || reason.trim().length < 2) {
      window.alert('사유를 2자 이상 입력해주세요.');
      return;
    }
    const result = await app().rpc('set_attendance_holiday_work_assignment', {
      p_employee_uuid: row.employee_uuid,
      p_work_date: workDate,
      p_enabled: enabled,
      p_reason: reason.trim()
    });
    if (!current()) return;
    if (!result?.ok) {
      window.alert('휴일근무 지정을 처리하지 못했습니다. ' + (result?.code || ''));
      return;
    }
    return true;
  }

  function holidayWorkPanel(dayStatus, assignmentData, rows, workDate) {
    if (dayStatus?.is_workday !== false) return null;
    const panel = el('section', null, 'attendance-holiday-work');
    panel.append(
      el('h3', '휴일근무 지정'),
      el('p', (dayStatus?.reason || '휴일') + '입니다. 기본적으로 출근은 막혀 있으며, 여기에서 지정한 직원만 앱에서 출퇴근할 수 있습니다.')
    );

    const assigned = new Set(
      (Array.isArray(assignmentData?.rows) ? assignmentData.rows : [])
        .map(item => String(item.employee_uuid || ''))
        .filter(Boolean)
    );
    const list = el('div', null, 'attendance-holiday-work-list');

    rows.forEach(row => {
      const isAssigned = assigned.has(String(row.employee_uuid));
      const line = el('div', null, 'attendance-holiday-work-row');
      const copy = el('div');
      copy.append(
        el('strong', row.display_name || '직원'),
        el('span', (row.employee_id || '') + (isAssigned ? ' · 휴일근무 지정됨' : ' · 기본 휴일'))
      );
      line.append(copy);
      if (can('attendance.correct')) {
        const action = el('button', isAssigned ? '지정 해제' : '휴일근무 지정', 'button button-quiet');
        action.type = 'button';
        bindDayAction(action, current => toggleHolidayWork(row, workDate, !isAssigned, current),
          '휴일근무 지정을 처리하지 못했습니다.');
        line.append(action);
      }
      list.append(line);
    });

    if (!rows.length) list.append(el('p', '휴일근무를 지정할 근태 대상 직원이 없습니다.', 'empty'));
    panel.append(list);
    return panel;
  }

  function fieldWorkRegistration(workDate, today, rows) {
    const dialog = el('dialog', null, 'attendance-field-dialog app-authoring-dialog');
    const title = el('h2', '현장근무 등록');
    title.id = 'attendance-field-dialog-title';
    dialog.setAttribute('aria-labelledby', title.id);
    const form = el('form', null, 'app-authoring-inline');
    const settings = el('div', null, 'attendance-field-settings');
    const field = (label, control, className) => {
      const wrapper = el('label', label, className);
      wrapper.append(control);
      return wrapper;
    };
    const date = el('input');
    date.type = 'date'; date.required = true; date.min = today; date.autofocus = true;
    date.defaultValue = workDate >= today ? workDate : today;
    const site = el('input'); site.required = true; site.maxLength = 100;
    const start = el('input'); start.type = 'time'; start.required = true; start.defaultValue = '09:00';
    const end = el('input'); end.type = 'time'; end.required = true; end.defaultValue = '12:00';
    const mode = el('select');
    mode.append(new Option('평소 근무지 출근 → 현장 퇴근', 'out'), new Option('현장 출근 → 현장 퇴근', 'both'));
    site.placeholder = '예: 환경정비';
    const hint = el('p', '', 'attendance-field-hint');
    function explain() {
      const rule = mode.value === 'out' ? '출근은 평소대로, 퇴근은 본사·현장 어디서나' : '출근과 퇴근 모두 위치 제한 없이';
      hint.textContent = '선택한 직원만 당일 ' + rule + ' 가능합니다. 퇴근은 종료 1시간 전부터 1시간 후까지입니다.';
    }
    mode.addEventListener('change', explain);
    settings.append(
      field('근무일', date, 'attendance-field-day'),
      field('현장명', site, 'attendance-field-site'),
      field('시작 시각', start),
      field('종료 시각', end),
      field('기록 방식', mode, 'attendance-field-mode')
    );

    const selection = el('fieldset');
    const participants = el('div', null, 'attendance-field-participants');
    const rosterMessage = el('p', '', 'field-help');
    rosterMessage.setAttribute('role', 'status');
    const retry = el('button', '직원 다시 조회', 'button button-quiet');
    retry.type = 'button';
    const legend = el('legend', '참여 직원');
    legend.setAttribute('aria-live','polite');
    const search = el('input', null, 'attendance-field-find');
    search.type = 'search';
    search.placeholder = '이름 · 사번 · 오전반 / 오후반 검색';
    search.setAttribute('aria-label','참여 직원 검색');
    search.addEventListener('keydown', event => { if (event.key === 'Enter') event.preventDefault(); });
    selection.append(legend, search, rosterMessage, participants, retry);
    const formMessage = el('p', '', 'error');
    formMessage.setAttribute('role', 'status');
    const save = el('button', '현장근무 저장', 'button'); save.type = 'submit';
    const cancel = el('button', '취소', 'button button-quiet'); cancel.type = 'button';
    const actions = el('div', null, 'form-actions');
    actions.append(cancel, save);
    form.append(settings, hint, selection, formMessage, actions);
    dialog.append(title, form);

    let rosterRequest = 0;
    let rosterDate = null;
    let saving = false;
    const selectedEmployees = () => Array.from(
      participants.querySelectorAll('input:checked'), input => input.value
    );

    function updateSelection() {
      const query = search.value.trim().toLowerCase();
      const checked = selectedEmployees();
      legend.textContent = '참여 직원 · ' + checked.length + '명 선택';
      let visible = 0;
      const conflicts = [];
      for (const label of participants.children) {
        label.hidden = !label.textContent.toLowerCase().includes(query);
        if (!label.hidden) visible++;
        const box = label.querySelector('input');
        if (box.checked && box.dataset.minutes && start.value && end.value &&
          Number(box.dataset.minutes) !== (end.valueAsNumber - start.valueAsNumber) / 60000) {
          conflicts.push(box.dataset.name);
        }
      }
      if (!rosterDate) return;
      const notices = [];
      if (!visible && query) notices.push('검색 결과가 없습니다.');
      const hidden = Array.from(participants.querySelectorAll('label[hidden] input:checked'), box => box.dataset.name);
      if (hidden.length) notices.push('검색 외 선택 유지 · ' + hidden.join(', '));
      if (conflicts.length) notices.push('기존 근무시간과 다릅니다. 휴게시간과 근무시간 확인 · ' + conflicts.join(', '));
      rosterMessage.textContent = notices.join(' / ');
    }
    search.addEventListener('input', updateSelection);
    participants.addEventListener('change', updateSelection);
    start.addEventListener('input', updateSelection);
    end.addEventListener('input', updateSelection);
    function showEmployees(employeeRows, requestedDate) {
      const selected = new Set(selectedEmployees());
      const options = employeeRows.filter(row => row.employee_uuid).map(row => {
        const checkbox = el('input');
        checkbox.type = 'checkbox';
        checkbox.value = row.employee_uuid;
        const leave = Boolean(row.attendance_status?.leave_portion);
        const unavailable = row.field_eligible === false || leave || row.account_active === false || row.account_linked === false;
        checkbox.disabled = unavailable;
        checkbox.checked = !unavailable && selected.has(checkbox.value);
        checkbox.dataset.name = row.display_name || '직원';
        checkbox.dataset.minutes = row.shift_minutes || '';
        const label = el('label');
        const name = el('span', row.display_name || '직원');
        if (row.employee_id) name.append(el('small', row.employee_id));
        const group = {morning:'오전반',afternoon:'오후반',full_day:'종일',remote:'자택'}[row.roster_group];
        const hours = row.shift_start && row.shift_end ? time(row.shift_start) + '–' + time(row.shift_end) : '';
        const detail = [group, hours, leave ? '휴가' : unavailable ? '배정 불가' : ''].filter(Boolean).join(' ');
        if (detail) name.append(el('small',detail));
        label.append(checkbox, name);
        return label;
      });
      participants.replaceChildren(...options);
      rosterDate = requestedDate;
      updateSelection();
      participants.hidden = !options.length;
      save.disabled = !options.length;
      if (!options.length) rosterMessage.textContent = '이 근무일에 선택할 수 있는 직원이 없습니다.';
    }

    async function loadEmployees() {
      const version = ++rosterRequest;
      const requestedDate = date.value;
      rosterDate = null;
      participants.hidden = true;
      retry.hidden = true;
      save.disabled = true;
      formMessage.textContent = '';
      rosterMessage.textContent = '';
      if (!date.validity.valid) return;
      if (requestedDate === workDate) {
        showEmployees(rows, requestedDate);
        return;
      }
      rosterMessage.textContent = '참여 직원 명단을 불러오는 중입니다.';
      try {
        const result = await app().rpc('get_attendance_admin_today', { p_work_date: requestedDate });
        if (!dialog.open || version !== rosterRequest) return;
        if (!Array.isArray(result?.rows)) throw new Error('ROSTER_UNAVAILABLE');
        showEmployees(result.rows, requestedDate);
      } catch {
        if (!dialog.open || version !== rosterRequest) return;
        rosterMessage.textContent = '직원 명단을 불러오지 못했습니다.';
        retry.hidden = false;
      }
    }

    date.addEventListener('change', loadEmployees);
    retry.addEventListener('click', loadEmployees);
    cancel.addEventListener('click', () => dialog.close());
    dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (saving || date.value !== rosterDate) return;
      const employeeIds = selectedEmployees();
      if (!site.value.trim()) { formMessage.textContent = '현장명을 입력해주세요.'; site.focus(); return; }
      if (start.value >= end.value) { formMessage.textContent = '종료 시각은 시작 시각보다 늦어야 합니다.'; end.focus(); return; }
      if (!employeeIds.length) { formMessage.textContent = '직원을 한 명 이상 선택해주세요.'; return; }
      const current = attendanceContext(form);
      const selectedDate = date.value;
      const data = {
        p_work_date: selectedDate, p_employee_uuids: employeeIds, p_action: 'save',
        p_site: site.value.trim(), p_starts_at: start.value, p_ends_at: end.value,
        p_field_clock_in: mode.value === 'both'
      };
      const controls = [date, site, start, end, mode, selection, cancel, save];
      saving = true;
      controls.forEach(control => { control.disabled = true; });
      save.textContent = '저장 중…';
      formMessage.textContent = '';
      try {
        await app().rpc('manage_attendance_field_work', data);
      } catch (error) {
        formMessage.textContent = FIELD_WORK_ERRORS[error?.message] || '저장하지 못했습니다. 입력과 권한을 확인해주세요.';
        return;
      } finally {
        saving = false;
        controls.forEach(control => { control.disabled = false; });
        save.textContent = '현장근무 저장';
      }
      if (!current()) return;
      dialog.close();
      activeTab = 'daily';
      await openAttendance(selectedDate, { fieldWorkSaved: true });
    });

    const button = el('button', title.textContent, 'button');
    button.type = 'button';
    button.setAttribute('aria-haspopup', 'dialog');
    button.addEventListener('click', () => {
      form.reset();
      explain();
      participants.replaceChildren();
      dialog.showModal();
      void loadEmployees();
    });
    return { button, dialog };
  }

  function fieldWorkPanel(assignments, rows, workDate, today, confirmed) {
    const panel = el('section', null, 'attendance-holiday-work');
    const scheduled = workDate > today;
    const dateLabel = '근무일 ' + new Intl.DateTimeFormat('ko-KR', {
      dateStyle: 'full', timeZone: 'Asia/Seoul'
    }).format(new Date(workDate));
    panel.append(el('h3', dateLabel));

    const message = el('p', '', 'attendance-field-work-message');
    message.setAttribute('role', 'status');
    const roster = new Map(rows.map(row => [String(row.employee_uuid), row]));
    const controls = [];
    const selection = [];
    const review = el('button', '선택한 출퇴근 확인', 'button');
    review.type = 'button';
    const count = el('span', '0명 선택');
    count.setAttribute('aria-live', 'polite');
    let busy = false;

    function updateControls() {
      const selected = selection.filter(input => input.checked).length;
      count.textContent = selected + '명 선택';
      review.disabled = busy || selected === 0;
      controls.forEach(control => { control.disabled = busy; });
    }

    async function change(action, employeeIds) {
      if (busy || !employeeIds.length) return;
      const current = attendanceContext(message);
      busy = true;
      updateControls();
      message.textContent = '처리 중입니다.';
      try {
        await app().rpc('manage_attendance_field_work', {
          p_work_date: workDate, p_employee_uuids: employeeIds, p_action: action
        });
        if (!current()) return;
        message.textContent = action === 'review' ? '출퇴근을 확인했습니다.' : '현장근무 지정을 해제했습니다.';
        await openAttendance(workDate);
        const updatedPanel = main()?.querySelector('[data-field-work-panel]');
        if (updatedPanel) {
          updatedPanel.open = true;
          const updatedMessage = updatedPanel.querySelector('.attendance-field-work-message');
          if (updatedMessage) updatedMessage.textContent = message.textContent;
        }
      } catch (error) {
        message.textContent = FIELD_WORK_ERRORS[error?.message] || '처리하지 못했습니다. 입력과 권한을 확인해주세요.';
      } finally {
        busy = false;
        updateControls();
      }
    }

    const list = el('div', null, 'attendance-holiday-work-list');
    for (const assignment of assignments) {
      const line = el('div', null, 'attendance-holiday-work-row attendance-field-work-row');
      const copy = el('div', null, 'attendance-field-work-copy');
      const employee = roster.get(String(assignment.employee_uuid));
      const name = employee?.display_name || '직원';
      const recorded = Boolean(assignment.clock_in || assignment.clock_out);
      const effectiveClockOut = employee ? employee.clock_out?.event_at : assignment.clock_out;
      const clockIn = recorded ? employee?.clock_in?.event_at || assignment.clock_in : null;
      const clockOut = recorded ? effectiveClockOut : null;
      const waitingForCheckout = Boolean(employee && !effectiveClockOut);
      const needsReview = recorded && !assignment.reviewed_at && !waitingForCheckout;
      const clockInNote = employee?.clock_in?.status === 'corrected' ? ' (보정)' : assignment.late ? ' (지각)' : '';
      const clockOutNote = employee?.clock_out?.status === 'corrected' ? ' (보정)' : assignment.early_leave && clockOut ? ' (조퇴 확인)' : '';
      copy.append(
        el('strong', name),
        el('span', assignment.site + ' · ' + assignment.starts_at.slice(0, 5) + '–' + assignment.ends_at.slice(0, 5)
          + ' · ' + (assignment.field_clock_in ? '현장 출퇴근' : '현장 퇴근')),
        el('span', '출근 ' + (clockIn ? time(clockIn) + clockInNote : '미기록')
          + '  /  퇴근 ' + (clockOut ? time(clockOut) + clockOutNote : '미기록'), 'attendance-field-work-times')
      );
      line.append(copy);
      if (!confirmed && needsReview) {
        const checkbox = el('input');
        checkbox.type = 'checkbox';
        checkbox.value = assignment.employee_uuid;
        checkbox.setAttribute('aria-label', name + ' 확인할 기록 선택');
        const label = el('label', null, 'attendance-field-work-select');
        label.append(checkbox, '확인할 기록 선택');
        checkbox.addEventListener('change', updateControls);
        controls.push(checkbox);
        selection.push(checkbox);
        line.append(label);
      } else {
        let state = '확인 완료';
        if (!assignment.reviewed_at) {
          state = recorded ? (waitingForCheckout ? '퇴근 기록 필요' : '확인 필요')
            : scheduled ? '근무 예정' : '기록 대기';
        }
        const status = el('span', state, 'attendance-field-work-state');
        if (recorded && !assignment.reviewed_at) status.dataset.waiting = '';
        line.append(status);
        if (!confirmed && !recorded && !assignment.reviewed_at) {
          const remove = el('button', '지정 해제', 'button button-quiet');
          remove.type = 'button';
          controls.push(remove);
          remove.addEventListener('click', () => void change('remove', [assignment.employee_uuid]));
          line.append(remove);
        }
      }
      list.append(line);
    }
    if (selection.length) {
      panel.append(el('p', '출퇴근 시간을 살펴보고 확인할 직원을 선택해 주세요.', 'attendance-field-work-help'));
      const actions = el('div', null, 'attendance-field-work-submit');
      review.addEventListener('click', () => void change('review', selection.filter(input => input.checked).map(input => input.value)));
      actions.append(review, count);
      panel.append(actions);
      updateControls();
    }
    if (!assignments.length) list.append(el('p', '등록된 현장근무가 없습니다.', 'empty'));
    panel.append(message);
    panel.append(list);
    const wrapper = folded(FIELD_WORK_LABEL, panel);
    wrapper.dataset.fieldWorkPanel = '1';
    return wrapper;
  }

  function revealFieldWork(panel) {
    panel.open = true;
    panel.querySelector('summary')?.focus({preventScroll:true});
    panel.scrollIntoView({block:'nearest'});
  }

  function fieldWorkUnavailable(workDate) {
    const notice = el('div', null, 'message error');
    const retry = el('button', '현장근무 다시 조회', 'button button-quiet');
    retry.type = 'button';
    retry.addEventListener('click', async () => {
      retry.disabled = true;
      await openAttendance(workDate);
      if (retry.isConnected) retry.disabled = false;
      else if (currentWorkDate === workDate) {
        const panel = main()?.querySelector('[data-field-work-panel]');
        if (panel) revealFieldWork(panel);
      }
    });
    notice.append(el('p', '현장근무를 불러오지 못했습니다. 직원 출근부는 계속 볼 수 있습니다.'), retry);
    const panel = folded(FIELD_WORK_LABEL, notice, true);
    panel.dataset.fieldWorkPanel = '1';
    return panel;
  }

  function syncRequiredPanel(feature) {
    const panel = el('section', null, 'attendance-sync-required');
    panel.dataset.serverSyncRequired = '1';
    panel.append(
      el('h3', `${feature} 조회 불가`),
      el('p', '직원 출근부는 계속 표시합니다. 잠시 후 다시 조회해 주세요.')
    );
    return panel;
  }


  function folded(title, node, open = false) {
    const detail = el('details', null, 'attendance-detail-tools');
    detail.open = open;
    detail.append(el('summary', title), node);
    return detail;
  }

  function appFailurePanel(workDate, rows) {
    const reasons = {
      READ_FAILED: '오늘 기록 조회 실패', UNCONFIRMED: '저장 결과 확인 실패',
      LOCATION_DISABLED: '휴대폰 위치 꺼짐', PERMISSION_DENIED: '위치 권한 확인 필요',
      POSITION_UNAVAILABLE: '위치 확인 실패', TIMEOUT: '위치 확인 시간 초과',
      LOCATION_UNCERTAIN: '위치 정확도 부족', INVALID_LOCATION: '위치 정보 오류',
      OUTSIDE_GEOFENCE: '등록 근무지 범위 밖', ATTENDANCE_LOCATION_UNAVAILABLE: '근무지 설정 확인 필요',
      FIELD_WORK_OUTSIDE_WINDOW: '현장 기록 가능 시간 외', EXCEPTION_FAILED: '예외 요청 확인 실패',
    };
    const actions = { clock_in: '출근', clock_out: '퇴근', lookup: '조회' };
    const body = el('div');
    const panel = folded('직원앱 오류 내역', body);
    const status = el('p');
    status.setAttribute('role', 'status');
    const refresh = el('button', '오류 내역 새로고침', 'button button-quiet');
    refresh.type = 'button';
    const list = el('ul');
    body.append(el('p','휴대폰 시각 기준으로 같은 직원·동작·원인별 마지막 오류만 표시합니다. 실제 근태와 예외 승인에는 영향이 없습니다.'), status, refresh, list);
    async function load() {
      if (refresh.disabled || !can('attendance.admin_view')) return;
      refresh.disabled = true;
      status.textContent = '오류 내역을 확인하고 있습니다.';
      list.replaceChildren();
      try {
        const reports = await app().rpc('get_attendance_app_failures', { p_work_date: workDate });
        if (!panel.isConnected || !can('attendance.admin_view')) return;
        if (!Array.isArray(reports)) throw new Error('DIAGNOSTICS_UNAVAILABLE');
        for (const item of reports) {
          const row = rows.find(r => r.employee_uuid === item.employee_uuid);
          if (!row || !Object.hasOwn(actions, item.action)) continue;
          const event = item.action === 'lookup' ? null : row[item.action];
          const actual = item.action === 'lookup' ? '' : ' · 출근부 ' + (good(event) ? time(event.event_at) : statusText(event));
          const entry = el('li');
          entry.append(el('strong', [time(item.attempted_at), row.display_name, row.employee_id, actions[item.action]].filter(Boolean).join(' · ')),
            el('div', (reasons[item.reason] || '기타 처리 오류') + actual));
          list.append(entry);
        }
        status.textContent = list.childElementCount ? '오류 내역 ' + list.childElementCount + '건' : '이 날짜에 접수된 오류가 없습니다.';
      } catch {
        list.replaceChildren();
        status.textContent = '오류 내역을 불러오지 못했습니다. 다시 조회해 주세요.';
      } finally {
        refresh.disabled = false;
      }
    }
    refresh.addEventListener('click', load);
    panel.addEventListener('toggle', () => { if (panel.open) void load(); });
    return panel;
  }

  function tabBar(panels, registrationButton) {
    const bar = el('nav', null, 'attendance-tabs');
    bar.setAttribute('aria-label', '출근부 보기');
    const buttons = [];
    [['daily', '일별'], ['monthly', '월별'], ['detail', '확정 이력·휴일근무']].forEach(([key, label]) => {
      const button = el('button', label, 'button button-quiet'); button.type = 'button';
      button.addEventListener('click', () => { activeTab = key; update(); if (key === 'monthly') panels.monthly.load(); });
      buttons.push([key, button]); bar.append(button);
    });
    if (registrationButton) bar.append(registrationButton);
    function update() {
      buttons.forEach(([key, button]) => { button.setAttribute('aria-pressed', String(activeTab === key)); panels[key].hidden = activeTab !== key; if(activeTab===key)panels[key].querySelectorAll('.attendance-toolbar').forEach(bar=>bar.refresh?.()); });
    }
    update();
    if (activeTab === 'monthly') queueMicrotask(() => panels.monthly.load());
    return bar;
  }

  function searchToolbar(render, getRows = () => []) {
    const bar = el('section', null, 'attendance-toolbar');
    const label = el('label', '이름·사번 검색', 'attendance-search-field'), search = document.createElement('input');
    search.type = 'search'; search.value = filters.search;
    search.addEventListener('input', () => { filters.search = search.value; render(); });
    label.append(search);
    const checkLabel = el('label', null, 'attendance-review-filter'), check = document.createElement('input');
    check.type = 'checkbox'; check.checked = filters.reviewOnly;
    check.addEventListener('change', () => { filters.reviewOnly = check.checked; render(); });
    checkLabel.append(check, document.createTextNode('확인 필요만'));

    const options = el('details', null, 'attendance-filter-options');
    const summary = el('summary', '상세 필터');
    const grid = el('div', null, 'attendance-filter-grid');
    options.append(summary, grid);
    bar.append(label, checkLabel, options);
    const controls = [];
    [['department','부서'],['group','팀·작업반'],['leader','담당 팀장'],['job','직무·직책'],['attendance','근태 대상'],['employment','재직 상태'],['accounts','계정 범위']].forEach(([key,title])=>{
      const field=el('label',title), select=document.createElement('select'); select.dataset.filterKey=key;
      select.addEventListener('change',()=>{filters[key]=select.value;updateFilterCount();render();});field.append(select);grid.append(field);controls.push([key,select]);
    });
    grid.append(el('p','팀·작업반과 담당 팀장은 조회한 날짜 기준입니다. 월별 화면은 해당 월 말일을 기준으로 표시합니다.','attendance-filter-note attendance-evidence-help'));
    function updateFilterCount() {
      const count = controls.filter(([key]) => key === 'accounts' ? filters[key] !== 'normal' : Boolean(filters[key])).length;
      summary.textContent = count ? `상세 필터 (${count})` : '상세 필터';
    }
    bar.refresh = () => {
      search.value=filters.search;check.checked=filters.reviewOnly;
      updateFilterCount();
      const rows=getRows();
      controls.forEach(([key,select])=>{
        const values= key==='accounts' ? [['normal','기본 명단'],['all','전체 계정 이력']] : [['','전체'],...([...new Set(rows.flatMap(r=>key==='group' ? (r.groups?.length?r.groups:[r.groupState]) : key==='leader' ? (r.leaders?.length?r.leaders:[r.leaderState]) : [r[key]]).filter(Boolean))].sort().map(v=>[v,v]))];
        select.replaceChildren(...values.map(([value,text])=>new Option(text,value,false,value===filters[key])));
        if(filters[key] && !values.some(([value])=>value===filters[key]))select.append(new Option(filters[key],filters[key],true,true));
      });
    };
    bar.refresh();return bar;
  }
  const matchesSearch = row => window.TaejangAttendanceMonthly.matches(row, filters);


  async function classificationMetadata(onDate) {
    const metadata = new Map();
    if (can('employee.view_all') || can('employee.view_scoped')) {
      try {
        const context=await app().rpc('get_employee_management_context');
        const positionOrders=window.TaejangAttendanceRosterSort.positionOrders(context);
        for(const employee of context?.employees || []) {
          // Select ordinary organization fields; never retain protected HR values.
          const {id,department_name,position_name,employment_status,attendance_required,hired_on,departed_on}=employee;
          metadata.set(String(id),{id,department_name,position_name,position_order:positionOrders.get(String(id)) ?? null,employment_status,attendance_required,hired_on,departed_on,linked_profile:employee.linked_profile?{account_status:employee.linked_profile.account_status}:null});
        }
      } catch { /* Unavailable scoped metadata stays explicitly unconfirmed. */ }
    }
    if ((can('field.membership.manage') || can('field.assignment.manage')) && can('task.manage')) {
      try {
        const options=await app().rpc('get_today_board_admin_options');
        const groups=options?.work_groups || [];
        let allGroupsReadable=true;
        for(const group of groups) {
          try {
            const members=await app().rpc('list_field_work_group_members',{p_work_group_id:group.id,p_on_date:onDate});
            if(!Array.isArray(members)){allGroupsReadable=false;continue;}
            const leaders=members.filter(m=>m.member_type==='lead').map(m=>m.name);
            for(const member of members){
              const id=String(member.employee_uuid),meta=metadata.get(id) || {id};
              meta.groups=[...new Set([...(meta.groups || []),group.name])];meta.leaders=[...new Set([...(meta.leaders || []),...leaders])];meta.groupsKnown=true;
              metadata.set(id,meta);
            }
          } catch { allGroupsReadable=false; /* One forbidden group does not expand scope or block attendance. */ }
        }
        if(allGroupsReadable && can('employee.view_all'))for(const meta of metadata.values())meta.groupsKnown=true;
      } catch { /* Keep group/leader classification as unconfirmed. */ }
    }
    return metadata;
  }

  function monthlyPanel(workDate) {
    const panel = el('section'); panel.dataset.attendanceMonthly = '1';
    const toolbar = el('div', null, 'attendance-toolbar attendance-period-toolbar'), label = el('label', '조회 월');
    const month = document.createElement('input'); month.type = 'month'; month.value = workDate.slice(0, 7); label.append(month);
    const query = el('button', '월별 조회', 'button'); query.type = 'button';
    const excel = el('button', '엑셀 다운로드', 'button button-quiet'); excel.type = 'button'; excel.disabled = true;
    const results = el('div'), detail = el('div'); detail.setAttribute('aria-live', 'polite');
    let model = null, loading = false, loaded = false;
    function visibleRows() { return (model?.rows || []).filter(r => matchesSearch(r) && (!filters.reviewOnly || r.reviewDays > 0)); }
    function exportScope(rows) {
      const parts=[filters.accounts==='all' ? '비활성·삭제 계정 포함' : '비활성·확인된 테스트 계정 제외'];
      if(filters.search.trim())parts.push('검색='+filters.search.trim());
      if(filters.reviewOnly)parts.push('확인 필요만');
      for(const [key,label] of [['department','부서'],['group','팀·작업반'],['leader','담당 팀장'],['job','직무'],['attendance','근태 대상'],['employment','재직상태']]) {
        if(filters[key])parts.push(label+'='+filters[key]);
      }
      parts.push('표시 직원 '+rows.length+'명');
      return parts.join(' / ');
    }
    function exportRows(rows, scope, personal=false) {
      if(!model || !loaded || loading || model.month!==month.value || model.failedDays.length) {
        window.alert('선택한 월을 먼저 조회하세요.');
        return;
      }
      try { window.TaejangAttendanceMonthly.download(model, rows, window.TaejangAttendanceMonthlyXlsx, scope, personal); }
      catch { window.alert('엑셀 파일을 만들지 못했습니다. 다시 시도해 주세요.'); }
    }
    excel.addEventListener('click', () => {
      const rows=window.TaejangAttendanceRosterSort.groupRows(visibleRows()).flatMap(group=>group.rows);
      exportRows(rows, exportScope(rows));
    });
    function monthlyEmployeeRow(row) {
      const line = el('tr'), person = el('th'); person.scope = 'row';
      const button = el('button', row.display_name || '미등록', 'button button-quiet'); button.type = 'button';
      button.addEventListener('click', () => {
        const list = el('div', null, 'attendance-ledger-results');
        const personal = el('button', '개인 엑셀 다운로드', 'button'); personal.type = 'button'; personal.addEventListener('click', () => exportRows([row], '선택 직원', true));
        list.append(el('h3', row.display_name || '직원'), personal);
        row.cells.forEach((cell, index) => {
          const day = el('div', null, 'attendance-ledger-row attendance-person-day');
          const copy = el('div');
          const open = el('button', model.dates[index] + ' 출근부 보기', 'button button-quiet'); open.type = 'button';
          open.addEventListener('click', () => { activeTab = 'daily'; void openAttendance(model.dates[index]); });
          copy.append(el('strong', cell.label + ' ' + (cell.clockIn || '-') + '~' + (cell.clockOut || '-')));
          if (cell.record) copy.append(el('span', cell.record.revision_no + '차 확정', 'attendance-evidence-line'));
          day.append(copy, open);
          list.append(day);
        });
        detail.replaceChildren(list); detail.scrollIntoView({block:'nearest'});
      });
      person.append(button, el('span', row.employee_id || '사번 미등록'));
      person.append(el('span', row.department + ' · ' + row.account)); line.append(person);
      row.cells.forEach(cell => { const td = el('td'); td.dataset.review = String(cell.review); td.append(el('span', cell.label), el('span', (cell.clockIn || '-') + '~' + (cell.clockOut || '-'))); line.append(td); });
      return line;
    }
    function render() {
      if (!model) return;
      filterBar.refresh();
      const rows = visibleRows(), table = el('table', null, 'attendance-matrix');
      table.append(el('caption', model.month + ' 직원별 월간 근태'));
      const head = el('thead'), tr = el('tr'); tr.append(el('th', '직원'));
      model.dates.forEach(date => { const th = el('th', date.slice(8)); th.scope = 'col'; tr.append(th); }); head.append(tr);
      table.append(head);
      for (const group of window.TaejangAttendanceRosterSort.groupRows(rows)) {
        const body = el('tbody');
        const divider = el('tr', null, 'attendance-roster-divider');
        const title = el('th', group.label);
        title.scope = 'rowgroup';
        const fill = el('td'); fill.colSpan = model.dates.length;
        divider.append(title, fill);
        body.append(divider, ...group.rows.map(monthlyEmployeeRow));
        table.append(body);
      }
      const wrap = el('div', null, 'attendance-table-wrap'); wrap.tabIndex = 0; wrap.setAttribute('aria-label', '월간 근태표 가로 스크롤'); wrap.append(table);
      results.replaceChildren(el('p', rows.length + '명 · 미확정 기록은 급여 계산 전에 확인하세요.'), wrap);
      if (!rows.length) results.append(el('p', '선택한 월·조건에 직원 기록이 없습니다.'));
      if (model.failedDays.length) results.prepend(el('p', '조회 실패: ' + model.failedDays.join(', ') + ' · 다시 조회하세요.', 'message error'));
    }
    async function load(force = false) {
      if (loading || (loaded && !force)) return;
      loading = true; loaded = false; query.disabled = true; excel.disabled = true; month.disabled = true;
      const selectedMonth = month.value;
      try {
        const helper = window.TaejangAttendanceMonthly;
        const dates = helper.monthDates(selectedMonth);

        const daily = {};
        // Bounded parallel reads; each missing day remains explicitly unavailable.
        for (let offset = 0; offset < dates.length; offset += 4) {
          await Promise.all(dates.slice(offset, offset + 4).map(async date => {
            try {
              const [data,workday]=await Promise.all([app().rpc('get_attendance_admin_today',{p_work_date:date}),app().rpc('get_attendance_workday_status',{p_work_date:date})]);
              if(Array.isArray(data?.rows)&&typeof workday?.is_workday==='boolean') {
                let assignments=[];
                if(!workday.is_workday){const result=await app().rpc('get_attendance_holiday_work_assignments',{p_work_date:date});assignments=result?.rows || [];}
                daily[date]={...data,workday,assignments};
              }
            } catch { /* explicit failed day in model */ }
          }));
        }
        if (!panel.isConnected) return;
        const metadata=await classificationMetadata(dates.at(-1));
        const ledger=await app().rpc('get_confirmed_attendance_period',{p_period_start:dates[0],p_period_end:dates.at(-1),p_employee_uuid:null,p_include_reopened:false});
        if (!Array.isArray(ledger?.rows)) throw new Error('LEDGER_UNAVAILABLE');
        if (!panel.isConnected) return;
        detail.replaceChildren();
        model = helper.buildMonth({month:selectedMonth,ledger,daily,employees:[...metadata.values()]});
        model.rows=window.TaejangAttendanceRosterSort.sortRows(model.rows.map(row=>helper.classify(row,metadata.get(String(row.employee_uuid)))));loaded = true;
        render(); excel.disabled = model.failedDays.length > 0;
      } catch {
        results.prepend(el('p', '월간 출근부를 불러오지 못했습니다. 선택 월과 이전 조회 내용은 유지됩니다.', 'message error'));
      } finally { loading = false; query.disabled = false; month.disabled = false; }
    }
    query.addEventListener('click', () => load(true));
    month.addEventListener('change', () => { loaded = false; excel.disabled = true; detail.replaceChildren(); });
    toolbar.append(label, query, excel);
    const filterBar=searchToolbar(render,()=>model?.rows || []);
    panel.append(toolbar, filterBar, results, detail);
    panel.load = load;
    return panel;
  }

  async function openAttendance(workDate = null, { fieldWorkSaved = false } = {}) {
    if (!can('attendance.admin_view')) return;
    closeSidebar();
    const target = main();
    document.getElementById('desktop-page-title').textContent = '출근부';
    target.hidden = false;
    ++requestVersion;
    // A different menu replaces the contents of the same dashboard element.
    const marker = document.createComment('attendance-request');
    target.append(marker);
    const current = attendanceContext(marker);
    // Keep the last screen and any selected inputs until the read succeeds.
    try {
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'
      }).format(new Date());
      const requestedWorkDate = workDate || today;
      const [rosterResult, evidenceResult, confirmationResult, dayStatusResult, holidayAssignmentsResult, fieldWorkResult] = await Promise.allSettled([
        app().rpc('get_attendance_admin_today', { p_work_date: requestedWorkDate }),
        app().rpc('get_attendance_external_evidence', { p_work_date: requestedWorkDate }),
        app().rpc('get_attendance_confirmation_status', { p_work_date: requestedWorkDate }),
        app().rpc('get_attendance_workday_status', { p_work_date: requestedWorkDate }),
        app().rpc('get_attendance_holiday_work_assignments', { p_work_date: requestedWorkDate }),
        can('attendance.correct') ? app().rpc('get_attendance_field_work', { p_work_date: requestedWorkDate }) : Promise.resolve(null),
      ]);
      if (rosterResult.status !== 'fulfilled') throw rosterResult.reason || new Error('ATTENDANCE_ROSTER_UNAVAILABLE');
      if (!current()) return;
      const data = rosterResult.value;
      if (!Array.isArray(data?.rows)) throw new Error('ROSTER_UNAVAILABLE');
      const evidenceAvailable = evidenceResult.status === 'fulfilled';
      const confirmationAvailable = confirmationResult.status === 'fulfilled';
      const workdayAvailable = dayStatusResult.status === 'fulfilled';
      const holidayAssignmentsAvailable = holidayAssignmentsResult.status === 'fulfilled';
      const evidenceData = evidenceAvailable ? evidenceResult.value : null;
      const confirmation = confirmationAvailable ? confirmationResult.value : null;
      const dayStatus = workdayAvailable ? dayStatusResult.value : null;
      const holidayAssignments = holidayAssignmentsAvailable ? holidayAssignmentsResult.value : null;
      const loadedDate = data?.work_date || requestedWorkDate;
      const metadata=await classificationMetadata(loadedDate);
      if (!current()) return;
      currentWorkDate = loadedDate;
      const rows=window.TaejangAttendanceRosterSort.sortRows(data.rows.map(row=>window.TaejangAttendanceMonthly.classify(row,metadata.get(String(row.employee_uuid)))));
      const fieldWork = Array.isArray(fieldWorkResult.value) ? fieldWorkResult.value : [];
      const fieldByEmployee = new Map(fieldWork.map(item => [String(item.employee_uuid), item]));
      const evidenceRows = Array.isArray(evidenceData?.rows) ? evidenceData.rows : [];
      const fingerprintImported = evidenceRows.some(item => item.source_system === EVIDENCE_SOURCE);
      const byEmployee = new Map();
      evidenceRows.filter(item => item.employee_uuid).forEach(item => {
        const key = String(item.employee_uuid);
        const group = byEmployee.get(key) || [];
        group.push(item);
        byEmployee.set(key, group);
      });
      const unmatched = evidenceRows.filter(item => !item.employee_uuid);

      const comparisons = evidenceAvailable
        ? rows.map(row => {
          const fieldWork = fieldByEmployee.get(String(row.employee_uuid));
          if (fieldWork && currentWorkDate > today && !row.clock_in && !row.clock_out && dayStatusCode(row) === 'work') {
            return {label:'현장근무 예정', needsReview:false};
          }
          if (fieldWork && !fieldWork.reviewed_at && (fieldWork.clock_in || fieldWork.clock_out)) {
            return {label:'현장근무 · 확인 필요',needsReview:true};
          }
          const comparison = compareEvidence(row, byEmployee.get(String(row.employee_uuid)) || [], fingerprintImported);
          const assigned=(holidayAssignments?.rows || []).some(r=>String(r.employee_uuid)===String(row.employee_uuid));
          if(dayStatus?.is_workday===false && !assigned && !row.clock_in?.event_at && !row.clock_out?.event_at && dayStatusCode(row)==='work')return {label:'휴일',needsReview:false};
          const missing = dayStatusCode(row) === 'work' && (!good(row.clock_in) || !good(row.clock_out));
          return missing ? { label: '출퇴근 누락 · 확인', needsReview: true } : comparison;
        })
        : rows.map(() => ({ label: '과거 외부 기록 조회 불가', needsReview: true }));
      const needsAttention = (row,comparison) => comparison.needsReview ||
        row.clock_in?.status==='exception_pending' || row.clock_out?.status==='exception_pending';
      const reviewCount = rows.filter((row,i)=>needsAttention(row,comparisons[i])).length;
      const summary = el('section', null, 'attendance-summary');
      summary.append(
        summaryCard('대상 직원', rows.length),
        summaryCard('정상', rows.length-reviewCount),
        summaryCard('확인 필요', reviewCount),
        summaryCard('미확정', confirmation?.is_confirmed ? 0 : rows.length)
      );

      const list = el('section', null, 'attendance-list');
      const dayConfirmed = Boolean(confirmation?.is_confirmed);

      const dailyEntries = [];
      rows.forEach((row,index)=>{
        const evidence=byEmployee.get(String(row.employee_uuid)) || [];
        const fingerprint=evidence.length===1?evidence[0]:null;
        const comparison=comparisons[index];
        const line=el('article',null,'attendance-row');
        const person=el('div',null,'attendance-person');
        person.append(document.createTextNode(row.display_name || '직원'),el('span',row.employee_id || '', 'attendance-evidence-line'),dayStatusControl(row,currentWorkDate,dayConfirmed));
        const compare=el('div',comparison.label,'attendance-compare');compare.dataset.review=String(comparison.needsReview);
        line.append(person,cell('출근',row.clock_in,fingerprint?.clock_in_at),cell('퇴근',row.clock_out,fingerprint?.clock_out_at),compare);
        const compact=el('details',null,'attendance-compact');compact.dataset.review=String(needsAttention(row,comparison));
        const heading=el('summary');heading.append(el('strong',row.display_name || '직원'),el('span',row.employee_id || '사번 미등록'),el('span',time(row.clock_in?.event_at)+'~'+time(row.clock_out?.event_at)),el('span',comparison.label));
        const shift = fieldByEmployee.get(String(row.employee_uuid));
        if (shift?.starts_at && shift.ends_at) {
          heading.append(el('span', shift.site + ' · ' + shift.starts_at.slice(0,5) + '–' + shift.ends_at.slice(0,5) + ' · 어디서나 퇴근'));
        }
        compact.append(heading,line);dailyEntries.push({row,comparison,compact});
      });
      const quick = el('div',null,'erp-queue-tabs');
      let mode = '전체';
      const categories = [
        ['전체',()=>true],
        ['출근 미기록',r=>dayStatusCode(r)==='work'&&!r.clock_in?.event_at],
        ['퇴근 미기록',r=>dayStatusCode(r)==='work'&&good(r.clock_in)&&!r.clock_out?.event_at],
        ['유급휴가',r=>dayStatusCode(r)==='paid_leave']
      ];
      const tabsDaily = categories.map(([label])=>{
        const tab=el('button',label,'button button-quiet');
        tab.type='button';tab.onclick=()=>{mode=label;renderDaily()};
        quick.append(tab);return tab;
      });
      function renderDaily(){
        const pool=dailyEntries.filter(({row,comparison})=>matchesSearch(row)&&(!filters.reviewOnly||needsAttention(row,comparison)));
        categories.forEach(([label,test],i)=>{
          tabsDaily[i].textContent=label+' '+pool.filter(e=>test(e.row)).length;
          tabsDaily[i].setAttribute('aria-pressed',String(mode===label));
        });
        const match=categories.find(([label])=>label===mode)[1];
        const entries=pool.filter(e=>match(e.row));
        const groups=window.TaejangAttendanceRosterSort.groupRows(entries, entry=>entry.row);
        list.replaceChildren(...groups.map(group=>{
          const section=el('section',null,'attendance-roster-group');
          section.append(el('h3',group.label,'attendance-roster-heading'),...group.rows.map(item=>item.compact));
          return section;
        }));
        if(!entries.length)list.append(el('p',rows.length?'조건에 맞는 직원이 없습니다.':'현재 출퇴근 대상 직원 계정이 없습니다.','empty'));
      }
      renderDaily();
      const dailyPanel=el('section'),detailPanel=el('section'),monthly=monthlyPanel(currentWorkDate);
      const canManageFieldWork = can('attendance.correct');
      const registration = canManageFieldWork ? fieldWorkRegistration(currentWorkDate, today, rows) : null;
      const tabs=tabBar({daily:dailyPanel,monthly,detail:detailPanel}, registration?.button);
      const pieces=[tabs];
      const fieldPanel = canManageFieldWork
        ? (Array.isArray(fieldWorkResult.value)
          ? fieldWorkPanel(fieldWork, rows, currentWorkDate, today, dayConfirmed)
          : fieldWorkUnavailable(currentWorkDate))
        : null;
      if (fieldWorkSaved) {
        const notice = el('p', '현장근무를 등록했습니다.', 'message');
        notice.setAttribute('role', 'status');
        dailyPanel.append(notice);
      }
      dailyPanel.append(el('h2', `${currentWorkDate || '오늘'} 출근부`, 'attendance-heading'), makeToolbar(currentWorkDate));
      if (fieldPanel) dailyPanel.append(fieldPanel);
      dailyPanel.append(summary,quick,searchToolbar(renderDaily,()=>rows));
      if(!evidenceAvailable)dailyPanel.append(syncRequiredPanel('과거 외부 기록'));
      if(!workdayAvailable||!holidayAssignmentsAvailable)detailPanel.append(syncRequiredPanel('휴일근무 지정'));
      else { const holidayPanel=holidayWorkPanel(dayStatus,holidayAssignments,rows,currentWorkDate);if(holidayPanel)detailPanel.append(folded('휴일근무 지정',holidayPanel)); }
      dailyPanel.append(confirmationAvailable?confirmationPanel(confirmation,currentWorkDate,rows):syncRequiredPanel('일일 근태 확정'));
      detailPanel.append(confirmedLedgerPanel(currentWorkDate));
      const unmatchedNode=unmatchedPanel(unmatched,rows,currentWorkDate,evidenceData);
      if(unmatchedNode)dailyPanel.append(folded('과거 외부 기록 · 미연결 '+unmatched.length+'건',unmatchedNode,true));
      if (currentWorkDate >= new Date(Date.parse(today) - 29 * 86400000).toISOString().slice(0,10) && currentWorkDate <= today) {
        dailyPanel.append(appFailurePanel(currentWorkDate, rows));
      }
      dailyPanel.append(list);pieces.push(dailyPanel,monthly,detailPanel);
      if (registration) pieces.push(registration.dialog);
      target.replaceChildren(...pieces);
      if (fieldWorkSaved && fieldPanel) revealFieldWork(fieldPanel);
    } catch {
      if (!current()) return;
      const message = fieldWorkSaved ? '현장근무를 등록했습니다. 내역을 보려면 해당 근무일을 다시 조회해주세요.'
        : '출근부를 불러오지 못했습니다. 이전 조회와 입력 상태는 유지됩니다.';
      target.querySelector('[data-attendance-retry]')?.remove();
      const recovery = el('div');
      recovery.dataset.attendanceRetry = '1';
      const retry = el('button', '출근부 다시 조회', 'button button-quiet');
      retry.type = 'button';
      retry.addEventListener('click', () => {
        retry.disabled = true;
        void openAttendance(workDate, { fieldWorkSaved });
      });
      recovery.append(el('p', message, 'message error'), retry);
      target.prepend(recovery);
    } finally {
      marker.remove();
    }
  }

  function addNavigation() {
    // Compatibility no-op. Sidebar ownership belongs to dashboard-shell.
  }

  function addDashboardCard() {
    if (!can('attendance.admin_view')) return;
    const grid = main()?.querySelector('.dashboard-grid');
    if (!grid || grid.querySelector('[data-attendance-card]')) return;
    const card = el('article', null, 'dashboard-card'); card.dataset.attendanceCard = '1'; card.dataset.dashboardCardKey = 'attendance.today';
    card.append(
      el('span', '현재 담당 업무', 'status-label'),
      el('h3', '오늘 출근부'),
      el('p', '오늘 출퇴근과 현장근무 기록을 확인합니다.')
    );
    const button = el('button', '출근부 열기', 'button button-quiet');
    button.type = 'button';
    button.addEventListener('click', () => openAttendance());
    card.append(button);
    grid.prepend(card);
  }

  function sync() { addDashboardCard(); }
  injectStyles();
  document.addEventListener('taejang-app-ready', () => setTimeout(sync, 100));
  document.addEventListener('taejang-dashboard-refresh', () => setTimeout(sync, 120));
  document.addEventListener('taejang-capabilities-ready', () => setTimeout(sync, 0));
  window.TaejangAttendanceAdmin = { openAttendance, compareEvidence, addNavigation };
})();
