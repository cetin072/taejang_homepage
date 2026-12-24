// 발굴 명단. 아직 접촉하지 않은 기업을 중요도 순으로 보고 영업할 곳만 후보로 넘긴다.
// 순위·중복·권한 판정은 erp_sales_parent_lead* RPC가 최종 책임진다.
const won = value => Math.round(value / 10000).toLocaleString('ko-KR') + '만원';
export const money = value => value >= 100000000 ? (Math.floor(value / 10000000) / 10).toLocaleString('ko-KR') + '억원' : won(value);
const people = value => value.toLocaleString('ko-KR') + '명';
const PLACES = { open:'새로 볼 곳', linked:'후보 등록됨', fulfilled:'고용 충족', excluded:'제외', all:'전체' };
export const GRADES = { 1:['1순위','부담금 · 경남'], 2:['2순위','부담금 · 부산·울산'], 3:['3순위','부담금 · 그 외 지역'], 4:['4순위','부담금 근거 없음'] };
const STATUS = { active:'협의 진행', hold:'보류', closed:'종료' };

// 0명과 자료 없음을 구분해 쓴다.
export function jobText(lead) {
  if (lead.disabled_count == null) return '고용 현황 모름';
  if (lead.shortage > 0) return lead.disabled_count === 0 ? `장애인 고용 0명 · ${lead.shortage}명 부족` : `${lead.shortage}명 부족 · 고용률 ${lead.rate}%`;
  return `의무 고용 충족 · ${lead.disabled_count}명`;
}
// 실제로 낸 기록과 부족 인원으로 셈한 값을 섞어 보이지 않게 나눈다.
export function levyText(lead) {
  if (lead.levy_paid > 0) return `납부 기록 ${money(lead.levy_paid)}`;
  return lead.scale > 0 ? `연 ${money(lead.scale)} 이상 추정` : '근거 없음';
}
export const gradeLabel = lead => GRADES[lead.grade][0];
export const countText = lead => lead.employee_count == null ? '인원 모름'
  : people(lead.employee_count) + (lead.employee_basis === 'pension' ? ' (국민연금)' : '');
export function leadFacts(lead) {
  return [['중요도', `${gradeLabel(lead)} · ${GRADES[lead.grade][1]}`], ['부담금', levyText(lead)], ['장애인 고용', jobText(lead)],
    ['연속 공표', lead.repeat_years && `${lead.repeat_years}년 이상`], ['직원 수', countText(lead)],
    ['업종', [...new Set([lead.industry, lead.industry_detail])].filter(Boolean).join(' · ')], ['주소', lead.address], ['명단 출처', lead.source]].filter(([, value]) => value);
}

const COLUMNS = { 회사명:'name', 지역:'region', 시군구:'city', 업종:'industry', 세부업종:'industry_detail', 주소:'address', 직원수:'employee_count',
  인원기준:'employee_basis', 의무인원:'duty_count', 장애인근로자:'disabled_count', 연속공표:'repeat_years', 부담금납부액:'levy_paid',
  출처:'source', 기존후보명:'prospect_name', 제외사유:'excluded_reason' };
