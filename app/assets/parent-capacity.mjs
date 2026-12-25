// 주주·정원 계산 화면. 월을 골라 바꾼 값은 그 달부터 적용되며 이 브라우저에만 저장한다.
import {
  PAR, creditOf, certification, current, allocate, requiredCredit, minimumTotal, scenarios, issuedOf,
  addMonths, monthRange, emptyDoc, stateAt, setValue, changeCount, creditAt, priceAt,
  dutyRate, minimumHourly, levy, demandAt, secondSite,
} from './parent-capacity-core.mjs';
import {worker} from './monthly-client-simulator.mjs';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = n => Math.round(n).toLocaleString('ko-KR');
const won = n => num(n) + '원';
const signed = n => (n > 0 ? '+' : '') + won(n);
const pct = n => n.toFixed(2) + '%';
const sum = xs => xs.reduce((a, b) => a + b, 0);
const STORE = 'taejang.parent-capacity.v1';

// 월 자료(모회사 지분·적용 인원)를 시작 상태로 바꾼다. 개인 주주는 합산해 한 줄로 둔다.
export function fromMonthly(common, companies, project) {
  const total = 10000;
  const parents = companies.map(c => {
    const shares = Math.round(Number(c.share) * total / 100);
    const cap = Number(c.cap);
    return {
      id: c.name, name: c.name, parent: true, shares,
      need: c.enabled ? project(common, c).appliedHeadcount : null,
      cap: Number.isFinite(cap) ? cap : null, limit: null,
    };
  });
  const rest = Math.max(0, total - sum(parents.map(p => p.shares)));
  return {
    month: `${common.year}-${String(common.month).padStart(2, '0')}`,
    staff: {severe: common.severe, severeShort: 0, mildF: common.mildF, mildM: common.mildM, others: 0},
    common: {base: common.base, rate: common.rate, issued: total, credit: 0, keepCredit: 0},
    holders: [{id: 'persons', name: '개인·기타 합계', parent: false, shares: rest, min: 11, farmer: false}, ...parents],
    estimated: true,
  };
}

const defaults = issued => ({
  mode: 'keep', capital: Math.max(100000000, issued * PAR), personMin: 10, taker: '', issuePrice: PAR, oldPrice: PAR,
  hours: 3, days: 5, hourly: '', fixed: 0, capacity: '', maxCompanies: '', lead: 6, newFixed: 0, compare: '',
});

// 불러온 값은 아는 항목만 정해진 형식으로 받는다. 손으로 고친 파일이 계산을 흐트러뜨리지 않게 한다.
const NUMERIC = ['severe', 'severeShort', 'mildF', 'mildM', 'others', 'credit', 'keepCredit', 'base', 'rate', 'issued',
  'shares', 'need', 'cap', 'limit', 'min', 'staffTotal', 'employed'];
function clean(values) {
  return Object.fromEntries(Object.entries(values || {}).flatMap(([key, v]) => {
    if (key === 'name' || key === 'id') return [[key, String(v).slice(0, 40)]];
    if (key === 'parent' || key === 'farmer' || key === 'gone') return [[key, v === true]];
    if (!NUMERIC.includes(key)) return [];
    return [[key, v === null ? null : Math.max(0, Number(v) || 0)]];
  }));
}

export function readDoc(text) {
  const saved = JSON.parse(text);
  if (!saved || !Array.isArray(saved.added) || typeof saved.changes !== 'object' || !saved.changes) throw new Error('형식');
  const changes = Object.fromEntries(Object.entries(saved.changes).filter(([m]) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m))
    .map(([m, c]) => [m, Object.fromEntries([
      ...['staff', 'common'].filter(g => c?.[g]).map(g => [g, clean(c[g])]),
      ...(c?.holders ? [['holders', Object.fromEntries(Object.entries(c.holders).map(([id, v]) => [id, clean(v)]))]] : []),
    ])]));
  return {added: saved.added.map(clean), changes, settings: {...saved.settings}};
}

