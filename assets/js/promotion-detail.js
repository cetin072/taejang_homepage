(function () {
  'use strict';

  const target = document.querySelector('[data-promotion-detail]');
  if (!target) return;

  const mediaPolicy = globalThis.TAEJANG_PUBLIC_MEDIA;
  function bindMedia(image) {
    let candidates = [];
    try { candidates = JSON.parse(image.getAttribute('data-public-image-candidates') || '[]'); } catch {}
    mediaPolicy.bind(image, [image.getAttribute('src'), ...candidates]);
  }
  target.querySelectorAll('img').forEach(bindMedia);

  const params = new URLSearchParams(window.location.search);
  const id = params.get('id') || '';
  // Netlify has already rendered the public, approved article into the initial HTML.
  // Keep that content available even if client JS or the API fails later.
  if (target.querySelector('[data-seo-promotion-id]')?.getAttribute('data-seo-promotion-id') === id) return;

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function formatDate(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? value.replaceAll('-', '.')
      : '';
  }

  function sourceLinkLabel(sourceType) {
    if (sourceType === 'taejang_homepage') return '태장 홈페이지에서 보기 ↗';
    if (sourceType === 'taejang_blog') return '태장 공식 블로그에서 보기 ↗';
    if (sourceType === 'taejang_youtube') return '태장 공식 유튜브에서 보기 ↗';
    return '원문 보기 ↗';
  }


  function appendLinkifiedText(parent, value) {
    const text = String(value || '');
    const pattern = /https?:\/\/[^\s<>"']+/gi;
    let cursor = 0;
    for (const match of text.matchAll(pattern)) {
      const raw = match[0];
      const start = match.index ?? 0;
      if (start > cursor) parent.append(document.createTextNode(text.slice(cursor, start)));

      let href = raw;
      let trailing = '';
      while (/[),.!?;:\]\}，。！？；：]$/.test(href)) {
        trailing = href.slice(-1) + trailing;
        href = href.slice(0, -1);
      }

      let valid = false;
      try {
        const parsed = new URL(href);
        valid = parsed.protocol === 'https:' || parsed.protocol === 'http:';
      } catch {
        valid = false;
      }

      if (valid) {
        const link = document.createElement('a');
        link.href = globalThis.TAEJANG_PUBLIC_CONTENT.canonicalLink(href);
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.className = 'article-inline-link';
        link.textContent = href;
        parent.append(link);
      } else {
        parent.append(document.createTextNode(raw));
      }
      if (trailing) parent.append(document.createTextNode(trailing));
      cursor = start + raw.length;
    }
    if (cursor < text.length) parent.append(document.createTextNode(text.slice(cursor)));
  }

  function paragraphNode(value) {
    const paragraph = el('p');
    appendLinkifiedText(paragraph, value);
    return paragraph;
  }

  function unavailable(message) {
    const article = el('article', null, 'article article-empty');
    article.append(el('h1', '공개된 글을 찾을 수 없습니다'));
    article.append(el('p', message || '숨김 처리되었거나 삭제된 글일 수 있습니다.'));
    const back = el('a', '← 소식·기록으로', 'btn line');
    back.href = 'archive';
    article.append(back);
    target.replaceChildren(article);
    document.title = '글을 찾을 수 없습니다 | 태장';
  }

  function imageNode(url, alt, className, candidates = [url]) {
    if (!/^https:\/\//.test(url || '')) return null;
    const figure = el('figure', null, className || 'article-representative-media');
    const image = document.createElement('img');
    image.src = url;
    image.alt = alt || '태장 소식 사진';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    mediaPolicy.bind(image, candidates);
    figure.append(image);
    return figure;
  }

  function render(item) {
    const contentPresentation = globalThis.TAEJANG_PUBLIC_CONTENT.present(item);
    const robots = document.querySelector('meta[name="robots"]');
    if (robots) robots.content = 'index, follow';
    const search = globalThis.TAEJANG_PUBLIC_CONTENT.searchMetadata(item);
    document.title = search.title;
    const description = document.querySelector('meta[name="description"]');
    if (description) description.content = search.description;
    const article = el('article', null, 'article');

    const back = el('a', '← 소식·기록으로', 'text-link page-link');
    back.href = 'archive';
    article.append(back);

    const header = el('header', null, 'article-header');
    const eyebrow = item.content_type === 'press_release' ? '보도자료' : item.content_type === 'external_content' ? '외부 기사·콘텐츠' : '태장 소식';
    header.append(el('p', eyebrow, 'eyebrow'));
    header.append(el('h1', item.title));
    const meta = el('div', null, 'article-meta');
    meta.append(document.createTextNode(contentPresentation.dateLabel));
    const date = el('time', formatDate(item.published_date));
    date.dateTime = item.published_date || '';
    meta.append(date);
    if (item.byline) meta.append(el('span', item.byline));
    header.append(meta);
    if (contentPresentation.lead) header.append(el('p', contentPresentation.lead, 'lead'));
    article.append(header);

    const media = Array.isArray(item.public_media) ? item.public_media.filter(entry => mediaPolicy.persistent(entry?.url)) : [];
    const presentation = item.public_image;
    const candidates = presentation?.candidates || mediaPolicy.candidates(item);
    const heroUrl = presentation?.url || candidates[0];
    const editorial = globalThis.TAEJANG_ARTICLE_DOCUMENT?.renderDOM(item, document) || globalThis.TAEJANG_FEATURED_ARTICLE?.renderDOM(item, document);
    if (!editorial) article.append(imageNode(heroUrl, presentation?.alt || mediaPolicy.alt(item, heroUrl), 'article-representative-media', candidates));
    editorial?.querySelectorAll('[data-public-image-candidates]').forEach(bindMedia);

    const body = el('div', null, 'article-body');
    const paragraphs = String(item.public_body || '')
      .split(/\n\s*\n/)
      .map(value => value.trim())
      .filter(Boolean);
    if (editorial) body.append(editorial);
    else if (paragraphs.length) paragraphs.forEach(paragraph => body.append(paragraphNode(paragraph)));
    else body.append(el('p', item.summary || '공개된 본문이 없습니다.'));
    article.append(body);

    const galleryItems = media.filter(entry => entry.url !== heroUrl);
    if (!editorial && galleryItems.length) {
      const gallery = el('section', null, 'article-gallery');
      gallery.setAttribute('aria-label', '첨부 사진');
      galleryItems.forEach((entry, index) => {
        const figure = imageNode(entry.url, entry.alt || `첨부 사진 ${index + 1}`, 'article-gallery-item');
        if (figure) gallery.append(figure);
      });
      article.append(gallery);
    }

    if (contentPresentation.notice) article.append(el('p', contentPresentation.notice, 'article-source-note'));
    if (contentPresentation.sourceLabel) article.append(el('p', '출처: ' + contentPresentation.sourceLabel));
    if (contentPresentation.related) {
      const related = el('a', '공식 활동 기록: ' + contentPresentation.related.title + ' →', 'text-link');
      related.href = contentPresentation.related.url;
      article.append(related);
      article.append(el('p', '활동일: ' + contentPresentation.related.date + ' · ' + contentPresentation.related.summary));
    }

    if (/^https:\/\//.test(item.external_url || '')) {
      const external = el('a', sourceLinkLabel(item.link_source_type), 'btn line');
      external.href = item.external_url;
      external.target = '_blank';
      external.rel = 'noopener noreferrer';
      article.append(external);
    }

    target.replaceChildren(article);
    if (contentPresentation.allowArticleAttribution) {
      window.TAEJANG_PUBLIC_SHARE?.mount(article, {
        url: 'https://taejang.co.kr/promotion?id=' + encodeURIComponent(id),
        title: item.title,
        description: item.summary
      });
    }
  }

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    unavailable('주소가 올바르지 않습니다.');
    return;
  }

  fetch(`/.netlify/functions/public-promotion-feed?id=${encodeURIComponent(id)}&format=json`, { cache: 'no-store' })
    .then(async response => {
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || '글을 불러오지 못했습니다.');
      if (!payload?.item) return unavailable();
      render(payload.item);
    })
    .catch(() => unavailable('잠시 후 다시 확인해 주세요.'));
}());
