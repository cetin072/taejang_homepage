// 모회사 협의 정리. 기록은 활동 한 건이고, 차례 계산과 접촉 집계는 서버가 맡는다.
export const STATES = Object.freeze({ ours:'우리 차례', waiting:'답 기다림', hold:'보류', agreed:'합의' });
export const SIDES = Object.freeze({ them:'상대 → 우리', us:'우리 → 상대', internal:'내부 메모' });
const TITLES = ['제안서 검토','참여 인원','지분·출자금','월 용역비','계약 문구','시작 시기'];
const STATUS = { open:'협의 계속', agreed:'합의', hold:'보류' };
const TURNS = [['ours','우리','답하거나 준비할 일이 있음'], ['waiting','상대','상대 답을 기다림']];
const RECENT = 5;
const AGREED_SHOWN = 2;
const day = value => new Date(value).toLocaleDateString('en-CA', { timeZone:'Asia/Seoul' });
const shortDay = value => day(value).slice(5).replace('-', '.');
const firstLine = text => text.split('\n')[0];

// 우리가 할 일을 먼저, 그다음 오래 기다린 답을 보여 준다.
export function sortTopics(topics) {
  const order = Object.keys(STATES);
  return [...topics].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state)
    || (Date.parse(a.turn_at) || 0) - (Date.parse(b.turn_at) || 0) || a.title.localeCompare(b.title, 'ko'));
}
export function waitingText(topic, today) {
  if (topic.state !== 'waiting' || !topic.turn_at) return '';
  const days = Math.round((Date.parse(today) - Date.parse(day(topic.turn_at))) / 86400000);
  return days > 0 ? `${days}일째` : '오늘부터';
}
export const allAgreed = topics => topics.length > 0 && topics.every(topic => topic.state === 'agreed');
export const agreedNote = topics => topics.map(topic => `${topic.title}: ${topic.conclusion}`).join('\n').slice(0, 1000);

const METHODS = { phone:'전화', kakao:'카톡', meeting:'미팅', visit:'방문', mail:'메일', material:'자료 전달', other:'기타' };
const PREFIX = { kakao:'[카톡] ', meeting:'[미팅] ', material:'[자료 전달] ' };
// 한쪽 발송과 내부 메모는 접촉이 아니고, 통화·면담과 상대 의견 수신은 접촉이다.
export function recordType(side, method) {
  if (side === 'internal') return { channel:'other', kind:'report', outcome:'' };
  const channel = ['phone','mail','visit'].includes(method) ? method : 'other';
  const met = ['meeting','visit'].includes(method);
  if (side === 'them') return { channel, kind:met ? 'meeting' : 'reply', outcome:'discussion' };
  return { channel, kind:met ? 'meeting' : 'followup',
    outcome:met || method === 'phone' ? 'discussion' : method === 'material' ? 'sent' : 'notice' };
}

// 저장 뒤 다시 그릴 때 방금 다룬 안건을 펼치고 키보드 초점을 그 안건에 둔다.
let opened = null;
let landing = null;
function handled(id, wide) { opened = id; landing = { id, wide:Boolean(wide) }; }

// 합의·보류처럼 상태가 바뀐 사실은 대화와 구분되는 한 줄로 남긴다.
export function changeText(event) {
  const moved = event.from_status !== event.status;
  return [moved && { agreed:'합의로 정리', hold:'보류', open:'다시 협의' }[event.status],
    event.turn && ({ ours:'우리 차례로 변경', waiting:'상대 차례로 변경' }[event.turn]),
    event.title && '안건 이름 변경 · ' + event.title, !moved && event.conclusion_changed && '결론 수정'].filter(Boolean).join(' · ');
}

