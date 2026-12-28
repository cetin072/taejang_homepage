// 발굴 명단. 아직 접촉하지 않은 기업을 중요도 순으로 보고 영업할 곳만 후보로 넘긴다.
// 순위·중복·권한 판정은 erp_sales_parent_lead* RPC가 최종 책임진다.
import { phoneLinks, telNumber } from './erp-parent-quick.mjs';
const won = value => Math.round(value / 10000).toLocaleString('ko-KR') + '만원';
export const money = value => value >= 100000000 ? (Math.floor(value / 10000000) / 10).toLocaleString('ko-KR') + '억원' : won(value);
const people = value => value.toLocaleString('ko-KR') + '명';
const PLACES = { open:'새로 볼 곳', linked:'후보 등록됨', fulfilled:'고용 충족', excluded:'제외', all:'전체' };
const SHORT = { 서울특별시:'서울', 부산광역시:'부산', 대구광역시:'대구', 인천광역시:'인천', 광주광역시:'광주', 대전광역시:'대전', 울산광역시:'울산', 세종특별자치시:'세종',
  경기도:'경기', 강원도:'강원', 강원특별자치도:'강원', 충청북도:'충북', 충청남도:'충남', 전라북도:'전북', 전북특별자치도:'전북', 전라남도:'전남', 경상북도:'경북', 경상남도:'경남', 제주도:'제주', 제주특별자치도:'제주', 전남광주통합특별시:'전남광주' };
const REGIONS = new Set(Object.values(SHORT));
export const GRADES = { 1:['1순위','부담금 · 경남'], 2:['2순위','부담금 · 부산·울산'], 3:['3순위','부담금 · 그 외 지역'], 4:['4순위','부담금 근거 없음'] };
const STATUS = { active:'협의 진행', hold:'보류', closed:'종료' };
export const REPRESENTATIVE_STATUS = Object.freeze({ unknown:'미확인', public:'공개자료', review:'재확인 필요', confirmed:'직접 확인' });
export const PHONE_KIND = Object.freeze({ unknown:'번호 종류 미확인', main:'대표전화', site:'사업장 전화', department:'담당 부서 전화', direct:'담당자 직통', fax:'팩스' });
const phoneStatus = lead => REPRESENTATIVE_STATUS[lead.phone_status || 'unknown'] || '미확인';
const phoneKind = lead => PHONE_KIND[lead.phone_kind || 'unknown'] || PHONE_KIND.unknown;
const dialable = lead => lead.phone_kind !== 'fax' && Boolean(telNumber(lead.phone,lead.phone_kind));
export const periodLabel = period => period === '2025-AVG' ? '2025년 월평균' : /^\d{4}-\d{2}$/.test(period || '') ? period.replace('-', '년 ') + '월' : '기준일 미확인';
export function sourceLabel(lead) {
  const labels = [];
  if (lead.publication_date) labels.push('명단공표 · ' + periodLabel(lead.employment_basis_period) + ' 기준');
  else if (/고용노동부\s+\d{4}\.\d{1,2}\.\d{1,2}\s+공표/.test(lead.source || '')) labels.push('명단공표 이력 · 고용 기준일 미확인');
  if (lead.levy_paid > 0) labels.push('과거 부담금 납부 · 귀속연도 미확인');
  return labels.join(' / ') || '자료 기준일 미확인';
}
const amount = n => n == null ? '미확인' : people(n);
const representativeStatus = lead => REPRESENTATIVE_STATUS[lead.representative_name ? lead.representative_status : 'unknown'] || '재확인 필요';

// 0명과 자료 없음을 구분해 쓴다.
export function jobText(lead) {
  if (lead.disabled_count == null || lead.duty_count == null || lead.shortage == null) return '고용 현황 미확인';
  if (lead.shortage > 0) return lead.disabled_count === 0 ? `장애인 고용 0명 · ${lead.shortage}명 부족` : `${lead.shortage}명 부족${lead.rate == null ? '' : ' · 고용률 ' + lead.rate + '%'}`;
  return `자료 기준 의무 고용 충족 · ${lead.disabled_count}명`;
}
// 실제로 낸 기록과 부족 인원으로 셈한 값을 섞어 보이지 않게 나눈다.
export function levyText(lead) {
  const parts = [lead.levy_paid > 0 && `납부 기록 ${money(lead.levy_paid)}`,
    lead.estimate > 0 && !(lead.levy_paid >= lead.estimate) && `연 ${money(lead.estimate)} 이상 추정`].filter(Boolean);
  return parts.join(' · ') || '부담금 근거 없음';
}
// 정렬에 쓰는 금액. 좁은 자리에는 이것만 보인다.
export const scaleText = lead => lead.scale > 0 ? money(lead.scale) + (lead.scale > (lead.levy_paid || 0) ? ' 추정' : '') : '';
export const gradeLabel = lead => GRADES[lead.grade]?.[0] || '';
export const countText = lead => lead.employee_count == null ? '인원 모름'
  : people(lead.employee_count) + (lead.employee_basis === 'pension' ? ' (국민연금)' : '');
export function leadFacts(lead) {
  return [['대표자명', lead.representative_name || '미확인'], ['대표자 확인', representativeStatus(lead)], ['중요도', lead.grade > 0 && `${gradeLabel(lead)} · ${GRADES[lead.grade][1]}`], ['부담금', levyText(lead)],
    ['추정 기준', lead.estimate > 0 && `부족 ${lead.shortage}명 × 월 1,295,000원 × 12개월. 실제 부과액과 다를 수 있습니다.`],
    ['정리한 내용', lead.disposition && [PLACES[lead.disposition], lead.disposition_note, lead.recheck_on && lead.recheck_on + ' 재확인'].filter(Boolean).join(' · ')],
    ['구분', lead.public_body && '공공·학교·병원 · 출자 어려움'], ['자료 구분', sourceLabel(lead)], ['공표일', lead.publication_date],
    ['의무고용인원 (자료 기준)', amount(lead.duty_count)], ['장애인 고용산입 (자료 기준)', amount(lead.disabled_count)], ['미고용인원 (자료 기준)', amount(lead.shortage)], ['장애인 고용', jobText(lead)],
    ['연속 공표', lead.repeat_years && `${lead.repeat_years}년 이상`], ['직원 수', countText(lead)],
    ['업종', [...new Set([lead.industry, lead.industry_detail])].filter(Boolean).join(' · ')], ['주소', lead.address], ['전화번호', lead.phone], ['번호 종류', phoneKind(lead)], ['번호 확인', phoneStatus(lead)], ['번호 확인일', lead.phone_checked_on], ['전화 확인 근거', lead.phone_source], ['명단·조사 출처 (원문)', lead.source]].filter(([, value]) => value);
}

