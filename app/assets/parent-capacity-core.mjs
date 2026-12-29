// 주주 지분·산입 인원·자본금·월별 계획 계산. 화면과 무관한 순수 계산만 둔다.
// 산입 인원 = 태장 산정 인원 × 지분율, 소수점 버림(장애인고용촉진 및 직업재활법 제22조).
// 한 곳이 50%를 넘으면 나머지 모회사 몫을 뺀 인원이 그 지배사업주 몫이다(같은 조 단서).
// 지분 비교는 반올림 오차가 없도록 모두 정수 곱셈으로 한다. 상한·최소는 0.01%, 직접 지정은 0.001% 단위다.

export const PAR = 1000;
const MAX_CREDIT = 2000;
const sum = xs => xs.reduce((a, b) => a + b, 0);
const ceilDiv = (a, b) => Math.ceil(a / b);
const bp = pct => Math.round(pct * 100);
const pctShares = (total, pct) => ceilDiv(total * bp(pct), 10000);
const has = v => v !== null && v !== undefined;
const appliedOf = (h, counted) => has(h.cap) ? Math.min(counted, h.cap) : counted;

export function creditOf({severe = 0, severeShort = 0, mildF = 0, mildM = 0}, round = Math.floor) {
  return severe * 2 + severeShort + mildF + round(mildM / 2);
}

export const headsOf = ({severe = 0, severeShort = 0, mildF = 0, mildM = 0}) => severe + severeShort + mildF + mildM;

// 인증 유지 기준. 2배 산정 없이 실제 머릿수로 보므로 통과하면 안전한 쪽이다.
export function certification(staffCounts) {
  const {severe = 0, severeShort = 0, others = 0} = staffCounts;
  const heavy = severe + severeShort, disabled = headsOf(staffCounts), staff = disabled + others;
  // '몇 % 이상' 기준이라 끝수는 올린다. 끝수 처리를 원문으로 확인하지 못해 모자람을 놓치지 않는 쪽을 쓴다.
  const heavyNeed = staff < 100 ? Math.ceil(staff * 15 / 100)
    : staff < 300 ? Math.ceil(staff / 10) + 5 : Math.ceil(staff * 5 / 100) + 20;
  return {
    staff, disabled, heavy, heavyNeed,
    enough: disabled >= 10,
    ratio: staff > 0 && disabled * 100 >= staff * 30,
    heavyRatio: heavy >= heavyNeed,
  };
}

export function countedOf(credit, shares, total, parentFlags) {
  const counted = shares.map((s, i) => parentFlags[i] && total > 0 ? Math.floor(credit * s / total) : 0);
  const dominant = shares.findIndex((s, i) => parentFlags[i] && s * 2 > total);
  if (dominant >= 0) counted[dominant] = Math.max(0, credit - sum(counted.filter((_, i) => i !== dominant)));
  return counted;
}

export const issuedOf = (holders, issued) => issued > 0 ? issued : sum(holders.map(h => h.shares));

// 지금 주주명부로 인정되는 인원과, 유지되는 최저 산정 인원·1명 늘어나는 산정 인원(모두 계약 상한 적용 기준).
export function current(holders, credit, issued) {
  const total = issuedOf(holders, issued);
  const flags = holders.map(h => h.parent), shares = holders.map(h => h.shares);
  const counted = countedOf(credit, shares, total, flags);
  const first = (i, want) => {
    for (let c = 1; c <= MAX_CREDIT; c++) {
      if (appliedOf(holders[i], countedOf(c, shares, total, flags)[i]) >= want) return c;
    }
    return null;
  };
  return holders.map((h, i) => {
    const applied = appliedOf(h, counted[i]);
    const live = h.parent && h.shares > 0;
    return {
      ...h, pct: total ? h.shares * 100 / total : 0, counted: counted[i], applied,
      keepAt: live && applied > 0 ? first(i, applied) : null,
      nextAt: live && !(has(h.cap) && applied >= h.cap) ? first(i, applied + 1) : null,
    };
  });
}

