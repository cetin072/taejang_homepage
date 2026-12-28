// 회사 첫 화면의 바로 기록과 전화 목록 표시. 저장 규칙은 erp_sales_parent_quick_* RPC가 최종 책임진다.
export const CALLS = Object.freeze({ talked:'전화 완료', absent:'부재중', callback:'다시 전화',
  interested:'관심 있음', refused:'거절', wrong_number:'번호 오류' });
export const METHODS = Object.freeze({ phone:'전화', kakao:'카톡', mail:'메일', meeting:'미팅', visit:'방문' });
const ENDED = ['refused','wrong_number'];

export const calledToday = item => Object.keys(item.calls?.today || {}).length > 0;
// 전화만 걸어 봤고 관심이나 다른 실제 접촉이 없는 회사다.
export const callOnly = item => item.calls?.count > 0 && !item.engaged_count;

// 오늘 이어서 걸 곳: 번호가 있고 아직 안 한 곳, 지난날 부재중, 다시 전화할 날이 된 곳.
// 대표번호가 없어도 이미 통화했거나 약속한 날이 된 곳은 다른 번호로 걸 수 있으므로 남긴다.
export function needsCall(item, today) {
  if (item.status !== 'active' || item.employment_status === 'fulfilled' || calledToday(item)) return false;
  const last = item.calls?.last?.result;
  if (ENDED.includes(last) && !(last === 'wrong_number' && item.next_action === '다시 전화' && item.next_action_on && telNumber(item.phone))) return false;
  if (item.next_action_on) return item.next_action_on <= today;
  return last ? last === 'absent' : Boolean(telNumber(item.phone));
}

export function callRank(item, today) {
  const last = item.calls?.last?.result;
  if (ENDED.includes(last) && !needsCall(item, today)) return last === 'refused' ? 4 : 5;
  if (!needsCall(item, today)) return 3;
  return item.next_action_on ? 0 : last ? 2 : 1;
}

export function callTally(items, inList, today) {
  const sum = { total:0, talked:0, absent:0, wrong:0, left:0 };
  for (const item of items) {
    for (const [result, count] of Object.entries(item.calls?.today || {})) {
      sum.total += count;
      sum[result === 'absent' ? 'absent' : result === 'wrong_number' ? 'wrong' : 'talked'] += count;
    }
    if (inList(item) && needsCall(item, today)) sum.left++;
  }
  return sum;
}

// 명단에서 옮긴 메모의 대표·직위·주소. 형식이 다르면 비워 둔다.
export function rosterFacts(memo = '') {
  const [, name = '', title = ''] = memo.match(/(?:^|\n)대표: *([^/]{1,100}?)\s*\/\s*직위: *([^(]{0,100})/) || [];
  const flat = text => text.trim().split(/\s*\n\s*/).join(', ');
  return { name:flat(name), person:[flat(name), flat(title)].filter(Boolean).join(' '),
    address:memo.match(/(?:^|\n)주소: *([^\n]+)/)?.[1].replace(/\s+/g,' ').trim() || '' };
}

const NUMBER = /\+?\d{1,3}\)?[-). ]*\d{3,4}[-. ]*\d{4}|1\d{3}[-. ]?\d{4}/g;
// 적힌 글에서 첫 번호만 읽는다. 내선은 걸지 않는다.
export function telNumber(phone, kind) {
  return phoneParts(phone, kind).find(part => part.tel)?.tel || '';
}

