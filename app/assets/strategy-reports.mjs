const node = (tag, value, className) => {
  const el = document.createElement(tag);
  if (value != null) el.textContent = value;
  if (className) el.className = className;
  return el;
};
const button = (label, action, quiet = true) => {
  const el = node('button', label, quiet ? 'button button-quiet' : 'button');
  el.type = 'button'; el.addEventListener('click', action); return el;
};
const dateTime = value => value && Number.isFinite(Date.parse(value))
  ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)) : '미확인';
const dateKey = value => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
const slotLabel = slot => ({ morning: '오전 보고', midday: '점심 보고', evening: '오후 보고' })[slot] || '전략보고';
function notionLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['app.notion.com', 'www.notion.so', 'notion.so'].includes(url.hostname)
      && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
const reportHeadings = new Map([
  ['핵심 요약', ['핵심 요약', true]],
  ['최우선', ['최우선', true]],
  ['오늘의 최우선', ['최우선', true]],
  ['오늘의 최우선 1개', ['최우선', true]],
  ['결정·후속', ['결정·후속', false]],
  ['놓친 기회/결정 최대3개', ['매출 기회·결정', false]],
  ['매출 기회·결정', ['매출 기회·결정', false]],
  ['처리 결과', ['처리 결과', false]],
  ['AI 실제 처리 결과', ['처리 결과', false]],
  ['다음 행동', ['다음 행동', false]],
  ['관측', ['관측', false]],
  ['확인 상태', ['확인 상태', false]],
  ['관측 상태·상세 Notion 링크', ['확인 상태', false]]
]);

const legacyHeadings = new Set(['결정·후속', '관측']);
const itemFields = new Set(['상태', '다음', '기한', '담당', '결과']);
const koreanSentences = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ko', { granularity: 'sentence' }) : null;

