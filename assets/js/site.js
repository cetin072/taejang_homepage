(function () {
  'use strict';

  // Pages without editable content need neither the script nor its API call.
  function loadHomepageLiveOverrides() {
    if (!document.querySelector('[data-erp-slot]')) return;
    if (document.querySelector('script[src$="homepage-live-overrides.js"]')) return;
    const script = document.createElement('script');
    script.src = 'assets/js/homepage-live-overrides.js';
    script.async = true;
    script.dataset.homepageLiveOverrides = '1';
    document.head.append(script);
  }

  loadHomepageLiveOverrides();

  document.querySelectorAll('[data-faq-button]').forEach(button => {
    button.addEventListener('click', function () {
      const item = button.closest('.faq-item');
      const wasOpen = item.classList.contains('open');
      document.querySelectorAll('.faq-item').forEach(candidate => {
        candidate.classList.remove('open');
        const question = candidate.querySelector('[data-faq-button]');
        if (question) question.setAttribute('aria-expanded', 'false');
      });
      if (!wasOpen) {
        item.classList.add('open');
        button.setAttribute('aria-expanded', 'true');
      }
    });
  });

  const year = document.querySelector('[data-current-year]');
  if (year) year.textContent = new Date().getFullYear();

}());