function thread(entries, changes, { el, button, parts, wide }) {
  const list = el('ol', { class:'ntg-thread', ...(wide && { tabindex:'0', 'aria-label':'주고받은 기록' }) });
  // 같은 시각이면 기록 다음에 그 기록으로 바뀐 상태를 둔다.
  const sorted = [...[...entries].reverse(), ...changes].sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
  if (!sorted.length) return el('p', { class:'ppl-hint', text:'아직 주고받은 기록이 없습니다.' });
  function change(event) {
    const time = new Date(event.occurred_at).toLocaleTimeString('ko-KR', { timeZone:'Asia/Seoul', hourCycle:'h23', hour:'2-digit', minute:'2-digit' });
    return el('li', { class:'ntg-change' }, el('b', { text:changeText(event) }),
      el('small', { text:[time, event.by && '처리 ' + event.by].filter(Boolean).join(' · ') }),
      (event.conclusion_changed || event.status === 'agreed') && event.conclusion && el('p', { text:'결론 · ' + event.conclusion }),
      event.reason && el('p', { text:'사유 · ' + event.reason }));
  }
  function bubble(entry) {
    if (entry.from_status !== undefined) return change(entry);
    const { method, memo, time } = parts(entry);
    const who = entry.side === 'them' ? entry.counterpart || '상대' : entry.salesperson;
    return el('li', { class:'ntg-say is-' + entry.side },
      el('small', { text:[SIDES[entry.side], entry.side !== 'internal' && method].filter(Boolean).join(' · ') }),
      el('p', { text:memo || entry.note }),
      entry.next_turn && el('small', { text:'다음 차례 · ' + (entry.next_turn === 'ours' ? '우리' : '상대') }),
      el('small', { class:'ntg-by', text:[who, time].filter(Boolean).join(' · ') }));
  }
  function draw(from) {
    let last = '';
    list.replaceChildren(...sorted.slice(from).flatMap(entry => {
      const current = day(entry.occurred_at);
      const heading = current !== last && el('li', { class:'ntg-day' }, el('time', { datetime:current, text:current }));
      last = current;
      return [heading, bubble(entry)].filter(Boolean);
    }));
  }
  const hidden = wide ? 0 : Math.max(0, sorted.length - RECENT);
  draw(hidden);
  const more = hidden > 0 && button(`이전 기록 ${hidden}건 보기`, () => { draw(0); more.remove(); }, { class:'ppl-log ntg-earlier' });
  return el('div', {}, more, list);
}

