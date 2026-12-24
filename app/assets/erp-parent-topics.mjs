// 모회사 협의 정리. 기록은 활동 한 건이고, 차례 계산과 접촉 집계는 서버가 맡는다.
export const STATES = Object.freeze({ ours:'우리 차례', waiting:'답 기다림', hold:'보류', agreed:'합의' });
export const SIDES = Object.freeze({ them:'상대 → 우리', us:'우리 → 상대', internal:'내부 메모' });
const TITLES = ['참여 인원','지분·출자금','월 용역비','계약 문구','시작 시기'];
const STATUS = { open:'협의 계속', agreed:'합의', hold:'보류' };
const RECENT = 5;
const day = value => new Date(value).toLocaleDateString('en-CA', { timeZone:'Asia/Seoul' });
const firstLine = text => text.split('\n')[0];

// 우리가 할 일을 먼저, 그다음 오래 기다린 답을 보여 준다.
export function sortTopics(topics) {
  const order = Object.keys(STATES);
  return [...topics].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state)
    || (Date.parse(a.last_at) || 0) - (Date.parse(b.last_at) || 0) || a.title.localeCompare(b.title, 'ko'));
}
export function waitingText(topic, today) {
  if (topic.state !== 'waiting' || !topic.last_at) return '';
  const days = Math.round((Date.parse(today) - Date.parse(day(topic.last_at))) / 86400000);
  return days > 0 ? `${days}일째` : '오늘 보냄';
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

// 저장 뒤 다시 그릴 때 방금 다룬 안건을 펼친다.
let opened = null;

function thread(entries, { el, button, parts, wide }) {
  const list = el('ol', { class:'ntg-thread', ...(wide && { tabindex:'0', 'aria-label':'주고받은 기록' }) });
  const sorted = [...entries].reverse();
  if (!sorted.length) return el('p', { class:'ppl-hint', text:'아직 주고받은 기록이 없습니다.' });
  function bubble(entry) {
    const { method, memo, time } = parts(entry);
    const who = entry.side === 'them' ? entry.counterpart || '상대' : entry.salesperson;
    return el('li', { class:'ntg-say is-' + entry.side },
      el('small', { text:[SIDES[entry.side], entry.side !== 'internal' && method].filter(Boolean).join(' · ') }),
      el('p', { text:memo || entry.note }),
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
  const count = state => topics.filter(topic => topic.state === state).length;
  const agreed = topics.filter(topic => topic.state === 'agreed');
  const start = topics.find(topic => topic.id === opened) || topics.find(topic => ['ours','waiting'].includes(topic.state));
  const node = el('div', { class:'ntg' });

  const chip = topic => el('span', { class:'ntg-state is-' + topic.state,
    text:[STATES[topic.state], waitingText(topic, today)].filter(Boolean).join(' · ') });
  function preview(topic) {
    const last = detail.activities.find(a => a.topic_id === topic.id && a.side !== 'internal');
    return [el('span', { class:'ntg-title' }, el('b', { text:topic.title }), chip(topic)),
      topic.conclusion && el('span', { class:'ntg-now', text:topic.conclusion }),
      el('small', { text:last ? `${day(last.occurred_at).slice(5).replace('-', '.')} ${SIDES[last.side]} · ${firstLine(parts(last).memo)}` : '주고받은 기록 없음' })];
  }
  function quick(topic) {
    const act = (label, run, primary) => button(label, run, { class:'ppl-log', kind:primary ? 'button' : undefined });
    return el('div', { class:'ppl-actions ntg-quick' },
      act('상대 의견 기록', () => actions.record(topic, 'them'), topic.state === 'waiting'),
      act('우리 답변 기록', () => actions.record(topic, 'us'), topic.state === 'ours'),
      topic.status === 'open' ? act('합의로 정리', () => actions.settle(topic, 'agreed')) : act('다시 협의', () => actions.settle(topic, 'open')),
      topic.status !== 'hold' && act('보류', () => actions.settle(topic, 'hold')),
      act('안건 수정', () => actions.settle(topic, topic.status)));
  }
  const body = topic => [canWrite && quick(topic), thread(detail.activities.filter(a => a.topic_id === topic.id), ui)].filter(Boolean);
  function card(topic) {
    const area = el('div', { class:'ntg-body', id:'ntg-' + topic.id, hidden:true });
    const head = el('button', { type:'button', class:'ntg-head', 'aria-expanded':'false', 'aria-controls':area.id,
      onclick:() => toggle(area.hidden) }, ...preview(topic));
    function toggle(on) {
      area.hidden = !on;
      head.setAttribute('aria-expanded', String(on));
      if (on && !area.childElementCount) area.append(...body(topic));
      if (on) opened = topic.id;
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
  if (agreed.length) node.append(el('dl', { class:'ntg-agreed', 'aria-label':'합의된 조건' },
    ...agreed.map(topic => el('div', {}, el('dt', { text:topic.title }), el('dd', { text:topic.conclusion })))));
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
    return node;
  }
  const main = el('section', { class:'ntg-main', 'aria-label':'선택한 안건' });
  const picks = topics.map(topic => el('button', { type:'button', class:'ntg-head ntg-card is-' + topic.state,
    'data-topic':topic.id, onclick:() => pick(topic) }, ...preview(topic)));
  function pick(topic) {
    opened = topic.id;
    for (const control of picks) control.setAttribute('aria-pressed', String(control.dataset.topic === topic.id));
    main.replaceChildren(el('h4', {}, topic.title + ' ', chip(topic)),
      el('p', { class:'ntg-now', text:topic.conclusion || '아직 정리한 결론이 없습니다.' }), ...body(topic));
    const list = main.querySelector('.ntg-thread');
    if (list) requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; });
  }
  node.append(el('div', { class:'ntg-split' }, el('div', { class:'ntg-list' }, ...picks), main));
  pick(start || topics[0]);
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

export function openRecord(item, detail, topic, initialSide, ui) {
  const { el, field, input, area, form, segments, performerField, quickDates, openDialog, localNow, sendActivity, promised, after } = ui;
  // 같은 창에서 다시 저장하면 같은 요청으로 보낸다. 새 안건과 첫 기록은 서버가 함께 저장한다.
  const activityId = crypto.randomUUID();
  const topicId = topic?.id || crypto.randomUUID();
  const name = !topic && titleFields(detail.topics, ui);
  const sides = segments('방향', 'side', [['them','상대 의견','상대 → 우리'], ['us',topic ? '우리 답변' : '우리 제안','우리 → 상대'],
    ['internal','내부 메모','접촉에서 제외']], initialSide);
  const methods = el('fieldset', { class:'ppl-channels is-wide ntg-choices' }, el('legend', { text:'방법' }),
    ...Object.entries(METHODS).map(([value, text]) => el('label', {},
      input({ type:'radio', name:'method', value, required:true }), el('span', { text }))));
  const note = area({ name:'note', rows:6, maxlength:1990, required:true, placeholder:'여러 줄로 적을 수 있습니다' });
  note.addEventListener('input', () => note.setCustomValidity(note.value.trim() ? '' : '내용을 입력해 주세요.'));
  const conclusion = input({ name:'conclusion', maxlength:300, value:topic?.conclusion || '', placeholder:'예: 2명 참여로 상대 검토 중' });
  const status = segments('기록 후 상태', 'status', Object.entries(STATUS), 'open');
  const requireConclusion = () => { conclusion.required = status.querySelector(':checked').value === 'agreed'; };
  status.addEventListener('change', requireConclusion);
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
  const more = el('details', { class:'is-wide' }, el('summary', { text:'상태 · 다음 할 일 · 수행자' }),
    el('div', { class:'ppl-form' }, status,
      ...(promised ? [el('p', { class:'ppl-hint is-wide', text:'고객과 확정한 약속은 그대로 둡니다. 다음 할 일에서 바꿀 수 있습니다.' })]
        : [field('다음 할 일 (비우면 기존 일정 유지)', input({ name:'next', maxlength:500 }), true), field('다음 날짜', date), quickDates(date)]),
      person, counterpart, field('일시', at)));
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
    requireConclusion();
  }
  sides.addEventListener('change', sync);
  sync();
  openDialog(`${item.name} · ${topic ? topic.title : '새 안건'}`,
    form('기록 저장', [...(name ? name.nodes : []), sides, methods, field('내용', note, true), ...(reopen ? [reopen] : []),
      field('현재 결론 한 줄 (선택)', conclusion, true), more], async values => {
      submittedAt ??= edited ? new Date(values.at).toISOString() : new Date().toISOString();
      const internal = values.side === 'internal';
      const next = values.next?.trim();
      const planned = next || values.next_on;
      const current = topic || { status:'open', conclusion:'' };
      const title = topic?.title || name.read(values);
      const saved = await sendActivity(activityId, item, {
        ...recordType(values.side, values.method), stage:'review', occurred_at:submittedAt, salesperson:values.salesperson,
        counterpart:internal ? '' : values.counterpart, note:(internal ? '' : PREFIX[values.method] || '') + values.note.trim(),
        topic_id:topicId, side:values.side, ...(!topic && { topic_title:title }),
        ...(values.status !== current.status && { topic_status:values.status }),
        ...(values.conclusion.trim() !== current.conclusion && { topic_conclusion:values.conclusion.trim() }),
        ...(planned && { next_action:next || item.next_action, next_action_on:values.next_on || null })
      });
      opened = topicId;
      return ['저장했습니다', item.name, title, planned && (saved.next_action_on || '') !== (values.next_on || '')
        && '더 최근 일정이 있어 다음 할 일은 그대로 둡니다'].filter(Boolean).join(' · ');
    }, null, after));
  (name ? name.nodes[0] : methods).querySelector('input').focus();
}

export function openSettle(item, topic, target, ui) {
  const { field, input, form, segments, openDialog, rpc, after } = ui;
  const conclusion = input({ name:'conclusion', maxlength:300, value:topic.conclusion, placeholder:'예: 2명 참여, 내년 1월 시작' });
  const status = segments('상태', 'status', Object.entries(STATUS), target);
  const sync = () => { conclusion.required = status.querySelector(':checked').value === 'agreed'; };
  status.addEventListener('change', sync);
  sync();
  openDialog(`${item.name} · ${topic.title} · ${target === topic.status ? '안건 수정' : { agreed:'합의로 정리', hold:'보류', open:'다시 협의' }[target]}`,
    form('저장', [status, field('현재 결론 한 줄', conclusion, true),
      field('안건 이름', input({ name:'title', maxlength:60, required:true, value:topic.title }), true)], async values => {
      await rpc('erp_sales_parent_save_topic', { p_id:topic.id, p_revision:topic.revision,
        p_data:{ title:values.title.trim(), conclusion:values.conclusion.trim(), status:values.status } });
      opened = topic.id;
      return `저장했습니다 · ${values.title.trim()} · ${STATUS[values.status]}`;
    }, null, after));
  conclusion.focus();
}

// 활동 원문은 그대로 두고 안건과 방향만 고른다. 어느 안건인지 추측해 채우지 않는다.
export function openLink(item, activity, topics, ui) {
  const { el, field, input, select, form, segments, openDialog, rpc, parts } = ui;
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
    }),
    activity.topic_id && form('연결 해제', [], async () => { await send(null, ''); return '안건 연결을 풀었습니다'; }));
}
