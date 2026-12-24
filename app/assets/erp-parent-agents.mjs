// 회사에 연결한 등록 영업자와 영업자별 회사 묶음. 연결은 담당 표시이며 보상 지급을 확정하지 않는다.
const ROLES = { referral:'소개', sales:'유치', management:'관리' };
const LABELS = { ...ROLES, support:'지원', renewal:'갱신' };
const SOURCES = { company:'회사 연결', ledger:'거래처 원장', agreement:'약정', draft:'약정 초안' };

// 회사 연결, 거래처 원장 담당, 약정 참여를 한 회사로 합치고 출처는 역할마다 남긴다.
export function agentCompanies(agentId, overview, items, today, groupOf) {
  const rows = new Map();
  function company(prospectId, name) {
    const key = prospectId || 'party:' + name;
    if (!rows.has(key)) {
      const item = items.find(i => i.id === prospectId) || null;
      rows.set(key, { item, name:item?.name || name, group:item ? groupOf(item) : null, roles:[], agreement:'', open:false });
    }
    return rows.get(key);
  }
  function add(row, role, source, open) {
    let entry = row.roles.find(r => r.role === role && r.open === open);
    if (!entry) row.roles.push(entry = { role, open, sources:[] });
    if (!entry.sources.includes(source)) entry.sources.push(source);
    row.open ||= open;
  }
  for (const link of overview.links) {
    if (link.agent_id === agentId) add(company(link.prospect_id, link.party_name), link.role, link.source, !link.ends_on || link.ends_on > today);
  }
  for (const deal of overview.agreements) {
    if (deal.agent_id !== agentId) continue;
    const row = company(deal.prospect_id);
    if (row.agreement !== 'approved') row.agreement = deal.status;
    for (const role of deal.roles || []) add(row, role, 'agreement', true);
  }
  const rank = row => !row.open ? 3 : ['active','mail'].includes(row.group) ? 0 : row.group === null ? 1 : 2;
  return [...rows.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'ko'));
}

// 소개·유치·관리를 나눠 센다. 유치는 협의 중인 회사만, 소개와 관리는 끝나지 않은 연결을 모두 센다.
export function agentCounts(companies) {
  const count = (roles, groups) => companies.filter(row => (!groups || groups.includes(row.group))
    && row.roles.some(r => r.open && roles.includes(r.role))).length;
  return { referral:count(['referral']), acquiring:count(['sales','support'], ['active','mail']), managing:count(['management','renewal']) };
}

const sourceText = sources => sources.length > 1 || sources[0] !== 'company' ? ` (${sources.map(source => SOURCES[source]).join('·')})` : '';
const roleText = ({ role, sources }) => LABELS[role] + sourceText(sources);

// 한 회사의 영업자를 역할별로 모은다. 약정과 거래처 원장은 읽기만 하며 출처를 남긴다.
export function linkedAgents(detail, today) {
  const rows = [];
  function add(role, { agent_id, name }, source) {
    let row = rows.find(r => r.role === role && r.agent_id === agent_id);
    if (!row) rows.push(row = { role, agent_id, name, sources:[] });
    if (!row.sources.includes(source)) row.sources.push(source);
  }
  const open = link => !link.ends_on || link.ends_on > today;
  for (const link of detail.assignments.filter(open)) add(link.role, link, 'company');
  for (const link of detail.ledger_assignments.filter(open)) add(link.relationship === 'acquisition' ? 'sales' : link.relationship, link, 'ledger');
  for (const person of detail.agreement_people) for (const role of person.roles || []) add(role, person, person.status === 'approved' ? 'agreement' : 'draft');
  return rows;
}

