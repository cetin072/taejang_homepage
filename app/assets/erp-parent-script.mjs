// 전화하면서 보는 통화 스크립트 창. 회사 화면의 메모·결과 버튼을 함께 쓸 수 있게 화면을 막지 않는다.
// 권한과 게시 판 관리는 erp_sales_parent_script·erp_sales_parent_publish_script RPC가 최종 책임진다.
const HELP = '# 는 위쪽 탭, ## 는 소제목입니다. 따옴표로 시작하는 줄은 그대로 읽을 말로 크게 보이고, ‘- 상대 말: "우리 답"’은 상대 말별 답으로 보입니다. 대사의 [회사명]은 선택 회사 이름으로 보입니다.';


// 본문을 탭(#)과 항목(##)으로 나눈다. from·to는 항목이 차지하는 줄이며 그 항목만 고칠 때 쓴다.
export function parseScript(body) {
  const tabs = [];
  const lines = body.split('\n');
  let tab, part;
  const openTab = (title, at = null) => tabs.push(tab = { title, at, parts:[] });
  const openPart = (title, from) => tab.parts.push(part = { title, from, to:from + 1, lines:[] });
  lines.forEach((line, at) => {
    const [, mark, title] = line.match(/^(##?)\s+(.*\S)\s*$/) || [];
    if (mark === '#') { openTab(title, at); part = null; return; }
    if (mark) { if (!tab) openTab('기본'); openPart(title, at); return; }
    if (!part) {
      if (!line.trim()) return;
      if (!tab) openTab('기본');
      openPart('', at);
    }
    part.lines.push(line);
    if (line.trim()) part.to = at + 1;
  });
  return tabs;
}

export function replacePart(body, part, text) {
  const lines = body.split('\n');
  lines.splice(part.from, part.to - part.from, text.trim());
  return lines.join('\n').trim();
}

// 항목을 지운다. 탭에 남는 항목이 없으면 탭도 지운다.
export function removePart(body, part) {
  const tab = parseScript(body).find(row => row.parts.some(one => one.from === part.from));
  const from = tab.parts.length === 1 && tab.at !== null ? tab.at : part.from;
  const lines = body.split('\n');
  lines.splice(from, part.to - from);
  return lines.join('\n').trim();
}

export function readLine(line) {
  const text = line.trim();
  const reply = text.match(/^[-•]\s*(.+?)\s*:\s*(["“(].*)$/);
  if (reply && /["“]/.test(reply[2])) return { kind:'reply', label:reply[1], text:reply[2] };
  if (/^[-•]\s*/.test(text)) return { kind:'rule', text:text.replace(/^[-•]\s*/, '') };
  return { kind:/^["“]/.test(text) ? 'say' : 'note', text };
}

// 예전 판의 조작 안내만 읽기 화면에서 정리한다. 대사와 편집·복원용 원문에는 적용하지 않는다.
function readingGuide(text) {
  if (/^상대방의?\s+말을\s+누르세요[.!]?$/.test(text)) return '상황별 답변';
  return text.replace(/^연결되면\s+[‘'“"]?담당자[’'”"]?\s*탭을\s+누르세요[.!]?$/, '연결되면 → 담당자');
}

const when = value => new Date(value).toLocaleString('ko-KR', { timeZone:'Asia/Seoul', month:'numeric', day:'numeric', hourCycle:'h23', hour:'2-digit', minute:'2-digit' });

export function openScript(host, { el, button, rpc, errorText, place, company = () => null, onclose }) {
  const title = el('h3', { tabindex:'-1', text:'통화 스크립트' });
  const stamp = el('small', { class:'psc-stamp' });
  const tools = el('div', { class:'psc-tools' });
  const tabBar = el('div', { class:'psc-tabs', role:'group', 'aria-label':'스크립트 종류' });
  const status = el('p', { class:'psc-status', role:'status' });
  const body = el('div', { class:'psc-body', role:'region', 'aria-label':'스크립트 본문', tabindex:'0' });
  const node = el('section', { class:'psc', 'aria-label':'통화 스크립트', tabindex:'-1', onkeydown:event => {
    if (event.key === 'Escape' && !event.isComposing) { event.stopPropagation(); close(); }
    // 창을 열거나 탭을 바꾼 직후에도 뒤쪽 회사 목록 대신 대본을 넘긴다.
    if (!['PageDown','PageUp'].includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || event.isComposing || body.querySelector('.psc-editor')) return;
    event.preventDefault();
    body.scrollTop += (event.key === 'PageDown' ? 1 : -1) * Math.max(1, body.clientHeight - 32);
  } }, el('header', { class:'psc-head' }, el('div', {}, title, stamp), tools, button('닫기', () => close())), tabBar, status, body);
  let state = null, tabTitle = null, tabAt = 0, dirty = false, busy = false;
  // screen은 화면이 바뀔 때마다 오른다. 늦게 온 응답이 그 사이 연 화면을 덮지 않게 한다. live는 지금 판을 읽는 중이다.
  let screen = 0, live = false;

  function draw(...nodes) { screen += 1; live = false; body.replaceChildren(...nodes); }
  function say(text, bad = false) { status.textContent = text; status.classList.toggle('is-bad', bad); }
  // 회사 화면에서 쓰는 중이면 초점을 가져오지 않는다.
  function refocus(target = title) {
    const now = document.activeElement;
    if (!now || now === document.body || node.contains(now)) target.focus({ preventScroll:true });
  }

  function leave() { return !busy && (!dirty || window.confirm('게시하지 않은 내용이 있습니다. 버릴까요?')); }
  function close() {
    if (!leave()) return false;
    dirty = false;
    observer.disconnect();
    node.remove();
    onclose();
    return true;
  }
  const observer = new ResizeObserver(() => { if (node.isConnected) place(node); else observer.disconnect(); });
  host.append(node);
  observer.observe(host);
  place(node);
  title.focus({ preventScroll:true });

  const forbidden = error => /\bERP_FORBIDDEN\b/.test(error?.message);
  function clearScript() {
    state = null;
    dirty = false;
    tools.replaceChildren(); tabBar.replaceChildren(); stamp.textContent = '';
  }
  function unavailable(error) {
    clearScript();
    say('');
    draw(el('p', { class:'psc-error', role:'alert', text:forbidden(error) ? errorText(error) : '스크립트를 불러오지 못했습니다.' }),
      button('다시 시도', () => void load()));
  }
  async function load(message = '', bad = false) {
    clearScript();
    say('스크립트를 불러오는 중…');
    draw();
    try { state = await rpc('erp_sales_parent_script', {}); }
    catch (error) { return unavailable(error); }
    if (!node.isConnected) return;
    say(message, bad);
    show();
  }

  // 연결 실패 때는 보던 판을 유지하되, 읽기 권한이 없다는 응답이면 이전 자료를 지운다.
  async function latest(failure = '') {
    const at = screen;
    let next;
    try {
      next = await rpc('erp_sales_parent_script', {});
    } catch (error) {
      if (!node.isConnected || !state) return;
      if (forbidden(error)) unavailable(error);
      else if (!busy && at === screen && failure) say(failure, true);
      return;
    }
    if (!node.isConnected || !state) return;
    if (!busy && at === screen) return next;
    // 탭 이동으로 늦어진 허용 응답은 버려도 권한 회수는 현재 화면에 적용한다.
    if (state.can_edit && !next.can_edit) applyCurrent(next);
  }
  // 기록 권한만 해제되면 쓰던 글과 사유를 복사할 수 있게 남긴다. 지난 판과 게시 도구는 지운다.
  function keepDraft() {
    const fields = [...body.querySelectorAll('.psc-editor textarea, .psc-editor input')];
    for (const field of fields) field.readOnly = true;
    tools.replaceChildren(button('지금 판 보기', () => void showNow()));
    tabBar.replaceChildren();
    stamp.textContent = '';
    say('고칠 권한이 없습니다. 지금 판을 열기 전에 게시하지 않은 내용을 복사해 두세요.', true);
    draw(el('div', { class:'psc-editor' }, ...fields));
  }
  // 새 통화는 첫 탭부터 시작한다. 지난 판과 편집 화면에서는 읽는 부분의 회사명만 바꾼다.
  let selected = company()?.id;
  function syncCompany() {
    const row = company();
    const changed = row?.id !== selected;
    selected = row?.id;
    if (changed && live && !busy) {
      tabTitle = null;
      tabAt = 0;
      show();
      return;
    }
    for (const label of body.querySelectorAll('.psc-company')) label.textContent = row?.name || '[회사명]';
  }
  async function refresh() {
    if (!node.isConnected) return;
    syncCompany();
    if (!state || busy) return;
    const next = await latest();
    // 편집·복원 기준 판을 몰래 바꾸면 다른 사람이 게시한 내용을 덮을 수 있다.
    if (next && (live || !next.can_edit)) applyCurrent(next);
  }
  function applyCurrent(next) {
    const changed = state.version !== next.version;
    if (!changed && state.can_edit === next.can_edit) return;
    state = next;
    if (dirty) return keepDraft();
    say(changed ? `새로 게시된 ${next.version}판으로 바꿨습니다.` : '');
    const top = body.scrollTop;
    show();
    body.scrollTop = top;
  }
  async function showNow() {
    if (!leave()) return;
    const next = await latest('지금 판을 불러오지 못했습니다. 다시 시도해 주세요.');
    if (!next) return;
    state = next;
    dirty = false;
    say('');
    show();
    refocus();
  }

  // 편집 원문은 유지하고, 읽는 대사에만 회사명을 텍스트로 넣는다.
  const spoken = text => text.split(/("[^"]*"|“[^”]*”)/).filter(piece => piece.trim())
    .map(piece => el('span', { class:/^["“]/.test(piece) ? 'psc-quote' : 'psc-cue' },
      ...piece.trim().split(/(\[회사명\])/).map(word => word === '[회사명]' ? el('span', { class:'psc-company', text:company()?.name || word }) : word)));
  function content(lines) {
    const rows = lines.filter(line => line.trim()).map(readLine);
    return rows.map(row => {
      if (row.kind === 'reply') return el('dl', { class:'psc-reply' }, el('dt', { text:row.label }), el('dd', {}, ...spoken(row.text)));
      return el('p', { class:'psc-' + row.kind }, ...(row.kind === 'say' ? spoken(row.text) : [readingGuide(row.text)]));
    });
  }

  // old가 있으면 지난 판을 읽기만 한다.
  function show(old = null) {
    const view = old || state;
    const tabs = parseScript(view.body);
    stamp.textContent = view.version ? `${view.version}판 · ${when(view.published_at)} · ${view.published_by}` : '';
    tools.replaceChildren(...(old ? [button('이 판으로 되돌리기', event => {
      const from = event.currentTarget;
      if (window.confirm(`${old.version}판 내용을 새 판으로 게시할까요?`)) void publish(old.body, `${old.version}판으로 되돌림`, from);
    }), button('지금 판 보기', () => void showNow())]
      : state.can_edit && state.version ? [button('전체 고치기', () => editAll()), button('지난 판', () => void showVersions())] : []));
    if (!tabs.length) {
      tabBar.replaceChildren();
      draw(el('p', { class:'psc-note', text:state.can_edit ? '아직 게시한 스크립트가 없습니다.' : '아직 게시한 스크립트가 없습니다. 게시하면 여기에 보입니다.' }),
        state.can_edit ? button('스크립트 쓰기', () => editAll(), { kind:'button' }) : '');
      live = !old;
      return;
    }
    // 게시한 뒤에도 보던 탭에 머문다. 이름을 바꿨으면 같은 자리를 연다.
    const found = tabs[tabAt]?.title === tabTitle ? tabAt : tabs.findIndex(tab => tab.title === tabTitle);
    const pick = at => {
      tabAt = at; tabTitle = tabs[at].title;
      [...tabBar.children].forEach((control, i) => control.setAttribute('aria-pressed', String(i === at)));
      draw(...tabs[at].parts.map(part => card(part, !old && state.can_edit)));
      live = !old;
      body.scrollTop = 0;
    };
    tabBar.replaceChildren(...tabs.map((tab, at) => button(tab.title, () => { if (leave()) { dirty = false; say(''); pick(at); } }, { kind:'psc-tab' })));
    tabBar.hidden = tabs.length < 2;
    pick(found >= 0 ? found : Math.min(tabAt, tabs.length - 1));
  }

  function card(part, editable) {
    const box = el('article', { class:'psc-part' });
    const heading = readingGuide(part.title);
    box.replaceChildren(
      el('div', { class:'psc-part-head' }, heading && el('h4', { text:heading }),
        editable && button('고치기', () => {
          if (!leave()) return;
          dirty = false;
          say('');
          // 한 번에 한 항목만 고친다.
          const top = body.scrollTop;
          show();
          body.scrollTop = top;
          const target = [...body.children].find(child => child.source?.from === part.from);
          target?.edit();
        }, { kind:'psc-edit', 'aria-label':(heading || '첫 안내') + ' 고치기' })),
      ...content(part.lines));
    box.source = part;
    box.edit = () => {
      const text = [...(part.title ? ['## ' + part.title] : []), ...part.lines].join('\n').trim();
      const compose = value => {
        if (!value.trim()) {
          const only = body.querySelectorAll('.psc-part').length === 1 && !tabBar.hidden;
          const what = only ? `‘${tabTitle}’ 탭의 마지막 내용입니다. 탭도 함께` : part.title ? `‘${part.title}’ 항목을` : `‘${tabTitle}’ 탭의 맨 앞 안내를`;
          return { next:removePart(state.body, part), ask:what + ' 지울까요? 게시하면 모두에게 보이지 않습니다.' };
        }
        // 제목 줄이 없으면 앞 항목에 붙는다.
        if (part.title && !/^##[ \t]+\S/.test(value.trim())) return { error:'첫 줄은 ‘## 제목’이어야 합니다. 제목이 없으면 앞 항목에 붙어 보입니다. 항목을 지우려면 내용을 모두 비우고 게시하세요.' };
        return { next:replacePart(state.body, part, value) };
      };
      screen += 1;
      live = false;
      box.replaceChildren(editor(text, compose, () => {
        const top = body.scrollTop;
        show();
        body.scrollTop = top;
      }));
      begin(box.querySelector('textarea'));
    };
    return box;
  }

  function editor(text, compose, cancel) {
    const area = el('textarea', { name:'script', 'aria-label':'스크립트 내용', maxlength:40000 });
    area.value = text;
    area.rows = Math.min(24, Math.max(6, text.split('\n').reduce((sum, line) => sum + Math.ceil((line.length + 1) / 34), 1)));
    const note = el('input', { name:'script-note', maxlength:200, autocomplete:'off', placeholder:'무엇을 왜 바꿨나요 (안 써도 됩니다)', 'aria-label':'바꾼 이유' });
    const failure = el('p', { class:'psc-error', role:'alert', hidden:true });
    const send = button('게시', () => {
      const { next, error, ask } = compose(area.value);
      const problem = error || (!next.trim() ? '스크립트 내용을 입력해 주세요.' : next.trim() === state.body ? '바뀐 내용이 없습니다.' : '');
      if (problem) { failure.textContent = problem; failure.hidden = false; return; }
      if (ask && !window.confirm(ask)) return;
      void publish(next, note.value, send, failure);
    }, { kind:'button' });
    const box = el('div', { class:'psc-editor' }, area, el('p', { class:'psc-note', text:HELP }), note, failure,
      el('div', { class:'psc-actions' }, button('취소', () => { if (leave()) { dirty = false; cancel(); refocus(); } }), send));
    box.addEventListener('input', () => { dirty = true; failure.hidden = true; });
    return box;
  }

  // 글 끝이 아니라 첫 줄부터 보이게 연다.
  function begin(area) {
    area.setSelectionRange(0, 0);
    area.focus({ preventScroll:true });
    area.scrollIntoView({ block:'start' });
  }

  function editAll() {
    if (!leave()) return;
    dirty = false;
    tabBar.replaceChildren(); tools.replaceChildren();
    say('');
    draw(editor(state.body, value => ({ next:value }), () => show()));
    body.querySelector('textarea').rows = 20;
    begin(body.querySelector('textarea'));
  }

  async function publish(next, note, from, failure) {
    if (busy) return;
    if (!failure && next === state.body) { say('지금 판과 내용이 같습니다.'); return; }
    const at = screen;
    busy = node.inert = true;
    try {
      const posted = await rpc('erp_sales_parent_publish_script', { p_expected:state.version, p_body:next, p_note:note });
      busy = node.inert = false;
      if (at !== screen) return;
      state = posted;
      dirty = false;
      say(`${state.version}판을 게시했습니다. 다음 통화부터 모두 이 판을 봅니다.`);
      const top = body.scrollTop;
      show();
      body.scrollTop = top;
      refocus();
    } catch (error) {
      busy = node.inert = false;
      if (at !== screen) return;
      if (forbidden(error)) {
        if (!dirty) return load(errorText(error), true);
        keepDraft();
        const current = await latest();
        if (current) state = current;
        return;
      }
      const conflict = /ERP_REVISION_CONFLICT/.test(error?.message);
      const text = conflict ? '그 사이 다른 사람이 새 판을 게시했습니다. 고친 내용을 복사해 둔 뒤 새 판을 열어 다시 고쳐 주세요.'
        : /ERP_/.test(error?.message) ? errorText(error)
        : !failure ? '되돌리지 못했습니다. 연결을 확인하고 다시 눌러 주세요.' : '게시하지 못했습니다. 입력은 그대로 있습니다. 연결을 확인하고 다시 눌러 주세요.';
      if (failure) {
        failure.replaceChildren(text, conflict ? button('새 판 열기', () => { if (leave()) void load(); }) : '');
        failure.hidden = false;
      } else if (conflict) {
        await load('되돌리지 못했습니다. 그 사이 다른 사람이 새 판을 게시해 새로 불러왔습니다. 확인한 뒤 다시 되돌려 주세요.', true);
        refocus();
        return;
      } else say(text, true);
      refocus(from);
    }
  }

  async function showVersions() {
    if (!leave()) return;
    dirty = false;
    show();
    const next = await latest('지난 판 목록을 불러오지 못했습니다. 다시 시도해 주세요.');
    if (!next) return;
    state = next;
    if (!state.can_edit) return show();
    tabBar.replaceChildren();
    say('');
    stamp.textContent = '';
    tools.replaceChildren(button('지금 판 보기', () => void showNow()));
    draw(el('ul', { class:'psc-versions' }, ...state.versions.map((row, i) => el('li', {},
      el('span', {}, el('strong', { text:`${row.version}판${i ? '' : ' · 지금 게시 중'}` }),
        el('small', { text:[when(row.published_at), row.published_by, row.note].filter(Boolean).join(' · ') })),
      i > 0 && button('보기', async () => {
        const at = screen;
        try {
          const old = await rpc('erp_sales_parent_script', { p_version:row.version });
          if (!node.isConnected || at !== screen) return;
          say('');
          show(old);
          refocus();
        } catch (error) {
          if (!node.isConnected || at !== screen) return;
          if (forbidden(error)) return load(errorText(error), true);
          say('지난 판을 불러오지 못했습니다.', true);
        }
      }, { 'aria-label':row.version + '판 보기' })))));
    refocus();
  }

  void load();
  return { node, close, refresh, syncCompany, dirty:() => node.isConnected && (dirty || busy) };
}
