(() => {
  'use strict';

  const SECTIONS = Object.freeze([
    { key:'strategy', label:'전략·경영관리', legacyKeys:['work-reports'] },
    { key:'crm', label:'고객·영업관리' },
    { key:'sales-settlement', label:'매출·정산관리', legacyKeys:['sales','logistics'] },
    { key:'services', label:'용역 관리' },
    { key:'people-attendance', label:'인사·근태관리', legacyKeys:['employee-account','payroll'] },
    { key:'work-schedule', label:'업무·일정관리', legacyKeys:['work-reports','operations'] },
    { key:'promotion-homepage', label:'홍보·홈페이지', legacyKeys:['promotion','homepage'] },
    { key:'official_channels', label:'공식 채널' }
  ]);

  const ITEMS = Object.freeze([
    { key:'dashboard', label:'대시보드', section:null, locked:true },
    { key:'strategy.sites', label:'자동화 사이트 현황', section:'전략·경영관리', capabilities:[] },
    { key:'strategy.reports', label:'내 전략보고', section:'전략·경영관리', capabilities:[], visibleRoles:['operations_manager'] },
    { key:'strategy.equity', authorityKey:'monthly_client_documents.manage', label:'주주·지분 관리', section:'전략·경영관리', capabilities:['monthly_client_documents.manage'], visibleRoles:['operations_manager'] },

    // 운영총괄이 지정한 사람은 개인별 메뉴 판정(crm.parent_pipeline)으로 연다. 매출·정산 결정과 섞지 않는다.
    { key:'crm.parent_pipeline', label:'모회사 유치 현황', section:'고객·영업관리', capabilities:['erp_sales.read'], visibleRoles:['operations_manager'] },

    { key:'erp_sales.manage', label:'매출·정산', section:'매출·정산관리', capabilities:['erp_sales.read'], visibleRoles:['operations_manager'] },
    { key:'erp_sales.quotation', authorityKey:'erp_sales.manage', label:'공용 견적서', section:'매출·정산관리', capabilities:['erp_sales.read'], visibleRoles:['operations_manager'] },

    { key:'logistics.manage', label:'물류 견적·거래', section:'매출·정산관리', capabilities:[], visibleRoles:['department_lead','promotion_lead','operations_manager','ceo'] },
    { key:'shop.prices', label:'쇼핑몰 가격', section:'매출·정산관리', capabilities:[], visibleRoles:['operations_manager','department_lead','logistics_lead'] },

    { key:'erp_sales.contracts', authorityKey:'erp_sales.manage', label:'용역 계약·월 매출', section:'용역 관리', capabilities:['erp_sales.read'], visibleRoles:['operations_manager'] },
    { key:'monthly_client_documents.manage', label:'월간 용역 서류', section:'용역 관리', capabilities:['monthly_client_documents.manage'], visibleRoles:['operations_manager'] },

    { key:'employee.manage', label:'직원 관리', section:'인사·근태관리', capabilities:['employee.view_all','employee.view_scoped'] },
    { key:'employee.support_assignments', sidebarParent:'employee.manage', label:'근로지원인 매칭', section:'인사·근태관리', capabilities:[], visibleRoles:['operations_manager'] },
    { key:'employee.organization', label:'조직도', section:'인사·근태관리', locked:true },
    { key:'employee.new', sidebarParent:'employee.manage', label:'신규 직원 등록', section:'인사·근태관리', capabilities:['employee.create','employee.request_change'] },
    { key:'account.approval', sidebarParent:'employee.manage', label:'직원앱 가입 승인', section:'인사·근태관리', capabilities:['employee.onboard','account.approve','account.reject'] },

    { key:'attendance.view', label:'출근부', section:'인사·근태관리', capabilities:['attendance.admin_view'] },
    { key:'attendance.correct', label:'근태 기록 보정', section:'인사·근태관리', capabilities:['attendance.correct'] },
    { key:'leave.manage', label:'연차 관리', section:'인사·근태관리', capabilities:['leave.manage'], visibleRoles:['operations_manager','promotion_lead'] },
    { key:'payroll.manage', label:'급여 관리', section:'인사·근태관리', capabilities:['payroll.manage'], visibleRoles:['operations_manager'] },
    { key:'payslip.issue', label:'급여명세서', section:'인사·근태관리', capabilities:['payslip.issue'], visibleRoles:['promotion_lead'] },

    { key:'erp.updates', label:'ERP 업데이트', section:'업무·일정관리', capabilities:[], visibleRoles:['operations_manager','ceo','super_admin','promotion_lead','department_lead','field_lead','logistics_lead','worker_support_lead','promotion_staff'] },
    { key:'daily_work.manage', label:'일일 업무일지', section:'업무·일정관리', capabilities:[], visibleRoles:['department_lead','promotion_lead','operations_manager','ceo'] },
    { key:'notice.manage', label:'공지 관리', section:'업무·일정관리', capabilities:['notice.manage'] },
    { key:'daily_briefing.manage', label:'일일 브리핑', section:'업무·일정관리', capabilities:['daily_briefing.manage'], visibleRoles:['operations_manager','promotion_lead'] },

    { key:'promotion.write', label:'홍보 글 작성', section:'홍보·홈페이지', capabilities:['promotion.write','promotion.edit_any_unpublished'], visibleRoles:['promotion_staff','promotion_lead','operations_manager'] },
    { key:'promotion.review', label:'승인 검토', section:'홍보·홈페이지', capabilities:['promotion.review_lead','promotion.review_operations','promotion.review_ceo'], visibleRoles:['promotion_lead','operations_manager','ceo'] },
    { key:'promotion.revision', label:'보완 요청받은 글', section:'홍보·홈페이지', capabilities:['promotion.edit_own','promotion.edit_any_unpublished'], visibleRoles:['promotion_staff'] },
    { key:'promotion.sent', label:'보낸 글', section:'홍보·홈페이지', capabilities:['promotion.write'], visibleRoles:['promotion_staff','promotion_lead','operations_manager'] },
    { key:'promotion.publication', label:'발행 관리', roleLabels:{ operations_manager:'발행 현황' }, section:'홍보·홈페이지', capabilities:[], visibleRoles:['promotion_lead','operations_manager'] },
    { key:'promotion.existing', label:'공개 글 관리', section:'홍보·홈페이지', capabilities:['promotion.manage_recent_public','promotion.archive','promotion.restore'], visibleRoles:['promotion_lead','operations_manager'] },


    { key:'platform.settings', label:'설정', section:null, capabilities:['platform.navigation.manage'], locked:true },

    { key:'public.homepage', label:'홈페이지', section:'공식 채널', public:true, locked:true },
    { key:'public.blog', label:'공식 블로그', section:'공식 채널', public:true, locked:true },
    { key:'public.youtube', label:'공식 유튜브', section:'공식 채널', public:true, locked:true },
    { key:'public.baromulryu', label:'바로물류', section:'공식 채널', public:true, locked:true }
  ]);

  const ALIASES = Object.freeze({
    '기준정보·매출 관리':'erp_sales.manage',
    '물류 관리':'logistics.manage',
    '계약·월 매출':'erp_sales.contracts',
    '용역 서류':'monthly_client_documents.manage',
    '가입 승인':'account.approval',
    '근태 보정':'attendance.correct',
    '근태·급여관리':'payroll.manage',
    '홍보 검토':'promotion.review',
    '공개 홍보글 관리':'promotion.existing',
    '팀 직원 관리':'employee.manage',
    '신규 직원 등록 요청':'employee.new',
    '계정 승인':'account.approval',
    '홍보 작성':'promotion.write',
    '새 홍보글 작성':'promotion.write',
    '수정·보완 요청':'promotion.revision',
    '홍보글 승인·검토':'promotion.review',
    '홍보 관리':'promotion.review',
    '승인·검토':'promotion.review',
    '글 관리':'promotion.existing',
    '홍보 글 관리':'promotion.existing',
    '공개글 관리':'promotion.existing',
    '기존 글 관리':'promotion.existing',
    '발행 대기':'promotion.publication',
    '발행 현황':'promotion.publication',
    '홍보 검토 대기':'promotion.review',
    '홍보 승인 검토':'promotion.review',
    '안내 관리':'guidance.manage'
  });

  const byKey = new Map(ITEMS.map(item => [item.key,item]));
  const byLabel = new Map(ITEMS.filter(item => !item.public).map(item => [item.label,item]));
  const sectionByLabel = new Map(SECTIONS.map(section => [section.label,section]));
  const sectionByKey = new Map(SECTIONS.map(section => [section.key,section]));

  // Distinct keys for merged groups keep legacy and current preferences
  // unambiguous without rewriting stored preferences or adding a migration.
  function normalizeSectionOrder(value) {
    const keys = Array.isArray(value) ? value : [];
    return [...new Set(keys.flatMap(key => sectionByKey.has(key) ? [key]
      : SECTIONS.filter(section => section.legacyKeys?.includes(key)).map(section => section.key)))];
  }

  function normalizeCollapsedSections(value) {
    const saved = new Set(Array.isArray(value) ? value : []);
    // A merged group stays open if any of its former groups was open. An
    // explicitly saved current key takes precedence on subsequent visits.
    return SECTIONS.filter(section => saved.has(section.key)
      || section.legacyKeys?.every(key => saved.has(key))).map(section => section.key);
  }

  function cleanLabel(value) {
    return String(value || '').replace(/\s*·\s*점검중\s*$/,'').replace(/\s*⋮⋮\s*$/,'').trim();
  }

  function itemForLabel(label) {
    const clean = cleanLabel(label);
    const aliasKey = ALIASES[clean];
    return aliasKey ? byKey.get(aliasKey) : byLabel.get(clean);
  }

  function keyForNode(node) {
    if (!node) return null;
    if (node.dataset?.menuKey) return node.dataset.menuKey;
    const item = itemForLabel(node.textContent || '');
    return item?.key || null;
  }

  function itemForNode(node) {
    const key = keyForNode(node);
    return key ? byKey.get(key) || null : null;
  }

  function orderIndex(key) {
    const index = ITEMS.findIndex(item => item.key===key);
    return index < 0 ? 9000 : index;
  }

  function sectionKeyForLabel(label) {
    return sectionByLabel.get(label)?.key || null;
  }

  function sectionForItem(item) {
    return item?.section ? sectionByLabel.get(item.section) || null : null;
  }

  function visibleForRole(itemOrKey, role) {
    const item = typeof itemOrKey === 'string' ? byKey.get(itemOrKey) : itemOrKey;
    return !item?.visibleRoles || item.visibleRoles.includes(role);
  }

  // Organization membership is required even when a personal grant is present.
  function availableToAccount(item, app) {
    if (item?.key === 'strategy.sites') return app?.getContext?.()?.can_view_sites === true && !app.getContext().role_simulation?.active;
    // The server decides which lead holds the logistics seat; the shared lead role is not enough.
    if (item?.key === 'shop.prices') return app?.getContext?.()?.can_manage_shop_prices === true && !app.getContext().role_simulation?.active;
    return Boolean(item && (item.key !== 'employee.organization' || app?.getContext?.()?.can_view_org_chart === true));
  }

  // Role and capability checks are shared by direct links and dashboard shortcuts.
  // Personal grants/denials are applied separately by the menu authority contract.
  function roleAllows(item, role, app) {
    if (!availableToAccount(item, app) || !visibleForRole(item, role)) return false;
    return !item.capabilities?.length || Boolean(app?.hasCapabilityContract?.()
      && item.capabilities.some(code => app.can?.(code) === true));
  }

  window.TaejangPlatformNavigationRegistry = {
    ITEMS,
    SECTIONS,
    ALIASES,
    items: () => ITEMS.slice(),
    sections: () => SECTIONS.slice(),
    byKey: key => byKey.get(key) || null,
    sectionByKey: key => sectionByKey.get(key) || null,
    sectionKeyForLabel,
    sectionForItem,
    normalizeSectionOrder,
    normalizeCollapsedSections,
    itemForLabel,
    keyForNode,
    itemForNode,
    visibleForRole,
    availableToAccount,
    roleAllows,
    orderIndex,
    cleanLabel
  };
})();
