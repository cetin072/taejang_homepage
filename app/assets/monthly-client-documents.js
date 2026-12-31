/* Operations-only monthly client document workflow. Database RPCs remain authoritative. */
(() => {
  'use strict';
  const CAPABILITY = 'monthly_client_documents.manage';
  const el = (tag, value = '', className = '') => {
    const node = document.createElement(tag);
    if (value !== undefined && value !== null) node.textContent = String(value);
    if (className) node.className = className;
    return node;
  };
  const field = (labelText, value, type, onChange, options = {}) => {
    const label = el('label', undefined, 'mcd-field'); label.append(el('span', labelText));
    let input;
    if (type === 'textarea') { input = el('textarea'); input.value = value ?? ''; }
    else if (type === 'select') {
      input = el('select'); options.choices.forEach(([choice, text]) => { const option = el('option', text); option.value = choice; input.append(option); });
      input.value = value ?? '';
    } else { input = el('input'); input.type = type || 'text'; input.value = value ?? ''; }
    input.setAttribute('aria-label', labelText);
    input.required = Boolean(options.required);
    if (options.min !== undefined) input.min = options.min;
    if (options.max !== undefined) input.max = options.max;
    if (options.step !== undefined) input.step = options.step;
    if (options.placeholder) input.placeholder = options.placeholder;
    if (options.checked !== undefined) input.checked = options.checked;
    input.dataset.mcdScope = options.scope || 'snapshot';
    input.addEventListener('input', () => onChange(input.type === 'checkbox' ? input.checked : input.value));
    input.addEventListener('change', () => onChange(input.type === 'checkbox' ? input.checked : input.value));
    label.append(input); return label;
  };
  const button = (label, action, primary = false) => {
    const node = el('button', label, `button mcd-button${primary ? ' primary' : ''}`);
    node.type = 'button'; node.addEventListener('click', action); return node;
  };
  const monthKey = (year, month) => `${year}-${String(month).padStart(2, '0')}`;
  const currentCapability = () => {
    const legacy = window.TaejangApp?.hasCapabilityContract?.() && window.TaejangApp.can?.(CAPABILITY) === true;
    return window.TaejangMenuAuthority?.allowed(CAPABILITY, legacy) ?? legacy;
  };
  let root, statusNode, state, record = null, revision = 0, savedFingerprint = '', activeMonthKey = '', loadSequence = 0,
    busy = false, emailState = null, performanceReady = false;
  let outputSelection = new Set();
  const emailDrafts = new Map();
  let authoritySequence = 0, singleDocuments = null, equity = null;
  const DEFAULT_BASE_BY_YEAR = Object.freeze({ 2026: 1295000, 2027: 1342000 });
  let baseAmountByYear = { ...DEFAULT_BASE_BY_YEAR };

  function configuredBaseForYear(year) {
    const configured = Number(baseAmountByYear[year]);
    if (Number.isFinite(configured) && configured > 0) return configured;
    return DEFAULT_BASE_BY_YEAR[year];
  }

  function commonFromDefaults(year, month) {
    return { year, month, docDate: '', perfDate: '', place: '', safety: 'outdoor', severe: 20, mildF: 0, mildM: 3,
      base: configuredBaseForYear(year) ?? DEFAULT_BASE_BY_YEAR[2026], rate: 70, note: '', extras: [] };
  }
  function novemberForm(year, month) {
    const key=monthKey(year,month);
    return {docDate:key+'-19',perfDate:key+'-20',place:'창원 팔용어울림운동장 일원',
      safety:'indoor',educationMode:'indoor_hq',noticeTextRevision:1,noticeActivity:'지역사회 환경정비',
      workDescription:'지역사회 환경정비 — 팔용어울림운동장 및 주변 보행로 일원 폐기물 수거 및 환경 정비',
      severe:20,mildF:0,mildM:2,rate:70,note:''};
  }
  function restoreDecemberNotice(common) {
    if(common.activities || common.noticeTextRevision===1)return;
    const baseline=novemberForm(2026,12);
    const shortWork=value=>!value?.trim() || value.trim()==='환경정화';
    const oldPlace=common.place?.trim()==='창원 팔용근린공원 일원';
    const legacy=(!common.noticeActivity || common.noticeActivity==='지역사회 환경정화') && (oldPlace || shortWork(common.workDescription));
    if(!legacy && common.noticeActivity!==baseline.noticeActivity)return;
    if(legacy && (oldPlace || !common.place?.trim()))common.place=baseline.place;
    if(shortWork(common.workDescription)){
      const site=common.place.replace(/^창원\s+|\s*일원$/g,'');
      common.workDescription=baseline.workDescription.replace('팔용어울림운동장',()=>site);
    }
    common.noticeActivity=baseline.noticeActivity;
    if(!common.educationMode && common.safety==='indoor')common.educationMode=baseline.educationMode;
    const output=common.documentOutput;
    for(const settings of [output?.shared,...Object.values(output?.companies||{})].filter(Boolean)){
      if(shortWork(settings.work))delete settings.work;
      if(settings.mode==='indoor_video' && common.educationMode==='indoor_hq')delete settings.mode;
    }
    common.noticeTextRevision=1;
  }
  // A registered client joins from its start month; startMonth itself is never saved in a month.
  function monthDefaults(defaults, year, month) {
    return defaults.filter(company => !company.startMonth || company.startMonth <= monthKey(year, month))
      .map(({ startMonth, ...company }) => ({ ...company, enabled: true, override: company.override ?? '', note: '' }));
  }
  function defaultsToMonth(defaults, year, month) {
    return { common: commonFromDefaults(year, month), companies: monthDefaults(defaults, year, month) };
  }
  function addedCompanies() {
    if (!record || record.status === 'confirmed') return [];
    return state.companies.filter(company => !record.payload?.companies?.some(item => item.id === company.id));
  }
  function report(message, error = false) {
    if (!currentCapability() || !statusNode?.isConnected) return;
    statusNode.textContent = message; statusNode.classList.toggle('error', error); statusNode.hidden = !message;
  }
  function fingerprint() { return JSON.stringify({ common: state.common, companies: state.companies }); }
  function assertActiveMonth() {
    const key = monthKey(state.common.year, state.common.month);
    if (key !== activeMonthKey || (record && monthKey(record.year, record.month) !== key) || (!record && revision !== 0)) {
      throw new Error('MONTH_IDENTITY_MISMATCH');
    }
  }
  function friendlyError(error) {
    const message = error?.message || String(error);
    const guidance = {INVALID_COMPANIES:'이 달에 참여하는 회사 구성이 바뀌었습니다. 화면을 새로고침한 뒤 월을 다시 열어 저장해 주세요.',COMPANY_ID_MISMATCH:'이 달에 참여하는 회사 구성이 바뀌었습니다. 화면을 새로고침한 뒤 월을 다시 열어 저장해 주세요.',INVALID_COMPANY_DEFAULTS:'회사 기본값을 저장하지 못했습니다. 입력값을 확인하고, 새 회사가 등재됐다면 화면을 새로고침해 주세요.',REVISION_CONFLICT:'다른 곳에서 수정했습니다. 월을 다시 열어 주세요.',REQUIRED_WORK_DESCRIPTION:'수행 내용을 입력해 주세요.',INVALID_SERVICE_DATE:'모든 수행일을 올바른 날짜로 입력해 주세요.',INVALID_SERVICE_DATES:'수행일의 중복과 순서를 확인해 주세요.',REQUIRED_SERVICE_DATES:'추가한 수행일을 입력하거나 빈 칸을 삭제해 주세요.',INVALID_DOCUMENT_DATE:'문서 작성일을 입력해 주세요.',REQUIRED_ACTUAL_PERFORMANCE_DATES:'결과 서류를 만들려면 실제 수행일을 입력해 주세요.',UNCONFIRMED_ACTUAL_PERFORMANCE_DATES:'불러온 날짜가 실제 수행일인지 확인해 주세요.',INVALID_BUNDLE_ISSUE_DATE:'합본 공문 발행일을 직접 선택해 주세요.',BUNDLE_ISSUE_BEFORE_PERFORMANCE:'합본 공문 발행일은 마지막 실제 수행일과 같거나 그 이후여야 합니다.',DOCUMENT_LAYOUT_LIMIT:'3쪽 양식 범위를 넘었습니다. 초안은 보존되며 내용 검토 후 확정·출력할 수 있습니다.'};
    if (guidance[message]) return guidance[message];
    return message.includes('MONTH_ALREADY_EXISTS') ? '이미 저장된 월입니다. 저장된 월 불러오기를 사용하세요.' : (/[A-Z]{2,}_/.test(message)?'입력 내용과 저장 상태를 확인해 주세요.':message);
  }
  function latestCalculations() {
    const active = state.companies.filter(company => company.enabled);
    const used = new Set();
    const results = [];
    active.forEach(company => {
      const calculation = window.MonthlyClientDocumentCore.calculate(state.common, company);
      if (used.has(company.seq)) throw new Error('문서 순번이 중복되었습니다. 회사별 순번을 확인하세요.');
      used.add(company.seq);
      results.push({ company, calculation });
    });
    if (!results.length) throw new Error('회사 한 곳 이상을 선택하세요.');
    const warnings = results.flatMap(({ company, calculation }) => calculation.warnings.map(item => `${company.key}: ${item}`));
    if (state.common.perfDates !== undefined) warnings.push(...window.MonthlyClientDocumentCore.layoutWarnings(state.common, active));
    return { results, warnings };
  }
  function updateEmailStaleness() {
    if (!emailState) return;
    if (emailState.sourceFingerprint !== fingerprint()) {
      emailState.stale = true;
      const stale = emailState.dialog.querySelector('[data-mcd-email-stale]');
      if (stale) stale.hidden = false;
    }
  }
  function editableInput() { return record?.status !== 'confirmed'; }

  function drawSummary() {
    const target = root.querySelector('[data-mcd-summary]');
    const warningsTarget = root.querySelector('[data-mcd-warnings]');
    target.replaceChildren(); warningsTarget.replaceChildren();
    let ready = true;
    const versionsMatch = !record || (record.calculationVersion === window.MonthlyClientDocumentCore.VERSION
      && window.MonthlyClientDocumentDocx?.supportsTemplate?.(record.templateVersion));
    if (!versionsMatch) {
      ready = false;
      warningsTarget.append(el('p', '이 달의 서류는 저장 당시 양식을 확인한 뒤 출력할 수 있습니다.', 'mcd-warning'));
    }
    try {
      const { results, warnings } = latestCalculations();
      const tableWrap = el('div', undefined, 'mcd-table-wrap'); const table = el('table', undefined, 'mcd-table');
      const labels=['회사', '계산 최대', '적용', '공급가액', '부가세', '합계', '공문 번호'];
      const header = el('tr'); labels.forEach(text => header.append(el('th', text))); table.append(header);
      results.filter(({company})=>selectedTab==='common'||company.id===selectedTab).forEach(({ company, calculation }) => {
        const row = el('tr');
        [company.key, `${calculation.calculatedHeadcount}명`, `${calculation.appliedHeadcount}명`,
          `${window.MonthlyClientDocumentCore.formatAmount(calculation.supplyAmount)}원`,
          `${window.MonthlyClientDocumentCore.formatAmount(calculation.vatAmount)}원`,
          `${window.MonthlyClientDocumentCore.formatAmount(calculation.totalAmount)}원`,
          `태장 제${state.common.year}-${String(state.common.month).padStart(2,'0')}-${String(company.seq).padStart(2,'0')}호`].forEach((text,index) => { const cell=el('td',text);cell.dataset.label=labels[index];row.append(cell); });
        table.append(row);
      });
      tableWrap.append(table);
      if(selectedTab==='common' && state.common.activities){
        const count=results.reduce((n,r)=>n+r.calculation.appliedHeadcount,0);
        const total=results.reduce((n,r)=>n+r.calculation.supplyAmount,0);
        target.append(el('p',results.length+'개사 · 적용 '+count+'명 · 공급가액 '+window.MonthlyClientDocumentCore.formatAmount(total)+'원'),tableWrap);
      }else if(selectedTab==='common'){
        const details=el('details');details.append(el('summary','회사별 금액 보기'),tableWrap);target.append(details);
      } else target.append(tableWrap);
      if (warnings.length) { ready = false; warnings.forEach(message => warningsTarget.append(el('p', `⚠ ${message.replaceAll('환경정비·작업 상세','수행 내용')}`, 'mcd-warning'))); }
    } catch (error) { ready = false; warningsTarget.append(el('p', `⚠ ${friendlyError(error) || '계산 입력을 확인하세요.'}`, 'mcd-warning')); }
    const confirmed = record?.status === 'confirmed';
    root.querySelector('[data-mcd-confirm]').disabled = !ready || confirmed || busy || !record || fingerprint() !== savedFingerprint;
    root.querySelector('[data-mcd-docx-all]').disabled = !ready || !confirmed || busy
      || !state.companies.some(company => company.enabled && outputSelection.has(company.id));
    root.querySelectorAll('[data-mcd-docx-one]').forEach(node => {
      const company = state.companies.find(item => item.id === node.dataset.companyId);
      node.disabled = !ready || !confirmed || busy || !company?.enabled;
    });
    root.querySelector('[data-mcd-save]').disabled = confirmed || busy;
    root.querySelectorAll('[data-mcd-unconfirm]').forEach(node => { node.disabled = !confirmed || busy; });
    root.querySelectorAll('[data-mcd-scope="new-month"], [data-mcd-new-month]').forEach(node => { node.disabled = busy; });
    root.querySelectorAll('[data-mcd-scope="snapshot"]').forEach(node => { node.disabled = confirmed || busy; });
    root.querySelectorAll('[data-mcd-scope="company-default"]').forEach(node => { node.disabled = busy; });
    root.querySelector('[data-mcd-confirm]').setAttribute('aria-describedby', 'mcd-effect mcd-warnings');
  }

  async function downloadCompanies(companies,stage='notice') {
    if (!currentCapability()) throw new Error('이 문서를 만들 권한이 없습니다.');
    if (!record || record.status !== 'confirmed' || fingerprint() !== savedFingerprint) throw new Error('월별 서류를 저장하고 확정하면 내려받을 수 있습니다.');
    if (record.calculationVersion !== window.MonthlyClientDocumentCore.VERSION
      || !window.MonthlyClientDocumentDocx?.supportsTemplate?.(record.templateVersion)) throw new Error('이 달의 서류는 저장 당시 양식을 확인한 뒤 출력할 수 있습니다.');
    const { warnings } = latestCalculations();
    if (warnings.length) throw new Error(warnings.join(' '));
    if(state.common.activities)return batchNotices(companies,stage);
    // Legacy full sets print the saved common dates on every company's report.
    const dates=record.templateVersion==='claude-template-1'?[state.common.perfDate]:window.MonthlyClientDocumentCore.serviceDates(state.common);
    const printed=dates.join(', ');
    for(const company of companies){
      const {actual}=outputOptions(state.common,company,activeMonthKey);
      if(actual && actual.split(',').map(s=>s.trim()).join(', ')!==printed)
        throw new Error(company.name+'의 실제 수행일과 공통 일정이 다릅니다. 회사별 발송 서류 미리보기에서 출력해 주세요.');
    }
    if(!window.confirm(companies.map(c=>c.name).join(', ')+'\n공문·견적서·결과보고서에 공통 일정 '+printed+'을 사용합니다.\n모든 회사의 실제 수행일과 일치합니까? 다르면 취소 후 회사별 발송 서류 미리보기에서 날짜를 선택하세요.'))return;
    const request = authoritySequence;
    const assets = await window.MonthlyClientDocumentDocx.loadAssets(record.templateVersion);
    if (request !== authoritySequence || !currentCapability() || !root?.isConnected) return;
    const blob = await window.MonthlyClientDocumentDocx.createDocx({ template: assets.template, packageBytes: assets.packageBytes,
      common: state.common, companies, type: 'blob' });
    if (request !== authoritySequence || !currentCapability() || !root?.isConnected) return;
    const filename = window.MonthlyClientDocumentDocx.filename(state.common, companies, state.companies.length);
    const url = URL.createObjectURL(blob); const anchor = el('a'); anchor.href = url; anchor.download = filename;
    document.body.append(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(url);
    report(`워드 파일을 만들었습니다. ${filename}`);
  }

  function editActivities(){
    const model=structuredClone(state.common);
    const rows=model.activities || (model.perfDates||[model.perfDate]).map(date=>({
      date,place:model.place,title:model.noticeActivity||'',detail:model.workDescription||''
    }));
    const shared=model.documentOutput?.shared;
    const extras=model.extras.filter(extra=>extra.name.trim());
    if(extras.length && !model.activities){
      rows[0].detail=[rows[0].detail,...extras.map(e=>[e.name,e.description].filter(Boolean).join(' — '))].filter(Boolean).join(' / ');
    }
    let issue=shared?.noticeDate||model.docDate;
    editor('월간 활동 계획',grid=>{
      grid.style.gridTemplateColumns='minmax(0,1fr)';
      if(extras.length)grid.append(el('p','기존 추가 프로그램을 첫 활동에 넣었습니다. 해당 날짜와 내용을 확인해 주세요.'));
      grid.append(field('공문 시행일',issue,'date',v=>issue=v,{required:true}),
        field('공문 2항 (비우면 계약 기준 문구 사용)',model.note,'text',v=>model.note=v),
        el('p','공통 계획은 모든 회사에 적용됩니다. 안전교육은 해당 활동의 세부 내용에 적어 주세요. 계획이 변경되면 기존 수행 확인을 초기화합니다.'));
      const list=el('div');
      grid.append(list);
      function draw(){
        list.replaceChildren();
        rows.forEach((row,i)=>{
          const card=el('div',undefined,'mcd-company'), fields=el('div',undefined,'mcd-grid');
          card.append(el('strong','활동 '+(i+1)),fields);
          const date=field('예정일 '+(i+1),row.date,'date',v=>row.date=v,{required:true});
          const input=date.querySelector('input');
          input.min=activeMonthKey+'-01';
          input.max=activeMonthKey+'-'+new Date(model.year,model.month,0).getDate();
          fields.append(date);
          for(const [key,label,max] of [['place','장소',60],['title','활동명',45],['detail','세부 내용',160]]){
            const control=field(label+' '+(i+1),row[key],key==='detail'?'textarea':'text',v=>row[key]=v.trim(),{required:true});
            const box=control.querySelector('input,textarea');
            box.maxLength=max;
            if(box.value.length>max)box.setCustomValidity(max+'자 이내로 정리해 주세요.');
            box.oninput=()=>box.setCustomValidity(box.value.trim()?'':'내용을 입력해 주세요.');
            if(key==='detail')control.style.gridColumn='1/-1';
            fields.append(control);
          }
          const templates=el('div',undefined,'mcd-actions');
          for(const [title,detail] of [
            ['지역사회 환경정화','현장 및 주변 보행로 환경정화'],
            ['무료급식 봉사','식사 준비 및 배식 보조, 식탁 정리 및 설거지 보조, 급식소 환경정화']
          ]){
            templates.append(button(title+' 문구',()=>{
              if(row.detail && !window.confirm('이 활동의 제목과 세부 내용을 예시 문구로 바꿀까요?'))return;
              Object.assign(row,{title,detail});draw();
            }));
          }
          card.append(templates);
          if(rows.length>1)card.append(button('활동 '+(i+1)+' 삭제',()=>{rows.splice(i,1);draw();}));
          list.append(card);
        });
        const check=()=>list.querySelectorAll('input[type=date]').forEach((input,i)=>{
          input.setCustomValidity(i && rows[i-1].date>=input.value?'이전 활동보다 늦은 날짜를 입력해 주세요.':'');
        });
        list.oninput=check;
        check();
        if(rows.length<4)list.append(button('+ 활동 추가',()=>{rows.push({date:'',place:'',title:'',detail:''});draw();}));
      }
      draw();
    },()=>{
      const changed=JSON.stringify(rows)!==JSON.stringify(model.activities);
      Object.assign(model,{activities:rows,extras:[],docDate:issue,perfDates:rows.map(r=>r.date),perfDate:rows[0].date,
        place:rows[0].place,noticeActivity:rows[0].title,workDescription:rows[0].detail,noticeTextRevision:1});
      if(changed){
        model.actualPerfDates=[];
        model.photoSets=[];
        model.promotion={status:'none'};
      }
      for(const settings of [shared,...Object.values(model.documentOutput?.companies||{})].filter(Boolean)){
        if(changed)for(const key of ['actual','confirmedActual','completedActivities','safetySummary','photos','promotion','work','item','name'])delete settings[key];
        if(settings===shared || issue!==(state.common.documentOutput?.shared?.noticeDate||state.common.docDate))delete settings.noticeDate;
      }
      state.common=model;
      render();
    });
  }

  function outputOptions(model,company,month){
    const output=model.documentOutput?.month===month?model.documentOutput:{};
    const item=model.activities?'정기 용역':'지역사회 환경정화 용역';
    return {stage:'notice',mode:model.educationMode || model.safety?.mode || (model.safety==='outdoor'?'outdoor':'indoor_video'),
      noticeDate:model.noticeDate || model.docDate,bundleIssueDate:'',quoteDate:model.quoteDate || model.docDate,
      reportDate:model.reportDate || (model.activities?'':model.docDate),
      promotion:model.promotion?.status || 'none',photos:(model.photoSets || []).slice(),item,
      name:model.month+'월 '+(model.activities?item:'지역사회 환경정화(청소) 용역'),
      actual:(model.actualPerfDates || []).join(', '),confirmedActual:'',work:model.workDescription || '',
      ...output.shared,...(company?output.companies?.[company.id]:{})};
  }

  const selections={
    notice:['notice'],quote:['quote'],report:['report'],
    advance:['notice','quote'],noticeReport:['notice','report'],quoteReport:['quote','report'],
    resend:['notice','quote','report']
  };
  const labels={notice:'공문',quote:'견적서',report:'용역 수행 결과보고서'};
  function selectionTitle(stage){
    return selections[stage]?.map(key=>labels[key]).join('·') ||
      (stage==='bundle'?'재발행 공문·견적서·용역 수행 결과보고서':'견적서·용역 수행 결과보고서');
  }
  function downloadFile(blob,name){
    const url=URL.createObjectURL(blob),anchor=el('a');
    anchor.download=name.replace(/[\\/:*?"<>|]/g,'-');
    anchor.href=url;document.body.append(anchor);anchor.click();anchor.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }

  function sentPdfPanel(company,month,valid){
    const box=el('details',undefined,'mcd-sent');
    box.append(el('summary','3차 · 기존 발송 PDF 그대로 합치기'),
      el('p',month+' · '+company.name+'에 보낸 두 PDF를 순서대로 선택하세요. 파일은 이 기기에서만 처리합니다. 공단 증빙은 별도로 첨부하세요.'));
    const first=field('1차 공문·견적서 (2쪽)','','file',reset);
    const second=field('2차 결과보고서 PDF','','file',reset);
    const order=field('1차 순서','notice','select',reset,{choices:[['notice','공문 → 견적서'],['quote','견적서 → 공문']]});
    const layout=field('2차 구성','single','select',reset,{choices:[['single','결과보고서만 (1쪽)'],['double','견적서 → 결과보고서 (두 번째 쪽만 사용)']]});
    const fileInputs=[first,second].map(label=>label.querySelector('input'));
    for(const input of fileInputs)input.accept='.pdf,application/pdf';
    const check=el('input'),line=el('label',undefined,'mcd-check'),message=el('p');
    message.setAttribute('role','status');
    check.type='checkbox';
    line.append(check,'두 파일의 회사명·기준 월과 내용을 확인했습니다');
    let revision=0;
    function reset(){revision++;check.checked=false;message.textContent='';save.disabled=true;}
    const save=button('발송본 합쳐서 PDF 받기',async()=>{
      if(!check.checked||!valid())return;
      const id=revision;
      save.disabled=true;
      message.textContent='두 발송본을 합치고 있습니다.';
      const name=month+'_'+company.key+'_공문·견적서·결과보고서';
      try{
        const {mergeSent}=await import('./monthly-client-document-pdf.mjs');
        const pdf=await mergeSent(fileInputs.map(i=>i.files[0]),month+'/'+company.id,name,{
          quoteFirst:order.querySelector('select').value==='quote',
          reportSecond:layout.querySelector('select').value==='double'
        });
        if(id!==revision||!valid()||!check.checked)return;
        downloadFile(pdf,name+'.pdf');message.textContent='3쪽 PDF를 만들었습니다. 공단 산입 증빙도 함께 첨부하세요.';
      }catch(error){
        if(id===revision&&valid())message.textContent=/[가-힣]/.test(error.message)?error.message:'암호가 없고 정상적으로 열리는 PDF를 선택해 주세요.';
      }finally{if(id===revision)save.disabled=!check.checked;}
    });
    save.disabled=true;
    check.onchange=()=>{revision++;message.textContent='';save.disabled=!check.checked;};
    const inputs=el('div',undefined,'mcd-grid');
    for(const [file,format] of [[first,order],[second,layout]]){
      const column=el('div');column.append(file,format);inputs.append(column);
    }
    box.append(inputs,line,save,message);
    return box;
  }

  async function makeStage(model,company,options,assets){
    const stage=Object.hasOwn(selections,options.stage)?options.stage:'result';
    const plan=options.stage==='bundle'?'single_bundle':options.stage==='skipped'?'notice_skipped':'three_step';
    const actualDates=options.actual.split(',').map(x=>x.trim()).filter(Boolean);
    const confirmed=options.actual.trim() && options.actual===options.confirmedActual;
    if(stage==='result'||selections[stage]?.includes('report')){
      if(!actualDates.length)throw new Error('REQUIRED_ACTUAL_PERFORMANCE_DATES');
      if(!confirmed)throw new Error('UNCONFIRMED_ACTUAL_PERFORMANCE_DATES');
    }
    const common={...model,noticeDate:options.noticeDate,bundleIssueDate:options.bundleIssueDate,quoteDate:options.quoteDate,reportDate:options.reportDate||(confirmed?actualDates.at(-1):''),
      perfDates:model.perfDates || [model.perfDate],actualPerfDates:confirmed && !['quote','advance','notice'].includes(stage)?actualDates:[],
      completedActivities:options.completedActivities,safetySummary:options.safetySummary,
      serviceType:'custom',customService:{item:options.item,report:options.name,work:options.work.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)},
      workDescription:options.work.trim(),safety:{mode:options.mode},promotion:{status:options.promotion},photoSets:options.photos};
    return window.MonthlyClientDocumentDocx.createDocx({...assets,common,companies:[company],stage,plan,settings:{contract_basis_text:'계약 별첨2(용역 제공 기준)'}});
  }

  async function batchNotices(companies,stage){
    const owner=authoritySequence, month=activeMonthKey, rev=revision, model=structuredClone(state.common);
    const valid=()=>owner===authoritySequence && currentCapability() && root?.isConnected && activeMonthKey===month && rev===revision && record?.status==='confirmed' && fingerprint()===savedFingerprint;
    const zip=new window.JSZip();
    const assets=await window.MonthlyClientDocumentDocx.loadAssets('monthly-stages-1');
    const label=stage==='advance'?'공문·견적서':'공문';
    for(const company of companies){
      if(!valid())return;
      const options={...outputOptions(model,company,month),stage};
      const blob=await makeStage(model,company,options,assets);
      if(!valid())return;
      const name=month+'_'+label+'_'+company.key;
      zip.file(name+'.docx',await blob.arrayBuffer());
    }
    const blob=await zip.generateAsync({type:'blob'});
    if(!valid())return;
    const url=URL.createObjectURL(blob),a=el('a');a.download=month+'_'+label+'.zip';a.href=url;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    report(companies.length+'개 회사의 '+label+'을 만들었습니다. 메일은 발송 화면에서 복사하세요.');
  }

  const rounds=['','공문 + 견적서','결과보고서','발송 원본 + 산입 증빙'];
  function dispatchArgs(){
    return {p_year:state.common.year,p_month:state.common.month,p_expected_revision:revision};
  }
  async function digest(file){
    const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
    return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
  }
  async function original(company,step,hash,valid,blob){
    if(!valid() || !state.companies.some(c=>c.id===company.id) || ![1,2].includes(step) || !/^[a-f0-9]{64}$/.test(hash))throw Error();
    const app=window.TaejangApp,config=app.getConfig(),token=app.getSession()?.access_token;
    if(!token)throw Error();
    const path=['monthly-client-documents','sent',activeMonthKey,company.id,revision,step,hash+'.pdf'].join('/');
    const url=config.url+'/storage/v1/object/'+(blob?'':'authenticated/')+path;
    const response=await fetch(url,{method:blob?'POST':'GET',cache:'no-store',credentials:'omit',redirect:'error',
      headers:{apikey:config.publishableKey,Authorization:'Bearer '+token,...(blob?{'Content-Type':'application/pdf'}:{})},
      body:blob});
    if(!valid())throw Error();
    if(blob && response.status===409)return original(company,step,hash,valid);
    if(!response.ok)throw Error();
    if(blob)return;
    const file=await response.blob();
    if(file.size>25*1024*1024 || await digest(file)!==hash || !valid())throw Error('보관 파일이 발송 원본과 일치하지 않습니다.');
    return file;
  }

  function mailDraft(company,step,options,invoiceIssued=false){
    const panel=el('details',undefined,'mcd-draft'),body=el('div'),status=el('p');
    panel.append(el('summary','메일 초안 · 제목과 본문 복사'),status,body);
    status.setAttribute('role','status');
    const photos=el('input'),line=el('label',undefined,'mcd-check');
    photos.type='checkbox';photos.style.width='auto';
    line.append(photos,'현장 사진 압축파일 별도 첨부 안내 포함');
    const invoice=el('input'),invoiceLine=el('label',undefined,'mcd-check');
    invoice.type='checkbox';invoice.style.width='auto';
    invoice.checked=step!==3 && !invoiceIssued;
    invoiceLine.append(invoice,'세금계산서 별도 발행 예정 안내 포함');
    body.append(line,invoiceLine);
    let photoChoice=false;
    const subject=el('input'),message=el('textarea');
    message.rows=12;
    for(const [label,input] of [['제목',subject],['본문',message]]){
      input.setAttribute('aria-label','메일 '+label);
      body.append(input,button(label+' 복사',()=>copyText(input,status)));
    }
    let last;
    const edited=()=>last && (subject.value!==last.subject || message.value!==last.body);
    function refresh(){
      const documents=step===3?[...selections.resend,'evidence']:pickedDocuments(options.stage);
      line.hidden=step===3 || !documents.includes('report');line.style.display=line.hidden?'none':'';
      if(!photoChoice)photos.checked=Boolean(options?.photos?.length);
      invoiceLine.hidden=step===3 || !(documents.includes('quote') || documents.includes('report'));
      invoiceLine.style.display=invoiceLine.hidden?'none':'';
      const calculation=window.MonthlyClientDocumentCore.calculate(state.common,company);
      if(calculation.warnings.length){
        status.textContent=calculation.warnings.join(' ');body.hidden=true;return;
      }
      const next=window.MonthlyClientDocumentEmail.dispatch({monthly:state.common,company,calculation,options,
        documents,includePhotos:!line.hidden && photos.checked,includeInvoice:invoice.checked,priorNotice:step===2});
      if(edited() && next.body!==last.body && !window.confirm('변경한 서류에 맞춰 직접 수정한 메일을 새 초안으로 바꿀까요?'))return false;
      if(!last || next.body!==last.body){
        subject.value=next.subject;message.value=next.body;last=next;
      }
      body.hidden=false;status.textContent='복사 전에 첨부 목록과 실제 발송 파일을 확인하세요.';
      return true;
    }
    photos.onchange=()=>{photoChoice=true;if(refresh()===false)photos.checked=!photos.checked;};
    invoice.onchange=()=>{if(refresh()===false)invoice.checked=!invoice.checked;};
    panel.invalidate=()=>{body.hidden=true;status.textContent='서류 미리보기를 완료하면 메일을 복사할 수 있습니다.';};
    panel.refresh=()=>{
      if(refresh()===false){
        status.textContent='이전 초안을 보존했습니다. 서류가 변경되어 복사할 수 없습니다.';
        status.append(button('새 초안 적용',()=>{last=null;refresh();}));
      }
    };
    if(step===3)panel.refresh();else panel.invalidate();
    return panel;
  }

  function pickedDocuments(stage){
    return selections[stage] || (stage==='bundle'?selections.resend:selections.quoteReport);
  }

  function completion(company,step,dialog,valid,message,options){
    let output=null;
    const save=button('발송 완료',async()=>{
      if(!valid()||!output||save.disabled)return;
      const file=output, args=dispatchArgs();
      const parts=options?.parts;
      if(parts)args.p_parts=parts;
      if(!window.confirm(company.name+' · '+activeMonthKey+' · '+step+'차'+(parts?' · '+parts.map(p=>p.date).join(', '):'')+'\n방금 받은 파일을 실제로 발송하셨나요? 확인하면 발송 완료로 기록합니다. 메일은 자동으로 전송되지 않습니다.'))return;
      save.disabled=true;
      message.textContent='발송 기록을 저장하고 있습니다.';
      try{
        const hash=await digest(file);
        if(!valid()||output!==file)return;
        if(step<3)await original(company,step,hash,valid,file);
        if(!valid()||output!==file)return;
        await rpc('monthly_dispatch_complete',{...args,p_company:company.id,p_step:step,p_digest:hash});
        if(!valid())return;
        dialog.close();render();report(company.key+' '+step+'차 '+(parts?parts.map(p=>p.date).join(', ')+' ':'')+'발송 완료를 기록했습니다.');
      }catch{
        if(valid())message.textContent='발송 기록을 저장하지 못했습니다. 월 확정 상태와 이전 발송 기록을 확인한 뒤 다시 시도하세요.';
      }finally{save.disabled=!output;}
    });
    save.disabled=true;
    return {save,set(file){output=file;save.disabled=!file;}};
  }

  function thirdDispatch(company,receipts){
    const dialog=el('dialog',undefined,'mcd-email-dialog app-authoring-dialog');
    const key=activeMonthKey+'/'+company.id,version=revision,owner=authoritySequence;
    const valid=()=>dialog.open && dialog.isConnected && currentCapability() && authoritySequence===owner &&
      version===revision && record?.status==='confirmed' && key===activeMonthKey+'/'+company.id;
    const message=el('p');message.setAttribute('role','status');
    const proof=el('input');proof.type='file';proof.accept='application/pdf,.pdf';proof.setAttribute('aria-label','산입 증빙 PDF');
    const done=completion(company,3,dialog,valid,message);
    const prepare=button('증빙 포함 PDF 받기',async()=>{
      const evidence=proof.files[0];
      if(!valid()||!evidence)return;
      proof.disabled=prepare.disabled=true;done.set(null);message.textContent='발송 원본을 확인하고 있습니다.';
      try{
        const {mergeSent}=await import('./monthly-client-document-pdf.mjs');
        const hashes=receipts.reports.length?receipts.reports:[receipts[2].digest];
        const files=await Promise.all([original(company,1,receipts[1].digest,valid),
          ...hashes.map(hash=>original(company,2,hash,valid))]);
        const title=activeMonthKey+'_'+company.key+'_용역서류_산입증빙';
        const pdf=await mergeSent(files,key,title,{evidence});
        if(!valid())return;
        downloadFile(pdf,title+'.pdf');done.set(pdf);
        message.textContent='공문 → 견적서 → 결과보고서 → 산입 증빙 순입니다. 발송 후 완료를 눌러 주세요.';
      }catch(e){if(valid())message.textContent=/[가-힣]/.test(e.message)?e.message:'원본 조회 또는 증빙 합본에 실패했습니다. 암호 없는 PDF를 선택해 주세요.';}
      finally{proof.disabled=prepare.disabled=false;}
    },true);
    prepare.disabled=true;
    proof.onchange=()=>{done.set(null);prepare.disabled=!proof.files.length;message.textContent='';};
    const heading=el('h3',company.name+' · '+activeMonthKey+' · 3차');
    heading.id='mcd-third-title';
    dialog.setAttribute('aria-labelledby',heading.id);
    dialog.append(heading,
      el('p','1·2차 발송 원본을 자동으로 불러옵니다. 이 회사와 해당 월의 산입 증빙 PDF를 선택하세요. 증빙은 이 기기에서만 처리합니다.'),
      proof,mailDraft(company,3),message);
    const actions=el('div',undefined,'mcd-actions');
    actions.append(prepare,done.save,button('닫기',()=>dialog.close()));
    dialog.append(actions);root.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();
  }

  function canViewSales(){
    const app=window.TaejangApp;
    return app?.hasCapabilityContract?.() && app.can?.('erp_sales.read') &&
      app.getActualRoles?.().includes('operations_manager') && app.getEffectiveRoles?.().includes('operations_manager') &&
      !app.getAccessContext?.()?.role_simulation?.active && window.TaejangMenuAuthority?.allowed('erp_sales.manage',true)!==false;
  }
  function canBillSales(){
    return canViewSales() && window.TaejangApp.can('erp_sales.write') && window.TaejangApp.can('erp_sales.confirm');
  }
  async function billMonth(create,valid){
    if(busy || !valid())return;
    let message='',isError=false;
    try{
      assertActiveMonth();
      const args=dispatchArgs();
      const names=new Map(state.companies.map(company=>[company.id,company.name]));
      const won=amount=>Number(amount).toLocaleString('ko-KR')+'원';
      const labels={exists:'이미 등록됨',created:'등록함',no_party:'기존 거래처 연결 확인',
        no_contract:'해당 회사 4차에서 용역 계약 등록',ambiguous_contract:'해당 회사 4차에서 겹치는 계약 확인',
        zero:'청구 금액 없음',draft:'매출 초안 있음 · 4차에서 확인',mismatch:'기존 매출과 금액이 다름 · 4차에서 확인',
        link_changed:'이미 등록된 매출의 거래처 연결이 바뀜 · 4차에서 확인',ambiguous_sale:'기존 매출이 여러 건 있음 · 4차에서 확인'};
      const lines=rows=>rows.map(row=>(row.party_name || names.get(row.company_id) || row.company_id)+' '+won(row.total)+' · '+(labels[row.status] || '상태 확인 필요')).join('\n');
      busy=true;
      create.disabled=true;
      drawSummary();
      const preview=await rpc('erp_sales_bill_document_month',{...args,p_preview:true});
      if(!valid())return;
      const ready=preview.filter(row=>row.status==='ready');
      if(!ready.length){
        message='새로 만들 청구가 없습니다.\n'+lines(preview);
        return;
      }
      const candidates=ready.map(row=>row.candidate);
      if(ready.some(row=>!row.party_name || !row.contract_title || !row.candidate))throw new Error('청구 대상 정보를 불러오지 못했습니다.');
      const details=ready.map(row=>{
        const name=row.party_name+(row.business_number?' ('+row.business_number+')':'');
        return name+' · '+row.contract_title+' · 합계 '+won(row.total)+' (공급가액 '+won(row.supply)+', 부가세 '+won(row.vat)+')';
      }).join('\n');
      const skipped=lines(preview.filter(row=>row.status!=='ready'));
      const total=won(ready.reduce((sum,row)=>sum+Number(row.total),0));
      if(!window.confirm(`${create.dataset.billMonth} 용역 매출\n${details}\n\n`+
        `${ready.length}곳 합계 ${total}(부가세 포함)을 확정 등록합니다.\n확정 후에는 정정만 할 수 있습니다.`+
        (skipped?'\n\n이번 등록 제외\n'+skipped:'')+'\n\n등록할까요?') || !valid())return;
      const saved=await rpc('erp_sales_bill_document_month',{...args,p_preview:false,p_expected_candidates:candidates});
      if(valid())message=lines(saved);
    }catch(error){
      message=String(error?.message || error).includes('ERP_BILL_PREVIEW_CHANGED')
        ? '청구 대상이 바뀌었습니다. ‘이번 달 청구 만들기’를 다시 눌러 등록할 내용을 확인하세요.'
        : '청구 만들기 실패: '+friendlyError(error);
      isError=true;
    }finally{
      const current=valid();
      busy=false;
      if(root?.querySelector('[data-mcd-summary]'))render();
      const status=current && root?.querySelector('[data-mcd-billing-status]');
      if(status && message){
        status.textContent=message;
        status.classList.toggle('error',isError);
        status.hidden=false;
      }
    }
  }
  // Match a unique stored confirmation, never a local recalculation or another month.
  function reconciliation(review,company,sent,sale,issued,paid,retry){
    const matches=Array.isArray(record.calculationSnapshot)?record.calculationSnapshot.filter(
      row=>row?.companyId===company.id && row.yearMonth===activeMonthKey):[];
    const confirmed=matches.length===1?matches[0]:null;
    const summary=el('div','','mcd-review-summary'),detail=el('div','','mcd-review-detail');
    const money=n=>n.toLocaleString('ko-KR')+'원';
    const flag=text=>summary.append(el('strong',text));
    const hint=text=>detail.append(el('p',text));
    const tables=el('div','','mcd-review-tables');
    function compare(label,previous,fields){
      if(!confirmed || fields.some(([,value,key])=>!Number.isSafeInteger(value)||!Number.isSafeInteger(confirmed[key]))){
        flag(label+' 수치 확인 불가');
        hint(label==='발송'?'보관한 1차 견적서 원본과 현재 확정 서류를 직접 대조하세요.':'4차에서 기존 청구 내역을 확인하세요.');
        return;
      }
      const changes=fields.filter(([,value,key])=>value!==confirmed[key]);
      if(!changes.length)return;
      flag(label==='발송'?'발송 수치 차이':'청구 금액 차이');
      const table=el('table','','mcd-review-comparison');
      const heading=table.createTHead().insertRow();
      for(const name of ['항목',previous,'현재 확정'])heading.append(el('th',name));
      const body=table.createTBody();
      for(const [title,value,key] of changes){
        const show=key==='appliedHeadcount'?n=>n+'명':money;
        body.insertRow().append(el('th',title),el('td',show(value)),el('td',show(confirmed[key])));
      }
      tables.append(table);
    }
    if(sent){
      compare('발송','1차 발송 당시',[
        ['인원',sent.appliedHeadcount,'appliedHeadcount'],['단가',sent.unitPrice,'unitPrice'],
        ['공급가액',sent.supplyAmount,'supplyAmount']
      ]);
      if(sent.revision && sent.revision!==revision){
        const date=sent.sent?new Date(sent.sent).toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul'}):'';
        detail.prepend(el('p','이전 1차 발송 '+date+' ('+sent.revision+'판) · 현재 확정 '+revision+'판은 발송 기록이 없습니다.'));
      }
    }
    if(sale.status==='confirmed'){
      const r=sale.receipt;
      if(r){
        compare('청구','최초 청구',[['공급가액',r.supply_amount,'supplyAmount'],['부가세',r.tax_amount,'vatAmount'],['합계',r.total_amount,'totalAmount']]);
        if(r.effective_total!==r.total_amount)flag('조정 후 청구 합계 '+money(r.effective_total));
        if(!paid)flag(r.overpaid?'초과 입금 '+money(r.overpaid):'기존 청구 잔액 '+money(r.balance));
        if(!paid||tables.childElementCount||r.effective_total!==r.total_amount){
          const amounts=el('div','','mcd-review-amounts');
          amounts.append(el('span','실제 청구액 '+money(r.effective_total)+' (부가세 포함)'),el('span','순입금액 '+money(r.net_received??r.received)));
          detail.append(amounts);
        }
      }
      if(!issued&&sale.tracking)flag('발급일 미등록');
    }else if(sale.status==='no_party'){
      flag('기존 거래처 연결 전 · 4·5차 확인 기록 가능');
    }else if(sale.status==='link_changed'||sale.status==='ambiguous_sale'){
      flag('청구 전 매출 관리에서 거래처와 기존 청구를 확인하세요.');
    }
    if(tables.childElementCount){
      detail.prepend(tables);
      hint('재발송·추가 청구 전에 견적서와 기존 청구 내역을 대조하세요.');
    }
    if(sale.failure){
      flag(sale.failure+' · 금액 및 발급 상태를 확인하세요.');
      summary.append(button('다시 조회',retry));
    }
    review.hidden=!summary.childElementCount;
    review.replaceChildren(summary,detail);
  }

  // The server verifies customer, document key, month and revision together.
  async function settlementStatus(month,targets,valid){
    const [sales,checks]=await Promise.all([
      rpc('monthly_document_sales_status',dispatchArgs()),
      rpc('monthly_settlement_checks',dispatchArgs()).catch(()=>null),
    ]);
    if(!valid())return;
    const linked=[];
    const labels={no_party:'거래처 연결',link_changed:'거래처 연결 변경',ambiguous_sale:'매출 여러 건 확인',
      no_sale:'매출 미등록',no_contract:'계약 확인',draft:'매출 확정 대기'};
    for(const {id,display} of targets){
      const entry=sales?.[id]&&{...sales[id],checks};
      if(entry?.status==='confirmed'&&typeof entry.id==='string'&&entry.id){
        linked.push({sale:entry.id,display,entry});
      }else if(Object.hasOwn(labels,entry?.status)){
        display(labels[entry.status],undefined,false,false,false,entry);
      }else display('매출 조회 실패');
    }
    if(!linked.length)return;
    const records=await rpc('erp_sales_tracking',{p_ids:linked.map(x=>x.sale)}).catch(()=>null);
    const tracking=records&&typeof records==='object'&&!Array.isArray(records)?records:null;
    if(!valid())return;
    const deadline=tracking && linked.some(({sale})=>!tracking[sale]?.invoice_on && !tracking[sale]?.not_applicable)
      ? rpc('erp_sales_invoice_deadline',{p_month:month+'-01'}).catch(()=>null) : null;
    await Promise.all(linked.map(async({sale,display,entry})=>{
      const info=tracking?.[sale];
      const [r,due]=await Promise.all([
        rpc('erp_sales_get_receipts',{p_sale_id:sale}).catch(()=>null),info?.invoice_on || info?.not_applicable ? null : deadline,
      ]);
      if(!valid())return;
      const issued=!!(info?.invoice_on||info?.not_applicable);
      const bill=info?.invoice_on?.replaceAll('-','.') || (info?.not_applicable?'해당 없음':
        !tracking?'발행 기록 조회 실패':typeof due==='string'?due.replaceAll('-','.')+'까지 발급':'발급 기한 조회 실패');
      const paid=r?.net_received??r?.received;
      const receipt=r&&[paid,r.balance,r.effective_total,r.total_amount].every(Number.isSafeInteger)?r:null;
      const balance=receipt?.balance;
      const reversed=new Set(receipt?.entries?.map(e=>e.reverses_id).filter(Boolean));
      const last=receipt?.entries?.filter(e=>!e.reverses_id&&!reversed.has(e.id)).map(e=>e.recorded_on).sort().at(-1);
      const payment=!receipt?'입금 조회 실패':receipt.overpaid?'초과 입금 확인':
        balance===0?(info?.closed_on?'마감 '+info.closed_on:paid>0?'입금 완료 '+(last||''):'잔액 없음'):
        (paid>0?'일부 입금 · 잔액 ':'미수 ')+balance.toLocaleString('ko-KR')+'원';
      const failure=[!issued&&typeof due!=='string'&&bill,!receipt&&payment].filter(Boolean).join(' · ');
      display(bill,payment,issued,balance===0&&!receipt.overpaid,paid>0&&balance>0,{...entry,receipt,tracking,failure});
    }));
  }

  function settlementDialog(company,month,step,sale,status,current){
    const invoice=step===4,linked=sale.status==='confirmed',r=sale.receipt;
    const prior=sale.checks?.[company.id+':'+step],info=sale.tracking?.[sale.id];
    const money=n=>n.toLocaleString('ko-KR')+'원';
    const dialog=el('dialog',undefined,'mcd-email-dialog app-authoring-dialog');
    const form=el('form'),actions=el('div',undefined,'mcd-actions'),message=el('p','','help');
    const title=company.name+' · '+month+' · '+(invoice?'4차 세금계산서':'5차 입금 확인');
    dialog.setAttribute('aria-label',title);
    message.setAttribute('role','status');
    form.append(el('h3',title),el('strong',status));
    if(invoice)form.append(el('p','3차 발송과 순서가 자유롭습니다. 홈택스에서 발급한 세금계산서의 실제 발급일을 기록하세요.','help'));
    else if(!linked||r?.balance>0)form.append(el('p',linked?'통장 내역과 대조해 이번 입금액만 입력하세요. 일부 입금도 기록할 수 있습니다.':'통장 내역에서 이 달 청구분의 최근 입금일과 누적 입금액을 확인하세요.','help'));
    if(r)form.append(el('p','청구액 '+money(r.effective_total)+' · 순입금 '+money(r.net_received??r.received)+' · 잔액 '+money(r.balance)));
    if(prior)form.append(el('p','이전 확인 기록 · '+prior.date+(invoice?'':' · '+money(prior.amount))+
      (linked?' · 자동 반영되지 않습니다. 장부와 대조하고 누락분만 입력하세요.':' · 다시 저장하면 확인 기록이 교체됩니다.')));
    if(!linked){
      const guide={no_party:'청구처를 특정하려면 기존 거래처의 사업자등록번호를 확인하고 이 회사와 연결하세요.',
        no_contract:'연결된 거래처의 용역 계약 기간을 확인하세요.',no_sale:'상단의 ‘이번 달 청구 만들기’에서 대상과 금액을 확인하세요.',
        draft:'용역 계약·월 매출에서 작성 중인 매출을 확인하고 확정하세요.'};
      form.append(el('p','확정 매출이 없어 이 확정본에만 확인 기록을 남깁니다. 장부·잔액·완료 수에는 반영되지 않습니다.'),
        el('p',guide[sale.status]+' 매출 확정 후 회사별 현황으로 돌아와 장부에 기록하세요.','help'));
    }
    const writable=()=>current()&&window.TaejangApp.can('erp_sales.write');
    const ready=sale.checks&&(!linked||(invoice?sale.tracking&&!info?.closed_on:r&&r.balance>0&&!r.overpaid));
    let saving=false;
    if(!sale.checks||(linked&&!(invoice?sale.tracking:r))){
      form.append(el('p','기록을 불러오지 못했습니다. 다시 조회하세요.'));
      actions.append(button('다시 조회',()=>{if(current())render();}));
    }else if(!writable())form.append(el('p','조회 전용입니다. 매출 쓰기 권한이 필요합니다.'));
    else if(ready){
      const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
      const fields=el('div',undefined,'mcd-grid');
      const date=field(invoice?'발급일':'입금일',linked?(info?.invoice_on&&invoice?info.invoice_on:''):prior?.date,'date',()=>{},
        {required:true,min:'2000-01-01',max:today,scope:'settlement'});
      fields.append(date);
      const amount=invoice?null:field(linked?'이번 입금액 (원)':'확인한 누적 입금액 (원)',linked?'':prior?.amount,'number',()=>{},
        {required:true,min:1,max:r?.balance??Number.MAX_SAFE_INTEGER,step:1,scope:'settlement'});
      if(amount)fields.append(amount);
      form.append(fields);
      const save=el('button',linked?(invoice?'발급일 저장':'입금 기록 저장'):'확인 기록 저장','button primary');
      save.type='submit';actions.append(save);
      const request=crypto.randomUUID();
      form.onsubmit=async event=>{
        event.preventDefault();
        if(saving||busy||!dialog.open||!writable()||!form.reportValidity())return;
        const day=date.querySelector('input').value,value=amount?.querySelector('input').valueAsNumber??null;
        if(linked&&!invoice&&!window.confirm(title+'\n'+day+' · '+money(value)+'을 실제 입금으로 기록할까요?'))return;
        saving=true;
        for(const input of form.elements)input.disabled=true;
        message.textContent='저장 중…';
        try{
          await rpc('monthly_settlement_save',{...dispatchArgs(),p_company:company.id,p_step:step,p_status:sale.status,
            p_sale_id:sale.id??null,p_date:day,p_amount:value,p_balance:r?.balance??null,p_request_id:request,
            p_version:String((linked?info?.revision:prior?.version)??0)});
          if(!current())return;
          dialog.close();render();report(title+(linked?' · 장부에 저장했습니다.':' · 확인 기록을 저장했습니다. 장부 미반영'));
        }catch{
          if(!current())return;
          message.textContent='저장 결과를 확인할 수 없습니다. 중복 입력을 피하려면 다시 조회한 뒤 기록을 확인하세요.';
          actions.lastElementChild.disabled=false;
          actions.append(button('다시 조회',()=>{if(current())render();}));
        }finally{saving=false;}
      };
    }
    actions.append(button(linked?'매출 상세 확인':'기존 거래처·용역 계약 확인',()=>{
      if(!current()||saving)return;
      dialog.close();
      document.dispatchEvent(new CustomEvent('taejang-open-service-sales',{detail:{companyId:company.id,month,step}}));
    }),button('닫기',()=>dialog.close()));
    form.append(message,actions);dialog.append(form);root.append(dialog);
    dialog.oncancel=e=>{if(saving)e.preventDefault();};
    dialog.onclose=()=>dialog.remove();dialog.showModal();
  }

  const expandedCompanies=new Set();
  function dispatchBoard(locked){
    const board=el('section',undefined,'mcd-dispatch'),grid=el('div'),note=el('p',undefined,'help');
    const month=activeMonthKey,version=revision,owner=authoritySequence;
    const valid=()=>board.isConnected && month===activeMonthKey && revision===version && owner===authoritySequence && currentCapability();
    const financial=canViewSales();
    board.append(el('h3',financial?'회사별 발송·수금 현황':'회사별 발송 현황'),note);
    if(locked && canBillSales()){
      const create=button('이번 달 청구 만들기',()=>billMonth(create,()=>valid()&&canBillSales()));
      create.dataset.billMonth=month;
      create.disabled=busy;
      const status=el('p',undefined,'mcd-inline-status');
      status.dataset.mcdBillingStatus='1';
      status.setAttribute('role','status');
      status.style.whiteSpace='pre-line';
      status.hidden=true;
      board.append(create,status);
    }
    if(financial && locked){
      const hometax=el('a','홈택스');
      hometax.href='https://www.hometax.go.kr/';
      hometax.target='_blank';
      hometax.rel='noopener noreferrer';
      const guidance=el('p','세금계산서는 ','help');
      guidance.append(hometax,'에서 직접 발급하고 4차에 발급일을 기록하세요. 모든 회사의 3차 발송과 4차 기록은 순서가 자유롭습니다.');
      board.append(guidance);
    }
    board.append(grid);
    note.setAttribute('role','status');
    function statusFailed(error,targets){
      if(!valid())return;
      if(error?.code==='40001'||String(error?.message||error).includes('REVISION_CONFLICT')){
        grid.replaceChildren();
        const create=board.querySelector('[data-bill-month]');
        if(create)create.disabled=true;
        note.textContent='월 확정 내역이 변경되었습니다. 월을 다시 열어 주세요.';
        return;
      }
      if(targets){
        for(const target of targets)target.display('조회 실패 · 매출 확인');
      }else note.replaceChildren('발송 기록을 확인하지 못했습니다. ',button('다시 조회',()=>render()));
    }
    function draw(rows,parts=[],sentBasis={}){
      const targets=[];
      grid.replaceChildren();
      for(const company of state.companies.filter(c=>c.enabled)){
        const row=el('div',undefined,'mcd-dispatch-row'),receipts={};
        let invoiceIssued=false;
        for(const r of rows)if(r.company===company.id)receipts[r.step]=r;
        const sent=parts.filter(part=>part.company===company.id);
        receipts.reports=[...new Set(sent.map(part=>part.digest))];
        const total=state.common.activities?.length;
        const label=el('strong',company.key);
        const progress=el('small',undefined,'mcd-progress');
        const meter=el('progress');
        meter.max=financial?5:3;
        meter.setAttribute('aria-label',company.key+' 완료 단계');
        const showProgress=(issued=false,paid=false,checking=false)=>{
          const complete=[receipts[1],receipts[2],receipts[3],issued,paid].filter(Boolean).length;
          meter.value=complete;
          progress.textContent=complete+' / '+meter.max+' 완료'+(checking?' · 조회 중':'');
        };
        showProgress(false,false,locked&&financial);
        const toggle=button('',()=>{
          if(expandedCompanies.has(company.id))expandedCompanies.delete(company.id);
          else expandedCompanies.add(company.id);
          updateToggle();
        });
        toggle.classList.add('mcd-toggle');
        function updateToggle(){
          const open=expandedCompanies.has(company.id);
          toggle.setAttribute('aria-expanded',String(open));
          toggle.textContent=open?'접기':'상세';
          toggle.setAttribute('aria-label',company.key+' 단계 '+toggle.textContent);
        }
        updateToggle();
        label.append(progress,meter,toggle);row.append(label);
        for(const step of [1,2,3]){
          const receipt=receipts[step],ready=step===1||!!receipts[step-1];
          const action=button(step+'차 · '+rounds[step],async()=>{
            if(!valid()||busy)return;
            if(receipt){
              action.disabled=true;
              try{
                const blob=await original(company,step,receipt.digest,valid);
                if(valid())downloadFile(blob,month+'_'+company.key+'_'+step+'차.pdf');
              }catch{if(valid())note.textContent='발송 원본을 열지 못했습니다. 새로고침 후 다시 시도해 주세요.';}
              finally{action.disabled=false;}
            }else if(step===3)thirdDispatch(company,receipts);
            else openCompanyOutput(company,step===1?'advance':'report',step,sent,invoiceIssued);
          });
          action.dataset.dispatch=company.id+'-'+step;
          action.disabled=busy||!ready||Boolean(receipt&&step===3);
          if(receipt)action.classList.add('is-sent');
          const previous=step===1&&sentBasis?.[company.id];
          const sentAt=receipt?.sent||previous?.sent;
          const date=sentAt&&new Date(sentAt).toLocaleDateString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric'});
          action.append(el('small',receipt?date+' 발송 완료'+(step<3?' · 원본 받기':''):
            previous&&date?date+' 이전판 발송 · 현재판 미발송':
            !ready?'이전 발송 대기':!locked?'미리보기':step===3?'증빙 추가':'서류 만들기'));
          if(step===2 && sent.length){
            const column=el('div',undefined,'mcd-report-progress');
            action.querySelector('small').textContent=sent.length+'/'+total+' 완료'+(receipt?' · 원본 목록':' · 남은 활동 작성');
            if(!receipt)action.classList.add('is-partial');
            const history=el('details');
            history.append(el('summary','발송 원본 '+receipts.reports.length+'건'));
            for(const hash of receipts.reports){
              const dates=sent.filter(r=>r.digest===hash).map(r=>r.date).join(', ');
              const link=button(dates+' PDF',async()=>{
                if(!valid()||busy)return;
                link.disabled=true;
                try{
                  const blob=await original(company,2,hash,valid);
                  if(valid())downloadFile(blob,company.key+'_결과보고서_'+dates+'.pdf');
                }catch{if(valid())note.textContent='발송 원본을 열지 못했습니다.';}
                finally{link.disabled=false;}
              });
              history.append(link);
            }
            if(receipt){
              const toggle=action.cloneNode(true);
              toggle.onclick=()=>{history.open=!history.open;};
              column.append(toggle);
            }else column.append(action);
            column.append(history);row.append(column);
          }else row.append(action);
        }
        if(financial){
          row.classList.add('with-billing');
          const current=()=>valid()&&row.isConnected&&canViewSales();
          let selection;
          const steps=['세금계산서','입금 확인'].map((title,index)=>{
            const step=index+4;
            const action=button(step+'차 · '+title,()=>{
              if(action.disabled||!current()||busy||!locked)return;
              settlementDialog(company,month,step,selection,action.querySelector('small').textContent,current);
            });
            action.dataset.billing=company.id+'-'+step;
            action.disabled=true;
            action.append(el('small',locked?'조회 중':'월 확정 대기'));
            row.append(action);
            return action;
          });
          const review=el('div',undefined,'mcd-reconciliation');
          review.hidden=true;
          review.setAttribute('aria-label',company.key+' 대조 결과');
          row.append(review);
          targets.push({id:company.id,display(bill,payment=bill,issued=false,paid=false,partial=false,sale){
            invoiceIssued=Boolean(issued);
            if(!current())return;
            selection=sale;
            showProgress(issued,paid);
            reconciliation(review,company,sentBasis?.[company.id]||receipts[1],sale||{failure:bill},issued,paid,()=>{
              if(current()&&!busy)render();
            });
            steps.forEach((action,i)=>{
              action.disabled=busy||!sale||sale.status==='link_changed'||sale.status==='ambiguous_sale';
              const check=sale?.checks?.[company.id+':'+(4+i)];
              action.querySelector('small').textContent=(i?payment:bill)+(check&&sale.status!=='confirmed'?
                ' · 확인 기록 '+check.date+(i?' '+check.amount.toLocaleString('ko-KR')+'원':'')+' (장부 미반영)':'');
              action.classList.toggle('is-sent',!!(i?paid:issued));
              action.classList.toggle('is-partial',!!i&&partial);
            });
          }});
        }
        grid.append(row);
      }
      if(locked&&targets.length){
        settlementStatus(month,targets,()=>valid()&&canViewSales()).catch(error=>statusFailed(error,targets));
      }
      if(!grid.childElementCount)grid.append(el('p','회사 탭에서 이번 달 작성 대상을 선택하세요.'));
    }
    if(!locked){
      note.textContent='월 확정 후 직인 PDF를 받을 수 있습니다.';
      draw([]);
    }else{
      note.textContent='발송 기록을 확인하고 있습니다.';
      rpc('monthly_dispatch_status',{...dispatchArgs(),p_with_parts:true}).then(data=>{
        if(!valid())return;
        if(data===null)throw Error('REVISION_CONFLICT');
        if(!Array.isArray(data?.receipts))throw Error();
        note.textContent='메일 발송 후 완료를 누르면 1·2차 원본이 보관됩니다.';
        draw(data.receipts,data.parts,data.sent_basis);
      }).catch(statusFailed);
    }
    return board;
  }

  function openCompanyOutput(company, selectedDocument, step=0, sent=[], invoiceIssued=false) {
    const dialog=el('dialog'), form=el('div',undefined,'mcd-panel');
    dialog.className='mcd-email-dialog app-authoring-dialog';dialog.style.cssText='width:min(96vw,1020px);max-height:92vh;overflow:auto';
    const model=structuredClone(state.common), sourceMonth=activeMonthKey, sourceRevision=revision, owner=authoritySequence;
    const available=()=>dialog.open && dialog.isConnected && owner===authoritySequence && currentCapability() && activeMonthKey===sourceMonth && revision===sourceRevision;
    const output=model.documentOutput?.month===sourceMonth ? model.documentOutput : {};
    const shared=output.shared || {};
    const saved=company ? output.companies?.[company.id] : null;
    const options=outputOptions(model,company,sourceMonth);
    if(model.activities){
      options.completedActivities=structuredClone(options.completedActivities||model.activities);
      if(!options.actual)options.actual=model.activities.map(row=>row.date).join(', ');
    }
    if(selectedDocument)options.stage=selectedDocument;
    else if(company && !saved?.stage && !shared.stage)options.stage='advance';
    const split=step===2 && Boolean(model.activities);
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
    const activities=options.completedActivities;
    const photoChoices=[['safety','안전교육 사진'],['site','현장 사진'],['group','단체사진']];
    if(split){
      // Each dispatch starts fresh, without mutating the saved month or company settings.
      options.photos=photoChoices.map(([key])=>key);
      options.confirmedActual='';
      if(!saved?.reportDate && !shared.reportDate)options.reportDate='';
    }
    const original=structuredClone(options);
    const controls=el('div',undefined,'mcd-grid'),feedback=el('p'),actions=el('div',undefined,'mcd-actions');
    const frame=el('iframe');frame.title='발송 문서 미리보기';frame.style.cssText='width:100%;height:58vh;border:1px solid #ddd';frame.hidden=true;
    feedback.setAttribute('role','status');
    const done=step && record?.status==='confirmed' ? completion(company,step,dialog,available,feedback,options) : null;
    const draft=company && record?.status==='confirmed'?mailDraft(company,step,options,invoiceIssued):null;
    let pair=null,sequence=0;
    function invalidate(){draft?.invalidate();done?.set(null);sequence++;pair=null;frame.hidden=true;word.disabled=print.disabled=pdf.disabled=true;
      feedback.textContent=split?'선택한 내용을 확인하고 미리보기를 누르면 PDF와 Word를 받을 수 있습니다.':'';
    }
    let group=controls;
    function section(name){const details=el('details');details.append(el('summary',name));group=el('div',undefined,'mcd-grid');details.append(group);controls.append(details);}
    const add=(label,key,type,choices,afterChange)=>{
      const control=field(label,options[key],type,val=>{options[key]=val;invalidate();afterChange?.();},{choices});
      group.append(control);return control;
    };
    const word=button('Word 받기',()=>{
      if(!pair || !available())return;
      downloadFile(pair.blob,pair.name+'.docx');
    });
    const pdf=button('PDF 다운로드',async()=>{
      if(!pair||!available()||record?.status!=='confirmed')return;
      const current=pair;done?.set(null);
      pdf.disabled=true;
      feedback.textContent='PDF를 만들고 있습니다.';
      try{
        const {sealedPreviewPdf}=await import('./monthly-client-document-pdf.mjs');
        if(!available()||pair!==current)return;
        const seal=await rpc('monthly_client_documents_pdf_seal',{
          p_year:model.year,p_month:model.month,p_expected_revision:sourceRevision,p_company_id:company.id
        }).catch(()=>{ throw new Error('직인 권한과 월 확정 상태를 확인한 뒤 다시 열어 주세요.'); });
        if(!available()||pair!==current)return;
        const blob=await sealedPreviewPdf(frame,sourceMonth+'/'+company.id,current.name,seal?.webp);
        if(!available()||pair!==current)return;
        downloadFile(blob,current.name+'.pdf');
        done?.set(blob);
        feedback.textContent=done?'직인 PDF를 만들었습니다. 실제로 보낸 뒤 발송 완료를 눌러 주세요.':'직인을 포함한 PDF를 만들었습니다.';
      }catch(error){
        if(available()&&pair===current)feedback.textContent=/[가-힣]/.test(error.message)?error.message:'직인 PDF를 만들지 못했습니다. 월을 다시 열고 시도해 주세요.';
      }finally{if(available()&&pair===current)pdf.disabled=false;}
    },true);
    const print=button('인쇄 · PDF로 저장',()=>{if(pair && available())frame.contentWindow.print();});
    invalidate();
    const stageField=add('발행 문서','stage','select',[
      ['advance','1차 · 공문 + 견적서 (매월 중순)'],['report','2차 · 결과보고서 (용역 수행 후)'],
      ['resend','3차 · 공문 + 견적서 + 결과보고서 (산입 증빙 송부 시)'],
      ['notice','공문만'],['quote','견적서만'],['noticeReport','공문 + 결과보고서'],['quoteReport','견적서 + 결과보고서'],
      ['result','수행 내역 반영 견적서 + 결과보고서'],['skipped','견적서·결과보고서 (공문 생략)'],
      ['bundle','완료 공문 새로 발행 + 견적서 + 결과보고서']
    ]);
    const stageSelect=stageField.querySelector('select');
    const choices=el('fieldset',undefined,'mcd-document-picks');
    const hint=el('p',undefined,'mcd-document-hint');
    choices.append(el('legend','PDF에 포함할 서류'));
    const checks=Object.keys(labels).map(key=>{
      const label=el('label',undefined,'mcd-check'),check=el('input');
      check.type='checkbox';check.value=key;
      label.append(check,labels[key]);choices.append(label);
      check.onchange=()=>{
        const selected=checks.filter(c=>c.checked).map(c=>c.value);
        const found=Object.keys(selections).find(k=>selections[k].join()===selected.join());
        if(!found){check.checked=true;hint.textContent='문서를 한 개 이상 선택해 주세요.';return;}
        stageSelect.value=found;
        stageSelect.dispatchEvent(new Event('change'));
      };
      return check;
    });
    if(company)controls.append(choices,hint);
    section('문서 날짜');
    const noticeField=add('공문일','noticeDate','date');
    const bundleIssueField=add('합본 공문 발행일','bundleIssueDate','date');
    add('견적일','quoteDate','date');
    const reportField=add('결과보고일','reportDate','date');
    if(model.activities)reportField.append(el('small','비우면 확인한 마지막 실제 수행일을 사용합니다.'));
    const dateSection=bundleIssueField.closest('details'), bundleDateInput=bundleIssueField.querySelector('input');
    const syncNoticeDateFields=()=>{
      const isBundle=options.stage==='bundle';
      const picked=pickedDocuments(options.stage);
      for(const check of checks)check.checked=picked.includes(check.value);
      hint.textContent=isBundle?'새 발행일과 완료 문구를 사용하는 합본입니다. 기존 공문 재송부는 3차를 선택하세요.':
        options.stage==='resend'?'기존 공문일과 예정 일정을 유지합니다. 직인 등 발송 원본은 아래에서 합치고 공단 증빙은 별도로 첨부하세요.':
        picked.includes('report')?'실제 수행일과 내용을 확인해 주세요. 결과보고일은 문서 날짜에서 바꿀 수 있습니다.':
        picked.length===1?'선택한 서류 한 장을 PDF로 내려받습니다.':'선택한 서류를 공문, 견적서 순서로 PDF 한 개에 담습니다.';
      noticeField.style.display=isBundle?'none':'';
      bundleIssueField.style.display=isBundle?'':'none';
      bundleDateInput.required=isBundle;
    };
    stageSelect.addEventListener('change',syncNoticeDateFields);
    syncNoticeDateFields();
    section('수행 내용과 품목');
    if(!model.activities)add('수행 내용 (줄마다 한 항목)','work','textarea');
    add('견적 품목','item','text');add('결과보고서 용역명','name','text');
    section('교육·홍보·사진');
    if(split){
      add('선택한 활동의 안전관리 조치 (미입력 시 생략)','safetySummary','textarea');
    }else if(model.activities){
      group.append(el('p','아래 내용은 결과보고용입니다. 계획 순서대로 실제 일자와 내용을 확인해 주세요. 확정 후 이 창에서 변경한 값은 이번 출력에만 적용됩니다.'));
      options.completedActivities.forEach((row,i)=>{
        for(const [key,label] of [['place','장소'],['title','활동명'],['detail','수행 내용']]){
          group.append(field('실제 '+label+' '+(i+1),row[key],key==='detail'?'textarea':'text',v=>{
            row[key]=v.trim();options.confirmedActual='';syncActualConfirmation();invalidate();
          }));
        }
      });
      add('실제 안전관리 조치 (미입력 시 생략)','safetySummary','textarea');
    }else add('안전교육','mode','select',[['outdoor','현장 안전교육'],['indoor_hq','본사 실내 안전교육'],['indoor_video','영상 안전교육']]);
    add('홍보 게시','promotion','select',[['none','기재 생략'],['planned','게시 예정'],['posted','게시 완료']]);
    const actualBox=el('div',undefined,'mcd-actual-dates');
    group.append(actualBox);
    const actualSection=actualBox.closest('details');
    const dates=options.actual.split(',').map(date=>date.trim());
    while(dates.length<(model.activities?.length || 1))dates.push('');
    const selected=new Set();
    function syncSelection(){
      options.parts=dates.flatMap((date,i)=>selected.has(i)?[{position:i+1,date}]:[]);
      options.actual=options.parts.map(p=>p.date).join(', ');
      options.completedActivities=options.parts.map(p=>activities[p.position-1]);
    }
    function drawReports(){
      actualBox.classList.add('mcd-reports');
      actualBox.append(el('p','이번에 보낼 활동만 선택하세요. 예정일이 바뀌었다면 실제 수행일을 먼저 수정하세요.'));
      activities.forEach((activity,i)=>{
        const card=el('section'),n=i+1,prior=sent.find(p=>p.position===n);
        actualBox.append(card);
        if(prior){
          card.append(el('strong',prior.date+' · '+activity.title+' · 발송 완료'));
          return;
        }
        const label=el('label',undefined,'mcd-check'),check=el('input'),status=el('small');
        check.type='checkbox';check.setAttribute('aria-label','활동 '+n+' 선택');
        label.append(check,activity.title+' · '+activity.place);
        const fields=el('div',undefined,'mcd-grid');
        function show(){
          status.textContent=check.disabled?(dates[i]>today?'수행 예정':'수행일 확인'):check.checked?'이번 보고에 포함':'미선택';
          fields.hidden=!check.checked;
          fields.style.display=fields.hidden?'none':'';
          if(check.checked)selected.add(i);else selected.delete(i);
          syncSelection();
        }
        function update(){
          check.disabled=!dates[i] || dates[i]>today;
          check.checked=!check.disabled;
          show();
        }
        function changed(){
          options.confirmedActual='';invalidate();syncActualConfirmation();
        }
        const date=field('실제 수행일 '+n,dates[i],'date',value=>{
          if(value===dates[i])return;
          dates[i]=value;update();changed();
        });
        check.onchange=()=>{show();changed();};
        for(const [key,title] of [['place','장소'],['title','활동명'],['detail','수행 내용']]){
          fields.append(field('실제 '+title+' '+n,activity[key],key==='detail'?'textarea':'text',v=>{
            activity[key]=v.trim();changed();
          }));
        }
        card.append(label,status,date,fields);update();
      });
      actualBox.append(confirmation);
    }
    function changeDates(){
      options.actual=dates.join(', ');
      options.confirmedActual='';
      invalidate();
      syncActualConfirmation();
    }
    function drawActualDates(){
      actualBox.replaceChildren();
      dates.forEach((date,i)=>{
        const row=el('div',undefined,'mcd-actual-row');
        row.append(field('실제 수행일 '+(i+1),date,'date',value=>{
          if(dates[i]===value)return;
          dates[i]=value;
          changeDates();
        }));
        if(dates.length>(model.activities?.length || 1)){
          const remove=button('삭제',()=>{
            dates.splice(i,1);changeDates();drawActualDates();
            actualBox.querySelectorAll('input[type=date]')[Math.min(i,dates.length-1)].focus();
          });
          remove.setAttribute('aria-label','실제 수행일 '+(i+1)+' 삭제');
          row.append(remove);
        }
        actualBox.append(row);
      });
      if(!model.activities && dates.length<4)actualBox.append(button('+ 실제 수행일 추가',()=>{
        dates.push('');changeDates();drawActualDates();
        actualBox.querySelectorAll('input[type=date]')[dates.length-1].focus();
      }));
      actualBox.append(confirmation);
    }
    const confirmation=el('label',undefined,'mcd-check'), actualConfirm=el('input');
    actualConfirm.type='checkbox';
    confirmation.append(actualConfirm,model.activities?'수행일과 활동별 실제 내용을 확인했습니다':'입력한 날짜가 실제 수행일임을 확인');
    if(split)drawReports();else drawActualDates();
    // Older values may include dates copied from an earlier month. Keep them visible,
    // but require confirmation again after each edit.
    const actualIsConfirmed=()=>Boolean(options.actual.trim())&&options.confirmedActual===options.actual;
    let applyInitialConfirmation=split;
    const syncActualConfirmation=(focus=false)=>{
      if(split){
        const valid=options.parts.length>0 && options.parts.every(({date},i)=>date<=today && (!i || date>options.parts[i-1].date));
        if(valid && applyInitialConfirmation){
          options.confirmedActual=options.actual;
          applyInitialConfirmation=false;
        }
        actualConfirm.disabled=!valid;
        actualConfirm.checked=valid && actualIsConfirmed();
        if(!valid)feedback.textContent=options.parts.length?'선택한 수행일을 중복 없이 날짜순으로 확인하세요.':'오늘까지 수행한 활동을 한 건 이상 선택하세요.';
        return valid;
      }
      const index=dates.findIndex((d,i)=>!d || (i>0 && d<=dates[i-1]));
      actualConfirm.disabled=index>=0;
      actualConfirm.checked=index<0 && actualIsConfirmed();
      if(index<0 || (dates.length===1 && !dates[0]))return true;
      feedback.textContent=dates[index]?'실제 수행일을 중복 없이 날짜순으로 선택해 주세요.'
        :model.activities?'활동별 실제 수행일을 선택해 주세요.':'빈 수행일을 선택하거나 삭제해 주세요.';
      if(focus){
        actualSection.open=true;
        actualBox.querySelectorAll('input[type=date]')[index].focus();
      }
      return false;
    };
    actualConfirm.onchange=()=>{options.confirmedActual=actualConfirm.checked?options.actual:'';invalidate();};
    syncActualConfirmation();
    const photoGroup=split?el('div',undefined,'mcd-photos'):group;
    if(split){
      group.classList.add('mcd-report-options');
      photoGroup.setAttribute('role','group');
      photoGroup.setAttribute('aria-label','증빙사진');
      group.append(photoGroup);
    }
    for(const [key,label] of photoChoices){
      const wrap=el('label',undefined,'mcd-check'),cb=el('input');cb.type='checkbox';cb.checked=options.photos.includes(key);
      cb.onchange=()=>{options.photos=options.photos.filter(x=>x!==key);if(cb.checked)options.photos.push(key);invalidate();};wrap.append(cb,label);photoGroup.append(wrap);
    }
    controls.className='mcd-output-sections';
    const preview=button('미리보기',async()=>{
      invalidate();const request=sequence;
      if(!['notice','advance','quote'].includes(options.stage) && !syncActualConfirmation(true))return;
      feedback.textContent='미리보기를 준비하고 있습니다.';
      try{
        const assets=await window.MonthlyClientDocumentDocx.loadAssets('monthly-stages-1');
        const outputModel=split?{...model,activities:options.completedActivities,perfDate:options.parts[0].date,perfDates:options.parts.map(p=>p.date)}:model;
        const blob=await makeStage(outputModel,company,options,assets);
        const name=String(model.year).slice(2)+'년 '+model.month+'월 '+selectionTitle(options.stage)+'_'+company.key+(split?'_'+options.parts.map(p=>p.date).join('_'):'');
        const {previewWord}=await import('./monthly-client-document-preview.mjs');
        const bytes=await blob.arrayBuffer();
        if(!available()||request!==sequence)return;
        await previewWord(frame,bytes,name);
        if(!available()||request!==sequence)return;
        frame.hidden=false;
        if(Array.from(frame.contentDocument.querySelectorAll('.sheet')).some(page=>page.offsetHeight>1124)){
          feedback.textContent='A4 한 쪽을 초과한 문서가 있습니다. 활동 문구와 줄바꿈을 확인해 주세요.';
          return;
        }
        draft?.refresh();
        pair={blob,name};word.disabled=print.disabled=pdf.disabled=record?.status!=='confirmed';
        feedback.textContent=word.disabled?'저장한 월을 확정하면 PDF·Word 다운로드와 인쇄를 사용할 수 있습니다.':split?'직인 PDF를 받은 뒤 메일을 직접 보내고 발송 완료를 눌러 주세요.':'';
      }catch(error){
        if(!available()||request!==sequence)return;
        feedback.textContent=friendlyError(error);
        if(['INVALID_BUNDLE_ISSUE_DATE','BUNDLE_ISSUE_BEFORE_PERFORMANCE'].includes(error.message)){
          dateSection.open=true;bundleDateInput.focus();
        }else if(['REQUIRED_ACTUAL_PERFORMANCE_DATES','UNCONFIRMED_ACTUAL_PERFORMANCE_DATES'].includes(error.message)){
          actualSection.open=true;
          (error.message==='UNCONFIRMED_ACTUAL_PERFORMANCE_DATES'?actualConfirm:actualBox.querySelector('input')).focus();
        }
      }
    },true);
    if (record?.status!=='confirmed') actions.append(button(company?'이 회사 출력 설정 저장':'전체 회사에 적용',async()=>{
      if (!available() || busy || !syncActualConfirmation(true)) return;
      const companies=structuredClone(output.companies || {});
      if(company){
        const individual={...saved};
        for(const key of Object.keys(options))if(JSON.stringify(options[key])!==JSON.stringify(original[key]))individual[key]=options[key];
        companies[company.id]=individual;
      } else {
        for(const key of Object.keys(options))if(JSON.stringify(options[key])!==JSON.stringify(original[key])){
          shared[key]=options[key];for(const individual of Object.values(companies))delete individual[key];
        }
      }
      state.common.documentOutput={month:sourceMonth,shared,companies};
      dialog.close();
      await saveMonth();
    }));
    let requiredWork;
    if(step){
      const settings=el('details');
      settings.append(el('summary','세부 조정'));
      stageField.remove();choices.remove();hint.remove();
      if(step===1 && !model.activities && !options.work.trim()){
        const work=controls.querySelector('textarea[aria-label="수행 내용 (줄마다 한 항목)"]');
        requiredWork=work.closest('label');
        requiredWork.remove();
      }
      if(step===2){
        actualSection.remove();
        actualSection.querySelector('summary').textContent='실제 수행일과 내용 확인';
        actualSection.open=true;
        group.prepend(actualBox);
        if(!model.activities){
          const work=controls.querySelector('textarea[aria-label="수행 내용 (줄마다 한 항목)"]');
          if(work)actualBox.after(work.closest('label'));
        }
      }
      settings.append(...controls.children);
      if(requiredWork)controls.append(requiredWork);
      if(step===2)controls.append(actualSection);
      controls.append(settings);
      pdf.textContent='직인 PDF 받기';
      print.hidden=true;
    }
    if(draft)controls.append(draft);
    if(company){
      actions.append(preview,pdf,word,print);
      if(done)actions.append(done.save);
    }
    actions.append(button('닫기',()=>dialog.close()));
    form.append(el('h3',company?company.name+(step?' · '+step+'차 '+rounds[step]:' 발송 서류'):'서류 공통 설정'),controls,actions,feedback,frame);
    if(split){
      actions.classList.add('mcd-report-actions');
      actions.prepend(feedback);
      if(done)done.save.classList.add('mcd-record');
    }
    if(company && record?.status==='confirmed'){
      actions.after(el('p','PDF 다운로드 시 각 서류에 직인이 자동으로 들어갑니다. 미리보기·Word·인쇄에는 직인이 없습니다.','help'));
      if(!step)form.append(sentPdfPanel(company,sourceMonth,available));
    }
    dialog.append(form);root.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
    if(step===1 && !model.activities && !options.work.trim()){
      feedback.textContent='수행 내용을 입력하고 미리보기를 눌러 주세요.';
      form.querySelector('textarea').focus();
      return;
    }
    if(step===2){if(!syncActualConfirmation())return;feedback.textContent='실제 수행일과 내용을 확인하고 미리보기를 눌러 주세요.';return;}
    if(selectedDocument)preview.click();
    else if(company)feedback.textContent='미리보기를 누르면 확정된 월의 PDF·Word 다운로드와 인쇄를 사용할 수 있습니다.';
  }

  function emailFor(company, calculation) {
    return window.MonthlyClientDocumentEmail.dispatch({monthly:state.common,company,calculation,
      options:outputOptions(state.common,company,activeMonthKey),documents:selections.advance});
  }
  function showEmail(company) {
    if (!currentCapability() || record?.status !== 'confirmed' || fingerprint() !== savedFingerprint) {
      report('저장 후 확정된 월에서 메일 초안을 열 수 있습니다.', true); return;
    }
    let calculation;
    try { calculation = window.MonthlyClientDocumentCore.calculate(state.common, company); }
    catch (error) { report(friendlyError(error), true); return; }
    if (calculation.warnings.length) { report(calculation.warnings.join(' '), true); return; }
    const generated = emailFor(company, calculation);
    const draftKey = `${company.id}:${calculation.yearMonth}`;
    if (emailState) emailDrafts.set(`${emailState.companyId}:${emailState.yearMonth}`, emailState);
    emailState = emailDrafts.get(draftKey) || null;
      if (emailState?.dirty && emailState.sourceFingerprint !== fingerprint()) {
        emailState.stale = true;
        report('문서 데이터가 변경되었습니다. 수동 편집 초안은 보존했습니다.', true);
        return showEmailDialog(company, generated, calculation);
    }
    showEmailDialog(company, generated, calculation);
  }
  function showEmailDialog(company, generated, calculation) {
    let dialog = emailState?.companyId === company.id ? emailState.dialog : null;
    const existingState = emailState?.companyId === company.id ? emailState : null;
    if (!dialog) {
      dialog = el('dialog', undefined, 'mcd-email-dialog app-authoring-dialog'); dialog.setAttribute('aria-labelledby', 'mcd-email-title');
      const form = el('form', undefined, 'app-authoring'); form.method = 'dialog';
      form.append(el('h2', `${company.key} 1차 메일 초안`, '',));
      form.firstChild.id = 'mcd-email-title';
      const stale = el('p', '문서 데이터가 변경되었습니다. 새 자동초안을 적용할 수 있습니다.', 'mcd-warning'); stale.dataset.mcdEmailStale = '1'; stale.hidden = true; form.append(stale);
      const subjectLabel = el('label', undefined, 'mcd-field'); subjectLabel.append(el('span', '제목'));
      const subject = el('input'); subject.type = 'text'; subject.dataset.emailSubject = '1'; subjectLabel.append(subject); form.append(subjectLabel);
      const bodyLabel = el('label', undefined, 'mcd-field'); bodyLabel.append(el('span', '본문'));
      const body = el('textarea'); body.rows = 18; body.dataset.emailBody = '1'; bodyLabel.append(body); form.append(bodyLabel);
      const attachments = el('ul'); attachments.dataset.emailAttachments = '1'; form.append(el('h3', '첨부 예정 목록'), attachments);
      const actions = el('div', undefined, 'mcd-actions');
      const status=el('p');status.setAttribute('role','status');form.append(status);
      actions.append(button('새 자동초안 적용', () => applyNewEmailDraft(company, calculation), false),
        button('제목 복사', () => copyText(subject,status), false), button('본문 복사', () => copyText(body,status), false),
        button('닫기', () => dialog.close(), false)); form.append(actions); dialog.append(form); document.body.append(dialog);
      emailState = { companyId: company.id, yearMonth: calculation.yearMonth, dialog, dirty: false, stale: false, sourceFingerprint: fingerprint() };
      emailDrafts.set(`${company.id}:${calculation.yearMonth}`, emailState);
      subject.addEventListener('input', () => { emailState.dirty = true; emailState.subject = subject.value; });
      body.addEventListener('input', () => { emailState.dirty = true; emailState.body = body.value; });
    }
    emailState.companyId = company.id;
    emailState.yearMonth = calculation.yearMonth;
    emailDrafts.set(`${company.id}:${calculation.yearMonth}`, emailState);
    const subject = dialog.querySelector('[data-email-subject]'), body = dialog.querySelector('[data-email-body]');
    const dirtyDataChanged = Boolean(existingState?.dirty && existingState.sourceFingerprint !== fingerprint());
    if (!existingState?.dirty) {
      subject.value = generated.subject; body.value = generated.body;
      emailState.subject = generated.subject; emailState.body = generated.body; emailState.sourceFingerprint = fingerprint();
      dialog.querySelector('[data-email-attachments]').replaceChildren(...generated.attachments.map(item => el('li', item)));
      emailState.stale = false;
    }
    if (dirtyDataChanged || emailState.stale) {
      emailState.stale = true; dialog.querySelector('[data-mcd-email-stale]').hidden = false;
    } else dialog.querySelector('[data-mcd-email-stale]').hidden = true;
    dialog.showModal();
  }
  function applyNewEmailDraft(company, calculation) {
    const currentCalculation = window.MonthlyClientDocumentCore.calculate(state.common, company);
    const generated = emailFor(company, currentCalculation), dialog = emailState.dialog;
    dialog.querySelector('[data-email-subject]').value = generated.subject;
    dialog.querySelector('[data-email-body]').value = generated.body;
    dialog.querySelector('[data-email-attachments]').replaceChildren(...generated.attachments.map(item => el('li', item)));
    emailState.subject = generated.subject; emailState.body = generated.body; emailState.dirty = false;
    emailState.stale = false; emailState.sourceFingerprint = fingerprint(); dialog.querySelector('[data-mcd-email-stale]').hidden = true;
  }
  async function copyText(input,status) {
    if(!currentCapability() || !input.isConnected)return;
    try { await navigator.clipboard.writeText(input.value); status.textContent='클립보드에 복사했습니다.'; }
    catch { input.focus();input.select();status.textContent='선택된 내용을 직접 복사해 주세요.'; }
  }

  let selectedTab = 'common', monthSource = '';
  function editor(title, build, apply) {
    const trigger=document.activeElement;
    const dialog = el('dialog', undefined, 'mcd-email-dialog app-authoring-dialog');
    dialog.setAttribute('aria-label', title);
    const form = el('form', undefined, 'app-authoring');
    const grid = el('div', undefined, 'mcd-grid');
    build(grid);
    const actions = el('div', undefined, 'mcd-actions');
    actions.append(button('취소', () => dialog.close()));
    const submit = el('button', '적용', 'button primary'); submit.type = 'submit'; actions.append(submit);
    form.append(el('h3', title), grid, actions);
    form.onsubmit = event => {
      event.preventDefault();
      if (!currentCapability() || busy) return;
      dialog.close(); apply();
        if(!trigger.isConnected)root?.querySelector('[data-mcd-save]:enabled')?.focus({preventScroll:true});
    };
    dialog.append(form); root.append(dialog);
    dialog.addEventListener('close', () => dialog.remove(), {once:true}); dialog.showModal();
  }
  function editFields(title, target, definitions, after) {
    const draft = structuredClone(target);
    editor(title, grid => {
      for (const [label,key,type='text',opts={}] of definitions) {
        grid.append(field(label,draft[key],type,value => {
          draft[key] = type==='number' && value!=='' ? Number(value) : value;
        },opts));
      }
    }, () => { Object.assign(target,draft); after(); });
  }
  const contractFields = [
    ['수신 회사명','name','text',{required:true}], ['지분율(%)','share','number',{min:0,max:100,step:'any',required:true}],
    ['계약 상한(명)','cap','number',{min:0,required:true}], ['적용 인원(자동 계산 시 비워 두세요)','override','number',{min:0}],
    ['지급기한(일)','pay','number',{min:1,required:true}], ['문서 순번','seq','number',{min:1,max:99,required:true}]
  ];
  function editWork() {
    const draft = structuredClone(state.common);
    const dates = [...(draft.perfDates || [draft.perfDate])];
    editor('수행 내용 수정', grid => {
      grid.append(field('문서 작성일',draft.docDate,'date',v=>draft.docDate=v),
        field('수행 장소',draft.place,'text',v=>draft.place=v));
      const dateBox=el('div',undefined,'mcd-service-dates');grid.append(dateBox);
      function drawDates() {
        dateBox.replaceChildren();
        dates.forEach((date,i)=>{
          const row=el('div',undefined,'mcd-actions');
          row.append(field('수행일 '+(i+1),date,'date',v=>dates[i]=v));
          if(dates.length>1)row.append(button('삭제',()=>{dates.splice(i,1);drawDates();}));
          dateBox.append(row);
        });
        if(performanceReady && dates.length<4) dateBox.append(button('+ 수행일 추가',()=>{dates.push('');drawDates();}));
      }
      drawDates();
      if(performanceReady)grid.append(field('수행 내용',draft.workDescription,'textarea',v=>draft.workDescription=v));
      grid.append(field('안전교육 방식',draft.educationMode || (draft.safety==='outdoor'?'outdoor':'indoor_video'),'select',v=>{draft.educationMode=v;draft.safety=v==='outdoor'?'outdoor':'indoor';},{choices:[['outdoor','현장 안전교육'],['indoor_hq','본사 실내 안전교육'],['indoor_video','영상 안전교육']]}),
        field('공문 공통 문구',draft.note,'textarea',v=>draft.note=v));
    },()=>{
      draft.perfDate=dates[0]; if(performanceReady)draft.perfDates=dates;
      const output=draft.documentOutput;
      if(output) {
        for(const settings of [output.shared,...Object.values(output.companies||{})].filter(Boolean)) {
          if(draft.workDescription!==state.common.workDescription)delete settings.work;
          if(draft.educationMode!==state.common.educationMode || draft.safety!==state.common.safety)delete settings.mode;
          if(draft.docDate!==state.common.docDate)for(const k of ['noticeDate','quoteDate','reportDate'])delete settings[k];
        }
      }
      state.common=draft;render();
    });
  }
  function editPrograms() {
    const extras=structuredClone(state.common.extras);
    editor('추가 프로그램',grid=>{
      function draw(){
        grid.replaceChildren();
        extras.forEach((extra,i)=>grid.append(field('프로그램 이름',extra.name,'text',v=>extra.name=v),
          field('설명',extra.description,'text',v=>extra.description=v),button('삭제',()=>{extras.splice(i,1);draw();})));
        grid.append(button('프로그램 추가',()=>{extras.push({name:'',description:''});draw();}));
      }
      draw();
    },()=>{state.common.extras=extras;render();});
  }
  function render() {
    if (!currentCapability() || !root?.isConnected || !state?.common) return;
    updateEmailStaleness();
    const previous=document.activeElement;
    const restoreTab=previous.closest('.mcd-tabs');
    const restoreCheckbox=previous.matches('[data-mcd-scope="snapshot"]') && !previous.closest('dialog');
    root.replaceChildren();
    const common=state.common,locked=!editableInput();
    const scope=activeMonthKey+' · 대상 '+state.companies.filter(c=>c.enabled).length+'개사';
    const top=el('section',undefined,'mcd-panel');
    const heading=el('div',undefined,'mcd-month');
    top.append(heading);
    const picker=el('input');picker.type='month';picker.value=activeMonthKey;picker.disabled=busy;picker.setAttribute('aria-label','기준 월');
    picker.onchange=async()=>{
      const next=picker.value;picker.value=activeMonthKey;
      if(!next || next===activeMonthKey || busy)return;
      const change=()=>loadMonth(...next.split('-').map(Number)).catch(e=>report(friendlyError(e),true));
      if(fingerprint()!==savedFingerprint) editor('저장하지 않고 월을 변경할까요?',g=>g.append(el('p','현재 월의 변경사항이 사라집니다.')),change);
      else await change();
    };
    heading.append(picker,el('span',record?(locked?'확정':'작성 중'):monthSource,'mcd-status-line'));
    const added=addedCompanies();
    if(added.length){
      const notice=el('p','저장 안 됨 · 이 달부터 참여하는 회사('+added.map(c=>c.key).join(', ')+')의 기본값을 추가했습니다. 회사 정보를 확인하고 저장한 뒤 확정해 주세요.','mcd-warning');
      notice.dataset.mcdAdded='1';notice.setAttribute('role','status');top.append(notice);
    }
    const tabs=el('nav',undefined,'mcd-tabs');tabs.setAttribute('aria-label','입력 구분');
    for(const [key,label] of [['common','공통 입력'],...state.companies.map(c=>[c.id,c.key])]){
      const tab=button(label,()=>{selectedTab=key;render();});tab.setAttribute('aria-pressed',String(selectedTab===key));tabs.append(tab);
    }
    top.append(tabs);
    if(selectedTab==='common')top.append(dispatchBoard(locked));
    root.append(top);
    const panel=el('section',undefined,'mcd-panel app-authoring');root.append(panel);
    const actions=el('div',undefined,'mcd-actions');
    const edit=(label,fn)=>{const b=button(label,fn);b.disabled=locked||busy;actions.append(b);};
    if(selectedTab==='common'){
      if(performanceReady)edit(common.activities?'활동 계획 수정':'날짜별 활동 등록',editActivities);
      if(common.activities){
        panel.append(el('h3','월간 활동 계획'),el('p','공문 시행일 '+common.docDate));
        for(const row of common.activities)panel.append(el('p',row.date+' · '+row.place+' · '+row.title));
      }else panel.append(el('h3','전체 회사 공통 입력'),el('p',[common.place||'장소 미입력',...(common.perfDates||[common.perfDate]).filter(Boolean)].join(' · ')));
      if(!common.activities)edit('수행 내용 수정',editWork);
      if(performanceReady && !common.activities)edit('11월 발송 공문 기준 적용',()=>{
        const baseline=novemberForm(common.year,common.month);
        const site=common.place?.trim().replace(/\s+일원$/u,'');
        const work=site ? baseline.workDescription.replace('팔용어울림운동장',()=>site)
          : '지역사회 환경정비 — 폐기물 수거 및 환경 정비';
        editor('11월 발송 공문 기준 적용',grid=>{
          grid.append(el('p','공통 수행 문구만 변경합니다. 날짜·장소·안전교육·계산 기준·추가 프로그램·회사별 문구와 출력 설정은 유지됩니다. 별도 출력 문구가 입력된 서류는 해당 문구가 우선합니다.'),
            el('p','현재: '+([common.noticeActivity,common.workDescription].filter(Boolean).join(' / ') || '미입력')),
            el('p','적용 후: '+baseline.noticeActivity+' / '+work));
        },()=>{
          if(!editableInput())return;
          Object.assign(common,{noticeActivity:baseline.noticeActivity,workDescription:work,noticeTextRevision:baseline.noticeTextRevision});
          render();
        });
      });
      edit('서류 공통 설정',()=>openCompanyOutput(null));
      edit('계산 기준 수정',()=>editFields('계산 기준 수정',common,[
        ['중증 근로자(명)','severe'],['경증 여성(명)','mildF'],['경증 남성(명)','mildM'],['부담기초액(원)','base'],['지원비율(%)','rate']
      ].map(([l,k])=>[l,k,'number',{min:0,required:true,...(k==='rate'?{max:100,step:'any'}:{})}]),render));
      if(!common.activities)edit('추가 프로그램',editPrograms);
    } else {
      const company=state.companies.find(c=>c.id===selectedTab);
      panel.append(el('h3',company.name),el('p',`지분율 ${company.share}% · 계약 상한 ${company.cap}명 · 지급기한 ${company.pay}일`));
      const enabled=field('이번 달 작성 대상','','checkbox',v=>{company.enabled=v;if(v)outputSelection.add(company.id);else outputSelection.delete(company.id);render();},{checked:company.enabled});
      panel.append(enabled);
      edit('이번 달 회사 정보 수정',()=>editFields('이번 달 회사 정보 수정',company,[...contractFields,['회사별 공문 문구','note','textarea']],render));
      const defaults=state.defaultsDraft.find(c=>c.id===company.id);
      actions.append(button('회사 기본값 수정',()=>editFields(company.key+' 기본값 수정',defaults,contractFields,saveDefaults)));
      const output=button('발송 서류 미리보기',()=>openCompanyOutput(company));output.disabled=!company.enabled;
      const email=button('메일 초안',()=>showEmail(company));email.disabled=!locked||!company.enabled;
      const check=field(common.activities?'이 회사를 일괄 출력에 포함':'이 회사를 여러 회사 합본에 포함','','checkbox',v=>{if(v)outputSelection.add(company.id);else outputSelection.delete(company.id);drawSummary();},{scope:'selection',checked:outputSelection.has(company.id)});
      check.querySelector('input').disabled=!company.enabled;
      const word=button(common.activities?'공문 ZIP':'회사 서류 모음 받기',()=>downloadCompanies([company]).catch(e=>report(friendlyError(e),true)));
      word.dataset.mcdDocxOne='1';word.dataset.companyId=company.id;
      const singles=el('div',undefined,'mcd-actions');
      const advance=button('공문 + 견적서 합본',()=>openCompanyOutput(company,'advance'),true);
      advance.disabled=!company.enabled;
      singles.append(advance);
      for(const [kind,title] of [['notice','공문'],['quote','견적서'],['report','용역 수행 결과보고서']]){
        const one=button(title,()=>openCompanyOutput(company,kind));one.disabled=!company.enabled;singles.append(one);
      }
      panel.append(el('h4','서류 바로 열기'),singles,check);actions.append(output,email,word);
    }
    panel.append(actions);
    const resultPanel = el('section', undefined, 'mcd-panel app-authoring'); resultPanel.append(el('h3', '계산 요약'));
    const warnings = el('div'); warnings.id='mcd-warnings'; warnings.dataset.mcdWarnings='1'; warnings.setAttribute('role','alert'); resultPanel.append(warnings);
    const summary = el('div'); summary.dataset.mcdSummary='1'; resultPanel.append(summary);
    const outputActions = el('div', undefined, 'mcd-actions');
    const save = button('저장', saveMonth, true); save.dataset.mcdSave='1';
    const confirm = button('확정', confirmMonth); confirm.dataset.mcdConfirm='1';
    const unconfirm = button('확정 해제', unconfirmMonth); unconfirm.dataset.mcdUnconfirm='1';
    const docxAll = button(common.activities?'선택 회사 공문 ZIP':'선택 회사 서류 모음', async () => { try {
      const selected = state.companies.filter(company => company.enabled && outputSelection.has(company.id));
      await downloadCompanies(selected);
    } catch(error){ report(friendlyError(error),true); } }); docxAll.dataset.mcdDocxAll='1';
    if(common.activities && locked){
      outputActions.append(button('선택 회사 공문·견적서 ZIP',async()=>{
        const selected=state.companies.filter(c=>c.enabled&&outputSelection.has(c.id));
        if(!selected.length)return report('회사를 선택하세요.',true);
        try{await downloadCompanies(selected,'advance');}catch(error){report(friendlyError(error),true);}
      }));
    }
    const effect=el('p',scope+(locked?' · 해제하면 다시 수정할 수 있습니다.':' · 저장 후 확정하면 월 입력이 잠깁니다.'),'mcd-status-line');
    effect.id='mcd-effect';
    unconfirm.setAttribute('aria-describedby',effect.id);
    outputActions.append(locked?unconfirm:confirm,docxAll);
    if(locked){confirm.hidden=true;save.hidden=true;outputActions.append(confirm,save);}
    resultPanel.append(effect,outputActions);root.append(resultPanel);
    const notice=el('p',undefined,'mcd-inline-status');
    notice.dataset.mcdStatus='1';notice.hidden=true;notice.setAttribute('role','status');statusNode=notice;
    if(!locked){
      const bar=el('div',undefined,'mcd-save-bar');
      const info=el('div');
      info.append(el('small',scope),el('strong',fingerprint()!==savedFingerprint?'저장 안 됨':record?'저장됨':'새 월'),notice);
      bar.append(info,save);
      root.append(bar);
    }else resultPanel.append(notice);
    drawSummary();
    if(restoreTab)tabs.querySelector('[aria-pressed=true]').focus({preventScroll:true});
    else if(restoreCheckbox)panel.querySelector('[data-mcd-scope="snapshot"]')?.focus({preventScroll:true});
  }

  function enablePerformanceInputs() {
    if (!Array.isArray(state.common.perfDates)) state.common.perfDates = [state.common.perfDate || ''];
    if (state.common.workDescription === undefined) state.common.workDescription = '';
  }

  async function rpc(name, args = {}) {
    if (!currentCapability()) throw new Error('FORBIDDEN');
    const request = authoritySequence;
    const result = await window.TaejangApp.rpc(name, args);
    if (request !== authoritySequence || !currentCapability()) throw new Error('MENU_AUTHORITY_CHANGED');
    return result;
  }
  async function loadData(selection = {}) {
    if (!currentCapability()) throw new Error('FORBIDDEN');
    const data = await rpc('monthly_client_documents_get');
    performanceReady = data.performanceVersion === 2;
    baseAmountByYear = { ...DEFAULT_BASE_BY_YEAR, ...(data?.baseAmountByYear && typeof data.baseAmountByYear === 'object' ? data.baseAmountByYear : {}) };
    state = { defaults: data.defaults || [], defaultsDraft: (data.defaults || []).map(item => ({ ...item })), history: data.months || [], common: null, companies: null };
    if (!state.defaults.length) throw new Error('회사 기본값을 불러오지 못했습니다.');
    const today = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Seoul',year:'numeric',month:'2-digit'}).format(new Date());
    const requestedMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(selection.month || '') && Number(selection.month.slice(0,4)) >= 2000;
    const [year, month] = (requestedMonth ? selection.month : today).split('-').map(Number);
    await loadMonth(year, month, false);
    selectedTab = state.companies.some(company => company.id === selection.companyId) ? selection.companyId : 'common';
  }
  async function loadMonth(year, month, redraw = true) {
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12 || year < 2000 || year > 9999) return report('연도와 월을 확인하세요.', true);
    const request = ++loadSequence;
    const updateScreen = redraw && root && state?.common;
    if (updateScreen) { busy=true; drawSummary(); }
    try {
      const result = await rpc('monthly_client_documents_get_month', { p_year: year, p_month: month });
      if (request !== loadSequence) return;
      let values=result?.payload || defaultsToMonth(state.defaults,year,month);
      monthSource='새 월 · 회사별 기본값 적용';
      if(!result){
        const prevMonth=month===1?12:month-1,prevYear=month===1?year-1:year;
        const previous=await rpc('monthly_client_documents_get_month',{p_year:prevYear,p_month:prevMonth});
        if(request!==loadSequence)return;
        // The first December draft uses the actual November dispatch as its source.
        const useNovemberForm=performanceReady && (!previous?.payload?.common ||
          (year===2026 && month===12 && !previous.payload.common.noticeActivity));
        if(useNovemberForm){
          Object.assign(values.common,novemberForm(year,month));
          monthSource='새 월 · 11월 발송 공문 기준';
        }
        else if(previous?.payload?.common){
          const prior=structuredClone(previous.payload.common),key=monthKey(year,month);
          const shift=date=>/^\d{4}-\d{2}-\d{2}$/.test(date||'') ? key+'-'+String(Math.min(Number(date.slice(-2)),new Date(year,month,0).getDate())).padStart(2,'0') : '';
          for(const k of ['docDate','perfDate','noticeDate','quoteDate','reportDate'])if(prior[k])prior[k]=shift(prior[k]);
          if(Array.isArray(prior.perfDates))prior.perfDates=[...new Set(prior.perfDates.map(shift))];
          if(prior.activities){
            prior.activities.forEach(row=>row.date='');
            prior.perfDates=prior.activities.map(()=>'');
            prior.perfDate=prior.docDate='';
            prior.note='';
            delete prior.documentOutput;
            prior.photoSets=[];
            prior.promotion={status:'none'};
          }
          if(Array.isArray(prior.actualPerfDates))prior.actualPerfDates=[];
          if(prior.documentOutput){
            prior.documentOutput.month=key;
            for(const settings of [prior.documentOutput.shared,...Object.values(prior.documentOutput.companies||{})].filter(Boolean)){
              for(const k of ['noticeDate','quoteDate','reportDate'])if(settings[k])settings[k]=shift(settings[k]);
              delete settings.bundleIssueDate;
              delete settings.actual;delete settings.confirmedActual;
              if(settings.name===prevMonth+'월 지역사회 환경정화(청소) 용역')delete settings.name;
            }
          }
          if(performanceReady && !prior.workDescription?.trim() && !prior.place?.trim()){
            const baseline=novemberForm(year,month);
            Object.assign(prior,baseline,{perfDates:[baseline.perfDate]});
          }
          const yearBase = year === prevYear ? undefined : configuredBaseForYear(year);
          if(yearBase !== undefined)prior.base = yearBase;
          values.common=prior;
          for(const company of values.companies)company.note=prior.activities?'':previous.payload.companies?.find(c=>c.id===company.id)?.note || '';
          monthSource=yearBase!==undefined?'새 월 · 전월 공통 기록과 새 연도 부담기초액 적용':'새 월 · 전월 공통 기록과 회사별 기본값 적용';
        }
      }
      record = result || null; revision = Number(record?.revision || 0);
      state.common = { ...commonFromDefaults(year,month), ...values.common, year, month, extras: Array.isArray(values.common.extras) ? values.common.extras : [] };
      if (performanceReady && (!record || record.status !== 'confirmed' || record.templateVersion === 'client-template-2')) enablePerformanceInputs();
      const defaults = monthDefaults(state.defaults, year, month);
      state.companies = (values.companies || []).map(company => ({ ...defaults.find(item => item.id === company.id), ...company, enabled: company.enabled ?? true }));
      expandedCompanies.clear();
      activeMonthKey = monthKey(year, month);
      savedFingerprint = fingerprint();
      // Drafts saved before a client joined show it as an unsaved addition. Confirmed months stay as saved.
      if (record?.status !== 'confirmed') state.companies.push(...window.MonthlyClientDocumentCore.missingCompanies(state.companies, defaults));
      outputSelection = new Set(state.companies.filter(company => company.enabled).map(company => company.id));
      if (!state.companies.some(company => company.id === selectedTab)) selectedTab = 'common';
      if(performanceReady && year===2026 && month===12 && record && record.status!=='confirmed'){
        restoreDecemberNotice(state.common);
      }
    } finally {
      if (updateScreen && request === loadSequence) { busy=false; render(); }
    }
  }
  async function saveMonth() {
    let message = '', isError = false;
    try {
      assertActiveMonth();
      if (state.common.perfDates !== undefined && !performanceReady) throw new Error('여러 수행일을 저장할 수 없습니다. 월을 다시 열어 주세요.');
      state.common = window.MonthlyClientDocumentCore.normalizeCommon(state.common, {requireReady:false});
      busy=true; drawSummary();
      const response = await rpc('monthly_client_documents_save', { p_year: state.common.year, p_month: state.common.month,
        p_payload: { common: state.common, companies: state.companies }, p_expected_revision: revision });
      record = response; revision = Number(response.revision); state.history = await rpc('monthly_client_documents_list');
      savedFingerprint = fingerprint(); message = '월별 서류를 저장했습니다.';
    } catch(error) { message = `저장 실패: ${friendlyError(error)}`; isError = true; }
    finally { busy=false; render(); report(message, isError); root?.querySelector('[data-mcd-save]:enabled')?.focus({preventScroll:true}); }
  }
  async function confirmMonth() {
    let message = '', isError = false;
    try {
      assertActiveMonth();
      const { warnings } = latestCalculations(); if(warnings.length) throw new Error(warnings.join(' '));
      busy=true; drawSummary(); record = await rpc('monthly_client_documents_confirm',{p_year:state.common.year,p_month:state.common.month,p_expected_revision:revision});
      revision=Number(record.revision); state.history=await rpc('monthly_client_documents_list'); savedFingerprint=fingerprint(); message='월을 확정했습니다.';
    } catch(error) { message=`확정 실패: ${friendlyError(error)}`; isError=true; }
    finally { busy=false; render(); report(message,isError); }
  }
  async function unconfirmMonth() {
    if (busy) return;
    let message = '', isError = false;
    try {
      assertActiveMonth();
      const args = dispatchArgs();
      const confirmed = window.confirm(
        `${args.p_year}년 ${args.p_month}월 서류의 확정을 해제할까요?\n` +
        '이미 발송했다면 현재 버전의 1·2·3차 발송 완료 표시와 직인 PDF 열람이 해제한 서류에서 분리됩니다.'
      );
      if (!confirmed) return;
      busy=true; drawSummary();
      const response=await rpc('monthly_client_documents_unconfirm',args);
      if (!response || response.status !== 'draft' || !Number.isInteger(Number(response.revision))) throw new Error('확정 해제 응답을 확인하지 못했습니다. 새로 불러와 상태를 확인하세요.');
      record=response; revision=Number(response.revision);
      if (performanceReady) enablePerformanceInputs();
      state.history=state.history.map(item => item.year === args.p_year && item.month === args.p_month ? {...item,status:record.status,revision} : item);
      savedFingerprint=fingerprint(); message='확정을 해제했습니다.';
    }
    catch(error){message=`확정 해제 실패: ${friendlyError(error)}`;isError=true;} finally{busy=false;}
    render();report(message,isError);
  }
  async function saveDefaults() {
    let message='',isError=false;
    try { await rpc('monthly_client_documents_save_company_defaults',{p_company_defaults:state.defaultsDraft.map(({id,key,name,share,cap,override,pay,seq})=>({id,key,name,share,cap,override,pay,seq}))}); state.defaults=await rpc('monthly_client_documents_company_defaults'); state.defaultsDraft=state.defaults.map(item=>({...item})); message='현재 회사 기본값을 저장했습니다. 다음 새 월부터 적용됩니다.'; }
    catch(error){message=`기본값 저장 실패: ${friendlyError(error)}`;isError=true;}
    render(); report(message,isError);
  }
  async function open(selection = {}) {
    if (!currentCapability()) return;
    const request = ++authoritySequence;
    const main=document.getElementById('dashboard-main'); if(!main) return;
    singleDocuments = null; equity = null;
    const workspace=el('section',undefined,'service-document-workspace');
    if (selection.equityOnly) {
      const capacity=el('div',undefined,'monthly-client-documents parent-capacity');
      root=capacity;
      workspace.append(capacity);
      main.replaceChildren(workspace);
      capacity.append(el('p','주주·지분 자료를 불러오는 중입니다.'));
      const allowed=()=>request===authoritySequence && workspace.isConnected && currentCapability();
      try {
        const [, {mountCapacity,fromMonthly},draft]=await Promise.all([
          loadData({month:activeMonthKey}), import('./parent-capacity.mjs'), rpc('monthly_client_documents_equity_get')
        ]);
        if (!Number.isSafeInteger(draft?.revision) || draft.revision<0) throw new Error('DRAFT_UNAVAILABLE');
        if (!allowed()) return;
        equity=mountCapacity(capacity,fromMonthly(state.common,state.companies,window.MonthlyClientDocumentCore.projectCompany),{
          loadReserve:()=>rpc('monthly_client_documents_equity_reserve'),
          allowed, draft, loadLatest:()=>rpc('monthly_client_documents_equity_get'),
          persist:(revision,doc)=>rpc('monthly_client_documents_equity_save',{p_expected_revision:revision,p_doc:doc})
        });
      } catch (error) {
        if (allowed()) capacity.replaceChildren(el('p',`계산 화면을 불러오지 못했습니다. ${friendlyError(error)}`,'message error'));
      }
      return;
    }
    const navigation=el('nav',undefined,'mcd-actions');
    navigation.setAttribute('aria-label','용역 서류 유형');
    const regular=el('div',undefined,'monthly-client-documents');
    const single=el('div',undefined,'monthly-client-documents');
    single.hidden=true;
    root=regular;regular.classList.add('mcd-regular');
    expandedCompanies.clear();
    let singleLoading=false;
    function showSingle(enabled){
      regular.hidden=enabled;
      single.hidden=!enabled;
      regularTab.setAttribute('aria-pressed',String(!enabled));
      singleTab.setAttribute('aria-pressed',String(enabled));
    }
    const regularTab=button('정기 용역',()=>showSingle(false));
    const singleTab=button('단건 의뢰',async()=>{
      showSingle(true);
      if(singleDocuments||singleLoading)return;
      singleLoading=true;
      single.replaceChildren(el('p','단건 의뢰를 불러오는 중입니다.','message'));
      try{
        const {mountSingleServiceDocuments}=await import('./erp-single-service-documents.mjs');
        if(request!==authoritySequence||!workspace.isConnected||!currentCapability())return;
        singleDocuments=mountSingleServiceDocuments(single,rpc);
      }catch{
        single.replaceChildren(el('p','단건 의뢰를 열지 못했습니다. 다시 눌러 주세요.','message error'));
      }finally{singleLoading=false;}
    });
    navigation.append(regularTab,singleTab);
    showSingle(false);
    workspace.append(navigation,regular,single);
    main.replaceChildren(workspace);
    statusNode=el('p','정보를 불러오는 중입니다.','mcd-inline-status'); root.append(statusNode);
    try { await loadData(selection); if (request === authoritySequence) render(); }
    catch(error){ if (request === authoritySequence) report(`화면을 불러오지 못했습니다. ${friendlyError(error)}`,true); }
  }
  document.addEventListener('taejang-menu-authority-changed', () => {
    if (window.TaejangMenuAuthority?.allowed(CAPABILITY, true) !== false) return;
    ++authoritySequence; ++loadSequence;
    for (const draft of new Set([...emailDrafts.values(), emailState])) {
      if (draft?.dialog?.open) draft.dialog.close();
      draft?.dialog?.remove();
    }
    emailDrafts.clear(); emailState = null; state = null; record = null;
    revision = 0; savedFingerprint = ''; activeMonthKey = ''; selectedTab='common';
    outputSelection.clear(); busy = false; performanceReady = false;
    if (root?.isConnected) root.parentElement.replaceChildren(el('p', '용역 서류 권한이 회수되었거나 확인되지 않습니다.', 'message'));
    singleDocuments = null;
    equity = null; root = null; statusNode = null;
  });
  document.addEventListener('taejang-monthly-client-documents-open', open);
  window.MonthlyClientDocuments = Object.freeze({ open, equityDirty:()=>Boolean(equity?.hasUnsavedChanges()), hasUnsavedChanges:()=>Boolean(singleDocuments?.hasUnsavedChanges() || (state?.common && root?.isConnected && fingerprint()!==savedFingerprint)) });
})();