// 주소의 첫 낱말로 지역을 정한다. 주소 미확인은 경남으로 가정하지 않는다.
export const regionOf = address => { const head = (address || '').trim().split(/\s+/)[0]; return SHORT[head] || (REGIONS.has(head) ? head : '미확인'); };

const COLUMNS = { 회사명:'name', 지역:'region', 시군구:'city', 업종:'industry', 세부업종:'industry_detail', 주소:'address', 전화번호:'phone', 대표자명:'representative_name', 대표자:'representative_name', 대표자확인:'representative_status', 직원수:'employee_count',
  인원기준:'employee_basis', 의무인원:'duty_count', 장애인근로자:'disabled_count', 연속공표:'repeat_years', 부담금납부액:'levy_paid', 구분:'public_body',
  출처:'source', 기존후보명:'prospect_name', 제외사유:'excluded_reason' };
const NUMBERS = ['employee_count','duty_count','disabled_count','repeat_years','levy_paid'];
const LIMITS = { name:200, city:40, industry:60, industry_detail:200, address:300, phone:100, representative_name:200, source:300, excluded_reason:300 };
// 서버의 erp_parent_name_key와 규칙이 같아야 한다.
export const nameKey = name => { const text = name.toLowerCase(); return text.replace(/주식회사|유한책임회사|유한회사|㈜|재단법인|사단법인|의료법인|학교법인|[(（](주|유|재|사|의|학|합)[)）]|[\s.·,]/g, '') || text.trim(); };
// 원본 파일의 줄 번호를 함께 돌려준다.
function cells(text) {
  const rows = [];
  let row = [], value = '', quoted = false, line = 1, start = 1;
  const push = () => { row.push(value.trim()); value = ''; };
  const end = () => { push(); if (row.some(Boolean)) rows.push({ line:start, row }); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n') line++;
    if (quoted) { if (c !== '"') value += c; else if (text[i + 1] === '"') { value += '"'; i++; } else quoted = false; }
    else if (c === '"' && !value.trim()) { quoted = true; value = ''; }
    else if (c === ',') push();
    else if (c === '\n') { end(); start = line; }
    else if (c !== '\r') value += c;
  }
  if (quoted) throw new Error(`${start}번째 줄부터 따옴표가 닫히지 않았습니다. 파일을 다시 저장해 주세요.`);
  end();
  return rows;
}
// 잘못된 줄은 몇 번째 줄인지 알려 주고 아무것도 올리지 않는다.
export function readLeads(text) {
  const [head = { row:[] }, ...body] = cells(text.replace(/^\uFEFF/, ''));
  const keys = head.row.map(name => COLUMNS[name.replace(/\s/g, '')]);
  const used = keys.filter(Boolean);
  if (!used.includes('name') || !used.includes('region')) throw new Error('첫 줄에 회사명과 지역 칸이 있어야 합니다.');
  if (new Set(used).size !== used.length) throw new Error('첫 줄에 같은 칸 이름이 두 번 있습니다.');
  const strange = head.row.filter((name, i) => name && !keys[i]);
  if (strange.length) throw new Error(`모르는 칸 이름이 있습니다: ${strange.join(', ')}. 이름을 고치거나 그 칸을 지워 주세요.`);
  if (!body.length) throw new Error('올릴 회사가 없습니다.');
  const seen = new Map();
  return body.map(({ line, row }) => {
    if (row.length > keys.length && row.slice(keys.length).some(Boolean)) throw new Error(`${line}번째 줄의 칸이 첫 줄보다 많습니다. 쉼표가 든 값은 따옴표로 묶어 주세요.`);
    // 파일에 있는 칸은 빈칸도 보낸다. 빈칸은 저장된 값을 지운다는 뜻이다.
    const lead = {};
    keys.forEach((key, i) => { if (key) lead[key] = row[i] || null; });
    if (!lead.name || !lead.region) throw new Error(`${line}번째 줄에 회사명이나 지역이 없습니다.`);
    lead.region = SHORT[lead.region] || lead.region;
    if (!REGIONS.has(lead.region)) throw new Error(`${line}번째 줄의 지역을 확인해 주세요: ${lead.region}`);
    for (const [key, max] of Object.entries(LIMITS)) if (lead[key]?.length > max) throw new Error(`${line}번째 줄의 글이 너무 깁니다. ${max}자까지 쓸 수 있습니다.`);
    for (const key of NUMBERS) if (lead[key]) {
      const number = lead[key].replace(/[,\s원명년]/g, '');
      if (!/^\d{1,12}$/.test(number)) throw new Error(`${line}번째 줄의 숫자를 확인해 주세요: ${lead[key]}`);
      lead[key] = Number(number);
    }
    if (lead.repeat_years != null && ![3, 10].includes(lead.repeat_years)) throw new Error(`${line}번째 줄의 연속공표는 3이나 10이어야 합니다.`);
    if (lead.employee_basis) {
      if (!['상시근로자','국민연금'].includes(lead.employee_basis)) throw new Error(`${line}번째 줄의 인원기준은 상시근로자나 국민연금이어야 합니다.`);
      lead.employee_basis = lead.employee_basis === '국민연금' ? 'pension' : 'full';
    }
    if ('representative_status' in lead) {
      const status = Object.entries(REPRESENTATIVE_STATUS).find(([key, label]) => label === lead.representative_status || key === lead.representative_status)?.[0];
      if (lead.representative_status && !status) throw new Error(`${line}번째 줄의 대표자확인은 공개자료, 재확인 필요, 직접 확인, 미확인 중 하나여야 합니다.`);
      if (status === 'unknown' && lead.representative_name) throw new Error(`${line}번째 줄은 대표자명이 있는데 미확인으로 되어 있습니다. 재확인 필요로 적어 주세요.`);
      lead.representative_status = status || null;
    }
    if ('public_body' in lead) {
      if (![null,'기업','공공·학교·병원'].includes(lead.public_body)) throw new Error(`${line}번째 줄의 구분은 기업이나 공공·학교·병원이어야 합니다.`);
      lead.public_body = lead.public_body === '공공·학교·병원';
    }
    const key = [nameKey(lead.name), lead.region, lead.city || ''].join('|');
    if (seen.has(key)) throw new Error(`${seen.get(key)}번째 줄과 ${line}번째 줄이 같은 회사입니다: ${lead.name}`);
    seen.set(key, line);
    return lead;
  });
}
async function fileText(file) {
  const bytes = await file.arrayBuffer();
  // 엑셀에서 그냥 CSV로 저장하면 UTF-8이 아니다.
  try { return new TextDecoder('utf-8', { fatal:true }).decode(bytes); } catch { return new TextDecoder('euc-kr').decode(bytes); }
}

