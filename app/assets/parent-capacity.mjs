// 주주·정원 계산 화면. 값은 화면을 열 때 받은 월 자료에서 시작하며 저장하지 않는다.
import {PAR, creditOf, certification, current, allocate, requiredCredit, minimumTotal, secondSite, scenarios} from './parent-capacity-core.mjs';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = n => Math.round(n).toLocaleString('ko-KR');
const won = n => num(n) + '원';
const pct = n => n.toFixed(2) + '%';

// 월 자료(모회사 지분·적용 인원)를 계산 입력으로 바꾼다. 개인 주주는 합산해 한 줄로 둔다.
export function fromMonthly(common, companies, project) {
  const total = 10000;
  const parents = companies.map(c => {
    const shares = Math.round(Number(c.share) * total / 100);
    const applied = c.enabled ? project(common, c).appliedHeadcount : 0;
    return {name: c.name, parent: true, shares, need: applied, cap: Number(c.cap), limit: null, from: ''};
  });
  const rest = Math.max(0, total - parents.reduce((a, p) => a + p.shares, 0));
  return {
    month: `${common.year}-${String(common.month).padStart(2, '0')}`,
    staff: {severe: common.severe, severeShort: 0, mildF: common.mildF, mildM: common.mildM, others: 0},
    price: Math.floor(common.base * common.rate / 100 + 1e-9),
    holders: [{name: '개인·기타 합계', parent: false, shares: rest, keep: 11}, ...parents],
  };
}