// total 주 안에서 개인 주주의 몫을 정한다. 지금 주식과 최소 % 중 큰 쪽을 지키고, 남는 주식은 지금 비율대로
// (taker를 정하면 그 사람에게), 모자라면 최소 %를 넘는 개인들이 그 초과분에 비례해 양도한다. 행 순서와 무관하다.
// 개인이 고정한 몫은 잔여 배분과 부족분 차감 양쪽에서 제외한다.
const fixedShares = (p, total) => ceilDiv(total * Math.round(p.fixedPct * 1000), 100000);
function splitPersons(persons, available, total, taker) {
  const free = persons.filter(p => !has(p.fixedPct));
  if (free.length !== persons.length) {
    const shares = persons.map(p => has(p.fixedPct) ? fixedShares(p,total) : 0);
    const rest = splitPersons(free,available - sum(shares),total,taker);
    let next = 0;
    persons.forEach((p,i) => { if (!has(p.fixedPct)) shares[i] = rest.shares[next++]; });
    return {shares, left:rest.left};
  }
  const floor = persons.map(p => pctShares(total, p.min ?? 0));
  const shares = persons.map((p, i) => Math.max(p.shares, floor[i]));
  let gap = available - sum(shares);
  const order = persons.map((p, i) => i).sort((a, b) =>
    persons[b].shares - persons[a].shares || String(persons[a].id ?? persons[a].name).localeCompare(String(persons[b].id ?? persons[b].name)));
  if (gap > 0 && persons.length) {
    const chosen = persons.findIndex(p => p.id === taker), all = sum(persons.map(p => p.shares));
    if (chosen >= 0 || !all) shares[chosen >= 0 ? chosen : order[0]] += gap;
    else {
      // 전체를 지금 비율로 나누되, 하한에 걸린 사람은 하한에 고정하고 나머지끼리 다시 나눈다.
      const low = shares.slice(), fixed = new Set();
      for (;;) {
        const open = order.filter(i => !fixed.has(i)), weight = sum(open.map(i => persons[i].shares));
        const pool = available - sum([...fixed].map(i => low[i]));
        const next = new Map(open.map(i => [i, weight ? Math.floor(pool * persons[i].shares / weight) : 0]));
        const under = open.filter(i => next.get(i) < low[i]);
        if (under.length) { under.forEach(i => fixed.add(i)); continue; }
        let rest = pool - sum([...next.values()]);
        for (const i of open) { shares[i] = next.get(i) + (rest > 0 ? 1 : 0); rest--; }
        for (const i of fixed) shares[i] = low[i];
        break;
      }
    }
    gap = 0;
  } else if (gap < 0) {
    const room = shares.map((s, i) => s - floor[i]), all = sum(room), lack = -gap;
    if (all > 0) {
      const cut = room.map(r => Math.floor(r * Math.min(lack, all) / all));
      let rest = Math.min(lack, all) - sum(cut);
      for (const i of order) {
        if (rest > 0 && cut[i] < room[i]) { cut[i]++; rest--; }
      }
      cut.forEach((c, i) => { shares[i] -= c; });
      gap = -(lack - Math.min(lack, all));
    }
  }
  return {shares, left: gap};
}

/**
 * 목표 인원을 채우는 주식 배분.
 * holders: {id, name, parent, shares(현재), need(목표, null=미정·지분 유지), cap(계약 상한|null),
 *           limit(지분 상한 %|null), min(개인 최소 %), farmer}
 * ceiling: 회사별 limit이 없을 때 쓰는 지분 상한 %(0이면 없음). 이때는 지금 가진 지분율은 상한을 넘어도 인정하고 늘리는 것만 막는다.
 * 회사별로 직접 정한 limit은 그대로 지킨다.
 * mode 'keep': 기존 모회사는 지금 지분율을 지키고 모자라면 올린다. 'min': 목표에 꼭 필요한 만큼만.
 * 증자할 때는 어느 모회사도 지금 가진 주식 수보다 줄지 않는다(지분율만 낮아진다).
 */
