// 모회사 유치 현황을 볼 사람 지정. 지정 대상과 권한은 erp_sales_parent_set_access가 최종 판정한다.
const LEVELS = { view:'보기만', record:'기록까지' };
const AS = { view:'보기만으로', record:'기록까지로' };

export async function openAccess({ el, button, input, segments, openDialog, rpc, errorText }) {
  const body = el('div', { class:'pac' }, el('p', { role:'status', text:'지정한 사람을 불러오는 중…' }));
  openDialog('볼 사람 지정', body);
  let state;
  try { state = await rpc('erp_sales_parent_access', {}); }
  catch (error) {
    if (body.isConnected) body.replaceChildren(el('p', { role:'alert', text:String(error?.message).includes('ERP_FORBIDDEN')
      ? errorText(error) : '지정한 사람을 불러오지 못했습니다.' }));
    return;
  }
  if (!body.isConnected) return;
  const status = el('p', { class:'pac-status', role:'status' });
  const failure = el('p', { class:'ppl-error', role:'alert', hidden:true });
  const grants = el('div');
  const results = el('div', { class:'pac-results', role:'radiogroup', 'aria-label':'직원 선택' });
  const query = input({ type:'search', name:'person', placeholder:'이름 검색', 'aria-label':'이름 검색', autocomplete:'off' });
  const level = segments('권한', 'level', Object.entries(LEVELS), 'view');
  const submit = button('지정', () => add(), { kind:'button' });
  let picked = null;
  let busy = false;
  const label = person => [person.name, person.position || '직책 미지정'].join(' · ');

  async function change(person, next, message) {
    if (busy) return;
    busy = body.inert = true;
    failure.hidden = true;
    status.textContent = '';
    const current = state.grants.find(grant => grant.profile_id === person.id);
    try {
      state = await rpc('erp_sales_parent_set_access', { p_profile_id:person.id, p_level:next, p_expected:current?.id ?? null });
      if (picked?.id === person.id) { picked = null; query.value = ''; }
      status.textContent = message;
    } catch (error) {
      failure.textContent = errorText(error);
      failure.hidden = false;
      // 결과가 불확실하거나 다른 화면에서 바뀌었을 수 있으므로 실제 지정 상태를 다시 보여 준다.
      try { state = await rpc('erp_sales_parent_access', {}); } catch { /* 위 오류를 그대로 보여 준다. */ }
    } finally { busy = body.inert = false; }
    draw();
  }
  function add() {
    if (!picked) { failure.textContent = '볼 사람을 먼저 선택해 주세요.'; failure.hidden = false; return; }
    const next = level.querySelector('input:checked').value;
    void change(picked, next, `${label(picked)} · ${AS[next]} 지정했습니다.`);
  }

  function draw() {
    grants.replaceChildren(el('h4', { text:`지금 볼 수 있는 사람 ${state.grants.length}명` }), state.grants.length
      ? el('ul', { class:'agt-links' }, ...state.grants.map(grant => {
        const person = { id:grant.profile_id, name:grant.name, position:grant.position };
        const other = grant.level === 'view' ? 'record' : 'view';
        return el('li', {}, el('span', {}, el('strong', { text:label(person) }),
          el('small', { text:LEVELS[grant.level] + (grant.active ? '' : ' · 계정이 꺼져 있어 지금은 볼 수 없음') })),
        el('span', { class:'ppl-actions' },
          grant.active && button(AS[other] + ' 변경', () => void change(person, other, `${label(person)} · ${AS[other]} 바꿨습니다.`),
            { class:'ppl-log', 'aria-label':`${label(person)} ${AS[other]} 변경` }),
          button('해제', () => void change(person, null, `${label(person)} 지정을 해제했습니다. 이제 볼 수 없습니다.`),
            { class:'ppl-log', 'aria-label':label(person) + ' 해제' })));
      })) : el('p', { class:'ppl-hint', text:'아직 지정한 사람이 없습니다. 운영총괄만 볼 수 있습니다.' }));
    search();
  }
  function search() {
    const text = query.value.trim().toLowerCase();
    const given = new Set(state.grants.map(grant => grant.profile_id));
    const found = state.accounts.filter(person => !given.has(person.id) && person.name.toLowerCase().includes(text));
    if (picked && !found.some(person => person.id === picked.id)) picked = null;
    submit.disabled = !picked;
    results.replaceChildren(...(found.length ? found.map(person => el('label', {},
      el('input', { type:'radio', name:'pac-person', value:person.id, checked:picked?.id === person.id,
        onchange:() => { picked = person; submit.disabled = false; failure.hidden = true; } }),
      el('span', {}, el('strong', { text:person.name }), ' ' + (person.position || '직책 미지정'))))
      : [el('p', { class:'ppl-hint', text:'지정할 수 있는 직원이 없습니다. 이름과 계정 상태를 확인하세요.' })]));
  }
  query.addEventListener('input', search);
  body.replaceChildren(
    el('p', { class:'ppl-hint', text:'지정한 사람에게 모회사 유치 현황만 추가로 보입니다. 보상 약정과 매출·정산은 보이지 않습니다.' }),
    status, failure, grants,
    el('section', { class:'pac-add' }, el('h4', { text:'사람 추가' }), query, results, level,
      el('p', { class:'ppl-hint', text:'보기만은 조회만 합니다. 기록까지는 활동·협의·단계·일정·회사 정보·자료를 저장하고 통화 스크립트를 고쳐 게시할 수 있습니다.' }),
      el('div', { class:'ppl-form-actions' }, submit)));
  draw();
}