// 접힌 상태에서는 태장 실무·상대 실무자·영업자만 한두 줄로 보여 준다.
export function peopleSection(detail, { el, button, canWrite, today, existing, expanded, ontoggle, openAssign, openAgent }) {
  const item = detail.prospect;
  const linked = linkedAgents(detail, today);
  const of = role => linked.filter(row => row.role === role);
  const text = item.referrer?.trim();
  const outside = text && !of('referral').some(row => row.name.trim() === text)
    && text + (detail.referrer_matches ? ' (등록됨 · 연결 전)' : ' (영업자 미등록)');
  const same = canWrite && !detail.assignments.some(a => !a.ends_on && a.role === 'referral' && a.agent_id === detail.referrer_agent?.id)
    && detail.referrer_agent;
  const line = (label, nodes, blank) => (nodes.length > 0 || blank) && el('div', {}, el('dt', { text:label }),
    el('dd', { class:nodes.length ? '' : 'is-blank' }, ...(nodes.length ? nodes.flatMap((node, i) => i ? [', ', node] : [node]) : [blank])));
  const names = role => of(role).map(row => el('span', {}, button(row.name, () => openAgent(row.agent_id),
    { kind:'ppl-link', 'aria-label':row.name + ' 맡은 회사 보기' }), sourceText(row.sources)));
  const order = existing ? ['management','renewal','sales','support','referral'] : ['sales','support','management','renewal','referral'];
  const lead = [...new Set(order.flatMap(role => of(role).map(row => row.name)))];
  const people = lead.length ? '영업 ' + lead[0] + (lead.length > 1 ? ` 외 ${lead.length - 1}` : '') : text ? '소개 ' + text : '영업자 연결 전';
  const summary = ['태장 ' + (item.owner?.trim() || '미정'), '상대 ' + (item.counterpart?.trim() || '미정'), people].join(' · ');
  return el('details', { class:'ppl-people', 'aria-label':'사람', open:expanded, ontoggle:event => ontoggle?.(event.currentTarget.open) },
    existing ? el('summary', { hidden:true }) : el('summary', { title:summary }, el('span', { text:summary }), el('span', { class:'ppl-people-open', text:'담당자와 영업자' })),
    el('dl', {}, line('태장 실무 담당', item.owner ? [item.owner] : [], '미정'), line('상대 실무자', item.counterpart ? [item.counterpart] : [], '미정'),
      line('소개', [...names('referral'), outside].filter(Boolean)),
      line('유치 영업자', names('sales'), !existing && '연결한 영업자 없음'),
      line('관리 영업자', names('management'), existing && '연결한 영업자 없음'),
      line('지원', names('support')), line('갱신', names('renewal'))),
    canWrite && button('영업자 연결', () => openAssign(), { class:'ppl-log' }),
    same && el('p', { class:'ppl-hint' }, '소개자와 이름이 같은 등록 영업자가 있습니다. ',
      button(`${same.name} 소개로 연결`, () => openAssign({ agent_id:same.id, role:'referral' }), { kind:'ppl-link' })));
}

