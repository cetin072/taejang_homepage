// 주주·정원 계산의 A4 내부 검토 보고서(미리보기 → 인쇄 또는 PDF 저장).
import {printErpPdf} from './erp-pdf.mjs';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = n => (Math.round(n) || 0).toLocaleString('ko-KR');
const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '±') + num(Math.abs(n));
const pct = n => n.toFixed(2) + '%';
const table = (cols, rows) => `<table><thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map(r =>
  `<tr>${r.map(v => `<td>${v}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const cards = items => `<div class="cards">${items.map(([k, v]) => `<div>${k}<strong>${v}</strong></div>`).join('')}</div>`;

export function reportHtml(vm) {
  const {main, selected, unchanged: before, settings: s, month} = vm, after = selected.pl, plan = main.plan;
  const title = `${month.slice(0, 4)}년 ${Number(month.slice(5))}월`;
  const price = Number(s.issuePrice) > 0 ? Number(s.issuePrice) : 1000;
  const ceiling = Math.max(0, Number(s.ceiling) || 0);
  const parents = plan.rows.map((r, i) => ({...r, now: main.now[i]})).filter(r => r.parent && (r.need > 0 || r.shares > 0));
  const persons = plan.rows.map((r, i) => ({...r, now: main.now[i]})).filter(r => !r.parent);
  const heads = main.heads - main.hires, credit = main.credit + main.hires * main.perHire;
  const change = (name, a, b, cost) => [name, num(cost ? -a : a), num(cost ? -b : b), signed(cost ? a - b : b - a)];
  const warnings = [...plan.shareReasons,
    ...main.contracts.map(c => `${c.name}: 계약 상한 ${c.cap}명 → ${c.need}명 변경 필요`),
    ...(ceiling ? main.now.filter(r => r.parent && r.pct > (r.limit ?? ceiling)).map(r => `${r.name}: 지금 지분이 상한 ${r.limit ?? ceiling}% 초과`) : []),
    ...(main.hires ? [`중증 ${main.hires}명 채용 필요`] : []),
    ...(plan.transfer ? [`기존 주주 양도 ${num(plan.transfer)}주 동의 필요`] : [])];
  const bought = parents.concat(persons).reduce((a, r) => a + Math.max(0, r.delta), 0);
  const sheet = (n, heading, body) => `<section>
    <header><b>태장 주식회사</b><span>내부 검토용　/　${title} 계획</span></header>
    <h1>${heading}</h1><p>부가세 제외　·　금액 단위 원</p>${body}
    <footer><span>주주·정원 계산　/　추정치</span><b>${n} / 2</b></footer></section>`;
  const first = sheet(1, '모회사 참여 계획과 월 손익', `
    ${cards([['월 세전이익 추정', num(after.profit)], ['지금 대비', signed(after.profit - before.profit)], ['연간 증감 (×12)', signed((after.profit - before.profit) * 12)]])}
    <h2>월 손익</h2>
    ${table(['구분', '지금', '계획', '증감'], [change('용역 매출', before.sales, after.sales), change('고용장려금', before.grant, after.grant),
      change('인건비·1인 운영비', before.labor, after.labor, true), change('월 운영비', before.running, after.running, true), change('세전이익', before.profit, after.profit)])}
    <h2>인원</h2>
    ${table(['구분', '지금', '계획'], [['장애인 근로자', `${heads}명`, `${main.heads}명`], ['산정 인원', `${main.credit}명`, `${credit}명`], ['모회사 배정', `${main.nowMet}명`, `${main.billable}명`]])}
    <aside>1인 월 용역비 ${num(vm.price)}원 · 신규 직원 하루 ${esc(s.hours)}시간, 주 ${esc(s.days)}일. 장려금·보험료·퇴직급여는 예산 추정이며 확정 수입이 아닙니다.
    ${after.running ? '' : '<br><b>월 운영비(비장애 급여·임차료 등)가 0원이라 이익에서 빠지지 않았습니다.</b>'}
    ${after.wageAssumed ? '<br><b>이 해의 시급이 없어 2027년 값으로 추정했습니다.</b>' : ''}</aside>`);
  const second = sheet(2, '회사별 배정과 출자', `
    ${cards([['참여 후 자본금', num(plan.total * 1000)], ['주주 매입·출자 합계', num(bought * price)], ['회사 유입 (신주)', num(plan.issue * price)]])}
    <h2>모회사·후보</h2>
    ${table(['회사', '필요', '지금 지분', '계획 지분', '월 용역비', '매입액'], parents.map(r => [esc(r.name), `${r.need || 0}명`, pct(r.now.pct), pct(r.pct),
      num((plan.feasible ? r.need || 0 : Math.min(r.now.applied, r.need || 0)) * vm.price), r.delta > 0 ? num(r.delta * price) : '–']))}
    <h2>개인·기타 주주</h2>
    ${table(['주주', '지금 지분', '계획 지분', '매입액', '양도 주식'], persons.map(r => [esc(r.name), pct(r.now.pct), pct(r.pct), r.delta > 0 ? num(r.delta * price) : '–', r.delta < 0 ? num(-r.delta) : '–']))}
    ${warnings.length ? `<h2>확인할 것</h2><ul>${warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
    <aside>신주 1주 ${num(price)}원 가정. 구주 대금은 파는 주주에게 갑니다. 지분·산입 결과는 계약 전 공단·세무·정관을 확인하세요.</aside>`);
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><link rel="stylesheet" href="/app/assets/taejang-ui.css"><style>
    @page{size:A4 portrait;margin:14mm}
    *{box-sizing:border-box}body{margin:0;background:#eef2f0;font:10pt/1.5 "Taejang UI","Malgun Gothic","Noto Sans CJK KR",sans-serif;color:#162f2b;font-variant-numeric:tabular-nums}
    section{margin:12px auto;background:white;width:210mm;min-height:296mm;padding:14mm;display:flex;flex-direction:column}
    header,footer{display:flex;justify-content:space-between;align-items:center;color:#17533e}
    header{padding-bottom:3mm;border-bottom:2pt solid #17533e}header b{font-size:13pt}
    footer{border-top:1px solid #becdc5;font-size:9pt;padding-top:3mm;margin-top:auto}
    h1{font-size:19pt;margin:6mm 0 0}h2{font-size:12pt;margin:6mm 0 2mm}p{margin:1.5mm 0 3mm;color:#455e56}
    .cards{display:flex;border:1px solid #b9d3c7;background:#eef6f2;padding:4mm 3mm;gap:3mm;color:#174d3c;font-size:9pt}
    .cards div{flex:1}.cards strong{display:block;font-size:13pt}
    table{width:100%;border-collapse:collapse;font-size:9.5pt}td,th{text-align:right;padding:2mm;border-bottom:1px solid #dde5e0}tr{break-inside:avoid}
    th:first-child,td:first-child{text-align:left;overflow-wrap:anywhere}th{background:#f2f6f4;color:#214c40}
    ul{margin:0;padding-left:5mm}aside{font-size:9pt;border-left:2pt solid #648d7b;padding:2mm 3mm;margin:4mm 0;color:#445e52}
    @media print{body{background:white}section{width:auto;min-height:266mm;padding:0;margin:0;break-after:page}section:last-child{break-after:auto}}
  </style><body>${first}${second}</body></html>`;
}

export function showReport(root, vm, allowed) {
  const dialog = document.createElement('dialog');
  dialog.className = 'pc-report';
  dialog.setAttribute('aria-label', '주주·정원 계획 보고서');
  dialog.innerHTML = '<div><button type="button" class="pc-main" disabled>PDF 저장 · 인쇄</button><button type="button">닫기</button></div><p role="status">인쇄창에서 ‘PDF로 저장’을 고르면 파일이 됩니다.</p><iframe title="보고서 미리보기"></iframe>';
  const [run, close] = dialog.querySelectorAll('button'), frame = dialog.querySelector('iframe');
  // 휴대폰에서도 A4 한 장 폭이 다 보이게 줄인다.
  const fit = () => {
    const page = frame.contentDocument?.body;
    if (page) page.style.zoom = String(Math.min(1, frame.clientWidth / 830));
  };
  run.onclick = () => {
    if (!allowed() || !dialog.isConnected) return;
    const page = frame.contentDocument.body;
    page.style.zoom = '1';
    try { printErpPdf('태장_주주정원_계획_' + vm.month, vm.month, fit, frame.contentWindow); }
    catch { dialog.querySelector('p').textContent = '인쇄창을 열지 못했습니다. 브라우저 설정을 확인하고 다시 시도하세요.'; fit(); }
  };
  close.onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  frame.onload = async () => {
    if (!frame.contentDocument?.querySelector('section')) return;
    await frame.contentDocument.fonts.ready;
    if (!dialog.isConnected || !allowed()) return;
    fit();
    run.disabled = false;
  };
  frame.srcdoc = reportHtml(vm);
  root.append(dialog);
  dialog.showModal();
}
