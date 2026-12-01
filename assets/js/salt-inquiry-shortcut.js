// Show the mobile shortcut only between the first inquiry link and the form.
(() => {
  const firstLink = document.querySelector('.salt-actions .salt-button');
  const formSection = document.getElementById('salt-contact');
  const shortcut = document.querySelector('.salt-sticky');
  if (!firstLink || !formSection || !shortcut) return;

  function updateShortcut() {
    shortcut.hidden = firstLink.getBoundingClientRect().bottom > 0
      || formSection.getBoundingClientRect().top <= window.innerHeight;
  }
  // Anchor jumps, history restoration and viewport changes can skip intersections.
  window.addEventListener('scroll', updateShortcut, { passive: true });
  window.addEventListener('resize', updateShortcut);
  window.addEventListener('pageshow', updateShortcut);
  updateShortcut();
})();