// 패널의 접히는 카드와 크게 보기의 목록·기록 두 칸이 같은 자료를 쓴다.
export function negotiationView(detail, ui) {
  const { el, button, canWrite, today, wide, parts, actions } = ui;
  const topics = sortTopics(detail.topics);
  // 다른 회사를 보고 오면 다시 접힌 목록에서 시작한다.
  if (!topics.some(topic => topic.id === opened)) opened = null;
  const count = state => topics.filter(topic => topic.state === state).length;
  const agreed = topics.filter(topic => topic.state === 'agreed');
  const start = topics.find(topic => topic.id === opened);
  const node = el('div', { class:'ntg' });

  const chip = topic => el('span', { class:'ntg-state is-' + topic.state,
    text:[STATES[topic.state], waitingText(topic, today)].filter(Boolean).join(' · ') });
  function preview(topic) {
    const last = detail.activities.find(a => a.topic_id === topic.id && a.side !== 'internal');
    return [el('span', { class:'ntg-title' }, el('b', { text:topic.title }), chip(topic)),
      wide && topic.conclusion && el('span', { class:'ntg-now', text:topic.conclusion }),
      el('small', {}, ...(last ? [el('b', { text:last.side === 'them' ? '상대' : '우리' }), ` ${shortDay(last.occurred_at)} · ${firstLine(parts(last).memo)}`]
        : ['주고받은 기록 없음']))];
  }
  function quick(topic) {
    const act = (label, run, primary) => button(label, run, { class:'ppl-log', kind:primary ? 'button' : undefined });
    const open = topic.status === 'open';
    return el('div', { class:'ntg-quick' },
      act('상대 의견', () => actions.record(topic, 'them'), topic.state === 'waiting'),
      act('우리 답변', () => actions.record(topic, 'us'), topic.state === 'ours'),
      el('details', {}, el('summary', { text:'안건 정리' }), el('div', { class:'ppl-actions' },
        open ? act('합의로 정리', () => actions.settle(topic, 'agreed')) : act('다시 협의', () => actions.settle(topic, 'open')),
        open && act('차례 변경', () => actions.settle(topic, 'turn')),
        topic.status !== 'hold' && act('보류', () => actions.settle(topic, 'hold')),
        act('안건 수정', () => actions.settle(topic, 'edit')))));
  }
  const body = topic => [canWrite && quick(topic), thread(detail.activities.filter(a => a.topic_id === topic.id),
    detail.topic_events.filter(event => event.topic_id === topic.id), ui)].filter(Boolean);
  function land() {
    if (landing?.id !== start?.id || landing?.wide !== Boolean(wide)) return;
    landing = null;
    const target = node.querySelector(`[data-topic="${start.id}"]`);
    requestAnimationFrame(() => (target?.querySelector('.ntg-head') || target)?.focus());
  }
  function card(topic) {
    const area = el('div', { class:'ntg-body', id:'ntg-' + topic.id, hidden:true });
    const head = el('button', { type:'button', class:'ntg-head', 'aria-expanded':'false', 'aria-controls':area.id,
      onclick:() => toggle(area.hidden) }, ...preview(topic));
    function toggle(on) {
      area.hidden = !on;
      head.setAttribute('aria-expanded', String(on));
      if (on && !area.childElementCount) area.append(...[topic.conclusion && el('p', { class:'ntg-now', text:'현재 결론 · ' + topic.conclusion }), ...body(topic)].filter(Boolean));
    }
    if (topic === start) toggle(true);
    return el('article', { class:'ntg-card is-' + topic.state, 'data-topic':topic.id }, head, area);
  }

  node.append(el('div', { class:'ntg-summary' },
    topics.length > 0 && el('ul', { 'aria-label':'협의 요약' }, ...['ours','waiting','agreed','hold'].filter(key => key !== 'hold' || count(key)).map(key =>
      el('li', { class:'is-' + key }, STATES[key] + ' ', el('b', { text:count(key) })))),
    el('div', { class:'ppl-actions' },
      !wide && topics.length > 0 && button('크게 보기', actions.enlarge, { kind:'ppl-link', class:'ntg-enlarge' }),
      canWrite && button('+ 새 안건', () => actions.record(null, 'them'), topics.length ? { kind:'ppl-link' } : { kind:'button', class:'ppl-log' }))));
  if (agreed.length) {
    const line = topic => el('li', { title:topic.conclusion }, el('b', { text:topic.title }), el('span', { text:topic.conclusion }),
      topic.agreed_at && el('small', { text:shortDay(topic.agreed_at) + ' 합의' }));
    const list = el('ul', { 'aria-label':'합의된 조건' }, ...agreed.slice(0, AGREED_SHOWN).map(line));
    const rest = agreed.slice(AGREED_SHOWN);
    const more = rest.length > 0 && button(`${rest.length}건 더`, () => { list.append(...rest.map(line)); more.remove(); }, { kind:'ppl-link' });
    node.append(el('div', { class:'ntg-agreed' }, list, more));
  }
  if (allAgreed(topics) && actions.confirmReview) node.append(el('p', { class:'ntg-suggest' },
    '모든 안건을 합의했습니다. 제안·협의 단계는 직접 확인해 주세요. ',
    button('단계 확인하기', actions.confirmReview, { class:'ppl-log' })));
  if (!topics.length) {
    const latest = detail.activities[0];
    node.append(el('p', { class:'ppl-hint', text:'인원·지분·용역비처럼 정할 안건을 만들면 주고받은 내용이 안건별로 모입니다.' }));
    if (latest) node.append(el('p', { class:'ppl-hint' },
      `지난 활동 ${detail.activities.length}건 · 최근 ${day(latest.occurred_at)} ${firstLine(parts(latest).memo).slice(0, 60)} `,
      button('활동 이력 보기', actions.history, { kind:'ppl-link' })));
    return node;
  }
  if (!wide) {
    node.append(...topics.filter(topic => topic.state !== 'agreed').map(card));
    if (agreed.length) node.append(el('details', { class:'ntg-closed', open:start?.state === 'agreed' },
      el('summary', { text:`합의한 안건 ${agreed.length}건의 기록` }), ...agreed.map(card)));
    land();
    return node;
  }
  const main = el('section', { class:'ntg-main', 'aria-label':'선택한 안건' });
  const picks = topics.map(topic => el('button', { type:'button', class:'ntg-head ntg-card is-' + topic.state,
    'data-topic':topic.id, onclick:() => pick(topic) }, ...preview(topic)));
  function pick(topic) {
    opened = topic.id;
    for (const control of picks) control.setAttribute('aria-pressed', String(control.dataset.topic === topic.id));
    main.replaceChildren(el('h4', {}, topic.title + ' ', chip(topic)),
      el('p', { class:'ntg-now', text:(topic.conclusion || '아직 정리한 결론이 없습니다.') + (topic.agreed_at ? ` · ${day(topic.agreed_at)} 합의` : '') }), ...body(topic));
    const list = main.querySelector('.ntg-thread');
    if (list) requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; });
  }
  node.append(el('div', { class:'ntg-split' }, el('div', { class:'ntg-list' }, ...picks), main));
  pick(start || topics[0]);
  land();
  return node;
}