const NUMBERS = ['employee_count','duty_count','disabled_count','repeat_years','levy_paid'];
function cells(text) {
  const rows = [[]];
  let value = '', quoted = false;
  const push = () => { rows.at(-1).push(value.trim()); value = ''; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') value += c; else if (text[i + 1] === '"') { value += '"'; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === ',') push();
    else if (c === '\n') { push(); rows.push([]); }
    else if (c !== '\r') value += c;
  }
  push();
  return rows.filter(row => row.some(Boolean));
}
// 잘못된 줄은 몇 번째 줄인지 알려 주고 아무것도 올리지 않는다.
export function readLeads(text) {
  const [head = [], ...body] = cells(text.replace(/^\uFEFF/, ''));
  const keys = head.map(name => COLUMNS[name.replace(/\s/g, '')]);
  if (!keys.includes('name') || !keys.includes('region')) throw new Error('첫 줄에 회사명과 지역 칸이 있어야 합니다.');
  if (!body.length) throw new Error('올릴 회사가 없습니다.');
  const seen = new Map();
  return body.map((row, index) => {
    const line = index + 2;
    const lead = {};
    keys.forEach((key, i) => { if (key && row[i]) lead[key] = row[i]; });
    if (!lead.name || !lead.region) throw new Error(`${line}번째 줄에 회사명이나 지역이 없습니다.`);
    for (const key of NUMBERS) if (lead[key] !== undefined) {
      const number = lead[key].replace(/[,\s원명년]/g, '');
      if (!/^\d+$/.test(number)) throw new Error(`${line}번째 줄의 숫자를 확인해 주세요: ${lead[key]}`);
      lead[key] = Number(number);
    }
    if (lead.repeat_years !== undefined && ![3, 10].includes(lead.repeat_years)) throw new Error(`${line}번째 줄의 연속공표는 3이나 10이어야 합니다.`);
    if (lead.employee_basis) {
      if (!['상시근로자','국민연금'].includes(lead.employee_basis)) throw new Error(`${line}번째 줄의 인원기준은 상시근로자나 국민연금이어야 합니다.`);
      lead.employee_basis = lead.employee_basis === '국민연금' ? 'pension' : 'full';
    }
    const key = [lead.name.replace(/주식회사|유한회사|㈜|\([^)]*\)|\s/g, '').toLowerCase(), lead.region, lead.city || ''].join('|');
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

export const emptyFilter = () => ({ place:'open', region:'near', page:1 });

// state는 화면을 오가도 조건을 지키도록 부르는 쪽이 보관한다.
export function mountLeads(container, state, ui) {
  const { el, button, field, input, select, openDialog, closeDialog, rpc, errorText, toast, openCompany } = ui;
  let data = null, token = 0, timer;
  const filter = state.filter;
  const results = el('div', { class:'pld-results' });
  const extra = ['city','industry','size','job','repeat','levy'];
  const summary = el('p', { class:'ppl-hint' });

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
      if (focus) results.querySelector('.pld-list')?.focus({ preventScroll:true });
    } catch (error) {
      if (mine !== token || !container.isConnected) return;
      results.replaceChildren(el('p', { class:'ppl-error', role:'alert', text:String(error?.message).includes('ERP_FORBIDDEN')
        ? errorText(error) : '발굴 명단을 불러오지 못했습니다.' }), button('다시 시도', () => void load()));
    } finally { if (mine === token) results.removeAttribute('aria-busy'); }
  }
  function set(changes) { Object.assign(filter, { page:1 }, changes); void load(); }

  const query = input({ type:'search', name:'lead-search', value:filter.search || '', placeholder:'회사 이름 검색', 'aria-label':'회사 이름 검색' });
  const search = () => { clearTimeout(timer); timer = setTimeout(() => { if ((filter.search || '') !== query.value.trim()) set({ search:query.value.trim() }); }, 250); };
  query.addEventListener('input', event => { if (!event.isComposing) search(); });
  query.addEventListener('compositionend', search);
  const region = select('region', [['near','경남·부산·울산'],['경남','경남'],['부산','부산'],['울산','울산'],['far','그 외 지역'],['','전국']], filter.region);
  region.addEventListener('change', () => set({ region:region.value, city:'' }));
  const more = button('세부 필터', () => { advanced.hidden = !advanced.hidden; more.setAttribute('aria-expanded', String(!advanced.hidden)); },
    { 'aria-controls':'pld-filters', 'aria-expanded':'false' });
  const controls = {};
  function choice(label, key, options) {
    controls[key] = select(key, options, filter[key] || '');
    controls[key].addEventListener('change', () => set({ [key]:controls[key].value }));
    return field(label, controls[key]);
  }
  const advanced = el('div', { class:'ppl-filters pld-filters', id:'pld-filters', hidden:!extra.some(key => filter[key]) },
    choice('시군구', 'city', [['','전체']]), choice('업종', 'industry', [['','전체']]),
    choice('직원 수', 'size', [['','전체'],['80','80~99명'],['100','100~299명'],['300','300~499명'],['500','500~999명'],['1000','1,000명 이상']]),
    choice('부담금 규모', 'levy', [['','전체'],['any','근거 있음'],['50','5천만원 이상'],['100','1억원 이상']]),
    choice('장애인 고용', 'job', [['','전체'],['short','부족 확인'],['zero','0명'],['unknown','모름']]),
    choice('연속 공표', 'repeat', [['','전체'],['3','3년 이상'],['10','10년 이상']]));
  if (!advanced.hidden) more.setAttribute('aria-expanded', 'true');
  const sort = select('sort', [['priority','중요도 순'],['levy','부담금 큰 순'],['size','직원 많은 순'],['name','이름 순']], filter.sort || 'priority');
  sort.addEventListener('change', () => set({ sort:sort.value }));
  function reset() {
    for (const key of Object.keys(filter)) delete filter[key];
    Object.assign(filter, emptyFilter());
    query.value = ''; region.value = filter.region; sort.value = 'priority';
    for (const control of Object.values(controls)) control.value = '';
    void load();
  }
  function options(control, values, current) {
    control.replaceChildren(el('option', { value:'', text:'전체' }), ...[...new Set([...values, current].filter(Boolean))].map(value => el('option', { value, text:value })));
    control.value = current || '';
  }

  function draw() {
    options(controls.city, data.cities, filter.city);
    options(controls.industry, data.industries, filter.industry);
    controls.city.disabled = !['경남','부산','울산'].includes(filter.region);
    const applied = extra.filter(key => filter[key]).length;
    more.textContent = applied ? `세부 필터 · ${applied}개 적용` : '세부 필터';
    loadButton.hidden = !data.can_import;
    summary.textContent = data.stored ? `명단 ${data.stored.toLocaleString('ko-KR')}곳. 지난 기준일 자료라 지금은 고용을 채운 곳이 있을 수 있습니다. 납부 기록은 내부 참고용이니 상대에게 말하지 마세요.` : '';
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
      el('div', { class:'ppl-bar pld-bar' }, el('strong', { role:'status', text:`${PLACES[filter.place]}${filter.grade ? ' · ' + GRADES[filter.grade][0] : ''} · ${data.total.toLocaleString('ko-KR')}곳` }), sort),
      data.items.length ? el('ul', { class:'pld-list', tabindex:'-1', 'aria-label':'발굴 명단' }, ...data.items.map(line))
        : el('div', { class:'ppl-empty' }, el('p', { text:'조건에 맞는 회사가 없습니다.' }), button('조건 초기화', reset)),
      pages > 1 && el('nav', { class:'pld-pages', 'aria-label':'쪽 이동' },
        button('이전', () => { filter.page--; void load({ focus:true }); }, { disabled:data.page <= 1 }), el('span', { text:`${data.page} / ${pages}쪽` }),
        button('다음', () => { filter.page++; void load({ focus:true }); }, { disabled:data.page >= pages })));
  }

  function line(lead) {
    const place = lead.place;
    const due = lead.disposition === 'fulfilled' && place === 'open';
    const state = place === 'linked' ? `후보 · ${lead.linked.employment_status === 'fulfilled' ? '고용 충족' : STATUS[lead.linked.status]}`
      : place === 'fulfilled' ? ['고용 충족', lead.recheck_on && lead.recheck_on + ' 재확인'].filter(Boolean).join(' · ')
        : place === 'excluded' ? '제외' : due ? '고용 재확인할 때' : '';
    return el('li', { class:'pld-line', 'data-lead':lead.id },
      el('div', { class:'pld-name' }, el('span', { class:'pld-mark is-' + lead.grade, text:gradeLabel(lead) }),
        el('div', {}, el('strong', { text:lead.name }), el('small', { text:[lead.region, lead.city, lead.industry].filter(Boolean).join(' · ') }),
          state && el('span', { class:'ppl-badge' + (due ? ' is-warn' : ''), text:state }),
          lead.disposition_note && el('small', { text:lead.disposition_note }))),
      el('div', { class:'pld-fact' }, el('b', { text:levyText(lead) }), el('small', { text:jobText(lead) + (lead.repeat_years ? ` · ${lead.repeat_years}년 이상 공표` : '') })),
      el('div', { class:'pld-size', text:countText(lead) }),
      el('div', { class:'pld-act' },
        place === 'linked' ? button('후보 보기', () => openCompany(lead.linked.id), { class:'ppl-log', 'aria-label':lead.name + ' 후보 보기' })
          : data.can_write && place !== 'excluded' && button('후보로 등록', () => void openRegister(lead), { kind:'button', class:'ppl-log', 'aria-label':lead.name + ' 후보로 등록' }),
        ...(place === 'linked' || !data.can_write ? [] : ['fulfilled','excluded'].includes(place)
          ? [button('다시 볼 곳으로', event => void reopen(lead, event.currentTarget), { class:'ppl-log', 'aria-label':lead.name + ' 다시 볼 곳으로' })]
          : [button('고용 충족', () => openSettle(lead, 'fulfilled'), { class:'ppl-log', 'aria-label':lead.name + ' 고용 충족' }),
            button('제외', () => openSettle(lead, 'excluded'), { class:'ppl-log', 'aria-label':lead.name + ' 제외' })]),
        button('자세히', () => openDialog(lead.name, facts(lead)), { class:'ppl-log', 'aria-label':lead.name + ' 자세히' })));
  }
  const facts = lead => el('dl', { class:'ppl-facts' }, ...leadFacts(lead).flatMap(([term, value]) => [el('dt', { text:term }), el('dd', { text:value })]));

  // 저장이 끝날 때까지 창과 입력을 그대로 둔다.
  async function send(body, failure, work, message) {
    if (body.inert) return;
    body.inert = true;
    failure.hidden = true;
    try {
      const value = await work();
      if (!container.isConnected) return;
      if (body.isConnected) closeDialog(true);
      state.changed = true;
      toast(typeof message === 'function' ? message(value) : message);
      await load();
    } catch (error) {
      failure.textContent = errorText(error);
      failure.hidden = false;
      if (!body.isConnected && container.isConnected) toast(failure.textContent);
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
    const go = link => send(body, failure, () => rpc('erp_sales_parent_lead_register', { p_id:lead.id, p_prospect_id:id, p_link:link, p_new:similar.length > 0 }),
      row => link ? `${row.name} 후보에 연결했습니다` : `${lead.name} · 협의 진행에 등록했습니다`);
    body.replaceChildren(facts(lead),
      similar.length ? el('section', { class:'pld-similar' }, el('h4', { text:'이름이 비슷한 후보가 있습니다' }),
        el('ul', { class:'ppl-list' }, ...similar.map(item => el('li', {}, el('span', { text:[item.name, STATUS[item.status], item.employee_count != null && people(item.employee_count)].filter(Boolean).join(' · ') }),
          button('이 후보에 연결', () => void go(item.id), { class:'ppl-log', 'aria-label':item.name + ' 후보에 연결' }))))) : '',
      el('p', { class:'ppl-hint', text:'등록하면 후보 관리의 협의 진행에 보입니다. 지금 고용 현황은 전화로 확인해 주세요.' }), failure,
      el('div', { class:'ppl-form-actions' }, button(similar.length ? '다른 회사로 새로 등록' : '후보로 등록', () => void go(null), { kind:'button' })));
    body.querySelector('.ppl-form-actions .button').focus();
  }

  function openSettle(lead, kind) {
    const full = kind === 'fulfilled';
    const note = input({ name:'note', maxlength:300, required:!full, placeholder:full ? '예: 총무팀 통화, 의무 5명·고용 7명' : '예: 공공기관이라 출자 불가' });
    const year = Number(data.today.slice(0, 4)) + 1;
    const recheck = input({ type:'date', name:'recheck', value:`${year}-01-10`, min:new Date(Date.parse(data.today) + 86400000).toISOString().slice(0, 10) });
    const failure = alertLine();
    const form = el('form', { class:'ppl-form', onsubmit:event => {
      event.preventDefault();
      if (!full && !note.value.trim()) { note.setCustomValidity('사유를 입력해 주세요.'); note.reportValidity(); return; }
      void send(form, failure, () => rpc('erp_sales_parent_lead_settle', { p_id:lead.id, p_kind:kind, p_note:note.value.trim(), p_recheck:full && recheck.value || null }),
        `${lead.name} · ${full ? '고용 충족으로 정리했습니다' : '제외했습니다'}`);
    } }, el('p', { class:'ppl-hint is-wide', text:full ? '의무 고용을 채운 회사는 목록에서 빠지고, 재확인일이 되면 다시 올라옵니다.' : '제외한 회사는 제외 목록에 남고 언제든 되돌릴 수 있습니다.' }),
    !full && el('div', { class:'ppl-quick is-wide' }, ...['공공기관·학교·병원','다른 표준사업장 참여','거리가 멂','직원 수 부족'].map(text =>
      button(text, () => { note.value = text; note.setCustomValidity(''); }, { class:'ppl-log' }))),
    field(full ? '확인 내용 (선택)' : '제외 사유', note, true), full && field('재확인일', recheck), failure,
    el('div', { class:'ppl-form-actions' }, el('button', { type:'submit', class:'button', text:full ? '고용 충족으로 정리' : '제외' })));
    note.addEventListener('input', () => note.setCustomValidity(''));
    openDialog(`${lead.name} · ${full ? '고용 충족' : '제외'}`, form);
    note.focus();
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
    const body = el('div', { class:'pld-load' }, el('p', { class:'ppl-hint', text:'첫 줄에 칸 이름이 있는 CSV 파일을 고르세요. 같은 이름·지역·시군구의 회사는 숫자만 갱신하고, 후보 등록과 정리한 내용은 그대로 둡니다.' }),
      field('CSV 파일', file), el('details', { class:'ppl-help' }, el('summary', { text:'쓸 수 있는 칸 이름' }), el('p', { text:Object.keys(COLUMNS).join(', ') }),
        el('p', { text:'회사명과 지역은 꼭 필요합니다. 인원기준은 상시근로자나 국민연금, 연속공표는 3이나 10으로 적으세요. 장애인근로자는 모르면 비워 두세요. 0은 한 명도 없다는 뜻입니다.' })),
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
      let added = 0, updated = 0, sent = 0;
      try {
        for (; sent < rows.length; sent += 300) {
          progress.textContent = `올리는 중 · ${sent.toLocaleString('ko-KR')} / ${rows.length.toLocaleString('ko-KR')}곳`;
          const result = await rpc('erp_sales_parent_lead_import', { p_rows:rows.slice(sent, sent + 300) });
          added += result.added; updated += result.updated;
        }
        if (!container.isConnected) return;
        if (body.isConnected) closeDialog(true);
        state.changed = true;
        toast(`새로 ${added.toLocaleString('ko-KR')}곳, 갱신 ${updated.toLocaleString('ko-KR')}곳을 올렸습니다`);
        await load();
      } catch (error) {
        // 앞서 보낸 묶음은 저장돼 있다. 같은 파일을 다시 올리면 이어서 맞춰진다.
        failure.textContent = `${errorText(error)} ${sent ? `앞의 ${sent.toLocaleString('ko-KR')}곳은 저장됐습니다. 같은 파일을 다시 올리면 됩니다.` : ''}`.trim();
        failure.hidden = false; progress.textContent = '';
        if (sent) void load();
      } finally { body.inert = false; }
    }
    openDialog('명단 올리기', body);
  }

  const loadButton = button('명단 올리기', openLoad, { hidden:true });
  results.append(el('p', { role:'status', text:'발굴 명단을 불러오는 중…' }));
  container.replaceChildren(el('div', { class:'ppl-head has-views' }, ui.tabs, summary, el('div', { class:'ppl-actions' }, loadButton)),
    el('div', { class:'ppl-search pld-search' }, query, region, more, button('초기화', reset), advanced), results);
  void load();
}
