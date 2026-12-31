// 회사 첫 화면의 바로 기록과 전화 목록 표시. 저장 규칙은 erp_sales_parent_quick_* RPC가 최종 책임진다.
export const CALLS = Object.freeze({ talked:'전화 완료', absent:'부재중', callback:'다시 전화',
  interested:'관심 있음', refused:'거절', wrong_number:'번호 오류' });
export const METHODS = Object.freeze({ phone:'전화', kakao:'카톡', mail:'메일', meeting:'미팅', visit:'방문' });
const ENDED = ['refused','wrong_number'];

// 통화 결과는 과거 사실이다. 이후의 연락 방침은 기존 재접촉 조건과 다음 일정에만 기록한다.
const STOP = '[전화 중단]';
export const manualStop = item => item.recontact_condition?.startsWith(STOP) || false;
export const stopCondition = (item, stop) => {
  const original = item.recontact_condition || '';
  if (stop === manualStop(item)) return original;
  return stop ? [STOP, original].filter(Boolean).join(' ') : original.slice(STOP.length).trimStart();
};
export const retryScheduled = item => item.status === 'active' && item.employment_status !== 'fulfilled'
  && item.next_action === '다시 전화' && Boolean(item.next_action_on) && !manualStop(item);
export const callStopped = item => manualStop(item) || (item.calls?.last?.result === 'refused' && !retryScheduled(item));

// A manual call queue survives past negotiations, but a newly engaged
// activity returns it to automatic classification. An undo restores the queue.
export const manualWorkGroup = item => item.work_group === 'active' ? 'active'
  : item.work_group === 'mail' && Number(item.engaged_count || 0) <= Number(item.work_group_engaged || 0) ? 'mail' : '';
export const calledToday = item => Object.keys(item.calls?.today || {}).length > 0;
// 전화만 걸어 봤고 관심이나 다른 실제 접촉이 없는 회사다.
export const callOnly = item => item.calls?.count > 0 && !item.engaged_count;

// 오늘 이어서 걸 곳: 번호가 있고 아직 안 한 곳, 지난날 부재중, 다시 전화할 날이 된 곳.
// 대표번호가 없어도 이미 통화했거나 약속한 날이 된 곳은 다른 번호로 걸 수 있으므로 남긴다.
export function needsCall(item, today) {
  if (item.status !== 'active' || item.employment_status === 'fulfilled' || callStopped(item) || calledToday(item)) return false;
  const last = item.calls?.last?.result;
  if (last === 'wrong_number' && !(retryScheduled(item) && telNumber(item.phone))) return false;
  if (item.next_action_on) return (!item.next_action || item.next_action === "다시 전화") && item.next_action_on <= today;
  return last ? last === 'absent' || (manualWorkGroup(item) === 'mail' && Boolean(telNumber(item.phone))) : Boolean(telNumber(item.phone));
}