function titleFields(topics, { el, field, input }) {
  const used = new Set(topics.map(topic => topic.title));
  const presets = TITLES.filter(title => !used.has(title));
  const custom = input({ name:'custom', maxlength:60 });
  const customField = field('안건 이름', custom, true);
  const group = el('fieldset', { class:'ppl-channels is-wide ntg-choices' }, el('legend', { text:'안건' }),
    ...[...presets.map(title => [title, title]), ['custom','직접 입력']].map(([value, text]) => el('label', {},
      input({ type:'radio', name:'pick', value, required:true, checked:!presets.length }), el('span', { text }))));
  function sync() {
    const on = group.querySelector(':checked')?.value === 'custom';
    customField.hidden = custom.disabled = !on;
    custom.required = on;
    if (on) custom.focus();
  }
  group.addEventListener('change', sync);
  sync();
  return { nodes:[group, customField], read:values => (values.pick === 'custom' ? values.custom : values.pick).trim() };
}

// 합의 결론은 직전 문구를 그대로 저장하지 않게 비워 두고, 쓰려면 직접 고르게 한다.
function conclusionField(topic, label, { el, field, input, button }) {
  const old = topic?.conclusion || '';
  const control = input({ name:'conclusion', maxlength:300, value:old, placeholder:'예: 2명 참여, 내년 1월 시작' });
  const previous = old && el('p', { class:'ppl-hint is-wide ntg-previous', hidden:true }, '직전 문구 · ' + old + ' ',
    button('이 문구 사용', () => {
      control.value = old;
      control.dispatchEvent(new Event('input', { bubbles:true }));
      control.focus();
    }, { class:'ppl-log' }));
  function sync(status) {
    control.required = status === 'agreed';
    const settling = status === 'agreed' && topic?.status !== 'agreed';
    if (!previous || settling !== previous.hidden) return;
    previous.hidden = !settling;
    if (settling && control.value === old) control.value = '';
    else if (!settling && !control.value) control.value = old;
  }
  return { control, sync, nodes:[field(label, control, true), ...(previous ? [previous] : [])] };
}