export async function openAssign(item, preset, ui) {
  const { el, button, field, input, area, select, segments, form, openDialog, rpc, today, existing, after, nested } = ui;
  // 여기서 연 창은 닫으면 이 연결 창으로 돌아온다.
  const openNext = nested(() => openAssign(item, preset, ui)).openDialog;
  const body = el('div', {}, el('p', { role:'status', text:'영업자를 불러오는 중…' }));
  openDialog(item.name + ' · 영업자 연결', body);
  let overview, detail;
  try {
    [overview, detail] = await Promise.all([rpc('erp_sales_parent_agents', {}), rpc('erp_sales_parent_detail', { p_id:item.id })]);
  } catch {
    if (body.isConnected) body.replaceChildren(el('p', { role:'alert', text:'영업자를 불러오지 못했습니다.' }),
      button('다시 시도', () => openAssign(item, preset, ui)));
    return;
  }
  if (!body.isConnected) return;
  const id = crypto.randomUUID();
  const agent = select('agent_id', [['','영업자 선택'], ...overview.agents.filter(a => a.active).map(a => [a.id, a.name]),
    ['new','+ 새 영업자 등록 후 연결']], preset?.agent_id || '');
  agent.required = true;
  const name = input({ name:'name', maxlength:60, autocomplete:'off' });
  const nameField = field('새 영업자 이름', name, true);
  function sync() {
    const on = agent.value === 'new';
    nameField.hidden = name.disabled = !on;
    name.required = on;
  }
  agent.addEventListener('change', sync);
  sync();
  const roles = segments('역할', 'role', Object.entries(ROLES), preset?.role || (existing ? 'management' : 'sales'));
  const referrer = detail.prospect.referrer?.trim();
  const register = referrer && !overview.agents.some(a => a.name.trim() === referrer) && el('p', { class:'ppl-hint is-wide' },
    `소개자 ‘${referrer}’ 이름의 등록 영업자가 없습니다. 같은 사람이 다른 이름으로 등록돼 있는지 먼저 확인하세요. `,
    button('등록 후 연결', () => {
      agent.value = 'new';
      sync();
      name.value = referrer.slice(0, 60);
      roles.querySelector('[value=referral]').checked = true;
      agent.dispatchEvent(new Event('input', { bubbles:true }));
    }, { class:'ppl-log' }));

  function changeRole(link) {
    const changedId = crypto.randomUUID();
    openNext(`${item.name} · ${link.name} 역할 변경`,
      el('p', { class:'ppl-hint', text:`지금 역할은 ${ROLES[link.role]}입니다. 변경일에 지금 역할을 종료하고 새 역할을 시작합니다. 이력은 남습니다.` }),
      form('역할 변경 저장', [segments('새 역할', 'role', Object.entries(ROLES).filter(([role]) => role !== link.role)),
        field('변경일', input({ type:'date', name:'on', required:true, min:link.starts_on, max:today, value:today }))],
        async values => {
          await rpc('erp_sales_parent_change_assignment', { p_id:link.id, p_new_id:changedId, p_role:values.role, p_on:values.on });
          return `역할을 바꿨습니다 · ${link.name} · ${ROLES[link.role]} → ${ROLES[values.role]}`;
        }, null, after));
  }
  function endLink(link) {
    openNext(`${item.name} · ${link.name} ${ROLES[link.role]} 종료`,
      el('p', { class:'ppl-hint', text:'연결 이력은 남습니다. 약정과 거래처 원장의 담당은 바뀌지 않습니다.' }),
      form('종료 저장', [field('종료일', input({ type:'date', name:'on', required:true, min:link.starts_on, max:today, value:today }))],
        async values => {
          await rpc('erp_sales_parent_end_assignment', { p_id:link.id, p_on:values.on });
          return `종료했습니다 · ${link.name} ${ROLES[link.role]}`;
        }, null, after));
  }
  const row = link => el('li', {}, el('span', {}, el('strong', { text:`${ROLES[link.role]} · ${link.name}` }),
    el('small', { text:[`${link.starts_on} ~ ${link.ends_on || '진행 중'}`, link.memo].filter(Boolean).join(' · ') })),
    !link.ends_on && el('span', { class:'ppl-actions' },
      button('역할 변경', () => changeRole(link), { class:'ppl-log', 'aria-label':`${link.name} ${ROLES[link.role]} 역할 변경` }),
      button('종료', () => endLink(link), { class:'ppl-log', 'aria-label':`${link.name} ${ROLES[link.role]} 종료` })));
  const open = detail.assignments.filter(a => !a.ends_on);
  const ended = detail.assignments.filter(a => a.ends_on);
  let created;
  body.replaceChildren(...[
    open.length > 0 && el('ul', { class:'agt-links' }, ...open.map(row)),
    ended.length > 0 && el('details', {}, el('summary', { text:`종료한 연결 ${ended.length}건` }), el('ul', { class:'agt-links' }, ...ended.map(row))),
    form('연결 저장', [register, field('등록 영업자', agent, true), nameField, roles,
      field('시작일', input({ type:'date', name:'starts_on', required:true, max:today, value:today })),
      field('메모 (선택)', area({ name:'memo', rows:2, maxlength:500 }), true),
      el('p', { class:'ppl-hint is-wide', text:'담당을 표시하는 연결입니다. 보상은 약정을 승인하고 정산해야 확정됩니다.' })].filter(Boolean),
    async values => {
      let agentId = values.agent_id;
      if (agentId === 'new') {
        const title = values.name.trim();
        if (created?.name !== title) {
          // 응답을 놓친 등록을 다시 만들지 않도록 최신 명단과 먼저 대조한다.
          await requireNewName(rpc, title);
          created = await rpc('erp_sales_save_master', { p_kind:'agent', p_data:{ name:title } });
        }
        agentId = created.id;
      }
      await rpc('erp_sales_parent_assign', { p_id:id, p_prospect_id:item.id,
        p_data:{ agent_id:agentId, role:values.role, starts_on:values.starts_on, memo:values.memo } });
      return `연결했습니다 · ${item.name} · ${ROLES[values.role]}`;
    }, null, after)].filter(Boolean));
}

async function requireNewName(rpc, name, own) {
  const { agents } = await rpc('erp_sales_parent_agents', {});
  if (agents.some(a => a.id !== own && a.name.trim() === name)) throw new Error('ERP_PARENT_AGENT_EXISTS');
}