export function allocate(holders, {credit, total, mode = 'keep', personMin = 10, taker, issued, ceiling = 0}) {
  const before = issuedOf(holders, issued);
  const shareReasons = [], capReasons = [];
  const planned = holders.map(h => {
    if (!h.parent) return 0;
    if (has(h.cap) && has(h.need) && h.need > h.cap) capReasons.push(`${h.name}: 계약 상한 ${h.cap}명을 ${h.need}명 이상으로 올려야 합니다`);
    const need = h.need > 0 ? (credit > 0 ? ceilDiv(h.need * total, credit) : Infinity) : 0;
    const held = (mode === 'keep' || !has(h.need)) && before ? ceilDiv(h.shares * total, before) : 0;
    // 직접 지정은 자동 인수량보다 우선한다. 필요한 인원과 계약 상한은 별도로 검증한다.
    const value = has(h.targetPct) ? ceilDiv(total * Math.round(h.targetPct * 1000), 100000)
      : Math.max(need, held, total > before ? h.shares : 0);
    const limit = has(h.limit) ? h.limit : ceiling || null;
    const holding = before ? ceilDiv(h.shares * total, before) : 0;
    const kept = !has(h.targetPct) && !has(h.limit) && value <= Math.max(holding, h.shares);
    if (has(limit) && value * 10000 > total * bp(limit) && !kept) shareReasons.push(`${h.name}: 지분 상한 ${limit}% 초과`);
    return value;
  });
  const personIndex = holders.map((h, i) => i).filter(i => !holders[i].parent);
  const split = splitPersons(personIndex.map(i => holders[i]), total - sum(planned), total, taker);
  personIndex.forEach((i, k) => { planned[i] = split.shares[k]; });
  if (split.left < 0) shareReasons.push('지분이 100%를 넘습니다');
  else if (split.left > 0) shareReasons.push('남는 주식을 인수할 개인 주주가 없습니다');
  const persons = sum(personIndex.map(i => planned[i]));
  if (persons * 10000 < total * bp(personMin)) shareReasons.push(`개인 지분 합계가 ${personMin}% 미만입니다`);
  const flags = holders.map(h => h.parent);
  const counted = countedOf(credit, planned.map(s => Math.min(s, total)), total, flags);
  const rows = holders.map((h, i) => ({
    ...h, planned: planned[i], pct: total ? planned[i] * 100 / total : 0, delta: planned[i] - h.shares,
    counted: counted[i], applied: appliedOf(h, counted[i]),
  }));
  for (const r of rows) {
    if (r.parent && r.need > 0 && r.counted < r.need && !shareReasons.length) shareReasons.push(`${r.name}: ${r.need}명에 못 미칩니다`);
  }
  return {
    feasible: !shareReasons.length && !capReasons.length, reasons: [...shareReasons, ...capReasons],
    shareReasons, capReasons, rows, total,
    issue: total - before,
    transfer: sum(rows.map(r => Math.max(0, -r.delta))),
  };
}

// 지분 조건을 모두 만족하는 가장 적은 산정 인원(계약 상한은 협의 사항이라 따로 본다).
export function requiredCredit(holders, options, max = MAX_CREDIT) {
  const ok = credit => !allocate(holders, {...options, credit}).shareReasons.length;
  // 잔여 인수자가 없으면 필요 주식이 줄어 100%를 지나칠 수 있다.
  // 잔여가 생긴 구간은 제외하고, 정확히 맞는 최소 인원을 마지막에 검증한다.
  if (holders.every(h => h.parent || has(h.fixedPct))) {
    let low = 1, high = max;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      const plan = allocate(holders, {...options, credit:mid});
      if (!plan.shareReasons.length || sum(plan.rows.map(r => r.planned)) < plan.total) high = mid;
      else low = mid + 1;
    }
    return low <= max && ok(low) ? low : null;
  }
  if (!ok(max)) return null;
  let low = 1, high = max;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (ok(mid)) high = mid; else low = mid + 1;
  }
  return low;
}

// 구주 양도 없이 신주 발행만으로 배분이 되는 가장 작은 발행 주식 수(100주 단위).
export function minimumTotal(holders, options) {
  const before = issuedOf(holders, options.issued);
  if (!(before > 0)) return null;
  const top = before * 1000, fine = before + 500000;
  const last = allocate(holders, {...options, total: top});
  if (!last.feasible || last.transfer) return null;
  for (let total = before; total < top; total += total < fine ? 100 : Math.ceil(total / 2000) * 100) {
    const plan = allocate(holders, {...options, total});
    if (plan.feasible && plan.transfer === 0) return total;
  }
  return top;
}