export function openRecord(item, detail, topic, initialSide, ui) {
  const { el, field, input, area, form, segments, performerField, quickDates, openDialog, localNow, sendActivity, promised, after } = ui;
  // 같은 창에서 다시 저장하면 같은 요청으로 보낸다. 새 안건과 첫 기록은 서버가 함께 저장한다.
  const activityId = crypto.randomUUID();
  const topicId = topic?.id || crypto.randomUUID();
  const name = !topic && titleFields(detail.topics, ui);
  const sides = segments('방향', 'side', [['them','상대 의견','상대 → 우리'], ['us',topic ? '우리 답변' : '우리 제안','우리 → 상대'],
    ['internal','내부 메모','접촉에서 제외']], initialSide);
  const methods = el('fieldset', { class:'ppl-channels is-wide ntg-choices ntg-methods' }, el('legend', { text:'방법' }),
    ...Object.entries(METHODS).map(([value, text]) => el('label', {},
      input({ type:'radio', name:'method', value, required:true }), el('span', { text }))));
  const note = area({ name:'note', rows:3, maxlength:1980, required:true, placeholder:'주고받은 내용이나 확인한 사실을 적으세요' }, ui.draftNote);
  const presets = { resend:'메일 재발송', receipt:'자료 수신 확인', request:'추가 자료 요청' };
  const preset = ui.select('feedback', [['','직접 기록'], ...Object.entries(presets)], '');
  const help = el('small', { class:'ppl-hint', role:'status' });
  const eventField = el('div', { class:'is-wide ntg-feedback' }, field('기록 유형', preset), help);
  note.addEventListener('input', () => note.setCustomValidity(note.value.trim() ? '' : '내용을 입력해 주세요.'));
  const conclusion = conclusionField(topic, '현재 결론 한 줄 (선택)', ui);
  const status = segments('기록 후 상태', 'status', Object.entries(STATUS), 'open');
  const turn = segments('다음 차례', 'next_turn', TURNS, 'ours');
  const usualTurn = () => sides.querySelector(':checked').value === 'us' ? 'waiting' : 'ours';
  let turnChosen = false;
  turn.addEventListener('change', () => { turnChosen = true; });
  function syncStatus() {
    const value = status.querySelector(':checked').value;
    conclusion.sync(value);
    turn.hidden = turn.disabled = value !== 'open' || sides.querySelector(':checked').value === 'internal';
  }
  status.addEventListener('change', syncStatus);
  const reopen = topic && topic.status !== 'open' && el('p', { class:'ppl-hint is-wide', role:'status' });
  const counterpart = field('상대 실무자', input({ name:'counterpart', maxlength:300, value:item.counterpart }));
  const person = performerField(item, false, true);
  const worker = person.querySelector('input');
  if (!worker.value && item.last_salesperson?.length <= 60) worker.value = item.last_salesperson;
  // 분 단위 입력값은 방금 바꾼 일정보다 앞설 수 있어, 고치지 않으면 실제 시각을 보낸다.
  let edited = false;
  let submittedAt;
  const at = input({ type:'datetime-local', name:'at', required:true, value:localNow(), max:localNow(),
    oninput:() => { edited = true; submittedAt = undefined; } });
  const date = input({ type:'date', name:'next_on' });
  const nextInput = input({ name:'next', maxlength:500, placeholder:'예) 제안서 검토 결과 문의' });
  const existing = [item.next_action_on, item.next_action].filter(Boolean).join(' · ');
  const plan = promised
    ? el('p', { class:'ppl-hint is-wide', text:'고객 약속 유지 · ' + existing })
    : el('details', { class:'is-wide ntg-plan' },
      el('summary', {}, existing ? '다음 할 일' : '다음 할 일과 날짜 추가',
        item.next_action_on && ' · ' + item.next_action_on, item.next_action && el('span', { text:item.next_action })),
      el('div', { class:'ppl-form' },
        existing && el('small', { class:'is-wide', text:'입력한 항목만 회사의 다음 일정에 반영합니다. 빈칸은 기존 값을 유지합니다.' }),
        field('다음 할 일', nextInput, true), field('다음 날짜', date), quickDates(date)));
  plan.addEventListener('invalid', () => { plan.open = true; }, true);
  const more = el('details', { class:'is-wide', open:!worker.value }, el('summary', { text:'상태 · 수행자 · 일시' }),
    el('div', { class:'ppl-form' }, status, person, counterpart, field('일시', at)));
  more.addEventListener('invalid', () => { more.open = true; }, true);
  function sync() {
    const internal = sides.querySelector(':checked').value === 'internal';
    methods.hidden = methods.disabled = counterpart.hidden = internal;
    if (reopen) {
      // 의견이 다시 오가면 닫힌 안건을 열고, 내부 메모는 상태를 유지한다.
      status.querySelector(`[value="${internal ? topic.status : 'open'}"]`).checked = true;
      reopen.textContent = internal ? `${STATUS[topic.status]} 상태는 그대로 둡니다.`
        : `${STATUS[topic.status]} 상태를 풀고 다시 협의로 바꿉니다. 아래 ‘상태’에서 고칠 수 있습니다.`;
    }
    if (!turnChosen) turn.querySelector(`[value="${usualTurn()}"]`).checked = true;
    syncStatus();
  }
  function hint() {
    help.textContent = {
      resend:'메일을 다시 보낸 기록만 남깁니다. 수신과 접촉은 별도입니다.',
      receipt:'상대가 수신을 확인해 준 방법을 고르세요. 자료 수신만 확인되며 합의는 확정되지 않습니다.',
      request:'상대가 추가 자료를 요청한 방법을 고르세요. 다음 차례는 우리로 제안합니다.'
    }[preset.value] || '메일 재발송, 수신 확인, 추가 요청을 빠르게 입력할 수 있습니다.';
  }
  function resetPreset() { preset.value = ''; hint(); }
  sides.addEventListener('change', () => { resetPreset(); sync(); });
  methods.addEventListener('change', () => { if (preset.value === 'resend') resetPreset(); });
  preset.addEventListener('change', () => {
    hint();
    if (!preset.value) return sync();
    const sending = preset.value === 'resend';
    sides.querySelector(sending ? '[value=us]' : '[value=them]').checked = true;
    for (const input of methods.querySelectorAll('input')) input.checked = sending && input.value === 'mail';
    turnChosen = false;
    sync();
    if (preset.value === 'receipt') turn.querySelector('[value=waiting]').checked = true;
    if (sending) note.focus();
    else methods.querySelector('input').focus();
  });
  hint();
  sync();
  openDialog(`${item.name} · ${topic ? topic.title : '새 안건'}`,
    form('기록 저장', [...(name ? name.nodes : []), eventField, sides, methods, field('내용', note, true), ...(reopen ? [reopen] : []),
      turn, plan, ...conclusion.nodes, more], async values => {
      submittedAt ??= edited ? new Date(values.at).toISOString() : new Date().toISOString();
      const internal = values.side === 'internal';
      const next = values.next?.trim();
      const planned = !promised && (next || values.next_on);
      const nextOn = values.next_on || item.next_action_on || null;
      const event = presets[values.feedback];
      const type = recordType(values.side, values.method);
      if (values.feedback === 'receipt') type.outcome = 'connected_received';
      const current = topic || { status:'open', conclusion:'' };
      const title = topic?.title || name.read(values);
      const saved = await sendActivity(activityId, item, {
        ...type, stage:'review', occurred_at:submittedAt, salesperson:values.salesperson,
        counterpart:internal ? '' : values.counterpart, note:(internal ? '' : PREFIX[values.method] || '') + (event ? '[' + event + '] ' : '') + values.note.trim(),
        topic_id:topicId, side:values.side, ...(values.next_turn && values.next_turn !== usualTurn() && { next_turn:values.next_turn }), ...(!topic && { topic_title:title }),
        ...(values.status !== current.status && { topic_status:values.status }),
        ...(values.conclusion.trim() !== current.conclusion && { topic_conclusion:values.conclusion.trim() }),
        ...(planned && { next_action:next || item.next_action || '협의 진행 확인', next_action_on:nextOn })
      });
      ui.onRecorded?.();
      handled(topicId, after);
      return ['저장했습니다', item.name, title, planned && (saved.next_action_on || '') !== (nextOn || '')
        && '더 최근 일정이 있어 다음 할 일은 그대로 둡니다'].filter(Boolean).join(' · ');
    }, null, after));
  (name ? name.nodes[0] : methods).querySelector('input').focus();
}

