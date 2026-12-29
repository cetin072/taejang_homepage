(() => {
  'use strict';

  const ELIGIBLE_ROLES = new Set(['promotion_lead', 'operations_manager']);
  const TYPE_LABELS = {
    homepage_article: '태장 소식',
    external_content: '외부 기사·콘텐츠',
    press_release: '보도자료'
  };
  const STATUS_LABELS = {
    pending: '승인 대기',
    changes_requested: '보완 요청',
    rejected: '반려',
    approved: '승인 완료'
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

  const app = () => window.TaejangApp;
  const route = () => app()?.getRoute?.();
  const main = () => document.getElementById('dashboard-main');
  const arr = value => Array.isArray(value) ? value : [];
  const el = (tag, value, className) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined && value !== null) node.textContent = value;
    return node;
  };
  const button = (label, handler, quiet = false) => {
    const node = el('button', label, `button${quiet ? ' button-quiet' : ''}`);
    node.type = 'button';
    node.addEventListener('click', handler);
    return node;
  };
  const field = (label, control, help = '') => {
    const wrap = document.createElement('label');
    wrap.append(el('span', label));
    if (help) wrap.append(el('small', help, 'field-help'));
    wrap.append(control);
    return wrap;
  };
  const friendly = (error, fallback) => app()?.friendlyError?.(error) || error?.message || fallback;

  function closeSidebar() {
    document.getElementById('desktop-app-shell')?.classList.remove('sidebar-open');
    document.getElementById('sidebar-toggle')?.setAttribute('aria-expanded', 'false');
  }

  function setPage(title, copy) {
    closeSidebar();
    const target = main();
    if (!target) return null;
    document.getElementById('desktop-page-title').textContent = title;
    const intro = document.createElement('header');
    intro.className = 'dashboard-intro';
    intro.append(el('p', '소식·기록 관리', 'eyebrow'), el('h2', title), el('p', copy));
    target.hidden = false;
    target.classList.add('phase-c-v2');
    target.replaceChildren(intro);
    return target;
  }

  function formatDate(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
    }).format(date);
  }

  function within24Hours(value) {
    if (!value) return false;
    const time = new Date(value).getTime();
    return Number.isFinite(time) && time > Date.now() - 24 * 60 * 60 * 1000;
  }

  async function fetchPublicDetail(contentId) {
    try {
      const response = await fetch(`../.netlify/functions/public-promotion-feed?id=${encodeURIComponent(contentId)}&format=json`, {
        credentials: 'same-origin', cache: 'no-store'
      });
      if (!response.ok) return null;
      const data = await response.json();
      return data?.item || null;
    } catch {
      return null;
    }
  }

  function publicationContext(source) {
    const client = app();
    const role = route();
    return () => source.isConnected && !main()?.hidden && app() === client && route() === role;
  }

  function guardedUpdate(send, failure, success) {
    return async event => {
      const source = event.currentTarget;
      const group = source.closest('article, form');
      if (!group || !group.isConnected || group.hasAttribute('aria-busy') || source.disabled) return;
      const current = publicationContext(source);
      const controls = group.querySelectorAll('button:enabled, input:enabled, textarea:enabled, select:enabled');
      const label = source.textContent;
      group.setAttribute('aria-busy', 'true');
      controls.forEach(control => { control.disabled = true; });
      source.textContent = label + ' 중…';
      try {
        const result = await send();
        if (result === false || !current()) return;
        if (result?.ok !== true) {
          window.alert('처리 결과를 확인하지 못했습니다. 목록에서 상태를 확인해 주세요.');
          return;
        }
        if (result.requires_code_apply) window.alert('수정안을 승인했습니다. 원본 사이트에 반영해야 공개됩니다.');
        else if (success) window.alert(success);
        await openPublicationAdmin();
      } catch (error) {
        if (current()) window.alert(friendly(error, failure));
      } finally {
        controls.forEach(control => { control.disabled = false; });
        group.removeAttribute('aria-busy');
        source.textContent = label;
      }
    };
  }

  function archiveRecent(item) {
    const reason = window.prompt(`“${item.title}” 글을 공개 후 24시간 안에 내리는 이유를 적어주세요.`, '')?.trim();
    if (!reason) return false;
    if (!window.confirm('공개 목록에서 내립니다. 원문과 감사기록은 복원 가능하게 보존됩니다. 계속할까요?')) return false;
    return app().rpc('lead_archive_recent_promotion_content', { p_content_id: item.content_id, p_reason: reason });
  }

  function archiveAsOperations(item) {
    const reason = window.prompt(`“${item.title || '제목 없음'}” 글을 삭제하는 사유를 입력해 주세요.`, '')?.trim();
    if (!reason) return false;
    if (!window.confirm('삭제하면 사용자 화면과 발행 목록에서 내려가고, 휴지통에서 복원할 수 있습니다. 계속할까요?')) return false;
    return app().rpc('archive_promotion_content', {
      p_content_id: item.content_id,
      p_confirm_title: item.title || '',
      p_reason: reason
    });
  }

  function openArchiveManager() {
    const api = window.TaejangIssue146?.openPromotionArchive;
    if (typeof api === 'function') return api();
    window.TaejangFeatureHealth?.showFailure?.('홍보글 휴지통 기능');
  }

  async function submitChangeRequest(payload) {
    return app().rpc('create_public_content_change_request', payload);
  }

  async function openMissingPhotoCorrection(item) {
    const target = setPage('발행글 누락 사진 보완',
      '기존 사진이 없는 공개글에 실제 승인 사진 한 장만 추가합니다. 원문·게시일·이전 승인 이력은 보존되며 운영총괄의 정정 기록이 남습니다.');
    if (!target) return;
    const current = publicationContext(target.firstElementChild);

    let detail;
    try {
      detail = await app().rpc('get_operations_missing_promotion_photo', { p_content_id: item.content_id });
      if (!current()) return;
      if (!detail?.revision_id || detail.public_media_count !== 0) throw new Error('누락 사진 대상이 아니거나 최근 수정된 글입니다.');
    } catch (error) {
      if (!current()) return;
      target.append(el('p', friendly(error, '사진 보완 대상을 불러오지 못했습니다.'), 'message error'),
        button('목록으로', openPublicationAdmin, true));
      return;
    }

    const section = el('section', null, 'dashboard-section promotion-composer');
    const form = document.createElement('form');
    form.className = 'phase-c-board-form app-authoring';
    form.addEventListener('submit', event => event.preventDefault());
    form.append(el('h3', detail.title || item.title || '홍보글'));
    if (detail.external_url) {
      const source = el('p', '원본 링크: ' + detail.external_url, 'field-help');
      source.style.overflowWrap = 'anywhere';
      form.append(source);
    }

    const photoInput = document.createElement('input');
    photoInput.type = 'file';
    photoInput.accept = 'image/jpeg,image/png,image/webp';
    const alt = document.createElement('input');
    alt.maxLength = 300;
    alt.value = (detail.title || '태장 소식') + ' 대표사진';
    const reason = document.createElement('textarea');
    reason.rows = 2;
    reason.maxLength = 300;
    reason.value = '발행글 누락 대표사진 보완';
    const accepted = document.createElement('input');
    accepted.type = 'checkbox';
    const acknowledgment = field('사진이 이 게시물의 내용과 일치하고, 공개 사용권 및 인물 사진 동의를 확인했습니다.', accepted);
    const status = el('p', '대표사진 파일을 선택해 주세요.', 'phase-c-upload-status');
    status.setAttribute('role', 'status');
    const preview = document.createElement('img');
    preview.alt = '등록 예정 대표사진 미리보기';
    preview.hidden = true;
    preview.style.cssText = 'display:block;max-width:100%;max-height:340px;object-fit:contain;margin:12px 0;border-radius:10px';
    preview.style.display = 'none';
    let imageUrl = '';
    let imageReady = false;
    let busy = false;
    const save = button('사진 보완 확정', async () => {
      if (busy || !imageUrl || !imageReady || !accepted.checked) return;
      busy = true;
      syncSave();
      try {
        await preview.decode();
        if (!current()) return;
        if (!window.confirm('선택한 사진 한 장을 기존 발행글에 추가합니다. 승인 이력과 게시일은 보존됩니다. 계속할까요?')) return;
        await app().rpc('operations_add_missing_promotion_photo', {
          p_content_id: detail.content_id,
          p_expected_revision_id: detail.revision_id,
          p_photo_url: imageUrl,
          p_photo_alt: alt.value.trim() || '태장 홍보글 대표사진',
          p_reason: reason.value.trim(),
          p_confirm_source: accepted.checked
        });
        if (!current()) return;
        window.alert('대표사진이 등록되었습니다. 공개 페이지의 본문·목록·공유 이미지에서 확인할 수 있습니다.');
        await openPublicationAdmin();
      } catch (error) {
        status.textContent = error?.message?.includes('PROMOTION_PUBLIC_EDIT_REVISION_CONFLICT')
          ? '다른 수정본이 먼저 저장되었습니다. 현재 입력은 유지됩니다. 목록에서 최신 글을 다시 확인해 주세요.'
          : friendly(error, '사진 보완을 반영하지 못했습니다. 선택한 사진은 유지됩니다.');
      } finally {
        busy = false;
        syncSave();
      }
    });
    function syncSave() {
      photoInput.disabled = busy;
      for (const action of photoActions.children) action.disabled = busy;
      save.disabled = busy || !imageUrl || !imageReady || !accepted.checked || !reason.value.trim();
    }
    function selectPhoto(url, description) {
      imageUrl = url;
      imageReady = false;
      preview.alt = description || '등록 예정 대표사진';
      preview.style.display = '';
      preview.onload = () => {
        imageReady = preview.naturalWidth > 0;
        status.textContent = imageReady
          ? '사진이 정상 표시됩니다. 내용·사용권 확인 후 확정할 수 있습니다.'
          : '사진을 읽지 못했습니다. 다른 사진을 선택해 주세요.';
        syncSave();
      };
      preview.onerror = () => {
        imageReady = false;
        status.textContent = '사진을 열 수 없습니다. 다른 사진을 선택해 주세요.';
        syncSave();
      };
      preview.src = url;
      preview.hidden = false;
      syncSave();
    }

    photoInput.addEventListener('change', async () => {
      const file = photoInput.files?.[0];
      if (!file || busy) return;
      photoInput.value = '';
      busy = true;
      syncSave();
      status.textContent = '태장 공개 사진 보관함에 업로드하고 있습니다.';
      try {
        const uploader = window.TaejangPromotionWorkspaceV2Api?.uploadImage;
        if (typeof uploader !== 'function') throw new Error('기존 사진 업로드 기능을 불러오지 못했습니다.');
        const url = await window.TaejangPromotionWorkspaceV2Api.withPhotoDeadline(
          ({ signal }) => uploader(file, { signal }));
        if (!current() || !form.isConnected) return;
        alt.value = file.name.replace(/\.[^.]+$/, '').slice(0, 300);
        selectPhoto(url, alt.value);
      } catch (error) {
        status.textContent = friendly(error, '사진 업로드에 실패했습니다. 다시 선택해 주세요.');
      } finally {
        busy = false;
        syncSave();
      }
    });
    const photoActions = document.createElement('div');
    photoActions.className = 'quick-links';
    if (/^https:\/\/(?:m\.)?blog\.naver\.com\/taejang-official\/\d+/.test(detail.external_url || '')) {
      photoActions.append(button('태장 공식 블로그 사진 가져오기', async () => {
        if (busy) return;
        busy = true;
        syncSave();
        status.textContent = '공식 블로그의 실제 사진 데이터를 확인하고 있습니다.';
        try {
          const importer = window.TaejangPromotionWorkspaceV2Api?.importOfficialPhotoForBackfill;
          if (typeof importer !== 'function') throw new Error('공식 블로그 사진 가져오기 기능을 확인할 수 없습니다.');
          const result = await window.TaejangPromotionWorkspaceV2Api.withPhotoDeadline(
            controller => importer(detail.external_url, controller));
          if (!current() || !form.isConnected) return;
          alt.value = result.alt;
          selectPhoto(result.url, result.alt);
        } catch (error) {
          status.textContent = friendly(error, '원본 사진을 가져오지 못했습니다.') +
            ' 원본 접근 제한이 있다면 태장 보유 사진 파일을 직접 추가해 주세요.';
        } finally {
          busy = false;
          syncSave();
        }
      }, true));
    }
    // An existing, approved, first-store opening-ceremony photo is reused only
    // for that same specific publication. Other press stories require own media.
    if (item.content_id === '76000275-af2c-4484-802a-bb84fec2956c') {
      photoActions.append(button('승인된 개소식 사진 사용', () => {
        selectPhoto('https://taejang.co.kr/assets/images/archive/opening-ceremony.webp',
          '경남형 장애인 동행일자리 1호점 개소식');
        alt.value = '경남형 장애인 동행일자리 1호점 개소식';
      }, true));
    }

    form.append(field('실제 사진 파일', photoInput, '자동 대체 로고가 아닌 해당 글의 실제 사진만 등록합니다.'),
      photoActions, preview, status, field('사진 설명', alt),
      field('수정 사유', reason), acknowledgment);
    accepted.addEventListener('change', syncSave);
    reason.addEventListener('input', syncSave);
    syncSave();
    form.append(save, button('취소', openPublicationAdmin, true));
    section.append(form);
    target.append(section);
  }

  async function openChangeForm(item, direct, operations = false) {
    const target = setPage(operations ? '게시글 수정' : direct ? '기존 글 수정' : '기존 글 수정 요청', operations
      ? '제목·요약·본문과 사진 캡션을 정정합니다. 최초 게시일, 주소, 첨부 사진과 이전 원문은 보존됩니다.' : direct
      ? '공개 후 24시간 이내 플랫폼 작성 글만 운영팀장이 직접 수정합니다. 수정 이력과 감사기록은 보존됩니다.'
      : '공개 후 24시간이 지난 글은 삭제하지 않고 운영총괄에게 수정 요청만 상신합니다.');
    if (!target) return;

    const current = publicationContext(target.firstElementChild);
    if (await window.TaejangLoadArticleEditor?.() === false || !current()) return;
    let detail;
    if (operations) {
      try {
        detail = await app().rpc('get_operations_public_promotion_edit', { p_content_id: item.content_id });
        if (!current()) return;
      } catch (error) {
        if (!current()) return;
        target.append(el('p', friendly(error, '수정할 글을 불러오지 못했습니다.'), 'message error'));
        target.append(button('목록으로', openPublicationAdmin, true));
        return;
      }
      if (!detail?.revision_id || !Array.isArray(detail.public_media)) {
        target.append(el('p', '현재 글과 첨부 사진을 확인할 수 없습니다. 목록에서 다시 열어 주세요.', 'message error'));
        target.append(button('목록으로', openPublicationAdmin, true));
        return;
      }
    } else {
      detail = item?.content_id ? await fetchPublicDetail(item.content_id) : null;
    }
    if (!current()) return;
    if (item.lifecycle === 'published' && !Array.isArray(detail?.public_media)) {
      target.append(el('p', '현재 글과 사진을 불러오지 못했습니다. 목록에서 다시 열어 주세요.', 'message error'),
        button('목록으로', openPublicationAdmin, true));
      return;
    }
    const form = document.createElement('form');
    form.className = 'phase-c-board-form app-authoring';
    form.addEventListener('submit', event => event.preventDefault());

    const title = document.createElement('input');
    title.maxLength = operations ? 160 : 500;
    title.value = detail?.title || item?.title || '';
    const summary = document.createElement('textarea');
    summary.rows = 4;
    summary.maxLength = operations ? 500 : 4000;
    summary.value = detail?.summary || item?.summary || '';
    const body = document.createElement('textarea');
    body.rows = 9;
    body.maxLength = 30000;
    body.value = detail?.public_body || '';
    const reason = document.createElement('textarea');
    reason.rows = 3;
    reason.maxLength = operations ? 300 : 1000;
    if (operations) reason.value = '게시 후 문구 정정';
    let saving = false;

    form.append(field('제목', title), field('요약', summary),
      field('본문', body, '본문의 사진 바로 아래에서 사진 캡션을 수정할 수 있습니다.'), field('수정 사유', reason));
    globalThis.TaejangArticleEditor?.mount(body, {
      getMedia: () => arr(detail?.public_media), getTitle: () => title.value, item: detail
    });
    form.append(button(direct ? '수정 반영' : '운영총괄에게 수정 요청', async () => {
      if (saving) return;
      if (globalThis.TaejangArticleEditor && !globalThis.TaejangArticleEditor.valid(body)) return;
      if (!operations && !reason.value.trim()) {
        window.alert('수정 사유를 적어주세요.');
        return;
      }
      saving = true;
      form.querySelectorAll('button').forEach(node => { node.disabled = true; });
      try {
        if (operations) {
          await app().rpc('operations_update_public_promotion_text', {
            p_content_id: item.content_id,
            p_expected_revision_id: detail.revision_id,
            p_title: title.value.trim(),
            p_summary: summary.value.trim() || null,
            p_public_body: body.value.trim() || null,
            p_reason: reason.value.trim() || '게시 후 문구 정정'
          });
          if (!current()) return;
          window.alert('게시글 수정이 반영되었습니다. 목록의 공개 화면에서 확인할 수 있습니다.');
        } else if (direct) {
          await app().rpc('lead_update_recent_promotion_content', {
            p_content_id: item.content_id,
            p_title: title.value.trim(),
            p_summary: summary.value.trim() || null,
            p_public_body: body.value.trim() || null,
            p_reason: reason.value.trim()
          });
        } else {
          await submitChangeRequest({
            p_target_kind: 'promotion',
            p_target_key: item.content_id,
            p_current_title: item.title || null,
            p_current_summary: item.summary || null,
            p_proposed_title: title.value.trim() || null,
            p_proposed_summary: summary.value.trim() || null,
            p_proposed_body: body.value.trim() || null,
            p_reason: reason.value.trim(),
            p_published_at: item.published_at || null
          });
        }
        if (current()) await openPublicationAdmin();
      } catch (error) {
        if (!current()) return;
        window.alert(error?.message?.includes('PROMOTION_PUBLIC_EDIT_REVISION_CONFLICT')
          ? '다른 사람이 먼저 수정했습니다. 입력 내용은 유지됩니다. 목록에서 최신 글을 다시 불러와 내용을 비교해 주세요.'
          : friendly(error, '수정 내용을 저장하지 못했습니다.'));
      } finally {
        saving = false;
        form.querySelectorAll('button').forEach(node => { node.disabled = false; });
      }
    }), button(operations ? '취소' : '목록으로', openPublicationAdmin, true));

    const section = document.createElement('section');
    section.className = 'dashboard-section promotion-composer';
    section.append(form);
    target.append(section);
  }

  function manualArchiveRequestForm() {
    const section = document.createElement('section');
    section.className = 'dashboard-section';
    section.append(el('h2', '기타 공개글 수정 요청'));
    section.append(el('p', '이 목록에 표시되지 않는 공개 글도 수정 요청할 수 있습니다. ‘공개 소식·기록’에서 해당 글의 주소를 확인한 뒤, 수정할 내용과 이유를 작성하여 운영총괄에게 요청해 주세요.', 'help'));

    const openArchive = document.createElement('a');
    openArchive.href = '../archive.html';
    openArchive.target = '_blank';
    openArchive.rel = 'noopener noreferrer';
    openArchive.className = 'button button-quiet';
    openArchive.textContent = '전체 소식·기록 열기';
    section.append(openArchive);

    const form = document.createElement('form');
    form.className = 'phase-c-board-form app-authoring';
    form.addEventListener('submit', event => event.preventDefault());
    const url = document.createElement('input'); url.placeholder = '예: https://taejang.co.kr/archive.html#...'; url.maxLength = 2000;
    const currentTitle = document.createElement('input'); currentTitle.maxLength = 500;
    const nextTitle = document.createElement('input'); nextTitle.maxLength = 500;
    const nextSummary = document.createElement('textarea'); nextSummary.rows = 3; nextSummary.maxLength = 4000;
    const nextBody = document.createElement('textarea'); nextBody.rows = 6; nextBody.maxLength = 30000;
    const reason = document.createElement('textarea'); reason.rows = 3; reason.maxLength = 1000;
    form.append(
      field('공개 글 주소', url),
      field('현재 제목', currentTitle),
      field('수정 제목', nextTitle),
      field('수정 요약', nextSummary),
      field('수정 본문 또는 요청 내용', nextBody),
      field('수정 사유', reason)
    );
    form.append(button('운영총괄에게 수정 요청', guardedUpdate(() => {
      if (!url.value.trim() || !reason.value.trim()) {
        window.alert('공개 글 주소와 수정 사유를 입력해 주세요.');
        return false;
      }
      if (!nextTitle.value.trim() && !nextSummary.value.trim() && !nextBody.value.trim()) {
        window.alert('수정할 제목, 요약, 본문 또는 요청 내용 중 하나를 입력해 주세요.');
        return false;
      }
      return submitChangeRequest({
        p_target_kind: 'archive',
        p_target_key: url.value.trim(),
        p_current_title: currentTitle.value.trim() || null,
        p_current_summary: null,
        p_proposed_title: nextTitle.value.trim() || null,
        p_proposed_summary: nextSummary.value.trim() || null,
        p_proposed_body: nextBody.value.trim() || null,
        p_reason: reason.value.trim(),
        p_published_at: null
      });
    }, '수정 요청을 보내지 못했습니다.', '운영총괄에게 수정 요청을 보냈습니다.')));
    section.append(form);
    return section;
  }

  function reviewChangeRequest(request, action) {
    return guardedUpdate(() => {
      let comment = null;
      if (action === 'reject') {
        comment = window.prompt('반려 이유를 적어주세요.', '')?.trim();
        if (!comment) return false;
      }
      return app().rpc('review_public_content_change_request', {
        p_request_id: request.id, p_action: action, p_comment: comment
      });
    }, '수정 요청을 처리하지 못했습니다.');
  }

  function requestCard(request, isOperations) {
    const card = document.createElement('article');
    card.className = 'dashboard-card phase-c-v2-card';
    card.append(el('span', `${request.target_kind === 'promotion' ? '플랫폼 글' : '기타 공개글'} · ${STATUS_LABELS[request.status] || request.status}`, 'status-label'));
    card.append(el('h3', request.current_title || request.target_key || '수정 요청'));
    if (request.requested_by_name) card.append(el('p', `요청자: ${request.requested_by_name}`, 'help'));
    if (request.reason) card.append(el('p', `사유: ${request.reason}`));
    if (request.proposed_title) card.append(el('p', `수정 제목: ${request.proposed_title}`));
    if (request.decision_comment) card.append(el('p', `검토 의견: ${request.decision_comment}`, 'help'));
    if (isOperations && request.status === 'pending') {
      const actions = document.createElement('div');
      actions.className = 'quick-links';
      actions.append(
        button('승인', reviewChangeRequest(request, 'approve')),
        button('반려', reviewChangeRequest(request, 'reject'), true)
      );
      card.append(actions);
    }
    return card;
  }

  function editorialControls(item, items) {
    const form = el('form', null, 'app-authoring promotion-editorial-controls');
    const original = item.editorial_slot ?? null;
    const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = original !== null;
    const toggle = el('label', null, 'promotion-editorial-toggle');
    toggle.append(checkbox, el('span', '기획기사로 상단에 고정'));
    const order = document.createElement('select');
    for (let slot = 1; slot <= 4; slot++) {
      const occupant = items.find(other => other.editorial_slot === slot && other.content_id !== item.content_id);
      const option = document.createElement('option'); option.value = String(slot);
      option.textContent = `${slot}번${occupant ? original === null ? ' · 사용 중' : ' · 기존 기사와 자리 바꿈' : ''}`;
      option.disabled = original === null && Boolean(occupant); order.append(option);
    }
    const freeSlot = [1,2,3,4].find(slot => !items.some(other => other.editorial_slot === slot));
    order.value = String(original || freeSlot || '');
    const orderField = field('노출 순서', order, 'PC는 왼쪽부터, 모바일은 넘기는 순서입니다.');
    const status = el('p', original ? `${original}번 자리에 고정되어 있습니다.` : '최대 4개를 고정할 수 있습니다.', 'field-help');
    status.setAttribute('role', 'status');
    const save = button('기획기사 설정 저장', () => {}); save.type = 'submit';
    const reload = button('최신 상태 다시 불러오기', () => openPublicationAdmin(), true); reload.hidden = true;
    const actions = el('div', null, 'form-actions'); actions.append(save, reload);
    const desired = () => checkbox.checked ? Number(order.value) || null : null;
    const update = () => {
      orderField.hidden = !checkbox.checked;
      save.disabled = desired() === original || (checkbox.checked && !order.value);
      if (checkbox.checked && !order.value) status.textContent = '네 자리가 모두 사용 중입니다. 기존 기사 하나의 고정을 먼저 해제해 주세요.';
    };
    checkbox.addEventListener('change', update); order.addEventListener('change', update);
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (save.disabled) return;
      const current = publicationContext(form);
      const next = desired(); checkbox.disabled = true; order.disabled = true; save.disabled = true;
      status.textContent = '저장하고 있습니다.'; status.classList.remove('error'); reload.hidden = true;
      try {
        const result = await app().rpc('set_promotion_editorial_slot', { p_content_id: item.content_id, p_slot: next, p_expected_slot: original });
        if (result?.ok !== true) throw new Error('기획기사 설정 저장 결과를 확인하지 못했습니다.');
        if (current()) await openPublicationAdmin();
      } catch (error) {
        const code = error?.message || '';
        const conflict = /PROMOTION_EDITORIAL_(CONFLICT|SLOT_OCCUPIED)/.test(code);
        status.textContent = conflict ? '다른 화면에서 고정 순서가 변경되었습니다. 최신 상태를 불러온 뒤 다시 선택해 주세요.'
          : /PROMOTION_EDITORIAL_NOT_PUBLIC_ARTICLE/.test(code) ? '현재 공개된 태장 소식만 기획기사로 고정할 수 있습니다.'
          : /PROMOTION_EDITORIAL_FORBIDDEN/.test(code) ? '기획기사 설정 권한이 없습니다.'
          : '저장 결과를 확인하지 못했습니다. 선택한 설정은 유지했습니다. 최신 상태를 확인한 뒤 다시 시도해 주세요.';
        status.classList.add('error'); reload.hidden = false;
        checkbox.disabled = false; order.disabled = false; update();
      }
    });
    form.append(toggle, orderField, status, actions); update(); return form;
  }

  function itemCard(item, role, items = []) {
    const card = document.createElement('article');
    card.className = 'dashboard-card phase-c-v2-card';
    const recent = within24Hours(item.published_at);
    const isPublic = ['published', 'hidden'].includes(item.lifecycle);
    card.append(el('span', `${TYPE_LABELS[item.content_type] || '홍보 글'} · ${LIFECYCLE_LABELS[item.lifecycle] || item.lifecycle || '상태 미확인'}`, 'status-label'));
    card.append(el('h3', item.title || '제목 없음'));
    if (item.published_at) card.append(el('p', `공개 시각 ${formatDate(item.published_at)}`, 'help'));
    const actions = document.createElement('div');
    actions.className = 'quick-links';

    if (isPublic) {
      const publicLink = document.createElement('a');
      publicLink.href = `../promotion.html?id=${encodeURIComponent(item.content_id)}`;
      publicLink.target = '_blank';
      publicLink.rel = 'noopener noreferrer';
      publicLink.className = 'button button-quiet';
      publicLink.textContent = '공개 화면';
      actions.append(publicLink);
    }

    if (role === 'promotion_lead' && isPublic) {
      if (recent) {
        actions.append(
          button('수정', () => openChangeForm(item, true), true),
          button('24시간 내 삭제', guardedUpdate(() => archiveRecent(item), '글을 정리하지 못했습니다.'), true)
        );
      } else {
        actions.append(button('수정 요청', () => openChangeForm(item, false), true));
        actions.append(el('span', '24시간 경과 · 삭제 불가', 'help'));
      }
    }

    if (role === 'operations_manager') {
      if (isPublic && item.can_operations_edit_text === true) {
        actions.append(button('게시글 수정', () => openChangeForm(item, true, true), true));
      }
      if (isPublic && item.can_operations_add_missing_photo === true) {
        actions.append(button('누락 사진 보완', () => openMissingPhotoCorrection(item), true));
      }
      actions.append(button('삭제', guardedUpdate(() => archiveAsOperations(item), '글을 삭제하지 못했습니다.'), true));
    }

    card.append(actions);
    if (role === 'operations_manager' && item.can_manage_editorial === true) card.append(editorialControls(item, items));
    return card;
  }

  // Keep only this session's list position, never post bodies or search history.
  let listState;
  function mountPostList(target, items, role, requestLabel, requestTarget, state) {
    const operations = role === 'operations_manager';
    const section = el('section', '', 'dashboard-section');
    const title = el('h2', (operations ? '플랫폼 홍보글 ' : '플랫폼 작성 공개글 ') + items.length + '건');
    const tools = el('div', '', 'publication-tools');
    const search = el('input');
    search.type = 'search';
    search.placeholder = '제목으로 검색';
    search.setAttribute('aria-label', '공개 글 제목 검색');
    search.value = state.query;
    tools.append(search);
    const jump = (node) => {
      node.tabIndex = -1;
      node.focus({ preventScroll: true });
      node.scrollIntoView({ block: 'center' });
    };
    tools.append(button(requestLabel + ' ↓',
      () => jump(requestTarget.querySelector('h2') || requestTarget), true));
    if (operations) tools.append(button('휴지통·영구삭제', openArchiveManager, true));
    const status = el('p', '', 'help');
    status.setAttribute('role', 'status');
    const grid = el('div', '', 'phase-c-v2-grid publication-results');
    const cards = items.map(item => itemCard(item, role, items));
    grid.append(...cards);
    const normalize = value => value.normalize('NFC').trim().toLowerCase();
    const titles = items.map(item => normalize(item.title || '제목 없음'));
    function filter() {
      state.query = search.value;
      const term = normalize(search.value);
      let count = 0;
      cards.forEach((card, index) => {
        card.hidden = !titles[index].includes(term);
        if (!card.hidden) count++;
      });
      status.hidden = !term && items.length > 0;
      status.textContent = !items.length ? '현재 관리할 홍보글이 없습니다.'
        : !count ? '검색 결과가 없습니다. 다른 제목으로 검색해 주세요.'
        : '검색 결과 ' + count + '건 / 전체 ' + items.length + '건';
    }
    search.addEventListener('input', filter);
    filter();
    section.append(title, tools, status, grid);
    target.append(section);
    const workspace = target.closest('.app-workspace');
    const scroller = workspace && getComputedStyle(workspace).overflowY === 'auto'
      ? workspace : document.scrollingElement;
    grid.addEventListener('click', event => {
      const card = event.target.closest('article');
      if (!card || !event.target.closest('button')) return;
      state.anchor = items[cards.indexOf(card)]?.content_id;
      state.offset = card.getBoundingClientRect().top;
      state.top = scroller.scrollTop;
    }, true);
    if (state.anchor) {
      const card = cards[items.findIndex(item => item.content_id === state.anchor)];
      const offset = state.offset;
      const top = state.top;
      state.anchor = null;
      requestAnimationFrame(() => {
        if (!section.isConnected || main()?.hidden) return;
        scroller.scrollTop = card && !card.hidden
          ? scroller.scrollTop + card.getBoundingClientRect().top - offset : top;
      });
    }
    requestTarget.append(button('제목 검색으로 돌아가기 ↑', () => jump(search), true));
  }

  async function openPublicationAdmin() {
    const currentRoute = route();
    if (!ELIGIBLE_ROLES.has(currentRoute)) return;
    const isOperations = currentRoute === 'operations_manager';
    const target = setPage('공개 홍보글 관리', isOperations
      ? '승인된 일반 공개글의 문구를 수정하고, 사진이 없는 글에는 실제 사진을 보완할 수 있습니다. 기존 글·승인 기록은 보존됩니다.'
      : '플랫폼에서 작성된 공개글은 바로 관리하고, 정적·ChatGPT·블로그·유튜브 글은 주소를 지정해 수정 요청합니다. 전체 공개 페이지를 뒤에서 다시 불러오지 않는 가벼운 방식입니다.');
    if (!target) return;
    const loading = el('p', '공개 홍보글을 불러오고 있습니다.', 'message');
    target.append(loading);
    const current = publicationContext(loading);

    try {
      const results = await Promise.allSettled([
        app().rpc('get_promotion_publication_admin'),
        app().rpc('list_public_content_change_requests')
      ]);
      if (!current()) return;
      const publication = results[0].status === 'fulfilled' ? results[0].value : {};
      if (results[0].status === 'rejected') throw results[0].reason;
      const requests = results[1].status === 'fulfilled' ? arr(results[1].value) : [];
      const failed = results[1].status === 'rejected';
      const items = arr(publication?.items);
      loading.remove();

      const user = app().getSession?.()?.user?.id;
      if (!listState || listState.role !== currentRoute || listState.user !== user || listState.client !== app()) {
        listState = { role: currentRoute, user, client: app(), query: '' };
      }
      const requestSection = el('section', '', 'dashboard-section');
      const pending = requests.filter(item => item.status === 'pending').length;
      const requestLabel = (isOperations ? '수정 요청' : '내 수정 요청') + (failed ? ' 조회 실패' : ' ' + pending + '건');
      requestSection.append(el('h2', requestLabel));
      const grid = el('div', '', 'phase-c-v2-grid');
      if (failed) grid.append(button('수정 요청 다시 불러오기', openPublicationAdmin, true));
      else if (!requests.length) grid.append(el('p', '현재 기존 글 수정 요청이 없습니다.', 'empty'));
      requests.forEach(request => grid.append(requestCard(request, isOperations)));
      requestSection.append(grid);
      mountPostList(target, items, currentRoute, requestLabel, requestSection, listState);
      if (!isOperations) target.append(manualArchiveRequestForm());
      target.append(requestSection);
    } catch (error) {
      loading.textContent = friendly(error, '공개 홍보글을 불러오지 못했습니다.');
      loading.classList.add('error');
    }
  }

  function ensureNav() {
    // Compatibility no-op. Sidebar ownership belongs to dashboard-shell.
  }

  window.TaejangPublicationAdmin = { openPublicationAdmin, ensureNav };
})();