// 산정 인원이 달라질 때 회사별 적용 인원: 지금 지분 그대로, 계획 지분 고정, 목표에 필요한 최소 지분.
export function scenarios(holders, plan, credits, issued) {
  const total = issuedOf(holders, issued), flags = holders.map(h => h.parent);
  return credits.map(credit => {
    const now = countedOf(credit, holders.map(h => h.shares), total, flags);
    const planned = countedOf(credit, plan.rows.map(r => r.planned), plan.total, flags);
    return {
      credit,
      rows: holders.map((h, i) => ({
        now: appliedOf(h, now[i]),
        planned: appliedOf(h, planned[i]),
        needPct: h.parent && h.need > 0 ? ceilDiv(h.need * plan.total, credit) * 100 / plan.total : 0,
      })),
    };
  });
}

export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const index = y * 12 + (m - 1) + n;
  return `${Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, '0')}`;
}

export function monthRange(from, to) {
  const list = [];
  for (let m = from; m <= to && list.length < 120; m = addMonths(m, 1)) list.push(m);
  return list;
}

// ── 월별 계획 ────────────────────────────────────────────────
// base: 월 자료에서 온 시작 상태 {month, staff, common, holders}
// doc:  사용자가 바꾼 것만 저장 {added: [holder], changes: {'2027-01': {staff, common, holders: {id: {항목: 값}}, register}}}
// register(지분 확정)는 그 달의 주주명부 전체와 채용 전제를 한 덩어리로 둔다: {issued, shares: {id: 주}, staff?, credit?, hires}
// 어느 달의 상태 = base + 그 달까지의 변경을 순서대로 적용. 바꾼 달부터 다음 달들이 이어받는다.
export const emptyDoc = () => ({added: [], changes: {}});

export function stateAt(base, doc, month) {
  const state = {
    month,
    staff: {...base.staff},
    shortHires: 0,
    common: {...base.common},
    holders: [...base.holders, ...doc.added].map(h => ({...h})),
  };
  // 12월 합산 명부는 바로 다음 달에 기록된 증자 전 보유 주식이 정확히 맞을 때만 분리한다.
  if (month === '2026-12' && base.month === month && !doc.changes[month]?.register) {
    const opening = doc.changes['2027-01']?.holders;
    const pool = state.holders.find(h => h.id === 'persons' && !h.parent);
    const owners = state.holders.filter(h => !h.parent && opening?.[h.id]?.shares > 0);
    if (pool && owners.includes(pool) && owners.length > 1 &&
        owners.every(h => (h === pool || h.shares === 0) && opening[h.id].name?.trim() && Number.isSafeInteger(opening[h.id].shares)) &&
        sum(owners.map(h => opening[h.id].shares)) === pool.shares) {
      for (const h of owners) {
        h.shares = opening[h.id].shares;
        h.name = opening[h.id].name;
      }
    }
  }
  for (const key of Object.keys(doc.changes).sort()) {
    if (key > month) break;
    const change = doc.changes[key];
    Object.assign(state.staff, change.staff);
    state.shortHires = Math.min(state.shortHires, state.staff.severeShort || 0);
    Object.assign(state.common, change.common);
    for (const h of state.holders) Object.assign(h, change.holders?.[h.id]);
    const register = change.register;
    if (register) {
      state.common.issued = register.issued;
      for (const h of state.holders) if (h.id in register.shares) h.shares = register.shares[h.id];
      // 확정할 때 전제한 채용 인원은 그보다 적게 잡히지 않는다.
      state.shortHires += Math.max(0, (register.staff?.severeShort || 0) - (state.staff.severeShort || 0));
      for (const [k, v] of Object.entries(register.staff || {})) state.staff[k] = Math.max(state.staff[k] || 0, v);
      if (register.credit && state.common.credit > 0) state.common.credit = Math.max(state.common.credit, register.credit);
    }
  }
  state.holders = state.holders.filter(h => !h.gone);
  // 고정 비율과 잔여 인수자 변경은 선택한 달만 적용한다. 기존 인수자 설정은 기본값으로 보존한다.
  const selected = doc.changes[month];
  for (const h of state.holders) {
    if (h.parent || !has(selected?.holders?.[h.id]?.fixedPct)) delete h.fixedPct;
  }
  delete state.common.monthTaker;
  if (selected?.common?.monthTaker !== undefined) {
    state.common.monthTaker = selected.common.monthTaker;
    state.common.taker = state.common.monthTaker;
  }
  if (state.common.taker && !state.holders.some(h => !h.parent && h.id === state.common.taker && !has(h.fixedPct)))
    state.common.taker = '';
  return state;
}

