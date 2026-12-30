(() => {
  'use strict';
  const arr = value => Array.isArray(value) ? value : [];

  function connectionReviewIds(employees) {
    const groups = new Map();
    for (const employee of arr(employees)) {
      const name = String(employee.full_name || '').trim().normalize('NFC');
      if (!name || !employee.hired_on) continue;
      const key = JSON.stringify([name, employee.hired_on]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(employee);
    }
    const ids = new Set();
    for (const group of groups.values()) {
      if (group.some(e => e.linked_profile) && group.some(e => !e.linked_profile)) {
        group.forEach(e => ids.add(e.id));
      }
    }
    return ids;
  }

  const activeAfterDeparture = employee =>
    employee.employment_status === 'departed' && employee.linked_profile?.account_status === 'active';

  function canReviewDeparture(context) {
    const route = window.TaejangApp?.getRoute?.();
    return context.access_level === 'operations_manager' && (route === 'operations_manager'
      || (route === 'promotion_lead' && window.TaejangMenuAuthority?.delegated?.('employee.manage')));
  }

  function accountState(employee, reviewIds) {
    const profile = employee.linked_profile;
    const status = profile?.account_status;
    const linked = Boolean(profile);
    if (activeAfterDeparture(employee)) {
      return { linked, review: true, label: '퇴사 · 계정 활성' };
    }
    const review = reviewIds.has(employee.id) || (linked && !['active', 'inactive', 'suspended', 'departed', 'deleted'].includes(status));
    const label = !linked ? '앱 미연결' : status === 'active' ? '앱 연결됨'
      : status === 'departed' ? '퇴사 · 접근 차단'
      : ['inactive', 'suspended', 'deleted'].includes(status) ? '계정 비활성' : '연결 확인 필요';
    return { linked, review, label };
  }

  function positionLabel(employee, fallback = '미지정') {
    const title = employee.position_name || fallback;
    return employee.concurrent_work_assistant && title !== '근로지원인' ? title + ' · 근로지원인' : title;
  }

  function departmentIssue(employee) {
    if (!['active','leave'].includes(employee.employment_status)) return '';
    const units = arr(employee.org_units);
    const primary = employee.department_name;
    if (!primary) return units.length ? '주부서 미지정' : '부서 미배치';
    return units.length && !units.some(name => name === primary || name === primary+'팀') ? '부서 불일치' : '';
  }

  function departmentLabel(employee) {
    const units = arr(employee.org_units);
    return units.length ? units.join(' · ') : employee.department_name || '미배정';
  }

  function filterEmployees(employees, state, reviewIds) {
    const query = state.search.trim().toLowerCase();
    return arr(employees).filter(employee => {
      const account = accountState(employee, reviewIds);
      return (!query || [employee.full_name, employee.employee_id, positionLabel(employee), employee.department_name, departmentLabel(employee)].some(value => String(value || '').toLowerCase().includes(query)))
        && (!state.employment || (state.employment === 'departed' ? employee.employment_status === 'departed' : ['active', 'leave'].includes(employee.employment_status)))
        && (!state.account || (state.account === 'review' ? account.review : state.account === 'linked' ? account.linked : !account.linked))
        && (!state.photo || (state.photo === 'yes' ? Boolean(employee.profile_photo_path) : !employee.profile_photo_path));
    });
  }

  const compareText = (a, b) => String(a || '').localeCompare(String(b || ''), 'ko', { numeric: true });

  function orderedPositions(positions) {
    const rows = arr(positions).slice();
    if (rows.every(p => Number.isFinite(p.sort_order))) {
      return rows.sort((a, b) => a.sort_order - b.sort_order);
    }
    // Registration RPCs promote the default worker ahead of the DB order.
    if (rows[0]?.code === 'general_worker') {
      const worker = rows.shift();
      const next = rows.findIndex(p => ['intern', 'work_assistant', 'external_guide'].includes(p.code));
      rows.splice(next < 0 ? rows.length : next, 0, worker);
    }
    return rows;
  }

  function positionRanks(positions) {
    return new Map(orderedPositions(positions).map((p, rank) => [p.id, { ...p, rank }]));
  }

  function positionIssue(employee, ranks) {
    if (!employee.position_id) return '직책 미지정';
    const position = ranks.get(employee.position_id);
    if (!position || (employee.position_name && employee.position_name !== position.name)) return '직책 정보 확인 필요';
    return '';
  }

  const workerPositions = new Set(['staff', 'general_worker', 'intern']);
  const workShifts = ['오전반', '오후반', '근무반 미지정'];
  const workShift = employee => workShifts.includes(employee.work_shift) ? employee.work_shift : '근무반 미지정';

  // Only the list grouping changes. Keep the actual position for labels and validation.
  function listGroup(ranks) {
    const worker = [...ranks.values()].find(p => p.code === 'general_worker');
    return position => position?.code === 'task_field_lead'
      ? worker || { ...position, code:'general_worker', name:'일반 근로자' }
      : position;
  }

  function shiftTitle(employee, position) {
    return workerPositions.has(position?.code) ? `${position.name} · ${workShift(employee)}` : '';
  }

  function sortEmployees(employees, positions, sort = 'position') {
    const ranks = positionRanks(positions);
    const group = listGroup(ranks);
    const byId = (a, b) => compareText(a.employee_id, b.employee_id) || compareText(a.id, b.id);
    return arr(employees).slice().sort((a, b) => {
      const departed = Number(a.employment_status === 'departed') - Number(b.employment_status === 'departed');
      if (departed) return departed;
      // Unknown/mismatched positions are a separate group, never guessed.
      const unknown = Number(Boolean(positionIssue(a, ranks))) - Number(Boolean(positionIssue(b, ranks)));
      if (unknown) return unknown;
      if (sort === 'employee_desc') return -byId(a, b);
      if (sort === 'name') return compareText(a.full_name, b.full_name) || byId(a, b);
      if (sort === 'department') return compareText(departmentLabel(a), departmentLabel(b)) || byId(a, b);
      if (sort === 'hired') return compareText(b.hired_on, a.hired_on) || byId(a, b);
      if (sort === 'employee_asc') return byId(a, b);
      if (positionIssue(a, ranks) || positionIssue(b, ranks)) return byId(a, b);
      const ap = ranks.get(a.position_id), bp = ranks.get(b.position_id);
      const ag = group(ap), bg = group(bp);
      if (ag.rank !== bg.rank) return ag.rank - bg.rank;
      if (workerPositions.has(ag.code)) {
        return workShifts.indexOf(workShift(a)) - workShifts.indexOf(workShift(b))
          || Number(bp.code === 'task_field_lead') - Number(ap.code === 'task_field_lead')
          || byId(a, b);
      }
      return byId(a, b);
    });
  }

  function lifecycleRows(employees, month, today) {
    const rows = [];
    for (const employee of employees) {
      const events = [];
      const { hired_on, departed_on, employment_status } = employee;
      for (const [label, date] of [['입사', hired_on], ['퇴사', departed_on]]) {
        if (date?.slice(0, 7) === month) events.push(label + (date > today ? ' 예정 ' : ' ') + date);
      }
      if (!hired_on) events.push('입사일 누락');
      if (employment_status === 'departed' && !departed_on) events.push('퇴사일 누락');
      if (events.length) rows.push({ employee, events });
    }
    return rows;
  }

  // The controller owns state and all RPCs. Views only build DOM and call its actions.
  function create({ el, button, input, select, field, setAvatar, statusLabel, listState, loadLifecycleChecks, canCheckLifecycle, selectEmployee, backToList, makeEmployeeForm, payAccountPanel, roleSummaryPanel, photoPicker, disabilityPanel, welfarePanel, sensitiveIdentityPanel, residentNumberPanel, insuranceDeductionPanel, nationalPensionAgeLabel, employmentInsuranceAgeLabel, requestLabel, requestSummary, saveEmployeeAppCheck, passwordResetPanel }) {
    function avatar(employee, path, label = '업무용 사진') {
      const placeholder = el('span', employee.full_name?.slice(0, 1) || '직', 'employee-avatar employee-avatar-placeholder');
      if (!path) return placeholder;
      const image = el('img', null, 'employee-avatar'); image.alt = `${employee.full_name} ${label}`;
      image.loading = 'lazy';
      image.addEventListener('error', () => image.replaceWith(placeholder), { once: true });
      // Keep an initial while private media is unavailable or signing fails.
      const wrap = el('span', null, 'employee-avatar-frame'); wrap.append(placeholder);
      setAvatar(image, path, wrap);
      return wrap;
    }

    function badge(label, warning = false) {
      return el('span', label, `employee-badge${warning ? ' employee-badge-warning' : ''}`);
    }

    function meta(pairs) {
      const dl = el('dl', null, 'employee-meta app-summary-list');
      pairs.forEach(([label, value]) => {
        const row = el('div'); row.append(el('dt', label), el('dd', value ?? '—')); dl.append(row);
      });
      return dl;
    }

    function lifecyclePanel(employees, reviewIds) {
      const panel = el('details', null, 'employee-lifecycle');
      const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone:'Asia/Seoul' }).format(new Date());
      const month = input('month', today().slice(0, 7));
      const bar = el('div', null, 'employee-toolbar');
      const output = el('div');
      output.setAttribute('aria-live', 'polite');
      let generation = 0;
      function authorized() {
        if (canCheckLifecycle()) return true;
        panel.remove();
        return false;
      }
      const query = button('조회', async () => {
        if (!authorized()) return;
        const selected = month.value;
        const date = today();
        if (!/^\d{4}-\d{2}$/.test(selected)) return output.replaceChildren(el('p','점검할 월을 선택하세요.'));
        const rows = lifecycleRows(employees, selected, date);
        if (!rows.length) return output.replaceChildren(el('p','해당 월 입·퇴사 및 날짜 누락 직원이 없습니다.'));
        const version = ++generation;
        query.disabled = true;
        output.replaceChildren(el('p', '점검 중…'));
        let checks, notice;
        if (selected > date.slice(0,7)) notice = '예정 월 · 연차와 공제는 해당 월에 확인하세요.';
        else {
          try {
            checks = await loadLifecycleChecks(selected);
            notice = checks ? '월 마감 기준 ' + checks.staff_through : '급여 조회 권한 없음 · 연차·공제 미확인';
          } catch {
            notice = '월 마감 조회 실패 · 연차·공제 미확인. 조회를 다시 눌러 주세요.';
          }
        }
        if (!panel.isConnected || !authorized() || generation !== version || month.value !== selected) return;
        query.disabled = false;
        const heading = el('p', selected + ' · ' + rows.length + '명 · ');
        heading.append(el('span', notice));
        output.replaceChildren(heading);
        for (const {employee:e, events} of rows) {
          const row = el('article', null, 'employee-lifecycle-row');
          const open = button(e.full_name + ' (' + e.employee_id + ') 인사카드 열기', () => {
            if (authorized()) selectEmployee(e.id);
          }, true);
          const dates = el('strong');
          dates.append(...events.map(event => el('span',event)));
          row.append(open, dates);
          const account = accountState(e, reviewIds);
          const attendance = e.attendance_required ? workShift(e) + ' · ' + (e.worksite_name || '근무지 미배정') : '근태 제외';
          const accountLabel = account.label.replace(/^퇴사 · /, '');
          row.append(el('p', '현재 · ' + [statusLabel(e.employment_status), accountLabel, attendance].join(' · ')));
          const alerts = [];
          if (account.review || (e.employment_status === 'active' && e.linked_profile?.account_status !== 'active')) alerts.push('앱 계정 확인');
          if (e.departed_on && e.departed_on < date && e.employment_status !== 'departed') alerts.push('퇴사 처리·계정 확인');
          if (e.attendance_required && e.employment_status === 'active' && (!e.worksite_name || workShift(e) === '근무반 미지정')) alerts.push('근무 배정 확인');
          if (checks) {
            const matches = person => person.employee_id === e.employee_id;
            if (!e.hired_on || e.hired_on > checks.staff_through || (e.departed_on && e.departed_on < selected + '-01')) alerts.push('월 마감 범위 밖 · 연차·공제 직접 확인');
            else {
              if (checks.missing_leave.some(matches)) alerts.push('연차 미등록');
              if (checks.monthly_holds?.some(matches)) alerts.push('월 만근·연차 확인');
              if (checks.missing_deductions.some(matches)) alerts.push('공제 설정 공백');
            }
          }
          if (e.departed_on?.slice(0,7) === selected || e.employment_status === 'departed') alerts.push('담당 업무·자료 인계 직접 확인');
          if (alerts.length) {
            const note = el('p', null, 'employee-protected-note');
            note.append(...alerts.map(alert => el('span', alert)));
            row.append(note);
          }
          output.append(row);
        }
      });
      month.addEventListener('input', () => {
        if (!authorized()) return;
        generation++;
        query.disabled = false;
        output.replaceChildren();
      });
      bar.append(field('점검 월', month), query);
      panel.append(el('summary','입·퇴사 점검'), bar,
        el('p','전체 명단에서 선택한 월의 입·퇴사자와 날짜 누락 직원을 찾습니다. 계정·근무 배정은 현재 명단 기준입니다. 연차·공제는 월 마감에서 발견한 항목만 표시하며, 표시가 없어도 등록 완료를 뜻하지 않습니다.','help'), output);
      return panel;
    }

    function employeeList(context) {
      const section = el('section', null, 'dashboard-section');
      const employees = arr(context.employees), reviewIds = connectionReviewIds(employees);
      const externalMembers = Array.isArray(context.external_members) ? context.external_members : arr(context.external_instructors);
      const externalGroup = el('details', null, 'employee-protected-note');
      const externalSummary = el('summary');
      externalGroup.open = Array.isArray(context.external_members);
      externalGroup.append(externalSummary);
      const renderExternal = () => {
        const query = String(listState.search || '').trim().toLowerCase();
        const members = externalMembers.filter(person => !query || [
          person.full_name,person.department,person.assignment
        ].filter(Boolean).join(' ').toLowerCase().includes(query));
        externalGroup.hidden = !members.length;
        externalSummary.textContent = (Array.isArray(context.external_members) ? '외부 구성원' : '외부 강사')
          + ' · ' + members.length + '명';
        externalGroup.replaceChildren(externalSummary,
          el('p','근태·급여 관리 제외 · 조직도와 연결된 인원','help'),
          meta(members.map(person => [person.full_name,[person.department,person.assignment,'근태 제외'].filter(Boolean).join(' · ')])));
      };
      const count = el('h2');
      const filters = el('div', null, 'employee-filters');
      const search = input('search', listState.search); search.placeholder = '이름, 직원번호 또는 부서';
      const employment = select([{ id:'active', name:'재직 (휴직 포함) · 기본' }, { id:'', name:'전체' }, { id:'departed', name:'퇴직' }], listState.employment);
      const account = select([{ id:'', name:'전체' }, { id:'linked', name:'앱 연결' }, { id:'unlinked', name:'앱 미연결' }, { id:'review', name:'연결 확인 필요' }], listState.account);
      const photo = select([{ id:'', name:'전체' }, { id:'yes', name:'사진 있음' }, { id:'no', name:'사진 없음' }], listState.photo);
      const sort = select([
        { id:'position', name:'직책·근무반 순 (기본)' }, { id:'employee_asc', name:'직원번호 오름차순' },
        { id:'employee_desc', name:'직원번호 내림차순' }, { id:'name', name:'이름 가나다순' },
        { id:'department', name:'부서별' }, { id:'hired', name:'입사일 최신순' }
      ], listState.sort || 'position');
      filters.append(field('직원 검색', search), field('재직 상태', employment), field('앱 계정', account), field('업무용 사진', photo), field('정렬', sort));
      const head = el('div', null, 'employee-list-head'); head.setAttribute('aria-hidden', 'true');
      ['사진', '직원번호', '이름', '부서', '직책', '재직', '앱 계정', '근태', '사진', '점검'].forEach(label => head.append(el('span', label)));
      const list = el('div', null, 'employee-list');
      const checks = el('div', null, 'erp-queue-tabs');
      const ranks = positionRanks(context.positions);
      const groupPosition = listGroup(ranks);
      let active = '전체';
      const groups = [
        ['전체', () => true],
        ['부서 확인', departmentIssue],
        ['기본정보 누락', e => !e.hired_on || !e.department_name || positionIssue(e,ranks)],
        ['인턴', e => ranks.get(e.position_id)?.code === 'intern'],
        ['앱 미연결', e => !accountState(e,reviewIds).linked]
      ];
      const tabs = groups.map(([label]) => {
        const tab = el('button', label, 'button button-quiet');
        tab.type = 'button';
        tab.onclick = () => { active = label; render(); };
        checks.append(tab);
        return tab;
      });
      const render = () => {
        const pool = filterEmployees(employees, listState, reviewIds);
        const filtered = pool.filter(groups.find(([label]) => label === active)[1]);
        groups.forEach(([label,test],i) => {
          tabs[i].textContent = label+' '+pool.filter(test).length;
          tabs[i].setAttribute('aria-pressed',String(label===active));
        });
        count.textContent = `직원 목록 · ${filtered.length}명 / 전체 ${employees.length}명`;
        if (externalMembers.length) renderExternal();
        list.replaceChildren();
        if (!filtered.length) list.append(el('p', '조건에 맞는 직원이 없습니다.', 'empty'));
        let rows = null;
        const ordered = sortEmployees(filtered, context.positions, listState.sort);
        let previousGroup = '';
        ordered.forEach(employee => {
          const departed = employee.employment_status === 'departed';
          const issue = positionIssue(employee, ranks);
          const position = groupPosition(ranks.get(employee.position_id));
          const groupByShift = (listState.sort || 'position') === 'position';
          const shiftGroup = groupByShift && !issue ? shiftTitle(employee, position) : '';
          const title = [departed ? '퇴직 직원' : !listState.employment ? '재직 직원' : '',
            issue ? '직책 확인 필요' : shiftGroup].filter(Boolean).join(' · ');
          const groupKey = [departed, Boolean(issue), shiftGroup].join('|');
          if (!rows || previousGroup !== groupKey) {
            const group = el('section', null, departed ? 'employee-list-departed' : 'employee-list-employed');
            if (shiftGroup) group.classList.add('employee-list-shift');
            if (title) group.append(el('h3', title, 'employee-list-group-title'));
            rows = el('div'); rows.setAttribute('role', 'list'); group.append(rows); list.append(group);
            previousGroup = groupKey;
          }
          const item = el('div'); item.setAttribute('role', 'listitem');
          const row = button('', () => selectEmployee(employee.id)); row.className = 'employee-list-row'; row.dataset.employeeId = employee.id;
          const account = accountState(employee, reviewIds);
          row.setAttribute('aria-label', `${employee.full_name} · ${employee.employee_id} · ${statusLabel(employee.employment_status)} · ${account.label}${account.review ? ' · 연결 확인 필요' : ''} 인사카드 열기`);
          row.append(avatar(employee, employee.profile_photo_path));
          [
            [employee.employee_id, 'id'], [employee.full_name, 'name'], [departmentLabel(employee), 'department'],
            [issue || positionLabel(employee, ranks.get(employee.position_id)?.name), 'position'], [statusLabel(employee.employment_status), 'employment']
          ].forEach(([value, name]) => row.append(el('span', value, `employee-list-${name}`)));
          const accountCell = el('span', null, 'employee-list-account'); accountCell.append(badge(account.label, account.review)); row.append(accountCell);
          row.append(el('span', employee.attendance_required ? '근태 대상' : '근태 제외', 'employee-list-attendance'));
          row.append(el('span', employee.profile_photo_path ? '사진 있음' : '사진 없음', 'employee-list-photo'));
          const review = el('span', null, 'employee-list-review');
          if(active==='기본정보 누락') review.append(badge([!employee.hired_on && '입사일',!employee.department_name && '부서',issue && '직책'].filter(Boolean).join('·'), true));
          else if (departmentIssue(employee)) review.append(badge(departmentIssue(employee), true));
          else review.append(account.review ? badge('연결 확인 필요', true) : el('span', '—')); row.append(review);
          item.append(row); rows.append(item);
        });
      };
      [[search, 'search', 'input'], [employment, 'employment', 'change'], [account, 'account', 'change'], [photo, 'photo', 'change'], [sort, 'sort', 'change']].forEach(([control, key, event]) => {
        control.addEventListener(event, () => { listState[key] = control.value; render(); });
      });
      // The default roster excludes departed staff. Check the original authorized
      // list before applying personal filters, without requesting another directory.
      if (canReviewDeparture(context)) {
        const pending = employees.filter(activeAfterDeparture);
        if (pending.length) {
          const notice = el('div', null, 'employee-protected-note employee-toolbar employee-departure-alert');
          notice.append(el('strong', `퇴사자 ${pending.length}명 · 앱 계정 활성`));
          for (const employee of pending) {
            const review = button(employee.full_name + ' 계정 확인', () => selectEmployee(employee.id, 'account'), true);
            review.setAttribute('aria-label', review.textContent + ' · ' + employee.employee_id);
            notice.append(review);
          }
          section.append(notice);
        }
      }
      if (context.access_level === 'operations_manager' && canCheckLifecycle?.()) section.append(lifecyclePanel(employees, reviewIds));
      if (externalMembers.length) section.append(externalGroup);
      render(); section.append(count, checks, filters, head, list); return section;
    }

    function employeeProfile(context, employee, expandedSections = new Set()) {
      const card = el('article', null, 'employee-profile'); card.dataset.employeeProfile = employee.id;
      const account = accountState(employee, connectionReviewIds(context.employees));
      const profile = employee.linked_profile;
      const back = button('← 직원 목록', backToList, true);
      const head = el('header', null, 'employee-profile-head');
      const title = el('div'); const heading = el('h2', employee.full_name); heading.tabIndex = -1; heading.dataset.employeeHeading = '1';
      title.append(heading, el('p', employee.employee_id), el('p', `${departmentLabel(employee)} · ${positionLabel(employee)}`));
      const badges = el('div', null, 'employee-badges'); badges.append(badge(statusLabel(employee.employment_status)), badge(account.label), badge(employee.attendance_required ? '근태 대상' : '근태 제외'));
      if (account.review) badges.append(badge('연결 확인 필요', true)); title.append(badges);
      const photoActions = el('div', null, 'employee-photo-actions employee-profile-photo-actions');
      photoActions.append(el('p',employee.profile_photo_path?'업무용 사진 · 등록됨':'업무용 사진 · 미등록','employee-photo-status'),photoPicker(employee, 'profile', context));
      head.append(avatar(employee, employee.profile_photo_path), title, photoActions); card.append(back, head);
      const section = (label, className, key, hint) => {
        const node = el(key ? 'details' : 'section', null, `employee-profile-section ${className}`);
        card.append(node);
        if (!key) {
          node.append(el('h3', label));
          return node;
        }
        node.classList.add('employee-profile-fold');
        node.dataset.employeeSection = key;
        node.open = expandedSections.has(key);
        const summary = el('summary');
        summary.append(el('span', label));
        if (hint) summary.append(el('small', hint));
        const content = el('div', null, 'employee-profile-fold-body');
        node.append(summary, content);
        return content;
      };

      const basic = section('기본 인사정보', 'employee-section-basic');
      const canShowEmail = context.access_level === 'operations_manager'
        && window.TaejangApp?.getRoute?.() === 'operations_manager';
      const canShowWorkTerms = ['operations_manager', 'promotion_lead_global'].includes(context.access_level);
      const values = meta([
        ['이름', employee.full_name], ['직원번호', employee.employee_id], ['부서', departmentLabel(employee)],
        ...(arr(employee.org_units).length ? [['인사 주부서', employee.department_name || '미지정']] : []), ['직책', positionLabel(employee)],
        ['근무지', employee.worksite_name || '미배정'], ['입사일', employee.hired_on], ['퇴사일', employee.departed_on || '—'], ['재직상태', statusLabel(employee.employment_status)], ['근태대상', employee.attendance_required ? '대상' : '제외'],
        ...(canShowEmail ? [['이메일', profile?.work_email || '미등록']] : [])
      ]); basic.append(values);
      if (canShowWorkTerms) {
        const summary = window.TaejangEmployeeLeave?.workSummary(employee);
        if (summary) values.append(summary);
      }
      if (roleSummaryPanel) basic.append(roleSummaryPanel(context, employee));
      const isGlobalLead = context.access_level === 'promotion_lead_global';
      const canEditInThisCard = context.access_level === 'operations_manager'
        || (!employee.protected
          && (!isGlobalLead || employee.can_edit_basic
            || employee.department_id === context.department_id));
      if (canEditInThisCard) {
        const edit = button('수정', () => {
          const form = makeEmployeeForm(context, employee, context.access_level !== 'operations_manager'); form.dataset.employeeEditForm = '1';
          const cancel = button('취소', () => { form.remove(); values.hidden = false; edit.hidden = false; edit.focus(); }, true);
          form.querySelector('.quick-links').append(cancel); edit.hidden = true; values.hidden = true; basic.append(form); form.querySelector('input')?.focus();
        }, true);
        const basicTitle = el('div', null, 'employee-basic-title');
        basicTitle.append(basic.querySelector('h3'), edit); basic.prepend(basicTitle);
      } else basic.append(el('p', '관리자·보호 직원 또는 타 부서 직책 변경은 운영총괄에서 처리합니다.', 'employee-protected-note'));

      const payAccount = payAccountPanel?.(context,employee);
      if (payAccount) basic.append(payAccount);
      const disability = disabilityPanel?.(context, employee);
      if (disability) card.append(disability);
      const welfare = welfarePanel?.(context, employee);
      if (welfare) card.append(welfare);
      if (context.access_level === 'operations_manager') {
        const addressValue = el('dd', '불러오는 중'), remoteValue = el('dd', '불러오는 중');
        const addressRow = el('div'), remoteRow = el('div');
        addressRow.append(el('dt', '주소'), addressValue); remoteRow.append(el('dt', '재택근무자'), remoteValue);
        values.append(addressRow, remoteRow);
        window.TaejangEmployeeRemoteWork.load(employee).then(result => {
          addressValue.textContent = result.address || '미등록';
          remoteValue.textContent = result.approved ? '대상' : '아님';
        }).catch(() => { addressValue.textContent = '불러오기 실패'; remoteValue.textContent = '확인 필요'; });
      }

      if (canShowWorkTerms) {
        const leavePanel = window.TaejangEmployeeLeave?.employeePanel(employee);
        if (leavePanel) card.append(leavePanel);
      }
      const appSection = section('앱 계정', 'employee-section-account', 'account', account.label);
      const profileStatus = ({ active:'활성', inactive:'비활성', suspended:'정지', departed:'퇴사', deleted:'삭제', pending:'승인 대기' })[profile?.account_status] || '확인 필요';
      appSection.append(meta([
        ['연결 상태', profile ? '앱 연결됨' : '앱 미연결'], ['앱 계정 상태', profile ? account.label : '연결 계정 없음'],
        ['연결된 Profile', profile?.display_name || '—'], ['Profile 상태', profile ? profileStatus : '—'],
        ['이메일', profile?.work_email || '표시 가능한 정보 없음'], ['연결 점검', account.review ? '연결 확인 필요' : '현재 조회 범위에서 추가 경고 없음']
      ]));
      if (!profile && employee.employment_status !== 'departed') appSection.append(el('p','계정 발급 필요','help'));
      else if (activeAfterDeparture(employee)) {
        appSection.append(el('p','퇴사 기록에 활성 계정이 연결돼 있습니다. 계정 차단 상태를 확인해 주세요.','employee-protected-note'));
        if (canReviewDeparture(context) && profile.id && window.TaejangIssue146?.openOperationsSafety) {
          appSection.append(button('퇴사자 계정 관리', () => {
            if (!canReviewDeparture(context)) return;
            backToList();
            if (!card.isConnected) window.TaejangIssue146.openOperationsSafety({ employeeId: employee.id, profileId: profile.id });
          }, true));
        }
      } else if (!account.review && profile?.account_status==='active' && employee.employment_status==='active' && passwordResetPanel)
        appSection.append(passwordResetPanel(employee));
      // Keep the staff audit inside the existing card instead of a second menu.
      if ((context.access_level === 'promotion_lead_global'
           || context.access_level === 'operations_manager') && saveEmployeeAppCheck) {
        const visit = section('앱 설치 및 현장 확인', 'employee-audit-inside-card employee-section-audit', 'field-check');
        visit.append(el('p','계정 연결 및 출퇴근 기록만으로 실제 앱 설치를 확정하지 않습니다. 직원 휴대폰에서 확인해 주세요.','help'));
        const auditForm = el('form',null,'employee-app-audit-form employee-form app-compact-container app-authoring');
        const confirmation = input('checkbox');
        confirmation.checked=Boolean(employee.identity_verified);
        const install=select([
          {id:'unchecked',name:'설치 미확인'},
          {id:'installed',name:'현장 설치 및 로그인 확인'},
          {id:'not_installed',name:'미설치 · 설치 안내 필요'},
          {id:'login_error',name:'로그인 오류 · 지원 필요'}
        ],employee.app_install_status || 'unchecked');
        const note=input('text',employee.audit_note || '');note.maxLength=300;
        note.placeholder='설치 안내나 로그인 오류 등 비민감 메모';
        const save=button('현장 확인 저장',()=>{});save.type='submit';
        const feedback=el('p','', 'help');feedback.setAttribute('role','status');

        const fields = el('div',null,'app-compact-fields');
        fields.append(field('인적사항 대조 완료',confirmation),field('앱 설치 상태',install),field('현장 메모',note));
        const actions = el('div',null,'quick-links'); actions.append(save);
        auditForm.append(fields,actions,feedback);
        auditForm.addEventListener('submit',async ev=>{
          ev.preventDefault();save.disabled=true;
          try{
            await saveEmployeeAppCheck(employee,{verified:confirmation.checked,status:install.value,note:note.value});
          } catch(error){
            feedback.textContent=error.message||'현장 확인을 저장하지 못했습니다.';
            feedback.classList.add('error');save.disabled=false;
          }
        });
        visit.append(auditForm);
      }

      if (context.can_manage_resident_number) {
        if (context.access_level === 'promotion_lead_global') {
          const resident = section('주민등록번호 등록·조회', 'employee-sensitive-section', 'resident');
          resident.append(el('p','지원사업 및 고용 인사확인용입니다. 번호는 저장 시 암호화하고, 필요 시 한 명씩 조회합니다. 급여는 조회할 수 없습니다.','help'));
          resident.append(residentNumberPanel(context,employee)
            || el('p','보호 직원의 주민번호는 운영총괄이 관리합니다.','help'));
        }
      }

      if (context.can_manage_sensitive_identity || context.access_level === 'operations_manager') {
        const sensitive = section('민감정보 / 보험', 'employee-sensitive-section', 'sensitive');
        sensitive.append(el('p', '권한이 있는 담당자만 관리하는 정보입니다. 주민등록번호 원문은 다시 표시하지 않습니다.', 'help'));
        const tool = (label, createPanel) => {
          const details = el('details'); details.append(el('summary', label));
          details.addEventListener('toggle', () => { if (details.open && !details.querySelector('form,section')) { const panel = createPanel(); if (panel) details.append(panel); } });
          sensitive.append(details);
        };
        if (context.access_level === 'operations_manager'
            && context.can_manage_resident_number) {
          const reveal=residentNumberPanel(context,employee);
          if(reveal)sensitive.append(reveal);
        }
        if (context.can_manage_sensitive_identity) {
          sensitive.append(meta([
            ['주민번호', employee.resident_number_registered ? '암호화 등록됨' : '미등록'], ['생년월일', employee.birth_date || '—'],
            ['만 나이', Number.isInteger(employee.age_years) ? `${employee.age_years}세` : '—'],
            ['국민연금', nationalPensionAgeLabel(employee.national_pension_age_status)], ['고용보험', employmentInsuranceAgeLabel(employee.employment_insurance_age_status)]
          ]));
          tool('주민번호·보험연령 관리', () => sensitiveIdentityPanel(context, employee));
        }
        if (context.access_level === 'operations_manager') tool('4대보험 공제 ON/OFF', () => insuranceDeductionPanel(employee));
      }

      const record = section('기록 / 점검', 'employee-section-record', 'records');
      record.append(el('p', `앱 계정: ${account.label}`));
      if (activeAfterDeparture(employee)) {
        record.append(el('p', '퇴사한 직원의 연결 계정이 활성 상태입니다. 운영총괄이 계정 상태를 확인해 주세요.', 'employee-protected-note'));
      } else if (account.review) record.append(el('p', '연결 확인 필요 — 같은 이름·입사일의 연결/미연결 기록 또는 확인되지 않은 계정 상태가 있습니다. 중복 확정이 아니며 별도 확인이 필요합니다.', 'employee-protected-note'));
      else record.append(el('p', '현재 조회 가능한 정보에서 추가 연결 경고가 없습니다.', 'help'));
      const requests = arr(context.change_requests).filter(request => request.employee_uuid === employee.id);
      if (!requests.length) record.append(el('p', '현재 조회 가능한 직원정보 변경 요청이 없습니다.', 'help'));
      requests.forEach(request => {
        record.append(el('p', `${requestLabel(request.request_type)} · ${request.status === 'pending' ? '처리 대기' : request.status === 'changes_requested' ? '보완 필요' : request.status}`), el('p', requestSummary(context, request), 'help'));
        if (request.decision_comment) record.append(el('p', `운영총괄 의견: ${request.decision_comment}`));
      });
      if (context.access_level === 'operations_manager') {
        const tools = el('details'); tools.append(el('summary', '기존 변경 이력·직원 관리 도구'));
        const actions = el('div', null, 'quick-links');
        actions.dataset.employeeRecordActions = '1';
        tools.append(actions);
        record.append(tools);
        window.TaejangRecoveryControls?.decorateEmployeeCard?.(employee, card, actions);
      }
      return card;
    }
    return { employeeList, employeeProfile };
  }
  const api = { create, lifecycleRows, departmentIssue, departmentLabel, connectionReviewIds, accountState, filterEmployees, sortEmployees, listGroup, shiftTitle, orderedPositions, positionRanks, positionIssue };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.TaejangEmployeeViews = api;
})();
