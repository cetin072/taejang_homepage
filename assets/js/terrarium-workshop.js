(function () {
  'use strict';

  const dialog = document.querySelector('.tw-work-dialog');
  if (dialog && typeof dialog.showModal === 'function') {
    const content = dialog.querySelector('.tw-work-content');
    const close = dialog.querySelector('.tw-close');
    let opener;
    let lastOverflow;

    document.querySelectorAll('.tw-product > summary').forEach(summary => {
      summary.addEventListener('click', event => {
        if (event.defaultPrevented || event.button !== 0) return;
        const detail = summary.parentElement.querySelector('.tw-product-detail');
        dialog.showModal();
        event.preventDefault();
        content.replaceChildren(detail.cloneNode(true));
        content.querySelector('h2').id = 'tw-dialog-title';
        opener = summary;
        lastOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        dialog.scrollTop = 0;
        close.focus({ preventScroll: true });
      });
    });
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      content.replaceChildren();
      document.body.style.overflow = lastOverflow;
      opener?.focus({ preventScroll: true });
    });
  }

  const form = document.querySelector('.terrarium-workshop .product-inquiry-form');
  if (!form) return;
  const topic = form.elements['inquiry-topic'];
  const organization = form.elements.organization;
  function syncOrganization() {
    const needed = topic.value === '기업·단체 주문';
    organization.closest('label').hidden = !needed;
    organization.disabled = !needed;
    organization.required = needed;
  }
  topic.addEventListener('change', syncOrganization);
  document.querySelectorAll('[data-home-inquiry-open]').forEach(link => {
    link.addEventListener('click', syncOrganization);
  });
  syncOrganization();

  form.addEventListener('submit', event => {
    if (form.hasAttribute('data-terrarium-preview')) {
      event.preventDefault();
      return;
    }
    const reply = form.elements.contact.value.trim();
    form.elements.email.value = reply.includes('@') ? reply : '';
  });
}());
