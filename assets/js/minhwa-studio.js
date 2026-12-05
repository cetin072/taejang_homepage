(() => {
  const viewer = document.getElementById('mh-work-dialog');
  if (!viewer || typeof viewer.showModal !== 'function') return;
  const detail = viewer.querySelector('.work-detail');
  const inquire = viewer.querySelector('[data-home-inquiry-open]');
  for (const card of document.querySelectorAll('.mh-artwork')) {
    const summary = card.querySelector('summary');
    summary.setAttribute('aria-haspopup', 'dialog');
    summary.addEventListener('click', event => {
      const original = summary.querySelector('img').cloneNode();
      original.loading = 'eager';
      const title = document.createElement('h2');
      title.id = 'work-dialog-title';
      title.textContent = summary.querySelector('.art-title').textContent;
      detail.replaceChildren(original, title, card.querySelector('.art-meta').cloneNode(true));
      inquire.dataset.inquiryWork = title.textContent;
      inquire.dataset.returnFocus = summary.id;
      viewer.showModal();
      event.preventDefault();
    });
  }
  viewer.querySelector('button').addEventListener('click', () => viewer.close());
  inquire.addEventListener('click', () => viewer.close());
  viewer.addEventListener('click', event => {
    if (event.target === viewer) {
      const rect = viewer.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) viewer.close();
    }
  });
})();