// 번호가 둘 이상이면 번호마다 따로 걸 수 있게 나눈다. 하나뿐이면 적힌 글을 그대로 둔다.
export function phoneParts(phone, kind = 'unknown') {
  const labelKind = label => /(?:팩스|fax|facsimile)/i.test(label) ? 'fax' : /(?:내선|ext\.?|extension)/i.test(label) ? 'extension'
    : /직통|direct/i.test(label) ? 'direct' : /부서|인사|총무|경영지원/i.test(label) ? 'department'
      : /사업장|공장|지점|site/i.test(label) ? 'site' : /대표|본사|교환|tel/i.test(label) ? 'main' : '';
  const part = piece => {
    const text = piece.trim();
    const match = [...text.matchAll(NUMBER)][0];
    if (!match) return { text, tel:'', kind:labelKind(text) || kind };
    const before = text.slice(0, match?.index ?? 0);
    const after = match && text.slice(match.index + match[0].length);
    // 번호 뒤 '내선 1234'는 본번호만 걸며 팩스 표기와 내선만 적힌 전화는 링크를 만들지 않는다.
    const suffix = after && !labelKind(after)?.startsWith('extension') ? labelKind(after) : '';
    const prefix = labelKind(before);
    const classified = kind === 'fax' || prefix === 'fax' || suffix === 'fax' ? 'fax' : prefix || suffix || kind;
    const tel = match && !['fax','extension'].includes(classified) ? match[0].replace(/[^\d+]/g,'') : '';
    return { text, tel, kind:classified };
  };
  if ((phone?.match(NUMBER) || []).length < 2) return [part(phone || '')];
  return phone.split(/[/,;|·\n]/).flatMap(piece => {
    // 번호 앞의 여는 괄호와 ‘팩스’ 같은 말은 뒤 번호에 붙인다. 닫힌 괄호나 내선까지는 앞 번호에 남긴다.
    const found = [...piece.matchAll(NUMBER)];
    const cuts = found.slice(1).map((next, i) => {
      const end = found[i].index + found[i][0].length;
      return end + piece.slice(end, next.index).match(/^.*[\d)]|^/)[0].length;
    });
    return [0, ...cuts].map((from, i) => piece.slice(from, cuts[i]));
  }).map(part).filter(part => part.text);
}

export function callStatus(item, dateText, kstDay) {
  const { count = 0, last } = item.calls || {};
  if (!last) return { text:'아직 안 함', detail:'', today:false };
  const today = Object.values(item.calls.today).reduce((sum, n) => sum + n, 0);
  return { today:today > 0, text:(today ? '✓ ' : '') + CALLS[last.result],
    detail:today ? `오늘 ${today}회` + (count > today ? ` · 모두 ${count}회` : '') : `${dateText(kstDay(last.at))} · ${count}회` };
}

// 회사 정보 전체를 열지 않고 번호 한 칸만 그 자리에서 저장한다.
function phoneForm(item, { el, button, errorText, savePhone, reload, drafts }) {
  const control = el('input', { name:'phone', type:'tel', maxlength:100, required:true, pattern:'.*\\S.*', autocomplete:'off',
    'aria-label':'대표 전화번호', placeholder:'전화번호', value:drafts.get(item.id) ?? (item.phone || '') });
  // 저장 전에 다시 그려져도 적던 번호는 남긴다.
  control.addEventListener('input', () => {
    if (!control.value.trim() || control.value === (item.phone || '')) drafts.delete(item.id);
    else drafts.set(item.id, control.value);
  });
  const alert = el('p', { class:'ppl-error', role:'alert', hidden:true });
  const retry = button('새로 조회', reload, { class:'ppl-log', hidden:true });
  const save = el('button', { type:'submit', class:'button button-quiet ppl-log', text:item.phone ? '번호 고치기' : '번호 저장' });
  return el('form', { class:'ppl-phone-form', onsubmit:async event => {
    event.preventDefault();
    if (save.disabled || !control.value.trim()) return;
    save.disabled = true;
    alert.hidden = retry.hidden = true;
    try { await savePhone(control.value.trim()); }
    catch (error) {
      alert.textContent = errorText(error);
      alert.hidden = false;
      retry.hidden = !/ERP_REVISION_CONFLICT/.test(error?.message);
      save.disabled = false;
    }
  } }, control, save, alert, retry);
}

// 동일한 번호 표시·복사 규칙을 후보 및 발굴 원본에서 공유한다. 팩스 및 내선은 번호 그대로 표시하되 발신·복사 대상에서 뺀다.
export const PHONE_KINDS = Object.freeze({ unknown:'', main:'대표전화', site:'사업장', department:'부서', direct:'직통', fax:'팩스', extension:'내선' });
export function phoneLinks(phone, { el, button, kind = 'unknown', callable = true, showKind = false }) {
  const parts = phoneParts(phone, kind);
  const phones = parts.map(({ text, tel, kind }) => {
    const label = PHONE_KINDS[kind];
    const shown = text || '전화번호 없음';
    const display = showKind && label && !shown.includes(label) ? shown + ' · ' + label : shown;
    return callable && tel
      ? el('a', { class:'ppl-phone', href:'tel:' + tel, text:display, 'aria-label':'전화 걸기 ' + shown + (label ? ' · ' + label : '') })
      : el('strong', { class:'ppl-phone', text:display });
  });
  const valid = parts.filter(part => part.tel).map(part => /^[+\d() .-]+$/.test(part.text) ? part.text : part.tel);
  const copy = callable && valid.length ? button('복사', async () => {
    try { await navigator.clipboard.writeText(valid.join('\n')); copy.textContent = '복사됨'; }
    catch { copy.textContent = '복사 실패'; }
    setTimeout(() => { copy.textContent = '복사'; }, 2000);
  }, { class:'ppl-log', 'aria-live':'polite', 'aria-label':'전화번호 복사' }) : null;
  return { numbers:phones.length > 1 ? el('div', { class:'ppl-phones' }, ...phones) : phones[0], copy, hasDialable:valid.length > 0 };
}