export function mountCapacity(root, base, options = {}) {
  const storage = options.storage === undefined ? globalThis.localStorage : options.storage;
  const key = options.key || STORE;
  const today = options.today || new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Seoul'}).format(new Date()).slice(0, 7);
  const preset = () => ({...emptyDoc(), ...JSON.parse(JSON.stringify(base.preset || {})), settings: {...base.preset?.settings}});
  let doc = preset(), saved = false;
  try {
    const text = storage?.getItem(key);
    if (text) { doc = readDoc(text); saved = true; }
  } catch { /* 저장본을 읽지 못하면 시작 상태로 연다 */ }
  let month = base.month, removing = null;

  const view = document.createElement('div');
  view.className = 'parent-cap';
  view.innerHTML = `
    <section class="mcd-panel pc-bar">
      <div class="pc-month"><button type="button" data-step="-1" aria-label="이전 달">‹</button>
        <input type="month" name="month" aria-label="보는 달">
        <button type="button" data-step="1" aria-label="다음 달">›</button>
        <b class="pc-month-state"></b></div>
      <p class="pc-actions"><button type="button" data-act="clear">이 달 변경 지우기</button>
        <button type="button" data-act="export">파일로 내보내기</button>
        <label class="pc-file">파일 불러오기<input type="file" accept="application/json,.json"></label>
        <button type="button" data-act="reset">처음 상태로</button></p>
      <p class="pc-saved" aria-live="polite"></p>
    </section>
    <section class="mcd-panel"><h3>월별 현황</h3><p>달을 누르면 아래에서 그 달 값을 바꿉니다. 바꾼 값은 그 달부터 이어집니다.</p><div class="pc-timeline"></div></section>
    <section class="mcd-panel"><h3>1. <span class="pc-m"></span> 인원·단가</h3><div class="pc-grid pc-state"></div><div class="pc-staff" aria-live="polite"></div></section>
    <section class="mcd-panel"><h3>2. <span class="pc-m"></span> 주주명부와 모회사 목표</h3>
      <div class="pc-scroll"><table class="pc-input"><thead><tr><th>주주</th><th>구분</th><th>보유 주식</th><th>목표 인원</th><th>계약 상한</th><th>지분 상한 %</th><th>개인 최소 %</th><th>농업인</th><th></th></tr></thead><tbody></tbody></table></div>
      <p class="pc-actions"><button type="button" class="pc-add">＋ 신규 모회사</button><button type="button" class="pc-add-person">＋ 개인 주주</button></p>
      <div class="pc-now" aria-live="polite"></div></section>
    <section class="mcd-panel"><h3>3. 최적 지분과 자본금</h3><div class="pc-grid pc-plan-inputs"></div><div class="pc-plan" aria-live="polite"></div></section>
    <section class="mcd-panel"><h3>4. 산정 인원별 비교</h3><div class="pc-grid pc-compare-inputs"></div><div class="pc-compare" aria-live="polite"></div></section>
    <section class="mcd-panel"><h3>5. <span class="pc-m"></span> 월 손익</h3><div class="pc-grid pc-pnl-inputs"></div><div class="pc-pnl" aria-live="polite"></div>
      <details><summary>모회사 부담금 절감 (참고)</summary>
        <div class="pc-scroll"><table class="pc-levy-input"><thead><tr><th>모회사</th><th>상시근로자</th><th>지금 장애인 고용(산정)</th></tr></thead><tbody></tbody></table></div>
        <div class="pc-levy" aria-live="polite"></div></details></section>
    <section class="mcd-panel"><h3>6. 태장 2호 시점</h3><div class="pc-grid pc-second-inputs"></div><div class="pc-second" aria-live="polite"></div></section>
    <p class="pc-note">산입 인원은 산정 인원 × 지분율에서 소수점을 버린 값입니다. 중증 월 60시간 이상은 2명, 경증 남성 2명은 1명으로 셉니다.
      계약 전에는 적용월·인정 인원·지분 조건을 공단에 확인하고, 증자·양수도는 정관과 법무·세무 검토를 거치세요.</p>`;
  root.replaceChildren(view);
  const $ = s => view.querySelector(s);
  const settings = () => ({...defaults(base.common.issued || issuedOf(base.holders)), ...doc.settings});

  function persist() {
    try {
      storage?.setItem(key, JSON.stringify(doc));
      saved = !!storage;
    } catch { saved = false; }
  }
  const field = (group, name, label, value, attrs = 'type="number" min="0" step="1"') =>
    `<label class="mcd-field"><span>${label}</span><input data-g="${group}" data-k="${name}" value="${esc(value)}" ${attrs}></label>`;
  const select = (group, name, label, value, choices) => `<label class="mcd-field"><span>${label}</span><select data-g="${group}" data-k="${name}">${
    choices.map(([v, text]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
  const table = (head, rows) => `<div class="pc-scroll"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map((c, i) => i ? `<td>${c}</td>` : `<th>${c}</th>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const tiles = items => `<div class="pc-tiles">${items.map(([k, v]) => `<div><small>${k}</small><strong>${v}</strong></div>`).join('')}</div>`;
  const bad = text => `<p class="pc-bad">${text}</p>`;

  // 입력칸은 달을 바꾸거나 주주가 늘고 줄 때만 다시 그린다. 타이핑 중 초점을 지키기 위해서다.
  function draw() {
    const state = stateAt(base, doc, month), s = settings();
    $('[name=month]').value = month;
    for (const span of view.querySelectorAll('.pc-m')) span.textContent = month;
    const {staff, common} = state;
    $('.pc-state').innerHTML = field('staff', 'severe', '중증 월 60시간 이상', staff.severe)
      + field('staff', 'severeShort', '중증 60시간 미만', staff.severeShort)
      + field('staff', 'mildF', '경증 여성', staff.mildF) + field('staff', 'mildM', '경증 남성', staff.mildM)
      + field('staff', 'others', '비장애 상시근로자', staff.others)
      + field('common', 'credit', '산정 인원 직접 입력', common.credit || '', 'type="number" min="0" step="1" placeholder="인원 구성으로 계산"')
      + field('common', 'keepCredit', '최소 유지할 산정 인원', common.keepCredit || '', 'type="number" min="0" step="1" placeholder="현재 산정 인원"')
      + field('common', 'base', '부담기초액 (원)', common.base)
      + field('common', 'rate', '연동률 (%)', common.rate, 'type="number" min="0" max="100" step="0.1"')
      + field('common', 'issued', '총 발행주식 (주)', common.issued || '', 'type="number" min="0" step="1" placeholder="주주 합계"');
    const persons = state.holders.filter(h => !h.parent);
    $('.pc-input tbody').innerHTML = state.holders.map(h => {
      const cell = (name, value, attrs, on = true) => on
        ? `<td><input data-g="holders" data-id="${esc(h.id)}" data-k="${name}" value="${esc(value ?? '')}" aria-label="${esc(h.name)} ${name}" ${attrs}></td>`
        : '<td>–</td>';
      const n = 'type="number" min="0" step="1"', p = 'type="number" min="0" max="100" step="0.01"';
      const row = `<tr><th>${`<input data-g="holders" data-id="${esc(h.id)}" data-k="name" value="${esc(h.name)}" aria-label="${esc(h.name)} name" type="text" maxlength="40">`}</th>
        <td>${h.parent ? '모회사' : '개인'}</td>
        ${cell('shares', h.shares, n)}${cell('need', h.need, n + ' placeholder="유지"', h.parent)}${cell('cap', h.cap, n + ' placeholder="없음"', h.parent)}
        ${cell('limit', h.limit, p + ' placeholder="없음"', h.parent)}${cell('min', h.min, p, !h.parent)}
        ${h.parent ? '<td>–</td>' : `<td><input type="checkbox" data-g="holders" data-id="${esc(h.id)}" data-k="farmer" aria-label="${esc(h.name)} farmer"${h.farmer ? ' checked' : ''}></td>`}
        <td><button type="button" data-remove="${esc(h.id)}" aria-label="${esc(h.name)} 삭제">삭제</button></td></tr>`;
      if (removing !== h.id) return row;
      const others = state.holders.filter(o => o.id !== h.id);
      return row + `<tr><td colspan="9">${month}부터 ${esc(h.name)}의 ${num(h.shares)}주를
        <select class="pc-heir" aria-label="주식 양수인">${others.map(o => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}</select>
        에게 넘기고 삭제 <button type="button" data-confirm="${esc(h.id)}">확인</button> <button type="button" data-confirm="">취소</button></td></tr>`;
    }).join('');
    $('.pc-plan-inputs').innerHTML = select('settings', 'mode', '기존 모회사 지분', s.mode, [['keep', '현재 비율 유지 (모자라면 올림)'], ['min', '목표에 필요한 최소치']])
      + field('settings', 'capital', '계획 자본금 (원)', s.capital, 'type="number" min="0" step="100000"')
      + field('settings', 'personMin', '개인 지분 합계 최소 %', s.personMin, 'type="number" min="0" max="100" step="0.01"')
      + select('settings', 'taker', '남는 신주 인수자', s.taker, [['', '지분이 가장 큰 개인'], ...persons.map(p => [p.id, p.name])])
      + field('settings', 'issuePrice', '신주 1주 발행가 (원)', s.issuePrice)
      + field('settings', 'oldPrice', '구주 1주 양도가 (원)', s.oldPrice);
    $('.pc-compare-inputs').innerHTML = field('settings', 'compare', '비교할 산정 인원 (쉼표로 구분)', s.compare, 'type="text" inputmode="numeric" maxlength="60" placeholder="-2, 지금, +2, +4"');
    $('.pc-pnl-inputs').innerHTML = field('settings', 'hours', '신규 채용 하루 근무시간', s.hours, 'type="number" min="1" max="8" step="0.5"')
      + field('settings', 'days', '주 근무일', s.days, 'type="number" min="1" max="6" step="1"')
      + field('settings', 'hourly', '시급 (원)', s.hourly, `type="number" min="0" step="10" placeholder="${minimumHourly(Number(month.slice(0, 4))) ?? '직접 입력'}"`)
      + field('settings', 'fixed', '늘어나는 월 고정비 (원)', s.fixed);
    $('.pc-levy-input tbody').innerHTML = state.holders.filter(h => h.parent).map(h => `<tr><th>${esc(h.name)}</th>${['staffTotal', 'employed'].map(name =>
      `<td><input data-g="holders" data-id="${esc(h.id)}" data-k="${name}" value="${esc(h[name] ?? '')}" aria-label="${esc(h.name)} ${name}" type="number" min="0" step="1"></td>`).join('')}</tr>`).join('');
    $('.pc-second-inputs').innerHTML = field('settings', 'capacity', '1호 최대 장애인 근로자 (실인원)', s.capacity, 'type="number" min="1" step="1" placeholder="직접 입력"')
      + field('settings', 'maxCompanies', '1호 최대 참여 기업 수', s.maxCompanies, 'type="number" min="1" step="1" placeholder="직접 입력"')
      + field('settings', 'lead', '2호 준비 기간 (개월)', s.lead)
      + field('settings', 'newFixed', '2호 월 고정비 (원)', s.newFixed);
  }

  // 화면의 지분안. 지금 산정 인원으로 안 되면 되는 인원(추가 채용)까지 올려서 만든다.
  function planFor(state) {
    const s = settings(), capital = Number(s.capital), issued = issuedOf(state.holders, state.common.issued);
    const work = Number(s.hours) * Number(s.days), credit = creditAt(state);
    const per = work * 365 >= 60 * 84 ? 2 : 1;
    const errors = [];
    if (!(capital > 0)) errors.push('계획 자본금을 입력하세요.');
    else if (capital % PAR) errors.push(`자본금은 ${num(PAR)}원 단위로 입력하세요.`);
    else if (capital < issued * PAR) errors.push(`지금 자본금 ${won(issued * PAR)}보다 작습니다.`);
    if (sum(state.holders.map(h => h.shares)) !== issued) errors.push('총 발행주식과 주주 합계를 먼저 맞추세요.');
    const options = {mode: s.mode, personMin: Math.max(0, Number(s.personMin) || 0), taker: s.taker, issued, per,
      total: errors.length ? issued : capital / PAR};
    const required = requiredCredit(state.holders, options);
    const design = Math.max(Math.floor(state.common.keepCredit || 0) || credit, required ?? 0);
    return {
      errors, options, required, design, hires: Math.ceil(Math.max(0, design - credit) / per),
      plan: errors.length ? null : allocate(state.holders, {...options, credit: design}),
    };
  }

  function refresh() {
    const state = stateAt(base, doc, month), s = settings();
    const {holders, staff, common} = state;
    const n = v => Math.max(0, Number(v) || 0);
    const credit = creditAt(state), price = priceAt(common);
    const issued = issuedOf(holders, common.issued), held = sum(holders.map(h => h.shares));
    const parents = holders.filter(h => h.parent);
    const demand = sum(parents.map(h => h.need || 0));
    const work = n(s.hours) * n(s.days);
    const proposal = planFor(state);
    const changed = changeCount(doc, month);
    $('.pc-month-state').textContent = changed ? `이 달에 바꾼 항목 ${changed}개` : '이전 달에서 이어받음';
    $('[data-act=clear]').disabled = !doc.changes[month];
    $('.pc-saved').textContent = saved ? '바꾼 값은 이 브라우저에 저장됩니다. 다른 PC로 옮길 때는 파일로 내보내세요.'
      : storage ? '저장한 값이 없습니다. 값을 바꾸면 이 브라우저에 저장됩니다.' : '이 브라우저는 저장할 수 없습니다. 파일로 내보내세요.';
    for (const input of view.querySelectorAll('[data-g=staff],[data-g=common],[data-g=holders]')) {
      const {g, k: name, id} = input.dataset, change = doc.changes[month];
      input.classList.toggle('pc-changed', !!(g === 'holders' ? change?.holders?.[id] : change?.[g])?.hasOwnProperty(name));
    }

    // 월별 현황
    const lastChange = Object.keys(doc.changes).sort().pop() || base.month;
    const firstMonth = [base.month, ...Object.keys(doc.changes), month].sort()[0];
    const end = [addMonths(base.month, 12), lastChange, month].sort().pop();
    const rows = monthRange(firstMonth, end).map(m => {
      const at = m === month ? state : stateAt(base, doc, m);
      const counted = current(at.holders, creditAt(at), at.common.issued);
      const billed = sum(counted.filter(h => h.parent).map(h => Math.min(h.applied, h.need ?? h.applied)));
      const short = sum(counted.filter(h => h.parent).map(h => Math.max(0, (h.need || 0) - h.applied)));
      // 2호 판정은 ‘필요한 최소 지분’ 기준으로 본다.
      return {at, billed, short, ...demandAt(at, {...proposal.options, mode: 'min', issued: issuedOf(at.holders, at.common.issued),
        total: proposal.errors.length ? issuedOf(at.holders, at.common.issued) : proposal.options.total})};
    });
    $('.pc-timeline').innerHTML = table(['월', '산정 인원', '목표 합계', '지금 지분 적용', '부족', '월 용역비', '필요 산정 인원', '필요 실인원', '참여 기업'],
      rows.map(r => [`<button type="button" data-month="${r.month}"${r.month === month ? ' aria-current="true"' : ''}>${r.month}${doc.changes[r.month] ? ' ●' : ''}</button>`,
        r.credit + '명', sum(r.at.holders.filter(h => h.parent).map(h => h.need || 0)) + '명', r.billed + '명',
        r.short ? `<b class="pc-bad">${r.short}명</b>` : '–', won(r.billed * priceAt(r.at.common)),
        r.required === null ? '<b class="pc-bad">지분 조정</b>' : r.required + '명', r.heads + '명', r.companies + '곳']));

    // 1. 인원
    const selected = rows.find(r => r.month === month);
    const cert = certification(staff), planned = certification({...staff, severe: staff.severe + proposal.hires});
    const certText = c => !staff.others ? `10명 이상 ${c.enough ? '충족' : '<b class="pc-bad">미달</b>'} · <b class="pc-bad">장애인 30%·중증 비율 미검사</b> (비장애 상시근로자를 넣으세요)`
      : `10명 이상 ${c.enough ? '충족' : '<b class="pc-bad">미달</b>'} · 30% ${c.ratio ? '충족' : '<b class="pc-bad">미달</b>'} · 중증 ${c.heavyNeed}명 ${c.heavyRatio ? '충족' : '<b class="pc-bad">미달</b>'}`;
    $('.pc-staff').innerHTML = `<p>산정 인원 <b>${num(credit)}명</b>${common.credit > 0 ? ' (직접 입력)' : ''} · 1인 월 용역비 <b>${won(price)}</b> (VAT 별도, 부담기초액 × 연동률) · 실제 장애인 ${cert.disabled}명 · 상시 ${cert.staff}명</p>
      <p>${certText(cert)}</p>${proposal.hires ? `<p>추가 채용 ${proposal.hires}명 뒤: ${certText(planned)}</p>` : ''}`
      + (staff.mildM % 2 && !(common.credit > 0) ? `<p>경증 남성 끝수를 버렸습니다. 올림이면 산정 ${creditOf(staff, Math.ceil)}명입니다(공단 확인 필요).</p>` : '');

    const clearResults = () => ['.pc-plan', '.pc-compare', '.pc-pnl', '.pc-levy'].forEach(q => $(q).replaceChildren());
    const blocking = [];
    if (!(credit > 0)) blocking.push('산정 인원이 0명입니다.');
    if (!(held > 0)) blocking.push('주주의 보유 주식을 입력하세요.');
    if (!parents.length) blocking.push('모회사가 없습니다.');
    if (blocking.length) {
      $('.pc-now').innerHTML = bad(blocking.join(' '));
      clearResults(); $('.pc-second').replaceChildren(); return;
    }

    // 2. 지금 지분
    const now = current(holders, credit, common.issued);
    const nowBilled = sum(now.filter(h => h.parent).map(h => Math.min(h.applied, h.need ?? h.applied)));
    const warnings = [];
    if (held !== issued) warnings.push(`주주 주식 합계 ${num(held)}주가 총 발행주식 ${num(issued)}주와 다릅니다.`);
    if (base.estimated) warnings.push('월 자료의 지분율로 만든 추정 명부(10,000주 기준)입니다. 실제 주주명부의 주식 수와 확인하세요.');
    for (const h of now.filter(h => h.parent && h.shares * 2 > issued)) {
      const billing = Math.min(Math.floor(credit * h.shares / issued), h.cap ?? Infinity);
      warnings.push(`${h.name}: 지분 50% 초과(지배사업주). 지배사업주 기준 ${h.applied}명, 월 청구 방식 ${billing}명 — 공단 확인이 필요합니다.`);
    }
    if (Object.keys(doc.changes).some(m => m < base.month)) warnings.push(`${base.month} 월 자료 위에 지난달에 저장한 변경을 적용하고 있습니다. 월 자료 그대로 보려면 ‘처음 상태로’를 누르세요.`);
    const farmers = holders.filter(h => !h.parent && h.farmer);
    if (farmers.length && sum(farmers.map(h => h.shares)) * 10 < issued) warnings.push('농업인 지분 합계가 10% 미만입니다(비농업인 출자 한도 90%).');
    $('.pc-now').innerHTML = `<h4>지금 지분으로 인정되는 인원</h4>` + table(
      ['주주', '지분', '산입', '상한 적용', '부족', '유지되는 최저 산정', '1명 늘어나는 산정'],
      now.map(h => [esc(h.name), pct(h.pct), h.parent ? h.counted + '명' : '–', h.parent ? h.applied + '명' : '–',
        h.parent && h.need > h.applied ? `<b class="pc-bad">${h.need - h.applied}명</b>` : '–',
        h.keepAt ? h.keepAt + '명' : '–', h.nextAt ? h.nextAt + '명' : h.parent && h.cap !== null && h.applied >= h.cap ? '계약 상한' : '–']))
      + warnings.map(w => bad(esc(w))).join('');

    // 3. 지분안
    const {plan, design, required} = proposal, capital = Number(s.capital);
    if (!plan) $('.pc-plan').innerHTML = bad(proposal.errors.join(' '));
    else {
      const smallest = minimumTotal(holders, {...proposal.options, credit: design});
      const head = tiles([
        ['목표 합계', demand + '명'],
        ['지분 조건을 맞추는 최소 산정 인원', required === null ? '지분 조정 필요' : required + '명'],
        ['양수도 없이 가능한 최소 자본금', smallest === null ? '없음' : won(smallest * PAR)],
        ['추가 채용', proposal.hires ? proposal.hires + '명' : '필요 없음'],
      ]);
      if (!plan.feasible) {
        $('.pc-plan').innerHTML = head
          + (plan.shareReasons.length ? bad(`지분 조건 조정 필요: ${plan.shareReasons.map(esc).join(' / ')}`) : '')
          + (plan.capReasons.length ? bad(`계약 상한 조정 필요: ${plan.capReasons.map(esc).join(' / ')}`) : '');
      } else {
        const issue = Math.max(0, plan.issue), mixed = plan.transfer > 0;
        $('.pc-plan').innerHTML = head
          + (proposal.hires ? bad(`지금 인원으로는 안 됩니다. 산정 ${design}명이 되도록 ${proposal.hires}명을 더 채용해야 아래 지분안이 성립합니다. 채용하면 1번 인원 칸에 반영하세요.`) : '')
          + `<p class="pc-good">산정 ${design}명 · 자본금 ${won(capital)}이면 목표를 모두 채웁니다.${mixed ? ` <b class="pc-bad">기존 주주 동의가 필요한 양도 ${num(plan.transfer)}주가 있습니다.</b>` : ''}</p>`
          + table(['주주', '지금 주식', '계획 주식', '계획 지분', '적용 인원', '늘어나는 주식', '넘겨야 하는 주식', mixed ? '납입·매입' : '증자 납입액'],
            plan.rows.map(r => [esc(r.name), num(r.shares), num(r.planned), pct(r.pct), r.parent ? r.applied + '명' : '–',
              r.delta > 0 ? num(r.delta) + '주' : '–', r.delta < 0 ? num(-r.delta) + '주' : '–',
              r.delta > 0 ? (mixed ? '신주·구주 구분 필요' : won(r.delta * n(s.issuePrice))) : '–']))
          + tiles([
            ['회사에 들어오는 증자 납입액', won(issue * n(s.issuePrice))],
            ['자본금 증가액 (액면)', won(issue * PAR)],
            ['주주끼리 주고받는 구주 대금', won(plan.transfer * n(s.oldPrice))],
          ])
          + `<p>신주 ${num(issue)}주 · 액면 ${won(PAR)}. 증자대금은 회사 매출이 아닙니다. 제3자배정·세무 검토가 필요합니다.</p>
             <p><button type="button" data-act="apply">이 지분안을 ${month}부터 적용</button></p>`;
      }
    }

    // 4. 비교
    const typed = String(s.compare).split(/[^0-9]+/).map(Number).filter(c => c > 0 && c <= 2000);
    const credits = [...new Set(typed.length ? typed : [credit - 2, credit, credit + 2, credit + 4, design])]
      .filter(c => c > 0).sort((a, b) => a - b).slice(0, 8);
    const usable = plan?.feasible ? plan : null;
    const cases = scenarios(holders, usable || {rows: holders.map(h => ({...h, planned: h.shares})), total: issued}, credits, common.issued);
    const compare = (title, type, money) => `<h4>${title}</h4>` + table(['모회사', ...credits.map(c => `산정 ${c}명`)], [
      ...holders.map((h, i) => [h, i]).filter(([h]) => h.parent).map(([h, i]) => [esc(h.name), ...cases.map(c => {
        if (type === 'needPct') return c.rows[i].needPct ? pct(c.rows[i].needPct) : '–';
        const value = c.rows[i][type];
        return value < (h.need || 0) ? `<b class="pc-bad">${value}명</b>` : value + '명';
      })]),
      ['합계', ...cases.map(c => {
        const total = sum(c.rows.filter((_, i) => holders[i].parent).map(r => r[type]));
        return type === 'needPct' ? pct(total) : total + '명';
      })],
      ...(money ? [['월 용역비', ...cases.map(c => won(sum(holders.map((h, i) => h.parent ? Math.min(c.rows[i][type], h.need ?? c.rows[i][type]) : 0)) * price))]] : []),
    ]);
    const tight = usable && usable.rows.filter((r, i) => r.parent && r.need > 0
      && scenarios(holders, usable, [design - 1], common.issued)[0].rows[i].planned < r.need).map(r => r.name);
    $('.pc-compare').innerHTML = compare('지금 지분을 그대로 두면', 'now', true)
      + (usable ? compare('3번 지분안이면', 'planned', true) + compare('목표를 채우는 데 필요한 최소 지분', 'needPct', false)
        + (tight.length ? bad(`여유가 없습니다. 산정 인원이 1명만 줄어도 ${tight.map(esc).join(', ')} 목표에 못 미칩니다. ‘최소 유지할 산정 인원’을 낮춰 다시 계산하세요.`) : '')
        : '<p>지분안이 성립할 때 계획 비교를 보여 줍니다.</p>');

    // 5. 손익
    const hourly = n(s.hourly) || minimumHourly(Number(month.slice(0, 4)));
    if (!hourly || !work) $('.pc-pnl').innerHTML = bad('시급과 근무시간을 입력하세요.');
    else {
      const year2026 = month < '2027';
      const unit = worker({hours: n(s.hours), days: n(s.days), wage: hourly, pension: year2026 ? 4.75 : 5, health: 3.595,
        care: year2026 ? 13.14 : 13.9, employment: 1.15, accident: 1, welfare: 60000, material: 50000, reserve: 47500,
        rate0: 700000, rate1: 900000, rate2: 350000, rate3: 500000});
      const after = usable ? sum(usable.rows.filter(r => r.parent).map(r => Math.min(r.applied, r.need ?? r.applied))) : nowBilled;
      const hires = usable ? proposal.hires : 0;
      const extraCost = hires * unit.cost + (usable ? n(s.fixed) : 0);
      const vat = v => Math.floor(v * .1 + 1e-9);
      $('.pc-pnl').innerHTML = table(['구분', '지금 지분', '지분안 적용', '증감'], [
        ['적용 인원', nowBilled + '명', after + '명', (after - nowBilled) + '명'],
        ['월 용역 매출 (VAT 별도)', won(nowBilled * price), won(after * price), signed((after - nowBilled) * price)],
        ['청구액 (VAT 포함)', won(nowBilled * price + vat(nowBilled * price)), won(after * price + vat(after * price)), '–'],
        ['추가 인건비·고정비', won(0), won(extraCost), signed(extraCost)],
        ['매출 − 추가 비용', won(nowBilled * price), won(after * price - extraCost), signed((after - nowBilled) * price - extraCost)],
      ]) + `<p>${!usable ? '지분안이 성립하면 오른쪽에 반영합니다. ' : ''}신규 1명 월 비용 ${won(unit.cost)} (시급 ${won(hourly)}, 4대보험·퇴직·복리후생 포함 추정).
        기존 인건비·운영비와 고용장려금, 법인세는 넣지 않았습니다.</p>`;
    }
    const minimumMonthly = (minimumHourly(Number(month.slice(0, 4))) ?? minimumHourly(2027)) * 209;
    const levyRows = (usable ? usable.rows : now).filter(h => h.parent && h.staffTotal > 0).map(h => {
      const count = Math.min(h.applied, h.need ?? h.applied);
      const input = {staff: h.staffTotal, base: common.base, rate: dutyRate(month), minimumMonthly};
      const saving = levy({...input, employed: h.employed || 0}) - levy({...input, employed: (h.employed || 0) + count});
      const supply = count * price;
      return [esc(h.name), count + '명', won(saving), won(supply), signed(saving - supply), signed(saving - supply - Math.floor(supply * .1 + 1e-9))];
    });
    $('.pc-levy').innerHTML = (levyRows.length ? table(['모회사', '산입', '부담금 절감', '용역비(VAT 별도)', '절감 − 공급가', '절감 − 청구액'], levyRows)
      : '<p>상시근로자를 넣은 모회사만 계산합니다.</p>')
      + `<p>의무고용률 ${dutyRate(month)}% · 상시 100명 미만은 납부 대상이 아닙니다. 위 ‘부담기초액’을 그 해 값으로 넣으세요. VAT 공제와 부담금의 비용 처리는 세무 확인이 필요합니다. 절감액은 태장 매출이 아닙니다.</p>`;

    // 6. 2호
    const limits = {capacity: n(s.capacity), maxCompanies: n(s.maxCompanies), lead: Math.floor(n(s.lead)), today};
    if (!limits.capacity && !limits.maxCompanies) {
      $('.pc-second').innerHTML = '<p>1호가 받을 수 있는 최대 실인원이나 기업 수를 넣으면 2호 착수 월을 계산합니다.</p>';
    } else {
      const site = secondSite(rows, limits);
      const why = site.row ? [limits.capacity && site.row.heads > limits.capacity ? `필요 실인원 ${site.row.heads}명 > ${limits.capacity}명` : '',
        limits.maxCompanies && site.row.companies > limits.maxCompanies ? `참여 기업 ${site.row.companies}곳 > ${limits.maxCompanies}곳` : ''].filter(Boolean).join(', ') : '';
      const message = [
        '입력한 계획은 1호에서 감당할 수 있습니다.',
        site.over ? `<b>${site.over}</b>에 1호 한도를 넘습니다(${why}). <b>${site.start}</b>에는 2호 준비를 시작하세요.` : '1호 한도에 가깝습니다(실인원이 80% 이상이거나 기업 수가 한도에 찼습니다).',
        `<b>${site.over}</b>에 1호 한도를 넘습니다(${why}). 준비 기간을 감안하면 <b>지금 착수</b>해야 합니다(역산 ${site.start}).`,
        `<b>이미 1호 한도를 넘었습니다</b>(${why}). 2호가 필요합니다.`,
      ][site.level];
      const second = minimumHourly(Number(month.slice(0, 4))) && worker({hours: 3, days: 5, wage: minimumHourly(Number(month.slice(0, 4))), pension: 5,
        health: 3.595, care: 13.9, employment: 1.15, accident: 1, welfare: 60000, material: 50000, reserve: 47500, rate0: 0, rate1: 0, rate2: 0, rate3: 0});
      $('.pc-second').innerHTML = `<p class="${site.level >= 2 ? 'pc-bad' : 'pc-good'}">${message}</p>`
        + (second ? `<p>2호 최소 규모(중증 10명, 3시간×5일) 월 손익 추정: 매출 ${won(20 * price)} − 인건비 ${won(10 * second.cost)} − 고정비 ${n(s.newFixed) ? won(n(s.newFixed)) : '(미입력)'} = <b>${signed(20 * price - 10 * second.cost - n(s.newFixed))}</b>. 20명이 모두 모회사에 산입될 때의 값입니다.</p>` : '')
        + '<p>2호는 그 자체로 장애인 10명 이상, 상시의 30% 이상이어야 합니다. 별개 사업장 인정 조건은 공단에 확인하세요. 지분이 모자란 것은 2호 사유가 아닙니다.</p>';
    }
  }

  const render = () => { draw(); refresh(); };
  const move = next => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(next)) { month = next; removing = null; render(); } };
  function update(change) {
    doc = {...setValue(base, doc, month, change), settings: doc.settings};
  }

  view.addEventListener('input', event => {
    const {g: group, k: name, id} = event.target.dataset;
    if (!group) return;
    const raw = event.target.type === 'checkbox' ? event.target.checked : event.target.value.trim();
    if (group === 'settings') doc.settings = {...doc.settings, [name]: raw};
    else {
      let value = raw;
      if (name !== 'name' && name !== 'farmer') {
        const whole = !['rate', 'limit', 'min'].includes(name);
        value = raw === '' ? (['cap', 'limit', 'need'].includes(name) ? null : 0)
          : Math.max(0, whole ? Math.floor(Number(raw)) || 0 : Number(raw) || 0);
      }
      update({group, id, key: name, value});
    }
    persist(); refresh();
  });
  view.addEventListener('change', event => {
    if (event.target.name === 'month') return move(event.target.value);
    if (event.target.type !== 'file' || !event.target.files[0]) return;
    event.target.files[0].text().then(text => { doc = readDoc(text); removing = null; persist(); render(); })
      .catch(() => { $('.pc-saved').textContent = '이 파일은 불러올 수 없습니다. 이 계산기에서 내보낸 파일을 고르세요.'; });
    event.target.value = '';
  });
  view.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    const {step, act, remove, confirm: confirmed, month: chosen} = target.dataset;
    if (step) return move(addMonths(month, Number(step)));
    if (chosen) return move(chosen);
    if (act === 'clear') delete doc.changes[month];
    else if (act === 'reset') {
      if (!window.confirm('이 브라우저에 저장한 월별 변경을 모두 지우고 처음 상태로 돌아갈까요?')) return;
      doc = preset();
      try { storage?.removeItem(key); } catch { /* 저장할 수 없는 브라우저 */ }
      saved = false; removing = null; return render();
    } else if (act === 'export') {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 1)], {type: 'application/json'}));
      link.download = `태장_주주정원_계획_${today}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      return;
    } else if (act === 'apply') {
      const {plan} = planFor(stateAt(base, doc, month));
      if (!plan?.feasible) return;
      for (const row of plan.rows) update({group: 'holders', id: row.id, key: 'shares', value: row.planned});
      update({group: 'common', key: 'issued', value: plan.total});
    } else if (remove !== undefined) {
      removing = remove;
      return draw(), refresh();
    } else if (confirmed !== undefined) {
      if (confirmed) {
        const state = stateAt(base, doc, month), leaving = state.holders.find(h => h.id === confirmed);
        const heir = state.holders.find(h => h.id === $('.pc-heir')?.value);
        if (leaving && heir) {
          update({group: 'holders', id: heir.id, key: 'shares', value: heir.shares + leaving.shares});
          update({group: 'holders', id: leaving.id, key: 'shares', value: 0});
          update({group: 'holders', id: leaving.id, key: 'gone', value: true});
        }
      }
      removing = null;
    } else if (target.matches('.pc-add,.pc-add-person')) {
      const parent = target.matches('.pc-add'), id = 'x' + (doc.added.length + 1) + '-' + Date.now().toString(36);
      const count = doc.added.filter(h => h.parent === parent).length + 1;
      doc.added.push(parent ? {id, name: `신규 ${count}`, parent, shares: 0, need: null, cap: null, limit: null}
        : {id, name: `개인 ${count}`, parent, shares: 0, min: 0, farmer: false});
      if (parent) update({group: 'holders', id, key: 'need', value: 1});
    } else return;
    persist(); render();
  });
  render();
}
