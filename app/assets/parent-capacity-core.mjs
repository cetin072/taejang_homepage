// 주주 지분·산입 인원·자본금 계산. 화면과 무관한 순수 계산만 둔다.
// 산입 인원 = 태장 산정 인원 × 지분율, 소수점 버림(장애인고용촉진 및 직업재활법 제22조 제5항).
// 한 곳이 50%를 넘으면 나머지 모회사 몫을 뺀 인원이 그 지배사업주 몫이다(같은 항 단서).

export const PAR = 1000;
const ceilDiv = (a, b) => Math.ceil(a / b);
const pctShares = (total, pct) => ceilDiv(total * Math.round(pct * 100), 10000);
const sum = xs => xs.reduce((a, b) => a + b, 0);

export function creditOf({severe = 0, severeShort = 0, mildF = 0, mildM = 0}) {
  return severe * 2 + severeShort + mildF + Math.floor(mildM / 2);
}

// 인증 유지 기준. 2배 산정 없이 실제 머릿수로 보므로 통과하면 안전한 쪽이다(상시 100명 미만 기준).
export function certification({severe = 0, severeShort = 0, mildF = 0, mildM = 0, others = 0}) {
  const heavy = severe + severeShort, disabled = heavy + mildF + mildM, staff = disabled + others;
  return {
    staff, disabled, heavy,
    enough: disabled >= 10,
    ratio: staff > 0 && disabled * 100 >= staff * 30,
    heavyRatio: staff >= 100 ? null : heavy >= Math.floor(staff * 0.15),
  };
}

export function countedOf(credit, shares, total, parentFlags) {
  const counted = shares.map((s, i) => parentFlags[i] ? Math.floor(credit * s / total) : 0);
  const dominant = shares.findIndex((s, i) => parentFlags[i] && s * 2 > total);
  if (dominant >= 0) counted[dominant] = credit - sum(counted.filter((_, i) => i !== dominant));
  return counted;
}

// 지금 주주명부로 인정되는 인원과, 1명이 늘거나 줄기 시작하는 산정 인원.
export function current(holders, credit) {
  const total = sum(holders.map(h => h.shares));
  const flags = holders.map(h => h.parent);
  const counted = countedOf(credit, holders.map(h => h.shares), total, flags);
  return holders.map((h, i) => {
    const simple = h.parent && h.shares > 0 && h.shares * 2 <= total;
    return {
      ...h, pct: total ? h.shares * 100 / total : 0, counted: counted[i],
      applied: h.cap === null || h.cap === undefined ? counted[i] : Math.min(counted[i], h.cap),
      keepAt: simple && counted[i] > 0 ? ceilDiv(counted[i] * total, h.shares) : null,
      nextAt: simple ? ceilDiv((counted[i] + 1) * total, h.shares) : null,
    };
  });
}

/**
 * 목표 인원을 채우는 주식 배분.
 * holders: {name, parent, shares(현재), need(목표), cap(계약 상한|null), limit(지분 상한 %|null), keep(개인 최소 %)}
 * mode 'keep': 기존 모회사는 현재 지분율을 지키고 모자라면 올린다. 'min': 목표에 꼭 필요한 만큼만.
 * 남는 주식은 첫 번째 개인 주주에게 둔다.
 */
export function allocate(holders, {credit, total, mode = 'keep', personMin = 10}) {
  const before = sum(holders.map(h => h.shares));
  const reasons = [];
  const rest = holders.findIndex(h => !h.parent);
  const shares = holders.map((h, i) => {
    if (!h.parent) return i === rest ? 0 : pctShares(total, h.keep ?? 0);
    const need = h.need > 0 ? (credit > 0 ? ceilDiv(h.need * total, credit) : Infinity) : 0;
    const held = mode === 'keep' && before ? ceilDiv(h.shares * total, before) : 0;
    const value = Math.max(need, held);
    if (h.limit !== null && h.limit !== undefined && value * 100 > total * h.limit) {
      reasons.push(`${h.name}: 지분 상한 ${h.limit}% 초과`);
    }
    return value;
  });
  const left = total - sum(shares);
  const minRest = rest >= 0 ? pctShares(total, holders[rest].keep ?? 0) : 0;
  if (rest >= 0) shares[rest] = Math.max(0, left);
  if (left < minRest) reasons.push('지분이 100%를 넘습니다');
  const persons = sum(shares.filter((_, i) => !holders[i].parent));
  if (persons * 100 < total * personMin) reasons.push(`개인 지분 합계가 ${personMin}% 미만입니다`);
  const flags = holders.map(h => h.parent);
  const counted = countedOf(credit, shares.map(s => Math.min(s, total)), total, flags);
  const rows = holders.map((h, i) => ({
    ...h, planned: shares[i], pct: shares[i] * 100 / total, delta: shares[i] - h.shares,
    counted: counted[i],
    applied: h.cap === null || h.cap === undefined ? counted[i] : Math.min(counted[i], h.cap),
  }));
  return {
    feasible: reasons.length === 0, reasons, rows, total,
    issue: total - before,
    transfer: sum(rows.map(r => Math.max(0, -r.delta))),
  };
}

// 목표를 모두 채울 수 있는 가장 적은 산정 인원.
export function requiredCredit(holders, options, max = 2000) {
  for (let credit = 1; credit <= max; credit++) {
    if (allocate(holders, {...options, credit}).feasible) return credit;
  }
  return null;
}

// 구주 양도 없이 신주 발행만으로 배분이 되는 가장 작은 발행 주식 수(100주 단위).
export function minimumTotal(holders, options) {
  const before = sum(holders.map(h => h.shares));
  for (let total = before; total <= before * 100; total += 100) {
    const plan = allocate(holders, {...options, total});
    if (plan.feasible && plan.transfer === 0) return total;
  }
  return null;
}

// 산정 인원이 달라질 때 회사별 산입: 지금 지분 그대로, 계획 지분 고정, 목표에 필요한 최소 지분.
export function scenarios(holders, plan, credits) {
  return credits.map(credit => {
    const now = current(holders, credit);
    const planned = countedOf(credit, plan.rows.map(r => r.planned), plan.total, plan.rows.map(r => r.parent));
    return {
      credit,
      rows: holders.map((h, i) => ({
        now: now[i].applied,
        planned: h.cap === null || h.cap === undefined ? planned[i] : Math.min(planned[i], h.cap),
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

/**
 * 적용월 순서로 목표를 쌓아 1호가 감당하지 못하는 첫 달을 찾는다.
 * holders[].from 이 없으면 지금부터, 있으면 그 달부터 목표(need)가 생기고 그 전에는 before(기본 0)를 쓴다.
 */
export function secondSite(holders, options, {capacity, lead = 6, month}) {
  const months = [...new Set([month, ...holders.map(h => h.from).filter(m => m && m > month)])].sort();
  const steps = months.map(at => {
    const active = holders.map(h => h.parent && h.from && h.from > at ? {...h, need: h.before ?? 0} : h);
    const required = requiredCredit(active, options);
    const demand = sum(active.filter(h => h.parent).map(h => h.need || 0));
    return {month: at, demand, required, over: required === null || required > capacity};
  });
  const first = steps.find(s => s.over);
  return {
    steps,
    over: first?.month ?? null,
    start: first ? addMonths(first.month, -lead) : null,
    shortfall: first && first.required !== null ? first.required - capacity : null,
  };
}