export function contactLine(item, ui) {
  const { el, button, sizeLabel, canWrite, script } = ui;
  const { person, address } = rosterFacts(item.memo);
  const { numbers, copy } = phoneLinks(item.phone, { el, button, kind:ui.phoneKind, callable:ui.callable !== false, showKind:true });
  const who = item.counterpart ? '통화 담당 ' + item.counterpart : '통화 담당자 미확인';
  return el('section', { class:'ppl-reach', 'aria-label':'연락처' },
    el('div', { class:'ppl-reach-number' },
      numbers,
      item.phone ? copy : canWrite && phoneForm(item, ui),
      button('스크립트 보기', script, { class:'ppl-log ppl-script-open' })),
    el('details', {}, el('summary', {}, el('span', { text:[who, person && '대표(명단) ' + person, sizeLabel(item)].filter(Boolean).join(' · ') }), el('small', { text:'주소·번호' })),
      el('dl', { class:'ppl-facts' }, ...[['대표(명단 · 통화 상대 아님)', person], ['주소', address], ['태장 영업 담당', item.owner], ['소개자', item.referrer]]
        .filter(([, value]) => value).flatMap(([term, value]) => [el('dt', { text:term }), el('dd', { text:value })])),
      item.phone && canWrite && phoneForm(item, ui)), ui.callBlocked && el('p', { class:'ppl-hint', text:ui.callBlocked }));
}