function reportBody(content, sourceUrl) {
  const body = node('div', null, 'strategy-report-body');
  let section = body;
  let paragraph = null;
  let list = null;
  let currentItem = null;
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  for (const [index, original] of lines.entries()) {
    const line = original.trim();
    if (!line) {
      paragraph = list = currentItem = null;
      continue;
    }
    // A link already displayed below the report need not occupy a full line in the report.
    if (sourceUrl && (
      notionLink(line) === sourceUrl ||
      (/^상세 기록[:：]\s*$/.test(line) && notionLink(lines[index + 1]?.trim()) === sourceUrl) ||
      (/^상세 기록[:：]\s+/.test(line) && notionLink(line.replace(/^상세 기록[:：]\s+/, '')) === sourceUrl)
    )) continue;

    const numbered = /^([1-9]\d?)\.\s+(.+)$/.exec(line);
    const match = /^(?:#{1,4}\s+)?(?:\[([^\]]+)\]\s*[:：]?\s*|([^:：]+)[:：]\s*|(.+)$)(.*)$/.exec(numbered?.[2] ?? line);
    const heading = reportHeadings.get(match?.[1] ?? match?.[2] ?? match?.[3]);
    if (heading) {
      const [label, priority] = heading;
      section = node('section', null, priority ? 'strategy-report-section strategy-report-priority' : 'strategy-report-section');
      const title = node('h4');
      if (numbered) {
        section.classList.add('strategy-report-numbered');
        const number = node('span', numbered[1], 'strategy-report-heading-number');
        number.setAttribute('aria-hidden', 'true');
        title.append(number, ' ');
      }
      title.append(label);
      section.append(title);
      body.append(section);
      paragraph = list = currentItem = null;
      if (match[4]) {
        const sentences = legacyHeadings.has(label) && koreanSentences
          ? Array.from(koreanSentences.segment(match[4]), part => part.segment.trim()).filter(Boolean) : [];
        if (sentences.length > 1) {
          const legacyList = node('ul');
          legacyList.append(...sentences.map(sentence => node('li', sentence)));
          section.append(legacyList);
        } else section.append(node('p', match[4]));
      }
      continue;
    }
    const field = /^○\s+\(([^)]+)\)\s+(.+)$/.exec(line)
      || /^ {2,}-\s+([^·]+?)\s*·\s*(.+)$/.exec(original);
    if (currentItem && field && itemFields.has(field[1])) {
      currentItem.classList.add('strategy-report-case');
      const row = node('div', null, 'strategy-report-field');
      row.append(node('strong', field[1]), node('span', field[2]));
      currentItem.append(row);
      continue;
    }
    const item = /^([-•□○])\s+(.+)$/.exec(line);
    if (item) {
      paragraph = null;
      if (!list) {
        list = node('ul');
        section.append(list);
      }
      currentItem = node('li', null, item[1] === '□' ? 'strategy-report-subject' : null);
      currentItem.append(node('span', item[2], 'strategy-report-item-title'));
      list.append(currentItem);
    } else {
      list = currentItem = null;
      if (!paragraph) {
        paragraph = node('p', original);
        section.append(paragraph);
      } else {
        paragraph.append(document.createTextNode('\n' + original));
      }
    }
  }
  return body;
}
const errors = {
  ERP_AUTH_REQUIRED: '로그인이 만료됐습니다. 작성한 답변을 복사해 둔 뒤 다시 로그인해 주세요.',
  ERP_ACCOUNT_INACTIVE: '활성 계정에서만 전략보고를 확인할 수 있습니다.',
  INVALID_SEARCH: '검색어는 80자 이내로 입력해 주세요.',
  STRATEGY_FORBIDDEN: '운영총괄 본인 계정에서만 확인할 수 있습니다.',
  STRATEGY_OWNER_NOT_CONFIGURED: '전략보고 수신자 설정을 확인해 주세요.',
  PERSONAL_WORKSPACE_UNAVAILABLE: '본인 업무공간을 확인할 수 없습니다.',
  WORKLOG_MIGRATION_PENDING: '보고 연결이 아직 준비되지 않았습니다. ChatGPT에서 보고를 확인해 주세요.',
  ERP_CONNECTION_NOT_READY: '보고 연결이 아직 준비되지 않았습니다. ChatGPT에서 보고를 확인해 주세요.',
  STRATEGY_REPORT_NOT_FOUND: '선택한 보고를 확인할 수 없습니다. 새로고침 후 다시 확인해 주세요.',
  REPLY_TOO_LONG: '답변은 6,000자 이내로 입력해 주세요.',
  INVALID_REPLY: '답변 내용을 확인해 주세요.',
  REPLY_CONFLICT: '이전 답변과 내용이 다릅니다. 입력 내용을 복사한 뒤 다시 열어 주세요.'
};
let active;
let generation = 0;
export function strategyReportsDirty() { return Boolean(active?.alive() && [...active.drafts.values()].some(draft => draft.text.trim())); }

