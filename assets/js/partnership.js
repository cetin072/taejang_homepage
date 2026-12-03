(function () {
  'use strict';

  const layout = document.querySelector('[data-partnership-inquiry]');
  const form = layout?.querySelector('form');
  if (!form) return;
  document.body.classList.add('partnership-enhanced');

  const radios = Array.from(form.elements.namedItem('inquiry-type'));
  const name = form.elements.namedItem('name');
  const email = form.elements.namedItem('email');
  const message = form.elements.namedItem('message');
  const consent = form.elements.namedItem('privacy-consent');
  const summary = layout.querySelector('.inquiry-summary');
  const detailsTitle = layout.querySelector('[data-topic-title]');
  const detailsText = layout.querySelector('[data-topic-description]');
  const detailsLink = layout.querySelector('[data-topic-link]');
  const progress = layout.querySelector('[data-inquiry-progress]');
  const steps = Array.from(layout.querySelectorAll('[data-step-status]'));
  const submit = form.querySelector('[data-inquiry-submit]');
  const status = form.querySelector('.inquiry-submit-status');
  const preview = form.hasAttribute('data-inquiry-preview');
  let sending = false;

  const selected = () => radios.find(radio => radio.checked);
  const fields = [
    { inputs: radios, error: 'inquiry-type-error', check: () => selected() ? '' : '문의 유형을 선택해 주세요.' },
    { inputs: [name], error: 'inquiry-name-error', check: () => name.value.trim() ? '' : '이름을 입력해 주세요.' },
    { inputs: [email], error: 'inquiry-email-error', check: () => {
      if (!email.value.trim()) return '이메일을 입력해 주세요.';
      return email.validity.typeMismatch ? '이메일 주소 형식을 확인해 주세요.' : '';
    } },
    { inputs: [message], error: 'inquiry-message-error', check: () => message.value.trim() ? '' : '문의 내용을 입력해 주세요.' },
    { inputs: [consent], error: 'inquiry-consent-error', check: () => consent.checked ? '' : '개인정보 수집·이용에 동의해 주세요.' }
  ];

  function mark(field, error = field.check()) {
    const note = document.getElementById(field.error);
    note.textContent = error;
    note.hidden = !error;
    for (const input of field.inputs) {
      if (error) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  }

  function syncSummary() {
    const radio = selected();
    const choice = radio?.closest('.inquiry-option');
    detailsTitle.textContent = choice?.querySelector('strong').textContent || '문의 유형을 선택해 주세요';
    detailsText.textContent = choice?.querySelector('small').textContent || '';
    detailsLink.hidden = detailsText.hidden = !radio;
    if (radio) detailsLink.setAttribute('href', radio.dataset.detail);
    else detailsLink.removeAttribute('href');
    message.placeholder = radio?.dataset.example || '예상 일정이나 필요한 업무';
    const checks = fields.map(field => !field.check());
    const completed = [checks[0], checks[1] && checks[2], checks[3] && checks[4]];
    steps.forEach((step, index) => {
      step.textContent = completed[index] ? '완료' : '입력 필요';
      step.classList.toggle('is-complete', completed[index]);
    });
    progress.textContent = completed.filter(Boolean).length + '/3 완료';
  }

  function report(text) {
    status.hidden = false;
    status.textContent = text;
  }

  function showReceipt(data) {
    const receipt = layout.querySelector('.inquiry-receipt');
    const rows = receipt.querySelector('[data-inquiry-receipt]');
    for (const [label, value] of [
      ['문의 유형', detailsTitle.textContent], ['이름', data.get('name')],
      ['회사·기관명', data.get('organization')], ['이메일', data.get('email')],
      ['연락처', data.get('phone')], ['문의 내용', data.get('message')]
    ]) {
      if (!value) continue;
      const title = document.createElement('dt');
      const description = document.createElement('dd');
      title.textContent = label;
      description.textContent = value;
      rows.append(title, description);
    }
    form.reset();
    form.hidden = true;
    summary.hidden = true;
    receipt.hidden = false;
    receipt.querySelector('h3').focus();
  }

  form.noValidate = true;
  submit.disabled = false;
  form.addEventListener('focusout', event => {
    const field = fields.find(item => item.inputs.includes(event.target));
    if (field && !field.inputs.includes(event.relatedTarget)) mark(field);
  });
  function onEdit(event) {
    if (!sending) status.hidden = true;
    const field = fields.find(item => item.inputs.includes(event.target));
    if (field && event.target.hasAttribute('aria-invalid') && !field.check()) mark(field, '');
    syncSummary();
  }
  form.addEventListener('input', onEdit);
  form.addEventListener('change', onEdit);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (sending) return;
    status.hidden = true;
    const errors = fields.map(field => field.check());
    fields.forEach((field, index) => mark(field, errors[index]));
    const first = errors.findIndex(Boolean);
    if (first !== -1) {
      fields[first].inputs[0].focus();
      return;
    }
    if (preview || /^(?:deploy-preview-|branch-deploy-)/.test(location.hostname)) {
      report('미리보기에서 입력 항목을 확인했습니다. 실제 문의는 전송되지 않았습니다.');
      return;
    }
    const data = new FormData(form);
    sending = true;
    submit.disabled = true;
    report('문의를 보내는 중입니다.');
    try {
      const response = await fetch('/', { method: 'POST', body: new URLSearchParams(data) });
      if (!response.ok) throw new Error('Inquiry submission failed');
      showReceipt(data);
    } catch {
      report('문의를 보내지 못했습니다. 입력 내용을 확인한 뒤 다시 시도해 주세요.');
    } finally {
      sending = false;
      submit.disabled = false;
    }
  });

  for (const link of document.querySelectorAll('[data-inquiry-type]')) {
    link.addEventListener('click', () => {
      const radio = radios.find(item => item.value === link.dataset.inquiryType);
      if (!radio) return;
      radio.checked = true;
      if (radio.hasAttribute('aria-invalid')) mark(fields[0], '');
      syncSummary();
    });
  }
  if (!selected() && new URLSearchParams(location.search).get('inquiry') === 'visit') {
    const visit = radios.find(radio => radio.value === '일반 문의');
    if (visit) visit.checked = true;
  }

  const desktop = matchMedia('(min-width: 1024px)');
  function fitSummary() { summary.open = desktop.matches; }
  desktop.addEventListener('change', fitSummary);
  fitSummary();
  window.addEventListener('pageshow', syncSummary);
  syncSummary();
}());
