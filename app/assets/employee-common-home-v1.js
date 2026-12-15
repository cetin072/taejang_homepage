(() => {
  'use strict';

  const STORAGE_KEY = 'taejang-role-simulation-v1';
  const ALL_EMPLOYEE_HOME_ROLES = new Set(['general_worker', 'promotion_staff', 'promotion_lead', 'operations_manager']);
  const ROLE_LABELS = {
    general_worker: '일반직원',
    operations_manager: '운영총괄',
    promotion_staff: '홍보직원',
    promotion_lead: '운영팀장'
  };
  const attempts = { clock_in: 0, clock_out: 0 };
  const lastFailure = { clock_in: null, clock_out: null };
  const lastPosition = { clock_in: null, clock_out: null };
  const attendanceInFlight = { clock_in: false, clock_out: false };
  let switching = false;
  let qaClockInAt = null;
  let qaClockOutAt = null;

  const app = () => window.TaejangApp;
  const context = () => app()?.getContext?.() || {};
  const route = () => app()?.getRoute?.();
  const isPreviewMode = () => Boolean(context()?.role_simulation?.active);
  const canQaAttendance = () => Boolean(app()?.can?.('attendance.qa_validate'));
  const node = (tag, text, className) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  };
  const formatTime = value => value ? new Intl.DateTimeFormat('ko-KR', {
    hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul'
  }).format(new Date(value)) : '';

  function injectStyles() {
    if (document.querySelector('style[data-employee-common-home]')) return;
    const style = document.createElement('style');
    style.dataset.employeeCommonHome = '1';
    style.textContent = `
      body.employee-home-mode { background:#f6f6f2; overflow-y:auto !important; overflow-x:hidden; }
      body.employee-home-mode .staff-shell { width:min(100%,560px); margin:0 auto; padding:0 16px 32px; }
      body.employee-home-mode .staff-header { min-height:68px; position:sticky; top:0; z-index:20; background:rgba(246,246,242,.96); backdrop-filter:blur(10px); }
      body.employee-home-mode .staff-brand { font-size:24px; font-weight:900; text-decoration:none; }
      .employee-common-home { display:grid; gap:18px; padding:10px 0 36px; }
      .employee-common-hero { padding:8px 2px 2px; }
      .employee-common-hero .employee-date { margin:0 0 4px; font-size:17px; font-weight:800; color:#555; }
      .employee-common-hero h1 { margin:0; font-size:30px; line-height:1.25; letter-spacing:-.03em; }
      .employee-card { background:#fff; border:1px solid #deded7; border-radius:20px; padding:20px; box-shadow:0 8px 26px rgba(0,0,0,.045); }
      .employee-card h2 { margin:0 0 10px; font-size:23px; line-height:1.3; }
      .employee-card p { font-size:18px; line-height:1.55; }
      .employee-attendance-state { margin:8px 0 16px; font-size:19px; font-weight:800; }
      .employee-time { display:block; margin-top:5px; font-size:28px; font-weight:900; }
      .employee-primary-button,.employee-secondary-button { width:100%; min-height:68px; border-radius:16px; border:0; font:inherit; font-size:21px; font-weight:900; cursor:pointer; }
      .employee-primary-button { background:#173f31; color:#fff; }
      .employee-secondary-button { margin-top:10px; background:#eee; color:#171717; }
      .employee-primary-button:disabled,.employee-secondary-button:disabled { opacity:.55; cursor:not-allowed; }
      .employee-message { margin:12px 0 0; padding:14px; border-radius:14px; background:#f2f2ed; font-size:17px; line-height:1.5; font-weight:700; }
      .employee-message.error { background:#fff0ed; }
      .employee-message.success { background:#eef7f1; }
      .employee-preview-badge,.employee-qa-badge { margin:8px 0 12px; padding:9px 12px; border-radius:999px; font-size:15px; font-weight:900; text-align:center; }
      .employee-preview-badge { background:#fff4d8; color:#6b5314; }
      .employee-qa-badge { background:#e8f1ec; color:#214b35; }
      .employee-notice-list { display:grid; gap:12px; }
      .employee-notice { padding:16px; border:1px solid #e3e3dd; border-radius:16px; background:#fff; }
      .employee-notice strong { display:block; font-size:20px; line-height:1.4; }
      .employee-notice p { margin:8px 0 0; font-size:17px; }
      .employee-notice-badge { display:inline-block; margin-bottom:7px; font-size:15px; font-weight:900; }
      .employee-ack-button { width:100%; min-height:58px; margin-top:12px; border:0; border-radius:14px; font:inherit; font-size:19px; font-weight:900; background:#173f31; color:#fff; }
      .employee-acknowledged { margin-top:10px; font-size:17px; font-weight:900; }
      .employee-footer-note { margin:0; text-align:center; color:#666; font-size:15px; line-height:1.5; }
      .employee-role-switch-grid { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
      .employee-role-switch-grid button { min-height:52px; border:1px solid #d8d8d1; border-radius:13px; background:#fff; font:inherit; font-weight:900; }
      .employee-role-switch-grid button[aria-pressed="true"] { background:#173f31; color:#fff; border-color:#173f31; }
      .employee-dashboard-return { min-height:42px !important; }
      @media(min-width:761px){body.employee-home-mode .staff-shell{padding-left:24px;padding-right:24px}.employee-common-home{padding-top:20px}}
    `;
    document.head.append(style);
  }

  async function switchSimulation(roleCode) {
    if (switching) return;
    switching = true;
    try {
      await app().rpc('set_role_simulation_mode', { p_role_code: roleCode });
      if (roleCode) sessionStorage.setItem(STORAGE_KEY, roleCode);
      else sessionStorage.removeItem(STORAGE_KEY);
      window.location.reload();
    } catch (error) {
      switching = false;
      window.alert(app()?.friendlyError?.(error) || '권한 화면을 전환하지 못했습니다.');
    }
  }

  function makeSimulationCard() {
    const simulation = context()?.role_simulation;
    if (!simulation?.can_switch) return null;
    const card = node('section', null, 'employee-card');
    card.dataset.employeeSimulationCard = '1';
    card.append(node('h2', '화면 미리보기'));
    card.append(node(
      'p',
      simulation.active
        ? `${ROLE_LABELS[simulation.role_code] || simulation.role_code} 화면 미리보기 중입니다. 실제 직원 근태 기록은 변경하지 않습니다.`
        : '개발 중 역할별 직원 화면을 확인하는 미리보기입니다. 실제 근태 기록과 분리됩니다.'
    ));
    const grid = node('div', null, 'employee-role-switch-grid');
    const active = simulation.active ? simulation.role_code : null;
    [
      ['일반직원', 'general_worker'],
      ['홍보직원', 'promotion_staff'],
      ['운영팀장', 'promotion_lead'],
      ['운영총괄 복귀', null]
    ].forEach(([label, code]) => {
      const button = node('button', label);
      button.type = 'button';
      button.setAttribute('aria-pressed', String(code ? active === code : !active));
      button.addEventListener('click', () => switchSimulation(code));
      grid.append(button);
    });
    card.append(grid);
    return card;
  }

  function injectGeneralWorkerDesktopSimulationButton() {
    const simulation = context()?.role_simulation;
    if (!simulation?.can_switch || simulation.active) return;
    const switcher = document.querySelector('[data-role-simulation-switcher]');
    if (!switcher || switcher.querySelector('[data-general-worker-simulation]')) return;
    const button = node('button', '일반직원 보기', 'button button-quiet');
    button.type = 'button';
    button.dataset.generalWorkerSimulation = '1';
    button.dataset.roleSimulationButton = 'general_worker';
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => switchSimulation('general_worker'));
    switcher.prepend(button);
  }

  function showEmployeeHome() {
    injectStyles();
    const home = buildHome();
    const shell = document.getElementById('desktop-app-shell');
    if (!home || !shell) return;
    shell.hidden = true;
    home.hidden = false;
    document.body.classList.add('employee-home-mode');
    // The desktop sidebar shell intentionally locks body scrolling.
    // Employee home lives outside that shell, so it must use normal page scrolling.
    document.body.classList.remove('desktop-app-mode');
    home.scrollIntoView({ block: 'start' });
    void Promise.all([loadAttendance(), loadNotices()]);
  }

  function showRoleDashboard() {
    const home = document.getElementById('employee-common-home');
    const shell = document.getElementById('desktop-app-shell');
    if (!home || !shell) return;
    home.hidden = true;
    document.body.classList.remove('employee-home-mode');
    document.body.classList.toggle('desktop-app-mode', route() !== 'general_worker');
    shell.hidden = false;
    if (window.TaejangDashboard?.returnToDashboard) return window.TaejangDashboard.returnToDashboard();
    document.dispatchEvent(new CustomEvent('taejang-dashboard-refresh'));
    document.getElementById('dashboard-main')?.scrollIntoView({ block: 'start' });
  }

  function installDashboardReturn() {
    const actions = document.querySelector('.app-user-actions');
    if (!actions || actions.querySelector('[data-employee-home-return]')) return;
    const button = node('button', '직원 홈', 'button button-quiet employee-dashboard-return');
    button.type = 'button';
    button.dataset.employeeHomeReturn = '1';
    button.addEventListener('click', showEmployeeHome);
    actions.prepend(button);
  }

  function openOrganization(home) {
    if (home.querySelector('dialog.org-home-dialog')) return;
    const dialog = node('dialog', null, 'org-home-dialog');
    dialog.setAttribute('aria-label', '조직도');
    const chart = node('section', null, 'employee-organization');
    dialog.append(chart);
    home.append(dialog);
    dialog.addEventListener('close', () => {
      dialog.remove();
      const url = new URL(location.href);
      if (url.searchParams.get('view') === 'employee.organization') {
        url.searchParams.delete('view');
        history.replaceState(history.state, '', url);
      }
      home.querySelector('[data-org-home]')?.focus();
    }, {once:true});
    dialog.showModal();
    if (window.TaejangEmployeeOrganization) {
      void window.TaejangEmployeeOrganization.open(chart, () => dialog.close(), '직원 홈으로');
    } else {
      const close = node('button', '닫기', 'button');
      close.onclick = () => dialog.close();
      chart.append(node('p', '조직도를 불러오지 못했습니다. 새로고침해 주세요.'), close);
    }
  }

  function buildHome() {
    let home = document.getElementById('employee-common-home');
    if (home) return home;
    home = node('section', null, 'employee-common-home');
    home.id = 'employee-common-home';
    home.setAttribute('aria-label', '태장 직원 홈');

    const hero = node('header', null, 'employee-common-hero');
    hero.append(
      node('p', new Intl.DateTimeFormat('ko-KR', { dateStyle: 'full', timeZone: 'Asia/Seoul' }).format(new Date()), 'employee-date'),
      node('h1', `${context().display_name || '직원'}님, 안녕하세요`)
    );
    const organization = node('button', '조직도', 'button button-quiet');
    organization.type = 'button';
    organization.dataset.orgHome = '1';
    organization.onclick = () => openOrganization(home);
    if (context().can_view_org_chart === true) hero.append(organization);
    home.append(hero);

    const simulationCard = makeSimulationCard();
    if (simulationCard) home.append(simulationCard);

    const install = window.TaejangPwaInstall?.makeInstallCard?.();
    if (install) home.append(install);

    const attendance = node('section', null, 'employee-card');
    attendance.id = 'employee-attendance-card';
    home.append(attendance);

    const currentRoute = route();
    if (currentRoute !== 'general_worker') {
      const work = node('section', null, 'employee-card');
      work.append(node('h2', '내 업무'));
      const copy = currentRoute === 'operations_manager'
        ? '출퇴근과 공지를 확인한 뒤 운영 업무 화면으로 돌아갈 수 있습니다.'
        : currentRoute === 'promotion_lead'
        ? '홍보 검토와 출근부 관리가 필요할 때 업무 화면을 여세요.'
        : '홍보자료를 작성하거나 보완 요청을 확인할 때 업무 화면을 여세요.';
      work.append(node('p', copy));
      const workButton = node('button', currentRoute === 'operations_manager' || currentRoute === 'promotion_lead' ? '운영팀 업무 열기' : '홍보 업무 열기', 'employee-primary-button');
      workButton.type = 'button';
      workButton.addEventListener('click', showRoleDashboard);
      work.append(workButton);
      home.append(work);
    }

    const notices = node('section', null, 'employee-card');
    notices.id = 'employee-notice-card';
    notices.append(node('h2', '꼭 확인하세요'), node('div', null, 'employee-notice-list'));
    home.append(notices, node('p', '위치는 출근·퇴근 버튼을 누르는 순간에만 확인합니다.', 'employee-footer-note'));

    document.querySelector('.staff-shell')?.append(home);
    return home;
  }

  function setMessage(card, text, kind = '') {
    let box = card?.querySelector('.employee-message');
    if (!box && card) { box = node('p', '', 'employee-message'); card.append(box); }
    if (!box) return;
    box.className = `employee-message${kind ? ` ${kind}` : ''}`;
    box.textContent = text;
  }

  function failureCode(error) {
    if (typeof error?.code === 'string') return error.code;
    if (error?.code === 1) return 'PERMISSION_DENIED';
    if (error?.code === 2) return 'POSITION_UNAVAILABLE';
    if (error?.code === 3) return 'TIMEOUT';
    return 'POSITION_UNAVAILABLE';
  }

  function allowException(eventType, card) {
    const code = lastFailure[eventType];
    if (!['POSITION_UNAVAILABLE', 'TIMEOUT', 'LOCATION_UNCERTAIN'].includes(code) || attempts[eventType] < 2) return;
    if (card.querySelector('[data-employee-exception-request]')) return;
    const button = node('button', '관리자 확인 요청', 'employee-secondary-button');
    button.type = 'button';
    button.dataset.employeeExceptionRequest = '1';
    button.addEventListener('click', async () => {
      button.disabled = true;
      const pos = lastPosition[eventType];
      try {
        const result = await app().rpc('request_attendance_exception', {
          p_event_type: eventType,
          p_failure_code: code,
          p_latitude: pos?.coords?.latitude ?? null,
          p_longitude: pos?.coords?.longitude ?? null,
          p_accuracy_m: pos?.coords?.accuracy ?? null
        });
        if (!result?.ok && result?.code !== 'EXCEPTION_PENDING') throw new Error(result?.code || 'REQUEST_FAILED');
        setMessage(card, '관리자에게 한 번만 확인을 요청했습니다. 추가 요청은 필요하지 않습니다.', 'success');
        button.remove();
        await loadAttendance();
      } catch (error) {
        setMessage(card, error.message === 'LOCATION_PERMISSION_REQUIRED' ? '휴대폰의 위치 권한을 먼저 켜주세요.' : '관리자 확인 요청을 처리하지 못했습니다.', 'error');
        button.disabled = false;
      }
    });
    card.append(button);
  }

  async function attemptAttendance(eventType, card, { qaMode = false } = {}) {
    if (isPreviewMode()) {
      setMessage(card, '화면 미리보기에서는 실제 출퇴근을 기록하지 않습니다. 운영총괄 화면의 기능 검수에서 GPS를 확인하세요.');
      return;
    }
    if (attendanceInFlight[eventType]) return;
    attendanceInFlight[eventType] = true;
    const mainButton = card.querySelector('[data-employee-attendance-action]');
    if (mainButton) mainButton.disabled = true;
    attempts[eventType] += 1;
    setMessage(card, '위치 확인을 시작합니다.');
    let stage = 'location';
    try {
      const latest = await app().rpc('get_my_attendance_today');
      const position = !qaMode && (latest.remote_work === true || latest.field_work?.[eventType] === true) ? null : await window.TaejangAttendanceLocation.getBestPosition({
        onStage: stage => setMessage(card, stage === 'improving' ? '위치 정확도를 확인하고 있습니다.' : '현재 위치를 확인하고 있습니다.')
      });
      lastPosition[eventType] = position;
      stage = 'server';
      setMessage(card, qaMode
        ? '검수 서버에서 GPS·근무일·출입 위치를 확인하고 있습니다.'
        : '서버에 출근·퇴근 기록을 확인하고 있습니다.');

      const result = qaMode
        ? await app().rpc('qa_validate_attendance_event', {
            p_event_type: eventType,
            p_latitude: position?.coords?.latitude ?? null,
            p_longitude: position?.coords?.longitude ?? null,
            p_accuracy_m: position?.coords?.accuracy ?? null,
            p_has_qa_clock_in: Boolean(qaClockInAt)
          })
        : await app().rpc('record_attendance_event', {
            p_event_type: eventType,
            p_latitude: position?.coords?.latitude ?? null,
            p_longitude: position?.coords?.longitude ?? null,
            p_accuracy_m: position?.coords?.accuracy ?? null
          });

      if (qaMode) {
        if (result?.ok) {
          if (result?.writes_attendance !== false) throw new Error('QA_WRITE_GUARD_FAILED');
          attempts[eventType] = 0;
          lastFailure[eventType] = null;
          const checkedAt = result.server_time || new Date().toISOString();
          if (eventType === 'clock_in') qaClockInAt = checkedAt;
          else qaClockOutAt = checkedAt;
          renderQaAttendance(card);
          setMessage(
            card,
            eventType === 'clock_in'
              ? '검수 출근 정상 · GPS와 서버 경로가 정상이며 실제 근태에는 반영되지 않았습니다.'
              : '검수 퇴근 정상 · 출근·퇴근 검수 흐름이 정상이며 실제 근태에는 반영되지 않았습니다.',
            'success'
          );
          return;
        }
        if (result?.code !== 'LOCATION_UNCERTAIN') attempts[eventType] = Math.max(0, attempts[eventType] - 1);
        if (result?.code === 'LOCATION_UNCERTAIN') {
          lastFailure[eventType] = 'LOCATION_UNCERTAIN';
          setMessage(card, '위치 정확도가 부족합니다. 잠시 후 다시 검수해주세요.', 'error');
        } else if (result?.code === 'OUTSIDE_GEOFENCE') {
          setMessage(card, '회사 출근 장소 밖입니다. GPS는 정상이며 서버 위치 판정도 정상 동작했습니다.', 'error');
        } else if (result?.code === 'CLOCK_IN_REQUIRED') {
          setMessage(card, '먼저 검수 출근을 완료해주세요.', 'error');
        } else if (result?.code === 'ATTENDANCE_LOCATION_UNAVAILABLE') {
          setMessage(card, '회사 출근 위치 설정을 확인하지 못했습니다.', 'error');
        } else if (result?.code === 'FORBIDDEN') {
          setMessage(card, '현재 계정에는 출퇴근 기능 검수 권한이 없습니다.', 'error');
        } else {
          setMessage(card, '출퇴근 검수 경로를 확인하지 못했습니다. 네트워크와 서버 상태를 확인해주세요.', 'error');
        }
        return;
      }

      if (result?.ok || ['ALREADY_RECORDED', 'EXCEPTION_APPROVED'].includes(result?.code)) {
        attempts[eventType] = 0;
        lastFailure[eventType] = null;
        if (result?.code === 'ALREADY_RECORDED') setMessage(card, '이미 등록된 기록이 있습니다. 기록 시간을 다시 확인합니다.', 'success');
        await loadAttendance();
        return;
      }
      if (result?.code !== 'LOCATION_UNCERTAIN') attempts[eventType] = Math.max(0, attempts[eventType] - 1);
      if (result?.code === 'NON_WORKDAY') setMessage(card, '오늘은 휴일이라 출퇴근을 등록할 수 없습니다.', 'error');
      else if (result?.code === 'FIELD_WORK_OUTSIDE_WINDOW') setMessage(card, '현장 기록 가능 시간이 아닙니다. 담당자에게 확인해주세요.', 'error');
      else if (result?.code === 'OUTSIDE_GEOFENCE') setMessage(card, '등록된 근무지에서만 출퇴근할 수 있습니다.', 'error');
      else if (result?.code === 'LOCATION_UNCERTAIN') {
        lastFailure[eventType] = 'LOCATION_UNCERTAIN';
        setMessage(card, attempts[eventType] < 2 ? '위치가 정확하지 않습니다. 잠시 후 다시 눌러주세요.' : '위치를 두 번 확인했지만 정확하지 않습니다.', 'error');
        allowException(eventType, card);
      } else if (result?.code === 'CLOCK_IN_REQUIRED') setMessage(card, '먼저 출근 처리가 완료되어야 합니다.', 'error');
      else if (result?.code === 'ATTENDANCE_NOT_REQUIRED') setMessage(card, '근태 기록 대상이 아닙니다.', 'error');
      else if (result?.code === 'FORBIDDEN') setMessage(card, '현재 계정으로는 출퇴근을 등록할 수 없습니다. 다시 로그인한 뒤 확인해주세요.', 'error');
      else setMessage(card, '서버에서 출퇴근 기록을 처리하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해주세요.', 'error');
    } catch (error) {
      if (error?.message === 'QA_WRITE_GUARD_FAILED') {
        setMessage(card, '안전 검수 조건을 확인하지 못해 중단했습니다. 실제 근태 저장은 실행하지 않았습니다.', 'error');
        return;
      }
      if (stage === 'server') {
        attempts[eventType] = Math.max(0, attempts[eventType] - 1);
        setMessage(card, qaMode
          ? '검수 서버와 연결하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해주세요.'
          : '서버와 연결하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해주세요.', 'error');
        return;
      }
      const code = failureCode(error);
      lastFailure[eventType] = code;
      if (code === 'PERMISSION_DENIED') {
        attempts[eventType] = Math.max(0, attempts[eventType] - 1);
        setMessage(card, '브라우저의 위치 권한이 꺼져 있습니다. 브라우저와 운영체제 위치 권한을 허용해주세요.', 'error');
      } else if (code === 'GEOLOCATION_UNAVAILABLE') {
        attempts[eventType] = Math.max(0, attempts[eventType] - 1);
        setMessage(card, '이 브라우저에서는 위치 확인을 사용할 수 없습니다. PC보다 위치 기능이 있는 휴대폰 브라우저 또는 태장 앱에서 확인해주세요.', 'error');
      } else {
        setMessage(card, attempts[eventType] < 2 ? '위치를 확인하지 못했습니다. 다시 한 번 눌러주세요.' : '위치를 두 번 확인하지 못했습니다.', 'error');
        if (!qaMode) allowException(eventType, card);
      }
    } finally {
      attendanceInFlight[eventType] = false;
      if (mainButton?.isConnected) mainButton.disabled = false;
    }
  }

  function renderQaAttendance(card) {
    card.replaceChildren(node('h2', '오늘 출퇴근'));
    card.dataset.employeeAttendanceMode = 'qa';
    card.append(node('p', '기능 검수 모드 · 실제 근태에 반영되지 않음', 'employee-qa-badge'));

    if (qaClockOutAt) {
      const state = node('p', '검수 완료', 'employee-attendance-state');
      state.append(node('span', `${formatTime(qaClockInAt)} – ${formatTime(qaClockOutAt)}`, 'employee-time'));
      card.append(state);
      return;
    }

    const eventType = qaClockInAt ? 'clock_out' : 'clock_in';
    const state = node(
      'p',
      qaClockInAt ? `검수 출근 ${formatTime(qaClockInAt)}` : 'GPS·서버 경로를 실제처럼 확인합니다.',
      'employee-attendance-state'
    );
    const button = node('button', eventType === 'clock_in' ? '출근했습니다' : '퇴근했습니다', 'employee-primary-button');
    button.type = 'button';
    button.dataset.employeeAttendanceAction = eventType;
    button.addEventListener('click', () => attemptAttendance(eventType, card, { qaMode: true }));
    card.append(state, button);
  }

  function renderAttendance(data) {
    const card = document.getElementById('employee-attendance-card');
    if (!card) return;

    if (isPreviewMode()) {
      card.replaceChildren(
        node('h2', '오늘 출퇴근'),
        node('p', '화면 미리보기 · 실제 근태 기록 없음', 'employee-preview-badge'),
        node('p', '역할별 화면 구성만 확인합니다. GPS 기능 검수는 운영총괄 실제 화면에서 실행하세요.', 'employee-message')
      );
      card.dataset.employeeAttendanceMode = 'preview';
      return;
    }

    if (data?.attendance_required === false) {
      if (canQaAttendance()) {
        renderQaAttendance(card);
        return;
      }
      card.replaceChildren(
        node('h2', '오늘 출퇴근'),
        node('p', '근태 기록 대상이 아닙니다.', 'employee-attendance-state')
      );
      card.dataset.employeeAttendanceMode = 'excluded';
      return;
    }

    card.replaceChildren(node('h2', '오늘 출퇴근'));
    card.dataset.employeeAttendanceMode = 'record';
    if (!data?.is_workday) {
      card.append(node('p', `오늘은 휴일입니다. (${data?.day_reason || '휴일'})`, 'employee-attendance-state'));
      return;
    }
    const clockIn = data.clock_in;
    const clockOut = data.clock_out;
    if (!clockIn || clockIn.status === 'exception_rejected') {
      card.append(node('p', clockIn?.status === 'exception_rejected' ? '관리자 확인이 반려되었습니다. 회사에 도착한 뒤 GPS로 다시 출근하세요.' : '아직 출근 전입니다.', 'employee-attendance-state'));
      const button = node('button', '출근했습니다', 'employee-primary-button');
      button.type = 'button'; button.dataset.employeeAttendanceAction = 'clock_in';
      button.addEventListener('click', () => attemptAttendance('clock_in', card));
      card.append(button);
      return;
    }
    if (clockIn.status === 'exception_pending') {
      card.append(node('p', '출근 확인을 관리자에게 요청했습니다.', 'employee-attendance-state'), node('p', '관리자 확인 중입니다. 같은 요청은 다시 보낼 수 없습니다.', 'employee-message'));
      return;
    }
    const inState = node('p', '출근 완료', 'employee-attendance-state');
    inState.append(node('span', formatTime(clockIn.event_at), 'employee-time'));
    card.append(inState);
    if (!clockOut || clockOut.status === 'exception_rejected') {
      const button = node('button', '퇴근했습니다', 'employee-primary-button');
      button.type = 'button'; button.dataset.employeeAttendanceAction = 'clock_out';
      button.addEventListener('click', () => attemptAttendance('clock_out', card));
      card.append(button);
      return;
    }
    if (clockOut.status === 'exception_pending') {
      card.append(node('p', '퇴근 확인을 관리자에게 요청했습니다.', 'employee-message'));
      return;
    }
    const outState = node('p', '퇴근 완료', 'employee-attendance-state');
    outState.append(node('span', formatTime(clockOut.event_at), 'employee-time'));
    card.append(outState, node('p', '오늘도 수고하셨습니다.', 'employee-message success'));
  }

  async function loadAttendance() {
    if (isPreviewMode()) {
      renderAttendance(null);
      return;
    }
    try { renderAttendance(await app().rpc('get_my_attendance_today')); }
    catch { setMessage(document.getElementById('employee-attendance-card'), '출퇴근 정보를 불러오지 못했습니다.', 'error'); }
  }

  async function acknowledge(notice, button) {
    button.disabled = true;
    try {
      const result = await app().rpc('acknowledge_notice', { p_notice_id: notice.id, p_notice_version: notice.version_no });
      if (!result?.ok) throw new Error(result?.code || 'ACK_FAILED');
      await loadNotices();
    } catch {
      button.disabled = false;
      button.textContent = '다시 확인하기';
    }
  }

  async function loadNotices() {
    const list = document.querySelector('#employee-notice-card .employee-notice-list');
    if (!list) return;
    list.replaceChildren(node('p', '공지를 확인하고 있습니다.'));
    try {
      const notices = await app().rpc('get_my_notice_list', { p_limit: 6 });
      list.replaceChildren();
      if (!Array.isArray(notices) || !notices.length) {
        list.append(node('p', '현재 확인할 공지가 없습니다.'));
        return;
      }
      notices.forEach(notice => {
        const card = node('article', null, 'employee-notice');
        if (notice.importance === 'urgent' || notice.importance === 'important') card.append(node('span', '중요공지', 'employee-notice-badge'));
        card.append(node('strong', notice.title));
        if (notice.summary) card.append(node('p', notice.summary));
        if (notice.requires_acknowledgement) {
          if (notice.acknowledged) card.append(node('p', '✓ 확인했습니다', 'employee-acknowledged'));
          else {
            const button = node('button', '확인했습니다', 'employee-ack-button');
            button.type = 'button';
            button.addEventListener('click', () => acknowledge(notice, button));
            card.append(button);
          }
        }
        list.append(card);
      });
    } catch {
      list.replaceChildren(node('p', '공지를 불러오지 못했습니다. 잠시 후 다시 열어주세요.'));
    }
  }

  function bindBrand() {
    const brand = document.querySelector('.staff-brand');
    if (!brand || brand.dataset.employeeHomeBound) return;
    brand.dataset.employeeHomeBound = '1';
    brand.href = '#employee-common-home';
    brand.setAttribute('aria-label', '태장 업무앱 홈으로 이동');
    brand.addEventListener('click', event => {
      event.preventDefault();
      document.getElementById('employee-common-home')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  async function startEmployeeHome() {
    const currentRoute = route();
    if (!['general_worker', 'promotion_staff', 'promotion_lead'].includes(currentRoute)) return;
    injectStyles();
    bindBrand();
    document.body.classList.remove('general-worker-mode');
    document.body.classList.add('employee-home-mode');
    // renderEntry marks every non-general-worker route as desktop-app-mode.
    // Role-preview routes reload directly into employee home, so release that
    // sidebar-only body scroll lock here as well as in showEmployeeHome().
    document.body.classList.remove('desktop-app-mode');
    const legacyBoard = document.getElementById('general-worker-board');
    if (legacyBoard) legacyBoard.hidden = true;
    const home = buildHome();
    const shell = document.getElementById('desktop-app-shell');
    if (shell) shell.hidden = true;
    home.hidden = false;
    if (currentRoute === 'general_worker' && context().can_view_org_chart === true && new URLSearchParams(location.search).get('view') === 'employee.organization') openOrganization(home);
    if (currentRoute !== 'general_worker') installDashboardReturn();
    await Promise.all([loadAttendance(), loadNotices()]);
  }

  function prefersWorkDashboard(currentRoute) {
    // Only roles that already have a work dashboard may skip the employee home.
    // This is presentation routing, never an authorization grant.
    if (!['promotion_staff', 'promotion_lead'].includes(currentRoute)) return false;
    const requestedView = new URLSearchParams(window.location.search).get('view');
    if (requestedView) return true;
    return Boolean(window.matchMedia?.('(min-width: 761px) and (hover: hover) and (pointer: fine)').matches);
  }

  function setup() {
    const currentRoute = route();
    if (!ALL_EMPLOYEE_HOME_ROLES.has(currentRoute)) {
      setTimeout(injectGeneralWorkerDesktopSimulationButton, 120);
      return;
    }
    if (prefersWorkDashboard(currentRoute)) {
      // renderEntry already opened the authorized shell. Do not refresh or reset
      // its selected view, and keep employee home available as an explicit action.
      installDashboardReturn();
    } else if (['general_worker', 'promotion_staff', 'promotion_lead'].includes(currentRoute)) {
      void startEmployeeHome();
    } else if (currentRoute === 'operations_manager') {
      installDashboardReturn();
    }
  }

  document.addEventListener('taejang-app-ready', () => setTimeout(setup, 0));
  document.addEventListener('taejang-dashboard-refresh', () => {
    if (['promotion_staff', 'promotion_lead', 'operations_manager'].includes(route())) installDashboardReturn();
  });
  document.addEventListener('taejang-pwa-install-ready', () => {
    if (!document.getElementById('employee-common-home') || document.querySelector('#employee-common-home [data-worker-install-card]')) return;
    const card = window.TaejangPwaInstall?.makeInstallCard?.();
    if (card) document.getElementById('employee-attendance-card')?.before(card);
  });
})();