export function callRank(item, today) {
  const last = item.calls?.last?.result;
  if (callStopped(item)) return 4;
  if (ENDED.includes(last) && !retryScheduled(item)) return 5;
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
export function telNumber(phone) {
  return (phone?.match(NUMBER)?.[0] || '').replace(/[^\d+]/g,'');
}

// 번호가 둘 이상이면 번호마다 따로 걸 수 있게 나눈다. 하나뿐이면 적힌 글을 그대로 둔다.
export function phoneParts(phone) {
  if ((phone?.match(NUMBER) || []).length < 2) return [{ text:phone || '', tel:telNumber(phone) }];
  return phone.split(/[/,;|·\n]/).flatMap(piece => {
    // 번호 앞의 여는 괄호와 ‘팩스’ 같은 말은 뒤 번호에 붙인다. 닫힌 괄호나 내선까지는 앞 번호에 남긴다.
    const found = [...piece.matchAll(NUMBER)];
    const cuts = found.slice(1).map((next, i) => {
      const end = found[i].index + found[i][0].length;
      return end + piece.slice(end, next.index).match(/^.*[\d)]|^/)[0].length;
    });
    return [0, ...cuts].map((from, i) => piece.slice(from, cuts[i]));
  }).map(piece => ({ text:piece.trim(), tel:telNumber(piece) })).filter(part => part.text);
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

export function contactLine(item, ui) {
  const { el, button, sizeLabel, canWrite, script } = ui;
  const { person, address } = rosterFacts(item.memo);
  const phones = phoneParts(item.phone).map(({ text, tel }) => tel && !callStopped(item)
    ? el('a', { class:'ppl-phone', href:'tel:' + tel, text, 'aria-label':'전화 걸기 ' + text })
    : el('strong', { class:'ppl-phone', text:text || '전화번호 없음' }));
  const copy = button('복사', async () => {
    try { await navigator.clipboard.writeText(item.phone); copy.textContent = '복사됨'; }
    catch { copy.textContent = '복사 실패'; }
    setTimeout(() => { copy.textContent = '복사'; }, 2000);
  }, { class:'ppl-log', 'aria-live':'polite', 'aria-label':'전화번호 복사' });
  const who = item.counterpart ? '담당 ' + item.counterpart : person ? `대표 ${person} (명단)` : '담당자 모름';
  return el('section', { class:'ppl-reach', 'aria-label':'연락처' },
    el('div', { class:'ppl-reach-number' },
      phones.length > 1 ? el('div', { class:'ppl-phones' }, ...phones) : phones[0],
      item.phone ? !callStopped(item) && copy : canWrite && phoneForm(item, ui),
      button('스크립트 보기', script, { class:'ppl-log ppl-script-open' })),
    el('details', {}, el('summary', {}, el('span', { text:who + ' · ' + sizeLabel(item) }), el('small', { text:'주소·번호' })),
      el('dl', { class:'ppl-facts' }, ...[['대표(명단)', person], ['주소', address], ['실무 담당', item.owner], ['소개자', item.referrer]]
        .filter(([, value]) => value).flatMap(([term, value]) => [el('dt', { text:term }), el('dd', { text:value })])),
      item.phone && canWrite && phoneForm(item, ui)));
}

// 저장 전에는 결과·방법 버튼을, 저장 뒤에는 다음 회사와 메모 더하기를 보여 준다.
export function recordBox(item, draft, { cold, saved, next, memoOnly, review }, ui) {
  const { el, button } = ui;
  const box = el('section', { class:'ppl-now', 'aria-label':'바로 기록' });
  const alert = el('p', { class:'ppl-error', role:'alert', hidden:true });
  const retry = button('새로 조회', ui.reload, { class:'ppl-log', hidden:true });
  const memo = el('textarea', { name:'quick-note', rows:2, maxlength:490, 'aria-label':'메모',
    placeholder:saved ? '더 적을 내용이 있으면 이어서 쓰세요' : '통화 내용이나 업무 메모를 적으세요' });
  memo.value = draft.note;
  memo.addEventListener('input', () => { draft.note = memo.value; if (solo) solo.disabled = !memo.value.trim(); });
  // Undo can restore several saved additions, exceeding a single new record.
  if (memo.value.length > memo.maxLength) {
    const warning = el('p', { class:'ppl-hint', role:'status', text:'메모 전체를 복원했습니다. 다시 저장하려면 490자 이내로 나눠 주세요.' });
    box.append(warning);
    memo.addEventListener('input', () => { if (memo.value.length <= memo.maxLength) warning.remove(); });
  }
  let solo;
  let busy = false;
  // 응답을 놓친 같은 입력은 같은 요청으로 다시 보내 한 번만 남긴다.
  const requestId = (slot, value) => {
    const key = JSON.stringify(value);
    if (draft[slot]?.key !== key) draft[slot] = { key, id:crypto.randomUUID() };
    return draft[slot].id;
  };
  async function run(work, focus, usesMemo = true) {
    if (busy) return false;
    busy = true;
    alert.hidden = retry.hidden = true;
    try {
      if (usesMemo && !saved && memo.value.length > memo.maxLength) {
        memo.focus();
        return false;
      }
      await work();
      return true;
    }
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

  const stage = ui.memo && ui.select('memo-stage', ui.noteStages, draft.memoStage ?? ui.noteStage);
  if (stage) {
    stage.setAttribute('aria-label','메모 관련 단계');
    stage.addEventListener('change', () => { draft.memoStage = stage.value; });
  }
  solo = ui.memo && button('메모 저장', () => {
    const value = memo.value.trim();
    if (value) void run(() => ui.memo(item, requestId('memoRequest', [value,stage.value]), value,stage.value), solo);
  }, { class:'ppl-log ppl-memo-save', disabled:!memo.value.trim() });
  const editor = solo ? el('div', { class:'ppl-memo-editor' }, memo, el('div', { class:'ppl-memo-actions' },stage,solo)) : memo;
  if (memoOnly) {
    box.append(editor, ...(next ? [button('다음 회사 →', async () => { if (!draft.note.trim() || await run(() => ui.memo(item,requestId('memoRequest',[draft.note.trim(),stage.value]),draft.note.trim(),stage.value))) ui.go(next); }, { class:'ppl-log' })] : []), alert, retry);
    return box;
  }

  // An internal review is not a call. Keep the memo visible and let the
  // user explicitly open contact results only after an actual interaction.
  const records = review ? el('details', { class:'ppl-review', open:draft.edited },
    el('summary', { text:cold ? '실제 통화 결과 기록' : '실제 연락 내용 기록' })) : box;
  box.append(editor);
  if (review) box.append(records);
  const submit = (values, from, advance = false) => void run(() => {
    if (cold && !validContact()) return;
    const data = { ...values, note:memo.value.trim(), ...(cold && { counterpart:draft.counterpart.trim() }) };
    return ui.save(item, requestId('request', data), data, advance);
  }, from);
  if (!cold) {
    const methods = el('div', { class:'ppl-now-methods', role:'group', 'aria-label':'방법' });
    const hint = el('p', { class:'ppl-hint', text:'보낸 메일로 적습니다. 접촉 횟수에는 넣지 않습니다.' });
    const save = button('', () => submit({ result:draft.method }, save), { kind:'button', class:'ppl-main' });
    const pick = key => {
      save.textContent = METHODS[key] + ' 기록';
      draft.method = key;
      hint.hidden = key !== 'mail';
      for (const node of methods.children) node.setAttribute('aria-pressed', String(node.dataset.method === key));
    };
    methods.append(...Object.entries(METHODS).map(([key, label]) => button(label, () => pick(key), { 'data-method':key })));
    pick(draft.method || 'phone');
    records.append(el('div', { class:'ppl-now-row' }, methods, save), hint);
    box.append(alert, retry);
    return box;
  }

  const contact = el('input', { name:'quick-contact', maxlength:300, autocomplete:'off', placeholder:'이름 · 직통번호', 'aria-label':'담당자 이름과 직통번호' });
  const email = el('input', { type:'email', name:'quick-email', maxlength:254, autocomplete:'off', placeholder:'업무 이메일', 'aria-label':'담당자 이메일' });
  // 기존 담당자 문자열의 끝에 우리가 붙인 이메일만 분리한다. 자유 형식의 이전 기록은 유지한다.
  function restore(value = '') {
    const match = (value || '').match(/(?:^| · )이메일: ([^\s@]+@[^\s@]+)$/u);
    contact.value = match ? value.slice(0,match.index) : value || '';
    email.value = match?.[1] || '';
  }
  restore(draft.counterpart);
  const contactSave = button('담당자 저장', () => {
    if (validContact()) void run(() => ui.saveContact(draft.counterpart.trim()), contactSave, false);
  }, { class:'ppl-log' });
  const contactActions = el('div', { class:'ppl-actions', hidden:!draft.edited }, contactSave,
    button('수정 취소', () => { restore(item.counterpart); editContact(); contact.focus(); }, { class:'ppl-log' }));
  function editContact() {
    if (!draft.edited) draft.contactBase = item.counterpart || '';
    draft.counterpart = [contact.value, email.value && '이메일: ' + email.value].filter(Boolean).join(' · ');
    draft.edited = draft.counterpart !== (item.counterpart || '');
    contactActions.hidden = !draft.edited;
    email.setCustomValidity('');
  }
  function validContact() {
    email.setCustomValidity(draft.edited && draft.counterpart.length > 300 ? '담당자 정보와 이메일을 합쳐 300자 이내로 줄여 주세요.' : '');
    return email.reportValidity();
  }
  contact.addEventListener('input', editContact);
  email.addEventListener('input', editContact);
  const on = el('input', { type:'date', name:'quick-on', min:ui.today, 'aria-label':'다시 전화할 날짜' });
  const later = (value, from) => submit({ result:'callback', next_action_on:value }, from);
  const pick = button('이 날', () => { if (on.value && on.reportValidity()) later(on.value, pick); else on.focus(); }, { class:'ppl-log' });
  const dates = el('div', { class:'ppl-now-dates', role:'group', 'aria-label':'언제 다시 전화할까요', 'aria-describedby':'ppl-later-hint', hidden:true },
    el('p', { id:'ppl-later-hint', class:'ppl-hint', text:'아직 저장 전입니다. 다시 전화할 날짜를 골라야 저장됩니다.' }),
    ...[['내일',1],['3일 뒤',3],['다음 주',7]].map(([label, days]) =>
      button(label, event => later(ui.shiftDate(ui.today, days), event.currentTarget), { class:'ppl-log' })), on, pick);
  const { talked, ...others } = CALLS;
  const complete = button(talked, event => submit({ result:'talked' }, event.currentTarget), { kind:'button', class:'ppl-main', 'data-result':'talked' });
  records.append(el('div', { class:'ppl-call-contact' }, contact, email), contactActions,
    ui.forward ? el('div', { class:'ppl-call-nav' }, complete,
      button('완료 후 다음 회사', event => submit({ result:'talked' }, event.currentTarget, true), { class:'ppl-log', title:'전화 완료로 저장하고 다음 회사로 이동' })) : complete,
    el('div', { class:'ppl-now-results', role:'group', 'aria-label':'다른 결과' }, ...Object.entries(others).map(([key, label]) =>
      button(label, event => {
        if (key !== 'callback') return submit({ result:key }, event.currentTarget);
        dates.hidden = !dates.hidden;
        event.currentTarget.setAttribute('aria-expanded', String(!dates.hidden));
        if (dates.hidden) return;
        dates.querySelector('button').focus({ preventScroll:true });
        dates.scrollIntoView({ block:'nearest' });
      }, { 'data-result':key, ...(key === 'callback' && { 'aria-expanded':'false' }) }))), dates);
  box.append(alert, retry);
  return box;
}
