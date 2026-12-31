(() => {
  'use strict';

  const app = () => window.TaejangApp;
  const route = () => app()?.getRoute?.();
  const canCorrect = () => app()?.hasCapabilityContract?.()
    ? Boolean(app()?.can?.('attendance.correct'))
    : new Set(['promotion_lead', 'operations_manager']).has(route());
  const node = (tag, text, className) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  };
  const kstDate = value => {
    if (!value) return '';
    const d = new Date(value);
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(d);
    const map = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${map.year}-${map.month}-${map.day}`;
  };
  const kstTime = value => value ? new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false
  }).format(new Date(value)) : '-';
  const isoForKstInput = (date, time) => `${date}T${time}:00+09:00`;
  const TIME_VALUE_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

  function statusLabel(record) {
    if (!record) return '미처리';
    if (record.status === 'recorded') return 'GPS 확인';
    if (record.status === 'exception_approved') return '관리자 승인';
    if (record.status === 'exception_pending') return '확인 필요';
    if (record.status === 'exception_rejected') return '반려';
    if (record.status === 'corrected') return '관리자 보정';
    if (record.status === 'correction_invalidated') return '무효 처리';
    return record.status;
  }

  function injectStyles() {
    if (document.querySelector('style[data-attendance-integrity-ui]')) return;
    const style = document.createElement('style');
    style.dataset.attendanceIntegrityUi = '1';
    style.textContent = `
      .attendance-correction-toolbar{display:flex;flex-wrap:wrap;gap:10px;align-items:end;margin:16px 0;padding:14px;border:1px solid var(--app-border,#ddd);border-radius:14px;background:#fff}
      .attendance-correction-toolbar label{display:grid;gap:6px;margin:0;font-weight:800}
      .attendance-correction-toolbar input{width:100%;min-width:0;min-height:48px;padding:8px 10px;border:1px solid #ccc;border-radius:10px;font:inherit}
      .attendance-correction-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
      .attendance-correction-note{margin-top:6px;font-size:14px;line-height:1.45;color:#555}
      .attendance-correction-history{margin-top:6px;padding:8px 10px;border-radius:10px;background:#f5f5f1;font-size:14px;line-height:1.5}

      .attendance-correction-list{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
      .attendance-correction-group{display:grid;gap:8px;grid-template-columns:minmax(0,1fr)}
      .attendance-correction-group[hidden]{display:none}
      .attendance-correction-group h3{margin:0;padding:8px 12px;background:#edf5ef;color:#163c2b;border-radius:8px;font-size:15px;font-weight:700;line-height:1.5}
      .attendance-correction-event strong{font-variant-numeric:tabular-nums}
      .attendance-correction-list .attendance-row{display:grid;grid-template-columns:minmax(130px,.65fr) repeat(2,minmax(0,1fr));gap:12px;align-items:start;padding:10px 12px;border:1px solid var(--app-border,#ddd);border-radius:10px;background:#fff}
      .attendance-correction-list .attendance-person{display:grid;gap:4px;min-width:0;grid-column:auto;font-size:16px;line-height:1.4;overflow-wrap:anywhere}
      .attendance-correction-list .attendance-person span{font-size:13px;font-weight:400;color:#53675d}
      .attendance-correction-list .attendance-cell{min-width:0;padding:0;border:0;font-size:14px;line-height:1.4}
      .attendance-correction-event{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:baseline}
      .attendance-correction-event .eyebrow{margin:0;font-size:13px}
      .attendance-correction-list .attendance-cell strong{font-size:15px}
      .attendance-correction-list .attendance-correction-actions{margin-top:6px;gap:6px}
      .attendance-correction-list .button{min-height:36px;padding:5px 10px;font-size:14px;line-height:1.4}
      .attendance-correction-list .attendance-correction-note{margin:4px 0 0;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .attendance-correction-list .attendance-correction-history{margin:4px 0 0;padding:0;background:transparent;font-size:13px}
      .attendance-correction-history summary{cursor:pointer;min-height:24px}
      .attendance-correction-history ul{margin:4px 0;padding-left:20px;overflow-wrap:anywhere}
      .attendance-correction-feedback{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:25;width:max-content;max-width:min(520px,calc(100vw - 32px));margin:0;padding:10px 14px;border:1px solid var(--app-border,#ccc);border-radius:10px;background:#edf5ef;color:#163c2b;box-shadow:0 4px 20px #0002;font-size:14px;line-height:1.5;overflow-wrap:anywhere;pointer-events:none;box-sizing:border-box}
      .attendance-correction-feedback:empty{display:none}
      @media(max-width:760px){.attendance-correction-list .attendance-row{grid-template-columns:repeat(2,minmax(0,1fr))}.attendance-correction-list .attendance-person{grid-column:1/-1}.attendance-correction-list .button{min-height:44px}}
      @media(max-width:480px){.attendance-correction-list .attendance-row{grid-template-columns:minmax(0,1fr);gap:8px}.attendance-correction-list .attendance-person{grid-column:auto}.attendance-correction-list .attendance-cell+.attendance-cell{padding-top:8px;border-top:1px solid var(--app-border,#ddd)}}
      .attendance-correction-dialog{width:min(520px,calc(100vw - 28px));padding:0;border:0;border-radius:16px;box-shadow:0 20px 64px rgba(0,0,0,.24)}
      .attendance-correction-dialog::backdrop{background:rgba(15,23,42,.48)}
      .attendance-correction-dialog form{display:grid;gap:14px;padding:22px}
      .attendance-correction-dialog h2,.attendance-correction-dialog p{margin:0}
      .attendance-correction-dialog label{display:grid;gap:7px;font-weight:800}
      .attendance-correction-dialog input,.attendance-correction-dialog select,.attendance-correction-dialog textarea{width:100%;min-height:44px;padding:8px 10px;border:1px solid #bbb;border-radius:9px;background:#fff;font:inherit;box-sizing:border-box}
      .attendance-time-picker-field{display:grid;gap:8px;font-weight:800}
      .attendance-time-picker{display:grid;grid-template-columns:1fr auto 1fr;gap:8px;align-items:center}
      .attendance-time-picker__colon{font-size:24px;font-weight:900;text-align:center}
      .attendance-time-picker select{min-height:50px;font-size:18px;font-weight:800}
      .attendance-direct-time{border:1px solid #e1e5e2;border-radius:10px;padding:10px 12px;background:#fafbf9}
      .attendance-direct-time summary{cursor:pointer;font-weight:750;color:#53675d}
      .attendance-direct-time label{margin-top:10px}
      .attendance-correction-dialog textarea{min-height:96px;resize:vertical}
      .attendance-correction-dialog__actions{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap}
      .attendance-correction-dialog__error{min-height:1.4em;color:#9f1d1d;font-weight:700}
      @media(max-width:720px){.attendance-correction-toolbar{display:grid;grid-template-columns:1fr}.attendance-correction-toolbar .button{width:100%}}
    `;
    document.head.append(style);
  }

  async function correctionHistory(employeeUuid, workDate) {
    try {
      const history = await app().rpc('get_attendance_correction_history', {
        p_employee_uuid: employeeUuid,
        p_work_date: workDate
      });
      return Array.isArray(history) ? history : [];
    } catch {
      return [];
    }
  }

  function correctionActionButton(label, className = 'button button-quiet') {
    const button = node('button', label, className);
    button.type = 'button';
    return button;
  }

  function correctionErrorMessage(code) {
    return {
      DAY_STATUS_NOT_WORK: '정상 근무가 아닌 날짜입니다. 출근부에서 근태 상태를 확인하고, 실제 근무한 날이면 정상 근무로 변경한 뒤 시간을 보정해주세요.',
      CLOCK_IN_REQUIRED: '먼저 출근 시간을 등록해야 합니다.',
      CLOCK_OUT_EXISTS: '퇴근 기록이 남아 있어 출근만 무효 처리할 수 없습니다. 퇴근부터 정리해주세요.',
      CLOCK_OUT_BEFORE_CLOCK_IN: '퇴근 시간은 출근 시간보다 빠를 수 없습니다.',
      CLOCK_IN_AFTER_CLOCK_OUT: '출근 시간은 퇴근 시간보다 늦을 수 없습니다.',
      NOTHING_TO_INVALIDATE: '현재 무효 처리할 유효 기록이 없습니다.',
      ATTENDANCE_NOT_REQUIRED: '근태 기록 대상이 아닌 직원입니다.',
      OUTSIDE_EMPLOYMENT_PERIOD: '재직기간 밖의 날짜는 보정할 수 없습니다.',
      FORBIDDEN: '근태 보정 권한이 없습니다.',
      WORK_DATE_REQUIRED: '보정할 날짜를 선택해주세요.',
      INVALID_EVENT_TYPE: '출근 또는 퇴근 기록만 보정할 수 있습니다.',
      INVALID_CORRECTION_ACTION: '지원하지 않는 근태 보정 방식입니다.',
      CORRECTED_TIME_REQUIRED: '보정할 시간을 입력해주세요.',
      CORRECTED_TIME_DATE_MISMATCH: '선택한 날짜의 시간만 입력할 수 있습니다.',
      FUTURE_ATTENDANCE_TIME: '미래 시각은 근태 기록으로 입력할 수 없습니다.',
      INVALIDATED_TIME_MUST_BE_NULL: '무효 처리에는 별도 시간을 입력할 수 없습니다.',
      REASON_REQUIRED: '기존 기록을 변경하거나 무효화할 때는 사유를 5자 이상 입력해야 합니다.',
      EMPLOYEE_NOT_FOUND: '직원 정보를 찾을 수 없습니다. 출근부를 다시 불러와주세요.'
    }[code] || `근태 보정을 처리하지 못했습니다${code ? ` (${code})` : ''}.`;
  }

  function openCorrectionDialog({ workDate, eventType, action, currentRecord, onSave }) {
    return new Promise(resolve => {
      const isSetTime = action === 'set_time';
      const isMissingBackfill = isSetTime && !currentRecord?.event_at;
      const defaultTime = currentRecord?.event_at && kstDate(currentRecord.event_at) === workDate
        ? kstTime(currentRecord.event_at)
        : eventType === 'clock_in' ? '09:00' : '18:00';
      const dialog = document.createElement('dialog');
      dialog.className = 'attendance-correction-dialog app-authoring-dialog';
      dialog.setAttribute('aria-labelledby', 'attendance-correction-dialog-title');
      const form = document.createElement('form');
      form.classList.add('app-authoring');
      form.method = 'dialog';
      const title = node('h2', isSetTime
        ? `${eventType === 'clock_in' ? '출근' : '퇴근'} 시간 ${isMissingBackfill ? '추가' : '정정'}`
        : `${eventType === 'clock_in' ? '출근' : '퇴근'} 기록 무효 처리`);
      title.id = 'attendance-correction-dialog-title';
      form.append(title);
      form.append(node('p', isMissingBackfill
        ? '누락 시간을 수기 입력합니다. 입력자와 입력시각은 자동 기록되며, 원본 근거는 변경하지 않습니다.'
        : '원본 기록은 삭제하지 않고 append-only 보정 이력을 추가합니다.'));

      let timeInput = null;
      let hourSelect = null;
      let minuteSelect = null;
      if (isSetTime) {
        const [defaultHour, defaultMinute] = defaultTime.split(':');
        const pickerField = node('div', null, 'attendance-time-picker-field');
        pickerField.append(node('span', `${eventType === 'clock_in' ? '출근' : '퇴근'} 시간 선택`));
        const picker = node('div', null, 'attendance-time-picker');

        hourSelect = document.createElement('select');
        hourSelect.name = 'corrected-hour';
        hourSelect.setAttribute('aria-label', '시 선택');
        for (let hour = 0; hour < 24; hour += 1) {
          const value = String(hour).padStart(2, '0');
          hourSelect.append(new Option(`${value}시`, value, false, value === defaultHour));
        }

        minuteSelect = document.createElement('select');
        minuteSelect.name = 'corrected-minute';
        minuteSelect.setAttribute('aria-label', '분 선택');
        for (let minute = 0; minute < 60; minute += 1) {
          const value = String(minute).padStart(2, '0');
          minuteSelect.append(new Option(`${value}분`, value, false, value === defaultMinute));
        }

        picker.append(hourSelect, node('span', ':', 'attendance-time-picker__colon'), minuteSelect);
        pickerField.append(picker);

        const direct = document.createElement('details');
        direct.className = 'attendance-direct-time';
        const summary = document.createElement('summary');
        summary.textContent = '직접 입력이 필요한 경우 (HH:MM)';
        const directLabel = node('label', '시간 직접 입력');
        timeInput = document.createElement('input');
        timeInput.type = 'time';
        timeInput.name = 'corrected-time';
        timeInput.value = defaultTime;
        directLabel.append(timeInput);
        direct.append(summary, directLabel);
        pickerField.append(direct);

        const syncDirectInput = () => {
          timeInput.value = `${hourSelect.value}:${minuteSelect.value}`;
        };
        hourSelect.addEventListener('change', syncDirectInput);
        minuteSelect.addEventListener('change', syncDirectInput);
        timeInput.addEventListener('input', () => {
          const match = String(timeInput.value || '').match(TIME_VALUE_PATTERN);
          if (!match) return;
          hourSelect.value = match[1];
          minuteSelect.value = match[2];
        });

        form.append(pickerField);
      }

      let reasonInput = null;
      if (!isMissingBackfill) {
        const reasonLabel = node('label', isSetTime ? '시간 변경 사유 (5자 이상)' : '무효 처리 사유 (5자 이상)');
        reasonInput = document.createElement('textarea');
        reasonInput.name = 'reason';
        reasonInput.minLength = 5;
        reasonInput.maxLength = 300;
        reasonInput.required = true;
        reasonInput.placeholder = '변경 또는 무효 처리 사유를 입력하세요.';
        reasonLabel.append(reasonInput);
        form.append(reasonLabel);
      }

      const error = node('p', '', 'attendance-correction-dialog__error');
      error.setAttribute('aria-live', 'polite');
      form.append(error);
      const actions = node('div', null, 'attendance-correction-dialog__actions');
      const cancel = correctionActionButton('취소');
      cancel.addEventListener('click', () => dialog.close('cancel'));
      const submit = correctionActionButton(isSetTime ? '보정 저장' : '무효 처리', 'button');
      submit.type = 'submit';
      submit.value = 'save';
      actions.append(cancel, submit);
      form.append(actions);
      dialog.append(form);
      document.body.append(dialog);

      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (submit.disabled) return;
        if (event.submitter?.value !== 'save') return;
        const timeValue = isSetTime ? `${hourSelect?.value || ''}:${minuteSelect?.value || ''}` : '';
        const reason = reasonInput?.value.trim() || null;
        if (isSetTime && !TIME_VALUE_PATTERN.test(timeValue)) {
          event.preventDefault();
          error.textContent = '시간을 시·분 선택에서 골라주세요.';
          hourSelect?.focus();
          return;
        }
        if (!isMissingBackfill && (!reason || reason.length < 5)) {
          event.preventDefault();
          error.textContent = '기존 기록을 변경하거나 무효화할 때는 사유를 5자 이상 입력해야 합니다.';
          reasonInput?.focus();
          return;
        }
        submit.disabled = true;
        cancel.disabled = true;
        error.textContent = '저장 중입니다…';
        try {
          await onSave({ correctedEventAt: isSetTime ? isoForKstInput(workDate, timeValue) : null, reason, isMissingBackfill });
          dialog.close('save');
        } catch (saveError) {
          error.textContent = saveError.message || '저장하지 못했습니다. 입력을 확인하고 다시 시도해주세요.';
        } finally {
          submit.disabled = false;
          cancel.disabled = false;
        }
      });
      dialog.addEventListener('cancel', event => { if (submit.disabled) event.preventDefault(); });
      dialog.addEventListener('close', () => {
        const saved = dialog.returnValue === 'save';
        const value = saved ? {
          correctedEventAt: isSetTime ? isoForKstInput(workDate, `${hourSelect.value}:${minuteSelect.value}`) : null,
          reason: reasonInput?.value.trim() || null,
          isMissingBackfill
        } : null;
        dialog.remove();
        resolve(value);
      }, { once: true });
      dialog.showModal();
      (hourSelect || reasonInput || submit).focus();
    });
  }

  async function createCorrection({ employeeUuid, workDate, eventType, action, currentRecord, notify = true }) {
    if (!canCorrect()) return false;
    const input = await openCorrectionDialog({
      workDate, eventType, action, currentRecord,
      onSave: async input => {
        if (!canCorrect()) throw new Error(correctionErrorMessage('FORBIDDEN'));
        const result = await app().rpc('create_attendance_correction', {
          p_employee_uuid: employeeUuid,
          p_work_date: workDate,
          p_event_type: eventType,
          p_action: action,
          p_corrected_event_at: input.correctedEventAt,
          p_reason: input.reason
        });
        if (!result?.ok) throw new Error(correctionErrorMessage(result?.code));
      }
    });
    if (!input) return false;
    if (notify) window.alert(input.isMissingBackfill ? '누락 시간을 저장했습니다. 입력자와 입력시각은 자동 기록됩니다.' : '근태 보정 이력을 저장했습니다. 원본 기록은 그대로 보존됩니다.');
    return true;
  }

  async function correctionRoster(rows, context) {
    // Only the attendance response determines who appears on the selected date.
    if (context?.positions?.length && !window.TaejangEmployeeViews) {
      await import('./employee-management-views.js').catch(() => null);
    }
    const views = window.TaejangEmployeeViews;
    const roster = window.TaejangAttendanceRosterSort;
    if (!views || !context?.positions?.length || !Array.isArray(context.employees)) {
      const sorted = roster.sortRows(rows, roster.positionOrders(context));
      return roster.groupRows(sorted).flatMap(group =>
        group.rows.map(row => ({ row, title: group.label })));
    }
    const employees = new Map(context.employees.map(employee => [employee.id, employee]));
    const ranks = views.positionRanks(context.positions);
    const group = views.listGroup(ranks);
    const items = rows.map(row => {
      const employee = employees.get(row.employee_uuid);
      const shift = { morning: '오전반', afternoon: '오후반' }[row.roster_group]
        || ['오전반', '오후반'].find(label => row.groups?.includes(label));
      return { ...employee, row, id: row.employee_uuid, employee_id: employee?.employee_id || row.employee_id,
        work_shift: shift || (row.roster_group === 'unassigned' ? '근무반 미지정' : employee?.work_shift) };
    });
    return views.sortEmployees(items, context.positions).map(employee => {
      const position = ranks.get(employee.position_id);
      const issue = views.positionIssue(employee, ranks);
      const title = issue ? '직책 확인 필요' : views.shiftTitle(employee, group(position)) || position.name;
      return { row: employee.row, title: employee.employment_status === 'departed' ? '퇴직 직원 · ' + title : title,
        positionName: !issue && position.code === 'task_field_lead' ? position.name : '' };
    });
  }

  async function openCorrectionScreen(employeeNumber) {
    if (!canCorrect()) return;
    const main = document.getElementById('dashboard-main');
    if (!main) return;
    document.getElementById('desktop-app-shell')?.classList.remove('sidebar-open');
    document.getElementById('sidebar-toggle')?.setAttribute('aria-expanded', 'false');
    document.getElementById('desktop-page-title').textContent = '근태 보정';
    main.hidden = false;

    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());
    const toolbar = node('section', null, 'attendance-correction-toolbar');
    const label = node('label', '확인 날짜');
    const dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.value = today;
    label.append(dateInput);
    const loadButton = correctionActionButton('출근부 조회', 'button');
    const searchLabel = node('label', '직원 찾기');
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = '이름 또는 사번';
    if (typeof employeeNumber === 'string') search.value = employeeNumber;
    searchLabel.append(search);
    toolbar.append(label, loadButton, searchLabel);

    const intro = node('header', null, 'dashboard-intro');
    intro.append(
      node('p', '근태 보정 권한', 'eyebrow'),
      node('h2', '근태 기록 보정'),
      node('p', '누락 출퇴근 추가, 시간 정정, 잘못된 기록 무효 처리를 합니다. GPS 원본 기록은 삭제하거나 덮어쓰지 않습니다.')
    );
    const back = correctionActionButton('대시보드로');
    back.addEventListener('click', () => {
      if (window.TaejangDashboard?.returnToDashboard) return window.TaejangDashboard.returnToDashboard();
      document.dispatchEvent(new CustomEvent('taejang-dashboard-refresh'));
    });
    intro.append(back);
    const feedback = node('p', '', 'attendance-correction-feedback');
    feedback.setAttribute('role', 'status');
    feedback.setAttribute('aria-live', 'polite');
    const list = node('section', null, 'attendance-list attendance-correction-list');
    main.replaceChildren(intro, toolbar, feedback, list);
    const noMatch = node('p', '해당 이름이나 사번이 없습니다.', 'empty');
    function filterRows() {
      const term = search.value.trim().toLowerCase();
      const cards = list.querySelectorAll('.attendance-row');
      let visible = 0;
      for (const card of cards) {
        const match = card.querySelector('.attendance-person').textContent.toLowerCase().includes(term);
        card.style.display = match ? '' : 'none';
        if (match) visible++;
      }
      for (const section of list.querySelectorAll('.attendance-correction-group')) {
        const count = [...section.querySelectorAll('.attendance-row')].filter(card => card.style.display !== 'none').length;
        section.hidden = !count;
        section.querySelector('h3').textContent = section.dataset.title + ' · ' + count + '명';
      }
      if (cards.length && !visible) {
        noMatch.textContent = employeeNumber && search.value === employeeNumber
          ? '선택한 날짜의 명단에 없습니다. 입사일과 근태 대상 여부를 확인하세요. 이미 확정한 날은 재개방이 필요할 수 있습니다.'
          : '해당 이름이나 사번이 없습니다.';
        list.append(noMatch);
      }
      else noMatch.remove();
    }
    search.addEventListener('input', filterRows);
    let version = 0;

    const makeRow = (row, workDate, history, positionName) => {
      const line = node('article', null, 'attendance-row attendance-correction-row');
      line.dataset.employeeUuid = row.employee_uuid;
      const person = node('div', null, 'attendance-person');
      person.append(node('strong', row.display_name || '직원'), node('span', row.employee_id || '직원번호 없음'));
      if (positionName) person.append(node('span', positionName));
      const dayStatus = row.attendance_status?.status || 'work';
      const isWork = dayStatus === 'work';
      if (!isWork) {
        const dayLabel = {
          paid_leave: '유급휴가·월차', unpaid_absence: '무급 결근',
          paid_holiday: '유급공휴일', off: '근태 대상 아님',
          out_of_scope: '근태 대상 아님', blank: '상태 미확인', review_required: '상태 확인 필요'
        }[dayStatus] || '상태 확인 필요';
        person.append(node('span', dayLabel));
        const guidance = node('p', '시간 보정 전 출근부에서 근태 상태를 확인해주세요.', 'attendance-correction-note');
        guidance.style.whiteSpace = 'normal';
        person.append(guidance);
        const openAttendance = correctionActionButton('근태 상태 확인');
        openAttendance.addEventListener('click', async () => {
          if (window.TaejangAttendanceAdmin?.openAttendance) {
            await window.TaejangAttendanceAdmin.openAttendance(workDate);
          } else {
            feedback.textContent = '출근부 메뉴에서 같은 날짜의 근태 상태를 확인해주세요.';
          }
        });
        person.append(openAttendance);
      }
      line.append(person);
      for (const [eventType, labelText] of [['clock_in', '출근'], ['clock_out', '퇴근']]) {
        const record = row[eventType];
        const cell = node('div', null, 'attendance-cell');
        const heading = node('div', null, 'attendance-correction-event');
        heading.append(node('span', labelText, 'eyebrow'), node('strong', (record?.event_at ? kstTime(record.event_at) : '-') + ' · ' + (isWork ? statusLabel(record) : '시간 보정 제외')));
        cell.append(heading);
        const actions = node('div', null, 'attendance-correction-actions');
        const bindAction = (action, text) => {
          const button = correctionActionButton(text);
          button.dataset.correctionAction = eventType + '-' + action;
          button.addEventListener('click', async () => {
            if (line.dataset.busy === 'true') return;
            line.dataset.busy = 'true';
            line.setAttribute('aria-busy', 'true');
            const selectedVersion = version;
            const workspace = main.closest('.app-workspace');
            const scroller = workspace && /auto|scroll/.test(getComputedStyle(workspace).overflowY) ? workspace : document.scrollingElement;
            const dialogScroll = scroller.scrollTop;
            let saved = false;
            try {
              saved = await createCorrection({ employeeUuid: row.employee_uuid, workDate, eventType, action, currentRecord: record, notify: false });
              if (!list.isConnected || version !== selectedVersion) return;
              scroller.scrollTo({ top: dialogScroll, behavior: 'instant' });
              if (!saved) return;
              feedback.textContent = row.display_name + ' · ' + labelText + ' 보정을 저장했습니다. 원본 기록은 그대로 보존됩니다.';
              // The existing RPC returns a whole day. Keep every other DOM row
              // and only replace the employee whose effective record changed.
              const data = await app().rpc('get_attendance_admin_today', { p_work_date: workDate });
              const updated = data?.rows?.find(item => item.employee_uuid === row.employee_uuid);
              if (!updated) throw new Error('UPDATED_EMPLOYEE_NOT_FOUND');
              const updatedHistory = await correctionHistory(row.employee_uuid, workDate);
              if (!list.isConnected || version !== selectedVersion || dateInput.value !== workDate) return;
              const top = line.getBoundingClientRect().top;
              const scroll = scroller.scrollTop;
              const opened = [...line.querySelectorAll('details[open]')].map(el => el.dataset.eventType);
              const replacement = makeRow(updated, workDate, updatedHistory, positionName);
              replacement.querySelectorAll('details').forEach(el => { el.open = opened.includes(el.dataset.eventType); });
              line.replaceWith(replacement);
              filterRows();
              const focus = [...replacement.querySelectorAll('button')].find(el => el.dataset.correctionAction === button.dataset.correctionAction) || replacement.querySelector('button');
              focus?.focus({ preventScroll: true });
              scroller.scrollTo({ top: scroll + replacement.getBoundingClientRect().top - top, behavior: 'instant' });
            } catch (error) {
              if (!list.isConnected || version !== selectedVersion) return;
              if (saved) {
                // A successful append must never be retried as another write
                // merely because the subsequent read failed.
                line.dataset.stale = 'true';
                feedback.textContent = row.display_name + ' · 저장은 완료됐지만 화면을 갱신하지 못했습니다. 다시 저장하지 말고 출근부 조회를 눌러주세요.';
              } else {
                feedback.textContent = error.message || '근태 보정을 처리하지 못했습니다.';
              }
            } finally {
              line.dataset.busy = 'false';
              line.setAttribute('aria-busy', 'false');
              if (line.dataset.stale === 'true') line.querySelectorAll('button').forEach(el => { el.disabled = true; });
            }
          });
          actions.append(button);
        };
        if (isWork) {
          bindAction('set_time', record?.event_at ? '시간 정정' : '누락 시간 추가');
          if (record?.event_at) bindAction('invalidate', '무효 처리');
        }
        cell.append(actions);
        const related = history.filter(item => item.event_type === eventType);
        if (related.length) {
          const details = node('details', null, 'attendance-correction-history');
          details.dataset.eventType = eventType;
          const summary = node('summary', '보정 이력 ' + related.length + '건 · 보기/숨기기');
          const entries = node('ul');
          related.forEach(item => entries.append(node('li', (item.corrected_event_at ? kstTime(item.corrected_event_at) + ' · ' : '') + (item.reason || '누락 시간 추가'))));
          details.append(summary, entries);
          cell.append(details);
        }
        const reason = record?.correction_reason || related[0]?.reason;
        if (reason) {
          const note = node('p', '최근 보정: ' + reason, 'attendance-correction-note');
          note.title = note.textContent;
          cell.append(note);
        }
        line.append(cell);
      }
      return line;
    };

    const render = async () => {
      const workDate = dateInput.value;
      if (!workDate) return;
      const selectedVersion = ++version;
      feedback.textContent = '';
      list.replaceChildren(node('p', '출근부를 불러오고 있습니다.', 'message'));
      try {
        const contextPromise = (app().can?.('employee.view_all') || app().can?.('employee.view_scoped'))
          ? app().rpc('get_employee_management_context').catch(() => null)
          : Promise.resolve(null);
        const [data, context] = await Promise.all([
          app().rpc('get_attendance_admin_today', { p_work_date: workDate }),
          contextPromise
        ]);
        const rows = await correctionRoster(Array.isArray(data?.rows) ? data.rows : [], context);
        const fragment = document.createDocumentFragment();
        let section;
        for (let start = 0; start < rows.length; start += 4) {
          if (!list.isConnected || selectedVersion !== version) return;
          const group = rows.slice(start, start + 4);
          const histories = await Promise.all(group.map(({ row }) => correctionHistory(row.employee_uuid, workDate)));
          group.forEach(({ row, title, positionName }, index) => {
            if (section?.dataset.title !== title) {
              section = node('section', null, 'attendance-correction-group');
              section.dataset.title = title;
              section.append(node('h3', title));
              fragment.append(section);
            }
            section.append(makeRow(row, workDate, histories[index], positionName));
          });
        }
        if (!list.isConnected || selectedVersion !== version) return;
        list.replaceChildren(fragment);
        filterRows();
        if (!rows.length) list.append(node('p', '이 날짜에 현재 근태 대상 직원이 없습니다.', 'empty'));
      } catch {
        if (list.isConnected && selectedVersion === version) list.replaceChildren(node('p', '출근부를 불러오지 못했습니다.', 'message error'));
      }
    };

    loadButton.addEventListener('click', render);
    dateInput.addEventListener('change', render);
    await render();
  }

  function addCorrectionNavigation() {
    // Compatibility no-op. Sidebar ownership belongs to dashboard-shell.
  }

  document.addEventListener('taejang-app-ready', injectStyles);
  async function addMissingTime({ employeeUuid, workDate, eventType }) {
    return createCorrection({
      employeeUuid,
      workDate,
      eventType,
      action: 'set_time',
      currentRecord: null
    });
  }

  window.TaejangAttendanceIntegrity = { openCorrectionScreen, addMissingTime, addCorrectionNavigation };
})();