// 한 항목을 그 달부터 바꾼다. 바로 앞에서 이어받는 값과 같아지면 기록을 지운다.
export function setValue(base, doc, month, {group, id, key, value, force = false}) {
  const without = JSON.parse(JSON.stringify(doc));
  // 확정한 달에 직접 고친 값은 확정 기록보다 우선한다.
  const register = without.changes[month]?.register;
  if (register) {
    if (group === 'holders' && key === 'shares') register.shares[id] = value;
    else if (group === 'common' && key === 'issued' && value > 0) register.issued = value;
    else if (group === 'common' && key === 'credit') delete register.credit;
    else if (group === 'staff' && register.staff) delete register.staff[key];
  }
  const change = without.changes[month];
  if (change) delete (group === 'holders' ? change.holders?.[id] : change[group])?.[key];
  const inherited = stateAt(base, without, month);
  const before = group === 'holders' ? inherited.holders.find(h => h.id === id)?.[key] : inherited[group][key];
  const next = without.changes[month] ??= {};
  if (before !== value || force) {
    const target = next[group] ??= {};
    (group === 'holders' ? (target[id] ??= {}) : target)[key] = value;
  }
  for (const [name, part] of Object.entries(next)) {
    if (name === 'holders') for (const [k, v] of Object.entries(part)) { if (!Object.keys(v).length) delete part[k]; }
    if (!Object.keys(part).length) delete next[name];
  }
  if (!Object.keys(next).length) delete without.changes[month];
  return without;
}

export function changeCount(doc, month) {
  const change = doc.changes[month];
  if (!change) return 0;
  return (change.register ? 1 : 0) + Object.keys(change.staff || {}).length + Object.keys(change.common || {}).length
    + sum(Object.values(change.holders || {}).map(v => Object.keys(v).length));
}

// 산정 인원을 직접 적었으면 그 값을, 아니면 인원 구성에서 계산한다.
export const creditAt = state => state.common.credit > 0 ? state.common.credit : creditOf(state.staff);
export const priceAt = common => Math.floor(common.base * common.rate / 100 + 1e-9);

// ── 모회사 부담금(참고용) ────────────────────────────────────
export const dutyRate = month => month < '2027' ? 3.1 : month < '2029' ? 3.3 : 3.5;
export const minimumHourly = year => ({2026: 10320, 2027: 10700})[year] ?? null;

// 상시 100명 미만은 납부 대상이 아니다. 고용 수준이 낮을수록 1명당 부담금이 가산된다.
export function levy({staff, employed, base, rate, minimumMonthly}) {
  if (!(staff >= 100)) return 0;
  const duty = Math.floor(staff * rate / 100 + 1e-9);
  const short = Math.max(0, duty - employed);
  if (!short) return 0;
  // 구간 인원(3/4·1/2·1/4)의 끝수는 버린다(공단 안내: 11명의 1/2은 5명).
  const unit = employed <= 0 ? minimumMonthly
    : employed >= Math.floor(duty * 3 / 4) ? base
    : employed >= Math.floor(duty / 2) ? Math.round(base * 1.06)
    : employed >= Math.floor(duty / 4) ? Math.round(base * 1.2) : Math.round(base * 1.4);
  return short * unit;
}

// ── 한 달 계획 ──────────────────────────────────────────────
/**
 * 필요 인원만으로 지분·채용·배정 인원을 이어서 구한다.
 * margin: 산정 인원이 이만큼 줄어도 목표가 유지되도록 지분에 두는 여유. per: 신규 1명이 올리는 산정 인원.
 * 계약 상한은 계산을 막지 않고 바꿔야 할 계약(contracts)으로 알려 준다.
 */
