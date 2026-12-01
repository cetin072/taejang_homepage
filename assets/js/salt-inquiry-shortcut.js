// Show the mobile shortcut only between the first inquiry link and the form.
(() => {
  const firstLink = document.querySelector('.salt-actions .salt-button');
  const formSection = document.getElementById('salt-contact');
  const shortcut = document.querySelector('.salt-sticky');
  if (!firstLink || !formSection || !shortcut || !window.IntersectionObserver) return;

  function updateShortcut() {
    shortcut.hidden = firstLink.getBoundingClientRect().bottom > 0
      || formSection.getBoundingClientRect().top < window.innerHeight;
  }
  const observer = new IntersectionObserver(updateShortcut);
  observer.observe(firstLink);
  observer.observe(formSection);
  updateShortcut();
})();
