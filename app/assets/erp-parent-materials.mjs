const templates = [
  ['contact', '공동출자 제안서'], ['material', '참여 안내서'], ['review', '예상 부담금표'],
  ['verbal', '협의 내용 확인서'], ['contract', '계약서 초안'], ['payment', '입금 안내문'], ['register', '참여 명부']
];
const values = [
  ['year', '연도', 2000, 2100], ['people', '인정인원(명)', 0, 99999],
  ['share', '지분(%)', 0, 100, 0.01], ['fee', '월용역비(만원)', 0, 9999999]
];
const directions = { sent:'보낸 자료', received:'받은 자료', prepared:'준비한 자료 · 발송 미확인' };

function safeLink(value) {
  if (!/^https:\/\//i.test(value)) return '';
  try {
    const url = new URL(value);
    return url.username || url.password ? '' : url.href;
  } catch { return ''; }
}

function figures(draft) {
  const format = key => Number.isFinite(draft[key]) ? draft[key].toLocaleString('ko-KR') : '—';
  return `${draft.year ?? '—'}년 · 인정인원 ${format('people')}명 · 지분 ${format('share')}% · 월 용역비 ${format('fee')}만원`;
}

export async function mountMaterials(container, company, context) {
  const { rpc, canWrite, today, errorText, el, button } = context;
  const id = company.id;
  if (!document.querySelector('link[data-parent-materials]')) {
    document.head.append(el('link', { rel:'stylesheet', href:new URL('./erp-parent-materials.css', import.meta.url).href, 'data-parent-materials':true }));
  }
  const root = el('section', { class:'pmt', text:'자료를 불러오는 중…' });
  container.replaceChildren(root);
  const current = () => root.parentNode === container;
  const reload = () => mountMaterials(container, company, context);
  const field = (label, input) => el('label', { class:'ppl-field' }, label, input);
  const grid = (...children) => el('div', { class:'pmt-grid' }, ...children);
  const actions = (...children) => el('div', { class:'ppl-actions' }, ...children);
  const link = (text, href) => el('a', { text, href, target:'_blank', rel:'noopener noreferrer' });
  const notice = el('div', { role:'status' });
  const recommended = (templates.find(([key]) => company.stages?.[key]?.state !== 'confirmed') || templates.at(-1))[1];
  let revision, editor, busy = false;
  try {
    render(await rpc('erp_sales_parent_materials', { p_id:id }));
  } catch (error) {
    if (current()) root.replaceChildren(/ERP_FORBIDDEN/.test(error?.message) ? errorText(error) : '자료를 불러오지 못했습니다.', button('다시 조회', reload));
  }

  async function save(draft, record, status) {
    if (!canWrite || busy || !current() || !root.isConnected) return;
    const otherEdits = [...editor.querySelectorAll('.pmt-meta')].some(fields =>
      fields.closest('form') !== status.closest('form') && fields.dataset.edited);
    if (otherEdits && !window.confirm('저장하면 다른 자료의 미등록 입력이 사라집니다. 계속할까요?')) return;
    busy = editor.disabled = true;
    status.textContent = '저장 중…';
    try {
      const result = await rpc('erp_sales_parent_save_materials', {
        p_id:id, p_revision:revision, p_draft:draft, p_document:record
      });
      if (!current()) return;
      render(result);
      notice.textContent = record ? `${directions[record.direction]} 저장 완료` : '초안을 저장했습니다.';
    } catch (error) {
      if (!current()) return;
      // A lost response may also mean the server committed. Require a fresh read before retrying.
      const message = /ERP_REVISION_CONFLICT/.test(error?.message) ? '다른 화면에서 자료를 수정했습니다.'
        : /ERP_FORBIDDEN/.test(error?.message) ? errorText(error) : '저장 결과를 확인할 수 없습니다.';
      status.replaceChildren(message, ' 입력을 복사한 뒤 최신 자료를 확인해 주세요. ',
        button('최신 자료 다시 조회', reload));
      editor.after(status);
      return;
    } finally {
      busy = false;
    }
  }

  function render(state) {
    if (!current()) return;
    if (!Number.isSafeInteger(state?.revision) || !Array.isArray(state.documents) || !state.draft) throw new Error('Invalid materials');
    revision = state.revision;
    const { draft, documents } = state;
    const template = el('select', { name:'template', 'aria-label':'원본 양식' },
      ...templates.map(([, name]) => el('option', { value:name, text:(name === recommended ? '추천 · ' : '') + name })));
    if (draft.template && !templates.some(([, name]) => name === draft.template)) {
      template.append(el('option', { value:draft.template, text:draft.template }));
    }
    template.value = draft.template || recommended;
    const inputs = values.map(([name, label, min, max, step = 1]) =>
      el('input', { type:'number', name, min, max, step, value:draft[name] ?? '', required:true }));
    const read = () => Object.fromEntries([['template', template.value],
      ...inputs.map(input => [input.name, input.value === '' ? null : input.valueAsNumber])]);
    const review = el('div', { class:'pmt-review' });
    const draftForm = el('form', { onsubmit:event => {
      event.preventDefault();
      review.replaceChildren(outgoing(read(), documents));
    } }, template, grid(...inputs.map((input, i) => field(values[i][1], input))),
    actions(button('문서 미리보기', undefined, { type:'submit', kind:'button' }),
      canWrite && button('초안 저장', () => {
        if (validPartial()) save(read(), null, notice);
      })));
    function validPartial() {
      return inputs.every(input => input.validity.valueMissing && !input.validity.badInput || input.reportValidity());
    }
    const invalidate = () => {
      review.replaceChildren();
      notice.textContent = '';
    };
    draftForm.addEventListener('input', invalidate);
    draftForm.addEventListener('change', invalidate);
    editor = el('fieldset', {}, el('legend', { text:'문서 준비' }),
      el('small', { text:canWrite ? '회사별 초안 · 이동 전 저장하세요.' : '읽기 전용 · 저장된 초안과 자료만 조회할 수 있습니다.' }),
      draftForm, review);
    if (!canWrite) {
      for (const input of [template, ...inputs]) input.disabled = true;
      draftForm.querySelector('button').disabled = inputs.some(input => !input.value);
    } else {
      const received = metadata();
      editor.append(el('details', {}, el('summary', { text:'받은 자료 등록' }),
        el('form', { onsubmit:event => {
          event.preventDefault();
          if (validPartial()) received.submit('received', read());
        } }, received.fields, button('받은 자료 저장', undefined, { type:'submit' }), received.status)));
    }
    root.replaceChildren(editor, notice);
    for (const [direction, label] of Object.entries(directions)) {
      const rows = documents.filter(item => item.direction === direction).sort((a,b) => b.date.localeCompare(a.date));
      root.append(el('h4', { text:label }), ...rows.map(item => {
        const href = safeLink(item.url);
        return el('details', {}, el('summary', { text:`${item.name} · ${item.version} · ${item.date}` }),
          direction !== 'received' && item.draft?.template && el('p', { text:figures(item.draft) }),
          item.notes && el('p', { text:item.notes }), href && link('자료 열기 ↗', href));
      }));
      if (!rows.length) root.append(el('small', { text:'등록된 자료가 없습니다.' }));
    }
  }

  function metadata(title = '', initialVersion = '') {
    const name = el('input', { name:'name', required:true, maxlength:200, value:title, readonly:Boolean(title) });
    const version = el('input', { name:'version', required:true, maxlength:60, value:initialVersion, placeholder:'예: v1' });
    const date = el('input', { name:'date', type:'date', required:true, value:today, max:today });
    const url = el('input', { name:'url', type:'url', maxlength:2048, placeholder:'https://' });
    const notes = el('textarea', { name:'notes', rows:2, maxlength:2000 });
    const status = el('div', { role:'status' });
    const fields = el('div', { class:'pmt-meta' }, field('자료명', name), grid(field('버전', version), field('자료 일자', date)),
      field('자료 링크(선택 · HTTPS)', url), field('메모(선택)', notes));
    fields.addEventListener('input', () => { fields.dataset.edited = 'true'; });
    function submit(direction, draft) {
      if (!name.value.trim() || !version.value.trim()) {
        status.textContent = '자료명과 버전을 입력해 주세요.';
        return;
      }
      if (url.value && !safeLink(url.value)) {
        status.textContent = '사용자 정보가 없는 HTTPS 링크를 입력해 주세요.';
        return;
      }
      return save(draft, { id:crypto.randomUUID(), direction, name:name.value.trim(), version:version.value.trim(),
        date:date.value, url:url.value.trim(), notes:notes.value.trim(), draft:direction === 'received' ? {} : draft }, status);
    }
    return { fields, status, submit, version };
  }

  function outgoing(draft, documents) {
    const last = documents.reduce((n, item) => item.name === draft.template && item.direction !== 'received'
      ? Math.max(n, Number(/^v(\d+)$/i.exec(item.version)?.[1] || 0)) : n, 0);
    const meta = metadata(draft.template, 'v' + (last + 1));
    const heading = el('h3');
    const sheet = el('article', { class:'pmt-sheet' }, el('small', { text:'검토용 초안' }), heading,
      el('p', { text:company.name + ' 귀중' }), el('p', { text:figures(draft) }));
    let filename;
    const print = button('인쇄 / PDF 저장', () => {
      if (!meta.version.value.trim()) return meta.version.focus();
      const popup = window.open('', '_blank');
      if (!popup) {
        meta.status.textContent = '팝업을 허용한 뒤 다시 시도해 주세요.';
        return;
      }
      popup.opener = null;
      popup.document.title = filename.slice(0, -4);
      popup.document.body.append(sheet.cloneNode(true));
      popup.focus();
      popup.print();
    });
    const form = el('form', { onsubmit:event => event.preventDefault() }, sheet, actions(print));
    const checklist = el('div', { class:'pmt-checks' });
    const sent = button('실제 발송 확인 · 보낸 자료 저장', () => {
      if (form.reportValidity() && checked()) meta.submit('sent', draft);
    }, { kind:'button', disabled:true });
    const checked = () => checklist.querySelectorAll('input:checked').length === 5;
    function reset() {
      const version = meta.version.value.trim();
      heading.textContent = draft.template + ' ' + version;
      filename = [company.name, draft.template, version].join('_').replace(/[\\/:*?"<>|]/g, '-') + '.pdf';
      sent.disabled = true;
      checklist.replaceChildren(...[`수신자 · ${company.name} 담당자`, '버전 · ' + heading.textContent, '수치 · ' + figures(draft),
        '첨부 · ' + filename, '보낸메일함에서 실제 발송을 확인했습니다.'].map(text =>
        el('label', {}, el('input', { type:'checkbox', onchange:() => { sent.disabled = !checked(); } }), text)));
    }
    reset();
    meta.fields.addEventListener('input', reset);
    meta.fields.addEventListener('change', reset);
    if (canWrite) form.append(meta.fields, button('준비본 저장 · 미발송', () => {
      if (form.reportValidity()) meta.submit('prepared', draft);
    }), link('네이버메일 작성 열기 ↗', 'https://mail.naver.com/v2/new'),
    el('small', { text:'자동 발송되지 않습니다. 네이버메일에서 직접 첨부하고 발송한 뒤 대조하세요.' }), checklist, sent);
    form.append(meta.status);
    return form;
  }
}
