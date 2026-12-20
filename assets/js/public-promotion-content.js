// Presentation only: approved RPC rows and approved static records remain the sources.
// Shared by the Edge HTML, public feed and browser fallback; never writes publication data.
(function (root) {
  'use strict';
  const ORIGIN = 'https://taejang.co.kr';
  const normalized = value => String(value || '').replace(/\s+/g, ' ').trim();
  const excerpt = value => /(?:\.{3}|…|\.\.\.)\s*$/.test(normalized(value));

  function source(item) {
    let url;
    try {
      url = new URL(item.external_url);
      if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    } catch { return null; }
    if (url.origin === ORIGIN) return { url, official: true, label: '태장 홈페이지' };
    if (['blog.naver.com', 'm.blog.naver.com'].includes(url.hostname)
        && /^\/taejang-official\/\d+\/?$/.test(url.pathname)) {
      return { url, official: true, label: '태장 공식 블로그' };
    }
    if (['youtube.com', 'www.youtube.com', 'youtu.be'].includes(url.hostname)
        && item.link_source_type === 'taejang_youtube') {
      return { url, official: true, label: '태장 공식 유튜브' };
    }
    return { url, official: false, label: url.hostname };
  }

  function relatedRecord(origin, content) {
    if (!origin?.official) return null;
    const url = origin.url;
    const blog = /\/taejang-official\/(\d+)\/?$/.exec(url.pathname)?.[1];
    const video = url.hostname === 'youtu.be' ? url.pathname.slice(1) : url.searchParams.get('v');
    const record = (content?.activities || []).find(item => item.status === 'published'
      && ((blog && item.resources?.blogPost === blog) || (video && item.resources?.youtubeId === video)));
    if (!record || !/^[a-z0-9-]+$/.test(record.id)) return null;
    return { url: ORIGIN + '/activities/' + record.id, title: record.title, date: record.date, summary: record.summary };
  }

  function present(item, content = root.TAEJANG_CONTENT) {
    const origin = source(item);
    const body = String(root.TAEJANG_ARTICLE_DOCUMENT?.plain(item.public_body) ?? item.public_body ?? '').trim();
    const summary = String(item.summary || '').trim();
    const same = normalized(body) === normalized(summary);
    // Remove repeated leads, not the approved body. A preview stays a preview.
    const lead = !body || same || normalized(body).startsWith(normalized(summary).replace(/(?:\.{3}|…)$/, '').trim())
      ? '' : summary;
    const preview = Boolean(origin && (!body || same || excerpt(body)));
    // Legacy source imports were sometimes stored as homepage_article. A third-party
    // link with no separate original text is not a Taejang-authored Article.
    const external = item.content_type === 'external_content'
      || Boolean(origin && !origin.official && item.content_type !== 'press_release');
    // Source-only introductions remain searchable with the original source clearly
    // identified, but must not be presented as Taejang-authored Articles.
    const sourceOnly = Boolean(origin && (origin.label !== '태장 공식 유튜브' || excerpt(summary)));
    const allowArticleAttribution = !external && !sourceOnly;
    return {
      lead, body: body || summary, preview, external, allowArticleAttribution,
      sourceLabel: origin?.label || '', sourceUrl: origin?.url.href || '',
      related: relatedRecord(origin, content),
      notice: preview ? '원문 미리보기입니다. 전체 내용은 아래 원문 링크에서 확인해 주세요.' : '',
      dateLabel: origin ? '홈페이지 등록일: ' : '게시일: '
    };
  }

  function excerptAtWord(text, limit) {
    if (text.length <= limit) return text;
    const part = text.slice(0, limit - 1).replace(/\s+\S*$/, '').trimEnd();
    return (part || Array.from(text).slice(0, limit - 2).join('')) + '…';
  }

  function searchMetadata(item) {
    const topic = normalized(item.title || '태장 소식').replace(/\s*[-–|]\s*장애인 표준사업장 태장$/, '');
    const legalTitle = topic + ' | 농업회사법인 태장 주식회사';
    const title = legalTitle.length <= 60 ? legalTitle : excerptAtWord(topic, 55) + ' | 태장';
    const original = source(item);
    const body = String(root.TAEJANG_ARTICLE_DOCUMENT?.plain(item.public_body) ?? item.public_body ?? '');
    let description = normalized(item.summary);
    if (/글의 순서/.test(description)) {
      const sections = body.split(/\n\s*\n/);
      const contents = sections.findIndex(part => /글의 순서/.test(part));
      if (contents >= 0) description = sections.slice(contents + 1).map(normalized)
        .find(part => part.length >= 30) || description;
    }
    // Imported previews often stop mid-sentence after the same greeting.
    if (original?.label === '태장 공식 블로그' && excerpt(description)) description = '';
    const lead = body.split(/\n\s*\n/).map(normalized).find(part => part.length >= 35 && !excerpt(part));
    if (description.length < 80 && lead && lead !== description && !description.startsWith(lead)) {
      description = lead.startsWith(description) ? lead : [description, lead].join(' ').trim();
    }
    if (description.length < 80) {
      const heading = excerptAtWord(topic, 58);
      const summary = description && description !== topic ? description : '「' + heading + '」 소식을 전합니다.';
      const context = original
        ? '태장 소식에서 게시 내용을 살펴보고, 함께 제공하는 ' + (original.official ? original.label + '의 ' : '') + '원문 링크에서 자세한 내용을 확인할 수 있습니다.'
        : '태장 홈페이지의 소식과 활동 기록에 모았습니다. 태장의 일터와 활동에 관심 있는 분은 이 글에서 자세한 내용을 확인할 수 있습니다.';
      description = summary + ' ' + context;
    }
    return { title, description: excerptAtWord(description, 140) };
  }

  function canonicalLink(href) {
    const url = new URL(href);
    if (url.origin !== ORIGIN) return href;
    url.pathname = url.pathname.replace(/^\/index\.html$/, '/')
      .replace(/^(\/(?:[a-z0-9-]+|(?:activities|workplace)\/[a-z0-9-]+))\.html$/, '$1');
    return url.href;
  }

  root.TAEJANG_PUBLIC_CONTENT = Object.freeze({ present, source, canonicalLink, searchMetadata });
}(globalThis));
