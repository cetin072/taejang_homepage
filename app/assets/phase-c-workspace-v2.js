(() => {
  'use strict';

  // Retry the same selected file at the same non-upsert key, including lost responses.
  const uploadPaths = new WeakMap();

  window.TaejangPromotionWorkspaceV2 = true;

  const SESSION_KEY = 'taejang-staff-session-v1';
  const PROMOTION_ROLES = new Set(['promotion_staff', 'promotion_lead', 'operations_manager', 'ceo']);
  const WRITE_ROLES = new Set(['promotion_staff', 'promotion_lead', 'operations_manager']);
  // Operations is the canonical authoring UI; the other roles only remove controls.
  // This is presentation configuration, never authorization. Server capabilities/RLS still decide.
  function composerUiForRole(role) {
    const operations = { chooseType: true, chooseByline: true, publishOwn: true };
    if (role === 'operations_manager') return operations;
    if (role === 'promotion_lead') return { ...operations, chooseByline: false, publishOwn: false };
    if (role === 'promotion_staff') return { ...operations, chooseType: false, chooseByline: false, publishOwn: false };
    return { chooseType: false, chooseByline: false, publishOwn: false };
  }
  const REVIEW_ROLES = new Set(['promotion_lead', 'operations_manager', 'ceo']);
  const TYPE_LABELS = {
    homepage_article: '태장 소식',
    external_content: '외부 기사·콘텐츠',
    press_release: '보도자료'
  };
  const LIFECYCLE_LABELS = {
    draft: '작성 중',
    review_pending: '승인 대기',
    needs_revision: '보완 필요',
    approved: '승인 완료',
    scheduled: '게시 예정',
    published: '게시 완료',
    hidden: '숨김',
    archived: '삭제됨'
  };
  const STAGE_LABELS = { lead: '운영팀장', operations: '운영총괄', ceo: '대표이사' };
  const app = () => window.TaejangApp;
  const route = () => app()?.getRoute?.();
  const can = (capability, legacyAllowed) => app()?.hasCapabilityContract?.()
    ? app()?.can?.(capability) === true
    : legacyAllowed;
  const canAny = (capabilities, legacyAllowed) => capabilities.some(capability => can(capability, legacyAllowed));
  const main = () => document.getElementById('dashboard-main');
  const arr = value => Array.isArray(value) ? value : [];
  let editingContentId = null;
  let currentMode = null;
  let cachedConfig = null;

  const el = (tag, value, className) => {
    const node = document.createElement(tag);
    if (value !== undefined && value !== null) node.textContent = value;
    if (className) node.className = className;
    return node;
  };

  const button = (label, handler, quiet = false) => {
    const node = el('button', label, `button${quiet ? ' button-quiet' : ''}`);
    node.type = 'button';
    node.addEventListener('click', handler);
    return node;
  };

  const field = (label, control, help) => {
    const node = document.createElement('label');
    node.append(el('span', label));
    if (help) node.append(el('small', help, 'field-help'));
    node.append(control);
    return node;
  };

  const input = (type = 'text') => {
    const node = document.createElement('input');
    node.type = type;
    return node;
  };

  const select = options => {
    const node = document.createElement('select');
    options.forEach(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      node.append(option);
    });
    return node;
  };

  function injectStyles() {
    if (document.querySelector('style[data-phase-c-workspace-v2]')) return;
    const style = document.createElement('style');
    style.dataset.phaseCWorkspaceV2 = '1';
    style.textContent = `
      .phase-c-v2 .dashboard-intro { margin-bottom:20px; }
      .phase-c-v2-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:14px; }
      .phase-c-v2-card { min-height:160px; }
      .phase-c-v2-card .quick-links { margin-top:auto; }
      .phase-c-board-composer { max-width:980px; padding:24px; border:1px solid var(--app-border); border-radius:16px; background:#fff; box-shadow:0 5px 16px rgba(22,53,38,.04); }
      .phase-c-board-form { display:grid; gap:18px; }


      .phase-c-board-form textarea { min-height:330px; resize:vertical; line-height:1.75; }
      [data-composer-layout="writing-first"] .phase-c-board-form>h3 { margin:0; }
      .phase-c-composer-options { align-items:start; }
      .phase-c-schedule-field { max-width:360px; }
      .phase-c-publish[hidden], .phase-c-publish [hidden], .phase-c-youtube[hidden] { display:none; }
      .phase-c-publish { padding:16px; background:var(--app-soft,#f5f9f6); border:1px solid var(--app-border); border-radius:12px; }
      .phase-c-publish button:disabled { opacity:.55; cursor:not-allowed; }
      .phase-c-publish small { word-break:keep-all; }
      .phase-c-publish h3 { margin:0 0 10px; }
      .phase-c-publish p { margin:4px 0 10px; }
      .phase-c-publish .phase-c-reserve { display:flex; align-items:end; gap:12px; flex-wrap:wrap; border-top:1px solid var(--app-border); padding-top:14px; margin-top:14px; }
      .phase-c-reserve label { flex:1 1 240px; min-width:0; }
      .phase-c-reserve input { width:100%; min-width:0; }
      @media(max-width:600px){.phase-c-publish .button{width:100%}.phase-c-reserve label{max-width:none}}
      .phase-c-board-form .phase-c-schedule-field[hidden] { display:none; }
      .phase-c-composer-options>label[hidden] { display:none; }
      .phase-c-composer-preview { overflow-wrap:anywhere; }
      .phase-c-composer-preview .promotion-preview-panel { margin:0; }
      .phase-c-composer-preview .promotion-preview-panel>img { max-width:100%; max-height:360px; object-fit:contain; }
      .phase-c-photo-order { display:flex; flex-wrap:wrap; gap:6px; }
      .phase-c-board-row { display:grid; grid-template-columns:minmax(180px,.4fr) 1fr; gap:14px; }
      .phase-c-board-row.phase-c-composer-options { grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr)); }
      .phase-c-editor-shell { overflow:hidden; }
      .phase-c-editor-toolbar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; padding:10px; border-bottom:1px solid var(--app-border); background:#f7faf8; }
      .phase-c-editor-toolbar .button { min-height:40px; padding:8px 12px; }
      .phase-c-editor-shell textarea { border:0; border-radius:0; outline:none; }
      .phase-c-photo-grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; padding:12px; border-top:1px solid var(--app-border); background:#fafcfb; }
      .phase-c-photo-card { display:grid; gap:8px; padding:9px; border:1px solid var(--app-border); border-radius:10px; background:#fff; }
      .phase-c-photo-card img { width:100%; aspect-ratio:4/3; object-fit:cover; border-radius:8px; }
      .phase-c-photo-card input { min-height:38px; padding:7px 8px; font-size:.9rem; }
      .phase-c-youtube { margin:0 0 20px; max-width:980px; padding:16px; border-radius:12px; border:1px solid var(--app-border); background:#f8fbf9; }
      .phase-c-youtube h3 { margin:0 0 10px; }
      .phase-c-youtube form { display:grid; gap:12px; }
      .phase-c-youtube-actions { display:flex; flex-wrap:wrap; gap:8px; align-items:end; }
      .phase-c-youtube-actions label { flex:1 1 240px; min-width:0; }
      .phase-c-youtube-actions input { width:100%; }
      .phase-c-youtube-preview { overflow-wrap:anywhere; }
      .phase-c-youtube-status { margin:0; color:var(--app-muted); font-size:.92rem; }
      .phase-c-youtube [hidden] { display:none; }
      .phase-c-link-tools { display:grid; gap:9px; padding:14px; border:1px solid var(--app-border); border-radius:12px; background:#f8fbf9; }
      .phase-c-link-preview,.phase-c-youtube-preview { display:grid; grid-template-columns:120px 1fr; gap:12px; align-items:start; }
      .phase-c-link-preview img,.phase-c-youtube-preview img { width:120px; aspect-ratio:4/3; object-fit:cover; border-radius:9px; }
      .phase-c-review-meta { display:flex; flex-wrap:wrap; align-items:center; gap:6px 10px; min-width:0; overflow-wrap:anywhere; }
      .phase-c-review-destination { padding:5px 9px; border-radius:8px; background:#e8f3ec; color:#204b37; font-weight:850; }
      .phase-c-review-link { color:var(--app-muted); font-size:.875rem; }
      .promotion-preview-panel>.phase-c-review-meta { margin-bottom:14px; }
      .phase-c-review-source { display:inline-flex; width:fit-content; padding:4px 9px; border-radius:999px; background:#edf3ff; color:#34568b; font-size:.8rem; font-weight:850; }
      .phase-c-review-source.returned { background:#fff1db; color:#805400; }
      .phase-c-review-note { white-space:pre-line; padding:11px 12px; border-radius:10px; background:#fff8e8; color:#5f4a13; }
      .phase-c-edit-page { max-width:980px; }
      .phase-c-upload-status { margin:0; color:var(--app-muted); font-size:.92rem; }
      @media(max-width:1100px){.phase-c-v2-grid{grid-template-columns:repeat(2,minmax(0,1fr));}.phase-c-photo-grid{grid-template-columns:repeat(3,minmax(0,1fr));}}
      @media(max-width:760px){.phase-c-v2-grid,.phase-c-board-row{grid-template-columns:1fr;}.phase-c-photo-grid{grid-template-columns:repeat(2,minmax(0,1fr));}.phase-c-link-preview,.phase-c-youtube-preview{grid-template-columns:1fr;}.phase-c-link-preview img,.phase-c-youtube-preview img{width:100%;max-width:260px;}}
      @media(max-width:480px){.phase-c-photo-grid{grid-template-columns:1fr;}}
    `;
    document.head.append(style);
  }

  function closeSidebar() {
    const shell = document.getElementById('desktop-app-shell');
    shell?.classList.remove('sidebar-open');
    document.getElementById('sidebar-toggle')?.setAttribute('aria-expanded', 'false');
  }

  function makeSlug() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now).replaceAll('-', '');
    const token = crypto.randomUUID().replaceAll('-', '').slice(0, 8);
    return `post-${parts}-${token}`;
  }

  function storedSession(storage) {
    try { return JSON.parse(storage?.getItem?.(SESSION_KEY) || '{}'); }
    catch { return {}; }
  }

  function session() {
    const live = app()?.getSession?.();
    if (live?.access_token || live?.refresh_token) return live;
    const persistent = storedSession(window.localStorage);
    if (persistent?.access_token || persistent?.refresh_token) return persistent;
    return storedSession(window.sessionStorage);
  }

  function jwtPayload(token) {
    try {
      const part = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
      const padded = part.padEnd(Math.ceil(part.length / 4) * 4, '=');
      return JSON.parse(atob(padded));
    } catch { return null; }
  }

  function tokenExpiresSoon(token) {
    const exp = Number(jwtPayload(token)?.exp || 0);
    return Number.isFinite(exp) && exp > 0 && exp * 1000 <= Date.now() + 60_000;
  }

  async function refreshAuthSession() {
    if (typeof app()?.refreshSession !== 'function') return null;
    const refreshed = await app().refreshSession();
    return refreshed ? session() : null;
  }

  async function authenticatedSession() {
    let auth = session();
    if ((!auth?.access_token || tokenExpiresSoon(auth.access_token)) && auth?.refresh_token) {
      auth = await refreshAuthSession() || auth;
    }
    return auth;
  }

  async function config() {
    if (cachedConfig) return cachedConfig;
    const response = await fetch('/.netlify/functions/staff-config', { cache: 'no-store' });
    if (!response.ok) throw new Error('업로드 설정을 불러오지 못했습니다.');
    cachedConfig = await response.json();
    if (!cachedConfig.url || !cachedConfig.publishableKey) throw new Error('업로드 설정이 완전하지 않습니다.');
    return cachedConfig;
  }

  function jwtSubject(token) {
    return jwtPayload(token)?.sub || null;
  }

  function uploadUserId(auth) {
    return auth?.user?.id || auth?.user_id || jwtSubject(auth?.access_token || '');
  }

  function storageUploadFailure(response, payload) {
    const status = Number(response?.status || 0);
    const code = payload?.errorCode || payload?.code || payload?.error || null;
    const serverMessage = payload?.message || null;
    console.warn('[promotion-media-upload]', {
      stage: 'storage-post',
      status,
      code,
      message: serverMessage
    });
    if (status === 401) return new Error('로그인 정보가 만료되었습니다. 다시 로그인해 주세요.');
    if (status === 403) return new Error('사진 저장 권한을 확인할 수 없습니다. 관리자에게 문의해 주세요.');
    if (status === 413) return new Error('사진 크기가 업로드 제한을 초과했습니다.');
    if (status >= 500) return new Error('사진 저장 서버 문제로 업로드하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    return new Error(`사진 저장 서버에서 업로드를 거부했습니다.${status ? ` (오류 ${status})` : ''}`);
  }

  function officialBlogKey(value) {
    try {
      const u = new URL(value.trim());
      if (u.protocol !== 'https:' || u.username || u.password || u.port
          || !['blog.naver.com', 'm.blog.naver.com'].includes(u.hostname)) return '';
      const match = u.pathname.match(/^\/taejang-official\/(\d+)\/?$/);
      if (match) return match[1];
      if (u.pathname === '/PostView.naver' && u.searchParams.get('blogId') === 'taejang-official'
          && /^\d+$/.test(u.searchParams.get('logNo') || '')) return u.searchParams.get('logNo');
    } catch {}
    return '';
  }

  // Optimizers and session refresh may ignore abort. Only the race winner can update the form.
  async function withPhotoDeadline(work, controller = new AbortController()) {
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      return await Promise.race([
        new Promise((_, reject) => signal.addEventListener('abort', () => {
          reject(new Error('사진 처리 시간이 초과되었습니다. 다시 시도해 주세요.'));
        }, { once: true })),
        work(controller)
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function uploadImage(file, { officialBlogPost = '', signal } = {}) {
    const optimizer = await import('./photo-optimizer.mjs');
    signal?.throwIfAborted();
    const optimized = await optimizer.optimizeForUpload(file);
    signal?.throwIfAborted();
    let auth = await authenticatedSession();
    let userId = uploadUserId(auth);
    if (!auth.access_token || !userId) throw new Error('로그인 정보가 만료되었습니다. 다시 로그인해 주세요.');
    const extension = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' })[optimized.type];
    // Keep origin identity in the Storage key, not in public_media JSON: the
    // existing SQL validator accepts only url/slot/kind/alt metadata fields.
    const originMarker = /^\d{10,14}$/.test(String(officialBlogPost)) ? `official-blog-${officialBlogPost}-` : '';
    let savedPath = uploadPaths.get(file);
    if (savedPath?.owner !== userId) {
      savedPath = { owner: userId, path: `${userId}/${new Date().toISOString().slice(0, 10)}/${originMarker}${crypto.randomUUID()}.${extension}` };
      uploadPaths.set(file, savedPath);
    }
    const path = savedPath.path;
    const encodedPath = path.split('/').map(encodeURIComponent).join('/');
    const cfg = await config();
    const postUpload = currentAuth => fetch(`${cfg.url}/storage/v1/object/promotion-media/${encodedPath}`, {
      signal,
      method: 'POST',
      headers: {
        apikey: cfg.publishableKey,
        Authorization: `Bearer ${currentAuth.access_token}`,
        'Content-Type': optimized.type,
        'x-upsert': 'false'
      },
      body: optimized
    });

    let response;
    try {
      response = await postUpload(auth);
      if (response.status === 401) {
        const refreshed = await refreshAuthSession();
        if (refreshed?.access_token) {
          auth = refreshed;
          userId = uploadUserId(auth) || userId;
          response = await postUpload(auth);
        }
      }
    } catch (error) {
      console.warn('[promotion-media-upload]', {
        stage: 'storage-post',
        status: 0,
        code: 'NETWORK_ERROR',
        message: error?.message || null
      });
      throw new Error('네트워크 문제로 사진을 업로드하지 못했습니다. 연결을 확인해 주세요.');
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw storageUploadFailure(response, payload);
    }
    return `${cfg.url}/storage/v1/object/public/promotion-media/${encodedPath}`;
  }

  async function fetchExternalMeta(url, includeOfficialImage = false, controller = new AbortController()) {
    // Bound the whole operation, including session refresh and reading the response body.
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(), includeOfficialImage ? 30000 : 20000);
    try {
      return await Promise.race([
        requestExternalMeta(url, includeOfficialImage, signal),
        new Promise((_, reject) => signal.addEventListener('abort', () => {
          reject(new Error('원문 응답 시간이 초과되었습니다.'));
        }, { once: true }))
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function requestExternalMeta(url, includeOfficialImage, signal) {
    let auth = await authenticatedSession();
    if (!auth.access_token) throw new Error('로그인 정보를 확인할 수 없습니다.');

    const requestMeta = currentAuth => fetch('/.netlify/functions/external-content-meta', {
      signal,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentAuth.access_token}` },
      body: JSON.stringify({ url, include_official_image: includeOfficialImage })
    });

    let response = await requestMeta(auth);
    let payload = await response.json().catch(() => null);
    if ((response.status === 401 || (response.status === 403 && payload?.error === 'FORBIDDEN'))) {
      const refreshed = await refreshAuthSession();
      if (refreshed?.access_token) {
        auth = refreshed;
        response = await requestMeta(auth);
        payload = await response.json().catch(() => null);
      }
    }
    if (!response.ok) {
      const reason = ({ RATE_LIMITED: '링크 확인 요청이 많습니다. 잠시 후 다시 시도해 주세요.', FORBIDDEN: '링크 정보를 가져올 권한이나 로그인 상태를 확인해 주세요.', FETCH_TIMEOUT: '원문 응답 시간이 초과되었습니다.' })[payload?.error];
      throw new Error(payload?.message || reason || '원문에 연결하지 못해 링크 정보를 가져오지 못했습니다.');
    }
    return payload || {};
  }

  async function officialBlogFile(metadata, key) {
    if (!metadata?.imported_image) throw new Error('원문에 사용 가능한 대표사진이 없거나 사진을 가져오지 못했습니다.');
    const { base64, type } = metadata.imported_image;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(type) || typeof base64 !== 'string' || base64.length > 2000000) {
      throw new Error('사진 형식·크기를 확인할 수 없습니다.');
    }
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    const file = new File([bytes], 'official-blog-' + key + '.' + ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' })[type], { type });
    await (await import('./photo-optimizer.mjs')).optimizeForUpload(file);
    return file;
  }

  async function importOfficialPhotoForBackfill(rawUrl, controller = new AbortController()) {
    const key = officialBlogKey(rawUrl);
    if (!key) throw new Error('태장 공식 네이버 블로그 글만 자동으로 가져올 수 있습니다.');
    const metadata = await fetchExternalMeta(rawUrl, true, controller);
    const file = await officialBlogFile(metadata, key);
    const url = await uploadImage(file, { officialBlogPost: key, signal: controller.signal });
    return { url, alt: (metadata.title || '태장 공식 블로그 대표사진').slice(0, 300) };
  }

  function summaryFromBody(body) {
    return (globalThis.TAEJANG_ARTICLE_DOCUMENT?.plain(body) ?? body ?? '').replace(/\s+/g, ' ').trim().slice(0, 220) || null;
  }

  // Recheck the active account on both render and click, including role previews.
  function canLeadPublish(menu = 'promotion.write') {
    return route() === 'promotion_lead' && app()?.getActualRoles?.()?.includes('promotion_lead')
      && can('promotion.queue_publication', false)
      && (menu !== 'promotion.write' || can('promotion.write', false))
      && window.TaejangMenuAuthority?.allowed(menu, true) !== false;
  }

  // Keep the current draft and date intact when grants change in another tab.
  function bindPublicationControls(node, update) {
    node.dataset.publicationControls = '1';
    node.addEventListener('publication-access-change', update);
    update();
  }
  function refreshPublicationControls() {
    main()?.querySelectorAll('[data-publication-controls]').forEach(node =>
      node.dispatchEvent(new Event('publication-access-change')));
  }
  for (const event of ['taejang-capabilities-ready', 'taejang-menu-authority-changed']) {
    document.addEventListener(event, refreshPublicationControls);
  }

  function directBlogPost(state, item) {
    const key = officialBlogKey(state.external.value);
    const body = state.body.value.trim();
    const originalDraft = !item || (item.is_owner === true && item.lifecycle === 'draft'
      && item.revision_no === 1 && item.minimum_review_stage === 'lead'
      && ['homepage_article', 'external_content'].includes(item.content_type)
      && !item.public_body?.trim() && item.byline_kind === 'company'
      && item.number_or_amount === 'no' && !item.requested_publish_date);
    if (!canLeadPublish() || !originalDraft || !/^\d{10,14}$/.test(key)
        || !['homepage_article', 'external_content'].includes(state.type.value)
        || state.date.value || state.numberOrAmount.value !== 'no'
        || (body && (state.importedBlogBody?.key !== key || state.importedBlogBody.body !== body))
        || state.media.length > 1 || state.media.some(entry => entry.official_blog_post !== key)) return '';
    return key;
  }

  function officialBlogPostFromStoredImage(rawUrl) {
    try {
      const url = new URL(rawUrl);
      if (url.protocol !== 'https:' || !url.pathname.includes('/storage/v1/object/public/promotion-media/')) return '';
      // The suffix is the UUID assigned on upload; a display name is not an identity key.
      const match = url.pathname.match(/\/official-blog-(\d{10,14})-[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:jpg|png|webp)$/i);
      return match?.[1] || '';
    } catch { return ''; }
  }

  function mediaFromExisting(item) {
    return arr(item?.public_media)
      .filter(entry => entry?.url)
      .map(entry => ({ url: entry.url, alt: entry.alt || '', kind: 'selected', official_blog_post: officialBlogPostFromStoredImage(entry.url) || undefined }))
      .slice(0, 12);
  }

  function renderMediaEditor(container, media, onChange, onReplace) {
    container.replaceChildren();
    if (!media.length) {
      container.hidden = true;
      return;
    }
    container.hidden = false;
    media.forEach((entry, index) => {
      const card = el('div', null, 'phase-c-photo-card');
      const image = document.createElement('img');
      image.src = entry.url;
      image.alt = entry.alt || `첨부 사진 ${index + 1}`;
      const alt = input();
      alt.value = entry.alt || '';
      alt.placeholder = '사진 설명(선택)';
      alt.maxLength = 300;
      alt.addEventListener('input', () => { entry.alt = alt.value; onChange(); });
      const remove = button('사진 빼기', () => {
        media.splice(index, 1);
        renderMediaEditor(container, media, onChange, onReplace);
        onChange();
      }, true);
      const order = el('div', null, 'phase-c-photo-order');
      [-1, 1].forEach(delta => {
        const move = button(delta < 0 ? '앞으로' : '뒤로', () => {
          const [entry] = media.splice(index, 1); media.splice(index + delta, 0, entry);
          renderMediaEditor(container, media, onChange, onReplace); onChange();
        }, true);
        move.disabled = index + delta < 0 || index + delta >= media.length;
        order.append(move);
      });
      card.append(image, alt, button('사진 교체', () => onReplace(entry), true), remove, order);
      container.append(card);
    });
  }

  async function savePromotion(formState, action, existingItem) {
    const submitAfterSave = action === true;
    if (formState.saving || formState.uploading || formState.autoPhotoPending) return;
    const directAction = action === 'publish' || action === 'schedule';
    if (directAction && (!formState.title.isConnected || !formState.canDirectPublish?.())) return;
    if (action === 'schedule' && (!formState.scheduleDate.value || new Date(publicationSchedule(formState.scheduleDate.value)).getTime() <= Date.now())) {
      window.alert('실제 예약일은 미래 날짜로 선택해 주세요.'); return;
    }
    if (!globalThis.TaejangArticleEditor?.valid(formState.body) && globalThis.TaejangArticleEditor) return;
    const body = formState.body.value;
    const title = formState.title.value.trim();
    if (!title) { window.alert('제목을 입력해 주세요.'); return; }
    const blogPost = directBlogPost(formState, existingItem);
    if (action === 'publish_blog' && (!formState.title.isConnected || !blogPost || formState.savedContentId)) return;
    if (!blogPost && !body.trim() && !formState.media.length && formState.type.value !== 'external_content') {
      window.alert('본문이나 사진을 입력해 주세요.'); return;
    }
    const publicMedia = formState.media.map(entry => ({ url: entry.url, kind: 'selected', alt: entry.alt?.trim() || undefined }));
    const payload = {
      p_content_id: formState.savedContentId || existingItem?.content_id || null,
      p_content_type: formState.type.value,
      p_slug: formState.savedSlug || existingItem?.slug || makeSlug(),
      p_title: title,
      p_summary: summaryFromBody(body),
      p_public_body: body.trim() || null,
      p_external_url: formState.external.value.trim() || null,
      p_byline: existingItem?.byline || null,
      p_byline_kind: formState.bylineKind?.value || existingItem?.byline_kind || 'company',
      p_related_organization: existingItem?.related_organization || null,
      p_source_reference_url: formState.external.value.trim() || null,
      p_hero_image_url: publicMedia.find(entry => entry.url === formState.heroImage)?.url || publicMedia[0]?.url || null,
      p_public_media: publicMedia,
      p_people_photo: publicMedia.length ? 'unsure' : 'no',
      p_number_or_amount: formState.numberOrAmount.value,
      p_requested_publish_date: formState.date.value || null,
      p_change_reason: existingItem ? '홍보 콘텐츠 수정·보완본 저장' : '홍보 콘텐츠 초안 저장'
    };
    try {
      formState.saving = true;
      formState.syncSaving();
      if (formState.leadReview) {
        await app().rpc('lead_replace_promotion_revision', {
          p_content_id: existingItem.content_id,
          p_expected_revision_id: existingItem.revision_id,
          p_title: title,
          p_public_body: payload.p_public_body,
          p_summary: payload.p_summary,
          p_external_url: payload.p_external_url,
          p_requested_publish_date: payload.p_requested_publish_date,
          p_public_media: formState.mediaEdited ? publicMedia : null,
          p_hero_image_url: payload.p_hero_image_url
        });
        if (formState.body.isConnected && typeof window.TaejangIssue207Ux?.openSent === 'function' && existingItem.is_owner === true) {
          await window.TaejangIssue207Ux.openSent();
        } else if (formState.body.isConnected) {
          await openPromotion('review');
        }
        return;
      }
      if (action === 'publish_blog') {
        await app().rpc('publish_official_blog_link', {
          p_blog_post_id: blogPost,
          p_title: title,
          p_cover_url: formState.media[0]?.url || null,
          p_draft_id: existingItem?.content_id || null,
          p_draft_updated_at: existingItem?.updated_at || null
        });
        editingContentId = null;
        await openPromotion('write');
        const notice = el('p', '블로그 링크를 홈페이지에 게시했습니다.', 'message');
        notice.setAttribute('role', 'status');
        main()?.querySelector('[data-promotion-composer]')?.before(notice);
        return;
      }
      if (directAction && route() === 'promotion_lead') {
        // Keep a new draft's slug if the request has to be retried.
        formState.savedSlug = payload.p_slug;
        await app().rpc('publish_promotion_lead_owned_draft', {
          p_draft: payload,
          p_content_id: existingItem?.content_id || null,
          p_expected_updated_at: existingItem?.updated_at || null,
          p_scheduled_for: action === 'schedule' ? publicationSchedule(formState.scheduleDate.value) : null
        });
        if (!formState.title.isConnected || !canLeadPublish()) return;
        editingContentId = null;
        if (window.TaejangMenuAuthority?.allowed('promotion.publication', true) === false) {
          await openPromotion('write');
          const notice = el('p', action === 'schedule' ? '공개 예약을 마쳤습니다.' : '홈페이지에 공개했습니다.', 'message');
          notice.setAttribute('role', 'status');
          main()?.querySelector('[data-promotion-composer]')?.before(notice);
        } else await openPromotion('publication');
        return;
      }
      const isOperations = can('promotion.edit_any_unpublished', route() === 'operations_manager');
      const saved = await app().rpc(isOperations ? 'save_operations_promotion_draft' : 'save_promotion_draft', payload);
      formState.savedContentId = saved.content_id;
      formState.savedSlug = payload.p_slug;
      if (directAction) {
        await app().rpc('queue_operations_owned_promotion', {
          p_content_id: saved.content_id,
          p_scheduled_for: action === 'schedule' ? publicationSchedule(formState.scheduleDate.value) : null
        });
        editingContentId = null;
        await openPromotion('publication');
        return;
      }
      if (action === 'ceo') await app().rpc('submit_operations_owned_promotion_for_ceo', { p_content_id: saved.content_id });
      if (submitAfterSave) await app().rpc(isOperations ? 'submit_operations_promotion_revision' : 'submit_promotion_revision', { p_content_id: saved.content_id });
      editingContentId = null;
      if ((submitAfterSave || action === 'ceo') && typeof window.TaejangIssue207Ux?.openSent === 'function') {
        await window.TaejangIssue207Ux.openSent();
        return;
      }
      await openPromotion('write');
    } catch (error) {
      if (error?.savedPromotionContentId) {
        formState.savedContentId = error.savedPromotionContentId;
        formState.savedSlug = payload.p_slug;
        window.alert('초안은 저장했지만 링크 출처를 저장하지 못했습니다. 출처를 확인하고 이 화면에서 다시 시도해 주세요.');
        return;
      }
      const messages = {
        PROMOTION_LEAD_EDIT_STALE: '다른 화면에서 글이 변경됐습니다. 변경 내용을 확인하고 목록에서 최신 글을 열어 주세요.',
        CEO_APPROVAL_REQUIRED: '대표이사 확인이 필요한 글입니다. 대표이사 승인 요청 후 공개해 주세요.',
        PROMOTION_BLOG_DUPLICATE: '이미 등록된 블로그 링크입니다. 공개 기록이나 발행·승인 현황을 확인해 주세요.',
        PROMOTION_BLOG_DRAFT_CHANGED: '임시저장한 글이 다른 화면에서 변경되었습니다. 최신 글을 다시 열어 주세요.',
        PROMOTION_LEAD_DIRECT_FORBIDDEN: '게시 권한을 다시 확인해 주세요. 작성한 내용은 이 화면에 남아 있습니다.',
        PROMOTION_LEAD_DIRECT_DRAFT_CHANGED: '임시저장한 글이 다른 화면에서 변경되었습니다. 최신 글을 다시 열어 주세요.',
        PROMOTION_LEAD_DIRECT_REQUIRES_REVIEW: '이 글은 운영총괄 승인 요청으로 제출해 주세요.',
        PROMOTION_BLOG_REQUIRES_REVIEW: '운영총괄 승인 요청으로 제출해 주세요.',
        PROMOTION_BLOG_COVER_INVALID: '블로그 대표사진을 확인하지 못했습니다. 사진을 다시 가져오거나 빼고 게시해 주세요.'
      };
      const match = Object.keys(messages).find(code => error.message?.includes(code));
      window.alert(messages[match] || app().friendlyError?.(error) || error.message || '저장하지 못했습니다.');
    } finally {
      formState.saving = false;
      formState.syncSaving();
      formState.refreshPublication?.();
    }
  }

  function buildComposer(existingItem = null, { leadReview = false, feedback = '' } = {}) {
    const currentRole = route();
    const roleUi = composerUiForRole(currentRole);
    const section = el('section', null, 'phase-c-board-composer');
    section.dataset.promotionComposer = 'v2';
    section.dataset.composerLayout = 'writing-first';
    section.append(el('h2', leadReview ? '홍보자료 직접 수정' : existingItem ? '홍보자료 수정' : currentRole === 'promotion_staff' ? '새 태장 소식 작성' : '새 홍보자료 작성'));
    const guidance = el('p', existingItem ? '보완할 내용을 고쳐 새 수정본으로 저장합니다. 이전 제출본은 그대로 보존됩니다.' : '제목과 본문을 작성한 뒤 저장하거나 승인 요청하세요.', 'help');
    section.append(guidance);
    if (feedback) section.append(el('p', `운영총괄 보완 의견\n${feedback}`, 'phase-c-review-note'));

    const form = document.createElement('form');
    form.className = 'phase-c-board-form app-authoring';
    form.addEventListener('submit', event => event.preventDefault());

    const operationsAuthor = roleUi.chooseByline;
    const type = select([
      ['homepage_article', '태장 소식 (홈페이지)'],
      ['external_content', '외부 기사·콘텐츠'],
      ['press_release', '보도자료']
    ]);
    type.value = existingItem?.content_type || 'homepage_article';
    const bylineKind = select([['company', '회사 명의'], ['ceo', '대표이사 명의'], ['other', '기타 명의']]);
    bylineKind.value = existingItem?.byline_kind || 'company';
    const scheduleDate = input('date');
    const title = input();
    title.value = existingItem?.title || '';
    title.maxLength = 160;
    title.required = true;
    title.placeholder = '제목을 입력하세요';
    const date = input('date');
    date.value = existingItem?.requested_publish_date || '';
    const numberOrAmount = select([
      ['no', '아니오'],
      ['yes', '예'],
      ['unsure', '잘 모르겠음']
    ]);
    numberOrAmount.value = existingItem?.number_or_amount || 'no';

    const topRow = el('div', null, 'phase-c-board-row phase-c-composer-options');
    const typeField = field('글 종류', type);
    typeField.hidden = !roleUi.chooseType && !existingItem;
    topRow.append(typeField, field('게시 희망일 (선택)', date),
      field('중요 금액·수치 포함', numberOrAmount, '매출·계약금액은 예, 연도·차수는 아니오를 선택하세요.'));
    if (operationsAuthor) topRow.append(field('작성 명의', bylineKind, '대표이사 명의는 대표이사 확인 후 공개합니다.'));
    const operationsOwnPublication = roleUi.publishOwn && (!existingItem || existingItem.is_owner === true);
    const leadOwnPublication = currentRole === 'promotion_lead' && !leadReview
      && (!existingItem || (existingItem.is_owner === true && existingItem.lifecycle === 'draft'
        && existingItem.revision_no === 1 && existingItem.minimum_review_stage === 'lead'
        && ['homepage_article', 'external_content'].includes(existingItem.content_type)
        && existingItem.number_or_amount === 'no' && existingItem.byline_kind === 'company'));
    const scheduleField = operationsOwnPublication || leadOwnPublication
      ? field('실제 예약일', scheduleDate, '게시 희망일과 별개입니다. 선택한 날짜 오전 0시(한국 시간)에 공개합니다.')
      : null;
    if (scheduleField) scheduleField.classList.add('phase-c-schedule-field');
    form.append(field('제목', title));
    const externalWrap = el('div', null, 'phase-c-link-tools');
    const external = input('url');
    external.value = existingItem?.external_url || '';
    external.placeholder = '기사나 외부 게시물 주소를 붙여넣으세요';
    const linkToolsSource = () => externalWrap.querySelector('[data-issue181-link-source]');
    let metaController;
    let titleRevision = 0, bodyRevision = 0;
    title.addEventListener('input', () => { titleRevision++; });
    const metaButton = button('링크에서 제목·썸네일·본문 가져오기', async () => {
      if (!external.value.trim()) { window.alert('링크를 먼저 입력해 주세요.'); return; }
      clearTimeout(autoTimer);
      if (officialBlogKey(external.value)) { await importOfficialPhoto(true); return; }
      metaButton.disabled = true;
      metaStatus.dataset.metadataResult = 'pending';
      metaStatus.textContent = '링크 내용을 확인하고 있습니다.';
      const requestedUrl = external.value.trim();
      const requestedGeneration = importGeneration;
      try {
        const initialTitleRevision = titleRevision, initialBodyRevision = bodyRevision;
        metaController = new AbortController();
        const metadata = await fetchExternalMeta(requestedUrl, false, metaController);
        if (external.value.trim() !== requestedUrl || requestedGeneration !== importGeneration || !form.isConnected) return;
        if (!metadata.title && !metadata.description && !metadata.image && !metadata.article_text) {
          throw new Error('원문에서 제목이나 썸네일을 찾지 못했습니다.');
        }
        if (metadata.url) external.value = metadata.url;
        if (metadata.title && !title.value.trim() && titleRevision === initialTitleRevision) title.value = metadata.title;
        const source = linkToolsSource();
        const sourceType = source?.dataset.manual === '1'
          ? source.value
          : window.TaejangOfficialChannels?.classifyUrl?.(requestedUrl, metadata);
        const externalSource = sourceType === 'external';
        if (!externalSource && !body.value.trim() && bodyRevision === initialBodyRevision) {
          body.value = (metadata.article_text || metadata.description || '').slice(0, 30000);
        }
        // Imported thumbnails remain reference material only.
        metaPreview.replaceChildren();
        if (metadata.image) {
          const image = document.createElement('img');
          image.src = metadata.image;
          image.alt = '원문 썸네일 참고';
          metaPreview.append(image);
        }
        const copy = el('div');
        copy.append(el('strong', metadata.title || '제목 정보 없음'));
        if (metadata.description) copy.append(el('p', metadata.description));
        copy.append(el('p', '원문 썸네일은 참고용입니다. 공개 사진은 사진 자료에 직접 첨부해 주세요.'));
        metaPreview.append(copy);
        renderLivePreview();
        metaStatus.dataset.metadataResult = 'success';
        metaStatus.textContent = metadata.site_name === 'YouTube'
          ? (metadata.image ? '유튜브 영상 제목·썸네일을 가져왔습니다. 영상 본문은 직접 작성해 주세요.' : '유튜브 영상 제목을 가져왔습니다. 영상 본문은 직접 작성해 주세요.')
          : metadata.article_text ? '제목·썸네일·본문을 가져왔습니다.' : '가져올 수 있는 링크 정보를 반영했습니다.';
      } catch (error) {
        if (external.value.trim() !== requestedUrl || requestedGeneration !== importGeneration || !form.isConnected) return;
        metaStatus.dataset.metadataResult = 'error';
        metaStatus.textContent = (error.message || '링크 정보를 가져오지 못했습니다.') +
          ' 제목과 본문을 직접 입력해 저장할 수 있습니다.';
      } finally {
        if (requestedGeneration === importGeneration) {
          metaController = null;
          metaButton.disabled = false;
        }
      }
    }, true);
    const metaStatus = el('p', '', 'phase-c-upload-status');
    metaStatus.setAttribute('role', 'status');
    const metaPreview = el('div', null, 'phase-c-link-preview');
    externalWrap.append(field('외부 링크', external), metaButton, metaStatus, metaPreview);
    // Optional link tools follow the writing area; they do not select the workflow.

    const body = document.createElement('textarea');
    body.classList.add('app-form-body');
    body.addEventListener('input', () => { bodyRevision++; });
    body.value = existingItem?.public_body || '';
    body.maxLength = 30000;
    body.placeholder = '본문을 입력하세요. 아래 ‘사진 추가’ 버튼으로 사진도 함께 올릴 수 있습니다.';
    const editor = el('div', null, 'phase-c-editor-shell app-form-section app-form-section--media app-form-body');
    const toolbar = el('div', null, 'phase-c-editor-toolbar');
    const uploadButton = button('사진 추가', () => choosePhoto(), true);
    const fileInput = input('file');
    fileInput.accept = 'image/jpeg,image/png,image/webp,image/gif';
    fileInput.multiple = true;
    fileInput.hidden = true;
    const uploadStatus = el('span', '사진은 최대 12장 · 원본 장당 15MB · 자동 압축 후 1MB 이하', 'phase-c-upload-status');
    uploadStatus.setAttribute('role', 'status');
    toolbar.append(uploadButton, fileInput, uploadStatus);
    const media = mediaFromExisting(existingItem);
    const savedCover = existingItem?.hero_image_url;
    const mediaGrid = el('div', null, 'phase-c-photo-grid');
    const state = { type, title, date, numberOrAmount, bylineKind: operationsAuthor ? bylineKind : null, scheduleDate, uploading: false, external, body, media, leadReview, coverFromMedia: false, heroImage: media.find(entry => entry.url === savedCover)?.url || media[0]?.url || null, saveButtons: [] };
    const syncSaving = () => {
      const busy = Boolean(state.saving || state.uploading || state.autoPhotoPending);
      for (const button of state.saveButtons) button.disabled = busy;
      if (state.reserveButton) {
        state.reserveButton.disabled = busy || !scheduleDate.value ||
          !(Date.parse(publicationSchedule(scheduleDate.value)) > Date.now());
      }
    };
    state.syncSaving = syncSaving;
    let articleEditor;
    const cover = document.createElement('select');
    cover.className = 'article-cover-select';
    cover.setAttribute('aria-label', '목록 대표사진');
    cover.addEventListener('input', () => {
      state.mediaEdited = true;
      state.coverFromMedia = false;
      state.heroImage = cover.value || null;
    });
    function refreshCover() {
      if (!media.some(entry => entry.url === state.heroImage)) state.heroImage = media[0]?.url || null;
      cover.replaceChildren(...media.map((entry, index) => new Option(`${index + 1}. ${entry.alt || '사진'}`, entry.url)));
      cover.value = state.heroImage || '';
    }
    const livePreview = el('section', null, 'phase-c-composer-preview app-form-section');
    livePreview.dataset.composerPreview = '1';
    function renderLivePreview() {
      refreshCover();
      articleEditor?.refresh();
      livePreview.replaceChildren(el('h3', '게시글 미리보기'), previewCard({
        content_type: type.value, title: title.value, public_body: body.value,
        hero_image_url: state.heroImage, public_media: media,
        external_url: external.value.trim(), requested_publish_date: date.value
      }, { live: true }));
      state.refreshPublication?.();
    }
    function mediaChanged() {
      state.mediaEdited = true;
      if (state.coverFromMedia) state.heroImage = media[0]?.url || null;
      renderLivePreview();
    }
    function renderPhotos() { renderMediaEditor(mediaGrid, media, mediaChanged, choosePhoto); }
    function setUploadBusy(busy) {
      state.uploading = busy;
      uploadButton.disabled = fileInput.disabled = cover.disabled = mediaGrid.inert = busy;
      syncSaving();
    }
    // One in-flight import per composer; generation invalidates results on every URL edit.
    const importedLinks = new Set(media.map(entry => entry.official_blog_post).filter(Boolean));
    let importGeneration = 0;
    let importBusy = false;
    let autoTimer;
    async function importOfficialPhoto(retry = false) {
      const key = officialBlogKey(external.value);
      state.autoPhotoPending = false;
      syncSaving();
      if (retry && importedLinks.has(key) && !media.some(entry => entry.official_blog_post === key)) importedLinks.delete(key);
      if (!form.isConnected || !key || importBusy || importedLinks.has(key) && !retry) return;
      if (importedLinks.has(key)) { metaStatus.textContent = '이 링크의 사진은 이미 가져왔습니다. 사진 자료에서 선택·제거할 수 있습니다.'; return; }
      if (state.uploading || media.length >= 12) {
        metaStatus.textContent = '사진 업로드가 끝난 뒤 다시 시도하거나 사진 수를 줄여 주세요.';
        return;
      }
      const generation = importGeneration;
      const current = () => generation === importGeneration && officialBlogKey(external.value) === key && form.isConnected;
      importBusy = true;
      setUploadBusy(true);
      metaButton.disabled = true;
      metaStatus.textContent = '태장 공식 블로그 대표사진을 가져오고 있습니다.';
      try {
        const initialTitleRevision = titleRevision, initialBodyRevision = bodyRevision;
        metaController = new AbortController();
        const metadata = await fetchExternalMeta(external.value.trim(), true, metaController);
        if (!current()) return;
        if (metadata.title && !title.value.trim() && titleRevision === initialTitleRevision) title.value = metadata.title;
        if (!body.value.trim() && bodyRevision === initialBodyRevision) {
          body.value = (metadata.article_text || metadata.description || '').slice(0, 30000);
          state.importedBlogBody = { key, body: body.value.trim() };
        }
        renderLivePreview();
        const url = await withPhotoDeadline(async ({ signal }) => {
          const file = await officialBlogFile(metadata, key);
          if (!current()) return;
          return uploadImage(file, { officialBlogPost: key, signal });
        }, metaController);
        if (!current()) return;
        // Append, never replace a manual photo or its selected cover.
        if (!media.some(entry => entry.url === url)) media.push({ url, alt: metadata.title || '태장 공식 블로그 대표사진', kind: 'selected', official_blog_post: key });
        importedLinks.add(key);
        if (!state.heroImage) state.heroImage = media[0]?.url || null;
        renderPhotos();
        renderLivePreview();
        metaStatus.textContent = '공식 블로그 사진을 첨부했습니다. 사진 자료에서 제거하거나 대표사진을 바꿀 수 있습니다.';
      } catch (error) {
        if (current()) metaStatus.textContent = (error.message || '사진 가져오기 실패') + ' 작성 내용·기존 사진은 유지됩니다. 사진 추가로 직접 첨부하거나 링크 정보 가져오기로 재시도해 주세요. 사진이 없으면 공개 화면에는 태장 기본 이미지가 표시됩니다.';
      } finally {
        metaController = null;
        importBusy = false;
        setUploadBusy(false);
        metaButton.disabled = false;
        if (generation !== importGeneration && form.isConnected && state.autoPhotoPending) {
          clearTimeout(autoTimer);
          autoTimer = setTimeout(importOfficialPhoto, 450);
        }
      }
    }
    if (!leadReview) external.addEventListener('input', () => {
      importGeneration += 1;
      metaController?.abort();
      if (!importBusy) metaButton.disabled = false;
      metaPreview.replaceChildren();
      metaStatus.textContent = '';
      delete metaStatus.dataset.metadataResult;
      state.autoPhotoPending = !!officialBlogKey(external.value) && !importedLinks.has(officialBlogKey(external.value));
      if (state.autoPhotoPending) metaStatus.textContent = '공식 블로그 사진을 확인할 준비 중입니다.';
      syncSaving();
      clearTimeout(autoTimer);
      if (state.autoPhotoPending && !importBusy) autoTimer = setTimeout(importOfficialPhoto, 600);
    });
    renderPhotos();
    let pendingFiles = [];
    let pendingIndex = 0;
    let pickerTarget = null;
    let pendingReplacement = null;
    const retryUpload = button('실패한 사진 다시 시도', () => uploadSelected());
    retryUpload.hidden = true;
    toolbar.append(retryUpload);
    function choosePhoto(entry = null) {
      if (state.uploading || state.saving) return;
      pickerTarget = entry;
      fileInput.multiple = !entry;
      fileInput.value = '';
      fileInput.click();
    }
    async function uploadSelected() {
      if (state.uploading || state.saving) return;
      const files = pendingFiles.slice(pendingIndex);
      const replacement = pendingReplacement;
      if (!files.length || (replacement && !media.includes(replacement))) {
        retryUpload.hidden = true;
        return;
      }
      if (!replacement && media.length + files.length > 12) { window.alert('사진은 최대 12장까지 올릴 수 있습니다.'); fileInput.value = ''; return; }
      if (!media.length) state.coverFromMedia = true;
      setUploadBusy(true);
      retryUpload.hidden = true;
      uploadStatus.textContent = '사진을 업로드하고 있습니다.';
      try {
        for (const file of files) {
          const url = await withPhotoDeadline(({ signal }) => uploadImage(file, { signal }));
          if (!form.isConnected) return;
          if (replacement) {
            const oldUrl = replacement.url;
            replacement.url = url;
            delete replacement.official_blog_post;
            if (state.heroImage === oldUrl) state.heroImage = url;
            articleEditor?.editor?.commands.command(({ tr }) => {
              tr.doc.descendants((node, pos) => {
                if (node.type.name === 'image' && node.attrs.src === oldUrl) {
                  tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: url });
                }
              });
              return true;
            });
          } else {
            media.push({ url, alt: '', kind: 'selected' });
          }
          state.mediaEdited = true;
          pendingIndex += 1;
        }
        if ((state.coverFromMedia || !state.heroImage) && media[0]) { state.heroImage = media[0].url; state.coverFromMedia = true; }
        uploadStatus.textContent = `${media.length}장 첨부됨`;
        fileInput.value = '';
      } catch (error) {
        window.alert(error.message || '사진 업로드에 실패했습니다.');
        uploadStatus.textContent = '사진 업로드 실패 · ' + error.message + ' 작성 내용과 첨부한 사진은 유지됩니다.';
        retryUpload.hidden = false;
      } finally {
        renderPhotos();
        renderLivePreview();
        setUploadBusy(false);
      }
    }
    fileInput.addEventListener('change', () => {
      pendingReplacement = pickerTarget;
      pendingFiles = [...(fileInput.files || [])].slice(0, pickerTarget ? 1 : undefined);
      pendingIndex = 0;
      pickerTarget = null;
      uploadSelected();
    });
    editor.append(toolbar, field('목록 대표사진', cover, '대표사진은 소식 목록과 본문에 표시됩니다. 본문에 직접 넣으면 지정한 위치에 표시되고, 자동으로 표시될 때는 본문 맨 앞에 들어갑니다.'), mediaGrid);
    // The operations-manager reference order is shared by all authoring roles.
    form.append(field('본문', body), el('h3', '사진 자료'), editor, livePreview);
    articleEditor = globalThis.TaejangArticleEditor?.mount(body, {
      getMedia: () => media, getTitle: () => title.value, getHeroImage: () => state.heroImage, item: existingItem
    });
    if (articleEditor) livePreview.hidden = true;
    if (leadReview) {
      form.append(field('연결 링크 (선택)', external, '네이버 블로그·유튜브·인터넷 기사 등 관련 주소를 연결할 수 있습니다.'), field('게시 희망일 (선택)', date));
    } else {
      form.append(topRow);
      if (operationsOwnPublication) form.append(scheduleField);
      form.append(externalWrap);
    }

    const actions = el('div', null, 'quick-links');
    const save = button(leadReview ? '수정본 저장·운영총괄 재상신' : existingItem ? '수정본 저장' : '임시저장',
      () => savePromotion(state, false, existingItem), !leadReview);
    state.saveButtons.push(save);
    actions.append(save);
    const leadAuthor = currentRole === 'promotion_lead';
    if (leadReview) {
      actions.append(button('검토 목록으로', () => openPromotion('review'), true));
    } else {
      const submitLabel = leadAuthor
        ? (existingItem ? '저장 후 운영총괄 재승인 요청' : '저장 후 운영총괄 승인 요청')
        : operationsAuthor
          ? '운영팀장 검토 요청'
          : (existingItem ? '저장 후 다시 승인 요청' : '저장 후 승인 요청');
      const submit = button(submitLabel, () => savePromotion(state, true, existingItem), leadAuthor);
      state.saveButtons.push(submit);
      actions.append(submit);
    }
    const direct = leadAuthor && !leadReview ? el('section', null, 'phase-c-publish') : null;
    if (direct) {
      direct.append(el('h3', '홈페이지 직접 공개'));
      const publishBlog = button('블로그 링크 즉시 게시', () => savePromotion(state, 'publish_blog', existingItem));
      const blogHelp = el('p', '홈페이지에는 제목·대표사진과 블로그 원문 링크가 표시됩니다.', 'field-help');
      state.refreshBlogPublication = () => {
        state.blogLink = !state.savedContentId && directBlogPost(state, existingItem);
        publishBlog.hidden = blogHelp.hidden = !state.blogLink;
      };
      state.saveButtons.push(publishBlog);
      direct.append(blogHelp, publishBlog);
    }
    if (operationsOwnPublication || leadOwnPublication) {
      const publish = button('바로 공개', () => savePromotion(state, 'publish', existingItem));
      const schedule = button('예약 공개', () => savePromotion(state, 'schedule', existingItem));
      const ceo = operationsOwnPublication ? button('대표이사 승인 요청', () => savePromotion(state, 'ceo', existingItem)) : null;
      const needsCeo = () => bylineKind.value === 'ceo' || existingItem?.minimum_review_stage === 'ceo';
      state.canDirectPublish = () => route() === currentRole && (operationsOwnPublication
        ? can('promotion.edit_any_unpublished', true) && !needsCeo()
        : canLeadPublish() && !state.savedContentId
          && ['homepage_article', 'external_content'].includes(type.value) && numberOrAmount.value === 'no');
      state.saveButtons.push(publish, schedule);
      if (ceo) {
        state.saveButtons.push(ceo);
        actions.append(publish, ceo, schedule);
      } else {
        const reserve = el('div', null, 'phase-c-reserve');
        reserve.append(scheduleField, schedule);
        direct.append(publish, reserve);
        state.reserveButton = schedule;
        const updateTime = () => {
          syncSaving();
          const [year,month,day] = scheduleDate.value.split('-');
          scheduleField.querySelector('small').textContent = year
            ? (Date.parse(publicationSchedule(scheduleDate.value)) > Date.now()
              ? year + '.' + month + '.' + day + ' 한국 시간 0시 공개'
              : '미래 날짜를 선택하세요.')
            : '게시 희망일과 별개로 한국 시간 0시에 공개합니다.';
        };
        scheduleDate.addEventListener('input', updateTime);
        updateTime();
      }
      state.refreshDirectPublication = () => {
        const allowed = state.canDirectPublish();
        const blog = leadOwnPublication && state.blogLink;
        publish.hidden = !allowed || Boolean(blog && !body.value.trim());
        publish.textContent = blog && body.value.trim() ? '본문 바로 공개' : '바로 공개';
        schedule.hidden = scheduleField.hidden = !allowed;
        if (ceo) ceo.hidden = !needsCeo();
      };
    }
    state.refreshPublication = () => {
      state.refreshBlogPublication?.();
      state.refreshDirectPublication?.();
      if (direct) {
        direct.hidden = !direct.querySelector('button:not([hidden])');
        if (!existingItem) guidance.textContent = direct.hidden
          ? '임시저장하거나 운영총괄에게 승인을 요청하세요.'
          : '운영총괄에게 승인을 요청할 수 있습니다. 직접 공개하려면 아래에서 바로 공개 또는 예약 공개를 선택하세요.';
      }
    };
    bindPublicationControls(form, state.refreshPublication);
    if (operationsOwnPublication) bylineKind.addEventListener('change', state.refreshDirectPublication);
    if (existingItem && !leadReview) actions.append(button('수정 취소', () => { editingContentId = null; openPromotion('revision'); }, true));
    form.append(actions);
    if (direct) form.append(direct);
    section.append(form);

    form.addEventListener('input', renderLivePreview);
    form.addEventListener('change', renderLivePreview);
    renderLivePreview();
    return section;
  }

  function reviewPublicationMeta(item) {
    const meta = el('div', null, 'phase-c-review-meta');
    meta.append(el('strong', '게시처 · 태장 홈페이지 소식·기록', 'phase-c-review-destination'));
    try {
      const url = new URL(item.external_url);
      if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) {
        const source = ['blog.naver.com', 'm.blog.naver.com'].includes(url.hostname) ? '네이버 블로그' : url.hostname;
        meta.append(el('span', `연결 링크 · ${source}`, 'phase-c-review-link'));
      }
    } catch { /* Posts without a valid link only show the publication destination. */ }
    return meta;
  }

  function previewCard(item, { live = false, review = false } = {}) {
    const panel = el('section', null, 'dashboard-section promotion-preview-panel');
    if (live) panel.classList.add('promotion-preview-live');
    if (review) panel.append(reviewPublicationMeta(item));
    panel.append(el('p', TYPE_LABELS[item.content_type] || '홍보자료', 'eyebrow'), el('h2', item.title || '제목 없음'));
    if (item.requested_publish_date) panel.append(el('p', `게시 희망일 ${item.requested_publish_date}`));
    const rich = globalThis.TAEJANG_ARTICLE_DOCUMENT?.renderDOM(item, document);
    if (rich) {
      panel.append(rich);
      if (!live) panel.append(button('미리보기 닫기', () => panel.remove(), true));
      return panel;
    }
    if (item.hero_image_url) {
      const image = document.createElement('img');
      image.src = item.hero_image_url;
      image.alt = `${item.title || '홍보자료'} 대표 이미지`;
      panel.append(image);
    }
    if (item.public_body) panel.append(el('div', item.public_body, 'promotion-preview-body'));
    const images = arr(item.public_media);
    if (images.length) {
      const grid = el('div', null, 'phase-c-photo-grid');
      images.forEach((entry, index) => {
        const image = document.createElement('img');
        image.src = entry.url;
        image.alt = entry.alt || `본문 사진 ${index + 1}`;
        grid.append(image);
      });
      panel.append(grid);
    }
    if (item.external_url) {
      const link = document.createElement('a');
      try {
        const url = new URL(item.external_url);
        if (!['http:', 'https:'].includes(url.protocol)) throw new Error('UNSAFE_LINK');
        link.href = url.href;
      } catch { link.hidden = true; }
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'button button-quiet';
      link.textContent = '원문 보기';
      panel.append(link);
    }
    if (!live) panel.append(button('미리보기 닫기', () => panel.remove(), true));
    return panel;
  }

  function contentCard(item, allowEdit = true) {
    const card = el('article', null, 'dashboard-card phase-c-v2-card promotion-card');
    card.append(el('span', LIFECYCLE_LABELS[item.lifecycle] || item.lifecycle, 'status-label'));
    card.append(el('h3', item.title || '제목 없음'));
    card.append(el('p', TYPE_LABELS[item.content_type] || '홍보자료'));
    if (item.requested_publish_date) card.append(el('p', `게시 희망일 ${item.requested_publish_date}`));
    const actions = el('div', null, 'quick-links');
    actions.append(button('미리보기', () => {
      main().querySelector('.promotion-preview-panel:not(.promotion-preview-live)')?.remove();
      const anchor = main().querySelector('.dashboard-intro') || card;
      anchor.after(previewCard(item));
    }, true));
    if (allowEdit && ['draft', 'needs_revision'].includes(item.lifecycle)) {
      actions.append(button(item.lifecycle === 'needs_revision' ? '보완해서 새 수정본 만들기' : '열어 수정', () => {
        editingContentId = item.content_id;
        openPromotion('edit');
      }));
    }
    if (item.lifecycle === 'review_pending') {
      actions.append(button('승인 요청 취소하고 수정', async () => {
        if (!window.confirm('승인 요청을 취소하고 다시 수정하시겠습니까?')) return;
        try {
          await app().rpc('withdraw_promotion_submission', { p_content_id: item.content_id });
          editingContentId = item.content_id;
          await openPromotion('edit');
        } catch (error) { window.alert(app().friendlyError?.(error) || '처리하지 못했습니다.'); }
      }, true));
    }
    card.append(actions);
    return card;
  }

  async function addFeedback(card, item) {
    if (item.lifecycle !== 'needs_revision') return;
    try {
      const feedback = await app().rpc('get_my_promotion_feedback', { p_content_id: item.content_id });
      if (feedback?.comment) card.querySelector('h3')?.after(el('p', `보완 요청: ${feedback.comment}`, 'phase-c-review-note'));
    } catch { /* optional convenience */ }
  }

  function renderIntro(kicker, title, copy) {
    const intro = el('header', null, 'dashboard-intro');
    intro.append(el('p', kicker, 'eyebrow'), el('h2', title), el('p', copy));
    return intro;
  }

  async function requestYouTubeCard(url, version) {
    const cfg = await config();
    const auth = await authenticatedSession();
    if (!auth.access_token) throw new Error('다시 로그인해 주세요.');
    const response = await fetch(new URL('/functions/v1/official-youtube-publication', cfg.url), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', apikey: cfg.publishableKey,
        Authorization: `Bearer ${auth.access_token}`
      },
      body: JSON.stringify({ url, action: version ? 'publish' : 'preview', version }),
      signal: AbortSignal.timeout(22000)
    });
    const result = await response.json().catch(() => null) || {};
    if (response.ok && result.code === (version ? 'VIDEO_PUBLISHED' : 'VIDEO_PREVIEW')) return result;
    const messages = {
      LOGIN_REQUIRED: '다시 로그인해 주세요.',
      VIDEO_FORBIDDEN: '운영팀장 계정으로 유튜브 영상을 게시할 수 있습니다.',
      VIDEO_INVALID_LINK: '유튜브 영상 주소를 확인해 주세요.',
      VIDEO_DUPLICATE: '이미 등록된 영상입니다.',
      VIDEO_UNVERIFIED: '태장 공식 채널에 공개된 영상인지 확인해 주세요. 잠시 후 다시 확인할 수 있습니다.',
      VIDEO_CHANGED: '영상 정보가 바뀌었습니다. 미리보기를 다시 확인해 주세요.'
    };
    const error = new Error(messages[result.code] || '영상 정보를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    error.code = result.code;
    throw error;
  }

  function buildYouTubePublisher() {
    const section = el('section', null, 'phase-c-youtube');
    const heading = el('h3', '유튜브 영상 게시');
    heading.id = 'promotion-youtube-title';
    section.setAttribute('aria-labelledby', heading.id);
    const form = document.createElement('form');
    const url = input('url');
    url.required = true;
    url.maxLength = 500;
    url.placeholder = 'https://www.youtube.com/watch?v=…';
    const previewButton = el('button', '영상 미리보기', 'button button-quiet');
    previewButton.type = 'submit';
    const preview = el('div', null, 'phase-c-youtube-preview');
    preview.hidden = true;
    const status = el('p', '', 'phase-c-youtube-status');
    status.setAttribute('role', 'status');
    const archive = el('a', '소식·기록 보기', 'button button-quiet');
    archive.href = '/archive';
    archive.target = '_blank';
    archive.rel = 'noopener noreferrer';
    archive.hidden = true;
    let version = null;
    let busy = false;
    const publishButton = button('홈페이지에 게시', () => check(true));
    publishButton.hidden = true;
    const clearPreview = () => {
      version = null;
      preview.replaceChildren();
      preview.hidden = publishButton.hidden = archive.hidden = true;
      status.textContent = '';
    };
    url.addEventListener('input', clearPreview);
    form.addEventListener('submit', event => { event.preventDefault(); check(false); });

    async function check(publish) {
      if (busy || !form.isConnected || !canLeadPublish() || !url.reportValidity() || (publish && !version)) return;
      if (!publish) clearPreview();
      busy = url.disabled = previewButton.disabled = publishButton.disabled = true;
      form.setAttribute('aria-busy', 'true');
      const requestVersion = publish ? version : undefined;
      status.textContent = publish ? '홈페이지에 게시하고 있습니다.' : '공식 채널의 공개 영상을 확인하고 있습니다.';
      let published = false;
      try {
        const result = await requestYouTubeCard(url.value.trim(), requestVersion);
        if (publish) {
          published = true;
          version = null;
          publishButton.hidden = true;
          archive.hidden = false;
          status.textContent = '홈페이지 소식·기록에 게시했습니다.';
          return;
        }
        const card = result.card;
        const image = document.createElement('img');
        image.alt = card.thumbnailAlt;
        image.referrerPolicy = 'no-referrer';
        image.src = card.thumbnail;
        const title = el('strong', card.title);
        const time = el('time', card.publishedAt.replaceAll('-', '.'));
        time.dateTime = card.publishedAt;
        const copy = el('div');
        copy.append(el('p', '유튜브 · 회사소식'), title, el('p', '유튜브 게시일 ', 'help'));
        copy.lastElementChild.append(time);
        preview.replaceChildren(image, copy);
        version = result.version;
        preview.hidden = publishButton.hidden = false;
        status.textContent = '게시할 카드입니다.';
      } catch (error) {
        if (error.code === 'VIDEO_CHANGED' || error.code === 'VIDEO_DUPLICATE') clearPreview();
        if (error.code === 'VIDEO_DUPLICATE') archive.hidden = false;
        const uncertain = error.name === 'TimeoutError' || !error.code || error.code === 'VIDEO_SERVICE_UNAVAILABLE';
        status.textContent = uncertain
          ? (publish ? '게시 결과를 확인하지 못했습니다. 소식·기록을 확인해 주세요.' : '영상을 불러오지 못했습니다. 다시 시도해 주세요.')
          : error.message;
        if (publish && uncertain) archive.hidden = false;
      } finally {
        busy = url.disabled = previewButton.disabled = publishButton.disabled = false;
        form.removeAttribute('aria-busy');
        if (published) archive.focus();
      }
    }
    const actions = el('div', null, 'phase-c-youtube-actions');
    actions.append(field('유튜브 영상 링크', url), previewButton);
    const confirmation = el('div', null, 'phase-c-youtube-actions');
    confirmation.append(publishButton, archive);
    form.append(actions, preview, status, confirmation);
    section.append(heading, form);
    return section;
  }

  async function renderWrite(workspace) {
    const target = main();
    const role = workspace.role;
    document.getElementById('desktop-page-title').textContent = '홍보 작성';
    target.replaceChildren();
    if (role === 'promotion_lead') {
      const video = buildYouTubePublisher();
      bindPublicationControls(video, () => { video.hidden = !canLeadPublish(); });
      target.append(video);
    }
    target.append(buildComposer());
    const mine = arr(workspace.my_items).filter(item => item.lifecycle === 'draft');
    const section = el('section', null, 'dashboard-section');
    section.append(el('h2', '임시저장한 글'));
    const grid = el('div', null, 'phase-c-v2-grid');
    if (!mine.length) grid.append(el('p', '현재 임시저장한 홍보자료가 없습니다.', 'empty'));
    mine.forEach(item => grid.append(contentCard(item)));
    section.append(grid);
    target.append(section);
  }

  async function renderRevision(workspace) {
    const target = main();
    document.getElementById('desktop-page-title').textContent = '수정·보완 요청';
    target.replaceChildren(renderIntro('홍보 업무', '수정·보완 요청', '보완 요청을 받은 글만 표시합니다. 카드를 열어 수정본을 만들면 됩니다.'));
    const items = arr(workspace.my_items).filter(item => item.lifecycle === 'needs_revision');
    const section = el('section', null, 'dashboard-section');
    const grid = el('div', null, 'phase-c-v2-grid');
    if (!items.length) grid.append(el('p', '현재 수정·보완 요청이 없습니다.', 'empty'));
    for (const item of items) {
      const card = contentCard(item);
      grid.append(card);
      await addFeedback(card, item);
    }
    section.append(grid);
    target.append(section);
  }

  async function renderEdit(workspace) {
    const target = main();
    const item = arr(workspace.my_items).find(entry => entry.content_id === editingContentId);
    if (!item) { editingContentId = null; return renderRevision(workspace); }
    document.getElementById('desktop-page-title').textContent = '홍보자료 수정';
    target.replaceChildren(renderIntro('홍보 업무', '홍보자료 수정·보완', '이 글만 별도 화면에서 수정합니다. 저장하면 새 수정본으로 이어집니다.'), buildComposer(item));
  }

  async function submitReview(actions, name, args) {
    if (!actions.isConnected || actions.hasAttribute('aria-busy') || actions.querySelector('[data-issue181-review-delete]:disabled')) return;
    const client = app();
    const current = () => actions.isConnected && !actions.closest('[hidden]') && client === app();
    const controls = actions.querySelectorAll('button:enabled');
    actions.setAttribute('aria-busy', 'true');
    controls.forEach(control => { control.disabled = true; });
    try {
      const result = await client.rpc(name, args);
      if (!current()) return;
      if (result?.ok !== true) {
        window.alert('검토 처리 결과를 확인하지 못했습니다. 목록에서 상태를 확인해 주세요.');
        return;
      }
      await openPromotion('review');
    } catch (error) {
      if (current()) window.alert(client.friendlyError?.(error) || '검토 처리 결과를 확인하지 못했습니다. 목록에서 상태를 확인해 주세요.');
    } finally {
      controls.forEach(control => { control.disabled = false; });
      actions.removeAttribute('aria-busy');
    }
  }

  function reviewAction(actions, detail, action) {
    let comment = null;
    let revisit = null;
    if (action === 'changes_requested') {
      comment = window.prompt('보완이 필요한 내용을 구체적으로 적어주세요.', '');
      if (!comment?.trim()) return;
    } else if (action === 'rejected') {
      comment = window.prompt('반려 이유를 적어주세요.', '');
      if (!comment?.trim()) return;
    } else if (action === 'escalate_to_operations') {
      comment = window.prompt('운영총괄에게 전달할 내용을 적어주세요.', '');
      if (!comment?.trim()) return;
    } else if (action === 'escalate_to_ceo') {
      const summary = window.prompt('대표이사에게 전달할 핵심 요약을 적어주세요.', '');
      if (!summary?.trim()) return;
      const reason = window.prompt('대표이사 확인이 필요한 이유를 적어주세요.', '');
      if (!reason?.trim()) return;
      comment = `요약: ${summary.trim()}\n확인 이유: ${reason.trim()}`;
    }
    return submitReview(actions, 'review_promotion_revision', {
      p_content_id: detail.content_id,
      p_action: action,
      p_comment: comment?.trim() || null,
      p_revisit_at: revisit
    });
  }

  function publicationSchedule(raw) {
    if (!raw?.trim()) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) throw new Error('게시 예약일은 YYYY-MM-DD 형식으로 입력해 주세요.');
    return `${raw.trim()}T00:00:00+09:00`;
  }

  async function queuePublication(item) {
    if (!canLeadPublish('promotion.publication')) return;
    try {
      const raw = window.prompt('게시 예약일이 있으면 YYYY-MM-DD로 입력하세요. 지금 공개하려면 비워두세요.', item.requested_publish_date || '');
      if (raw === null) return;
      await app().rpc('queue_promotion_revision', {
        p_content_id: item.content_id,
        p_scheduled_for: publicationSchedule(raw)
      });
      await openPromotion('publication');
    } catch (error) {
      window.alert(app().friendlyError?.(error) || error.message || '공개/예약을 처리하지 못했습니다.');
    }
  }

  async function archivePromotionAsOperations(item, reopen = () => openPromotion('publication')) {
    const reason = window.prompt(`“${item.title || '제목 없음'}” 글을 삭제하는 사유를 입력해 주세요.`, '')?.trim();
    if (!reason) return;
    if (!window.confirm('삭제하면 공개·예약·발행 목록에서 내려가며, 휴지통에서 복원할 수 있습니다. 계속할까요?')) return;
    try {
      await app().rpc('archive_promotion_content', {
        p_content_id: item.content_id,
        p_confirm_title: item.title || '',
        p_reason: reason
      });
      await reopen();
    } catch (error) {
      window.alert(app().friendlyError?.(error) || error.message || '삭제하지 못했습니다.');
    }
  }

  function openPromotionArchiveManager() {
    const api = window.TaejangIssue146?.openPromotionArchive;
    if (typeof api === 'function') return api();
    window.TaejangFeatureHealth?.showFailure?.('홍보글 휴지통 기능');
  }

  async function renderPublication(workspace) {
    const role = workspace.role;
    if (!['promotion_lead', 'operations_manager'].includes(role)) {
      main().replaceChildren(el('p', '발행 현황을 볼 수 있는 권한이 없습니다.', 'message error'));
      return;
    }
    const title = role === 'promotion_lead' ? '발행 관리' : '발행 현황';
    document.getElementById('desktop-page-title').textContent = title;
    const target = main();
    const intro = renderIntro('홈페이지 발행', title, role === 'promotion_lead'
      ? '최종 승인이 끝난 콘텐츠를 지금 공개하거나 게시일을 예약합니다.'
      : '본인이 직접 작성하고 승인이 완료된 글은 공개·예약할 수 있습니다. 다른 작성자의 글은 기존 운영팀장 발행 흐름을 따릅니다.');
    target.replaceChildren(intro);
    if (role === 'operations_manager') {
      const tools = el('div', null, 'quick-links');
      tools.append(button('휴지통·영구삭제', openPromotionArchiveManager, true));
      target.append(tools);
    }
    const loading = el('p', '발행 현황을 불러오고 있습니다.', 'message');
    target.append(loading);
    try {
      const items = arr(await app().rpc('get_promotion_publication_overview'));
      if (!loading.isConnected || route() !== role) return;
      const ownItems = new Map(arr(workspace.my_items).map(item => [item.content_id, item]));
      const section = el('section', null, 'dashboard-section phase-c-publication-page');
      section.append(el('h2', `발행 대상 ${items.length}건`));
      const grid = el('div', null, 'phase-c-v2-grid');
      if (!items.length) grid.append(el('p', '현재 최종 승인된 발행 대상이 없습니다.', 'empty'));

      items.forEach(item => {
        const card = el('article', null, 'dashboard-card phase-c-publication-card');
        const status = item.lifecycle === 'scheduled' ? '예약됨' : item.queue_status === 'queued' ? '발행 대기' : '최종 승인';
        card.append(el('span', status, 'status-label'), el('h3', item.title || '제목 없음'));
        if (item.hero_image_url) {
          const image = document.createElement('img');
          image.src = item.hero_image_url;
          image.alt = `${item.title || '홍보 콘텐츠'} 대표 이미지`;
          image.loading = 'lazy';
          card.append(image);
        }
        if (item.summary) card.append(el('p', item.summary));
        if (item.requested_publish_date) card.append(el('p', `게시 희망일 ${item.requested_publish_date}`));
        if (item.scheduled_for) card.append(el('p', `예약 ${item.scheduled_for}`));
        const actions = el('div', null, 'quick-links');
        if (role === 'promotion_lead' && item.queue_status !== 'queued' && item.lifecycle !== 'scheduled') {
          const queue = button('공개/예약 설정', () => queuePublication(item));
          bindPublicationControls(queue, () => { queue.hidden = !canLeadPublish('promotion.publication'); });
          actions.append(queue);
        }
        if (role === 'operations_manager' && ownItems.get(item.content_id)?.operations_owned_publication === true && ownItems.get(item.content_id)?.is_owner === true && item.lifecycle === 'approved') {
          const actualDate = input('date');
          actions.append(button('바로 공개', async () => {
            try { await app().rpc('queue_operations_owned_promotion', { p_content_id: item.content_id, p_scheduled_for: null }); await openPromotion('publication'); }
            catch (error) { window.alert(app().friendlyError?.(error) || error.message); }
          }));
          actions.append(field('실제 예약일', actualDate), button('예약 공개', async () => {
            if (!actualDate.value || new Date(publicationSchedule(actualDate.value)).getTime() <= Date.now()) { window.alert('실제 예약일은 미래 날짜로 선택해 주세요.'); return; }
            try { await app().rpc('queue_operations_owned_promotion', { p_content_id: item.content_id, p_scheduled_for: publicationSchedule(actualDate.value) }); await openPromotion('publication'); }
            catch (error) { window.alert(app().friendlyError?.(error) || error.message); }
          }));
        }
        if (role === 'operations_manager') {
          actions.append(button('삭제', () => archivePromotionAsOperations(item), true));
        }
        const previewLink = document.createElement('a');
        previewLink.href = '../promotion-preview/';
        previewLink.className = 'button button-quiet';
        previewLink.textContent = '공개 결과 경로 확인';
        actions.append(previewLink);
        card.append(actions);
        grid.append(card);
      });
      section.append(grid);
      if (role === 'operations_manager') {
        const tools = el('div', null, 'quick-links');
        tools.append(button('휴지통·영구삭제', openPromotionArchiveManager, true));
        target.replaceChildren(intro, tools, section);
      } else {
        target.replaceChildren(intro, section);
      }
    } catch (error) {
      if (!loading.isConnected || route() !== role) return;
      target.replaceChildren(intro, el('p', app().friendlyError?.(error) || '발행 현황을 불러오지 못했습니다.', 'message error'));
    }
  }

  async function renderLeadEdit(detail, feedback) {
    const target = main();
    const review = target.firstElementChild;
    if (await window.TaejangLoadArticleEditor?.() === false || target.firstElementChild !== review) return;
    document.getElementById('desktop-page-title').textContent = '홍보자료 직접 수정';
    target.replaceChildren(buildComposer(detail, { leadReview: true, feedback }));
  }

  async function reviewCard(item, workspace) {
    const client = app();
    async function read(name) {
      try { return await client.rpc(name, { p_content_id: item.content_id }); }
      catch { return null; } // Keep the workspace summary if a supplementary read fails.
    }
    const [reviewDetail, handoff] = await Promise.all([
      read('get_promotion_review_detail'),
      workspace.role === 'promotion_lead' ? read('get_promotion_review_handoff') : null
    ]);
    const detail = reviewDetail || item;
    const card = el('article', null, 'dashboard-card phase-c-v2-card');
    const meta = reviewPublicationMeta(detail);
    meta.append(el('span', handoff ? '운영총괄 보완 요청' : `${STAGE_LABELS[detail.stage] || '검토'} 단계`, `phase-c-review-source${handoff ? ' returned' : ''}`));
    card.append(meta, el('h3', detail.title || item.title || '제목 없음'));
    if (detail.requested_publish_date) card.append(el('p', `게시 희망일 ${detail.requested_publish_date}`));
    if (handoff?.comment) card.append(el('p', `운영총괄 보완 의견\n${handoff.comment}`, 'phase-c-review-note'));
    if (detail.previous_stage_comment) card.append(el('p', `이전 검토 의견\n${detail.previous_stage_comment}`, 'phase-c-review-note'));
    const actions = el('div', null, 'quick-links');
    actions.append(button('미리보기', () => {
      main().querySelector('.promotion-preview-panel:not(.promotion-preview-live)')?.remove();
      main().querySelector('.dashboard-intro')?.after(previewCard(detail, { review: true }));
    }, true));

    if (workspace.role === 'promotion_lead' && item.operations_owned_publication === true) {
      actions.append(button('보완 요청', () => reviewAction(actions, detail, 'changes_requested'), true));
      actions.append(button(detail.required_stage === 'ceo' ? '검토 완료·대표이사 확인' : '검토 완료', () => reviewAction(actions, detail, 'approve')));
    } else if (workspace.role === 'promotion_lead') {
      if (reviewDetail?.revision_id) {
        const isOwner = arr(workspace.my_items).some(row => row.content_id === item.content_id && row.is_owner === true);
        actions.append(button('직접 수정', () => renderLeadEdit({ ...detail, is_owner: isOwner }, handoff?.comment), true));
      }
      if (handoff) {
        actions.append(button('홍보직원에게 보완 전달', () => {
          const comment = window.prompt('직원에게 전달할 보완 내용을 적어주세요.', handoff.comment || '');
          if (!comment?.trim()) return;
          return submitReview(actions, 'review_promotion_revision', {
            p_content_id: detail.content_id, p_action: 'changes_requested', p_comment: comment.trim(), p_revisit_at: null
          });
        }, true));
      } else {
        actions.append(button('보완 요청', () => reviewAction(actions, detail, 'changes_requested'), true));
        if (detail.required_stage === 'lead') {
          actions.append(button('최종 승인', () => reviewAction(actions, detail, 'approve')));
          actions.append(button('운영총괄 상신', () => reviewAction(actions, detail, 'escalate_to_operations'), true));
        } else {
          actions.append(button('승인·운영총괄 검토', () => reviewAction(actions, detail, 'approve')));
        }
      }
    } else if (workspace.role === 'operations_manager') {
      const requiredStage = detail.minimum_review_stage ?? item.required_stage;
      const approvalLabel = requiredStage === 'ceo' ? '승인·대표이사 검토' : '최종 승인·홈페이지 즉시 공개';
      actions.append(button(approvalLabel, () => {
        if (requiredStage !== 'ceo' && !window.confirm(`“${detail.title || item.title || '제목 없음'}”\n\n이 글을 지금 홈페이지에 공개할까요?`)) return;
        return reviewAction(actions, detail, 'approve');
      }));
      actions.append(button('운영팀장에게 보완 요청', () => {
        const comment = window.prompt('운영팀장에게 내려보낼 보완 내용을 적어주세요.', '');
        if (!comment?.trim()) return;
        return submitReview(actions, 'request_promotion_changes_via_lead', {
          p_content_id: detail.content_id, p_comment: comment.trim()
        });
      }, true));
      if (requiredStage !== 'ceo') {
        actions.append(button('대표이사 상신', () => reviewAction(actions, detail, 'escalate_to_ceo'), true));
      }
      actions.append(button('검토 보류', () => reviewAction(actions, detail, 'on_hold'), true));
    } else {
      actions.append(button('최종 승인', () => reviewAction(actions, detail, 'approve')));
      actions.append(button('보완 요청', () => reviewAction(actions, detail, 'changes_requested'), true));
      actions.append(button('반려', () => reviewAction(actions, detail, 'rejected'), true));
      actions.append(button('검토 보류', () => reviewAction(actions, detail, 'on_hold'), true));
    }
    if (workspace.role === 'promotion_lead') {
      window.TaejangIssue181PromotionLiveUx?.attachReviewDelete?.(actions, item, handoff);
    }
    card.append(actions);
    return card;
  }

  async function renderReview(workspace) {
    const target = main();
    const title = workspace.role === 'promotion_lead' ? '홍보 검토' : workspace.role === 'operations_manager' ? '홍보 승인 검토' : '대표이사 홍보 검토';
    document.getElementById('desktop-page-title').textContent = title;
    const owner = app();
    const intro = renderIntro('홍보 업무', title, workspace.role === 'promotion_lead'
      ? '검토할 글의 내용과 상신 직원을 확인해 주세요. 공개와 예약은 별도 발행 관리에서 진행합니다.'
      : '현재 검토해야 할 건만 카드로 표시합니다.');
    const grid = el('section', null, 'phase-c-v2-grid');
    target.replaceChildren(intro, grid);
    const items = arr(workspace.review_items);
    if (!items.length) grid.append(el('p', '현재 검토 대기 안건이 없습니다.', 'empty'));
    // Two cards at a time, in workspace order. Optional names have their own
    // two-request limit so a slow name lookup never holds up the next cards.
    const batchSize = 2;
    let names = Promise.resolve();
    for (let start = 0; start < items.length; start += batchSize) {
      const batch = items.slice(start, start + batchSize);
      const cards = await Promise.all(batch.map(item => reviewCard(item, workspace)));
      if (!grid.isConnected || owner !== app()) return;
      grid.append(...cards);
      if (workspace.role === 'promotion_lead' && start < 20) {
        const previousNames = names;
        names = Promise.all(cards.slice(0, 20 - start).map((card, index) =>
          window.TaejangIssue207Ux?.decorateReviewSubmitter?.(card, batch[index].content_id, previousNames)
        ));
      }
    }

    const heldItems = arr(workspace.held_items);
    const heldSection = el('section', null, 'dashboard-section');
    heldSection.append(el('h2', '검토 보류'));
    const heldGrid = el('div', null, 'phase-c-v2-grid');
    if (!heldItems.length) {
      heldGrid.append(el('p', '현재 검토 보류한 안건이 없습니다.', 'empty'));
    } else {
      heldItems.forEach(item => {
        const card = el('article', null, 'dashboard-card phase-c-v2-card promotion-card');
        card.append(el('span', '검토 보류', 'status-label'), el('h3', item.title || '제목 없음'));
        if (item.decision_comment) card.append(el('p', `보류 메모: ${item.decision_comment}`, 'phase-c-review-note'));
        if (item.held_at) card.append(el('p', `보류 ${new Date(item.held_at).toLocaleString('ko-KR')}`, 'help'));
        const actions = el('div', null, 'quick-links');
        actions.append(button('검토 재개', () =>
          submitReview(actions, 'resume_promotion_review', { p_content_id: item.content_id })
        ));
        card.append(actions);
        heldGrid.append(card);
      });
    }
    heldSection.append(heldGrid);
    target.append(heldSection);
  }

  async function openPromotion(mode = 'review') {
    closeSidebar();
    currentMode = mode;
    const target = main();
    const owner = app();
    if (!target || !canAny(['promotion.write', 'promotion.review_lead', 'promotion.review_operations', 'promotion.review_ceo'], PROMOTION_ROLES.has(route()))) return;
    target.hidden = false;
    target.classList.add('phase-c-v2');
    const loading = el('p', '홍보 업무를 불러오고 있습니다.', 'message');
    target.replaceChildren(loading);
    try {
      const workspace = await owner.rpc('get_my_promotion_workspace');
      if (!loading.isConnected || owner !== app()) return;
      const canWrite = can('promotion.write', WRITE_ROLES.has(workspace.role));
      const canEditOwn = can('promotion.edit_own', WRITE_ROLES.has(workspace.role));
      const canReview = canAny(['promotion.review_lead', 'promotion.review_operations', 'promotion.review_ceo'], REVIEW_ROLES.has(workspace.role));
      if (mode === 'publication') return renderPublication(workspace);
      if (mode === 'revision' && canEditOwn) return renderRevision(workspace);
      const editing = mode === 'edit' && canEditOwn;
      if (!editing && !(mode === 'write' && canWrite) && canReview) return renderReview(workspace);
      if (await window.TaejangLoadArticleEditor?.() === false || !loading.isConnected) {
        loading.remove();
        return;
      }
      return editing ? renderEdit(workspace) : renderWrite(workspace);
    } catch (error) {
      if (!loading.isConnected || owner !== app()) return;
      target.replaceChildren(el('p', app().friendlyError?.(error) || '홍보 업무를 불러오지 못했습니다.', 'message error'));
    }
  }

  function navButton(label, handler, key) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.dataset.phaseCV2Nav = key;
    node.addEventListener('click', () => { closeSidebar(); handler(); });
    return node;
  }

  function replaceButton(nav, label, handler, key) {
    const current = [...nav.querySelectorAll('button')].find(node => node.textContent.trim() === label);
    if (!current) return null;
    if (current.dataset.phaseCV2Nav) return current;
    const replacement = navButton(label, handler, key);
    current.replaceWith(replacement);
    return replacement;
  }

  function syncNavigation() {
    // Sidebar structure is owned exclusively by dashboard-shell; feature modules do not mutate it.
  }

  function syncDashboardActions() {
    const target = main();
    const currentRoute = route();
    if (!target) return;
    const heading = target.querySelector('.dashboard-intro h2')?.textContent || '';
    if (!heading.includes('대시보드')) return;
    if (currentRoute === 'promotion_staff') {
      const revisionCard = [...target.querySelectorAll('.dashboard-card')].find(node => node.querySelector('h3')?.textContent.trim() === '수정·보완 요청');
      const action = revisionCard?.querySelector('button');
      if (action && !action.dataset.phaseCV2Dashboard) {
        const replacement = button(action.textContent.trim() || '보완 내용 확인', () => openPromotion('revision'), true);
        replacement.dataset.phaseCV2Dashboard = '1';
        action.replaceWith(replacement);
      }
      const writeCard = [...target.querySelectorAll('.dashboard-card')].find(node => node.querySelector('h3')?.textContent.trim() === '홍보자료 작성');
      const writeAction = writeCard?.querySelector('button');
      if (writeAction && !writeAction.dataset.phaseCV2Dashboard) {
        const replacement = button(writeAction.textContent.trim() || '홍보 작성 열기', () => openPromotion('write'), true);
        replacement.dataset.phaseCV2Dashboard = '1';
        writeAction.replaceWith(replacement);
      }
    }
    if (currentRoute === 'promotion_lead') {
      [...target.querySelectorAll('.dashboard-card')].forEach(card => {
        const title = card.querySelector('h3')?.textContent.trim();
        const action = card.querySelector('button');
        if (!action || action.dataset.phaseCV2Dashboard) return;
        if (title === '홍보 검토 대기') {
          const replacement = button(action.textContent.trim(), () => openPromotion('review'), true);
          replacement.dataset.phaseCV2Dashboard = '1'; action.replaceWith(replacement);
        }
        if (title === '홍보자료 직접 작성') {
          const replacement = button(action.textContent.trim(), () => openPromotion('write'), true);
          replacement.dataset.phaseCV2Dashboard = '1'; action.replaceWith(replacement);
        }
      });
    }
  }

  function syncAll() {
    syncDashboardActions();
  }

  injectStyles();

  document.addEventListener('taejang-open-promotion-workspace', event => {
    event.stopImmediatePropagation();
    openPromotion(event.detail?.mode || 'review');
  }, true);

  document.addEventListener('taejang-app-ready', () => setTimeout(syncAll, 120));
  document.addEventListener('taejang-dashboard-refresh', () => setTimeout(syncAll, 160));

  window.TaejangPromotionWorkspaceV2Api = { openPromotion, uploadImage, importOfficialPhotoForBackfill, withPhotoDeadline };
})();
