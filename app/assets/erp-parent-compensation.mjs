const roles = { referral:'소개', support:'공동영업 지원', sales:'성사', management:'관리', renewal:'갱신' };
const groups = { external:'외부', internal:'내부' };
const purposes = { new:'신규 유치', expansion:'증원', renewal:'갱신' };
const statuses = { draft:'초안', approved:'승인', cancelled:'취소' };
const cycles = { monthly:'매월', lump:'기간 일괄' };
const money = value => Number(value).toLocaleString('ko-KR') + '원';
const month = day => day?.slice(0, 7) || '';
const earliest = dates => dates.filter(Boolean).sort()[0] || '미정';

export function companyTotals(lines, payouts) {
  const sales = new Map();
  const totals = { expected:0, pending:0, recovering:0, paid:0, available:0, overpaid:0 };
  const unpaid = payouts.filter(p => p.outcome == null);
  for (const payout of unpaid) {
    if (payout.direction === 'recover') totals.recovering += Number(payout.amount);
    if (payout.direction === 'pay') totals.pending += Number(payout.amount);
  }
  for (const line of lines) {
    sales.set(line.sale_id, Number(line.basis_amount));
    totals.expected += Number(line.amount);
    for (const key of ['paid','available','overpaid']) totals[key] += Number(line[key]);
  }
  return { ...totals, basis:[...sales.values()].reduce((a,b) => a+b, 0),
    due:earliest([...lines.filter(l => !l.blocked && l.available > 0).map(l => l.due_on),
      ...unpaid.filter(p => p.direction === 'pay').map(p => p.due_on)]) };
}

// This example never receives a company, draft, form controls or an RPC client.
function illustration(el) {
  const monthly = 2 * 906500;
  const reward = monthly * 0.05;
  return el('details', { class:'pcomp-example' },
    el('summary', { text:'시뮬레이션 · 가안 전용' }),
    el('p', { text:'2명 × 906,500원 = 월 ' + money(monthly) + ' 전액 수금 가정 · 5% 적용 시 월 ' + money(reward) }),
    el('dl', { class:'ppl-facts' }, ...[['소개 6개월',6],['공동영업·성사 12개월',12],['갱신 3개월',3]].flatMap(([text,n]) =>
      [el('dt',{ text }),el('dd',{ text:money(reward*n) })])),
    el('p', { text:'갱신은 3개월 수금 후 1회 지급을 검토합니다. 위 금액은 상한 적용 전입니다. 첫해 공헌이익을 보수적으로 추정한 금액의 25% 상한과 익월 15일 정산은 가안이며 실제 약정에 자동 적용되지 않습니다.' }));
}