export async function mountStrategyReports(target) {
  const app = window.TaejangApp;
  const actor = app?.getSession?.()?.user?.id;
  const epoch = ++generation;
  const page = node('section', null, 'strategy-reports');
  const drafts = new Map();
  const notices = new Map();
  const alive = () => epoch === generation && page.isConnected && app.getSession?.()?.user?.id === actor
    && app.getRoute?.() === 'operations_manager' && app.getContext?.()?.role_simulation?.active !== true;
  active = { alive, drafts };
  if (!actor || app.getRoute?.() !== 'operations_manager' || app.getContext?.()?.role_simulation?.active) {
    target.replaceChildren(node('p', errors.STRATEGY_FORBIDDEN, 'message error')); return;
  }
  if (!document.querySelector('link[data-strategy-reports]')) {
    const style = node('link'); style.dataset.strategyReports = ''; style.rel = 'stylesheet';
    style.href = new URL('./strategy-reports.css', import.meta.url).href; document.head.append(style);
  }
  const header = node('header', null, 'dashboard-intro');
  header.append(node('p', '태장 전략기획실', 'eyebrow'), node('h2', '내 전략보고'),
    node('p', '오전 8시 · 오후 1시 · 오후 6시 보고를 확인하고, 결정이나 추가 상황을 남겨 주세요.'));
  const status = node('p', '', 'strategy-status'); status.setAttribute('role', 'status');
  const toolbar = node('div', null, 'strategy-toolbar');
  const monthInput = node('input'); monthInput.type = 'month'; monthInput.setAttribute('aria-label', '보고 기준월');
  monthInput.value = dateKey(new Date()).slice(0, 7);
  const monthLabel = node('label', '보고 기준월'); monthLabel.append(monthInput);
  const refresh = button('새로고침', () => load());
  const history = node('select');
  const historyLabel = node('label', '보고 이력', 'strategy-history');
  historyLabel.append(history);
  history.addEventListener('change', () => { selected = history.value; drawDetail(); });
  const searchForm = node('form', null, 'strategy-search');
  searchForm.id = 'strategy-report-search';
  const searchLabel = node('label', '보고서 검색');
  const searchInput = node('input');
  searchInput.type = 'search';
  searchInput.maxLength = 80;
  searchInput.placeholder = '예: 자몬스, 경총, 지원사업';
  searchLabel.append(searchInput);
  const submitSearch = node('button', '검색', 'button button-quiet');
  submitSearch.type = 'submit';
  const clearSearch = button('검색 지우기', () => { searchInput.value = ''; void load(''); });
  const searchToggle = button('보고서 검색', () => {
    const open = searchForm.classList.toggle('is-open');
    searchToggle.setAttribute('aria-expanded', String(open));
    if (open) searchInput.focus();
  });
  searchToggle.classList.add('strategy-search-toggle');
  searchToggle.setAttribute('aria-expanded', 'false');
  searchToggle.setAttribute('aria-controls', searchForm.id);
  searchForm.append(searchLabel, submitSearch, clearSearch);
  toolbar.append(monthLabel, refresh, historyLabel, searchToggle, searchForm);
  searchForm.addEventListener('submit', event => {
    event.preventDefault();
    void load(searchInput.value.trim());
  });
  const detail = node('section', null, 'strategy-detail'); detail.setAttribute('aria-label', '보고 내용과 답변');
  page.append(header, toolbar, status, detail); target.replaceChildren(page);
  if (app.getContext?.()?.can_view_sites === true) {
    import('./site-dashboard.mjs').then(module => {
      if (alive()) return module.summary(header, app);
    }).catch(() => {}); // Optional status must never block a report.
  }
  let data = { reports: [], replies: [] }, selected = null, pending = 0, loading = false, sending = false;
  let activeSearch = '';
  const controllers = new Set();
  function syncBusy() {
    refresh.disabled = monthInput.disabled = loading || sending;
    history.disabled = loading || !data.reports.length;
    searchInput.disabled = submitSearch.disabled = clearSearch.disabled = loading || sending;
    clearSearch.hidden = !activeSearch;
    const submit = detail.querySelector('button[type=submit]'); if (submit) submit.disabled = loading || sending;
  }
  const errorText = error => errors[error?.code] || '처리하지 못했습니다. 잠시 후 다시 시도해 주세요.';
  const draftFor = id => {
    if (!drafts.has(id)) drafts.set(id, { text: '', requestId: crypto.randomUUID() });
    return drafts.get(id);
  };
  async function api(method = 'GET', body, search = '') {
    const controller = new AbortController(); controllers.add(controller);
    const timeout = setTimeout(() => controller.abort(), 25000);
    try {
      const query = method === 'GET' ? '?' + new URLSearchParams(search ? { q: search } : { month: monthInput.value }) : '';
      const response = await fetch('/api/strategy-reports' + query, { method, headers: { Authorization: `Bearer ${app.getSession?.()?.access_token}`,
        ...(method === 'GET' ? { 'X-Strategy-Report-Slots': '3' } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), cache: 'no-store', signal: controller.signal });
      let result;
      try { result = await response.json(); } catch { throw new Error('INVALID_RESPONSE'); }
      if (!response.ok) throw Object.assign(new Error(result.code), { code: result.code });
      return result;
    } finally { clearTimeout(timeout); controllers.delete(controller); }
  }
  function message(value, error = false) {
    const p = node('p', value, error ? 'message error' : 'message'); p.setAttribute('role', error ? 'alert' : 'status'); return p;
  }
  function drawHistory() {
    history.replaceChildren(...data.reports.map(report => {
      const option = node('option', `${report.date} ${slotLabel(report.slot)}`);
      option.value = report.id;
      return option;
    }));
    if (!data.reports.length) history.append(node('option', data.fetchedAt ? '저장된 보고 없음' : '조회 전'));
    else history.value = selected;
  }
  function drawDetail() {
    const report = data.reports.find(row => row.id === selected);
    detail.replaceChildren();
    if (!report) {
      detail.append(message(activeSearch ? '검색어와 일치하는 보고서가 없습니다.' : '이 달에 저장된 전략보고가 없습니다. 다른 달을 선택하거나 ChatGPT에서 최근 보고를 확인해 주세요.'));
      return;
    }
    const title = node('h3', report.title || `${report.date} ${slotLabel(report.slot)}`);
    const observed = node('p', `자료 확인 ${dateTime(report.observedAt)} · 보고 저장 ${dateTime(report.recordedAt)}`, 'strategy-meta');
    detail.append(title, observed);
    const state = { ok: '자료 확인 완료', partial: '일부 자료 확인 필요', failed: '자료 확인 실패', unknown: '확인 상태 미등록' }[report.status] || '확인 상태 미등록';
    detail.append(node('p', state, report.status === 'ok' ? 'strategy-state' : 'strategy-state strategy-state-warning'));
    if (report.date < data.today) detail.append(node('p', '이전 날짜의 보고입니다. 현재 상황은 새 보고에서 확인해 주세요.', 'strategy-meta strategy-previous'));
    const notionUrl = notionLink(report.notionUrl);
    detail.append(reportBody(report.content, notionUrl));
    if (notionUrl) {
      const source = node('a', '노션에서 상세 기록 보기'); source.href = notionUrl;
      source.target = '_blank'; source.rel = 'noopener noreferrer'; detail.append(source);
    }
    const replies = node('section', null, 'strategy-replies'); replies.append(node('h4', '주고받은 기록'));
    const reportReplies = data.replies.filter(reply => reply.reportId === report.id);
    if (!reportReplies.length) replies.append(node('p', '아직 남긴 답변이 없습니다.', 'strategy-meta'));
    for (const reply of reportReplies) {
      const article = node('article', null, 'strategy-reply');
      article.append(node('p', `${dateTime(reply.recordedAt)} · ${reply.processing === 'processed' ? '보고에 반영됨' : '다음 보고에 반영 대기'}`, 'strategy-meta'),
        node('div', reply.content, 'strategy-reply-body'));
      replies.append(article);
    }
    detail.append(replies);
    const draft = draftFor(report.id);
    const form = node('form', null, 'strategy-reply-form');
    const label = node('label', '답변·추가 상황');
    const field = node('textarea'); field.rows = 4; field.maxLength = 6000; field.value = draft.text;
    field.setAttribute('aria-label', '답변·추가 상황');
    field.placeholder = '예: 첫 발주는 300개로 진행해. 납기는 금요일로 확인했어.';
    label.append(field);
    const hint = node('p', '남긴 내용은 다음 보고 때 확인합니다. 긴급한 요청은 ChatGPT 대화에 바로 알려 주세요.', 'strategy-meta');
    const feedback = node('div'); feedback.setAttribute('aria-live', 'polite');
    if (notices.has(report.id)) feedback.append(message(notices.get(report.id), true));
    const submit = node('button', '답변 남기기', 'button'); submit.type = 'submit'; submit.disabled = sending;
    field.addEventListener('input', () => { draft.text = field.value; });
    form.append(label, hint, submit, feedback); detail.append(form);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!alive() || sending || loading || !field.value.trim()) return;
      sending = true; syncBusy(); notices.delete(report.id); submit.disabled = true; field.readOnly = true; feedback.replaceChildren(message('답변을 저장하고 있습니다.'));
      const text = field.value;
      try {
        const result = await api('POST', { reportId: report.id, requestId: draft.requestId, content: text });
        if (!alive()) return;
        if (result.saved !== true || !result.reply?.id || result.reply.reportId !== report.id) throw new Error('INVALID_SAVE_RESPONSE');
        if (!data.replies.some(reply => reply.id === result.reply.id)) data.replies.push(result.reply);
        if (draft.text === text) drafts.delete(report.id);
        if (selected === report.id) {
          drawDetail(); detail.append(message('답변을 저장했습니다. 다음 보고에서 확인할 수 있도록 전달 대기 중입니다.'));
        }
      } catch (error) {
        if (!alive()) return;
        // The exact draft/request ID survives failures and report switching.
        // A lost response can be retried without replacing an earlier reply.
        const notice = errorText(error) + ' 입력한 내용은 유지됩니다.';
        notices.set(report.id, notice);
        if (selected === report.id) drawDetail();
      } finally {
        sending = false; submit.disabled = false; field.readOnly = false;
        syncBusy();
      }
    });
  }
  async function load(search = activeSearch) {
    if (!alive() || loading || sending) return;
    const request = ++pending; loading = true; syncBusy();
    detail.querySelector('.strategy-load-error')?.remove();
    status.textContent = '보고를 불러오고 있습니다.';
    try {
      const result = await api('GET', undefined, search);
      if (!alive() || request !== pending) return;
      if (!Array.isArray(result.reports) || !Array.isArray(result.replies)) throw new Error('INVALID_RESPONSE');
      data = result;
      activeSearch = search;
      if (!data.reports.some(report => report.id === selected)) selected = data.reports[0]?.id || null;
      status.textContent = activeSearch
        ? `전체 기간 ‘${activeSearch}’ · ${data.reports.length}건${data.limited ? ' · 최근 결과만 표시됩니다.' : ''}`
        : `화면 조회 ${dateTime(data.fetchedAt)}${data.limited ? ' · 일부 기록만 표시됩니다. 상세 기록은 노션에서 확인해 주세요.' : ''}`;
      if (!activeSearch && monthInput.value === data.today?.slice(0, 7) && Number.isFinite(Date.parse(data.fetchedAt))) {
        const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', hourCycle: 'h23' }).format(new Date(data.fetchedAt)));
        const savedSlots = new Set(data.reports.filter(report => report.date === data.today).map(report => report.slot));
        const schedule = [
          { slot: 'morning', hour: 8, label: '오전 8시' },
          { slot: 'midday', hour: 13, label: '오후 1시' },
          { slot: 'evening', hour: 18, label: '오후 6시' },
        ];
        const missing = schedule.filter(report => report.hour <= hour && !savedSlots.has(report.slot));
        if (missing.length) status.textContent += ` · 오늘 ${missing.map(report => report.label).join('·')} 보고는 아직 저장되지 않았습니다.`;
      }
      drawHistory(); drawDetail();
    } catch (error) {
      if (!alive() || request !== pending) return;
      status.textContent = `최신 조회에 실패했습니다.${data.fetchedAt ? ` 마지막 성공 조회 ${dateTime(data.fetchedAt)} · 표시된 기록은 이전 조회 내용입니다.` : ' 저장된 보고가 있는지 확인하지 못했습니다.'}`;
      const failure = message(errorText(error), true);
      failure.append(button('다시 불러오기', () => load(search)));
      failure.classList.add('strategy-load-error');
      detail.prepend(failure);
    } finally {
      loading = false; syncBusy();
    }
  }
  monthInput.addEventListener('change', () => {
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(monthInput.value)) return;
    searchInput.value = '';
    void load('');
  });
  const purge = () => { ++generation; pending++; drafts.clear(); controllers.forEach(controller => controller.abort()); page.replaceChildren(); };
  for (const id of ['logout-button', 'desktop-logout-button']) document.getElementById(id)?.addEventListener('click', purge, { once: true });
  drawHistory();
  // The mounted view owns its request and discards results after navigation.
  void load();
}