export const emptyFilter = () => ({ place:'open', region:'near', kind:'company', page:1 });

// state는 화면을 오가도 조건을 지키도록 부르는 쪽이 보관한다.
export const plusDays = (day, days) => new Date(Date.parse(day) + days * 86400000).toISOString().slice(0, 10);
// 고용 충족은 보통 반년 뒤에 다시 본다. 해가 바뀌면 의무 인원이 달라질 수 있다.
export function recheckField(ui, today) {
  const date = ui.input({ type:'date', name:'recheck', value:plusDays(today, 182), min:plusDays(today, 1) });
  return { date, node:ui.el('div', { class:'is-wide' }, ui.field('재확인일', date), ui.el('div', { class:'ppl-quick', role:'group', 'aria-label':'재확인일 고르기' },
    ...[['3개월 뒤',91],['6개월 뒤',182],['1년 뒤',365]].map(([label, days]) => ui.button(label, () => { date.value = plusDays(today, days); }, { class:'ppl-log' })))) };
}
const phoneSearch = lead => 'https://search.naver.com/search.naver?query=' + encodeURIComponent([lead.name, lead.region, lead.city, '전화번호'].filter(Boolean).join(' '));

export function mountLeads(container, state, ui) {
  const { el, button, field, input, select, openDialog, closeDialog, hold, rpc, errorText, toast, openCompany } = ui;
  let data = null, token = 0, timer;
  const filter = state.filter;
  const results = el('div', { class:'pld-results' });
  const extra = ['kind','city','industry','size','job','repeat','levy'];
  const summary = el('div', { class:'ppl-hint pld-note' });
  const applied = key => key === 'kind' ? filter.kind !== 'company' : filter[key];

  async function load({ focus = false } = {}) {
    const mine = ++token;
    results.setAttribute('aria-busy', 'true');
    try {
      const { page, ...rest } = filter;
      const next = await rpc('erp_sales_parent_leads', { p_filter:{ ...rest, page:String(page) } });
      if (mine !== token || !container.isConnected) return;
      const last = Math.max(1, Math.ceil(next.total / next.page_size));
      if (page > last) { filter.page = last; return void load({ focus }); }
      data = next;
      draw();
      if (focus) { results.querySelector('.pld-list')?.focus({ preventScroll:true }); results.querySelector('.pld-bar').scrollIntoView({ block:'start' }); }
    } catch (error) {
      if (mine !== token || !container.isConnected) return;
      results.replaceChildren(el('p', { class:'ppl-error', role:'alert', text:String(error?.message).includes('ERP_FORBIDDEN')
        ? errorText(error) : '발굴 명단을 불러오지 못했습니다.' }), button('다시 시도', () => void load()));
    } finally { if (mine === token) results.removeAttribute('aria-busy'); }
  }
  function set(changes) { Object.assign(filter, { page:1 }, changes); void load(); }

  const query = input({ type:'search', name:'lead-search', value:filter.search || '', placeholder:'회사명·대표자명 검색', 'aria-label':'회사명·대표자명 검색' });
  const search = () => { clearTimeout(timer); timer = setTimeout(() => { if ((filter.search || '') !== query.value.trim()) set({ search:query.value.trim() }); }, 250); };
  query.addEventListener('input', event => { if (!event.isComposing) search(); });
  query.addEventListener('compositionend', search);
  const region = select('region', [['near','경남·부산·울산'],['경남','경남'],['부산','부산'],['울산','울산'],['far','그 외 지역'],['','전국']], filter.region);
  region.addEventListener('change', () => set({ region:region.value, city:'', grade:'' }));
  const more = button('세부 필터', () => { advanced.hidden = !advanced.hidden; more.setAttribute('aria-expanded', String(!advanced.hidden)); },
    { 'aria-controls':'pld-filters', 'aria-expanded':'false' });
  const controls = {};
  function choice(label, key, options) {
    controls[key] = select(key, options, filter[key] || '');
    controls[key].addEventListener('change', () => set({ [key]:controls[key].value }));
    return field(label, controls[key]);
  }
  const advanced = el('div', { class:'ppl-filters pld-filters', id:'pld-filters', hidden:!extra.some(applied) },
    choice('구분', 'kind', [['company','기업만'],['','공공·학교·병원 포함'],['public','공공·학교·병원만']]),
    choice('시군구', 'city', [['','전체']]), choice('업종', 'industry', [['','전체']]),
    choice('직원 수', 'size', [['','전체'],['80','80~99명'],['100','100~299명'],['300','300~499명'],['500','500~999명'],['1000','1,000명 이상']]),
    choice('부담금 규모', 'levy', [['','전체'],['any','근거 있음'],['50','5천만원 이상'],['100','1억원 이상']]),
    choice('장애인 고용', 'job', [['','전체'],['short','부족 확인'],['fit','2~7명 부족'],['zero','0명'],['unknown','모름']]),
    choice('연속 공표', 'repeat', [['','전체'],['3','3년 이상'],['10','10년 이상']]));
  if (!advanced.hidden) more.setAttribute('aria-expanded', 'true');
  const sort = select('sort', [['priority','중요도 순'],['levy','부담금 큰 순'],['size','직원 많은 순'],['name','이름 순']], filter.sort || 'priority');
  sort.addEventListener('change', () => set({ sort:sort.value }));
  function reset() {
    for (const key of Object.keys(filter)) delete filter[key];
    Object.assign(filter, emptyFilter());
    query.value = ''; region.value = filter.region; sort.value = 'priority';
    for (const control of Object.values(controls)) control.value = '';
    controls.kind.value = filter.kind;
    void load();
  }
  function options(control, values, current) {
    control.replaceChildren(el('option', { value:'', text:'전체' }), ...[...new Set([...values, current].filter(Boolean))].map(value => el('option', { value, text:value })));
    control.value = current || '';
  }

  function draw() {
    const active = results.contains(document.activeElement) && document.activeElement;
    const back = active && (active.dataset.place ? `[data-place=${active.dataset.place}]` : active.dataset.grade ? `[data-grade="${active.dataset.grade}"]` : '');
    paint();
    if (back) results.querySelector(back)?.focus({ preventScroll:true });
  }
  function paint() {
    options(controls.city, data.cities, filter.city);
    options(controls.industry, data.industries, filter.industry);
    controls.city.disabled = !['경남','부산','울산'].includes(filter.region);
    const count = extra.filter(applied).length;
    more.textContent = count ? `세부 필터 · ${count}개 적용` : '세부 필터';
    loadButton.hidden = !data.can_import;
    saveButton.hidden = !data.can_write || !data.stored;
    summary.replaceChildren(...(data.stored ? [el('details', {}, el('summary', { text:`명단 ${data.stored.toLocaleString('ko-KR')}곳${data.levy_hidden ? '' : ' · 납부 기록은 상대에게 말하지 마세요'}` }),
      el('p', { text:'지난 기준일 자료라 지금은 고용을 채운 곳이 있을 수 있습니다. ' + (data.levy_hidden
        ? '보기 권한에서는 공개된 고용 현황만으로 순위를 매깁니다. 직원 수는 상시근로자와 국민연금 가입자 기준이 섞여 있습니다. ' : '공표 자료는 표시된 고용 기준일의 자료입니다. 과거 납부 기록은 귀속연도가 미확인된 내부 참고 자료입니다. ') + '실제 현재 미고용 여부는 통화로 확인하며, 미확인 수치는 추정하지 않습니다.' }))] : []));
    if (!data.stored) return results.replaceChildren(el('div', { class:'ppl-empty' }, el('p', { text:'아직 올린 명단이 없습니다.' }),
      el('p', { class:'ppl-hint', text:data.can_import ? '‘명단 올리기’에서 CSV 파일을 고르세요.' : '운영총괄이 명단을 올리면 여기에 보입니다.' })));
    const pages = Math.max(1, Math.ceil(data.total / data.page_size));
    results.replaceChildren(
      el('div', { class:'ppl-groups pld-places', role:'group', 'aria-label':'정리 상태' }, ...Object.entries(PLACES).map(([key, label]) => {
        const control = button(label, () => set({ place:key, grade:'' }), { kind:'ppl-group', 'data-place':key, 'aria-pressed':String(filter.place === key) });
        control.append(el('b', { text:data.places[key].toLocaleString('ko-KR') }));
        return control;
      })),
      el('div', { class:'pld-grades', role:'group', 'aria-label':'중요도' }, ...Object.entries(GRADES).map(([key, [label, hint]]) =>
        el('button', { type:'button', class:'pld-grade is-' + key, 'data-grade':key, 'aria-pressed':String(filter.grade === key),
          onclick:() => set({ grade:filter.grade === key ? '' : key }) },
        el('strong', { text:`${label} ${data.grades[key].toLocaleString('ko-KR')}` }), el('small', { text:hint })))),
      el('div', { class:'ppl-bar pld-bar' }, el('strong', { role:'status', text:`${PLACES[filter.place]}${filter.grade ? ' · ' + GRADES[filter.grade][0] : ''} · ${data.total.toLocaleString('ko-KR')}곳` }),
        filter.kind === 'company' && data.public_bodies > 0 && button(`공공·학교·병원 ${data.public_bodies.toLocaleString('ko-KR')}곳 숨김`, () => { controls.kind.value = ''; set({ kind:'' }); }, { kind:'ppl-link' }), sort),
      data.items.length ? el('ul', { class:'pld-list', tabindex:'-1', 'aria-label':'발굴 명단' }, ...data.items.map(line))
        : el('div', { class:'ppl-empty' }, el('p', { text:'조건에 맞는 회사가 없습니다.' }), button('조건 초기화', reset)),
      ...(pages > 1 ? [el('nav', { class:'pld-pages', 'aria-label':'쪽 이동' },
        button('이전', () => { filter.page--; void load({ focus:true }); }, { disabled:data.page <= 1 }), el('span', { text:`${data.page} / ${pages}쪽` }),
        button('다음', () => { filter.page++; void load({ focus:true }); }, { disabled:data.page >= pages }))] : []));
  }

  function line(lead) {
    const place = lead.place;
    const due = lead.disposition === 'fulfilled' && place === 'open';
    const linked = lead.linked;
    const state = linked ? linked.existing ? '기존 모회사' : `후보 · ${place === 'fulfilled' ? '고용 충족' : STATUS[linked.status]}`
      : place === 'fulfilled' ? ['고용 충족', lead.recheck_on && lead.recheck_on + ' 재확인'].filter(Boolean).join(' · ')
        : place === 'excluded' ? '제외' : due ? '고용 재확인할 때' : '';
    const newCall = lead.call_eligible ?? (!linked && place === 'open' && !lead.public_body);
    const { numbers, copy } = phoneLinks(lead.phone, {el,button,kind:lead.phone_kind,callable:data.can_write && newCall && dialable(lead)});
    copy?.classList.add('pld-copy');
    const metric = (label, value, cls = '') => el('div', {class:'pld-metric ' + cls}, el('small', {text:label}), el('b', {text:amount(value)}));
    return el('li', { class:'pld-line', 'data-lead':lead.id },
      el('div', { class:'pld-name' }, lead.grade > 0 && el('span', { class:'pld-mark is-' + lead.grade, text:gradeLabel(lead) }),
        el('div', {}, el('strong', { text:lead.name }),
          el('small', { class:'pld-representative', text:lead.representative_name ? `대표자명: ${lead.representative_name} · ${representativeStatus(lead)}` : '대표자명 미확인' }),
          el('div', {class:'pld-contact'}, lead.phone ? el('div', {class:'pld-contact-number'}, numbers) : el('small', {text:'전화번호 미확인'}), copy),
          lead.phone && el('small', {class:'pld-contact-status', text:[phoneKind(lead),phoneStatus(lead),lead.phone_checked_on].filter(Boolean).join(' · ')}),
          el('small', { text:[lead.region, lead.city, lead.industry].filter(Boolean).join(' · ') }),
          lead.address && el('small', { class:'pld-address', text:lead.address }),
          lead.public_body && el('span', { class:'ppl-badge', text:'출자 어려움' }), state && el('span', { class:'ppl-badge' + (due ? ' is-warn' : ''), text:state }),
          lead.disposition_note && el('small', { text:lead.disposition_note }), !newCall && !state && !lead.public_body && lead.call_block_reason && el('small', {text:lead.call_block_reason}))),
      el('div', { class:'pld-fact' },
        el('div', {class:'pld-metrics'}, metric('의무고용',lead.duty_count), metric('고용산입',lead.disabled_count), metric('미고용',lead.shortage, lead.shortage > 0 ? 'is-short' : '')),
        el('small', {class:'pld-source',text:sourceLabel(lead)}),
        el('small', { text:'현재 고용 현황은 통화로 확인' + (lead.repeat_years ? ` · ${lead.repeat_years}년 이상 공표` : '') })),
      el('div', { class:'pld-size', text:countText(lead) }),
      el('div', { class:'pld-act' },
        linked ? button('후보 보기', () => openCompany(linked.id), { class:'ppl-log', 'aria-label':lead.name + ' 후보 보기' })
          : data.can_write && newCall && button(ui.quick && dialable(lead) ? '후보 등록 후 전화' : '후보로 등록', () => void openRegister(lead), { kind:'button', class:'ppl-log pld-primary', 'aria-label':lead.name + (ui.quick && dialable(lead) ? ' 후보 등록 후 전화' : ' 후보로 등록') }),
        ...(!data.can_write || linked?.existing ? [] : linked ? [button('연결 해제', event => void unlink(lead, event.currentTarget), { class:'ppl-log', 'aria-label':lead.name + ' 연결 해제' })] : (['fulfilled','excluded'].includes(place) || due)
          ? [button('다시 볼 곳으로', event => void reopen(lead, event.currentTarget), { class:'ppl-log', 'aria-label':lead.name + ' 다시 볼 곳으로' })]
          : [button('고용 충족', () => openSettle(lead, 'fulfilled'), { class:'ppl-log', 'aria-label':lead.name + ' 고용 충족' }),
            button('제외', () => openSettle(lead, 'excluded'), { class:'ppl-log', 'aria-label':lead.name + ' 제외' })]),
        data.can_write && newCall && !dialable(lead) && el('a', { class:'button button-quiet ppl-log', href:phoneSearch(lead), target:'_blank', rel:'noopener noreferrer', text:'번호 찾기', 'aria-label':lead.name + ' 전화번호 찾기 (새 창)' }),
        button('자세히', () => openFacts(lead), { class:'ppl-log', 'aria-label':lead.name + ' 자세히' })));
  }
  const facts = (lead, editing = false) => el('dl', { class:'ppl-facts' }, ...leadFacts(lead).filter(([term]) => !editing || !['대표자명','대표자 확인'].includes(term)).flatMap(([term, value]) => [el('dt', { text:term }), el('dd', { text:value })]));

  function openFacts(lead) {
    if (!data.can_import || !Object.hasOwn(lead, 'representative_name')) return openDialog(lead.name, facts(lead));
    const name = input({ name:'representative_name', maxlength:200, value:lead.representative_name, placeholder:'대표자명 (기관장 포함)' });
    const status = select('representative_status', Object.entries(REPRESENTATIVE_STATUS), lead.representative_status || 'unknown');
    status.setAttribute('aria-label', '대표자 확인');
    const failure = alertLine();
    const form = el('form', { class:'ppl-form', onsubmit:event => {
      event.preventDefault();
      const value = name.value.trim();
      if (value && status.value === 'unknown') status.value = 'review';
      if (!value) status.value = 'unknown';
      void send(form, failure, () => rpc('erp_sales_parent_lead_set_representative', {
        p_id:lead.id, p_name:value, p_status:status.value,
        p_expected_name:lead.representative_name, p_expected_status:lead.representative_status
      }), () => toast(lead.name + ' · 대표자명을 저장했습니다'));
    } }, field('대표자명', name, true), field('대표자 확인', status, true),
      el('p', { class:'ppl-hint is-wide', text:'대표자·기관장 공개정보를 기록합니다. 실제 접촉 상대와는 별개입니다.' }),
      failure, el('div', { class:'ppl-form-actions' }, el('button', { type:'submit', class:'button', text:'대표자명 저장' })));
    form.addEventListener('input', () => hold(true, false));
    form.addEventListener('change', () => hold(true, false));
    openDialog(lead.name, form, Object.hasOwn(lead, 'phone_status') && button('전화번호·확인 정보 수정', () => {
      if (form.querySelector('[name=representative_name]').value.trim() !== (lead.representative_name || '') || status.value !== lead.representative_status) {
        if (!window.confirm('저장하지 않은 대표자명 변경을 취소하고 전화번호를 수정할까요?')) return;
      }
      hold(false, false); closeDialog(true); openPhone(lead);
    }, {class:'ppl-log'}), facts(lead, true));
  }
  function openPhone(lead) {
    const number = input({name:'lead_phone',type:'tel',maxlength:100,value:lead.phone || ''});
    const kind = select('phone_kind',Object.entries(PHONE_KIND),lead.phone_kind || 'unknown');
    const status = select('phone_status',Object.entries(REPRESENTATIVE_STATUS),lead.phone_status || 'unknown');
    const checked = input({name:'phone_checked_on',type:'date',value:lead.phone_checked_on || '',max:data.today});
    const source = input({name:'phone_source',maxlength:300,value:lead.phone_source || '',placeholder:'예: 회사 홈페이지 / 인사팀 직접 확인'});
    const failure = alertLine();
    const form = el('form',{class:'ppl-form',onsubmit:event => {
      event.preventDefault();
      const value = number.value.trim();
      if (!value) { kind.value='unknown'; status.value='unknown'; checked.value=''; source.value=''; }
      if (value && status.value === 'unknown') status.value = 'review';
      if (value && ['confirmed','public'].includes(status.value) && (!checked.value || !source.value.trim())) {
        failure.textContent=status.value === 'confirmed' ? '직접 확인은 확인일과 근거를 입력해 주세요.' : '공개자료 확인은 조사일과 출처를 입력해 주세요.'; failure.hidden=false; return;
      }
      void send(form,failure,()=>rpc('erp_sales_parent_lead_set_phone',{
        p_id:lead.id,p_phone:value,p_status:status.value,p_kind:kind.value,p_checked_on:checked.value || null,p_source:source.value.trim(),
        p_expected_phone:lead.phone || '',p_expected_status:lead.phone_status,p_expected_kind:lead.phone_kind,p_expected_checked_on:lead.phone_checked_on || null,p_expected_source:lead.phone_source || ''
      }),()=>toast(lead.name+' · 전화번호 및 확인 정보를 저장했습니다'));
    }}, field('전화번호',number,true), field('번호 종류',kind),field('번호 확인',status),field('확인일',checked),field('확인 근거',source,true),
        el('p',{class:'ppl-hint is-wide',text:'발굴 명단의 조사 번호를 수정합니다. 이미 연결된 후보의 연락처와 실제 통화 상대는 별도로 관리합니다.'}),failure,
        el('div',{class:'ppl-form-actions'},el('button',{type:'submit',class:'button',text:'전화번호 저장'})));
    number.addEventListener('input',()=>{if(number.value.trim()!==(lead.phone||'')){status.value=number.value.trim()?'review':'unknown'; checked.value=''; source.value='';kind.value='unknown';}});
    form.addEventListener('input',()=>hold(true,false));form.addEventListener('change',()=>hold(true,false));
    openDialog(lead.name+' · 전화번호 수정',form);
  }
  // 저장이 끝날 때까지 창과 입력을 그대로 두고, 닫거나 다른 화면으로 넘어가지 못하게 한다.
  async function send(body, failure, work, done) {
    if (body.inert) return;
    body.inert = true;
    failure.hidden = true;
    hold(true, true);
    try {
      const value = await work();
      state.changed = true;
      hold(false, false);
      if (!container.isConnected) return;
      closeDialog(true);
      done(value);
      await load();
      results.querySelector('.pld-list')?.focus({ preventScroll:true });
    } catch (error) {
      hold(true, false);
      failure.textContent = errorText(error);
      failure.hidden = false;
    } finally { body.inert = false; }
  }
  const alertLine = () => el('p', { class:'ppl-error', role:'alert', hidden:true });

  async function openRegister(lead) {
    const body = el('div', {}, facts(lead), el('p', { role:'status', text:'비슷한 후보가 있는지 확인하는 중…' }));
    openDialog(lead.name + ' · 후보로 등록', body);
    let similar;
    try { similar = await rpc('erp_sales_parent_lead_check', { p_id:lead.id }); }
    catch (error) { if (body.isConnected) body.replaceChildren(facts(lead), el('p', { class:'ppl-error', role:'alert', text:errorText(error).replace('저장', '확인') })); return; }
    if (!body.isConnected) return;
    const id = crypto.randomUUID();
    const failure = alertLine();
    const phone = ui.quick && input({ name:'phone', type:'tel', maxlength:100, autocomplete:'off', placeholder:'알고 있으면 적어 주세요', value:dialable(lead) ? lead.phone : '' });
    if (phone) phone.addEventListener('input', () => hold(true, false));
    const list = ui.quick ? '전화 돌리기' : '우편 후속';
    // 등록이 먼저다. 번호 저장이 실패해도 등록은 남기고 적은 번호를 알려 준다.
    const register = async link => {
      const row = await rpc('erp_sales_parent_lead_register', { p_id:lead.id, p_prospect_id:id, p_link:link, p_new:similar.length > 0 });
      const number = phone ? phone.value.trim() : '';
      if (!number || row.phone) return { row, lost:number && ![row.phone, lead.phone].includes(number) ? number : '' };
      const { party_id, name, status, status_note, counterpart, next_action, next_action_on, memo, revision } = row;
      try {
        await rpc('erp_sales_parent_save', { p_id:row.id, p_revision:revision,
          p_data:{ party_id, name, status, status_note, counterpart, next_action, next_action_on, memo, phone:number } });
        return { row, lost:'' };
      } catch { return { row, lost:number }; }
    };
    const go = (link, call = false) => send(body, failure, () => register(link), ({ row, lost }) => {
      // 저장하지 못한 번호는 후보의 번호 칸에 남겨 둔다.
      if (lost) ui.keepPhone(row.id, lost);
      toast((link ? `${row.name} 후보에 연결했습니다` : `${row.name} · ${list}에 등록했습니다`) + (lost ? ` · 번호 ${lost}는 저장하지 않았으니 후보에서 확인해 주세요` : ''),
        button('후보 보기', () => openCompany(row.id), { kind:'ppl-link' }));
      if (call && !lost) void openCompany(row.id, {call:true});
    });
    body.replaceChildren(facts(lead),
      similar.length ? el('section', { class:'pld-similar' }, el('h4', { text:'이름이 비슷한 후보가 있습니다' }),
        el('ul', { class:'ppl-list' }, ...similar.map(item => el('li', {}, el('span', { text:[item.name, STATUS[item.status], item.employee_count != null && people(item.employee_count)].filter(Boolean).join(' · ') }),
          button('이 후보에 연결', () => void go(item.id), { class:'ppl-log', 'aria-label':item.name + ' 후보에 연결' }),
          ui.quick && item.status === 'active' && button('연결 후 전화', () => void go(item.id,true), {class:'ppl-log','aria-label':item.name + ' 연결 후 전화'}))))) : '',
      phone ? el('div', { class:'ppl-form' }, field('대표 전화번호 (선택)', phone, true),
        !dialable(lead) && el('a', { class:'ppl-link is-wide', href:phoneSearch(lead), target:'_blank', rel:'noopener noreferrer', text:'번호 찾기 (새 창)' })) : '',
      el('p', { class:'ppl-hint', text:`등록하면 후보 관리의 ${list}에 보입니다. 지금 고용 현황은 전화로 확인해 주세요.` + (similar.length ? ' 이름이 같은 후보가 있으면 새 후보 이름 뒤에 지역을 붙입니다.' : '') }), failure,
      el('div', { class:'ppl-form-actions' }, button(similar.length ? '다른 회사로 새로 등록' : '후보로 등록', () => void go(null), { class:'ppl-log' }),
        ui.quick && button(similar.length ? '새로 등록 후 전화' : '등록 후 전화', () => void go(null,true), {kind:'button'})));
    body.querySelector('.ppl-form-actions .button').focus();
  }

  function openSettle(lead, kind) {
    const full = kind === 'fulfilled';
    const note = input({ name:'note', maxlength:300, required:true, placeholder:full ? '예: 12/28 총무팀 확인, 의무 5명·고용산입 7명' : '예: 공공기관이라 출자 불가' });
    const recheck = full && recheckField({ el, input, field, button }, data.today);
    const failure = alertLine();
    const form = el('form', { class:'ppl-form', onsubmit:event => {
      event.preventDefault();
      if (!note.value.trim()) { note.setCustomValidity(full ? '확인 근거를 입력해 주세요.' : '사유를 입력해 주세요.'); note.reportValidity(); return; }
      void send(form, failure, () => rpc('erp_sales_parent_lead_settle', { p_id:lead.id, p_kind:kind, p_note:note.value.trim(), p_recheck:full && recheck.date.value || null }),
        () => toast(`${lead.name} · ${full ? '고용 충족으로 정리했습니다' : '제외했습니다'}`, button('되돌리기', event => void reopen(lead, event.currentTarget), { kind:'ppl-link' })));
    } }, el('p', { class:'ppl-hint is-wide', text:full ? '실제 전화로 확인했다면 후보 등록 후 전화 화면에서 통화 기록을 남기세요. 직접 확인 근거를 적으면 목록에서 빠지고 재확인일에 다시 올라옵니다.' : '제외한 회사는 제외 목록에 남고 언제든 되돌릴 수 있습니다.' }),
    !full && el('div', { class:'ppl-quick is-wide' }, ...['공공기관·학교·병원','다른 표준사업장 참여','거리가 멂','직원 수 부족'].map(text =>
      button(text, () => { note.value = text; note.setCustomValidity(''); hold(true, false); }, { class:'ppl-log' }))),
    field(full ? '확인 내용 (일자·부서·인원)' : '제외 사유', note, true), full && recheck.node, failure,
    el('div', { class:'ppl-form-actions' }, el('button', { type:'submit', class:'button', text:full ? '고용 충족으로 정리' : '제외' })));
    form.addEventListener('input', () => { note.setCustomValidity(''); hold(true, false); });
    openDialog(`${lead.name} · ${full ? '고용 충족' : '제외'}`, form);
    note.focus();
  }
  async function unlink(lead, control) {
    if (!window.confirm(`${lead.linked.name} 후보와의 연결을 풀까요? 후보와 그 기록은 그대로 남습니다.`)) return;
    control.disabled = true;
    try {
      await rpc('erp_sales_parent_lead_unlink', { p_id:lead.id, p_prospect_id:lead.linked.id });
      state.changed = true;
      toast(`${lead.name} · 연결을 풀었습니다`);
      await load();
    } catch (error) { control.disabled = false; toast(errorText(error)); }
  }
  async function reopen(lead, control) {
    control.disabled = true;
    try {
      await rpc('erp_sales_parent_lead_settle', { p_id:lead.id, p_kind:null, p_note:'', p_recheck:null });
      toast(`${lead.name} · 새로 볼 곳으로 돌렸습니다`);
      await load();
    } catch (error) { control.disabled = false; toast(errorText(error)); }
  }

  function openLoad() {
    const file = input({ type:'file', accept:'.csv,text/csv', name:'file' });
    const failure = alertLine();
    const progress = el('p', { role:'status' });
    const submit = button('올리기', () => void run(), { kind:'button', disabled:true });
    let rows = null;
    const body = el('div', { class:'pld-load' }, el('p', { class:'ppl-hint', text:'첫 줄에 칸 이름이 있는 CSV 파일을 고르세요. 같은 이름·지역·시군구의 회사는 새 값으로 바꾸고, 후보 등록과 정리한 내용은 그대로 둡니다. 파일에 있는 칸을 비워 두면 저장된 값도 지워집니다.' }),
      field('CSV 파일', file), el('details', { class:'ppl-help' }, el('summary', { text:'쓸 수 있는 칸 이름' }), el('p', { text:Object.keys(COLUMNS).join(', ') }),
        el('p', { text:'회사명과 지역은 꼭 필요합니다. 인원기준은 상시근로자나 국민연금, 연속공표는 3이나 10, 구분은 기업이나 공공·학교·병원으로 적으세요. 대표자확인은 공개자료, 재확인 필요, 직접 확인, 미확인 중 하나입니다. 대표자명만 새로 올리면 재확인 필요로 표시합니다. 장애인근로자는 모르면 비워 두세요. 0은 한 명도 없다는 뜻입니다.' })),
      progress, failure, el('div', { class:'ppl-form-actions' }, submit));
    file.addEventListener('change', async () => {
      rows = null; submit.disabled = true; failure.hidden = true; progress.textContent = '';
      if (!file.files[0]) return;
      try { rows = readLeads(await fileText(file.files[0])); progress.textContent = `${rows.length.toLocaleString('ko-KR')}곳을 읽었습니다.`; submit.disabled = false; submit.focus(); }
      catch (error) { failure.textContent = error.message; failure.hidden = false; }
    });
    async function run() {
      if (body.inert || !rows) return;
      body.inert = true; failure.hidden = true;
      hold(true, true);
      let unmatched = 0, added = 0, updated = 0, sent = 0;
      try {
        for (; sent < rows.length; sent += 300) {
          progress.textContent = `올리는 중 · ${sent.toLocaleString('ko-KR')} / ${rows.length.toLocaleString('ko-KR')}곳`;
          const result = await rpc('erp_sales_parent_lead_import', { p_rows:rows.slice(sent, sent + 300) });
          added += result.added; updated += result.updated; unmatched += result.unmatched; state.changed = true;
        }
        hold(false, false);
        if (!container.isConnected) return;
        closeDialog(true);
        toast(`새로 ${added.toLocaleString('ko-KR')}곳, 갱신 ${updated.toLocaleString('ko-KR')}곳을 올렸습니다${unmatched ? ` · 기존후보명을 찾지 못한 곳 ${unmatched}곳` : ''}`);
        await load();
      } catch (error) {
        hold(false, false);
        // 앞서 보낸 묶음은 저장돼 있다. 같은 파일을 다시 올리면 이어서 맞춰진다.
        failure.textContent = `${errorText(error)} ${sent ? `앞의 ${sent.toLocaleString('ko-KR')}곳은 저장됐습니다. 같은 파일을 다시 올리면 됩니다.` : ''}`.trim();
        failure.hidden = false; progress.textContent = '';
        if (sent) void load();
      } finally { body.inert = false; }
    }
    openDialog('명단 올리기', body);
  }

  // 화면은 50곳씩 받으므로 끝 쪽까지 이어 받아 한 파일로 만든다.
  function openSave() {
    const failure = alertLine();
    const progress = el('p', { role:'status' });
    const body = el('div', { class:'pld-load' });
    // make는 모은 회사로 [파일 내용, 파일 이름, 회사 수]를 만든다.
    async function run(query, make) {
      if (body.inert) return;
      body.inert = true; failure.hidden = true;
      try {
        const found = new Map();
        for (let page = 1, pages = 1; page <= pages; page++) {
          progress.textContent = '명단을 모으는 중…';
          const next = await rpc('erp_sales_parent_leads', { p_filter:{ ...query, page:String(page) } });
          if (!body.isConnected) return;
          pages = Math.ceil(next.total / next.page_size);
          for (const lead of next.items) found.set(lead.id, lead);
        }
        const [xlsx] = await Promise.all([import('./erp-parent-leads-xlsx.mjs'), window.JSZip || import('./vendor/jszip-3.10.1.min.js')]);
        const [bytes, name, count] = await make([...found.values()], xlsx);
        // 만드는 동안 창을 닫았거나 다른 화면으로 갔으면 내려받지 않는다.
        if (!body.isConnected) return;
        const url = URL.createObjectURL(new Blob([bytes], { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
        el('a', { href:url, download:name }).click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        closeDialog(true);
        toast(`${count.toLocaleString('ko-KR')}곳을 엑셀로 받았습니다`);
      } catch (error) {
        failure.textContent = '엑셀 파일을 만들지 못했습니다. 다시 시도해 주세요.';
        failure.hidden = false; progress.textContent = '';
      } finally { body.inert = false; }
    }
    const day = data.today.replaceAll('-', '');
    const all = { place:'all', region:'', kind:'' };
    const plain = async (leads, xlsx) => [await xlsx.leadsXlsx(leads, window.JSZip), `태장_발굴명단_${day}_${leads.length}곳.xlsx`, leads.length];
    const sales = async (leads, xlsx) => {
      const rows = xlsx.salesRows(leads, (await rpc('erp_sales_parent_list', {})).items, data.today, ui.mailed);
      return [await xlsx.salesXlsx(rows, window.JSZip), `태장_모회사_영업명단_${day}.xlsx`, rows.length];
    };
    const { page, ...shown } = filter;
    body.append(el('p', { class:'ppl-hint', text:'부담금 납부 기록이 함께 들어갑니다. 내부에서만 보고 밖으로 보내지 마세요.' }), progress, failure,
      el('div', { class:'ppl-form-actions' }, button('영업 명단 (인쇄용)', () => void run(all, sales), { kind:'button' })),
      el('p', { class:'ppl-hint', text:'경남 영업 대상과 전국 전체(후보 포함) 두 탭을 큰 글씨로 만듭니다.' }),
      el('details', {}, el('summary', { text:'발굴 명단 원본으로 받기' }), el('div', { class:'ppl-form-actions' },
        button(`지금 조건 ${data.total.toLocaleString('ko-KR')}곳`, () => void run(shown, plain), { class:'ppl-log', disabled:!data.total }),
        button(`전체 ${data.stored.toLocaleString('ko-KR')}곳`, () => void run(all, plain), { class:'ppl-log' }))));
    openDialog('엑셀 받기', body);
  }

  const saveButton = button('엑셀 받기', openSave, { hidden:true });
  const loadButton = button('명단 올리기', openLoad, { hidden:true });
  results.append(el('p', { role:'status', text:'발굴 명단을 불러오는 중…' }));
  container.replaceChildren(el('div', { class:'ppl-head has-views' }, ui.tabs, summary, el('div', { class:'ppl-actions' }, saveButton, loadButton)),
    el('div', { class:'ppl-search pld-search' }, query, region, more, button('초기화', reset), advanced), results);
  void load();
}
