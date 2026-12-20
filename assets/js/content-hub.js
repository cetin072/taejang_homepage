(function () {
  'use strict';

  const presentation = window.TAEJANG_ARCHIVE_PRESENTATION;
  const content = window.TAEJANG_CONTENT;
  const activityItems = Array.isArray(content?.activities) ? content.activities : [];
  const explicitHubItems = Array.isArray(content?.hub) ? content.hub : [];
  const internalActivityItems = activityItems
    .filter((activity) => activity?.hub && activity.status === 'published')
    .map((activity) => ({
      id: `activity-${activity.id}`,
      type: 'internal',
      source: 'homepage',
      category: activity.hub.category || activity.category || '활동 기록',
      title: activity.title,
      summary: activity.summary,
      thumbnail: activity.thumbnail || activity.hero || activity.thumb || '',
      thumbnailAlt: activity.thumbnailAlt || activity.alt?.hero || activity.alt?.thumb || `${activity.title} 대표사진`,
      thumbnailObjectPosition: activity.thumbnailObjectPosition || 'center',
      thumbnailDetail: activity.thumbnailDetail || 'cover',
      publishedAt: typeof activity.date === 'string' ? activity.date.replaceAll('.', '-') : '',
      featured: Boolean(activity.hub.featured),
      status: activity.status,
      detailUrl: `activities/${encodeURIComponent(activity.id)}`,
      series: activity.series || ''
    }));
  let snapshot = [];
  try { snapshot = JSON.parse(document.querySelector('#archive-snapshot')?.textContent || '[]'); } catch { /* Approved JS data remains available. */ }
  const baseItems = [...internalActivityItems, ...explicitHubItems];
  for (const item of snapshot) {
    const index = baseItems.findIndex(candidate => candidate.id === item.id);
    if (index >= 0) baseItems[index] = item;
    else baseItems.push(item);
  }
  const sourceLabels = {
    homepage: '홈페이지',
    'naver-blog': '네이버 블로그',
    instagram: 'INSTAGRAM',
    youtube: '유튜브',
    x: 'X',
    press: '언론보도'
  };
  const desktopBatchSize = 12;
  const mobileBatchSize = 6;

  function isUsableItem(item) {
    if (!item || item.status !== 'published') return false;
    if (item.type === 'external') {
      return typeof item.externalUrl === 'string'
        && /^https?:\/\//.test(item.externalUrl)
        && !/example\.com/i.test(item.externalUrl);
    }
    return typeof item.detailUrl === 'string' && item.detailUrl.trim().length > 0;
  }

  function dateValue(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}(?:-\d{2})?$/.test(value)) return 0;
    return Date.parse(`${value.length === 7 ? `${value}-01` : value}T00:00:00Z`) || 0;
  }

  function formatPublishedDate(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}(?:-\d{2})?$/.test(value)
      ? value.replaceAll('-', '.')
      : '';
  }

  function orderedItems(items = baseItems) {
    const seen = new Set();
    return items
      .map((item, index) => {
        // A running client can still receive the previous deployment's feed or snapshot.
        if (typeof item?.detailUrl === 'string' && /^(?:activities\/[a-z0-9-]+|promotion)\.html(?:\?|$)/.test(item.detailUrl)) {
          item = { ...item, detailUrl: item.detailUrl.replace('.html', '') };
        }
        return { item, index };
      })
      .filter(({ item }) => isUsableItem(item))
      .sort((left, right) => dateValue(right.item.publishedAt) - dateValue(left.item.publishedAt)
        || left.index - right.index)
      .map(({ item }) => item)
      .filter(item => {
        const key = item.type === 'external' ? item.externalUrl : item.detailUrl;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }

  function appendText(parent, tagName, text, className) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    element.textContent = text;
    parent.append(element);
    return element;
  }

  function sourceLabel(item) {
    return presentation?.labels[item?.source] || sourceLabels[item?.source] || item?.source || '홈페이지';
  }

  function createMedia(item, mediaClassName = 'card-media card-media--hub') {
    const media = document.createElement('div');
    media.className = mediaClassName;
    const policy = globalThis.TAEJANG_PUBLIC_MEDIA;
    const image = document.createElement('img');
    image.src = item.thumbnail || policy.DEFAULT_IMAGE;
    image.alt = item.thumbnailAlt || `${item.title} 썸네일`;
    image.loading = 'lazy';
    image.decoding = 'async';
    policy.bind(image, [image.getAttribute('src'), ...(item.thumbnailCandidates || [])]);
    media.append(image);
    return media;
  }

  window.TAEJANG_CONTENT_HUB = {
    orderedItems,
    createMedia,
    sourceLabel,
    formatPublishedDate,
    createCard
  };

  function createCard(item, headingTag) {
    item = presentation?.present(item) || item;
    const article = document.createElement('article');
    article.className = 'card card--hub';
    article.dataset.archiveId = item.id;
    article.dataset.source = item.source;
    article.dataset.category = item.category;

    const link = document.createElement('a');
    link.className = 'card-link';
    if (item.type === 'external') {
      link.href = item.externalUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.setAttribute('aria-label', `${item.externalLabel || '외부 원문 보기'}: ${item.title} (새 탭에서 열림)`);
    } else {
      link.href = item.detailUrl;
      link.setAttribute('aria-label', `${item.title} 자세히 보기`);
    }
    link.append(createMedia(item));

    const body = document.createElement('div');
    body.className = 'card-body';
    const meta = document.createElement('div');
    meta.className = 'content-card-meta';
    appendText(meta, 'span', sourceLabel(item), `source-badge source-badge--${item.source || 'homepage'}`);
    appendText(meta, 'span', presentation.categoryLabel(item.category), 'tag tag--subtle');
    body.append(meta);

    const date = document.createElement('time');
    date.className = 'card-date';
    date.dateTime = item.publishedAt;
    date.textContent = formatPublishedDate(item.publishedAt);
    body.append(date);
    appendText(body, headingTag, item.title);
    if (item.summary) appendText(body, 'p', item.summary);
    link.append(body);
    article.append(link);
    if (item.type === 'external') {
      window.TAEJANG_PUBLIC_SHARE?.mountExternalCard(article, {
        url: item.externalUrl,
        title: item.title,
        status: item.status
      });
    }
    return article;
  }

  function filterValues(items, key) {
    const keys = items.map(item => item[key]).filter(Boolean);
    return ['all', ...(key === 'category' ? presentation.categoryKeys(keys) : new Set(keys))];
  }

  function createFilters(container, values, label, stateKey, onChange) {
    const group = container.closest('.content-filter-group');
    if (values.length <= 2) {
      if (group) group.hidden = true;
      container.replaceChildren();
      return { reset() {} };
    }

    if (group) group.hidden = false;
    container.replaceChildren(...values.map((value, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `filter-btn ${index === 0 ? 'active' : ''}`;
      button.dataset[stateKey] = value;
      button.setAttribute('aria-pressed', String(index === 0));
      button.textContent = value === 'all' ? '전체' : (stateKey === 'source' ? sourceLabel({ source: value }) : presentation.categoryLabel(value));
      button.addEventListener('click', () => {
        container.querySelectorAll('button').forEach((item) => {
          const selected = item === button;
          item.classList.toggle('active', selected);
          item.setAttribute('aria-pressed', String(selected));
        });
        onChange(value);
      });
      return button;
    }));
    container.setAttribute('aria-label', label);
    return {
      reset() {
        container.querySelector(`[data-${stateKey}="all"]`)?.click();
      }
    };
  }

  function createDateControls(list, items, onChange) {
    const years = [...new Set(items.map((item) => item.publishedAt.slice(0, 4)))].sort().reverse();
    const controls = document.createElement('div');
    controls.className = 'archive-controls';

    const yearWrap = document.createElement('div');
    yearWrap.className = 'archive-control';
    const yearLabel = document.createElement('label');
    yearLabel.htmlFor = 'archive-year';
    yearLabel.textContent = '연도';
    const yearSelect = document.createElement('select');
    yearSelect.id = 'archive-year';
    yearSelect.innerHTML = '<option value="all">전체 연도</option>' + years.map((year) => `<option value="${year}">${year}년</option>`).join('');
    yearWrap.append(yearLabel, yearSelect);

    const monthWrap = document.createElement('div');
    monthWrap.className = 'archive-control';
    const monthLabel = document.createElement('label');
    monthLabel.htmlFor = 'archive-month';
    monthLabel.textContent = '월';
    const monthSelect = document.createElement('select');
    monthSelect.id = 'archive-month';
    monthSelect.innerHTML = '<option value="all">전체 월</option>' + Array.from({ length: 12 }, (_, index) => index + 1)
      .map((month) => `<option value="${String(month).padStart(2, '0')}">${month}월</option>`).join('');
    monthWrap.append(monthLabel, monthSelect);

    const resultCount = document.querySelector('[data-archive-count]') || document.createElement('div');
    resultCount.className = 'archive-result-count';
    resultCount.setAttribute('aria-live', 'polite');
    controls.append(yearWrap, monthWrap);
    if (!resultCount.parentNode) controls.append(resultCount);
    const baseline = document.querySelector('[data-archive-date-controls]');
    if (baseline) baseline.replaceWith(controls);
    else list.before(controls);

    function emit() {
      onChange(yearSelect.value, monthSelect.value, resultCount);
    }
    yearSelect.addEventListener('change', emit);
    monthSelect.addEventListener('change', emit);
    return { controls, resultCount, yearSelect, monthSelect };
  }

  function createEmptyState(title, text) {
    const panel = document.createElement('div');
    panel.className = 'listing-empty listing-empty--panel';
    panel.setAttribute('role', 'status');
    appendText(panel, 'strong', title);
    appendText(panel, 'p', text);
    const link = document.createElement('a');
    link.className = 'btn line';
    link.href = 'activities';
    link.textContent = '태장의 활동 보기';
    panel.append(link);
    return panel;
  }

  function createNoResultsState(onReset) {
    const panel = document.createElement('div');
    panel.className = 'listing-empty listing-empty--panel';
    panel.setAttribute('role', 'status');
    appendText(panel, 'strong', '조건에 맞는 기록이 없습니다.');
    appendText(panel, 'p', '검색어 또는 필터를 변경해 보세요.');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn line';
    button.textContent = '조건 초기화';
    button.addEventListener('click', onReset);
    panel.append(button);
    return panel;
  }

  function searchableText(item) {
    return [
      item.title,
      item.summary,
      item.category, presentation.categoryLabel(item.category),
      item.publisher,
      sourceLabel(item),
      item.externalLabel
    ]
      .filter((value) => typeof value === 'string')
      .map(value => presentation?.text(value) || value)
      .join(' ')
      .toLocaleLowerCase('ko-KR');
  }

  function setupArchive() {
    const list = document.querySelector('[data-hub-list]');
    const sourceContainer = document.querySelector('[data-hub-source-filters]');
    const categoryContainer = document.querySelector('[data-hub-category-filters]');
    const searchInput = document.querySelector('[data-archive-search-input]');
    const clearSearch = document.querySelector('[data-archive-search-clear]');
    const resetButton = document.querySelector('[data-archive-reset]');
    const conditions = document.querySelector('[data-archive-active-conditions]');
    const filterCount = document.querySelector('[data-archive-filter-count]');
    if (!list || !sourceContainer || !categoryContainer || !searchInput || !clearSearch) return;

    searchInput.disabled = false;
    let allItems = orderedItems();
    let source = 'all';
    let category = 'all';
    let year = 'all';
    let month = 'all';
    let searchQuery = '';
    let visibleCount = window.matchMedia('(max-width: 620px)').matches ? mobileBatchSize : desktopBatchSize;

    if (!allItems.length) {
      sourceContainer.closest('.content-hub-filters')?.setAttribute('hidden', '');
      // Runtime data absence must not erase the last approved static archive cards.
      return;
    }

    const loadMoreWrap = document.createElement('div');
    loadMoreWrap.className = 'archive-load-more-wrap';
    const loadMore = document.createElement('button');
    loadMore.type = 'button';
    loadMore.className = 'archive-load-more';
    loadMore.textContent = '더 보기';
    loadMoreWrap.append(loadMore);
    list.after(loadMoreWrap);

    const dateControls = createDateControls(list, allItems, (nextYear, nextMonth) => {
      year = nextYear;
      month = nextMonth;
      resetAndRender();
    });

    function filteredItems() {
      return allItems.filter((item) => {
        const [itemYear, itemMonth] = item.publishedAt.split('-');
        return (!searchQuery || searchableText(item).includes(searchQuery))
          && (source === 'all' || item.source === source)
          && (category === 'all' || presentation.categoryLabel(item.category) === presentation.categoryLabel(category))
          && (year === 'all' || itemYear === year)
          && (month === 'all' || itemMonth === month);
      });
    }

    function render() {
      const filtered = filteredItems();
      const visible = filtered.slice(0, visibleCount);
      if (visible.length) {
        list.replaceChildren(...visible.map((item) => createCard(item, 'h2')));
      } else {
        list.replaceChildren(createNoResultsState(resetConditions));
      }
      const countLabel = searchQuery ? `검색 결과 ${filtered.length}건` : `총 ${filtered.length}건`;
      dateControls.resultCount.textContent = visible.length < filtered.length
        ? `${countLabel} 중 ${visible.length}건 표시`
        : countLabel;
      loadMoreWrap.hidden = visible.length >= filtered.length || filtered.length === 0;
      const filters = [source !== 'all' && sourceLabel({ source }), category !== 'all' && presentation.categoryLabel(category),
        year !== 'all' && year + '년', month !== 'all' && Number(month) + '월'].filter(Boolean);
      if (filterCount) filterCount.textContent = filters.length ? filters.length + '개 선택' : '';
      if (conditions) conditions.textContent = [searchQuery && '“' + searchInput.value.trim() + '”', ...filters].filter(Boolean).join(' · ');
      if (resetButton) resetButton.hidden = !searchQuery && !filters.length;
    }

    function resetAndRender() {
      visibleCount = window.matchMedia('(max-width: 620px)').matches ? mobileBatchSize : desktopBatchSize;
      render();
    }

    function resetConditions() {
      year = 'all';
      month = 'all';
      searchQuery = '';
      searchInput.value = '';
      clearSearch.hidden = true;
      sourceFilters.reset();
      categoryFilters.reset();
      dateControls.yearSelect.value = 'all';
      dateControls.monthSelect.value = 'all';
      resetAndRender();
      searchInput.focus();
    }

    resetButton?.addEventListener('click', resetConditions);

    loadMore.addEventListener('click', () => {
      visibleCount += window.matchMedia('(max-width: 620px)').matches ? mobileBatchSize : desktopBatchSize;
      render();
      loadMore.focus();
    });

    let sourceFilters = createFilters(sourceContainer, filterValues(allItems, 'source'), '출처별 콘텐츠 필터', 'source', (value) => {
      source = value;
      resetAndRender();
    });
    let categoryFilters = createFilters(categoryContainer, filterValues(allItems, 'category'), '주제별 콘텐츠 필터', 'category', (value) => {
      category = value;
      resetAndRender();
    });
    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value.trim().toLocaleLowerCase('ko-KR');
      clearSearch.hidden = searchQuery.length === 0;
      resetAndRender();
    });
    clearSearch.addEventListener('click', () => {
      searchQuery = '';
      searchInput.value = '';
      clearSearch.hidden = true;
      resetAndRender();
      searchInput.focus();
    });
    render();
    const feedStatus = document.querySelector('[data-archive-feed-status]');
    function refreshFeed() {
      const feed = window.TAEJANG_ARCHIVE_FEED;
      if (feed?.status !== 'ready') return;
      const known = new Map(baseItems.map(item => [item.id, item]));
      const updates = feed.items.filter(item => isUsableItem(item) && JSON.stringify(known.get(item.id)) !== JSON.stringify(item));
      if (!updates.length) return;
      const focused = document.activeElement;
      const cardId = focused?.closest('[data-archive-id]')?.dataset.archiveId;
      const anchor = list.getBoundingClientRect().top < 0
        ? [...list.children].find(card => card.getBoundingClientRect().bottom > 0)
        : null;
      const top = anchor?.getBoundingClientRect().top;
      for (const item of updates) known.set(item.id, item);
      baseItems.splice(0, baseItems.length, ...known.values());
      allItems = orderedItems();
      sourceFilters = createFilters(sourceContainer, filterValues(allItems, 'source'), '출처별 콘텐츠 필터', 'source', value => { source = value; resetAndRender(); });
      categoryFilters = createFilters(categoryContainer, filterValues(allItems, 'category'), '주제별 콘텐츠 필터', 'category', value => { category = value; resetAndRender(); });
      for (const [container, key, selected] of [[sourceContainer, 'source', source], [categoryContainer, 'category', category]]) {
        container.querySelectorAll('button').forEach(button => {
          const active = key === 'category'
            ? presentation.categoryLabel(button.dataset[key]) === presentation.categoryLabel(selected)
            : button.dataset[key] === selected;
          button.classList.toggle('active', active);
          button.setAttribute('aria-pressed', String(active));
        });
      }
      for (const itemYear of [...new Set(allItems.map(item => item.publishedAt.slice(0, 4)))].sort().reverse()) {
        if (!/^\d{4}$/.test(itemYear) || [...dateControls.yearSelect.options].some(option => option.value === itemYear)) continue;
        const option = document.createElement('option'); option.value = itemYear; option.textContent = itemYear + '년';
        dateControls.yearSelect.append(option);
      }
      const anchorIndex = filteredItems().findIndex(item => item.id === anchor?.dataset.archiveId);
      visibleCount = Math.max(visibleCount, anchorIndex + 1);
      render();
      const restored = [...list.children].find(card => card.dataset.archiveId === anchor?.dataset.archiveId);
      if (restored && top !== undefined) window.scrollBy(0, restored.getBoundingClientRect().top - top);
      if (cardId) {
        const card = [...list.children].find(node => node.dataset.archiveId === cardId);
        card?.querySelector(focused.matches('button') ? 'button' : 'a.card-link')?.focus({ preventScroll: true });
      } else if (focused?.matches('.filter-btn')) {
        const container = focused.dataset.source ? sourceContainer : categoryContainer;
        const key = focused.dataset.source ? 'source' : 'category';
        const value = focused.dataset[key];
        const replacement = [...container.querySelectorAll('button')].find(button => key === 'category'
          ? presentation.categoryLabel(button.dataset[key]) === presentation.categoryLabel(value)
          : button.dataset[key] === value);
        replacement?.focus({ preventScroll: true });
      }
      if (feedStatus) feedStatus.textContent = '소식을 불러왔습니다';
    }
    document.addEventListener('taejang-live-promotion-ready', refreshFeed);
    refreshFeed(); // Includes a response arriving before this script initializes.

  }

  setupArchive();
}());