export function mountCapacity(root, initial) {
  const holders = initial.holders.map(h => ({...h}));
  const staff = {...initial.staff};
  const view = document.createElement('div');
  view.className = 'parent-cap';
  const field = (name, label, value, attrs = 'type="number" min="0" step="1"') =>
    `<label class="mcd-field"><span>${label}</span><input name="${name}" value="${esc(value)}" ${attrs}></label>`;
  view.innerHTML = `
    <section class="mcd-panel">
      <h3>1. 태장 인원 (${esc(initial.month)} 기준)</h3>
      <div class="pc-grid">
        ${field('severe', '중증 월 60시간 이상', staff.severe)}
        ${field('severeShort', '중증 60시간 미만', staff.severeShort)}
        ${field('mildF', '경증 여성', staff.mildF)}
        ${field('mildM', '경증 남성', staff.mildM)}
        ${field('others', '비장애 상시근로자', staff.others)}
        ${field('design', '최소 유지할 산정 인원 (지분 설계 기준)', initial.design ?? '', 'type="number" min="1" step="1" placeholder="현재 산정 인원"')}
      </div>
      <p class="pc-staff"></p>
    </section>
    <section class="mcd-panel">
      <h3>2. 주주명부와 모회사 목표</h3>
      <div class="pc-scroll"><table class="pc-input">
        <thead><tr><th>주주</th><th>구분</th><th>보유 주식</th><th>목표 인원</th><th>계약 상한</th><th>지분 상한 %</th><th>개인 최소 %</th><th>적용 시작월</th><th></th></tr></thead>
        <tbody></tbody>
      </table></div>
      <p><button type="button" class="button pc-add">＋ 신규 모회사</button></p>
      <div class="pc-now"></div>
    </section>
    <section class="mcd-panel">
      <h3>3. 최적 지분과 자본금</h3>
      <div class="pc-grid">
        <label class="mcd-field"><span>기존 모회사 지분</span><select name="mode">
          <option value="keep">현재 비율 유지 (모자라면 올림)</option>
          <option value="min">목표에 필요한 최소치</option></select></label>
        ${field('capital', '계획 자본금 (원)', 100000000, 'type="number" min="1000000" step="100000"')}
        ${field('personMin', '개인 지분 합계 최소 %', 10, 'type="number" min="0" max="100" step="0.1"')}
        ${field('price', '1인 월 용역비 (원, VAT 별도)', initial.price)}
      </div>
      <div class="pc-plan" aria-live="polite"></div>
    </section>
    <section class="mcd-panel">
      <h3>4. 산정 인원별 비교</h3>
      <div class="pc-grid">${field('compare', '비교할 산정 인원 (쉼표로 구분)', '', 'type="text" inputmode="numeric" maxlength="60" placeholder="기준, +2, +4, +6"')}</div>
      <div class="pc-compare" aria-live="polite"></div>
    </section>
    <section class="mcd-panel">
      <h3>5. 태장 2호 시점</h3>
      <div class="pc-grid">
        ${field('capacity', '1호가 운영할 수 있는 최대 산정 인원', '', 'type="number" min="1" step="1" placeholder="직접 입력"')}
        ${field('lead', '2호 준비 기간 (개월)', 6)}
      </div>
      <div class="pc-second" aria-live="polite"></div>
    </section>
    <p class="pc-note">산입 인원은 산정 인원 × 지분율에서 소수점을 버린 값입니다. 중증 60시간 이상은 2명으로 셉니다.
      계약 전에는 적용월·인정 인원·지분 조건을 공단에 확인하고, 증자·양수도는 정관과 법무·세무 검토를 거치세요.
      농업회사법인은 비농업인 출자 한도가 있어 농업인 주주의 지분을 따로 확인해야 합니다. 입력값은 저장되지 않습니다.</p>`;
  root.replaceChildren(view);
  const $ = s => view.querySelector(s);
  const value = name => view.querySelector(`[name="${name}"]`).value.trim();
  const number = (name, fallback = 0) => value(name) === '' ? fallback : Math.max(0, Number(value(name)) || 0);

  function drawRows() {
    $('.pc-input tbody').innerHTML = holders.map((h, i) => {
      const cell = (key, attrs, on = true) => on
        ? `<td><input data-i="${i}" data-k="${key}" value="${esc(h[key] ?? '')}" aria-label="${esc(h.name)} ${key}" ${attrs}></td>`
        : '<td>–</td>';
      const n = 'type="number" min="0" step="1"';
      return `<tr>${cell('name', 'type="text" maxlength="40"')}<td>${h.parent ? '모회사' : '개인'}</td>
        ${cell('shares', n)}${cell('need', n, h.parent)}${cell('cap', n + ' placeholder="없음"', h.parent)}
        ${cell('limit', 'type="number" min="0" max="100" step="0.1" placeholder="없음"', h.parent)}
        ${cell('keep', 'type="number" min="0" max="100" step="0.1"', !h.parent)}${cell('from', 'type="month"', h.parent)}
        <td><button type="button" data-remove="${i}" aria-label="${esc(h.name)} 삭제">삭제</button></td></tr>`;
    }).join('');
  }

  const table = (head, rows) => `<div class="pc-scroll"><table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map((c, i) => i ? `<td>${c}</td>` : `<th>${c}</th>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const tiles = items => `<div class="pc-tiles">${items.map(([k, v]) => `<div><small>${k}</small><strong>${v}</strong></div>`).join('')}</div>`;

  function render() {
    for (const key of Object.keys(staff)) staff[key] = Math.floor(number(key));
    const credit = creditOf(staff), design = Math.floor(number('design', credit)) || credit;
    const cert = certification(staff);
    $('.pc-staff').innerHTML = `현재 산정 인원 <b>${num(credit)}명</b> · 실제 장애인 ${cert.disabled}명 · 상시 ${cert.staff}명
      · 10명 이상 ${cert.enough ? '충족' : '<b class="pc-bad">미달</b>'} · ${!staff.others ? '장애인·중증 비율은 비장애 상시근로자를 넣으면 확인합니다'
        : `장애인 30% ${cert.ratio ? '충족' : '<b class="pc-bad">미달</b>'}${cert.heavyRatio === null ? ''
          : ` · 중증 15% ${cert.heavyRatio ? '충족' : '<b class="pc-bad">미달</b>'}`}`}`;

    const before = holders.reduce((a, h) => a + h.shares, 0);
    const parents = holders.filter(h => h.parent);
    if (!before || !parents.length) {
      $('.pc-now').innerHTML = '<p class="pc-bad">주주의 보유 주식을 입력하세요.</p>';
      $('.pc-plan').replaceChildren(); $('.pc-compare').replaceChildren(); $('.pc-second').replaceChildren(); return;
    }
    const price = number('price');
    const now = current(holders, credit);
    const nowApplied = now.reduce((a, h) => a + h.applied, 0);
    $('.pc-now').innerHTML = `<h4>지금 주주명부로 고용 인정 가능한 인원</h4>` + table(
      ['주주', '지분', '산입 가능', '계약 상한 적용', '이 인원이 유지되는 최저 산정', '1명 늘어나는 산정'],
      now.map(h => [esc(h.name), pct(h.pct), h.parent ? h.counted + '명' : '–', h.parent ? h.applied + '명' : '–',
        h.keepAt ? h.keepAt + '명' : '–', h.nextAt ? h.nextAt + '명' : '–']))
      + `<p>모회사 합계 <b>${nowApplied}명</b> · 월 용역비 ${won(nowApplied * price)} (VAT 별도)</p>`;

    const options = {mode: value('mode'), personMin: number('personMin'), total: Math.round(number('capital') / PAR)};
    const plan = allocate(holders, {...options, credit: design});
    const required = requiredCredit(holders, options);
    const smallest = minimumTotal(holders, {...options, credit: design});
    const gap = required === null ? null : Math.max(0, Math.max(required, design) - credit);
    const applied = plan.rows.reduce((a, r) => a + r.applied, 0);
    const demand = parents.reduce((a, h) => a + (h.need || 0), 0);
    const short = plan.rows.filter(r => r.parent && r.applied < (r.need || 0));
    const ok = plan.feasible && !short.length;
    const reasons = [...plan.reasons, ...short.map(r => r.cap !== null && r.cap < r.need
      ? `${r.name}: 계약 상한 ${r.cap}명을 올려야 ${r.need}명이 됩니다` : `${r.name}: ${r.need}명에 못 미칩니다`)];
    $('.pc-plan').innerHTML = tiles([
      ['목표 합계', demand + '명'],
      ['목표를 채우는 최소 산정 인원', required === null ? '지분 조건상 불가' : required + '명'],
      ['추가 채용 (중증 60시간 이상)', gap === null ? '–' : gap ? Math.ceil(gap / 2) + '명' : '필요 없음'],
      ['양수도 없이 가능한 최소 자본금', smallest === null ? '불가' : won(smallest * PAR)],
    ]) + `<p class="${ok ? 'pc-good' : 'pc-bad'}">${ok
      ? `산정 ${design}명 · 자본금 ${won(plan.total * PAR)}로 목표를 모두 채웁니다.`
      : `산정 ${design}명 · 자본금 ${won(plan.total * PAR)}에서 확인할 것: ${reasons.map(esc).join(' / ')}`}</p>`
      + table(['주주', '현재 주식', '계획 주식', '계획 지분', '산입', '납입·매입', '양도'],
        plan.rows.map(r => [esc(r.name), num(r.shares), num(r.planned), pct(r.pct), r.parent ? r.applied + '명' : '–',
          r.delta > 0 ? won(r.delta * PAR) : '–', r.delta < 0 ? num(-r.delta) + '주' : '–']))
      + `<p>신주 발행 ${num(Math.max(0, plan.issue))}주 (${won(Math.max(0, plan.issue) * PAR)}) · 구주 양도 ${num(plan.transfer)}주
        · 계획 월 용역비 ${won(applied * price)} (VAT 별도) · 액면 ${won(PAR)} 발행 가정</p>`;

    const typed = value('compare').split(/[^0-9]+/).map(Number).filter(n => n > 0 && n <= 2000);
    const credits = [...new Set(typed.length ? typed : [design, design + 2, design + 4, design + 6])].slice(0, 8);
    const cases = scenarios(holders, plan, credits);
    const index = holders.map((h, i) => i).filter(i => holders[i].parent);
    const compare = (title, key, unit, money) => `<h4>${title}</h4>` + table(['모회사', ...credits.map(n => `산정 ${n}명`)], [
      ...index.map(i => [esc(holders[i].name), ...cases.map(c => key === 'needPct'
        ? (c.rows[i].needPct ? pct(c.rows[i].needPct) : '–') : c.rows[i][key] + unit)]),
      ['합계', ...cases.map(c => {
        const total = index.reduce((a, i) => a + c.rows[i][key], 0);
        return key === 'needPct' ? pct(total) : total + unit;
      })],
      ...(money ? [['월 용역비', ...cases.map(c => won(index.reduce((a, i) => a + c.rows[i][key], 0) * price))]] : []),
    ]);
    $('.pc-compare').innerHTML = compare('지금 지분을 그대로 두면', 'now', '명', true)
      + compare('3번 계획 지분이면', 'planned', '명', true)
      + compare('목표를 채우는 데 필요한 최소 지분', 'needPct', '', false);

    const capacity = number('capacity');
    if (!capacity) {
      $('.pc-second').innerHTML = `<p>1호 최대 인원을 넣으면 2호 착수 시점을 계산합니다. 지분은 남아도 인원을 더 뽑을 수 없는 달이 2호가 필요한 달입니다.</p>`;
      return;
    }
    const site = secondSite(holders, options, {capacity, lead: Math.floor(number('lead')), month: initial.month});
    $('.pc-second').innerHTML = `<p class="${site.over ? 'pc-bad' : 'pc-good'}">${site.over
      ? (site.shortfall === null ? `${site.over}부터 지분 조건상 1호에서 목표를 채울 수 없습니다. ` : `${site.over}부터 1호 한도를 산정 ${site.shortfall}명 넘습니다. `)
        + (site.start <= initial.month ? `준비 기간을 감안하면 <b>지금 착수</b>해야 합니다(역산 ${site.start}).` : `<b>${site.start}</b>에는 2호 준비를 시작해야 합니다.`)
      : '입력한 목표는 1호에서 감당할 수 있습니다.'}</p>`
      + table(['적용월', '목표 합계', '필요 산정 인원', '1호 여유'], site.steps.map(s =>
        [s.month, s.demand + '명', s.required === null ? '불가' : s.required + '명',
          s.required === null ? '–' : (capacity - s.required) + '명']))
      + `<p>2호는 그 자체로 장애인 10명 이상이 필요합니다. 넘치는 인원이 적으면 1호 한도 확대를 먼저 검토하세요.</p>`;
  }

  view.addEventListener('input', event => {
    const {i, k} = event.target.dataset;
    if (k) {
      const raw = event.target.value.trim();
      holders[i][k] = k === 'name' || k === 'from' ? raw
        : raw === '' ? (k === 'cap' || k === 'limit' ? null : 0)
        : Math.max(0, k === 'shares' || k === 'need' || k === 'cap' ? Math.floor(Number(raw)) || 0 : Number(raw) || 0);
    }
    render();
  });
  view.addEventListener('change', event => { if (event.target.name === 'mode') render(); });
  view.addEventListener('click', event => {
    const remove = event.target.dataset.remove;
    if (remove !== undefined) holders.splice(Number(remove), 1);
    else if (event.target.matches('.pc-add')) {
      holders.push({name: `신규 ${holders.filter(h => h.parent && !h.shares).length + 1}`, parent: true, shares: 0, need: 1, cap: null, limit: null, from: ''});
    } else return;
    drawRows(); render();
  });
  drawRows(); render();
}
