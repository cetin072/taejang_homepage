(function () {
  'use strict';

  const content = window.TAEJANG_CONTENT;
  const contentHub = window.TAEJANG_CONTENT_HUB;

  function appendText(parent, tagName, text, className) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    element.textContent = text;
    parent.append(element);
    return element;
  }

  function createActivityCard(item, highlighted = false) {
    const view = window.TAEJANG_ARCHIVE_PRESENTATION;
    item = view?.present(item) || item;
    const article = document.createElement('article');
    article.className = 'card recent-activity-card' + (highlighted ? ' featured-story-card' : '');
    const link = document.createElement('a');
    link.className = 'card-link';
    const external = item.type === 'external';

    link.href = external ? item.externalUrl : item.detailUrl;
    if (external) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.setAttribute('aria-label', `${item.externalLabel || '원문 보기'}: ${item.title} (새 탭에서 열림)`);
    }

    const media = contentHub.createMedia(item, 'card-media recent-activity-media');
    link.append(media);

    const body = document.createElement('div');
    body.className = 'card-body recent-activity-body';
    if (highlighted) appendText(body, 'span', '기획·특집', 'featured-story-ribbon');
    const meta = document.createElement('div');
    meta.className = 'content-card-meta';
    appendText(meta, 'span', contentHub.sourceLabel(item), `source-badge source-badge--${item.source || 'homepage'}`);
    appendText(meta, 'span', view?.categoryLabel(item.category) || item.category || '활동', 'tag tag--subtle');
    body.append(meta);

    const date = document.createElement('time');
    date.className = 'card-date';
    date.dateTime = item.publishedAt || '';
    date.textContent = contentHub.formatPublishedDate(item.publishedAt);
    body.append(date);
    appendText(body, 'h3', item.title);
    link.append(body);
    article.append(link);
    return article;
  }

  function preserveFallbackOrHideLegacyShell(container) {
    const section = container.closest('[data-recent-activities]');
    if (!section) return;
    if (container.dataset.staticFallback) {
      section.hidden = false;
      return;
    }
    section.hidden = true;
  }

  function renderRecentActivities() {
    const containers = document.querySelectorAll('[data-home-preview="hub"]');
    if (!containers.length) return;

    // Static HTML is the resilient baseline. Missing runtime modules or data must
    // leave approved fallback cards visible. Older shells without fallback remain
    // hidden so an empty section is not exposed.
    if (!content || !Array.isArray(content.hub) || !contentHub) {
      containers.forEach(preserveFallbackOrHideLegacyShell);
      console.warn('최근 활동 콘텐츠 데이터를 사용할 수 없어 정적 기록을 유지합니다.');
      return;
    }

    try {
      const base = contentHub.orderedItems();
      const feed = window.TAEJANG_ARCHIVE_FEED;
      const items = feed?.status === 'ready' && feed.items.length
        ? contentHub.orderedItems([...base, ...feed.items]) : base;
      containers.forEach((container) => {
        const requestedCount = Number.parseInt(container.dataset.homePreviewCount, 10) || 8;
        const count = Math.min(Math.max(requestedCount, 1), 8);
        const featured = window.TAEJANG_FEATURED_STORIES;
        const visibleItems = featured ? featured.selectHome(items, count) : items.slice(0, count);
        if (!visibleItems.length) {
          preserveFallbackOrHideLegacyShell(container);
          return;
        }
        container.replaceChildren(...visibleItems.map((item, index) => createActivityCard(item, index === 0 && Boolean(featured?.isPinned(item)))));
        const section = container.closest('[data-recent-activities]');
        if (section) section.hidden = false;
      });
    } catch (error) {
      containers.forEach(preserveFallbackOrHideLegacyShell);
      console.warn('최근 활동 최신화에 실패해 정적 기록을 유지합니다.', error);
    }
  }

  document.addEventListener('taejang-live-promotion-ready', () => {
    if (window.TAEJANG_ARCHIVE_FEED?.items?.length) renderRecentActivities();
  });
  renderRecentActivities();
}());