const SETTLE = { agreed:'합의로 정리', hold:'보류', open:'다시 협의', turn:'차례 변경', edit:'안건 수정' };
// 상대나 우리의 새 기록 없이 안건의 상태·차례·문구만 바꾼다. 바뀐 사실은 대화 안에 한 줄로 남는다.
export function openSettle(item, topic, kind, ui) {
  const { el, field, input, form, segments, openDialog, rpc, after } = ui;
  const conclusion = conclusionField(topic, kind === 'agreed' ? '합의한 결론 한 줄' : '현재 결론 한 줄', ui);
  if (kind === 'agreed' || kind === 'edit') conclusion.sync(kind === 'agreed' ? 'agreed' : topic.status);
  const other = topic.turn === 'ours' ? 'waiting' : 'ours';
  const turn = segments('차례', 'turn', TURNS, kind === 'turn' ? other : topic.turn);
  const reason = field('사유 (선택)', input({ name:'reason', maxlength:300 }), true);
  const title = kind === 'edit' && field('안건 이름', input({ name:'title', maxlength:60, required:true, value:topic.title }), true);
  openDialog(`${item.name} · ${topic.title} · ${SETTLE[kind]}`,
    form('저장', [kind === 'turn' && el('p', { class:'ppl-hint is-wide', text:`지금은 ${topic.turn === 'ours' ? '우리' : '상대'} 차례입니다. 활동과 접촉 횟수는 늘지 않습니다.` }),
      title, ...(kind === 'agreed' || kind === 'edit' ? conclusion.nodes : []), ['open','turn'].includes(kind) && turn, reason].filter(Boolean), async values => {
      await rpc('erp_sales_parent_save_topic', { p_id:topic.id, p_revision:topic.revision, p_data:{
        ...(title && { title:values.title.trim() }), ...(values.conclusion !== undefined && { conclusion:values.conclusion.trim() }),
        ...(['agreed','hold','open'].includes(kind) && { status:kind }), ...(values.turn && { turn:values.turn }), reason:values.reason.trim() } });
      handled(topic.id, after);
      return `저장했습니다 · ${title ? values.title.trim() : topic.title} · ${SETTLE[kind]}`;
    }, null, after));
  (kind === 'agreed' || kind === 'edit' ? conclusion.control : kind === 'hold' ? reason.querySelector('input') : turn.querySelector(':checked')).focus();
}

