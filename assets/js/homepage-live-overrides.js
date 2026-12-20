(function () {
  'use strict';

  function currentPageName() {
    // Netlify serves both /about and /about.html. Keep the slot's canonical
    // public_path for either URL, instead of treating every clean URL as index.
    const page = window.location.pathname.split('/').filter(Boolean).pop() || 'index.html';
    return page.endsWith('.html') ? page : page + '.html';
  }

  function setText(target, value) {
    if (!target || typeof value !== 'string') return false;
    const parts = value.split(/\r?\n/);
    target.hidden = !value.trim();
    target.replaceChildren();
    parts.forEach((part, index) => {
      if (index) target.append(document.createElement('br'));
      target.append(document.createTextNode(part));
    });
    return true;
  }

  function applyPhoto(target, item) {
    if (!(target instanceof HTMLImageElement) || !item.image_url) return;
    const original = ['sizes', 'srcset', 'alt', 'src'].map(name => [name, target.getAttribute(name)]);
    target.addEventListener('error', () => {
      for (const [name, value] of original) {
        if (value == null) target.removeAttribute(name);
        else target.setAttribute(name, value);
      }
    }, { once: true });
    // A responsive candidate wins over src, even when src has changed.
    target.removeAttribute('srcset');
    target.removeAttribute('sizes');
    target.alt = item.image_alt || target.alt || '태장 홈페이지 사진';
    target.src = item.image_url;
  }

  function applyLegacyLink(item) {
    if (currentPageName() !== 'index.html' || typeof item.link_url !== 'string' || !item.link_label?.trim()) return;
    const target = document.querySelector(`a[data-erp-link="${item.slot_key}"]`);
    if (!target) return;
    const destination = new URL(item.link_url, document.baseURI);
    if (!['https:', 'http:', 'mailto:', 'tel:'].includes(destination.protocol)) return;
    if (destination.origin === window.location.origin || destination.origin === 'https://taejang.co.kr') {
      destination.pathname = destination.pathname.replace(/^\/index\.html$/, '/').replace(/^(\/(?:[a-z0-9-]+|(?:activities|workplace)\/[a-z0-9-]+))\.html$/, '$1');
    }
    target.href = destination.href;
    const arrow = target.querySelector('.page-link-arrow');
    target.replaceChildren(document.createTextNode(item.link_label));
    if (arrow) target.append(' ', arrow);
  }

  function applyItem(item) {
    if (!item?.slot_key || !/^[a-z0-9_.]+$/.test(item.slot_key)) return;
    if (item.registered ? item.public_path !== currentPageName()
      : currentPageName() !== 'index.html' || !item.slot_key.startsWith('home.')) return;
    if (item.slot_kind === 'link') return applyLegacyLink(item);

    // Never fall back to a positional selector that may now describe unrelated content.
    const target = document.querySelector(`[data-erp-slot="${item.slot_key}"]`);
    if (!target || target.dataset.erpPreview !== undefined) return;
    target.dataset.homepageLiveSlot = item.slot_key;
    if (item.slot_kind === 'image') applyPhoto(target, item);
    if (item.slot_kind === 'text' && !(target instanceof HTMLImageElement)) setText(target, item.text_value);
  }

  async function load() {
    try {
      const response = await fetch('/.netlify/functions/public-homepage-overrides', { cache: 'no-store' });
      if (!response.ok) return;
      const payload = await response.json().catch(() => null);
      for (const item of Array.isArray(payload?.items) ? payload.items : []) {
        try { applyItem(item); } catch { /* Preserve other approved edits on a malformed row. */ }
      }
    } catch {
      // Static homepage remains the fallback if Supabase/Netlify live content is unavailable.
    }
  }

  load();
}());