// 저장 전에는 결과·방법 버튼을, 저장 뒤에는 다음 회사와 메모 더하기를 보여 준다.
export function recordBox(item, draft, { cold, saved, next }, ui) {
  const { el, button } = ui;
  const box = el('section', { class:'ppl-now', 'aria-label':'바로 기록' });
  const alert = el('p', { class:'ppl-error', role:'alert', hidden:true });
  const retry = button('새로 조회', ui.reload, { class:'ppl-log', hidden:true });
  const memo = el('textarea', { name:'quick-note', rows:2, maxlength:490, 'aria-label':'메모',
    placeholder:saved ? '더 적을 내용이 있으면 이어서 쓰세요' : cold ? '통화하면서 메모하세요 (안 써도 됩니다)' : '무슨 이야기를 했나요?' });
  memo.value = draft.note;
  memo.addEventListener('input', () => { draft.note = memo.value; });
  let busy = false;
  // 응답을 놓친 같은 입력은 같은 요청으로 다시 보내 한 번만 남긴다.
  const requestId = (slot, value) => {
    const key = JSON.stringify(value);
    if (draft[slot]?.key !== key) draft[slot] = { key, id:crypto.randomUUID() };
    return draft[slot].id;
  };
  async function run(work, focus) {
    if (busy) return false;
    busy = true;
    alert.hidden = retry.hidden = true;
    try { await work(); return true; }
    catch (error) {
      if (/ERP_PARENT_QUICK_UNDONE/.test(error?.message)) draft.request = null;
      alert.textContent = ui.errorText(error);
      alert.hidden = false;
      retry.hidden = !/ERP_REVISION_CONFLICT|ERP_PARENT_QUICK_LOCKED/.test(error?.message);
      focus?.focus({ preventScroll:true });
      return false;
    } finally { busy = false; }
  }

  if (saved) {
    const append = () => ui.append(item, requestId('noteRequest', draft.note.trim()), draft.note.trim());
    const go = button(next ? '다음 회사 →' : '이 목록은 다 했어요', async () => {
      // 이어 적던 메모가 있으면 먼저 붙인다. 붙이지 못하면 넘어가지 않는다.
      if (draft.note.trim() && !await run(append, go)) return;
      ui.go(next);
    }, { kind:'button', class:'ppl-main', disabled:!next });
    const add = button('메모 추가', () => { if (draft.note.trim()) void run(append, add); else memo.focus(); }, { class:'ppl-log' });
    const time = new Date(saved.at).toLocaleTimeString('ko-KR', { timeZone:'Asia/Seoul', hourCycle:'h23', hour:'2-digit', minute:'2-digit' });
    box.append(el('p', { class:'ppl-saved', role:'status' }, el('span', { text:`✓ ${CALLS[saved.result] || METHODS[saved.result]} ${draft.added ? '메모 추가됨' : '저장됨'} ${time}` }),
      button('되돌리기', () => void run(() => ui.undo(item, saved.id)), { kind:'ppl-link' })),
    ...(next || draft.cold ? [go] : []), memo, el('div', { class:'ppl-now-row' }, add, button('새로 기록', ui.again, { class:'ppl-log' })), alert, retry);
    return box;
  }

  const submit = (values, from) => void run(() => {
    const data = { ...values, note:memo.value.trim(), ...(cold && { counterpart:draft.counterpart.trim() }) };
    return ui.save(item, requestId('request', data), data);
  }, from);
  if (!cold) {
    const methods = el('div', { class:'ppl-now-methods', role:'group', 'aria-label':'방법' });
    const hint = el('p', { class:'ppl-hint', text:'보낸 메일로 적습니다. 접촉 횟수에는 넣지 않습니다.' });
    const pick = key => {
      draft.method = key;
      hint.hidden = key !== 'mail';
      for (const node of methods.children) node.setAttribute('aria-pressed', String(node.dataset.method === key));
    };
    methods.append(...Object.entries(METHODS).map(([key, label]) => button(label, () => pick(key), { 'data-method':key })));
    pick(draft.method || 'phone');
    const save = button('저장', () => submit({ result:draft.method }, save), { kind:'button', class:'ppl-main' });
    box.append(memo, el('div', { class:'ppl-now-row' }, methods, save), hint, alert, retry);
    return box;
  }

  const contact = el('input', { name:'quick-contact', maxlength:300, autocomplete:'off', placeholder:'실제 통화 상대 · 부서 · 직통번호 (알게 되면)', 'aria-label':'담당자 이름과 직통번호' });
  contact.value = draft.counterpart;
  contact.addEventListener('input', () => { draft.counterpart = contact.value; draft.edited = true; });
  const on = el('input', { type:'date', name:'quick-on', min:ui.today, 'aria-label':'다시 전화할 날짜' });
  const later = (value, from) => submit({ result:'callback', next_action_on:value }, from);
  const pick = button('이 날', () => { if (on.value && on.reportValidity()) later(on.value, pick); else on.focus(); }, { class:'ppl-log' });
  const dates = el('div', { class:'ppl-now-dates', role:'group', 'aria-label':'언제 다시 전화할까요', 'aria-describedby':'ppl-later-hint', hidden:true },
    el('p', { id:'ppl-later-hint', class:'ppl-hint', text:'아직 저장 전입니다. 다시 전화할 날짜를 골라야 저장됩니다.' }),
    ...[['내일',1],['3일 뒤',3],['다음 주',7]].map(([label, days]) =>
      button(label, event => later(ui.shiftDate(ui.today, days), event.currentTarget), { class:'ppl-log' })), on, pick);
  const { talked, ...others } = CALLS;
  box.append(memo, contact,
    button(talked, event => submit({ result:'talked' }, event.currentTarget), { kind:'button', class:'ppl-main', 'data-result':'talked' }),
    el('div', { class:'ppl-now-results', role:'group', 'aria-label':'다른 결과' }, ...Object.entries(others).map(([key, label]) =>
      button(label, event => {
        if (key !== 'callback') return submit({ result:key }, event.currentTarget);
        dates.hidden = !dates.hidden;
        event.currentTarget.setAttribute('aria-expanded', String(!dates.hidden));
        if (dates.hidden) return;
        dates.querySelector('button').focus({ preventScroll:true });
        dates.scrollIntoView({ block:'nearest' });
      }, { 'data-result':key, ...(key === 'callback' && { 'aria-expanded':'false' }) }))), dates, alert, retry);
  return box;
}