// 활동 원문은 그대로 두고 안건과 방향만 고른다. 어느 안건인지 추측해 채우지 않는다.
export function openLink(item, activity, topics, ui) {
  const { el, field, input, select, form, segments, openDialog, rpc, parts, after } = ui;
  const fresh = crypto.randomUUID();
  const topic = select('topic', [['','안건 선택'], ...topics.map(t => [t.id, t.title]), ['new','+ 새 안건']], activity.topic_id || '');
  topic.required = true;
  const title = input({ name:'title', maxlength:60 });
  const titleField = field('새 안건 이름', title, true);
  function sync() {
    const on = topic.value === 'new';
    titleField.hidden = title.disabled = !on;
    title.required = on;
  }
  topic.addEventListener('change', sync);
  sync();
  const send = (id, side, name) => rpc('erp_sales_parent_link_activity', { p_activity_id:activity.id, p_revision:item.revision,
    p_topic_id:id, p_side:side, ...(name && { p_title:name }) });
  openDialog(item.name + ' · 안건 연결',
    el('p', { class:'ppl-hint', text:'활동 내용과 접촉 횟수는 바뀌지 않습니다.' }),
    el('blockquote', { class:'ntg-quote' }, el('small', { text:day(activity.occurred_at) + ' · ' + activity.salesperson }),
      el('p', { text:parts(activity).memo || activity.note })),
    form('연결 저장', [field('안건', topic, true), titleField, segments('방향', 'side', Object.entries(SIDES), activity.side)], async values => {
      const isNew = values.topic === 'new';
      const id = isNew ? fresh : values.topic;
      await send(id, values.side, isNew && values.title.trim());
      opened = id;
      return '안건에 연결했습니다';
    }, null, after),
    activity.topic_id && el('div', { class:'ntg-unlink' }, el('small', { text:'잘못 연결했다면' }),
      form('연결 해제', [], async () => { await send(null, ''); return '안건 연결을 풀었습니다'; }, null, after)));
}
