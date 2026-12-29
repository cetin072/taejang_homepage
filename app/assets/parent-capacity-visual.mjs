// 신규 1개사가 개인 몫의 신주 일부를 대신 인수할 때의 산입 여력. 이미 가진 주식은 옮기지 않는다.
import {PAR} from './parent-capacity-core.mjs';

const num = n => n.toLocaleString('ko-KR', {maximumFractionDigits: 3});
const groups = [['ours', '개인 소계'], ['old', '기존 모회사'], ['new', '후보 회사']];
const sum = (rows, read) => rows.reduce((n, r) => n + read(r), 0);

function room(vm) {
  const {main, settings, second} = vm;
  const {rows, total, transfer, issue} = main.plan;
  const {capacity, maxCompanies} = second.limits;
  if (vm.record || issue <= 0) return ['별도 검토', '신주 발행 계획을 정하면 추가 배정 여력을 계산합니다.'];
  if (transfer || rows.some(r => r.parent && r.planned * 2 > total))
    return ['별도 검토', '구주 양도나 과반 지분이 있는 경우 개별 검토가 필요합니다.'];
  if ((capacity && main.heads > capacity) || (maxCompanies && main.companies >= maxCompanies))
    return ['한도 도달', '1호점 인원 또는 회사 수 한도를 확인하세요.'];
  const persons = rows.filter(r => !r.parent);
  const minimum = pct => Math.ceil(total * Math.round((pct || 0) * 100) / 10000);
  const reserve = Math.max(minimum(settings.personMin), sum(persons, r => r.fixedPct != null ? r.planned : Math.max(r.shares, minimum(r.min))));
  const cap = Number(settings.ceiling);
  const available = Math.max(0, sum(persons, r => r.planned) - reserve);
  const shares = Math.min(available, cap ? Math.floor(total * Math.round(cap * 100) / 10000) : total);
  const credit = main.design;
  if (shares * 2 > total) return ['별도 검토', '신규사 과반 지분 가능성이 있어 지분 상한을 먼저 정하세요.'];
  return [num(Math.floor(credit * shares / total)) + '명',
    `개인 최소 지분과 보유주식을 지키고 신규 1곳에 최대 ${num(shares)}주 배정 시 · 산정 ${num(credit)}명 × 지분율, 회사별 소수점 버림`];
}

export const ownerColor = i => ['#167449','#8856ae','#087e86','#b54568','#735124'][i] || 'hsl(' + (i*137%360) + ' 52% 39%)';

function chart(label, values, rows) {
  let offset = 0;
  const slices = [...rows.filter(r=>!r.parent).map((r,i)=>[r.pct, 'ours', ownerColor(i)]),
    [values[1],'old',''], [values[2],'new','']];
  const arcs = slices.map(([value, kind, color]) => {
    const arc = `<circle class="pc-k-${kind}" style="--k:${color || 'var(--pc-'+kind+')'}" cx="60" cy="60" r="46" pathLength="100" stroke-dasharray="${value} 100" stroke-dashoffset="${-offset}"/>`;
    offset += value;
    return arc;
  });
  return `<div class="pc-donut"><svg viewBox="0 0 120 120" aria-hidden="true"><g transform="rotate(-90 60 60)">${arcs.join('')}</g></svg>
    <p><small>${label} 개인</small><b>${num(values[0])}%</b></p></div>`;
}

export function visual(vm, esc) {
  const {main, record, settings} = vm;
  const {plan} = main;
  if (!plan.feasible || vm.broken || vm.duplicates.length || !plan.total || !main.issued) return '';
  const prior = record ?? {rows: main.now, issued: main.issued};
  const parts = rows => groups.map(([key]) => sum(rows, r => vm.kindOf(r) === key ? r.pct : 0));
  const before = parts(prior.rows), after = parts(plan.rows);
  const delta = Math.round((after[0] - before[0]) * 1000) / 1000;
  const payment = (plan.total - prior.issued) * (Number(settings.issuePrice) || PAR);
  const [extra, basis] = room(vm);
  const end = record ? '확정' : '계획';
  const line = (name, value) => `<div><span>${name}</span><b>${value}</b></div>`;
  return `<section class="mcd-panel pc-balance" aria-label="지분 구성 비교">
    <div class="pc-pair">${chart('변경 전', before, prior.rows)}${chart(end, after, plan.rows)}</div>
    <ul class="pc-legend"><li><span>주주 구분</span><b>변경 전</b><b>${end}</b></li>
      ${plan.rows.filter(r=>!r.parent).map((r,i)=>`<li><i class="pc-k-ours" style="--k:${ownerColor(i)}"></i><span>${esc(r.name)}</span><b>${num(prior.rows.find(h=>h.id===r.id)?.pct || 0)}%</b><b>${num(r.pct)}%</b></li>`).join('')}
      ${groups.map(([key, label], i) => `<li${i===0?' class="pc-subtotal"':''}>${i===0?'':`<i class="pc-k-${key}"></i>`}<span>${label}</span><b>${num(before[i])}%</b><b>${num(after[i])}%</b></li>`).join('')}</ul>
    <div class="pc-info">${line('신주 추가 납입액', num(payment) + '원')}
      ${line('개인·기타 지분 증감', (delta > 0 ? '+' : '') + num(delta) + '%p')}
      ${line('신규 1곳 산입 여력', extra)}<small>${basis}</small></div></section>`;
}
