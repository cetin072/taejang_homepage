(() => {
  'use strict';

  const core = window.TaejangMonthEndPayrollCore;
  const format = new Intl.NumberFormat('ko-KR');
  const money = n => format.format(n) + '원';
  const monthText = value => value.slice(0,4) + '년 ' + Number(value.slice(5)) + '월';
  const build = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const button = (label, action, secondary = false) => {
    const node = build('button', label, 'button' + (secondary ? ' button-quiet' : ''));
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  };
  const field = (label, control) => {
    const node = build('label', label, 'pme-field');
    node.append(control);
    return node;
  };
  const input = (type, value = '') => {
    const node = build('input');
    node.type = type;
    node.value = value;
    return node;
  };
  const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul'}).format(new Date());
  const koreaDate = value => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul'}).format(new Date(value));
  const selectedDraftRow = row => row.selected && !core.isReviewAccount(row);
  const savedDraftRows = rows => rows.filter(row => !core.isReviewAccount(row)).map(row => ({...row, basis:core.settlementBasis(row,true), selected:true,
    edited:new Set(core.draftFields.filter(field => String(row[field] ?? '').trim() !== ''))}));
  let activeRoot;
  let dirty = false;
  let incentiveDirty = false;

  function table(headers, rows, label) {
    const box = build('div', null, 'pme-table-box');
    box.tabIndex = 0;
    box.setAttribute('aria-label', label);
    const table = build('table');
    const head = table.createTHead().insertRow();
    headers.forEach(label => {
      const th = build('th');
      th.scope = 'col';
      if (label instanceof Node) th.append(label);
      else th.textContent = label;
      head.append(th);
    });
    const body = table.createTBody();
    rows.forEach(cells => {
      const row = body.insertRow();
      cells.forEach((value, index) => {
        const cell = row.insertCell();
        if (value instanceof HTMLTextAreaElement || (value instanceof HTMLInputElement && value.type === 'text')) cell.dataset.label = headers[index];
        if (value instanceof Node) cell.append(value);
        else cell.textContent = value ?? '';
      });
    });
    box.append(table);
    return box;
  }



  function downloadWorkbook(bytes, filename) {
    const url = URL.createObjectURL(new Blob([bytes], {type:filename.endsWith('.xls')?'application/vnd.ms-excel':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
    const a = build('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  function renderSlip(slip, month, revision) {
    const page = build('article', null, 'pme-slip');
    const title = build('h2', monthText(month) + ' 급여명세서');
    const basics = build('dl', null, 'pme-slip-basics');
    for (const [label, value] of [['회사','농업회사법인 태장 주식회사'],['성명',slip.name],['사번',slip.employee_id],
      ['지급일',core.monthEnd(month)],['입사일',slip.hired_on],['퇴사일',slip.departed_on]]) {
      if (value) basics.append(build('dt', label), build('dd', value));
    }
    const amounts = build('div', null, 'pme-slip-amounts');
    for (const [label, items, total] of [['지급 내역',slip.earnings,slip.gross],['공제 내역',slip.deductions,slip.deduction]]) {
      const part = build('section');
      part.append(build('h3', label),
        table(['항목','금액'], [...items.map(({label,amount}) => [label, money(amount)]), ['합계',money(total)]], label));
      amounts.append(part);
    }
    const net = build('p', null, 'pme-net');
    net.append(build('span','실지급액'), build('strong',money(slip.net)));
    page.append(title, basics, amounts, net, build('h3','산출 근거'), build('p',slip.basis,'pme-basis'),
      build('p','발행 버전 ' + revision,'pme-print-rev'));
    return page;
  }

  function showSlip(slip, month, revision) {
    const bulk = Array.isArray(slip);
    const people = bulk ? slip : [slip];
    const subject = bulk ? '전체_'+people.length+'명' : slip.name;
    const pages = people.map(person => renderSlip(person, month, revision));
    const dialog = build('dialog', null, 'pme-dialog');
    dialog.setAttribute('aria-label', subject + ' 급여명세서');
    const actions = build('div', null, 'pme-actions pme-dialog-actions');
    const print = button('인쇄 · PDF 저장', async () => {
      const {printErpPdf} = await import('./erp-pdf.mjs');
      if (!dialog.isConnected || !dialog.open) return;
      const printSize = build('style', '@page { size: A4 portrait; margin: 16mm; }');
      document.head.append(printSize);
      document.body.classList.add('pme-printing');
      const cleanup = () => {
        document.body.classList.remove('pme-printing');
        printSize.remove();
      };
      try {
        printErpPdf(`태장_${month}_급여명세서_${subject}`, core.monthEnd(month), cleanup);
      } catch {
        cleanup();
      }
    });
    actions.append(button('닫기', () => dialog.close(), true), print);
    if (bulk) actions.prepend(build('strong','전체 '+people.length+'명 · 단면 인쇄'));
    dialog.append(actions, ...pages);
    document.body.append(dialog);
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    dialog.showModal();
  }

  function friendly(error) {
    if (error?.code === '57014') return '요청 시간이 초과됐습니다. 잠시 후 다시 시도해 주세요.';
    const code = String(error?.message || error);
    const messages = {
      PAYROLL_MONTH_END_FORBIDDEN:'현재 계정의 급여 업무 권한을 확인해 주세요.',
      PAYROLL_MONTH_END_STALE:'이 달의 자료가 다른 화면에서 변경됐습니다. 조회해서 최신 버전을 열어 주세요.',
      PAYROLL_MONTH_END_MISMATCH:'회신본과 ERP 검토본에 확인할 차이가 남아 있습니다.',
      PAYROLL_MONTH_END_SETTLEMENT:'전월 근태 차이를 다시 불러온 뒤 금액과 사유를 승인해 주세요.',
      PAYROLL_MONTH_END_TAX_PENDING:'자동 연결을 중단했습니다. 회신 누락·동명이인·사번 중복·지급액 차이를 확인하세요.',
      PAYROLL_MONTH_END_BAD_ROWS:'대상자, 세무 사번, 근태 또는 급여 입력 내용을 다시 확인해 주세요.',
      PAYROLL_MONTH_END_BASIS_REQUIRED:'명세서에 들어갈 산출 근거를 입력해 주세요.',
      PAYROLL_MONTH_END_CUTOFF:'근태 기준일은 선택한 급여월의 날짜여야 합니다.',
      PAYROLL_MONTH_END_ATTENDANCE_REVIEW:'근태가 바뀌었거나 확인이 필요합니다. 발송 이후 근태를 다시 대조해 주세요.',
      PAYROLL_MONTH_END_REASON_REQUIRED:'확정 후 재정산 사유를 입력해 주세요.',
    };
    return messages[code] || (/^(?:[가-힣]|ERP 초안)/.test(code) ? code : '처리하지 못했습니다. 입력을 확인하고 다시 시도해 주세요.');
  }

  async function readLedger(file,month,prior) {
    if (!file || !/\.xlsx?$/i.test(file.name)) throw new Error('급여대장 엑셀(.xlsx 또는 .xls)을 선택해 주세요.');
    if (!file.size) throw new Error('빈 파일입니다. 원본 엑셀을 다시 선택해 주세요.');
    if (file.size > 4*1024*1024) throw new Error('엑셀 파일은 4MB까지 읽을 수 있습니다.');
    if (!window.TaejangPayrollAttendanceXlsx?.parseXlsxFile) throw new Error('엑셀 읽기 기능을 불러오지 못했습니다. 연결 상태를 확인해 주세요.');
    let parsed;
    try { parsed = await window.TaejangPayrollAttendanceXlsx.parseXlsxFile(file); }
    catch { throw new Error('엑셀을 읽지 못했습니다. 암호를 해제하고 Excel 통합 문서(.xlsx)로 다시 저장해 주세요.'); }
    if (prior) return core.parsePriorTaxLedger(parsed.sheets,month);
    try { return core.parseTaxLedger(parsed.sheets,month); }
    catch (error) {
      if (parsed.sheets.some(s=>s.sheetName==='급여대장 초안' || s.sheetName==='일자별 근태') || /세무사\s*전달용|초안/.test(file.name)) {
        throw Error('세무사에게 보낸 초안인지 확인하세요. 사번과 공제 내역이 채워진 회신본을 선택하세요. '+error.message);
      }
      throw error;
    }
  }

  function annualCards(year,data) {
    const {attendanceCount,paidCount,calendarDiffs,baseAllowed,hourlyCount,minimumWage,belowCount,rates} = data;
    const baseAmount = baseAllowed === true ? data.baseAmount : null;
    const count = n => Number.isSafeInteger(n) && n >= 0;
    if (data.year !== year || typeof baseAllowed !== 'boolean' || ![attendanceCount,paidCount,hourlyCount].every(count)
        || !Array.isArray(calendarDiffs) || !Array.isArray(rates) || rates.length !== 4
        || ![baseAmount,minimumWage].every(n => n === null || (count(n) && n > 0))
        || (belowCount !== null && (!count(belowCount) || belowCount > hourlyCount))) throw Error();
    const cards = build('div',null,'pme-year-grid');
    function card(title,warning,help) {
      const box = build('div');
      box.append(build('strong',title));
      if (warning) box.append(build('strong',warning,'pme-year-warning'));
      box.append(build('span',help,'pme-help'));
      cards.append(box);
      return box;
    }
    const calendar = card('평일 휴일 · 근태 '+attendanceCount+'일 / 급여 유급 '+paidCount+'일',
      calendarDiffs.length ? '서로 다르게 등록된 날짜 '+calendarDiffs.length+'건' : !attendanceCount ? '등록 내역 없음' : '',
      '주말과 명칭은 제외합니다. 회사 지정 휴무 등 예외를 근태·급여 달력에서 확인하세요.');
    for (const row of calendarDiffs) {
      if (!row.date.startsWith(year+'-') || (row.attendance === null) === (row.payroll === null)
          || typeof (row.attendance ?? row.payroll) !== 'string') throw Error();
      calendar.append(build('span',row.date.slice(5)+' '+(row.attendance ?? row.payroll)
        +(row.attendance === null ? ' · 급여에만 등록' : ' · 근태에만 등록')));
    }
    card('부담기초액'+(baseAmount ? ' · '+money(baseAmount) : ''),
      !baseAllowed ? '월간 서류 조회 권한 필요' : baseAmount ? '' : '연도별 금액 미등록',
      !baseAllowed ? '월간 용역 서류 담당자에게 금액 확인을 요청하세요.'
        : baseAmount ? '월간 용역 서류에 적용할 금액을 계약 기준과 대조하세요.'
        : '월간 용역 서류 담당자에게 '+year+'년 계약 기준 확인과 금액 등록을 요청하세요.');
    card('기준 시급'+(minimumWage ? ' · '+money(minimumWage) : ''),
      !hourlyCount ? '대상 없음' : !minimumWage || belowCount === null ? '비교 불가' : belowCount ? '기준 미만 '+belowCount+'명' : '',
      '현재 재직자 중 1월 1일 시급 적용 '+hourlyCount+'명. '+(hourlyCount && minimumWage && belowCount===0 ? '기준 미만 0명. ' : '')+'직원 관리에서 급여 조건을 확인하세요.');
    const insurance = card('근로자 보험료율', '', '매월 1일 기준입니다. 확인이 필요한 달은 급여 담당자에게 요율 등록 상태를 문의하세요.');
    const percent = new Intl.NumberFormat('ko-KR',{style:'percent',maximumFractionDigits:6});
    for (const [code,title] of [['national_pension','국민연금'],['health_insurance','건강보험'],
      ['long_term_care','장기요양 (건강보험료 대비)'],['employment_insurance','고용보험']]) {
      const {months} = rates.find(row=>row.code === code);
      if (!Array.isArray(months) || months.length !== 12) throw Error();
      for (let start=0,end;start<12;start=end) {
        const rate = months[start];
        if (rate !== null && !(Number.isFinite(rate) && rate > 0 && rate <= 1)) throw Error();
        end = start+1;
        while (end<12 && months[end]===rate) end++;
        const period = start+1 === end ? end+'월' : (start+1)+'~'+end+'월';
        insurance.append(build('span',title+' · '+period+' '+(rate === null ? '확인 필요' : percent.format(rate)),
          rate === null ? 'pme-year-warning' : ''));
      }
    }
    return cards;
  }

  function profitCards(selected,data) {
    const {sales,salesCount,draftCount,incentive,payroll,expenses,expenseCount,receipts,profit} = data;
    const count = n => Number.isSafeInteger(n) && n >= 0;
    if (data.month !== selected+'-01' || !Number.isSafeInteger(sales) || ![salesCount,draftCount].every(count)
        || (!salesCount && sales !== 0) || ![incentive,payroll,expenses,expenseCount].every(n=>n===null || count(n))
        || (expenses===null) !== (expenseCount===null) || !Array.isArray(receipts) || receipts.length !== (expenseCount ?? 0)
        || receipts.some(r=>!count(r.amount) || !r.amount || typeof r.location!=='string' || !r.location.trim()
          || !/^\d{4}-\d\d-\d\d$/.test(r.date) || !r.date.startsWith(selected+'-'))
        || receipts.reduce((sum,r)=>sum+r.amount,0) !== (expenses ?? 0)) throw Error();
    const ready = salesCount>0 && draftCount===0 && ![incentive,payroll,expenses].includes(null);
    if (ready ? !Number.isSafeInteger(profit) || BigInt(profit)!==BigInt(sales)+BigInt(incentive)-BigInt(payroll)-BigInt(expenses)
        : profit!==null) throw Error();

    const result = build('div');
    const total = !ready ? '계산 보류' : profit>0 ? '예상 이익 '+money(profit) : profit<0 ? '예상 손실 '+money(-profit) : '손익 균형 0원';
    const grid = build('div',null,'pme-year-grid');
    result.append(build('strong',total,'pme-profit-total'+(!ready || profit<0 ? ' pme-year-warning' : '')),
      build('p','등록된 네 항목만 합산한 운영 참고액입니다. 매입·수수료 등 기타 비용은 제외하므로 회계상 순이익과 다를 수 있습니다.','pme-help'),grid);
    function card(label,amount,detail,warning) {
      const box = build('div');
      box.append(build('span',label),build('strong',amount===null ? '미확인' : money(amount)),build('span',detail,'pme-help'));
      if (warning) box.append(build('span',warning,'pme-year-warning'));
      grid.append(box);
    }
    card('＋ 확정 매출',sales,'매출일 기준 '+salesCount+'건 · 조정 후 부가세 포함',
      draftCount ? '매출·정산에서 미확정 '+draftCount+'건을 확인하세요.' : !salesCount ? '매출·정산에서 해당 월의 매출을 확인하세요.' : '');
    card('＋ 장려금 결정액',incentive,'관리월 기준 · 입금액 제외',
      incentive===null ? '고용장려금 점검에서 결정액을 확인하세요.' : '');
    card('－ 확정 급여',payroll,'급여월 기준 · 세전 지급합계',
      payroll===null ? '급여 확정 여부와 지급합계를 확인하세요.' : '');
    card('－ 팀 구매 지출',expenses,expenses===null ? '결제일 기준' : '결제일 기준 · 구매 완료 '+expenseCount+'건',
      expenses===null ? '팀 구매 전체 조회 권한이 필요합니다.' : '');
    if (receipts.length) {
      const details = build('details');
      const list = build('ul');
      for (const r of receipts) list.append(build('li',r.date+' · '+money(r.amount)+' · '+r.location));
      details.append(build('summary','영수증 보관 위치 · '+receipts.length+'건'),list);
      result.append(details);
    }
    return result;
  }

  function mount(root, {rpc, manage, month = today().slice(0,7)}) {
    async function exportRates(period) {
      try { return (await rpc('payroll_annual_reference_review',{p_year:Number(period.slice(0,4))})).rates; }
      catch { return []; } // An unavailable reference must not block a saved draft.
    }
    function downloadDraft(period,draft,revision) {
      return exportRates(period).then(rates => {
        if (!root.isConnected || period!==monthInput.value || period!==month) return;
        const bytes = core.draftWorkbook(period,draft,revision,window.TaejangAttendanceMonthlyXlsx,rates);
        downloadWorkbook(bytes,`태장_급여대장_${period}_초안_v${revision}.xlsx`);
      }).catch(error=>message(friendly(error),true));
    }
    activeRoot = root;
    dirty = false;
    incentiveDirty = false;
    const owner = window.TaejangApp;
    const actor = owner?.getAccessContext?.()?.id;
    root.classList.add('payroll-month-end');
    let tab = manage ? 0 : 2;
    let data = {};
    let draftRows = [];
    let attendanceRows = null;
    let draftReference = null;
    let importedName = '';
    let previousPay, showChanges = false;
    let review = null;
    let cutoff = '';
    let busy = false;
    let editComparison = false;
    let correctionsDraft = null;
    let loadedCutoff = '';
    let revisionReason = null;
    let reviewedDetails = false;
    let attendanceReview = null;
    let selectedFile = null;
    let editingDraft = false;
    let stepIndex = 0;

    const heading = build('header', null, 'pme-heading');
    heading.append(build('h1',manage ? '급여 관리' : '급여명세서'));
    if (!manage) heading.append(build('p','확정된 직원 명세서를 열고 인쇄해 교부합니다.'));
    const monthInput = input('month', month);
    const controls = build('div', null, 'pme-actions pme-period-actions pme-month');
    controls.append(field('급여월',monthInput), button('조회', () => load(monthInput.value), true));
    heading.append(controls);
    const nav = build('nav', null, 'pme-steps');
    nav.setAttribute('aria-label','급여 업무 단계');
    const notice = build('p', '', 'pme-notice');
    notice.setAttribute('role','status');
    notice.hidden = true;
    const body = build('section', null, 'pme-body');
    const overview = build('section',null,'pme-overview');
    overview.hidden = true;
    const checks = build('section',null,'pme-checks');
    checks.hidden = true;
    checks.setAttribute('aria-label','월 마감 누락 점검');
    checks.setAttribute('aria-live','polite');
    let checkVersion = 0;
    const incentive = build('details',null,'pme-incentive');
    incentive.hidden = true;
    const annual = build('details',null,'pme-annual');
    annual.hidden = true;
    const profit = build('details',null,'pme-profit');
    profit.hidden = true;
    root.replaceChildren(heading,...(manage ? [overview] : []),nav,notice,body);
    const jump=button('월 마감 점검 · 부가 자료',()=>{
      checks.tabIndex=-1;
      checks.focus({preventScroll:true});
      checks.scrollIntoView({block:'start'});
    },true);
    if (manage) {
      const extras=build('section',null,'pme-extras');
      extras.append(incentive,profit,annual);
      controls.append(jump);
      root.append(checks,extras);
    }
    monthInput.addEventListener('input', () => {
      const requiresLoad = monthInput.value !== month;
      body.inert = requiresLoad;
      nav.inert = requiresLoad;
      overview.hidden = requiresLoad || !nav.children.length;
      checks.hidden = overview.hidden;
      jump.hidden = overview.hidden;
      incentive.hidden = overview.hidden;
      annual.hidden = overview.hidden;
      prepareProfit();
      message(requiresLoad ? '선택한 급여월의 자료를 보려면 조회를 눌러 주세요.' : '');
    });

    function currentManager(selected) {
      return activeRoot === root && root.isConnected && month === selected &&
        monthInput.value === selected && window.TaejangApp === owner && owner?.getRoute?.() === 'operations_manager' &&
        owner.can?.('payroll.manage') && owner.getAccessContext?.()?.id === actor &&
        !owner.getAccessContext?.()?.role_simulation?.active && window.TaejangMenuAuthority?.allowed('payroll.manage',true) !== false;
    }

    function canReadProfit(selected) {
      return manage && currentManager(selected) && owner.hasCapabilityContract?.() && owner.can('erp_sales.read') &&
        owner.getActualRoles?.()?.includes('operations_manager') && owner.getEffectiveRoles?.()?.includes('operations_manager') &&
        window.TaejangMenuAuthority?.allowed('erp_sales.manage',true) !== false;
    }

    function prepareProfit() {
      const selected = month;
      profit.ontoggle = null;
      profit.open = false;
      profit.replaceChildren();
      profit.hidden = overview.hidden || !canReadProfit(selected);
      if (profit.hidden) return;
      const result = build('div');
      result.setAttribute('aria-live','polite');
      const retry = button('손익 다시 조회',read,true);
      const heading = build('div',null,'pme-actions');
      heading.append(build('span','조회 전용 · 저장된 자료만 반영합니다.','pme-help'),retry);
      profit.append(build('summary','월 손익 · '+monthText(selected)),heading,result);
      let version = 0;
      profit.ontoggle = () => {
        if (profit.open) void read();
        else { version++; result.replaceChildren(); }
      };
      async function read() {
        const id = ++version;
        const current = () => version===id && result.isConnected && profit.open && canReadProfit(selected);
        if (!current()) return prepareProfit();
        retry.disabled = true;
        result.replaceChildren(build('p','손익 조회 중…'));
        try {
          const row = await rpc('payroll_monthly_profit_review',{p_month:selected+'-01'});
          if (current()) result.replaceChildren(profitCards(selected,row));
        } catch (error) {
          if (current()) result.replaceChildren(build('p',error?.code==='42501' ?
            '급여와 매출 조회 권한을 확인하세요.' : '월 손익을 불러오지 못했습니다. ‘손익 다시 조회’를 눌러 주세요.'));
        } finally {
          if (version===id) {
            retry.disabled = false;
            if (!current()) result.replaceChildren();
          }
        }
      }
    }

    function prepareAnnual() {
      const selected = month;
      const year = Number(selected.slice(0,4));
      const result = build('div');
      result.setAttribute('aria-live','polite');
      const retry = button('기준 다시 조회',read,true);
      const heading = build('div',null,'pme-actions');
      heading.append(build('span','조회 전용 · 급여와 설정은 바뀌지 않습니다.','pme-help'),retry);
      annual.open = false;
      annual.hidden = false;
      annual.replaceChildren(build('summary','연도별 기준 대조 · '+year+'년'),heading,result);
      annual.ontoggle = () => { if (annual.open && !result.hasChildNodes()) void read(); };
      async function read() {
        const current = () => result.isConnected && currentManager(selected);
        if (!current()) return;
        retry.disabled = true;
        result.replaceChildren(build('span','기준 조회 중…'));
        try {
          const data = await rpc('payroll_annual_reference_review',{p_year:year});
          if (current()) result.replaceChildren(annualCards(year,data));
        } catch (error) {
          if (error?.code==='42501' && current()) return clearSensitive();
          if (current()) result.replaceChildren(build('p','기준을 불러오지 못했습니다. ‘기준 다시 조회’를 눌러 주세요.'));
        } finally {
          retry.disabled = false;
          if (!current()) result.replaceChildren(build('p','급여월 선택이 바뀌었습니다. ‘기준 다시 조회’를 눌러 주세요.'));
        }
      }
    }

    function prepareIncentive() {
      const selected = month;
      const current = () => currentManager(selected);
      const status = build('p','','pme-help');
      status.setAttribute('role','status');
      const form = build('div',null,'pme-incentive-form');
      const controls = build('div',null,'pme-actions');
      const load = button('장려금 조회',()=>submit(null),true);
      const save = button('장려금 저장',()=>{
        if (amounts.some(key=>!fields[key+'_on'].validity.valid)) {
          status.textContent='날짜를 끝까지 입력하거나 모두 지워 주세요.'; return;
        }
        const payload = values();
        if (!payload) { compare(); return; }
        if (!payload.period && !Object.keys(fields).some(key=>payload[key] != null && key!=='period')) {
          status.textContent='대상 기간, 금액, 날짜 중 한 가지 이상 입력하세요.'; return;
        }
        submit(payload);
      });
      const period = input('text');
      period.maxLength = 100;
      period.placeholder = '예: 2026년 4분기 · 미확인은 빈칸';
      const fields = {period};
      const stages = build('div',null,'pme-incentive-stages');
      const amounts = ['applied','decided','received'];
      for (const [key,label,dateLabel] of [['applied','신청액','신청일'],['decided','결정액','결정일'],['received','누적 입금액','최근 입금일']]) {
        const group = build('div');
        const amount = fields[key] = input('text');
        amount.inputMode = 'numeric';
        amount.placeholder = '미확인';
        amount.addEventListener('blur',()=>{
          if (/^\d{1,12}$/.test(amount.value)) amount.value=format.format(Number(amount.value));
        });
        const day = fields[key+'_on'] = input('date');
        group.append(field(label+' (원)',amount),field(dateLabel,day));
        stages.append(group);
      }
      const result = build('div',null,'pme-result');
      result.setAttribute('aria-live','polite');
      let revision;
      function values() {
        const data = {revision,period:period.value.trim()};
        for (const key of amounts) {
          const value = fields[key].value.trim();
          if (value && !/^(?:\d{1,12}|\d{1,3}(?:,\d{3}){1,3})$/.test(value)) return null;
          data[key] = value ? Number(value.replaceAll(',','')) : null;
          data[key+'_on'] = fields[key+'_on'].value || null;
        }
        return data;
      }
      function compare() {
        const v = values();
        if (!v) { result.textContent='금액은 12자리 이내의 0 이상 정수로 입력하세요.'; return; }
        const decision = v.applied == null || v.decided == null ? '비교 대기' :
          v.decided === v.applied ? '일치' : money(Math.abs(v.decided-v.applied))+(v.decided>v.applied?' 증액':' 감액');
        const deposit = v.decided == null || v.received == null ? '비교 대기' :
          v.received === v.decided ? '일치' : v.received > v.decided ? '초과 입금 '+money(v.received-v.decided) :
            (v.received ? '일부 입금 · 잔액 ' : '미입금 ')+money(v.decided-v.received);
        result.replaceChildren(build('span','신청 대비 결정 · '+decision),build('span','결정 대비 입금 · '+deposit));
      }
      function submit(payload) {
        if (!current() || busy) return;
        if (!payload && incentiveDirty && !window.confirm('장려금 입력을 버리고 저장된 내용을 다시 조회할까요?')) return;
        update(async()=>{
          try {
            const row = await rpc('payroll_incentive_review',{p_month:selected+'-01',p_data:payload});
            if (!current()) return;
            if (!Number.isInteger(row?.revision) || row.revision < 0 || (payload && row.revision !== payload.revision+1)
                || (row.revision > 0 && (typeof row.period !== 'string' || row.period.length > 100 || !amounts.every(key =>
                  (row[key] === null || (Number.isInteger(row[key]) && row[key] >= 0 && row[key] <= 999999999999)) &&
                  (row[key+'_on'] === null || /^\d{4}-\d\d-\d\d$/.test(row[key+'_on'])))))) throw Error();
            revision = row.revision;
            for (const [key,control] of Object.entries(fields)) {
              control.value = amounts.includes(key) && row[key]!=null ? format.format(row[key]) : row[key] ?? '';
            }
            incentiveDirty = false;
            if (payload) prepareProfit();
            form.hidden = save.hidden = false;
            load.textContent = '장려금 다시 조회';
            compare();
            status.textContent = payload ? '저장했습니다.' : revision ? '저장된 합계를 불러왔습니다.' : '저장된 기록이 없습니다.';
          } catch (error) {
            if (error?.code==='42501') return clearSensitive();
            if (current()) status.textContent = error?.code==='40001' || error?.message?.includes('PAYROLL_INCENTIVE_STALE')
              ? '다른 사용자가 수정했습니다. 입력을 따로 보관한 뒤 다시 조회하세요.'
              : payload ? '저장 실패 · 금액과 날짜를 확인하고 다시 저장하세요.' : '조회 실패 · 장려금 조회를 다시 눌러 주세요.';
          } finally { if (current()) message(''); }
        });
      }
      form.addEventListener('input',()=>{incentiveDirty=true;status.textContent='저장 전';compare();});
      form.append(field('지급 대상 기간',period),stages,result);
      form.hidden = save.hidden = true;
      controls.append(load,save,button('증빙 초안 엑셀',()=>{
        if (!current()) return;
        if (revisionReason !== null || editingDraft || !data.latest?.confirmed_at) {
          status.textContent='해당 월 급여를 확정한 뒤 증빙 초안을 받을 수 있습니다.'; return;
        }
        update(async()=>{
          try {
            const latest = await request('read');
            if (!current()) return;
            if (latest.latest?.id !== data.latest.id) { status.textContent='급여가 변경됐습니다. 급여월을 다시 조회하세요.'; return; }
            downloadWorkbook(core.incentiveWorkbook(selected,latest.latest,latest.publication,window.TaejangAttendanceMonthlyXlsx),
              '고용장려금_증빙초안_'+selected+'_v'+latest.latest.revision+'.xlsx');
            status.textContent='확정 급여와 근태 기준 초안입니다. 신청 대상은 직접 확인하세요.';
          } catch (error) {
            if (error?.code==='42501') return clearSensitive();
            if (current()) status.textContent=friendly(error);
          }
          finally { if (current()) message(''); }
        });
      },true));
      incentiveDirty = false;
      incentive.hidden = false;
      incentive.replaceChildren(build('summary','고용장려금 점검 · '+monthText(selected)),
        build('p','관리월별 합계 한 건을 기록합니다. 미확인은 빈칸, 확인된 0원은 0을 입력하세요. 추가 입금은 처음 기록한 관리월에서 통장으로 확인한 누적액을 수정하세요.','pme-help'),
        form,controls,status,build('p','증빙 초안은 선택한 급여월 한 달의 확정 급여와 근태 자료입니다. 지급 대상과 장려금액은 직접 확인하세요.','pme-help'));
    }

    async function checkMonth() {
      const version = ++checkVersion;
      const first = month + '-01';
      checks.hidden = jump.hidden = false;
      jump.textContent='월 마감 점검 · 부가 자료';
      checks.replaceChildren(build('span',monthText(month)+' 마감 누락 점검 중…'));
      const current = () => version === checkVersion && activeRoot === root && checks.isConnected;
      const retry = button('다시 점검',checkMonth,true);
      try {
        const result = await rpc('payroll_month_end_checks',{p_month:first});
        if (!current()) return;
        const groups = [
          ['근태 미확정',result.unconfirmed_dates,'attendance.view','출근부'],
          ['연차 미등록',result.missing_leave,'leave.manage','연차 관리'],
          ['다음 달 연차 발생 재검토',result.monthly_holds,'leave.manage','연차 관리'],
          ['보험 공제 미설정',result.missing_deductions,'employee.manage','직원 관리']
        ];
        if (result.month !== first || groups.some(([,items]) => !Array.isArray(items))
          || [result.through,result.staff_through].some(day => day !== null && !day?.startsWith(month+'-'))) throw Error();
        const missing = groups.filter(([,items]) => items.length);
        const status = !result.staff_through ? '점검 대상일 없음' : missing.length ? missing.length+'개 항목 확인 필요' : '누락 없음';
        const heading = build('div',null,'pme-actions');
        if (missing.length) jump.textContent='월 마감 점검 · '+status;
        heading.append(build('strong',monthText(month)+' 마감 점검 · '+status),retry);
        checks.replaceChildren(heading);
        if (result.staff_through) checks.append(build('span',
          (result.through ? '근태 '+result.through+'까지' : '근태 점검 대상일 없음')+' · 인사 '+result.staff_through+'까지','pme-help'));
        for (const [label,items,key,destination] of missing) {
          const dates = key === 'attendance.view';
          const detail = build('details');
          detail.append(build('summary',label+' '+items.length+(dates?'일':'명')));
          if (items === result.monthly_holds) detail.append(build('p','만근 확인이 보류됐거나 근태 변경 후 연차 발생 내역이 맞지 않습니다.','pme-help'));
          detail.append(build('p',items.map(item => dates ? Number(item.slice(-2))+'일' : item.name+' ('+item.employee_id+')').join(', ')));
          const registry = window.TaejangPlatformNavigationRegistry;
          const app = window.TaejangApp;
          const allowed = registry?.roleAllows(registry.byKey(key),app?.getRoute?.(),app);
          if (window.TaejangMenuAuthority?.allowed(key,allowed) ?? allowed) {
            const link = build('a',destination+' 열기 (새 탭)');
            link.href = '?view='+key;
            link.target = '_blank';
            link.rel = 'noopener';
            detail.append(link);
          }
          checks.append(detail);
        }
      } catch {
        if (current()) {
          jump.textContent='월 마감 점검 · 재조회 필요';
          checks.replaceChildren(build('span',monthText(month)+' 마감 점검을 불러오지 못했습니다.'),retry);
        }
      }
    }

    function message(text, error = false) {
      notice.textContent = text;
      notice.hidden = !text;
      notice.dataset.error = String(error);
      if (error && notice.getBoundingClientRect().top < 80) notice.scrollIntoView({block:'center'});
    }
    function update(job) {
      if (busy) return;
      busy = true;
      root.setAttribute('aria-busy','true');
      // Freeze interactive inputs during write and read operations to preserve the captured values.
      const controls = [...root.querySelectorAll('button, input, textarea')].filter(node => !node.disabled);
      controls.forEach(node => {node.disabled = true;});
      message('처리 중입니다.');
      Promise.resolve().then(job).catch(error => { if (root.isConnected) message(friendly(error), true); }).finally(() => {
        controls.forEach(node => {node.disabled = false;});
        busy = false;
        root.removeAttribute('aria-busy');
      });
    }
    function clearSensitive() {
      if (activeRoot !== root) return;
      previousPay = undefined;
      overview.replaceChildren();
      data = {};
      draftRows = [];
      attendanceRows = null;
      draftReference = null;
      review = null;
      dirty = false;
      document.querySelector('.pme-dialog')?.close();
      selectedFile = null;
      correctionsDraft = null;
      root.replaceChildren(build('p','급여 화면 권한을 다시 확인해 주세요.','message'));
      activeRoot = null;
    }
    const openTab = index => {
      if (tab === index) return;
      stepIndex = [1,3,5,2,4][index];
      tab = index; message(''); render();
      // Keep the next task visible even after leaving a long comparison table.
      nav.scrollIntoView({block:'start'});
    };
    const change = () => {
      dirty = true;
      if (tab === 0) editingDraft = true;
      refreshProgress();
    };
    function monthChanged() {
      if (monthInput.value !== month) throw new Error('급여월을 바꾼 뒤 조회해 주세요.');
    }
    const request = (action, values = {}) =>
      rpc('payroll_month_end', {p_month:month + '-01',p_action:action,p_data:values});
    function load(selected = month) {
      if (!/^\d{4}-\d{2}$/.test(selected)) { message('급여월을 선택해 주세요.', true); return; }
      if ((dirty || incentiveDirty) && !window.confirm('저장하지 않은 급여·장려금 입력을 버리고 조회할까요?')) {
        monthInput.value = month;
        body.inert = nav.inert = false;
        overview.hidden = false;
        checks.hidden = jump.hidden = false;
        incentive.hidden = false;
        annual.hidden = false;
        prepareProfit();
        message('');
        return;
      }
      update(async () => {
        const response = await rpc('payroll_month_end',{p_month:selected+'-01',p_action:'read',p_data:{}});
        if (!root.isConnected) return;
        month = selected;
        editingDraft = false;
        tab = manage ? 0 : 2;
        stepIndex = 0;
        monthInput.value = month;
        data = response;
        if (manage && data.latest && !data.progress) {
          tab = data.latest.confirmed_at ? 4 : 1;
          stepIndex = tab === 4 ? 4 : 3;
        }
        cutoff = data.latest?.draft?.cutoff || (today() < core.monthEnd(month) && today().startsWith(month) ? today() : core.monthEnd(month));
        draftRows = savedDraftRows(data.latest?.draft?.rows || []);
        attendanceRows = null;
        draftReference = null;
        importedName = '';
        previousPay = undefined;
        showChanges = false;
        review = data.latest?.review || null;
        if (review && !data.latest.confirmed_at) {
          const savedReview=review;
          review=core.applyReplyDeductions(data.latest.draft.rows,review);
          if (Object.keys(review.changes).some(id=>review.changes[id]!==savedReview.changes?.[id])) {
            review.details_reviewed=false;
          }
        }
        editComparison = false;
        correctionsDraft = null;
        selectedFile = null;
        revisionReason = null;
        reviewedDetails = review?.details_reviewed === true;
        attendanceReview = review?.attendance || null;
        loadedCutoff = data.latest?.draft?.cutoff || '';
        body.inert = nav.inert = false;
        overview.hidden = false;
        dirty = false;
        message('');
        render();
        if (manage) { prepareIncentive(); prepareProfit(); prepareAnnual(); void checkMonth(); }
      });
    }

    async function readPrevious() {
      if (previousPay) return previousPay;
      const previous = core.previousMonth(month);
      if (previous < '2020-01') return;
      const response = await rpc('payroll_month_end',{p_month:previous+'-01',p_action:'read',p_data:{}});
      if (!root.isConnected || activeRoot !== root) return;
      const ref = core.confirmedReference(previous,response.latest);
      previousPay = ref && ref.rows.length === response.latest.review.reply.length ? ref : null;
      return ref;
    }

    function updateOverview(steps) {
      const {latest,publication} = data;
      const confirmed = latest?.confirmed_at && revisionReason === null;
      const selected = draftRows.filter(selectedDraftRow);
      const rows = confirmed ? latest.review?.reply || [] : review?.reply && !editingDraft && tab===1
        ? core.reviewRows(selected,review) : selected;
      const stale = loadedCutoff && loadedCutoff !== cutoff;
      const totals = core.payTotals(rows);
      const missing = core.inputIssues(rows,month).length;
      const pendingTax = rows.filter(core.pendingTax).length;
      if (pendingTax && !missing && !confirmed && rows.every(r => r.deduction==null || String(r.deduction).trim()==='' || !core.payTotals([r]).invalid)) {
        totals.gross = rows.reduce((sum,r)=>sum+core.won(r.gross),0);
      }
      const source = confirmed ? '확정 회신' : editingDraft ? '작성 중인 초안' : review?.reply && tab===1 ? 'ERP 검토본' : latest ? '저장 초안' : '초안';
      const title = build('strong',monthText(month)+' · '+source);
      const metrics = build('div',null,'pme-metrics');
      for (const [label,value] of [['지급 대상',rows.length+'명'],['지급합계',totals.gross],['공제합계',totals.deduction],['실지급액',totals.net]]) {
        const item = build('div');
        item.append(build('span',label),build('strong',stale || value == null ? '—' : typeof value === 'number' ? money(value) : value));
        metrics.append(item);
      }
      let next, hint;
      if (confirmed) {
        const slips = publication && publication.id === latest.id ? publication.slips || [] : [];
        const remaining = slips.filter(s=>!publication.issued?.[s.employee_id]).length;
        hint = '월 마감 확인 · '+(!slips.length ? '교부 대상 확인 필요' : remaining ? '명세서 미교부 '+remaining+'명' : '명세서 교부 완료')+
          ' · 이체 여부는 은행에서 확인하세요.';
        next = tab === 2 || (tab === 4 && remaining) ? 5 : 4;
        if (tab === 2 && slips.length) hint = remaining
          ? '운영팀장에게 교부를 요청하고 전달 후 기록을 확인하세요. 미교부 '+remaining+'명'
          : '전원 교부 완료 · '+slips.length+'명';
      } else if (!loadedCutoff || stale || (steps[0].tone === 'alert' && (editingDraft || !latest))) {
        next = 0;
        hint = stale ? '근태 기준일이 변경되었습니다. 출근부를 다시 불러오세요.' :
          !loadedCutoff ? '근태 기준일을 확인하고 출근부를 불러오세요. 이전 급여대장은 참고용입니다.' : '근태 '+steps[0].status+' · 근태 열에서 날짜를 확인하세요.';
      } else if (!latest || editingDraft || revisionReason !== null) {
        next = 1;
        hint = !rows.length ? '지급할 직원을 선택하세요.' : !missing && pendingTax ? '세무 정보 미정 '+pendingTax+'명 · 초안 저장 가능' : totals.invalid ? '금액 확인 '+totals.invalid+'명 · 합계 계산 보류' :
          missing ? '입력 확인 '+missing+'명 · 누락 항목과 전월 정산 승인을 확인하세요.' : '지급 대상을 검토한 뒤 초안을 저장하세요.';
      } else if (selectedFile || review?.reply?.length || tab === 3 || tab === 1) {
        next = 3;
        hint = steps[3].tone === 'alert' ? '세무 회신 '+steps[3].status : '세무 회신과 발송 이후 근태를 대조하세요.';
      } else {
        next = 2;
        hint = '저장한 초안을 세무사에게 전달하고 발송 여부를 확인하세요.';
      }
      if (!confirmed && latest && !editingDraft && steps[0].tone === 'alert') hint += ' · 근태 '+steps[0].status;
      const action = build('div',null,'pme-actions');
      if (next === 3 && tab === 1) {
        hint = selectedFile ? '선택한 회신 엑셀을 대조하세요.' : !review?.reply ? '세무사에게 받은 최종 급여대장을 선택하세요.' :
          steps[3].tone === 'alert' ? hint : !attendanceReview ? '금액이 일치합니다. 발송 이후 근태를 대조하세요.' :
          !reviewedDetails ? '지급·공제 내역과 근태를 검토하고 확인란에 체크하세요.' : '확정하면 명세서가 생성됩니다. 이체와 교부는 별도입니다.';
      }
      action.append(build('span',hint));
      if (next !== stepIndex) action.append(button((next+1)+' '+steps[next].label+' 보기',()=>nav.children[next].click()));
      else if (next===3 && !review && !selectedFile) {
        action.append(button('세무사 회신 엑셀 선택',()=>body.querySelector('.pme-upload input[type=file]')?.click()));
      } else if (next===3 && selectedFile) {
        action.append(button('선택한 파일 대조하기',()=>body.querySelector('.pme-upload button')?.click()));
      }
      overview.replaceChildren(title,...(loadedCutoff || latest ? [metrics] : []),action);
      if (!rows.length || stale || month <= '2020-01') return;
      const details = build('details');
      details.open = showChanges;
      details.append(build('summary','전월 확정본과 비교'));
      details.addEventListener('toggle',()=>{
        if (!details.isConnected) return;
        showChanges = details.open;
        if (!showChanges || previousPay !== undefined || busy) return;
        update(async()=>{
          await readPrevious();
          if (root.isConnected && activeRoot === root) { refreshProgress(); message(''); }
        });
      });
      if (previousPay !== undefined) {
        const current = confirmed ? core.confirmedReference(month,latest)?.rows : rows;
        const changes = previousPay && current?.length === rows.length ? core.payChanges(current,previousPay.rows) : null;
        if (!previousPay || !changes) details.append(build('p','전월 확정본 또는 직원 연결 정보가 부족해 비교할 수 없습니다.'));
        else {
          const amounts = value => value && !value.invalid ? money(value.gross)+' / '+money(value.deduction) : '—';
          details.append(build('p','지급 대상과 금액 기준 · 입사 및 퇴사 여부는 직원 관리에서 확인하세요.','pme-help'),
            changes.length ? table(['직원','구분','전월 지급 / 공제','당월 지급 / 공제','실지급 증감'],changes.map(({name,kind,prior,now})=>
              [name,kind,amounts(prior),amounts(now),prior?.net != null && now?.net != null ? money(now.net-prior.net) : '—']),'전월 급여 변동') :
              build('p','지급 대상과 금액이 전월과 같습니다.'));
        }
      }
      overview.append(details);
    }

    function progress() {
      return core.payrollProgress({
        ...data,month,selected:draftRows.filter(selectedDraftRow),loaded:Boolean(loadedCutoff),
        stale:Boolean(loadedCutoff && loadedCutoff !== cutoff),editing:editingDraft,
        review,pendingFile:Boolean(selectedFile),revisionStarted:revisionReason !== null
      });
    }
    function refreshProgress(steps = manage ? progress() : []) {
      if (manage) updateOverview(steps);
      steps.forEach(({status,tone},i) => {
        const node = nav.children[i];
        node.dataset.tone = tone;
        node.lastChild.textContent = status;
        if (i === stepIndex) node.setAttribute('aria-current','step');
        else node.removeAttribute('aria-current');
      });
    }

    function render() {
      nav.replaceChildren();
      nav.hidden = !manage;
      if (manage) {
        const stages = progress();
        stages.forEach(({label},i) => {
          const step = button('',() => {
            if (busy || monthInput.value !== month) return;
            stepIndex = i;
            const next = [0,0,3,1,4,2][i];
            if (next !== tab) { tab = next; message(''); render(); }
            else refreshProgress();
            const focus = i === 0 ? body.querySelector('input[type=date]') :
              i === 1 ? body.querySelector('.pme-filter input') : null;
            (focus || nav.children[i]).focus({preventScroll:true});
            (focus || body).scrollIntoView({block:'start'});
          },true);
          step.append(build('span',(i+1)+' '+label),build('strong'));
          nav.append(step);
        });
        refreshProgress(stages);
      }
      body.replaceChildren();
      if (tab === 0) renderDraft();
      else if (tab === 1) renderReview();
      else if (tab === 3) renderHandoff();
      else if (tab === 4) renderPayment();
      else renderIssue();
    }

    function adviserDownload(saved) {
      const period=month;
      const current=()=>manage && actor && currentManager(period) && data.latest===saved;
      return button('세무사 전달용 다운로드 · 주민번호 포함',()=>{
        if (!current()) return message('운영총괄 권한과 급여월을 확인해 주세요.',true);
        if (editingDraft || revisionReason!==null) return message('변경한 초안을 먼저 저장해 주세요.',true);
        update(async()=>{
          const rates=await exportRates(period);
          if (!current()) return;
          try {
            const identities=await rpc('payroll_adviser_export',{p_month:period+'-01',p_revision:saved.id});
            if (!current()) return;
            if (!identities) throw Error('PAYROLL_ADVISER_ROSTER');
            const bytes=core.draftWorkbook(period,saved.draft,saved.revision,window.TaejangAttendanceMonthlyXlsx,rates,identities);
            downloadWorkbook(bytes,`태장_급여대장_${period}_v${saved.revision}_세무사전달용_주민번호포함.xlsx`);
            message('주민등록번호가 포함된 세무사 전달용 파일입니다. 회신본에서는 주민번호를 삭제해 주세요.');
          } catch(error) {
            if (!current()) return;
            const reason={
              PAYROLL_ADVISER_ROSTER:'직원관리의 사번, 입사·퇴사일, 근무반과 저장 명단을 대조해 주세요.',
              PAYROLL_ADVISER_MISSING:'직원관리에서 주민등록번호 등록 여부를 확인해 주세요.',
              PAYROLL_MONTH_END_STALE:'급여월을 다시 조회해 최신 초안을 열어 주세요.',
            }[error?.message];
            message(reason || '세무사 전달용 파일을 만들지 못했습니다. 급여와 주민번호 조회 권한을 확인해 주세요.',true);
          }
        });
      });
    }

    function renderHandoff() {
      const saved = data.latest;
      body.append(build('h2','세무사 전달 자료'));
      if (!saved || revisionReason !== null || editingDraft) {
        body.append(build('p','작성 중인 급여 초안을 먼저 저장해 주세요.','pme-help'),
          button('초안으로 이동',() => openTab(0)));
        return;
      }
      body.append(build('p',monthText(month)+' · v'+saved.revision+' · 근태 기준일 '+saved.draft.cutoff+
        ' · 지급 대상 '+saved.draft.rows.length+'명','pme-help'),
        build('p','세무사 전달용에는 직원관리의 주민등록번호와 근무반이 포함되며 조회 이력이 남습니다. 일반 초안에는 주민번호가 없습니다. 다운로드만으로 발송이 기록되지는 않습니다.'),
        adviserDownload(saved),
        button('저장 초안 다운로드 · v'+saved.revision,() => downloadDraft(month,saved.draft,saved.revision),true),
        button('세무 회신 대조로 이동',() => openTab(1)));
    }

    function transferPanel(saved) {
      const panel=build('section',null,'pme-review-task');
      const file=input('file');
      file.accept='.xlsx';
      const result=build('div',null,'pme-bank-result');
      panel.append(build('strong','농협 급여 대량이체'),
        build('p','계좌표는 이 화면에서만 읽습니다. 지급구분이 별도 지급인 직원은 제외하며, 계좌 누락이나 중복이 있으면 이체 파일을 만들 수 없습니다.','pme-help'),
        field('직원 계좌표 선택 (.xlsx)',file),result);
      const current=()=>panel.isConnected && activeRoot===root && monthInput.value===month && data.latest===saved;
      file.onchange=()=>{
        const chosen=file.files[0];
        result.replaceChildren();
        if (!chosen) return;
        update(async()=>{
          monthChanged();
          if (!/\.xlsx$/i.test(chosen.name) || !chosen.size || chosen.size>4194304) throw Error('계좌표는 4MB 이하의 XLSX 파일을 선택하세요.');
          let parsed;
          try { parsed=await window.TaejangPayrollAttendanceXlsx.parseXlsxFile(chosen); }
          catch { throw Error('계좌표를 읽을 수 없습니다. 엑셀 파일을 확인하세요.'); }
          if (!current()) return;
          const plan=core.bankPlan(month,saved,parsed.sheets);
          const list=table(['성명','실지급액','지급 방법'],plan.plan.map(r=>[r.name,money(r.net),
            r.problem || (r.separate ? '별도 지급' : r.code+' · 끝 '+r.account.slice(-4))]),'농협 지급구분 대조');
          const detail=build('details');
          detail.append(build('summary','전체 계좌 대조 · 끝 4자리'),list);
          if(plan.errors.length || !plan.lines.length) {
            result.append(build('p',plan.errors.length ? '생성 보류 · '+plan.errors.map(r=>r.name+' ('+r.problem+')').join(', ') : '농협 이체 대상이 없습니다.','pme-alert'),detail);
            message('계좌표를 정정한 뒤 다시 선택하세요.',true);
            return;
          }
          const info='농협 이체 '+plan.lines.length+'명 · '+money(plan.transfer);
          const other='별도 지급 '+plan.separate.length+'명 · '+money(plan.other);
          result.append(build('strong',info),build('p',other+' '+plan.separate.map(r=>r.name).join(', ')),detail);
          const ok=input('checkbox');
          const download=button('농협 대량이체 XLS 받기',()=>{
            if(!ok.checked || !current() || !window.confirm(info+' / '+other+'\n농협 이체 파일을 내려받을까요? 실제 송금은 진행되지 않습니다.')) return;
            update(async()=>{
              const latest=(await request('read')).latest;
              if (!current()) return;
              if (latest?.id!==saved.id || !latest.confirmed_at || latest.updated_at!==saved.updated_at) throw Error('PAYROLL_MONTH_END_STALE');
              const writer=await window.TaejangPayrollAttendanceXlsx.legacyXlsParser();
              if(!current()) return;
              const bytes=writer.buildTransferXls(plan.lines);
              const readback=writer.parseXlsArrayBuffer(bytes.buffer).sheets.find(s=>s.sheetName==='Sheet1')?.matrix;
              if (JSON.stringify(readback?.slice(1))!==JSON.stringify(plan.lines)) throw Error('농협 파일 대조에 실패했습니다. 다시 확인하세요.');
              downloadWorkbook(bytes,'태장_'+month+'_급여대량이체_농협.xls');
              message('농협에서 예금주·인원·금액을 확인하고 예약하세요. 별도 지급 대상은 따로 확인하세요.');
            });
          });
          download.disabled=true;
          ok.onchange=()=>{download.disabled=!ok.checked;};
          result.append(field('은행과 계좌, 이체 대상과 별도 지급 금액을 확인했습니다.',ok),download);
          message('계좌표 대조를 완료했습니다. 실제 예금주는 농협에서 확인하세요.');
          result.scrollIntoView({block:'nearest'});
        });
      };
      return panel;
    }

    function renderPayment() {
      const saved = data.latest;
      body.append(build('h2','급여 이체 대조'));
      if (!saved?.confirmed_at || revisionReason !== null || !saved.review?.reply?.length) {
        body.append(build('p','현재 급여 초안을 확정하면 지급 대상별 실지급액을 볼 수 있습니다.','pme-help'),
          button('세무 회신 대조로 이동',() => openTab(1)));
        return;
      }
      const rows = core.inDraftOrder(saved.draft.rows, saved.review.reply);
      const total = rows.reduce((sum,row) => sum+Number(row.net),0);
      const exportBank = button('농협 이체 대조표 엑셀', () => {
        if (!root.isConnected || activeRoot!==root || monthInput.value!==month || data.latest!==saved) return;
        try {
          const bytes = core.transferWorkbook(month,saved,window.TaejangAttendanceMonthlyXlsx);
          downloadWorkbook(bytes,'태장_'+month+'_v'+saved.revision+'_농협_이체대조용.xlsx');
          message('대조표를 받았습니다. 농협에서 수취인과 금액을 확인한 뒤 별도로 이체하세요.');
        } catch(error) { message(friendly(error),true); }
      });
      const actions = build('div',null,'pme-actions');
      actions.append(exportBank,button('명세서 교부로 이동',() => openTab(2),true),
        build('span','6단계에서 전체 명세서를 받고 운영팀장에게 보낼 요청문을 복사하세요.','pme-help'));
      body.append(build('p',monthText(month)+' · 확정 v'+saved.revision+' · 지급 대상 '+rows.length+'명 · 실지급 합계 '+money(total),'pme-result'),
        build('p','은행 업로드에는 대량이체 XLS를 사용하세요. 대조표는 전체 지급액 확인용입니다. 예약과 이체 결과는 농협에서 확인하세요.','pme-help'), transferPanel(saved), actions,
        table(['세무 사번','성명','실지급액'],rows.map(row => [row.tax_id,row.name,money(row.net)]),'확정 급여 이체 대조표'));
    }

    async function loadRoster(date=cutoff) {
      const response = await request('attendance',{cutoff:date});
      if (response.rows.some(r=>r.hourly>0 && r.gross==null)) {
        await Promise.all([import('./payroll-engine.js'),import('./payroll-weekly-holiday-policy.js')]);
      }
      const candidates = response.candidates || {};
      const roster = response.rows.filter(r=>!core.isReviewAccount(r)).map(r=>({...r,candidate:candidates[r.employee_id]}));
      const departed = Object.entries(candidates).filter(([id])=>!roster.some(r=>r.employee_id===id));
      roster.departed = departed.map(([,c])=>c.name+' '+c.changes.map(d=>d.date).join(', '));
      return roster;
    }

    function renderSettlements() {
      const pending = draftRows.filter(r=>r.candidate || r.settlement);
      if (attendanceRows?.departed?.length) body.append(build('p',
        '당월 명부 밖 전월 변동 · 별도 정산 확인 '+attendanceRows.departed.join(' / '),'pme-alert'));
      if (!pending.length) return;
      body.append(build('h3','전월 근태 차이 · '+pending.length+'명'));
      body.append(build('p','지급합계에서 차감할 금액은 음수, 더할 금액은 양수로 입력하세요. 차이가 없거나 이미 정산했다면 0원으로 승인하세요. 결근 제안액은 기본 시급분만 포함합니다.','pme-help'));
      for (const row of pending) {
        const item = row.settlement?.candidate || row.candidate;
        const panel = build('div',null,'pme-actions');
        const desc = d => d ? d.label+(d.minutes==null?'':' '+d.minutes+'분') : '기록 없음';
        body.append(build('strong',row.name+' · '+row.employee_id));
        for (const d of item.changes) body.append(build('p',d.date+' · '+desc(d.before)+' → '+desc(d.after),'pme-help'));
        if (row.settlement) {
          panel.append(build('span','승인 '+money(row.settlement.amount)+' · '+row.settlement.reason),
            button('승인 취소',()=>{
              row.gross=row.settlement.base;
              row.candidate=item;
              delete row.settlement;
              change(); render();
            },true));
        } else {
          const amount=input('text',item.suggestion ?? '');
          const reason=input('text','');
          reason.maxLength=120;
          panel.append(field('정산액(원)',amount),field('사유',reason),build('span','정산액과 사유가 명세서에 표시됩니다.','pme-help'),button('정산 승인',()=>{
            try {
              if (!row.selected) throw new Error('해당 직원을 지급 대상으로 선택해 주세요.');
              const decision=core.decide(row,amount.value,reason.value);
              if (!window.confirm(row.name+' 전월 정산 '+money(decision.amount)+'을 지급합계에 반영할까요?')) return;
              row.settlement=decision;
              row.gross=decision.base+decision.amount;
              change(); render(); message('초안 저장 시 승인 내역이 함께 기록됩니다.');
            } catch(error) { message(friendly(error),true); }
          }));
        }
        body.append(panel);
      }
    }

    // Search changes visibility only. Keep the original controls and save all rows.
    function employeeFilter(box,people,label,attention,only=false,bulk=null) {
      const bar=build('div',null,'pme-filter');
      const search=input('search');
      search.placeholder='이름 또는 사번';
      search.setAttribute('aria-label',label+' 직원 검색');
      const lines=Array.from(box.querySelectorAll('tbody > tr'));
      const eligible=bulk && people.some(p=>!core.isReviewAccount(p));
      const count=build('span',null,'pme-help');
      count.setAttribute('aria-live','polite');
      const all=button('',()=>{ only=false; search.value=''; refresh(); },true);
      const alerts=button('',()=>{ only=true; search.value=''; refresh(); },true);
      function refresh() {
        const term=search.value.trim().toLowerCase();
        let shown=0, pending=0;
        people.forEach((person,i)=>{
          const needs=attention(person);
          if (needs) pending++;
          const match=[person.name,person.employee_id,person.tax_id].some(v=>String(v??'').toLowerCase().includes(term));
          lines[i].hidden=(!match || (only && !needs)) && !lines[i].contains(document.activeElement);
          if (!lines[i].hidden) shown++;
        });
        all.textContent='전체 '+lines.length;
        alerts.textContent='확인 필요 '+pending;
        all.setAttribute('aria-pressed',String(!only));
        alerts.setAttribute('aria-pressed',String(only));
        count.textContent=shown ? shown+'명 표시' : '해당 직원 없음';
        if (bulk) {
          bulk.disabled=shown!==lines.length || !eligible;
          bulk.title=shown!==lines.length ? '전체 목록에서 일괄 선택할 수 있습니다.' : '';
        }
      }
      search.addEventListener('input',refresh);
      bar.append(search,all,alerts,count);
      box.before(bar);
      box.addEventListener('keydown',event=>{
        if (event.key!=='Enter' || event.isComposing || !event.target.matches('input[type=text]')) return;
        event.preventDefault();
        const column=event.target.closest('td').cellIndex;
        const step=event.shiftKey ? -1 : 1;
        for (let i=lines.indexOf(event.target.closest('tr'))+step;i>=0 && i<lines.length;i+=step) {
          const target=lines[i].cells[column].querySelector('input:not([readonly]):not(:disabled)');
          if (lines[i].hidden || !target) continue;
          target.focus();
          target.select();
          break;
        }
      });
      refresh();
      return refresh;
    }

    function renderDraft() {
      const saved = data.latest;
      body.append(build('h2','세무사무실에 보낼 급여대장'));
      const tools = build('div', null, 'pme-actions pme-period-actions');
      const picker = input('date',cutoff);
      picker.min = month + '-01';
      picker.max = today() < core.monthEnd(month) ? today() : core.monthEnd(month);
      const cutoffHint = build('p', '', 'pme-help');
      const controlsDraft = [];
      const dock=build('div',null,'pme-actions pme-dock');
      picker.addEventListener('input', () => {
        cutoff = picker.value;
        change();
        const stale = loadedCutoff !== cutoff;
        controlsDraft.forEach(node => { node.disabled = stale; });
        cutoffHint.hidden = !loadedCutoff || !stale;
        cutoffHint.textContent = cutoffHint.hidden ? '' : '근태 기준일이 바뀌었습니다. 출근부를 다시 불러와 주세요.';
      });
      tools.append(field('근태 기준일',picker), button('출근부 불러오기', () => update(async () => {
        monthChanged();
        if (!cutoff) throw new Error('근태 기준일을 선택해 주세요.');
        const roster = await loadRoster();
        if (!root.isConnected) return;
        const needsReference = roster.some(row => [row.tax_id, row.gross, row.deduction].some(value => value == null || value === ''));
        let referenceUnavailable = false;
        if (needsReference && !draftReference) {
          try { draftReference = previousPay ?? await readPrevious(); }
          catch { referenceUnavailable = true; }
        }
        if (!root.isConnected) return;
        loadedCutoff = cutoff;
        attendanceRows = roster;
        draftRows = core.prepareDraftRows(attendanceRows,draftRows,draftReference,loadedCutoff);
        stepIndex = progress()[0].tone === 'alert' ? 0 : 1;
        change();
        render();
        message(`${draftRows.filter(row => !core.isReviewAccount(row)).length}명 근태를 불러왔습니다. ` + (referenceUnavailable
          ? '전월 확정 자료를 조회하지 못했습니다. 다시 불러오거나 이전 세무대장 엑셀을 선택해 주세요.'
          : '지급 대상과 자동 입력값을 확인해 주세요.'));
      })));
      if (!saved?.confirmed_at && data.progress) tools.append(button('임시저장 불러오기',()=>update(async()=>{
        monthChanged();
        if (dirty && !window.confirm('현재 입력을 임시저장 내용으로 교체할까요?')) return;
        const {date,rows}=data.progress;
        const roster=await loadRoster(date);
        if (!root.isConnected) return;
        draftRows=core.restoreProgress(roster,rows,date);
        attendanceRows=roster;
        draftReference=null;
        importedName='';
        loadedCutoff=cutoff=date;
        dirty=false;
        render();
        message('직접 입력과 선택을 복원했습니다. 자동 금액은 다시 계산했습니다. 정산은 다시 승인해 주세요.');
      }),true));
      if (!saved?.confirmed_at && attendanceRows) {
        const temp=button('임시저장',()=>update(async()=>{
          monthChanged();
          if (!cutoff || cutoff!==loadedCutoff) throw Error('출근부를 다시 불러와 주세요.');
          const progress=await request('save_progress',{cutoff,rows:core.progressRows(draftRows),
            version:saved?.id??null,token:data.progress?.token??null});
          if (!root.isConnected) return;
          data.progress=progress;
          dirty=false;
          render();
          message('임시저장했습니다. 미입력 항목은 그대로 유지됩니다. 정산은 복원 후 다시 승인하세요.');
        }),true);
        temp.disabled=loadedCutoff!==cutoff;
        controlsDraft.push(temp);
        const adviser = button('세무사 검토용 엑셀', () => update(async () => {
          monthChanged();
          if (!cutoff || cutoff!==loadedCutoff) throw Error('출근부를 다시 불러와 주세요.');
          const period=month;
          const rates = await exportRates(period);
          if (!root.isConnected || month!==period) return;
          monthChanged();
          const bytes = core.adviserWorkbook(month,draftRows.filter(selectedDraftRow),cutoff,window.TaejangAttendanceMonthlyXlsx,rates);
          downloadWorkbook(bytes,`태장_급여대장_${month}_세무사검토용.xlsx`);
          message('검토용 엑셀을 내려받았습니다. 신규 입사자의 미정 항목은 빈칸입니다. 초안 저장과 발송은 별도입니다.');
        }),true);
        adviser.disabled = loadedCutoff!==cutoff;
        controlsDraft.push(adviser);
        tools.append(adviser);
        dock.append(temp);
      }
      if (saved) tools.append(adviserDownload(saved),button(`저장 초안 다운로드 · v${saved.revision}`, () =>
        downloadDraft(month,saved.draft,saved.revision), true));
      if (saved?.confirmed_at && revisionReason === null) {
        const reason = input('text');
        reason.maxLength = 250;
        tools.replaceChildren(adviserDownload(saved),button(`저장 초안 다운로드 · v${saved.revision}`,() => downloadDraft(month,saved.draft,saved.revision),true));
        body.append(tools,build('p',`확정된 급여월입니다. v${saved.revision} 명세서는 교부 화면에서 열 수 있습니다.`,'pme-empty'));
        body.append(field('재정산 시작 사유',reason),button('재정산 시작',() => {
          if (!reason.value.trim()) { message('재정산 사유를 입력해 주세요.',true); return; }
          revisionReason = reason.value.trim();
          change();
          render();
        },true));
        return;
      }
      cutoffHint.hidden = !loadedCutoff || loadedCutoff === cutoff;
      if (!cutoffHint.hidden) cutoffHint.textContent = '근태 기준일이 바뀌었습니다. 출근부를 다시 불러와 주세요.';
      body.append(tools,cutoffHint);
      if (!saved || attendanceRows) body.append(build('p','출근부를 불러오면 월말까지 초안을 자동 생성합니다. 오늘 미완료 근무와 남은 근무일은 예정으로 계산합니다.','pme-help'));
      if (attendanceRows || !draftRows.length) {
        const source = build('div',null,'pme-actions pme-import');
        const priorFile = input('file');
        priorFile.accept = '.xlsx,.xls';
        priorFile.disabled = Boolean(attendanceRows && loadedCutoff !== cutoff);
        if (attendanceRows) controlsDraft.push(priorFile);
        priorFile.addEventListener('change',() => {
          const chosen = priorFile.files[0];
          if (!chosen) return;
          update(async () => {
            monthChanged();
            let reference;
            try {
              if (!cutoff || !picker.validity.valid) throw new Error('급여월 안에서 근태 기준일을 선택해 주세요.');
              if (attendanceRows && loadedCutoff !== cutoff) throw new Error('출근부를 다시 불러와 주세요.');
              reference = await readLedger(chosen,month,true);
            } finally {
              priorFile.value = '';
            }
            if (!root.isConnected) return;
            const roster = attendanceRows || await loadRoster();
            if (!root.isConnected || activeRoot !== root) return;
            if (!roster.length) throw new Error('해당 기준일의 출근부에 대상자가 없습니다.');
            const current = attendanceRows ? draftRows : core.prepareDraftRows(roster,[],null,cutoff);
            const {rows,filled,replaced,hasNewValue} = core.previewPriorLedger(roster,current,reference,cutoff);
            if (!hasNewValue) throw new Error('추가로 채울 항목이 없습니다. 이름·사번·입사일과 기존 입력값을 확인해 주세요.');
            if (replaced && !window.confirm(`기존 참고값이 바뀌거나 지워지는 직원이 ${replaced}명입니다. 새 파일로 교체할까요?`)) {
              message('기존 자료를 유지했습니다.');
              return;
            }
            draftReference = reference;
            attendanceRows = roster;
            loadedCutoff = cutoff;
            importedName = chosen.name;
            draftRows = rows;
            stepIndex = progress()[0].tone === 'alert' ? 0 : 1;
            change();
            render();
            message(monthText(reference.month)+' '+(reference.source || '세무대장')+(filled?'으로 '+filled+'명의 빈 항목을 채웠습니다.':'')+
              (replaced?' 참고값 변경 '+replaced+'명':''));
          });
        });
        source.append(field('이전 급여대장 엑셀',priorFile),build('span',draftReference
          ? [monthText(draftReference.month), importedName || 'ERP 확정 자료'].join(' · ') : 'ERP 초안 또는 세무사 원본 · XLSX / XLS · 최대 4MB','pme-help'));
        body.append(source);
      }
      if (!draftRows.length) return;
      renderSettlements();
      const issues = build('p',null,'pme-alert');
      const bulk = input('checkbox');
      const bulkLabel = field('전체 선택',bulk);
      const selection = build('p',null,'pme-help');
      selection.setAttribute('aria-live','polite');
      const reviewHint = build('p', null, 'pme-help');
      const checkboxes = [];
      const needsReview = new Set();
      const eligible = draftRows.filter(row => !core.isReviewAccount(row));
      const attention=new Set();
      let refreshFilter;
      const syncSelection = () => {
        const selected = eligible.filter(selectedDraftRow);
        bulk.checked = Boolean(eligible.length && selected.length === eligible.length);
        bulk.indeterminate = selected.length > 0 && selected.length < eligible.length;
        const checks = core.inputIssues(selected,month);
        attention.clear();
        for (const row of selected) {
          if (needsReview.has(row) || checks.some(item=>item.startsWith(row.name+' ('))) attention.add(row);
        }
        refreshFilter?.();
        const waiting = selected.filter(r=>r.hired_on?.slice(0,7)===month && core.pendingTax(r));
        const excluded = eligible.filter(r=>!r.selected).map(r=>r.name);
        issues.textContent = [checks.length?'초안 저장 전 입력 필요 · '+checks.join(', '):'',waiting.length?'초안 저장 가능 · 회신 자동 입력 예정 · '+waiting.map(r=>r.name).join(', '):'',excluded.length?'미선택 · '+excluded.join(', '):''].filter(Boolean).join(' / ');
        issues.hidden = !issues.textContent;
        const pending = selected.filter(row => needsReview.has(row));
        reviewHint.hidden = !pending.length;
        reviewHint.textContent = pending.length
          ? `선택한 직원 중 ${pending.length}명의 근태 확인이 필요합니다. 근태 열에서 날짜를 펼쳐 반차와 출퇴근 기록을 확인해 주세요.` : '';
        selection.textContent = `지급 대상 ${selected.length}/${eligible.length}명 선택 · 입력 확인 ${checks.length}명`;
      };
      bulk.disabled = !eligible.length;
      bulk.addEventListener('change', () => {
        checkboxes.forEach(({check,row}) => { row.selected = check.checked = bulk.checked; });
        change();
        syncSelection();
      });
      const help=build('details');
      help.append(build('summary','자동 계산과 신규 입사자 입력 안내'),build('p','당월 입사자는 세무 사번·공제가 비어 있어도 초안 저장과 엑셀 다운로드가 가능합니다. 당월 산출값이 없으면 계약과 근태로 예상합니다. 전월 공제·지급 참고액과 수당, 휴일, 근무시간 차이를 확인해 주세요.','pme-help'));
      body.append(help,reviewHint,issues);
      const editor = (row, prop, label, mode) => {
        const box = prop === 'basis' ? build('textarea') : input('text');
        box.value = row[prop] ?? '';
        if (prop==='gross' && row.settlement) box.readOnly=true;
        if (prop === 'basis') box.rows = 3;
        box.setAttribute('aria-label',row.name + ' ' + label);
        if (mode) box.inputMode = mode;
        box.maxLength = prop === 'basis' ? 600 : 18;
        box.addEventListener('input', () => {
          row[prop] = box.value;
          (row.edited ??= new Set()).add(prop);
          change();
          syncSelection();
        });
        return box;
      };
      const draftTable = table([bulkLabel,'직원','근태','세무 사번','지급합계','공제합계','산출 근거'], draftRows.map(row => {
        const employee = build('div',null,'pme-identity');
        employee.append(build('strong',row.name + (row.staff ? '' : ' · 임원')),build('span',row.employee_id));
        if (row.position_name) employee.append(build('span',row.position_name + (row.hired_on ? ' · 입사 ' + row.hired_on : '')));
        if (row.referenceMonth) employee.append(build('span',`${monthText(row.referenceMonth)} 금액 참고`));
        const include = input('checkbox');
        include.checked = Boolean(row.selected);
        include.setAttribute('aria-label',row.name + ' 지급 대상 포함');
        include.addEventListener('change', () => { row.selected = include.checked; change(); syncSelection(); });
        checkboxes.push({check:include,row});
        const details = build('details');
        const { pending, planned, priorPending } = core.attendanceSummary(row.days,month);
        const labels = [];
        if (pending) labels.push(`당월 확인 필요 ${pending}일`);
        if (priorPending) labels.push(`전월 확인 필요 ${priorPending}일`);
        if (planned) labels.push(`예정 ${planned}일`);
        const summary = build('summary',labels.join(' · ') || '근태 상세');
        if (pending || priorPending) {
          needsReview.add(row);
          summary.className = 'pme-alert';
        }
        details.append(summary);
        const lines = build('div',null,'pme-days');
        for (const day of row.days) {
          const prefix = day.date.startsWith(month + '-') ? '' : '전월 ';
          const line = build('div',prefix + day.date.slice(5) + ' ' + day.label + (day.minutes == null ? '' : ' ' + day.minutes + '분'));
          if (day.label === '확인 필요') line.className = 'pme-difference';
          lines.append(line);
        }
        if (!row.days.length) lines.textContent = '근태 자료 없음';
        details.append(lines);
        return [include,employee,details,editor(row,'tax_id','세무 사번','numeric'),
          editor(row,'gross','지급합계','numeric'),editor(row,'deduction','공제합계','numeric'),editor(row,'basis','산출 근거')];
      }), '급여대장 입력');
      draftTable.classList.add('pme-draft');
      body.append(draftTable);
      refreshFilter=employeeFilter(draftTable,draftRows,'초안',row=>attention.has(row),false,bulk);
      draftTable.addEventListener('focusout',()=>queueMicrotask(refreshFilter));
      draftTable.previousElementSibling.append(build('span','Enter로 다음 직원 이동','pme-help'));
      syncSelection();
      const saveDraft = button('초안 저장·엑셀 다운로드', () => update(async () => {
        monthChanged();
        if (loadedCutoff !== cutoff) throw new Error('출근부를 다시 불러와 주세요.');
        const selected = draftRows.filter(selectedDraftRow);
        const rows = core.draftPayload(selected,month);
        const decisions=Object.fromEntries(selected.filter(r=>r.settlement).map(r=>[r.employee_id,{...r.settlement,approved:true}]));
        const revision = await request('save_draft',{cutoff,rows,decisions,token:data.progress?.token??null,version:saved?.id ?? null,reason:revisionReason});
        if (!root.isConnected) return;
        data.latest = revision;
        prepareProfit();
        data.progress = null;
        editingDraft = false;
        draftRows = savedDraftRows(revision.draft.rows);
        attendanceRows = null;
        review = revision.review || null;
        correctionsDraft = null;
        selectedFile = null;
        attendanceReview = review?.attendance || null;
        reviewedDetails = review?.details_reviewed === true;
        revisionReason = null;
        dirty = false;
        downloadDraft(month,revision.draft,revision.revision);
        openTab(3);
        message(`초안 v${revision.revision}을 저장하고 엑셀로 내려받았습니다.`);
      }));
      saveDraft.disabled = loadedCutoff !== cutoff;
      controlsDraft.push(saveDraft);
      dock.prepend(selection);
      dock.append(saveDraft);
      body.append(dock);
    }

    function renderReview() {
      body.append(build('h2',review ? '세무 회신과 대조' : '세무사 회신 엑셀 등록'));
      const saved = data.latest;
      if (!saved) {
        body.append(build('p','급여대장 초안을 저장하면 회신 파일을 대조할 수 있습니다.','pme-empty'));
        return;
      }
      if (editingDraft || revisionReason !== null) {
        body.append(build('p','작성 중인 초안을 먼저 저장하세요.','pme-help'),button('초안으로 이동',()=>openTab(0)));
        return;
      }
      if (saved.confirmed_at) {
        body.append(build('p',`초안 v${saved.revision}의 세무 회신을 확정했습니다.`,'pme-empty'),
          button('직원 명세서 보기',() => openTab(2)));
        return;
      }
      body.append(build('p',`초안 v${saved.revision} · 근태 기준일 ${saved.draft.cutoff} · 지급일 ${core.monthEnd(month)}`,'pme-help'));
      const formats=build('details');
      formats.append(build('summary','회신 엑셀 작성 방법'),build('p','기존 세무사 3줄 양식 또는 새 급여대장 첫 시트를 사용하세요. 새 양식은 세무 사번과 공제 내역을 채우고 무공제는 0원으로 입력한 뒤 계산하여 저장하세요.','pme-help'));

      const waiting = saved.draft.rows.filter(core.pendingTax);
      if (waiting.length && !review?.auto_tax) {
        body.append(build('p',waiting.map(row=>row.name).join(', ')+' · 회신 엑셀을 대조하면 미정 세무 사번과 공제액을 자동으로 채웁니다.','pme-help'));
      }
      const file = input('file');
      file.accept = '.xlsx,.xls';
      const pending = build('div',null,'pme-actions');
      const pendingName = build('span',null,'pme-help');
      let syncButtons = () => {};
      const clearFile = button('선택 취소',() => {
        selectedFile = null;
        file.value = '';
        updatePending();
        file.focus();
      },true);
      pending.append(pendingName,clearFile);
      const updatePending = () => {
        refreshProgress();
        pending.hidden = !selectedFile;
        loadReply.disabled = !selectedFile;
        pendingName.textContent = selectedFile ? '선택한 파일 · '+selectedFile.name : '';
        syncButtons();
      };
      file.addEventListener('change',() => {
        selectedFile = file.files[0] || null;
        message('');
        change();
        updatePending();
        if (selectedFile) {
          loadReply.focus({preventScroll:true});
          source.scrollIntoView({block:'center'});
        }
      });
      const loadReply = button('회신 엑셀 대조',() => update(async () => {
        monthChanged();
        const chosen = selectedFile;
        if (!chosen) throw new Error('세무사 회신 엑셀을 먼저 선택해 주세요.');
        let reply;
        try {
          reply = await readLedger(chosen,month,false);
        } catch (error) {
          const previous = review ? ' 기존 대조 내용은 보관했습니다.' : '';
          file.value = '';
          throw new Error(friendly(error) + previous);
        }
        const fingerprint = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await chosen.arrayBuffer())),
          byte => byte.toString(16).padStart(2,'0')).join('');
        if (!root.isConnected || activeRoot !== root) return;
        const same = review?.fingerprint === fingerprint;
        if ((editComparison || (!same && Object.keys(review?.changes || {}).length)) &&
            !window.confirm('반영한 지급액과 산출 근거 정정은 유지합니다. 공제액은 새 회신으로 대조하며 편집 중인 내용은 사라집니다. 계속할까요?')) {
          message('기존 대조를 유지했습니다. 선택 취소로 돌아갈 수 있습니다.');
          return;
        }
        const next = {reply, filename:chosen.name, fingerprint, changes:same ? review.changes || {} : core.retainedCorrections(saved.draft.rows,review)};
        if (waiting.length) {
          next.auto_tax = await request('match_reply',{version:saved.id,updated_at:saved.updated_at,...next});
          if (!root.isConnected || activeRoot !== root) return;
          if (core.reviewRows(saved.draft.rows,next).some(core.pendingTax)) throw Error('자동 연결 결과를 확인할 수 없습니다.');
        }
        correctionsDraft = null;
        review = core.applyReplyDeductions(saved.draft.rows,next);
        if (!same) attendanceReview = null;
        reviewedDetails = false;
        selectedFile = null;
        editComparison = false;
        change();
        render();
        body.querySelector('.pme-review-task')?.scrollIntoView({block:'center'});
        message(waiting.length ? '회신에서 '+waiting.length+'명의 미정 항목을 자동 입력했습니다. 대조 내용을 저장하거나 검토 후 확정하세요.'
          : '회신 파일을 읽었습니다. 직원과 차이 항목을 확인해 주세요.');
      }));
      const source = build('div', null, 'pme-actions pme-import');
      source.append(field(review ? '회신 파일 교체' : '세무사 회신 엑셀',file),loadReply,build('span','당월 · XLSX / XLS · 최대 4MB','pme-help'));
      source.classList.add('pme-upload');
      body.append(source,pending,formats);
      if (!review) body.append(build('p','아직 세무사에게 보내기 전이라면 3 세무사 전달에서 급여대장을 내려받으세요.','pme-help'));
      updatePending();
      if (!review) return;
      const expected = core.reviewRows(saved.draft.rows,review);
      const linked = core.reviewRows(waiting,review);
      if (linked.length) {
        body.append(table(['회신 자동 입력','세무 사번','공제액'],linked.map(r=>[r.name,r.tax_id,money(r.deduction)]),'신규 입사자 회신 자동 입력'));
      }
      if (review.applied?.length) {
        const panel=build('details');
        panel.append(build('summary','세무사 회신 공제 반영 '+review.applied.length+'명 · 초안과 비교'),
          table(['직원','초안 공제','회신 공제','증감'],review.applied.map(r=>[
            r.name,money(r.before),money(r.after),money(r.after-r.before)]),'공제액 변동 내역'));
        body.append(panel);
      }
      const differences = core.compare(expected,review.reply);
      const unresolved = differences.filter(row => row.status !== '일치');
      body.append(build('p',`${review.filename} · 일치 ${differences.length-unresolved.length}명 · 확인 필요 ${unresolved.length}명`,'pme-result'));
      const summarize = (label, rows) => {
        const gross = rows.reduce((total,row) => total+row.gross,0);
        const deduction = rows.reduce((total,row) => total+row.deduction,0);
        return [label,rows.length+'명',money(gross),money(deduction),money(gross-deduction)];
      };
      const totalsPanel=build('details');
      totalsPanel.open=Boolean(unresolved.length);
      totalsPanel.append(build('summary','월 급여 합계 대조'),table(['월 합계','대상','지급','공제','실지급'],[
        summarize('ERP 검토본',expected),summarize('세무 회신',review.reply)
      ],'월 급여 합계 대조'));
      body.append(totalsPanel);
      if (unresolved.some(row => row.status !== '금액 차이')) {
        body.append(build('p','대상자나 이름 차이는 초안의 세무 사번 또는 회신 파일을 확인해 주세요.','pme-help'));
      }
      const amounts = (value, other) => {
        if (!value) return '—';
        const stack = build('dl',null,'pme-amount-stack');
        const values = item => [item.gross,item.deduction,item.gross-item.deduction];
        ['지급','공제','실지급'].forEach((label,index) => {
          const amount = values(value)[index];
          const changed = other && values(other)[index] !== amount;
          stack.append(build('dt',label),build('dd',money(amount),changed?'pme-difference':null));
        });
        return stack;
      };
      const comparison=table(['직원','대조','ERP 검토본','세무 회신','직원 명세서'], differences.map(row => {
        const detail = row.received && build('details');
        if (detail) {
          const lines = list => list.length ? list.map(item => item.label+' '+money(item.amount)).join(' · ') : '없음';
          detail.append(build('summary','회신 항목 보기'),
            build('p','지급 · '+lines(row.received.earnings)),
            build('p','공제 · '+lines(row.received.deductions)),build('p','산출 근거 · '+(row.expected?.basis || '미입력')));
        }
        const tax = build('div');
        if (row.status==='금액 차이' && row.expected.gross!==row.received.gross) {
          tax.append(build('strong','지급액 불일치 · 수정 회신 대기'),
            build('p','ERP 지급액 − 회신 '+money(row.expected.gross-row.received.gross),'pme-difference'));
        }
        const figures = amounts(row.received,row.expected);
        if (figures instanceof Node) tax.append(figures, detail);
        else tax.textContent = figures;
        return [row.expected?.name || row.received.name,build('span',row.status,row.status === '일치'?'pme-tag':'pme-tag pme-alert'),
          amounts(row.expected,row.received),tax,row.expected ? row.expected.staff ? '대상' : '제외 · 임원' : '—'];
      }), 'ERP와 세무 회신 대조표');
      comparison.classList.add('pme-comparison');
      body.append(comparison);
      const flagged=new Set(unresolved.map(row=>row.expected || row.received));
      employeeFilter(comparison,differences.map(row=>row.expected || row.received),'회신',row=>flagged.has(row),unresolved.length>0);
      const changesPanel = build('div',null,'pme-attendance-review');
      const refreshAttendance = button('발송 이후 근태 대조', () => update(async () => {
        monthChanged();
        attendanceReview = await request('attendance_review',{version:saved.id});
        reviewedDetails = false;
        change();
        render();
        message('발송 후 근태 변경을 조회했습니다.');
      }),true);
      changesPanel.append(build('h3','발송 이후 근태'),refreshAttendance);
      if (attendanceReview) {
        changesPanel.append(build('p',`${attendanceReview.cutoff} 기준 · 변경 ${attendanceReview.differences.length}건`));
        if (attendanceReview.differences.length) changesPanel.append(table(
          ['직원','날짜','발송 초안','현재 근태'],
          attendanceReview.differences.map(item => [item.name,item.date,item.before || '기록 없음',item.after || '기록 없음']),
          '발송 이후 근태 차이'));
      }
      const reviewTask = build('section',null,'pme-review-task');
      body.querySelector('.pme-filter').before(reviewTask);
      reviewTask.append(changesPanel);
      const approval = input('checkbox');
      approval.checked = reviewedDetails;
      reviewTask.append(field('회신의 지급·공제 항목, 산출 근거 및 근태 변경을 확인했습니다.',approval));
      const actions = build('div',null,'pme-actions');
      actions.append(button(editComparison ? 'ERP 검토본 접기' : 'ERP 검토본 정정', () => {
        editComparison = !editComparison; render();
      }, true));
      const storeReview = button('대조 내용 저장',() => saveReview(false),true);
      actions.append(storeReview);
      const finalize = button('회신 확정 및 직원 명세서 생성', () => {
        if (window.confirm(monthText(month)+' 지급 '+expected.length+'명 · 실지급 '+money(netTotal)+'을 확정하고 직원 명세서 '+previewCount+'건을 생성할까요? 은행 이체와 교부는 별도로 진행합니다.')) saveReview(true);
      });
      const reason=build('p',null,'pme-help');
      const previewCount = expected.filter(r=>r.staff).length;
      const netTotal = review.reply.reduce((sum,row)=>sum+row.net,0);
      reviewTask.prepend(build('strong','지급 '+expected.length+'명 · 실지급 '+money(netTotal)+' · 직원 명세서 '+previewCount+'명'));
      syncButtons = () => {
        reason.textContent=selectedFile ? '선택한 회신 파일을 먼저 대조하세요.' :
          editComparison ? '정정 내용을 반영하거나 편집을 닫아 주세요.' :
          unresolved.length ? '확정 보류 · '+unresolved.length+'명의 차이를 먼저 확인하세요.' :
          !attendanceReview ? '확정 전 발송 이후 근태를 대조하세요.' :
          !reviewedDetails ? '지급·공제 내역과 근태를 확인한 후 체크해 주세요.' : '';
        storeReview.disabled = editComparison || Boolean(selectedFile);
        finalize.disabled = unresolved.length > 0 || editComparison || !reviewedDetails || !attendanceReview || Boolean(selectedFile);
      };
      approval.addEventListener('change',() => { reviewedDetails = approval.checked; change(); syncButtons(); });
      syncButtons();
      if (editComparison) showReviewEditor(expected,flagged);
      actions.append(finalize);
      reviewTask.append(actions,reason);
      if (editComparison) body.append(reviewTask);
      if (editComparison) body.querySelector('.pme-corrections').previousElementSibling.scrollIntoView({block:'start'});
    }

    function showReviewEditor(expected,flagged) {
      const corrections = new Map();
      body.append(build('h3','ERP 검토본 정정'),build('p','확인한 지급·공제 금액과 정정 사유를 입력하세요. 초안 파일은 처음 상태로 보관됩니다.','pme-help'));
      const editor=table(['직원','지급합계','공제합계','명세서 산출 근거','정정 사유'], expected.map(row => {
        const controls = {};
        for (const [key,label] of [['gross','정정 지급합계'],['deduction','정정 공제합계'],['basis','산출 근거'],['reason','정정 사유']]) {
          const control = input('text',correctionsDraft?.[row.employee_id]?.[key] ?? (key==='basis' ? core.settlementBasis(row,true) : row[key]) ?? '');
          control.maxLength = key === 'basis' ? 600 : key === 'reason' ? 250 : 18;
          control.setAttribute('aria-label',row.name + ' ' + label);
          control.addEventListener('input',() => {
            correctionsDraft ||= {};
            correctionsDraft[row.employee_id] ||= {};
            correctionsDraft[row.employee_id][key] = control.value;
            change();
          });
          if (key === 'gross' || key === 'deduction') control.inputMode = 'numeric';
          controls[key] = control;
        }
        corrections.set(row.employee_id,controls);
        return [row.name,controls.gross,controls.deduction,controls.basis,controls.reason];
      }), 'ERP 검토본 정정');
      editor.classList.add('pme-corrections');
      body.append(editor);
      employeeFilter(editor,expected,'정정',row=>flagged.has(row),expected.some(row=>flagged.has(row)));
      body.append(button('변경 반영',() => {
        try {
          const changes = {...review.changes};
          const original = new Map(data.latest.draft.rows.map(r=>[r.employee_id,r]));
          for (const row of expected) {
            const c = corrections.get(row.employee_id);
            const values = {gross:core.won(c.gross.value),deduction:core.won(c.deduction.value),
              basis:core.settlementBasis({...row,basis:c.basis.value}),reason:c.reason.value.trim()};
            if (values.basis.length>600) throw new Error(row.name+' 직원의 정산 포함 산출 근거는 600자까지입니다.');
            if (row.gross === values.gross && row.deduction === values.deduction && row.basis === values.basis) continue;
            if (!values.reason) throw new Error(row.name + ' 직원의 정정 사유를 입력해 주세요.');
            if (values.gross < 0 || values.gross-values.deduction < 0) throw new Error(row.name + ' 직원의 금액을 확인해 주세요.');
            const draft=original.get(row.employee_id);
            if (row.gross!==values.gross && row.deduction===values.deduction && draft.deduction!=null &&
                review.applied?.some(v=>v.employee_id===row.employee_id)) values.deduction=draft.deduction;
            changes[row.employee_id] = values;
          }
          review = core.applyReplyDeductions(data.latest.draft.rows,{...review,changes});
          correctionsDraft = null;
          reviewedDetails = false;
          editComparison = false;
          change();
          message('ERP 검토본을 다시 대조했습니다.');
          render();
        } catch (error) { message(friendly(error),true); }
      },true));
    }

    function saveReview(confirm) {
      update(async () => {
        monthChanged();
        if (selectedFile) throw new Error('선택한 회신 파일을 먼저 대조해 주세요.');
        const {applied,...payload}=review;
        const result = await request(confirm ? 'finalize' : 'save_review',
          {version:data.latest.id, updated_at:data.latest.updated_at, ...payload, attendance:attendanceReview, details_reviewed:reviewedDetails});
        if (!root.isConnected) return;
        data.latest = result.latest;
        prepareProfit();
        data.publication = result.publication;
        review = confirm ? result.latest.review : core.applyReplyDeductions(result.latest.draft.rows,result.latest.review);
        if (confirm) draftRows = savedDraftRows(data.latest.draft.rows);
        reviewedDetails = review?.details_reviewed === true;
        attendanceReview = review?.attendance || null;
        dirty = false;
        if (confirm) openTab(4);
        else render();
        message(confirm ? '확정했습니다. 직원 명세서를 교부할 수 있습니다.' : '회신 파일과 대조 내용을 저장했습니다.');
      });
    }

    function handoffNote(publication,done) {
      const total = publication.slips.length;
      const left = total-done;
      const requestDelivery = manage && left>0;
      const subject = monthText(month)+' 급여명세서 v'+publication.revision;
      const status = '교부 대상 '+total+'명 · 완료 '+done+'명 · 미교부 '+left+'명';
      const note = requestDelivery ? [
        '운영팀장님, '+subject+' 교부를 부탁드립니다.', status,
        'ERP 인사·근태관리 → 급여명세서에서 '+monthText(month)+'을 조회해 주세요.',
        done ? '미교부만 보기에서 남은 직원의 명세서만 인쇄해 주세요.' :
          '전체 인쇄를 선택해 단면으로 인쇄해 주세요. 엑셀로 인쇄할 때는 첫 시트인 교부 목록을 따로 보관해 주세요.',
        '각 직원에게 본인 명세서만 전달하고 ERP에서 직원별 교부 완료를 기록한 뒤 결과를 알려 주세요.'
      ] : [subject+' 교부 '+(left?'현황을':'완료를')+' 보고드립니다.',status];
      const label=requestDelivery?'운영팀장 교부 요청문':'교부 결과 보고문';
      const area=build('div',null,'pme-handoff');
      const text=build('textarea');
      text.readOnly=true;
      text.value=note.join('\n');
      text.rows=requestDelivery?6:2;
      text.setAttribute('aria-label',label);
      text.hidden=true;
      const feedback=build('span','복사 후 사내 메신저에 붙여 넣어 전달하세요.','pme-help');
      feedback.setAttribute('aria-live','polite');
      area.append(button(label+' 복사',async()=>{
        if (monthInput.value!==month || !area.isConnected) return;
        try {
          await navigator.clipboard.writeText(text.value);
          feedback.textContent='복사했습니다. 사내 메신저에서 직접 전송하세요.';
          text.hidden=true;
        } catch {
          feedback.textContent='아래 문구를 직접 복사해 전달하세요.';
          text.hidden=false;
          text.focus();
          text.select();
        }
      },true),feedback,text);
      return area;
    }

    function renderIssue() {
      body.append(build('h2','확정 직원 급여명세서'));
      const publication = data.publication;
      if (manage && publication && (revisionReason !== null || publication.id !== data.latest?.id)) {
        body.append(build('p','재정산 중입니다. 아래 명세서와 교부 기록은 이전 확정본 v'+publication.revision+' 기준입니다.','pme-alert'));
      }
      if (!publication?.slips?.length) {
        body.append(build('p','이 달에 확정된 직원 명세서가 없습니다.','pme-empty'));
        return;
      }
      const done = publication.slips.filter(s=>publication.issued?.[s.employee_id]).length;
      const complete = done===publication.slips.length;
      const summary = build('section',null,'pme-review-task');
      const bulk = build('div',null,'pme-actions');
      const period = month;
      // Verify access and the current publication again before exporting an entire payroll.
      const batch = excel => update(async () => {
        monthChanged();
        const fresh = (await request('read')).publication;
        if (!root.isConnected || activeRoot!==root || period!==month || monthInput.value!==period) return;
        if (!fresh?.confirmed_at || fresh.id!==publication.id || !fresh.slips?.length) throw Error('PAYROLL_MONTH_END_STALE');
        if (excel) {
          const bytes = window.TaejangAttendanceMonthlyXlsx.buildPayslipWorkbookXlsx(period,fresh);
          downloadWorkbook(bytes,'태장_'+period+'_v'+fresh.revision+'_직원급여명세서_전체.xlsx');
        } else showSlip(fresh.slips,period,fresh.revision);
        message('출력만으로 교부 처리되지 않습니다. 직원에게 전달한 뒤 교부를 기록하세요.');
      });
      bulk.append(button('전체 명세서 엑셀',()=>batch(true)),button('전체 인쇄 · PDF 저장',()=>batch(false),true));
      summary.append(build('strong',monthText(month)+' · v'+publication.revision+' · 직원 '+publication.slips.length+'명 · 교부 완료 '+done+'명 · 미교부 '+(publication.slips.length-done)+'명'),
        build('p',complete ? '전원 교부 완료 · 아래에서 교부 결과를 복사할 수 있습니다.' :
          manage ? '운영팀장은 인사·근태관리 → 급여명세서에서 같은 확정본을 직접 인쇄할 수 있습니다.' :
          '직원별로 한 부씩 전달한 뒤 아래 명단에서 교부 완료를 기록하세요.'),
        bulk,build('p','엑셀 첫 장은 교부 확인 목록입니다. 직원별 명세서는 두 번째 시트부터 단면 인쇄하세요. 전체 파일은 담당자만 보관하고 직원에게는 본인 명세서만 전달하세요.','pme-help'));
      if (!manage || (revisionReason===null && data.latest?.id===publication.id)) {
        summary.append(handoffNote(publication,done));
      }
      const filter = build('div',null,'pme-filter');
      const search = input('search');
      search.placeholder='이름 또는 사번';
      search.setAttribute('aria-label','교부 직원 검색');
      const remaining = button('미교부만 보기',()=>{
        remaining.setAttribute('aria-pressed',String(remaining.getAttribute('aria-pressed')!=='true'));
        filterRows();
      },true);
      remaining.setAttribute('aria-pressed','false');
      const count=build('span',null,'pme-help');
      function filterRows() {
        const query=search.value.trim().toLowerCase();
        let visible=0;
        publication.slips.forEach((s,i)=>{
          const hide = (remaining.getAttribute('aria-pressed')==='true' && Boolean(publication.issued?.[s.employee_id])) ||
            ![s.name,s.employee_id].some(v=>String(v).toLowerCase().includes(query));
          list.children[i].hidden = hide;
          if (!hide) visible++;
        });
        count.textContent=visible ? visible+'명 표시' : complete && remaining.getAttribute('aria-pressed')==='true' ? '미교부 직원 없음' : '해당 직원 없음';
      }
      search.addEventListener('input',filterRows);
      filter.append(search,remaining,count);
      body.append(summary,filter);
      const list = build('ul',null,'pme-issue-list');
      publication.slips.forEach(slip => {
        const issued = publication.issued?.[slip.employee_id];
        const row = build('li',null,'pme-issue-row');
        const identity = build('div',null,'pme-identity');
        identity.append(build('strong',slip.name),build('span',slip.employee_id));
        const view = button('명세서 열기',() => {
          if (monthInput.value === month) showSlip(slip,month,publication.revision);
        },true);
        view.setAttribute('aria-label',slip.name + ' 명세서 열기');
        view.dataset.previewEmployee = slip.employee_id;
        const actions = build('div',null,'pme-actions');
        actions.append(view);
        if (!issued) {
          const mark = button('교부 완료 처리',() => {
            if (monthInput.value !== month || !window.confirm(slip.name + ' 직원에게 인쇄한 명세서를 전달했나요?')) return;
            update(async () => {
              const pendingOnly = remaining.getAttribute('aria-pressed')==='true';
              data.publication = await request('mark_issued',{version:publication.id,employee_id:slip.employee_id});
              if (!root.isConnected) return;
              render();
              const nextSearch = body.querySelector('.pme-filter input');
              if (nextSearch) {
                nextSearch.value = search.value;
                nextSearch.dispatchEvent(new Event('input'));
                if (pendingOnly) body.querySelector('.pme-filter button').click();
                if (pendingOnly || search.value) {
                  nextSearch.focus();
                  nextSearch.select();
                } else body.querySelector(`[data-preview-employee="${CSS.escape(slip.employee_id)}"]`)?.focus();
              }
              message(slip.name + ' 직원의 교부를 기록했습니다.');
            });
          },true);
          mark.setAttribute('aria-label',slip.name + ' 교부 완료 처리');
          actions.append(mark);
        }
        row.append(identity,build('span',issued ? `교부 완료 · ${koreaDate(issued)}` : '교부 전',issued?'pme-tag':null),actions);
        list.append(row);
      });
      body.append(list);
      filterRows();
    }

    load();
    return {clearSensitive, prepareProfit, currentUser:()=>owner === window.TaejangApp && owner.getAccessContext?.()?.id === actor};
  }

  let workspace;
  let authorityMode;
  function invalidateWorkspace() {
    if (!activeRoot) return;
    const app = window.TaejangApp;
    const key = authorityMode ? 'payroll.manage' : 'payslip.issue';
    const role = authorityMode ? 'operations_manager' : 'promotion_lead';
    if (!activeRoot.isConnected || !workspace?.currentUser() || app?.getAccessContext?.()?.role_simulation?.active ||
      app?.getRoute?.() !== role || !app?.can?.(key)
      || window.TaejangMenuAuthority?.allowed(key,true) === false) workspace?.clearSensitive();
    else workspace?.prepareProfit();
  }
  function open(manage) {
    const app = window.TaejangApp;
    if (!app || (manage ? !app.can('payroll.manage') : !app.can('payslip.issue'))) return;
    const main = document.getElementById('dashboard-main');
    if (!main) return;
    workspace?.clearSensitive();
    const root = build('section');
    main.replaceChildren(root);
    authorityMode = manage;
    workspace = mount(root,{manage,rpc:app.rpc.bind(app)});
  }
  for (const event of ['taejang-menu-authority-changed','taejang-capabilities-ready','taejang-capabilities-changed','taejang-app-ready']) {
    document.addEventListener(event, invalidateWorkspace);
  }
  window.TaejangMonthEndPayroll = {
    open, mount, close:() => workspace?.clearSensitive(),
    hasUnsavedChanges: () => Boolean(activeRoot?.isConnected && (dirty || incentiveDirty)),
  };
})();