export function propose(state, {mode = 'min', margin = 0, total, personMin = 10, per = 2, ceiling = 0, keepNow = false}) {
  const {holders, common, staff} = state;
  const credit = creditAt(state), issued = issuedOf(holders, common.issued);
  const free = holders.map(h => ({...h, cap: null}));
  const options = {mode, personMin, issued, ceiling, taker: common.taker, total: Math.max(total || 0, issued)};
  const now = current(holders, credit, common.issued);
  const parents = holders.filter(h => h.parent);
  // 지금 지분으로 모두 인정되면(keepNow) 바꾸는 안을 만들지 않는다.
  const spare = countedOf(Math.max(1, credit - margin), holders.map(h => h.shares), issued, holders.map(h => h.parent));
  const people = holders.filter(h => !h.parent);
  const met = now.every((h, i) => !h.parent || spare[i] >= (h.need || 0))
    && holders.every(h => !h.parent || !has(h.limit) || h.shares * 10000 <= issued * bp(h.limit))
    && people.every(h => has(h.fixedPct) ? h.shares === fixedShares(h,issued) : h.shares * 10000 >= issued * bp(h.min ?? 0))
    && sum(people.map(h => h.shares)) * 10000 >= issued * bp(personMin);
  let required = null, design = credit, target = credit, hires = 0, plan, byCeiling = false;
  const sameTargets = parents.every(h => !has(h.targetPct) || h.shares === ceilDiv(issued * Math.round(h.targetPct * 1000), 100000));
  if (keepNow && met && sameTargets) {
    plan = {feasible: true, reasons: [], shareReasons: [], capReasons: [], total: issued, issue: 0, transfer: 0,
      rows: now.map(h => ({...h, planned: h.shares, delta: 0}))};
    options.total = issued;
  } else {
    required = requiredCredit(free, options);
    design = Math.max(1, credit - margin, required ?? 0);
    target = Math.max(credit, design + margin);
    hires = Math.ceil((target - credit) / per);
    plan = allocate(free, {...options, credit: design});
    // 상한이 없었다면 덜 뽑아도 되는지 본다.
    if (ceiling && hires) {
      const loose = requiredCredit(free, {...options, ceiling: 0});
      byCeiling = loose !== null && loose < (required ?? Infinity);
    }
  }
  const ours = rows => sum(rows.filter(r => !r.parent).map(r => r.pct));
  for (const h of now) {
    const need = h.parent ? h.need || 0 : 0;
    h.billable = plan.feasible ? need : Math.min(h.applied, need);
  }
  const nowMet = sum(now.filter(h => h.parent).map(h => Math.min(h.applied, h.need || 0)));
  const demand = sum(parents.map(h => h.need || 0));
  return {
    perHire: per,
    month: state.month, state, credit, issued, options, required, design, target, hires, plan, now, met, byCeiling,
    demand, nowMet,
    // 지분안이 성립하지 않으면 지금 지분으로 되는 만큼만 청구할 수 있다.
    billable: sum(now.map(h => h.billable)),
    contracts: parents.filter(h => has(h.cap) && h.need > h.cap),
    // 산정 인원을 직접 적은 달은 인원 구성과의 차이도 사람 수로 바꿔 더한다.
    heads: headsOf(staff) + Math.ceil(Math.max(0, credit - creditOf(staff)) / 2) + hires,
    companies: parents.filter(h => h.need > 0 || h.shares > 0 || h.targetPct > 0).length,
    changed: plan.rows.some(r => r.delta !== 0),
    ours: {now: ours(now), plan: ours(plan.rows)},
  };
}

// ── 2호 시점 ────────────────────────────────────────────────
/**
 * 1호 한도를 넘는 첫 달과 착수 월. rows: propose 결과(월 순서).
 * level 0 여유 / 1 주의 / 2 준비 착수 / 3 2호 필요(이번 달에 이미 넘음)
 */
export function secondSite(rows, {capacity, maxCompanies, lead = 6, today, warn = 80}) {
  const over = r => (capacity > 0 && r.heads > capacity) || (maxCompanies > 0 && r.companies > maxCompanies);
  const first = rows.find(r => r.month >= today && over(r));
  if (first) {
    const start = addMonths(first.month, -lead);
    return {level: first.month <= today ? 3 : start <= today ? 2 : 1, over: first.month, start, row: first};
  }
  const near = rows.some(r => r.month >= today && (
    (capacity > 0 && r.heads * 100 >= capacity * warn) || (maxCompanies > 0 && r.companies >= maxCompanies)));
  return {level: near ? 1 : 0, over: null, start: null, row: null};
}
