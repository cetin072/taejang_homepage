const templates = [
  ['contact', '공동출자 제안서'], ['material', '참여 안내서'], ['review', '예상 부담금표'],
  ['verbal', '협의 내용 확인서'], ['contract', '계약서 초안'], ['payment', '입금 안내문'], ['register', '참여 명부']
];
const values = [
  ['year', '연도', 2000, 2100], ['people', '인정인원(명)', 0, 99999],
  ['share', '지분(%)', 0, 100, 0.01], ['fee', '월용역비(만원)', 0, 9999999, 0.01]
];
const directions = { sent:'보낸 자료', received:'받은 자료', prepared:'준비한 자료 · 발송 미확인' };

function nextVersion(documents, title, received) {
  const last = documents.reduce((n, item) => item.name === title && (item.direction === 'received') === received
    ? Math.max(n, Number(/^v(\d+)$/i.exec(item.version)?.[1] || 0)) : n, 0);
  return 'v' + (last + 1);
}

async function confirmedShare(rpc, companyId, year) {
  const months = await rpc('monthly_client_documents_list', {});
  const latest = months.find(row => row.year === year && row.status === 'confirmed');
  if (!latest) return;
  const record = await rpc('monthly_client_documents_get_month', { p_year:year, p_month:latest.month });
  if (record?.year !== year || record.month !== latest.month || record.status !== 'confirmed') return;
  const row = record.payload.companies.find(item => item.id === companyId && item.enabled === true);
  // Monthly shares allow more precision than the proposal. Never round a confirmed value.
  if (Number.isFinite(row?.share) && row.share >= 0 && row.share <= 100 && Number(row.share.toFixed(2)) === row.share)
    return { share:row.share, month:latest.month };
}