export function mountCompensation(body, initial, { el, button, field:wrapField, rpc, companies, canWrite, companyGroup, linkParty, update }) {
  if (!document.querySelector('link[data-parent-compensation]')) {
    document.head.append(el('link', { rel:'stylesheet', href:'/app/assets/erp-parent-compensation.css', 'data-parent-compensation':true }));
  }
  function field(label,control,wide) {
    control.setAttribute('aria-label',label);
    return wrapField(label,control,wide);
  }
  const note = text => el('p', { class:'ppl-hint', text });
  const actions = (...nodes) => el('div', { class:'ppl-actions' }, ...nodes);
  const facts = pairs => el('dl', { class:'ppl-facts' }, ...pairs.flatMap(([text,value]) =>
    [el('dt',{ text }), el('dd',{ text:value || '미정' })]));
  const heading = text => el('h4',{ text });
  const error = el('p',{ class:'ppl-error', role:'alert' });
  const report = text => { error.textContent = text; error.scrollIntoView({ block:'nearest' }); };
  function show(...nodes) {
    update(false);
    error.textContent = '';
    body.replaceChildren(...nodes.filter(Boolean), error);
    body.closest('dialog').scrollTop = 0;
  }

  function finder() {
    const list = el('div',{ class:'pcomp-list' });
    const search = el('input',{ type:'search', autocomplete:'off', oninput:draw });
    function draw() {
      const query = search.value.trim().toLowerCase();
      const matches = companies.filter(c => c.name.toLowerCase().includes(query));
      list.replaceChildren(note('검색 결과 ' + matches.length + '곳'), ...matches.map(c =>
        button(c.name + (companyGroup(c) === null ? ' · 기존 모회사' : ''), () => load(c))));
    }
    show(field('약정 찾기 · 기존 모회사 포함', search), list, illustration(el));
    draw();
    search.focus();
  }

  async function load(item, message = '') {
    const loading = el('p',{ role:'status', text:'약정을 불러오는 중…' });
    show(loading);
    try {
      const data = await rpc('erp_sales_parent_compensation', { p_prospect_id:item.id });
      if (!loading.isConnected) return;
      const company = data.companies.find(c => c.id === item.id);
      if (!company) throw new Error();
      companyView(company, data, message);
    } catch {
      if (loading.isConnected) show(note(message + ' 약정을 조회하지 못했습니다. 접근 권한과 연결 상태를 확인하세요.'),
        actions(button('다시 시도', () => load(item)),button('약정 찾기', finder)));
    }
  }

  function companyView(company, data, message) {
    const agreements = data.agreements.filter(a => a.prospect_id === company.id).sort((a,b) => b.version-a.version);
    const latest = [...new Set(agreements.map(a => a.group_id))].map(id => agreements.find(a => a.group_id === id));
    const lines = data.lines.filter(l => agreements.some(a => a.id === l.agreement_id));
    const totals = companyTotals(lines, data.payouts.filter(p => agreements.some(a => a.id === p.agreement_id)));
    const prospect = companies.find(item => item.id === company.id);
    function metrics(pairs) {
      return el('dl',{ class:'pcomp-totals', 'aria-label':'회사별 보상 및 일정' },...pairs.map(([label,value]) =>
        el('div',{},el('dt',{ text:label }),el('dd',{ text:value }))));
    }
    const contracts = data.contracts.filter(c => company.party_id && c.party_id === company.party_id);
    const agentName = id => data.agents.find(a => a.id === id)?.name || '영업자 정보 없음';
    const title = () => heading(company.name + ' · ' + (company.party_name ? '법인 ' + company.party_name : '법인 미연결'));
    const canConfirm = canWrite && window.TaejangApp.can?.('erp_sales.confirm');
    const checks = [[company.contract_ready,'계약'],[company.payment_ready,'입금'],[company.register_ready,'명부']];
    const missing = checks.filter(([ok]) => !ok).map(([,label]) => label);
    const terms = a => groups[a.group_type] + ' · ' + purposes[a.purpose] + ' · v' + a.version + ' ' + statuses[a.status];
    const back = () => button('약정 목록', () => {
      if (!changed || window.confirm('저장하지 않은 입력을 버리고 목록으로 돌아갈까요?')) overview();
    });
    let changed = false;
    function mark() { changed = true; update(true); }

    // Retry an unchanged request with its original id after a lost response.
    const requests = new WeakMap();
    async function save(form, payload) {
      if (form.inert) return;
      const fingerprint = JSON.stringify(payload);
      if (requests.get(form)?.fingerprint !== fingerprint) requests.set(form,{ fingerprint,id:crypto.randomUUID() });
      form.inert = true;
      const controls = [...form.elements].filter(node => !node.disabled);
      update(changed, true);
      controls.forEach(node => { node.disabled = true; });
      try {
        await rpc('erp_sales_parent_agreement', { p_id:requests.get(form).id, p_data:payload });
      } catch (err) {
        if (!form.isConnected) return;
        form.inert = false;
        controls.forEach(node => { node.disabled = false; });
        update(changed);
        const reasons = {
          ERP_FORBIDDEN:'약정 처리 권한이 없습니다.',
          ERP_PARENT_STALE_AGREEMENT:'약정이 변경되었습니다. 창을 닫고 최신 버전을 확인하세요.',
          ERP_PARENT_PAYOUT_EXISTS:'승인 후 미지급액이나 지급 기록이 있어 변경할 수 없습니다. 정산 내역을 확인하세요.',
          ERP_PARENT_CONTRACT_PERIOD:'약정 기간을 연결된 계약 기간 안으로 조정하세요.',
          ERP_PARENT_APPROVAL_REQUIREMENTS:'계약 상태와 기간, 용역 시작일, 법무·세무 근거를 확인하세요.',
          ERP_PARENT_CUSTOMER_INELIGIBLE:'승인할 초안 저장 전 수금 이력과 이전 계약 요건을 확인하세요. 이미 수금한 대상 월에는 변경 조건을 소급할 수 없습니다.',
          ERP_PARENT_PARTICIPANT:'참여자별 역할과 기여 증빙, 제한 여부를 확인하세요.',
          ERP_PARENT_NEW_INELIGIBLE:'신규 유치 요건을 충족하지 않습니다. 기존 거래 및 세 단계 확인일과 약정 시작 월을 확인하세요.',
          ERP_PARENT_DUPLICATE_POOL:'기존 승인 약정과 중복됩니다. 신규 유치 여부, 대상자와 기간을 확인하세요.',
          ERP_PARENT_LEGACY_PAYOUT:'같은 기간의 기존 수수료 지급 내역을 확인하세요.',
          ERP_PARENT_AGENT:'현재 등록된 활성 영업자를 선택하세요.',
          ERP_PARENT_SHARE:'배분율 합계는 정확히 100%여야 합니다.'
        };
        report(reasons[String(err?.message).match(/ERP_[A-Z_]+/)?.[0]] ||
          '처리 결과를 확인할 수 없습니다. 약정 조건, 기존 지급 내역 및 최신 버전을 확인한 후 다시 시도하세요.');
        return;
      }
      if (form.isConnected) await load(company, '약정을 저장했습니다.');
    }

    function overview() {
      changed = false;
      show(title(), message && el('p',{ role:'status', text:message }),
        actions(button('약정 찾기', finder),
          canWrite && prospect && !prospect.document_company_id && !company.party_id &&
            button('기존 거래처 연결', () => linkParty(company.id)),
          el('a',{ class:'button button-quiet',
          href:'?view=erp_sales.manage&compensation=' + encodeURIComponent(company.id), text:'회사별 정산 보기' })),
        metrics([['누적 적격 실수금',money(totals.basis)],['예상 보상',money(totals.expected)],
          ['승인 후 미지급',money(totals.pending)],['지급',money(totals.paid)],['승인 가능 잔액',money(totals.available)],
          ['초과 지급',money(totals.overpaid)],['회수 대기',money(totals.recovering)],['다음 정산일',totals.due],
          ['재계약 확인일',earliest(latest.filter(a => a.status !== 'cancelled').flatMap(a => [
            a.renewal_check_on, agreements.find(b => b.group_id === a.group_id && b.status === 'approved')?.renewal_check_on
          ]))]]),
        note('증액해도 적격 실수금은 최초 원매출의 공급가액을 넘지 않습니다.'),
        note(missing.length ? '신규 승인에 필요한 확인 기록 · ' + missing.join(', ') : '계약·입금·명부 확인 기록 있음'),
        canWrite && button('새 약정 초안', () => edit(), { kind:'button' }),
        !latest.length && note('등록한 약정이 없습니다.'),
        ...latest.map(a => el('section',{ class:'pcomp-card' },heading(terms(a)), ...summary(a),
          a.status === 'draft' && agreements.some(b => b.group_id === a.group_id && b.status === 'approved') &&
            note('변경안 승인 전까지 이전 승인 조건이 적용됩니다.'),
          canWrite && a.status !== 'cancelled' && actions(
            button(a.status === 'draft' ? '초안 수정' : '변경 초안', () => edit(a)),
            a.status === 'draft' && canConfirm && button('승인 검토', () => review(a,'approve')),
            canConfirm && button('취소 검토', () => review(a,'cancel'))),
          ...agreements.filter(b => b.group_id === a.group_id && b !== a).map(b =>
            el('details', {}, el('summary',{ text:terms(b) }), ...summary(b))))),
        illustration(el));
    }

    function summary(a) {
      const contract = contracts.find(c => c.id === a.contract_id);
      return [facts([['계약',contract?.title || (a.contract_id ? '계약 확인 필요' : '계약 전')],
        ['약정 기간',month(a.start_month) + ' ~ ' + month(a.end_month)],['용역 시작',a.service_start_on],
        ['보상',cycles[a.cycle] + ' · ' + (a.method === 'fixed' ? money(a.value) : a.value + '%')],
        ['총 상한',a.cap ? money(a.cap) : '없음'],['정산일','익월 ' + a.settlement_day + '일'],
        ['재계약 확인',a.renewal_check_on],['승인자',a.approved_by],['근거',a.reason],
        ['법무',a.legal_evidence],['세무',a.tax_evidence]]),
        ...a.participants.map(p => el('p',{ text:[agentName(p.agent_id),p.roles.map(r => roles[r]).join(' / '),
          p.share + '%',p.restricted === false ? '제한 없음 확인' : '제한 확인 필요',p.contribution].filter(Boolean).join(' · ') }))];
    }

    const eligibility = '변경 시에도 최종 초안을 첫 수금(부분 수금 포함) 전에 저장하세요. 신규는 거래처 전체 용역 수금, 갱신·증원은 대상 계약의 약정 기간 내 용역월 수금을 확인합니다. 갱신·증원에는 이전 계약이 필요하며, 증원은 대상 계약 시작 월보다 앞선 이전 계약의 확정 용역 매출도 필요합니다.';
    function review(a, action) {
      const approving = action === 'approve';
      const label = approving ? '약정 승인' : '약정 취소';
      const reason = el('textarea',{ required:true, rows:3 });
      const form = el('form',{ autocomplete:'off', oninput:mark, onsubmit:event => {
        event.preventDefault();
        if (!reason.value.trim()) return report('근거를 입력하세요.');
        if (window.confirm(company.name + ' · ' + terms(a) + ' · ' + label + '을 확정할까요?')) {
          void save(form, { action, previous_id:a.id, reason:reason.value.trim() });
        }
      } },field(label + ' 근거',reason),actions(back(),el('button',{ class:'button', type:'submit', text:label })));
      const blocked = [];
      if (approving) {
        const contract = contracts.find(c => c.id === a.contract_id);
        if (!contract || contract.status === 'draft' || !a.service_start_on || a.service_start_on < contract.starts_on ||
            a.service_start_on > contract.ends_on || month(a.start_month) < month(a.service_start_on)) {
          blocked.push('법인·계약 연결과 용역 시작일');
        }
        if (a.purpose === 'new' && missing.length) blocked.push(missing.join('·') + ' 일자와 근거');
        if (a.purpose !== 'new' && !contracts.some(c => c.id !== a.contract_id &&
            ['active','ended'].includes(c.status) && c.starts_on < contract?.starts_on)) blocked.push('별도 이전 계약');
        if (!a.legal_evidence?.trim() || !a.tax_evidence?.trim()) blocked.push('법무·세무 검토 근거');
        if (a.participants.some(p => p.restricted !== false || !data.agents.some(b => b.active && b.id === p.agent_id))) {
          blocked.push('활성 영업자와 제한 대상 여부');
        }
        if (a.participants.some(p => !p.contribution?.trim())) blocked.push('모든 참여자의 기여 근거');
        if (a.purpose !== 'new' && a.participants.some(p => p.roles.includes('referral'))) blocked.push('소개 역할 제외');
      }
      show(title(), heading(terms(a)), ...summary(a), approving && note(eligibility), ...(blocked.length ?
        [note('승인 전 확인 필요 · ' + blocked.join(', ')),back()] :
        [!approving && note('이 약정의 이전 승인 버전까지 함께 효력을 잃습니다. 지급 이력이 있는 경우 취소가 제한됩니다.'),form]));
    }

    function edit(a = {}) {
      const input = (type,value,attrs = {}) => el('input',{ type, value:value ?? '', required:true, ...attrs });
      const select = (options,value) => el('select',{ required:true },
        el('option',{ value:'', text:'선택하세요' }),
        ...Object.entries(options).map(([key,text]) => el('option',{ value:key, text, selected:key === value })));
      const area = (value,required = false) => el('textarea',{ rows:2, text:value || '', required });
      const group = select(groups,a.group_type);
      const purpose = select(purposes,a.purpose);
      group.disabled = purpose.disabled = Boolean(a.id);
      const contract = select(Object.fromEntries(contracts.map(c => [c.id,
        c.title + ' · ' + c.starts_on + ' ~ ' + (c.ends_on || '종료 미정') + ' · ' + ({ active:'진행',ended:'종료',draft:'초안' }[c.status] || c.status)])),a.contract_id);
      contract.required = false;
      contract.firstElementChild.textContent = '계약 전 초안';
      const service = input('date',a.service_start_on,{ required:false });
      const renewal = input('date',a.renewal_check_on,{ required:false });
      const start = input('month',month(a.start_month));
      const end = input('month',month(a.end_month));
      const method = select({ percent:'비율 (%)',fixed:'정액 (원)' },a.method);
      const amount = input('number',a.value,{ min:0, step:'any' });
      const cycle = select(cycles,a.cycle);
      const cap = input('number',a.cap,{ min:1,max:2000000000000,required:false });
      const day = input('number',a.settlement_day,{ min:1,max:31 });
      const legal = area(a.legal_evidence);
      const tax = area(a.tax_evidence);
      const reason = area('',true);
      const people = el('div',{ class:'is-wide' });
      const rows = new Set();
      const total = el('output',{ class:'is-wide','aria-live':'polite' });
      function recalculate() {
        const value = [...rows].reduce((sum,row) => sum + Number(row.share.value),0);
        total.textContent = '배분 합계 ' + Number(value.toFixed(6)) + '% / 100%';
      }
      function add(person = {}) {
        const agent = select(Object.fromEntries(data.agents.filter(b => b.active).map(b => [b.id,b.name])),person.agent_id);
        const share = input('number',person.share,{ min:0,max:100,step:'any',oninput:recalculate });
        const contribution = area(person.contribution);
        const cleared = el('input',{ type:'checkbox', required:true, checked:person.restricted === false });
        const choices = Object.entries(roles).map(([value,text]) =>
          el('label',{},el('input',{ type:'checkbox',value,checked:person.roles?.includes(value) }),text));
        const row = { share, read:() => ({
          agent_id:agent.value, share:Number(share.value), contribution:contribution.value.trim(), restricted:!cleared.checked,
          roles:choices.filter(c => c.firstElementChild.checked).map(c => c.firstElementChild.value)
        }) };
        rows.add(row);
        agent.addEventListener('change', () => { cleared.checked = false; contribution.value = ''; });
        const box = el('fieldset',{ class:'pcomp-card ppl-form' },el('legend',{ text:'참여 영업자' }),
          field('등록 영업자',agent),field('단일 배분율 (%)',share),
          el('div',{ class:'pcomp-roles is-wide' },...choices),
          field('기여 근거 (승인 시 필수)',contribution,true),
          el('label',{ class:'is-wide' },cleared,' 제한 대상에 해당하지 않음을 확인했습니다.'),
          button('참여자 제외', () => {
            if (rows.size === 1) return report('영업자가 한 명 이상 필요합니다.');
            rows.delete(row); box.remove(); mark(); recalculate();
          }));
        people.append(box);
        recalculate();
      }
      (a.participants || [{}]).forEach(add);
      const form = el('form',{ class:'ppl-form',autocomplete:'off', oninput:mark, onchange:mark, onsubmit:event => {
        event.preventDefault();
        const participants = [...rows].map(r => r.read());
        if (new Set(participants.map(p => p.agent_id)).size !== participants.length) return report('같은 영업자의 역할은 한 줄에서 함께 선택하세요.');
        if (participants.some(p => !p.roles.length || p.restricted || p.share <= 0)) return report('각 영업자의 역할, 양수 배분율 및 제한 여부를 확인하세요.');
        if (Math.abs(participants.reduce((sum,p) => sum+p.share,0)-100) > 1e-8) return report('전체 배분율 합계를 100%로 맞추세요.');
        if (purpose.value !== 'new' && participants.some(p => p.roles.includes('referral') || !p.contribution)) {
          return report('증원·갱신은 소개 역할을 제외하고 각 영업자의 기여 근거를 적어주세요.');
        }
        if (start.value > end.value) return report('종료 월은 시작 월보다 빠를 수 없습니다.');
        const value = Number(amount.value);
        if (value <= 0 || (method.value === 'fixed' ? (!Number.isSafeInteger(value) || value > 2000000000000) : value > 100)) {
          return report('정액은 1원 이상 2조 원 이하 정수, 비율은 0% 초과 100% 이하로 입력하세요.');
        }
        if (!reason.value.trim()) return report('약정 근거를 입력하세요.');
        void save(form,{
          action:'draft', ...(a.id && { previous_id:a.id }), prospect_id:company.id, contract_id:contract.value || null,
          group_type:group.value,purpose:purpose.value,participants,method:method.value,value,cycle:cycle.value,
          cap:cap.value ? Number(cap.value) : null,settlement_day:Number(day.value),
          start_month:start.value + '-01',end_month:end.value + '-01',service_start_on:service.value || null,
          renewal_check_on:renewal.value || null,legal_evidence:legal.value.trim(),tax_evidence:tax.value.trim(),reason:reason.value.trim()
        });
      } },field('구분',group),field('목적',purpose),field('연결 법인의 계약',contract,true),
        field('용역 시작일 (승인 시 필수)',service),field('재계약 확인일 (선택)',renewal),
        field('시작 월',start),field('종료 월 (포함)',end),field('산정 방식',method),field('약정 비율 또는 정액',amount),
        field('주기',cycle),field('총 상한 (원, 선택)',cap),field('익월 정산일 (1~31)',day),
        note('정액은 전액 수금 시 적용합니다. 정산일이 말일을 넘으면 말일로 조정합니다.'),
        el('p',{ class:'is-wide',text:'역할은 복수 선택해도 영업자별 배분은 한 번입니다. 외부와 내부는 약정을 구분하고 신규 보상은 한 번만 등록하세요.' }),
        note(['실무 담당 '+(prospect?.owner || '미정'), '소개자 '+(prospect?.referrer || '미정'),
          '영업비 대상(약정 전) '+(prospect?.reward_candidate || '미정')].join(' · ')),
        note('실제 지급 대상은 아래에서 등록 영업자를 직접 선택하고 약정으로 확정합니다.'),
        people,total,button('영업자 추가', () => { add(); mark(); }),
        field('법무 검토 근거 (승인 시 필수)',legal,true),field('세무 검토 근거 (승인 시 필수)',tax,true),
        field('약정·변경 근거',reason,true),
        el('div',{ class:'ppl-form-actions' },back(),el('button',{ class:'button',type:'submit',text:'초안 저장' })));
      show(title(),heading(a.id ? terms(a) + ' 변경' : '새 약정 초안'),note(eligibility),form);
    }
    overview();
  }

  if (initial) void load(initial);
  else finder();
}
