(() => {
  const dialog = document.getElementById('th-viewer');
  if (!dialog?.showModal) return; // Keep the native details fallback.
  const title = dialog.querySelector('h2');
  const image = dialog.querySelector('img');
  const strip = dialog.querySelector('.th-viewer-strip');
  const position = dialog.querySelector('p');
  const [close, previous, next] = dialog.querySelectorAll('button');
  let opener, photos, index;

  function show(i) {
    index = (i + photos.length) % photos.length;
    image.src = photos[index].src;
    image.alt = photos[index].alt;
    position.textContent = (index + 1) + ' / ' + photos.length;
    [...strip.children].forEach((button, n) => button.setAttribute('aria-current', n === index));
    const current = strip.children[index].getBoundingClientRect();
    const row = strip.getBoundingClientRect();
    if (current.left < row.left + 5) strip.scrollLeft += current.left - row.left - 5;
    if (current.right > row.right - 5) strip.scrollLeft += current.right - row.right + 5;
  }

  document.querySelectorAll('.th-work summary').forEach(summary => {
    summary.setAttribute('aria-haspopup', 'dialog');
    summary.setAttribute('aria-controls', dialog.id);
    summary.addEventListener('click', event => {
      event.preventDefault();
      opener = summary;
      title.textContent = summary.querySelector('.th-work-title').textContent;
      const sources = new Map([[summary.querySelector('img').src, title.textContent]]);
      for (const link of summary.parentElement.querySelectorAll('.th-work-photos a')) {
        sources.set(link.href, link.querySelector('img')?.alt || link.getAttribute('aria-label'));
      }
      photos = Array.from(sources, ([src, alt]) => ({ src, alt }));
      strip.replaceChildren(...photos.map(({ src, alt }, i) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-label', (i + 1) + '. ' + alt);
        const thumb = new Image();
        thumb.src = src;
        thumb.alt = '';
        button.append(thumb);
        button.onclick = () => show(i);
        return button;
      }));
      strip.scrollLeft = 0;
      dialog.showModal();
      show(0);
    });
  });
  close.onclick = () => dialog.close();
  previous.onclick = () => show(index - 1);
  next.onclick = () => show(index + 1);
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    show(index + (event.key === 'ArrowRight' ? 1 : -1));
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => opener?.focus({ preventScroll: true }));
})();
