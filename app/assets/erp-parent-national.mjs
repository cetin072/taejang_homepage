// 서버에서 한 페이지씩 조회한다. 이 화면에서 기존 영업 정보를 수정하지 않는다.
const regions = '경남 부산 울산 서울 경기 인천 강원 충북 충남 대전 세종 전북 전남 광주 경북 대구 제주'.split(' ');
const number = value => value == null ? '—' : value.toLocaleString('ko-KR') + '명';

export function mountNational(host, filter, ui) {
  const { el, button, select, field, rpc, tabs, findLead } = ui;
  const list = el('div', { class:'pld-results', tabindex:'-1' });
  const notice = el('p', { role:'status', class:'ppl-note' });
  const query = el('input', { type:'search', maxlength:100, value:filter.q || '', placeholder:'회사명 · 지역 · 업종 · 대표자 검색', 'aria-label':'전국 기업 검색' });
  const controls = {};
  let serial = 0, timer;
  function choice(key, label, options) {
    const node = controls[key] = select(key, options, filter[key] || '');
    node.addEventListener('change', () => search(1));
    return field(label, node);
  }
  function search(page, move = false) {
    clearTimeout(timer);
    notice.textContent = '';
    Object.assign(filter, { q:query.value.trim(), page });
    for (const [key,node] of Object.entries(controls)) filter[key] = node.value;
    void load(move);
  }
  const schedule = () => { clearTimeout(timer); timer = setTimeout(() => search(1), 320); };
  query.addEventListener('input', e => { if (!e.isComposing) schedule(); });
  query.addEventListener('compositionend', schedule);
  query.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) search(1); });
  const tools = el('div', { class:'ppl-search' }, query,
    button('검색', () => search(1), { kind:'button' }),
    button('초기화', () => { query.value = ''; for (const node of Object.values(controls)) node.value = ''; search(1); query.focus(); }),
    el('div', { class:'ppl-filters pld-filters' },
      choice('region','지역',[['','전국'],['near','경남·부산·울산'], ...regions.map(x => [x,x])]),
      choice('batch','등기 명단',[['','전체'],['mail','신규 등기 전체'],['신규','신규 조사'],['추가','추가 정밀조사'],['1','기존 1차'],['2','기존 2차'],['3','기존 3차']]),
      choice('state','영업 대조',[['','전체'],['open','미등록'],['match','같은 이름 있음'],['prior','기존번호 확인']]),
      choice('size','직원 수',[['','전체'],['100','100명 이상'],['300','300명 이상'],['500','500명 이상'],['1000','1,000명 이상']]),
      choice('phone','전화번호',[['','전체'],['yes','번호 있음']]),
      choice('source','자료 출처',[['','전체'],['E','고용보험'],['P','국민연금 보완']])));
  host.replaceChildren(el('header', { class:'ppl-head has-views' }, tabs,
    el('p', { class:'ppl-summary', text:'고용보험 2025.12 기준 · 국민연금 2026.11 보완' })),
    tools, notice, list);
  function line(row, canAdd) {
    const insurance = row.ref.startsWith('E');
    const action = el('div', { class:'pld-act' });
    if (row.state !== 'open') {
      action.append(el('span', { class:'pld-mark', text:row.state === 'match' ? '같은 이름 있음' : '기존번호 확인' }),
        button('발굴 명단 검색', () => findLead(row.name)));
    } else if (canAdd) {
      const add = button('발굴 명단 추가', async () => {
        if (!window.confirm(row.name + ' · ' + row.region + ' ' + row.city + '\n' + [row.review,row.history,row.caution].filter(Boolean).join(' · ') +
          '\n본사·지점과 기존 접촉 여부를 확인하셨나요? 발굴 명단에만 추가합니다.')) return;
        add.disabled = true;
        try {
          const result = await rpc('erp_sales_parent_national_add', { p_ref:row.ref });
          if (!host.isConnected) return;
          notice.textContent = row.name + (result === 'added' ? ' · 발굴 명단에 추가했습니다.' : ' · 기존 기록이 있어 추가하지 않았습니다.');
          await load();
        } catch (e) {
          notice.textContent = ui.errorText(e);
          add.disabled = false;
        }
      });
      action.append(add);
    }
    const address = row.address || row.source_address;
    const facts = [row.representative && '대표 ' + row.representative,row.phone].filter(Boolean).join(' · ');
    const extra = [row.history,row.caution,row.verification,row.participation && '타사 참여 ' + row.participation,
      row.employment && '고용 자료 ' + row.employment,row.old_no && '기존번호 ' + row.old_no].filter(Boolean);
    return el('li', { class:'pld-line' },
      el('div', {}, el('strong', { text:row.name }), el('small', { text:[row.region,row.city,row.industry].filter(Boolean).join(' · ') }),
        facts && el('small', { class:'pld-phone', text:facts })),
      el('div', {}, row.batch && el('span', { class:'ppl-badge', text:row.batch === '추가' ? '추가 정밀조사' : '신규 조사' }),
        row.round_no && el('span', { class:'ppl-badge', text:'기존 ' + row.round_no + '차' }),
        el('span', { text:row.review }), el('small', { class:'pld-address', text:[row.postal,address].filter(Boolean).join(' ') }),
        el('details', {}, el('summary', { text:'조사 내역' }), el('small', { text:extra.join(' · ') || '추가 자료 없음' }),
          el('small', { text:'고용보험 ' + number(row.insured) + ' · 국민연금 ' + number(row.pension) }))),
      el('div', { class:'pnt-count' }, el('strong', { text:number(insurance ? row.insured : row.pension) }),
        el('small', { text:insurance ? '고용보험' : '국민연금 보완' })), action);
  }
  async function load(move = false) {
    if (!host.isConnected) return;
    const ticket = ++serial;
    list.inert = true;
    list.setAttribute('aria-busy','true');
    try {
      const data = await rpc('erp_sales_parent_national', { p_filter:{ ...filter } });
      if (ticket !== serial || !host.isConnected) return;
      const pages = Math.max(1, Math.ceil(data.total / data.page_size));
      if (filter.page > pages) { filter.page = pages; return void load(move); }
      const nav = el('div', { class:'ppl-actions pld-bar' },
        el('strong', { text:'사업장 ' + data.total.toLocaleString('ko-KR') + '건' }),
        el('div', { class:'ppl-actions' },
          button('이전', () => search(filter.page - 1,true), { disabled:filter.page === 1 }),
          el('span', { text:filter.page + ' / ' + pages }),
          button('다음', () => search(filter.page + 1,true), { disabled:filter.page >= pages })));
      list.replaceChildren(nav, data.items.length ?
        el('ul', { class:'pld-list', 'aria-label':'전국 사업장 목록' }, ...data.items.map(row => line(row,data.can_add))) :
        el('p', { class:'ppl-empty', text:'조건에 맞는 사업장이 없습니다. 검색어나 필터를 바꿔 보세요.' }));
      if (move) nav.scrollIntoView({ block:'start' });
    } catch (e) {
      if (ticket === serial) list.replaceChildren(el('p', { role:'alert', text:ui.errorText(e) }), button('다시 조회', () => void load()));
    } finally {
      if (ticket === serial) { list.inert = false; list.removeAttribute('aria-busy'); }
    }
  }
  list.textContent = '전국 사업장을 불러오는 중…';
  void load();
}
