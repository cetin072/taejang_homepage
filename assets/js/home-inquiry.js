(function () {
  'use strict';
  const dialog = document.querySelector('#home-inquiry-dialog');
  const triggers = [...document.querySelectorAll('[data-home-inquiry-open]')];
  if (!dialog || typeof dialog.showModal !== 'function') return;
  const contactHash = dialog.dataset.inquiryHash || '#contact';
  if (dialog.dataset.inquiryHash) dialog.removeAttribute('open');
  const closeButton = dialog.querySelector('[data-home-inquiry-close]');
  const topic = dialog.querySelector('select[name="inquiry-topic"]');
  const topicOnly = [...dialog.querySelectorAll('[data-inquiry-only-for]')];
  const organization = dialog.querySelector('[name="organization"]');
  const organizationStatus = dialog.querySelector('[data-organization-status]');
  function syncTopic() {
    if (organizationStatus) {
      organization.required = topic.value === '기업 맞춤 민화';
      organizationStatus.textContent = organization.required ? '(필수)' : '(선택)';
    }
    for (const field of topicOnly) {
      field.hidden = !field.dataset.inquiryOnlyFor.split('|').includes(topic?.value);
      const control = field.matches('fieldset') ? field : field.querySelector('select');
      if (control) control.disabled = field.hidden;
    }
  }
  // Keep Netlify's reply-to field populated for email replies. The visible
  // contact field also carries the full reply address when JavaScript is off.
  const replyEmail = dialog.querySelector('[data-minhwa-reply-email]');
  if (replyEmail) {
    const form = replyEmail.form;
    const reply = form.elements.namedItem('contact');
    function syncEmail() {
      replyEmail.value = reply.value.includes('@') ? reply.value.trim() : '';
    }
    reply.addEventListener('input', syncEmail);
    form.addEventListener('submit', syncEmail);
    syncEmail();
  }
  const artwork = dialog.querySelector('[name="artwork"]');
  const params = new URLSearchParams(location.search);
  if (contactHash === '#mh-contact' && topic) {
    const requested = params.get('topic');
    const options = [...topic.options].map(option => option.value);
    if (options.includes(requested)) topic.value = requested;
    else if (['임직원 클래스·기관 출강', '임직원 함께 그리기·출강'].includes(requested)) {
      topic.value = options.includes('임직원 함께 그리기·출강') ? '임직원 함께 그리기·출강' : '기관·단체 출강';
    }
  }
  if (artwork && topic) {
    dialog.querySelector('[name="exhibition-source"]').value = (params.get('from') || '').slice(0, 120);
    const incoming = params.get('work');
    if (incoming) {
      const slot = document.getElementById(incoming);
      artwork.value = (slot?.matches('.mh-artwork') ? slot.querySelector('h3').textContent : incoming).slice(0, 120);
      topic.value = '원화 구매';
    }
  }
  topic?.addEventListener('change', syncTopic);
  syncTopic();
  let opener;
  let previousOverflow = '';
  let startedOnBackdrop = false;

  function open(trigger) {
    if (dialog.open) return true;
    try { dialog.showModal(); } catch { return false; }
    if (trigger?.dataset.inquiryTopic && topic) {
      const wanted = trigger.id === 'participate-inquiry'
        ? document.querySelector('input[name="participation"]:checked')?.value
        : trigger.dataset.inquiryTopic;
      if ([...topic.options].some(option => option.value === wanted)) topic.value = wanted;
    }
    if (artwork && trigger?.dataset.inquiryWork) artwork.value = trigger.dataset.inquiryWork;
    syncTopic();
    opener = document.getElementById(trigger?.dataset.returnFocus) || trigger;
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButton.focus({ preventScroll: true });
    return true;
  }

  triggers.forEach(trigger => trigger.addEventListener('click', event => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (open(trigger)) event.preventDefault();
  }));
  function restorePage() {
    document.body.style.overflow = previousOverflow;
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  }
  function close() {
    if (!dialog.open) return;
    dialog.close();
    restorePage();
  }
  closeButton.addEventListener('click', close);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('close', () => { if (!dialog.open) restorePage(); });
  // Keep keyboard focus within the visible controls; native dialog handles Escape.
  // Closing never resets the form.
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const controls = [...dialog.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')]
      .filter(el => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  });
  function outside(event) {
    const rect = dialog.getBoundingClientRect();
    return event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom);
  }
  dialog.addEventListener('pointerdown', event => { startedOnBackdrop = outside(event); });
  dialog.addEventListener('click', event => {
    if (startedOnBackdrop && outside(event)) close();
    startedOnBackdrop = false;
  });
  function openFromContactHash() {
    if (window.location.hash === contactHash && triggers[0]) {
      open(document.querySelector(contactHash + ' .home-inquiry-trigger') || triggers[0]);
    }
  }
  window.addEventListener('hashchange', openFromContactHash);
  openFromContactHash();
}());