function safeLink(value) {
  if (!/^https:\/\//i.test(value)) return '';
  try {
    const url = new URL(value);
    return url.username || url.password ? '' : url.href;
  } catch { return ''; }
}

function figures(draft) {
  const format = key => Number.isFinite(draft[key]) ? draft[key].toLocaleString('ko-KR',
    key === 'fee' ? { minimumFractionDigits:2, maximumFractionDigits:2 } : undefined) : '—';
  return `${draft.year ?? '—'}년 · 인정인원 ${format('people')}명 · 지분 ${format('share')}% · 월 용역비 ${format('fee')}만원`;
}

export async function mountMaterials(container, company, context) {
  const { rpc, canWrite, today, errorText, el, button, materialDrafts = new Map() } = context;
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
  // 확인된 가장 앞선 단계의 다음 문서를 권한다. 건너뛴 이전 단계의 자료로 되돌아가지 않는다.
  const reached = templates.findLastIndex(([key]) => company.stages?.[key]?.state === 'confirmed');
  const recommended = templates[Math.min(reached + 1, templates.length - 1)][1];
  let revision, savedDraft, editor, busy = false;
  let pending, remember, conflict;
  const observer = new MutationObserver(records => {
    if (!current()) return observer.disconnect();
    if (records.some(record => record.type === 'attributes' && record.oldValue === null)) {
      root.querySelector('.pmt-review')?.replaceChildren();
    }
  });
  observer.observe(container, { attributeOldValue:true, attributeFilter:['hidden'], childList:true });
  try {
    render(await rpc('erp_sales_parent_materials', { p_id:id }));
  } catch (error) {
    if (current()) root.replaceChildren(/ERP_FORBIDDEN/.test(error?.message) ? errorText(error) : '자료를 불러오지 못했습니다.', button('다시 조회', reload));
  }

  async function save(draft, record, status) {
    if (!canWrite || conflict || busy || !current() || !root.isConnected) return;
    const savingKey = record?.direction === 'received' ? 'received' :
      record && JSON.stringify([draft.year, draft.template]);
    if ([...pending.keys()].some(key => key !== savingKey) &&
      !window.confirm('저장하면 다른 자료의 미등록 입력이 사라집니다. 계속할까요?')) return;
    const submitted = materialDrafts.get(id);
    busy = editor.disabled = true;
    status.textContent = '저장 중…';
    try {
      const result = await rpc('erp_sales_parent_save_materials', {
        p_id:id, p_revision:revision, p_draft:draft, p_document:record
      });
      if (submitted && materialDrafts.get(id) === submitted) {
        const remaining = new Map([...submitted.editsByYear].filter(([year, edits]) =>
          year !== submitted.values.year && edits.size));
        // Saving replaces the single server draft. Keep its original defaults alongside
        // edits so an older history entry cannot fill in different figures on return.
        const previousYear = String(savedDraft.year ?? '');
        if (remaining.has(previousYear)) {
          const defaults = values.slice(1).map(([key]) => [key, savedDraft[key] ?? '']);
          remaining.set(previousYear, new Map([...defaults, ...remaining.get(previousYear)]));
        }
        if (remaining.size) {
          materialDrafts.set(id, { ...submitted, revision:result.revision, firstYear:draft.year === null,
            editsByYear:remaining, pending:new Map() });
        } else materialDrafts.delete(id);
      }
      if (!current() || !root.isConnected) return;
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
    const local = canWrite && materialDrafts.get(id);
    conflict = local && local.revision !== revision;
    pending = new Map(local?.pending);
    const { draft, documents } = state;
    savedDraft = draft;
    const history = documents.filter(item => ['sent','prepared'].includes(item.direction) &&
      Number.isInteger(item.draft?.year) && values.slice(1).some(([key]) => Number.isFinite(item.draft[key])))
      .sort((a,b) => b.date.localeCompare(a.date));
    // Saved nulls are intentional. Only an empty workspace inherits a document.
    const saved = Object.hasOwn(draft, 'year');
    const initial = local?.values ?? (saved ? draft : history[0]?.draft || {});
    const template = el('select', { name:'template', 'aria-label':'원본 양식' },
      ...templates.map(([, name]) => el('option', { value:name, text:(name === recommended ? '추천 · ' : '') + name })));
    if (draft.template && !templates.some(([, name]) => name === draft.template)) {
      template.append(el('option', { value:draft.template, text:draft.template }));
    }
    template.value = local?.template || draft.template || recommended;
    const inputs = values.map(([name, label, min, max, step = 1]) =>
      el('input', { type:'number', name, min, max, step, value:initial[name] ?? '', required:true,
        placeholder:name === 'year' ? '예: ' + today.slice(0,4) : undefined }));
    const [year,,share] = inputs;
    const editsByYear = new Map(local?.editsByYear);
    let edited = new Map(editsByYear.get(year.value));
    let activeYear = year.value;
    let firstYear = local?.firstYear ?? !activeYear;
    const source = el('small', { class:'pmt-source' });
    let request = 0;
    async function fillYear() {
      const seq = ++request;
      const selected = year.valueAsNumber;
      if (activeYear !== year.value) {
        if (!firstYear) {
          editsByYear.set(activeYear, edited);
          edited = new Map(editsByYear.get(year.value));
        } else {
          // Figures entered before the first year belong to that year only.
          editsByYear.delete(activeYear);
          if (year.validity.valid) {
            firstYear = false;
            edited = new Map([...(editsByYear.get(year.value) ?? []), ...edited]);
          }
        }
        activeYear = year.value;
      }
      const useDraft = saved && year.value === String(draft.year ?? '');
      const previous = !useDraft && history.find(item => item.draft.year === selected);
      const snapshot = useDraft ? draft : previous?.draft;
      for (const input of inputs.slice(1)) {
        const value = snapshot?.[input.name];
        input.value = edited.get(input.name) ?? (input.name === 'fee' && Number.isFinite(value) && !Number.isInteger(value)
          ? value.toFixed(2) : value ?? '');
      }
      source.textContent = edited.size ? '임시 입력 · ' + (year.value || '연도 미지정') : useDraft ? '저장한 회사 초안' : previous
        ? `수치 기준 · ${directions[previous.direction]} · ${previous.date} ${previous.version}`
        : '확인된 수치만 입력하세요.';
      if (!canWrite || !company.document_company_id || !year.validity.valid || snapshot || edited.has('share')
        || window.TaejangApp?.can?.('monthly_client_documents.manage') === false) return;
      try {
        const result = await confirmedShare(rpc, company.document_company_id, selected);
        if (!result || seq !== request || !current() || !year.isConnected || busy || editor.disabled || edited.has('share')) return;
        share.value = result.share;
        source.textContent = `지분 기준 · ${selected}년 ${result.month}월 확정 서류`;
      } catch { /* Monthly documents require a separate permission. */ }
    }
    for (const input of inputs.slice(1)) input.addEventListener('input', () => edited.set(input.name, input.value));
    year.addEventListener('input', fillYear);
    const read = () => Object.fromEntries([['template', template.value],
      ...inputs.map(input => [input.name, input.value === '' ? null : input.valueAsNumber])]);
    const review = el('div', { class:'pmt-review' });
    const draftForm = el('form', { onsubmit:event => {
      event.preventDefault();
      review.replaceChildren(outgoing(read(), documents));
      const heading = review.querySelector('h3');
      heading.focus({ preventScroll:true });
      heading.scrollIntoView({ block:'center' });
    } }, template, grid(...inputs.map((input, i) => field(values[i][1], input))), source,
    actions(button('문서 미리보기', undefined, { type:'submit', kind:'button' }),
      canWrite && button('초안 저장', () => {
        if (validPartial()) save(read(), null, notice);
      })));
    function validPartial() {
      return inputs.every(input => input.validity.valueMissing && !input.validity.badInput || input.reportValidity());
    }
    const discard = button('임시 입력 폐기', () => {
      if (busy || !window.confirm('이 회사의 임시 수치와 미등록 자료 입력을 모두 폐기할까요?')) return;
      materialDrafts.delete(id);
      void reload();
    }, { hidden:!local });
    const otherYears = [...editsByYear].filter(([key, edits]) => key !== year.value && edits.size)
      .map(([key]) => key || '연도 미지정');
    const hint = el('small', { text:otherYears.length ? '다른 연도 임시 입력 · ' + otherYears.join(', ') :
      local ? '임시 입력 복구됨 · 이 화면에서만 유지됩니다.' :
      canWrite ? '저장 전 입력은 이 화면에서만 유지됩니다.' : '읽기 전용 · 저장된 초안과 자료만 조회할 수 있습니다.' });
    remember = () => {
      if (!canWrite || busy || !current() || !root.isConnected || editor.disabled) return;
      editsByYear.set(year.value, new Map(edited));
      materialDrafts.set(id, {
        revision:local?.revision ?? revision, template:template.value, firstYear,
        values:Object.fromEntries(inputs.map(input => [input.name, input.value])),
        editsByYear:new Map(editsByYear), pending:new Map(pending)
      });
      discard.hidden = false;
      hint.textContent = '임시 보관 중 · 이 화면에서만 유지됩니다.';
    };
    const invalidate = () => {
      remember();
      review.replaceChildren();
      notice.textContent = '';
    };
    draftForm.addEventListener('input', invalidate);
    draftForm.addEventListener('change', invalidate);
    editor = el('fieldset', { class:'pmt-editor', tabindex:'-1' }, el('legend', { text:'문서 준비' }),
      actions(hint, canWrite && discard),
      draftForm, review);
    if (!canWrite) {
      for (const input of [template, ...inputs]) input.disabled = true;
      draftForm.querySelector('button').disabled = inputs.some(input => !input.value);
    } else {
      const title = company.name.slice(0, 190) + ' 회신 자료';
      const received = metadata(title, nextVersion(documents, title, true), false);
      let customVersion = pending.get('received')?.customVersion ?? false;
      received.version.addEventListener('input', () => { customVersion = true; });
      received.name.addEventListener('input', () => {
        if (!customVersion) received.version.value = nextVersion(documents, received.name.value.trim(), true);
      });
      trackMetadata(received, 'received', () => customVersion);
      editor.append(el('details', { open:pending.has('received') }, el('summary', { text:'받은 자료 등록' }),
        el('form', { onsubmit:event => {
          event.preventDefault();
          if (validPartial()) received.submit('received', read());
        } }, received.fields, button('받은 자료 저장', undefined, { type:'submit' }), received.status)));
    }
    const latest = documents.filter(item => item.direction === 'sent').sort((a,b) => b.date.localeCompare(a.date))[0];
    const archive = el('details', { class:'pmt-history' },
      el('summary', { text:(context.onReady ? '자료 이력 · ' : '자료 이력 열기 · ') + documents.length + '건' }));
    root.replaceChildren(el('small', { text:latest ? '최근 발송 · ' + [latest.date, latest.version, latest.name].filter(Boolean).join(' · ') : '최근 발송 없음' }),
      archive, editor, notice);
    if (conflict) {
      editor.before(el('div', { role:'alert', text:'저장된 자료가 변경되어 임시 입력을 저장할 수 없습니다. 필요한 내용을 복사한 뒤 임시 입력을 폐기하세요. 최신 저장 수치 · ' + figures(draft) }));
      for (const control of editor.querySelectorAll('button')) {
        if (control !== discard && control !== draftForm.querySelector('button')) control.disabled = true;
      }
    }
    if (conflict) source.textContent = '변경 전 임시 입력';
    else void fillYear();
    for (const [direction, label] of Object.entries(directions)) {
      const rows = documents.filter(item => item.direction === direction).sort((a,b) => b.date.localeCompare(a.date));
      archive.append(el('h4', { text:label }), ...rows.map(item => {
        const href = safeLink(item.url);
        return el('details', {}, el('summary', { text:`${item.name} · ${item.version} · ${item.date}` }),
          direction !== 'received' && item.draft?.template && el('p', { text:figures(item.draft) }),
          item.notes && el('p', { text:item.notes }), href && link('자료 열기 ↗', href));
      }));
      if (!rows.length) archive.append(el('small', { text:'등록된 자료가 없습니다.' }));
    }
    context.onReady?.();
  }

  function metadata(title, initialVersion, readonly = true) {
    const name = el('input', { name:'name', required:true, maxlength:200, value:title, readonly });
    const version = el('input', { name:'version', required:true, maxlength:60, value:initialVersion, placeholder:'예: v1' });
    const date = el('input', { name:'date', type:'date', required:true, value:today, max:today });
    const url = el('input', { name:'url', type:'url', maxlength:2048, placeholder:'https://' });
    const notes = el('textarea', { name:'notes', rows:2, maxlength:2000 });
    const status = el('div', { role:'status' });
    const fields = el('div', { class:'pmt-meta' }, field('자료명', name), grid(field('버전', version), field('자료 일자', date)),
      field('자료 링크(선택 · HTTPS)', url), field('메모(선택)', notes));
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
    return { fields, status, submit, version, name };
  }

  function trackMetadata(meta, key, customVersion = () => false) {
    const inputs = [...meta.fields.querySelectorAll('[name]')];
    if (pending.has(key)) {
      for (const input of inputs) input.value = pending.get(key)[input.name];
    }
    const capture = () => {
      pending.set(key, { ...Object.fromEntries(inputs.map(input => [input.name, input.value])), customVersion:customVersion() });
      remember();
    };
    meta.fields.addEventListener('input', capture);
    meta.fields.addEventListener('change', capture);
  }

  function outgoing(draft, documents) {
    const meta = metadata(draft.template, nextVersion(documents, draft.template, false));
    trackMetadata(meta, JSON.stringify([draft.year, draft.template]));
    const heading = el('h3', { tabindex:-1 });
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
    const checked = () => Boolean(checklist.querySelector('input:checked'));
    function reset() {
      const version = meta.version.value.trim();
      heading.textContent = draft.template + ' ' + version;
      filename = [company.name, draft.template, version].join('_').replace(/[\\/:*?"<>|]/g, '-') + '.pdf';
      sent.disabled = true;
      checklist.replaceChildren(el('ul', {}, ...[`수신자 · ${company.name} 담당자`, '버전 · ' + heading.textContent, '수치 · ' + figures(draft),
        '첨부 · ' + filename].map(text => el('li', { text }))),
        el('label', {}, el('input', { type:'checkbox', onchange:() => { sent.disabled = !checked(); } }), '위 내용대로 보낸 것을 보낸메일함에서 확인했습니다.'));
    }
    reset();
    meta.fields.addEventListener('input', reset);
    meta.fields.addEventListener('change', reset);
    if (canWrite && !conflict) form.append(meta.fields, button('준비본 저장 · 미발송', () => {
      if (form.reportValidity()) meta.submit('prepared', draft);
    }), link('네이버메일 작성 열기 ↗', 'https://mail.naver.com/v2/new'),
    el('small', { text:'자동 발송되지 않습니다. 네이버메일에서 직접 첨부하고 발송한 뒤 대조하세요.' }), checklist, sent);
    if (conflict) form.append(meta.fields);
    form.append(meta.status);
    return form;
  }
}