export async function openAgents(selected, ui) {
  const { el, button, field, input, area, form, openDialog, rpc, today, items, canWrite, limited, groupOf, stageText, dateText,
    openCompany, openAgreements, reopen, nested } = ui;
  const body = el('div', { class:'agt' }, el('p', { role:'status', text:'영업자 현황을 불러오는 중…' }));
  openDialog('영업자 현황', body);
  body.closest('dialog').classList.add('is-large');
  let overview;
  try { overview = await rpc('erp_sales_parent_agents', {}); }
  catch {
    if (body.isConnected) body.replaceChildren(el('p', { role:'alert', text:'영업자 현황을 불러오지 못했습니다.' }),
      button('다시 시도', () => openAgents(selected, ui)));
    return;
  }
  if (!body.isConnected) return;
  const companies = agent => agentCompanies(agent.id, overview, items, today, groupOf);
  const recent = agent => '최근 활동 ' + (agent.last_activity_at
    ? dateText(new Date(agent.last_activity_at).toLocaleDateString('en-CA', { timeZone:'Asia/Seoul' })) : '기록 없음');
  const show = (...nodes) => { body.replaceChildren(...nodes.filter(Boolean)); body.closest('dialog').scrollTop = 0; };
  const tools = (...nodes) => el('div', { class:'ppl-actions' }, ...nodes);

  function edit(agent) {
    const base = agent || { name:'', phone:'', memo:'' };
    nested(() => reopen(agent?.id)).openDialog(agent ? agent.name + ' · 영업자 수정' : '영업자 등록', form('저장', [
      field('이름', input({ name:'name', required:true, maxlength:60, value:base.name })),
      field('연락처', input({ name:'phone', maxlength:40, value:base.phone })),
      field('메모', area({ name:'memo', rows:3, maxlength:2000 }, base.memo), true),
      agent && el('label', { class:'is-wide' }, input({ type:'checkbox', name:'active', checked:agent.active }), ' 활동 중인 영업자')
    ].filter(Boolean), async values => {
      const name = values.name.trim();
      if (name !== agent?.name) await requireNewName(rpc, name, agent?.id);
      await rpc('erp_sales_save_master', { p_kind:'agent', p_id:agent?.id ?? null, p_revision:agent?.revision ?? 0,
        p_data:{ name, phone:values.phone, memo:values.memo, active:agent ? values.active === 'on' : true } });
      return `저장했습니다 · ${name}`;
    }, null, () => reopen(agent?.id)));
  }

  function list() {
    show(tools(canWrite && button('영업자 등록', () => edit(null)), openAgreements && button('약정 찾기', () => openAgreements())),
      overview.agents.length ? el('ul', { class:'agt-list' }, ...overview.agents.map(agent => {
        const count = agentCounts(companies(agent));
        return el('li', {}, el('button', { type:'button', class:'agt-row', 'data-agent':agent.id, onclick:() => detail(agent) },
          el('b', { text:agent.name + (agent.active ? '' : ' · 비활성') }),
          el('span', { class:'agt-counts' }, ...[['소개',count.referral],['유치 중',count.acquiring],['관리',count.managing]].map(([label, n]) =>
            el('span', { class:n ? '' : 'is-zero' }, label + ' ', el('strong', { text:n + '곳' })))),
          el('small', { text:recent(agent) })));
      })) : el('p', { class:'ppl-empty', text:'등록한 영업자가 없습니다.' }),
      el('p', { class:'ppl-hint', text:`회사에 연결한 영업자와 거래처 원장의 담당${limited ? '을' : ', 약정 참여를'} 함께 셉니다. 유치 중은 협의 중인 회사만, 소개와 관리는 보류·기존 모회사까지 셉니다. 최근 활동은 활동 기록의 수행자 이름이 같을 때만 표시합니다.` }));
  }

  function detail(agent) {
    const all = companies(agent);
    const count = agentCounts(all);
    function row(company) {
      const { item } = company;
      const next = item && [item.next_action_on && dateText(item.next_action_on), item.next_action].filter(Boolean).join(' · ');
      return el('li', {}, el(item ? 'button' : 'div', { ...(item && { type:'button', onclick:() => openCompany(item) }), class:'agt-row agt-company' },
        el('b', { text:company.name }),
        el('span', { text:company.roles.filter(r => r.open === company.open).map(roleText).join(', ') }),
        el('span', { class:'ppl-badges' },
          item?.topics?.ours > 0 && el('span', { class:'ppl-badge is-warn', text:'우리 차례 ' + item.topics.ours }),
          el('span', { class:'ppl-badge', text:item ? stageText(item) : '유치 현황에 없는 거래처' }),
          !limited && el('span', { class:'ppl-badge' + (company.agreement === 'approved' ? ' is-done' : ''),
            text:{ approved:'약정 승인', draft:'약정 초안' }[company.agreement] || '약정 없음' })),
        el('small', { text:'다음 · ' + (next || '없음') })));
    }
    const open = all.filter(company => company.open);
    const ended = all.filter(company => !company.open);
    const heading = el('h4', { tabindex:'-1', text:agent.name });
    show(tools(button('← 영업자 목록', list), canWrite && button('영업자 수정', () => edit(agent))), heading,
      el('p', { class:'ppl-hint', text:`소개 ${count.referral}곳 · 유치 중 ${count.acquiring}곳 · 관리 ${count.managing}곳 · ${recent(agent)}` }),
      open.length ? el('ul', { class:'agt-list' }, ...open.map(row))
        : el('p', { class:'ppl-empty', text:'연결한 회사가 없습니다.' + (canWrite ? ' 회사 화면의 ‘영업자 연결’에서 추가하세요.' : '') }),
      ended.length > 0 && el('details', {}, el('summary', { text:`지난 연결 ${ended.length}곳` }), el('ul', { class:'agt-list' }, ...ended.map(row))),
      !limited && el('p', { class:'ppl-hint', text:'연결만으로 보상이 확정되지 않습니다. 금액은 회사의 보상 약정에서 확인하세요.' }));
    heading.focus({ preventScroll:true });
  }
  const agent = overview.agents.find(a => a.id === selected);
  if (agent) detail(agent); else list();
}
