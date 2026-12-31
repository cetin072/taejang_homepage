// Staff-facing notes ship with the ERP build. Keep keys immutable; use a new
// entry for a materially new action. Dates are change-record dates, not deploy dates.
export const updateRoles = Object.freeze(['operations_manager','ceo','super_admin','promotion_lead',
  'department_lead','field_lead','logistics_lead','worker_support_lead','promotion_staff']);
export const erpUpdates = Object.freeze([
  {
    key:'20261231-parent-national', date:'2026-12-31', title:'전국 사업장 검색과 발굴 명단 추가', roles:['operations_manager'],
    summary:'전국 기업 DB에서 고용보험 자료와 국민연금 보완 자료를 지역, 직원 수, 등기 명단별로 조회할 수 있습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'전국 기업 DB에서 본사와 중복 여부를 확인한 뒤 영업할 곳만 발굴 명단에 추가하세요.'
  },
  {
    key:'20261231-parent-call-flow', date:'2026-12-31', title:'통화 중 답변 읽기와 다음 회사 이동', roles:['operations_manager'],
    summary:'통화 스크립트에 선택한 회사명이 표시됩니다. 상대가 한 말 옆에 바로 읽을 답변이 보이고, 좁은 화면에서는 말 아래에 답변이 보입니다. 긴 대본은 스크립트 창에서 Page Down과 Page Up으로 넘길 수 있습니다. 담당자 이메일도 연락처와 함께 저장할 수 있습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'전화 돌리기에서 완료 후 다음 회사를 누르면 전화 완료로 저장됩니다. 기록 없이 이동할 때는 건너뛰기를 누르세요.'
  },
  {
    key:'20261231-employee-links', date:'2026-12-31', title:'신규 직원 등록 후 사번으로 업무 이어가기', roles:['operations_manager','promotion_lead','super_admin'],
    summary:'입사 준비에서 등록과 승인 화면을 열 수 있습니다. 등록 결과와 인사카드에서 해당 직원의 연차와 근태 보정을 확인하세요.',
    menu:'employee.manage', menuLabel:'직원 관리', action:'기존 사번을 먼저 확인하고 근무시간과 연차 기준을 등록하세요. 앱 가입 신청은 본인 확인 후 해당 사번에 연결하세요.'
  },
  {
    key:'20261230-correction-shifts', date:'2026-12-30', title:'근태 보정에서 근무반별 직원 찾기', roles:['operations_manager','promotion_lead','super_admin'],
    summary:'직원 관리와 같은 직책 순으로 표시하고 오전반과 오후반을 나눴습니다. 업무반장은 각 반의 맨 위에 표시합니다.',
    menu:'attendance.correct', menuLabel:'근태 기록 보정', action:'날짜를 선택하고 근무반을 확인하세요. 이름이나 사번으로 검색하면 해당 직원이 있는 그룹만 표시됩니다.'
  },
  {
    key:'20261229-parent-history', date:'2026-12-29', title:'이전 업무 메모 이어 보기', roles:['operations_manager'],
    summary:'회사 선택 시 최근 메모 24건을 먼저 보여줍니다. 이전 기록은 같은 화면에서 이어 볼 수 있습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'메모 영역을 아래로 스크롤하거나 이전 메모 더 보기를 누르세요. 수행자별로 확인하려면 이력 자세히 보기를 여세요.'
  },
  {
    key:'20261229-parent-resume', date:'2026-12-29', title:'보류 기업 재검토와 담당자 인계', roles:['operations_manager'],
    summary:'보류·종료 사유와 일정을 먼저 확인하세요. 보류를 유지하면서 담당자를 바꾸거나 영업을 재개할 때 함께 인계할 수 있습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'보류·종료에서 회사를 선택한 뒤 영업 재개를 누르세요. 전화 돌리기 또는 협의 진행을 고르고, 인계할 때만 새 실무 담당자와 내용을 입력하세요.'
  },
  {
    key:'20261229-parent-feedback', date:'2026-12-29', title:'제안·협의 피드백을 안건별로 기록', roles:['operations_manager'],
    summary:'메일 재발송과 상대의 수신 확인을 구분하고, 추가 자료 요청을 받으면 우리 차례로 제안합니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'협의 중인 회사에서 안건을 고르고 협의 기록을 누르세요. 기록 유형과 다음 차례를 확인하고 필요하면 다음 할 일과 날짜도 함께 저장하세요.'
  },
  {
    key:'20261229-parent-focus', date:'2026-12-29', title:'담당자와 업무 메모 따로 저장', roles:['operations_manager'],
    summary:'전화 결과를 입력하지 않고 담당자만 저장할 수 있습니다. 협의 기록 버튼에는 선택한 연락 방법이 표시됩니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'담당자를 수정한 뒤 담당자 저장을 누르세요. 오늘의 영업에서 보류 검토 중 실제로 연락한 경우에만 연락 기록을 펼치세요.'
  },
  {
    key:'20261229-parent-today', date:'2026-12-29', title:'오늘의 영업에서 할 일 확인', roles:['operations_manager'],
    summary:'기한이 지난 일, 오늘 일정, 우리 차례인 협의, 전화할 회사를 우선순위에 따라 한 곳씩 표시합니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'오늘의 영업에서 회사를 선택해 기록하세요. 보류 검토는 재접촉 여부를 확인하는 내부 업무입니다.'
  },
  {
    key:'20261229-parent-followup', date:'2026-12-29', title:'협의·보류 회사의 다음 할 일', roles:['operations_manager'],
    summary:'회사 첫 화면에서 일정이 없으면 바로 등록하고, 날짜가 빠진 할 일에는 날짜를 지정할 수 있습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'내부 추천일과 실제 약속을 구분해 확인한 후 일정을 저장하세요.'
  },
  {
    key:'20261229-parent-memo-group', date:'2026-12-29', title:'업무 메모 누적과 회사 분류 변경', roles:['operations_manager'],
    summary:'회사 첫 화면에서 이전 담당자의 메모를 함께 보고, 제안·협의 등 관련 단계를 골라 전화 결과나 단계 변경 없이 메모만 저장할 수 있습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'분류 변경에서 전화 돌리기·협의 진행·보류·종료 또는 자동 분류를 선택하세요. 기존 통화 기록과 다음 일정은 유지됩니다.'
  },
  {
    key:'20261228-payroll-close', date:'2026-12-28', title:'저장 초안에서 바로 회신 대조', roles:['operations_manager'],
    summary:'세무사 회신을 대조하고 근태를 확인한 뒤 확정하면 계좌표로 농협 이체 파일을 만들고 명세서를 받을 수 있습니다.',
    menu:'payroll.manage', menuLabel:'급여 관리', action:'은행에서 별도로 이체하세요. 명세서 교부에서 운영팀장 교부 요청문을 복사해 전달하세요.'
  },
  {
    key:'20261228-payslip-print', date:'2026-12-28', title:'직원 명세서 전체 인쇄와 교부 기록', roles:['promotion_lead'],
    summary:'확정 직원 명세서를 한 파일로 받거나 한 번에 인쇄할 수 있습니다.',
    menu:'payslip.issue', menuLabel:'급여명세서', action:'단면으로 인쇄해 본인에게 한 부씩 전달하고 교부 완료를 기록하세요. 교부 결과 보고문을 복사할 수 있습니다.'
  },
  {
    key:'20261228-lead-source', date:'2026-12-28', title:'발굴 명단 자료 출처 필터', roles:['operations_manager'],
    summary:'한 기업이 여러 명단에 있으면 해당하는 출처마다 검색됩니다. 기업명 아래에 출처를 함께 표시합니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'발굴 명단의 세부 필터에서 자료 출처를 선택하세요. 연결된 후보까지 보려면 상태를 전체로 바꾸세요.'
  },
  {
    key:'20261228-parent-follow-up', date:'2026-12-28', title:'통화 메모 전문과 재전화 관리', roles:['operations_manager'],
    summary:'최근 메모와 활동 이력을 펼치지 않고 읽을 수 있습니다. 통화 기록을 저장한 뒤 횟수를 늘리지 않고 재전화를 예약하거나 전화를 중단할 수 있습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'전화 돌리기에서 오늘 걸 곳, 재전화 예정, 전화 중단을 선택하세요. 거절은 전화 중단에 포함되며 고용 충족은 별도로 확인합니다.'
  },
  {
    key:'20261228-equity-person', date:'2026-12-28', title:'배정 화면에서 개인 주주 지분 조정', roles:['operations_manager'],
    summary:'개인별 보유 주식과 계획 지분을 나란히 확인합니다. 비율을 입력하거나 증감하면 해당 월에 고정되며, 고정을 풀어 잔여 배분에 참여할 수 있습니다.',
    menu:'strategy.equity', menuLabel:'주주·지분 관리', action:'잔여 인수자와 합계 100%를 확인한 뒤 ERP 저장을 누르세요. 확정은 별도입니다.'
  },
  {
    key:'20261228-parent-mail', date:'2026-12-28', title:'발굴 명단에서 등기 발송 이력 관리', roles:['operations_manager'],
    summary:'등기 발송 관리에서 1차 완료, 2차 예정, 2차 완료 명단을 따로 확인할 수 있습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'실제 발송한 회사만 선택하고 발송일과 명단을 확인한 뒤 완료를 기록하세요.'
  },
  {
    key:'20261228-parent-address-search', date:'2026-12-28', title:'모회사 유치 현황에서 주소 검색', roles:['operations_manager'],
    summary:'후보 관리와 발굴 명단 검색창에 성산구 같은 시·군·구나 도로명을 적으면 등록된 주소로 기업을 찾을 수 있습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'후보 관리에서는 통합 검색을 사용하세요. 지역이나 상태 필터를 적용했다면 해당 범위에서 찾습니다.'
  },
  {
    key:'20261228-payroll-workspace', date:'2026-12-28', title:'급여 입력과 회신 차이 확인', roles:['operations_manager'],
    summary:'이름이나 사번으로 직원을 찾고, 급여 입력 중 Enter로 같은 열의 다음 직원에게 이동할 수 있습니다. 회신에 차이가 있으면 해당 직원을 먼저 표시합니다.',
    menu:'payroll.manage', menuLabel:'급여 관리', action:'전체를 누르면 모든 직원이 표시됩니다. 월 마감 점검과 부가 자료는 급여월 옆 버튼으로 이동하세요.'
  },
  {
    key:'20261228-payroll-reply-deductions', date:'2026-12-28', title:'세무사 회신 공제액 자동 반영', roles:['operations_manager'],
    summary:'사번·성명·지급합계와 세부 합계가 맞으면 회신 공제액을 검토본에 적용합니다. 초안 공제액은 비교할 수 있고 지급액이 다르면 수정 회신을 기다립니다.',
    menu:'payroll.manage', menuLabel:'급여 관리', action:'회신·확정에서 공제 변동과 차이 항목을 확인하고 대조 내용을 저장하세요. 지급액 정정은 회신 파일을 교체해도 유지됩니다. 급여 확정은 별도입니다.'
  },
  {
    key:'20261228-equity-reserve', date:'2026-12-28', title:'고용 예비 인원 자동 경고', roles:['operations_manager'],
    summary:'주주·지분 관리에서 직원관리 기준 추정치와 유지 목표 45명, 지분 배분 기준 43명을 비교합니다. 새 계획은 2027년 1월부터 43명을 기준으로 계산합니다.',
    menu:'strategy.equity', menuLabel:'주주·지분 관리', action:'자료 미확인과 예비 부족 경고를 확인하세요. 직원관리 새로고침은 저장된 배분안을 변경하지 않습니다.'
  },
  {
    key:'20261228-parent-lead-representative', date:'2026-12-28', title:'발굴 명단 대표자명과 연락처 표시', roles:['operations_manager'],
    summary:'회사명 아래 대표자명·확인 상태·대표전화·주소를 확인하고 대표자명으로도 검색할 수 있습니다. 공개조사 원문은 보존합니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'발굴 명단의 자세히에서 대표자명을 수정하거나 확인 상태를 바꾸세요. 공개정보는 실제 통화 상대가 아닙니다.'
  },
  {
    key:'20261228-equity-outputs', date:'2026-12-28', title:'목표 지분율 입력과 증자 배분안 출력', roles:['operations_manager'],
    summary:'회사 이름을 눌러 목표 지분율을 지정하거나 비워 자동 계산합니다. 지분 탭에서 변경 전후 그래프와 추가 납입액을 확인하세요.',
    menu:'strategy.equity', menuLabel:'주주·지분 관리', action:'미확정 상태에서도 대표이사 보고용 PDF, 실무용 PDF와 엑셀을 받을 수 있습니다.'
  },
  {
    key:'20261228-equity-review', date:'2026-12-28', title:'배분안 검토와 기기 간 충돌 확인', roles:['operations_manager'],
    summary:'지분 표에서 변경 전후 주식 수와 계약 상한을 확인하고 잔여 주식 인수자를 선택할 수 있습니다. 후보가 기존사와 중복될 때는 확정을 보류합니다.',
    menu:'strategy.equity', menuLabel:'주주·지분 관리', action:'미확정과 ERP 저장 상태를 따로 확인하세요. 기기 간 충돌이 발생하면 내 수정본을 먼저 내보내세요.'
  },
  {
    key:'20261228-payroll-adviser-export', date:'2026-12-28', title:'세무사 전달용 급여대장 자동 입력', roles:['operations_manager'],
    summary:'저장된 급여대장의 세무사 전달용 다운로드에서 직원관리의 주민등록번호와 근무반을 채웁니다. 해당 월 퇴사자도 포함되며 직원별 조회 이력이 남습니다.',
    menu:'payroll.manage', menuLabel:'급여 관리', action:'초안을 저장한 후 세무사 전달용 다운로드를 선택하세요. 일반 초안과 검토용 파일에는 주민등록번호가 들어가지 않습니다.'
  },
  {
    key:'20261228-equity-drafts', date:'2026-12-28', title:'기기 간 주주·지분 계획 이어쓰기', roles:['operations_manager'],
    summary:'PC와 휴대폰에서 같은 계정으로 미확정 배분안을 이어서 수정할 수 있습니다. 다른 기기에서 먼저 저장한 계획은 덮어쓰지 않습니다.',
    menu:'strategy.equity', menuLabel:'주주·지분 관리', action:'수정 후 ERP 저장을 누르고 다른 기기에서 메뉴를 다시 여세요. 저장과 확정은 별개입니다.'
  },
  {
    key:'20261228-strategy-equity', date:'2026-12-28', title:'주주·지분 관리 메뉴 이동', roles:['operations_manager'],
    summary:'월간 용역 서류에 있던 주주·정원 계산을 전략·경영관리로 옮겼습니다. 기존 계산안은 같은 브라우저에서 이어서 볼 수 있습니다.',
    menu:'strategy.equity', menuLabel:'주주·지분 관리', action:'월을 선택하고 배정 인원과 지분안을 확인하세요.'
  },
  {
    key:'20261228-payroll-colors', date:'2026-12-28', title:'급여대장 근태 색상 구분', roles:['operations_manager'],
    summary:'정상·예정 근무는 흰색, 연차·예정 연차는 파란색, 유급휴일은 연두색, 결근은 빨간색, 확인이 필요한 날은 주황색으로 표시합니다.',
    menu:'payroll.manage', menuLabel:'급여 관리', action:'저장한 초안을 다시 내려받으세요. 실제 근무와 예정 근무는 일자별 근태 시트에서 구분할 수 있습니다.'
  },
  {
    key:'20261228-payroll-formulas', date:'2026-12-28', title:'급여대장 월말 근무 예상과 자동 계산', roles:['operations_manager'],
    summary:'급여대장에 월말까지 예정 근무를 정상 출근으로 가정한 시간을 표시합니다. 확정된 결근은 0으로 유지하고 실제 근태는 변경하지 않습니다.',
    menu:'payroll.manage', menuLabel:'급여 관리', action:'기존 초안을 다시 내려받으세요. 설정 시트의 시급과 요율, 주황색 확인 항목을 살펴본 뒤 공제 내역을 입력하고 계산하여 저장하세요.'
  },
  {
    key:'20261228-payroll-form', date:'2026-12-28', title:'세무사 급여대장 양식', roles:['operations_manager'],
    summary:'저장 초안과 세무사 검토용 엑셀의 첫 시트에서 근태, 주휴, 지급액과 공제를 함께 확인할 수 있습니다.',
    menu:'payroll.manage', menuLabel:'급여 관리', action:'기존 3줄 회신도 지원합니다. 새 양식은 세무 사번과 공제 내역을 입력하고 계산 후 저장하세요. 무공제는 0을 입력하세요. 이전 초안은 다시 내려받으면 됩니다.'
  },
  {
    key:'20261228-org-roster-clean', date:'2026-12-28', title:'조직도 직책 표시 정리', roles:['operations_manager'],
    summary:'조직도에서 중복 부서 역할 태그를 제외하고 직책과 겸직·근로지원인·재택·외부 강사 표시만 유지합니다.',
    menu:'employee.organization', menuLabel:'조직도', action:'직책은 직원 관리에서 확인하세요. 기존 배치와 근태는 변경되지 않습니다.'
  },
  {
    key:'20261228-org-position-sync', date:'2026-12-28', title:'조직도 직책과 외부 구성원 연동', roles:['operations_manager'],
    summary:'직원 관리에서 저장한 최신 직책이 조직도에 표시됩니다. 외부 강사·고문은 직원 관리에 별도 표시하고 근태·급여 관리에서 제외합니다.',
    menu:'employee.organization', menuLabel:'조직도', action:'직책을 저장한 뒤 조직도를 다시 여세요. 직원 관리의 외부 구성원에서 근태 제외 인원도 확인할 수 있습니다.'
  },
  {
    key:'20261226-payroll-profit', date:'2026-12-26', title:'월 손익 한눈에 보기', roles:['operations_manager'],
    summary:'급여 관리에서 확정 매출과 장려금 결정액, 확정 급여와 팀 구매 지출을 모아 월 손익을 가늠할 수 있습니다.',
    menu:'payroll.manage', menuLabel:'급여 관리', action:'급여월을 조회하고 ‘월 손익’을 펼치세요. 매출 조회 권한이 필요하며, 팀 구매 전체 조회 권한이 있으면 영수증 보관 위치도 확인할 수 있습니다.'
  },
  {
    key:'20261226-payroll-year', date:'2026-12-26', title:'급여 연도별 기준 대조', roles:['operations_manager'],
    summary:'급여 관리에서 평일 휴일 차이, 1월 1일 기준 시급, 부담기초액과 월별 보험료율을 한 번에 확인할 수 있습니다.',
    menu:'payroll.manage', menuLabel:'급여 관리', action:'급여월을 조회한 뒤 ‘연도별 기준 대조’를 펼치세요. 표시된 차이와 미등록 항목은 원본에서 확인하세요.'
  },
  {
    key:'20261226-erp-manual', date:'2026-12-26', title:'화면에서 바로 여는 업무 매뉴얼', roles:updateRoles,
    summary:'상단 업무 매뉴얼에서 현재 화면의 작업 순서와 완료 확인 방법을 볼 수 있습니다. 메뉴 이름이나 할 일로 검색해 보세요.',
    menu:'dashboard', menuLabel:'대시보드'
  },
  {
    key:'20261226-payroll-incentive', date:'2026-12-26', title:'고용장려금 대조와 증빙 초안', roles:['operations_manager'],
    summary:'급여 관리에서 관리월별 신청액·결정액·누적 입금액의 차이를 확인하고 한 달분 확정 급여와 근태 자료를 엑셀로 받을 수 있습니다.',
    menu:'payroll.manage', menuLabel:'급여 관리', action:'미확인 금액은 비워 두세요. 지급 대상과 장려금액은 직접 확인하세요.'
  },
  {
    key:'20261226-capacity-review', date:'2026-12-26', title:'주주·정원 계산의 채용 인원과 월 손익', roles:['operations_manager'],
    summary:'같은 달의 지분안을 다시 확정해도 앞서 반영한 채용 인원이 유지됩니다. 회사별 매출과 월 매출 합계의 계산 기준을 맞추고 단시간 근로자의 인건비 계산을 바로잡았습니다. 키보드로 월을 선택하거나 상세 창을 닫아도 작업하던 위치에서 이어갈 수 있습니다.',
    menu:'monthly_client_documents.manage', menuLabel:'월간 용역 서류', action:'기존 계획을 사용하기 전에 월별 채용 인원과 예상 손익을 다시 확인하세요.'
  },
  {
    key:'20261226-sales-print-list', date:'2026-12-26', title:'인쇄용 영업 명단 엑셀', roles:['operations_manager'],
    summary:'모회사 유치 현황의 발굴 명단에서 ‘엑셀 받기 → 영업 명단 (인쇄용)’을 누르면 경남 영업 대상과 전국 전체 두 탭을 큰 글씨로 받습니다. 발굴 명단에 대표 전화번호도 저장합니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'부담금 납부 기록이 들어 있는 내부 자료입니다. 상대 회사에 보내지 마세요.'
  },
  {
    key:'20261226-document-reconciliation', date:'2026-12-26', title:'월간 용역 서류와 청구 대조', roles:['operations_manager'],
    summary:'월 확정 후 회사별 발송·수금 현황에서 1차 발송 당시 확정분과 현재 서류의 인원·단가·공급가액 차이, 청구 금액 차이와 입금 잔액을 확인할 수 있습니다. 발송 당시 수치가 없으면 확인 불가로 표시합니다.',
    menu:'monthly_client_documents.manage', menuLabel:'월간 용역 서류'
  },
  {
    key:'20261226-leave-calendar-year', date:'2026-12-26', title:'연차 잔여와 전월 만근 확인', roles:['operations_manager','promotion_lead'],
    summary:'2027년부터 매년 1월 1일에 전년도 미사용 연차는 이월되지 않습니다. 전월 만근이 확인되면 다음 달 1일 기준으로 연차 1일이 발생합니다. 유급휴가는 출근으로 인정하고, 근태가 미확정이면 부여를 보류합니다.',
    menu:'leave.manage', menuLabel:'연차 관리', action:'발생이 보류된 직원은 전월 근태를 확인하고 확정 후 연차 이력에서 적용 월과 발생 일수를 확인하세요.'
  },
  {
    key:'20261226-payroll-month-checks', date:'2026-12-26', title:'급여 월 마감 누락 자동 점검', roles:['operations_manager'],
    summary:'급여월을 조회하면 근태 미확정일, 연차 미등록, 다음 달 연차 발생 확인 대상, 보험 공제 설정 누락을 보여 줍니다.',
    menu:'payroll.manage', menuLabel:'급여 관리', action:'마감 전에 각 항목을 펼쳐 원본 화면에서 확인하고, 수정 후 ‘다시 점검’을 누르세요.'
  },
  {
    key:'20261226-monthly-billing', date:'2026-12-26', title:'월간 서류 확정액으로 청구 만들기', roles:['operations_manager'],
    summary:'확정한 월의 ‘회사별 발송·수금 현황’에서 ‘이번 달 청구 만들기’를 누르면, 확인 창에 표시된 거래처·용역 계약·금액으로 매출이 확정 등록됩니다. 이미 등록한 매출은 다시 만들지 않습니다. 4차에서 공휴일을 반영한 세금계산서 발급 기한도 확인할 수 있습니다.',
    menu:'monthly_client_documents.manage', menuLabel:'월간 용역 서류', action:'해당 회사의 4차에서 사업자번호가 있는 거래처를 연결하고 유효한 용역 계약을 등록하세요. 확정 전에 거래처와 금액을 검토하세요. 세금계산서는 홈택스에서 직접 발급하고 4차에서 발급일을 기록하세요.'
  },
  {
    key:'20261226-capacity-merge', date:'2026-12-26', title:'모회사 시뮬레이터를 주주·정원 계산에 통합', roles:['operations_manager'],
    summary:'‘모회사 시뮬레이터’ 탭을 없애고 ‘주주·정원 계산’ 하나로 합쳤습니다. PDF 보고서를 여기서 저장합니다. 지금 지분과 바꿀 지분안을 나눠 보여 주고, 회사 지분 상한 20%가 기본으로 적용됩니다. PDF는 내부 검토용이므로 후보 회사에 보내지 마세요.',
    menu:'monthly_client_documents.manage', menuLabel:'월간 용역 서류'
  },
  {
    key:'20261226-2027-rollover-p0', date:'2026-12-26', title:'2027년 부담기초액 자동 반영과 확정 해제 확인', roles:['operations_manager'],
    summary:'2027년 새 월 서류에 2027년 부담기초액(1,342,000원)이 자동으로 적용됩니다. ‘확정 해제’를 누르면 기존 발송 기록과 직인 PDF 열람에 미치는 영향을 안내하는 확인 창이 먼저 뜹니다.',
    menu:'monthly_client_documents.manage', menuLabel:'월간 용역 서류', action:'1월 서류 작성 전에 계약 기준 단가와 2027년 공휴일·최저임금 반영 내역을 확인해 주세요.'
  },
  {
    key:'20261226-parent-capacity', date:'2026-12-26', title:'주주·정원 계산', roles:['operations_manager'],
    summary:'월간 용역 서류의 ‘주주·정원 계산’에서 달을 고르고 모회사·후보별 필요 인원만 정하면 지분 배분·채용·자본금·월 이익 추정과 2호점 출범 시점이 함께 계산됩니다. 사용법은 ‘설명서’ 탭에 있습니다. 바꾼 값은 사용하는 브라우저에만 저장되는 검토용이며, 계약·신고 전에는 확인이 필요합니다.',
    menu:'monthly_client_documents.manage', menuLabel:'월간 용역 서류'
  },
  {
    key:'20261225-parent-simplify', date:'2026-12-25', title:'모회사 유치 현황 화면 단순화와 1분 제안 계산', roles:['operations_manager'],
    summary:'전화 돌리기에서 검색해도 통화 목록이 유지되고, 번호는 회사 화면에서 바로 적습니다. 발굴 명단에서 등록한 회사는 전화 돌리기에 나옵니다. 영업자 현황과 볼 사람 지정은 ‘관리’, 보상 약정은 회사 화면의 ‘더보기’로 옮겼습니다. ‘1분 제안 계산’에서 의무 인원, 부담금 절감, 월 용역비, 출자금을 바로 볼 수 있습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황'
  },
  {
    key:'20261225-payroll-insurance', date:'2026-12-25', title:'2027년 급여 보험료 기준', roles:['operations_manager'],
    summary:'2027년 1월분부터 장기요양보험료는 건강보험료의 13.90%로 계산합니다. 국민연금 기준소득월액 상·하한은 6월분까지 적용됩니다. 7월분부터 새 기준을 반영하기 전까지 국민연금 공제가 필요한 직원은 ‘공제 확인’으로 표시됩니다.',
    menu:'payroll.manage', menuLabel:'급여 관리', action:'7월 급여 계산 전에 국민연금 새 기준이 반영됐는지 확인하세요. 건강보험료 상·하한은 최신 공단 고지와 대조하세요.'
  },
  {
    key:'20261225-parent-leads-excel', date:'2026-12-25', title:'발굴 명단 엑셀 받기', roles:['operations_manager'],
    summary:'모회사 유치 현황의 ‘발굴 명단’에서 ‘엑셀 받기’를 누르면 지금 조건에 맞는 곳이나 전체 명단을 엑셀 파일로 받을 수 있습니다. 부담금 납부 기록이 함께 들어가므로 내부에서만 보세요.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황'
  },
  {
    key:'20261225-parent-leads', date:'2026-12-25', title:'모회사 발굴 명단과 중요도', roles:['operations_manager'],
    summary:'모회사 유치 현황 위쪽의 ‘발굴 명단’에서 아직 접촉하지 않은 기업을 중요도 순으로 볼 수 있습니다. 부담금 근거가 있는 곳, 지역, 부담금 규모 순입니다. 영업할 곳은 ‘후보로 등록’을 누르면 협의 진행으로 넘어갑니다. 이미 의무 고용을 채운 곳은 ‘고용 충족’을 눌러 재확인일까지 빼 두고, 맞지 않는 곳은 ‘제외’하세요. 기존 후보에도 1~3순위가 표시되고 세부 필터에서 중요도로 거를 수 있습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'처음 한 번은 발굴 명단의 ‘명단 올리기’에서 CSV 파일을 올려 주세요.'
  },
  {
    key:'20261224-parent-call-fixes', date:'2026-12-24', title:'전화 돌리기에서 헷갈리던 세 가지 수정', roles:['operations_manager'],
    summary:'‘다시 전화’를 누르면 날짜를 골라야 저장된다고 알려 줍니다. 전화번호가 두 개인 회사는 번호마다 따로 눌러 걸 수 있습니다. ‘다음 회사’는 전화번호가 없는 새 회사를 건너뛰고, 그 회사는 목록 뒤쪽에 남아 번호를 넣으면 다시 걸 곳에 들어갑니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황'
  },
  {
    key:'20261224-parent-script', date:'2026-12-24', title:'전화하면서 보는 통화 스크립트', roles:['operations_manager'],
    summary:'모회사 유치 현황에서 회사를 누르고 전화번호 옆의 ‘스크립트 보기’를 누르세요. 창을 띄워 둔 채 메모를 적고 통화 결과를 저장하고 다음 회사로 넘어갈 수 있습니다. 통화 뒤 고칠 말이 있으면 그 항목의 ‘고치기’에서 바꾸고 ‘게시’를 누르세요. 이 메뉴를 보는 모든 사람에게 새 스크립트가 보이고, 이미 띄운 창은 다음 회사로 넘어갈 때 바뀝니다. 지난 판은 남아 있어 다시 되돌릴 수 있습니다. 볼 사람 지정에서 ‘기록까지’로 지정한 직원도 고쳐 게시할 수 있고, ‘보기만’은 읽기만 합니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황', action:'처음 한 번은 ‘스크립트 쓰기’를 눌러 내용을 붙여 넣고 게시해 주세요.'
  },
  {
    key:'20261224-parent-access', date:'2026-12-24', title:'모회사 유치 현황을 볼 사람 지정', roles:['operations_manager'],
    summary:'모회사 유치 현황 위쪽의 ‘볼 사람 지정’에서 직원을 골라 이 메뉴를 보여 줄 수 있습니다. ‘보기만’은 조회만, ‘기록까지’는 활동·협의·단계·일정·회사 정보·자료 저장까지 할 수 있습니다. 보상 약정, 매출·정산, 월간 용역 서류 등재, 영업자 등록과 연결은 지정해도 열리지 않습니다. 해제하면 바로 볼 수 없습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황'
  },
  {
    key:'20261224-parent-quick', date:'2026-12-24', title:'모회사 전화 돌리기와 바로 기록', roles:['operations_manager'],
    summary:'회사를 누르면 전화번호와 현재 상황이 바로 보입니다. 전화한 뒤 ‘전화 완료’나 부재중·다시 전화·관심 있음·거절·번호 오류를 누르면 저장됩니다. 메모는 먼저 적어도 되고 저장한 뒤 이어 적어도 됩니다. ‘다음 회사’를 눌러 계속 전화하고, 잘못 눌렀으면 ‘되돌리기’를 누르세요. 협의 중인 회사는 전화·카톡·메일·미팅·방문을 골라 저장합니다. 협의 안건, 활동 이력, 자료함은 ‘자세히 보기’에 있습니다. 우편 후속은 전화 돌리기로 이름이 바뀌었고, 관심이 확인된 회사만 협의 진행으로 넘어갑니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황'
  },
  {
    key:'20261224-parent-negotiation', date:'2026-12-24', title:'모회사 안건별 협의와 영업자 현황', roles:['operations_manager'],
    summary:'회사 화면의 ‘자세히 보기’에 있는 협의에서 인원·지분·용역비 같은 안건별로 상대 의견과 우리 답변을 기록하세요. 우리 차례인 안건이 먼저 보이고 답을 기다린 날수가 표시됩니다. 상대가 나중에 답하겠다고 하면 ‘다음 차례’를 상대로 고르고, 합의·보류·차례 변경은 안건의 ‘안건 정리’에서 하세요. 바꾼 시각과 사유가 대화에 남습니다. 지난 활동은 활동 이력의 ‘안건 연결’에서 직접 연결할 수 있습니다. 약정 찾기는 영업자 현황 안으로 옮겼습니다. 영업자 현황에서 한 사람이 맡은 회사를 모두 볼 수 있으니, 회사마다 소개·유치·관리 영업자를 연결해 주세요. 연결한 영업자 이름으로 회사를 검색할 수 있고, 기존 모회사에는 ‘관리 기록’을 남길 수 있습니다. 연결만으로 보상이 확정되지는 않습니다. 100인 이상 후보 찾기는 없앴고, 직원 수 필터와 회사 추가는 그대로 쓸 수 있습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황'
  },
  {
    key:'20261224-parent-stages', date:'2026-12-24', title:'모회사 진행표 7단계와 바로 변경', roles:['operations_manager'],
    summary:'진행표가 접촉, 제안·협의, 구두 확정, 계약, 출자금, 주주명부, 산입 시작의 7단계로 바뀌었습니다. 동그라미를 누르면 단계를 바로 바꿀 수 있습니다. 활동을 기록할 때 이번 결과를 고르면 진행 상태가 반영되며, 메일·자료 전달은 결과를 꼭 골라야 합니다. 날인·입금·등재·산입 확인은 단계 창에서 날짜와 근거를 직접 입력하세요. 이미 계약서를 보낸 회사는 계약 단계에서 초안 발송·문구 조율·최종안 합의 중 하나를 골라 주세요.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황'
  },
  {
    key:'20261223-parent-compensation', date:'2026-12-23', title:'모회사 영업자·보상 약정 검토', roles:['operations_manager'],
    summary:'회사 상세에서 영업자별 역할과 배분 근거를 확인하세요. 매출·정산에서는 해당 용역월의 실제 수금과 지급 이력을 대조하세요. 주식대금은 제외하며 시뮬레이션 금액은 지급 승인이나 송금 근거로 쓸 수 없습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황'
  },
  {
    key:'20261223-parent-workflow', date:'2026-12-23', title:'모회사 자료 입력과 후속 연락', roles:['operations_manager'],
    summary:'등재 대기·미회신 바로가기로 회사를 찾고 최근 발송 내역을 확인한 뒤 활동을 빠르게 기록하세요. 모바일에서는 회사 상세에서 목록으로 돌아갈 수 있습니다. 미저장 자료는 현재 화면에서만 회사별로 남으니 이동하거나 새로고침하기 전에 저장하세요.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황'
  },
  {
    key:'20261223-workspace', date:'2026-12-23', title:'업무 화면 이동과 저장', roles:updateRoles,
    summary:'화면 제목과 도구 모음의 배치를 맞추고 선택 상태와 저장·취소·확정 버튼을 구분했습니다. 키보드로 메뉴를 옮기면 화면 제목에 초점이 갑니다. 미저장 안내가 뜨면 이동을 취소하고 입력 내용을 확인하세요.',
    menu:'dashboard', menuLabel:'대시보드'
  },
  {
    key:'20261223-monthly-summary', date:'2026-12-23', title:'월간 용역 서류 저장과 발송 요약', roles:['operations_manager'],
    summary:'선택한 월의 저장 범위와 발송 요약을 확인하세요. 서류를 저장해도 메일이 자동으로 발송되지는 않습니다.',
    menu:'monthly_client_documents.manage', menuLabel:'월간 용역 서류'
  },
  {
    key:'20261223-sales-card', date:'2026-12-23', title:'매출 거래처 카드', roles:['operations_manager'],
    summary:'매출·정산에서 거래처 정보를 카드로 확인하세요.',
    menu:'erp_sales.manage', menuLabel:'매출·정산'
  },
  {
    key:'20261223-parent-candidates', date:'2026-12-23', title:'모회사 등재 대기와 자동 입력 확인', roles:['operations_manager'],
    summary:'기존 모회사는 영업 화면과 집계에서만 빠지고 원장과 이력은 유지됩니다. 유치를 마쳤지만 월간 용역 서류에 올리지 않은 회사는 등재 대기에서 확인하세요. 자료 수치와 활동 기록에는 해당 회사의 저장 자료와 이력에서 확인된 값만 자동 입력됩니다. 활동을 저장하기 전에 실제 수행자를 확인하세요.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황'
  },
  {
    key:'20261222-parent-materials', date:'2026-12-22', title:'모회사별 자료와 활동 확인', roles:['operations_manager'],
    summary:'진행표에서 회사를 선택하면 오른쪽에서 자료와 활동을 확인할 수 있습니다. 수치 초안을 저장하고 보낸 자료와 받은 자료의 버전과 HTTPS 링크를 기록하세요. 발송할 문서는 인쇄에서 PDF로 저장한 뒤 네이버 메일에서 수신자와 첨부 파일을 직접 확인해 보내세요. PDF 저장만으로 메일이 발송되지는 않습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황'
  },
  {
    key:'20261222-parent-post', date:'2026-12-22', title:'모회사 1차 등기우편 발송 확인', roles:['operations_manager'],
    summary:'명단·우편에서 경남경총 회원사와 1차 등기 발송 회사를 찾을 수 있습니다. 미회신 확인 필요를 선택해 후속 연락 대상을 확인하세요. 통합 발송도 회사별로 표시합니다. 자료 단계 확인이나 회신 기록만으로 해당 등기의 수신 여부를 판단할 수 없습니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황'
  },
  {
    key:'20261222-parent-crm', date:'2026-12-22', title:'모회사 영업 이력과 다음 연락', roles:['operations_manager'],
    summary:'회사별 소개자·영업 담당과 활동별 수행자를 구분해 기록하세요. 소개·보고·인계는 접촉 횟수와 마지막 접촉일에서 제외됩니다. 직원 수 100인 이상인 회사를 따로 볼 수 있습니다. 미확인 정보나 확인 후 90일이 지난 정보를 다시 확인하세요. 보류 회사는 타사 계약 만료 30일 전부터 재접촉 대상에 표시됩니다. 다음 연락 내용과 날짜를 남겨 주세요.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황'
  },
  {
    key:'20261222-parent-register', date:'2026-12-22', title:'완료 회사를 월간 용역 서류에 등재', roles:['operations_manager'],
    summary:'모회사 유치 현황의 완료 회사에서 ‘월간 용역 서류에 등재’를 누르고 약칭·지분·인원 한도·지급일수·시작 월을 확인하세요. 시작 월부터 공문·견적서·결과보고서 대상에 들어가며, 확정했거나 발송이 진행된 달은 바뀌지 않습니다. 이미 저장해 둔 시작 월 이후 초안을 열면 새 회사가 ‘저장 안 됨’으로 추가되니 확인하고 저장하세요.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황'
  },
  {
    key:'20261222-parent-pipeline', date:'2026-12-22', title:'모회사 유치 현황 화면', roles:['operations_manager'],
    summary:'고객·영업관리에서 회사별 유치 단계와 영업자 활동을 기록합니다. 계약 완료·주식대금 입금·주주명부 등재가 모두 확인되면 완료입니다. 14일 이상 접촉이 없거나 다음 행동이 없는 회사가 먼저 표시됩니다.',
    menu:'crm.parent_pipeline', menuLabel:'모회사 유치 현황'
  },
  {
    key:'20261222-employee-actions', date:'2026-12-22', title:'직원 관리 메뉴 통합',
    roles:['operations_manager','promotion_lead','department_lead','super_admin'],
    summary:'직원 관리 상단에서 신규 직원 등록, 근로지원인 매칭, 직원앱 가입 승인을 이용하세요. 직원 목록을 볼 수 없는 경우 대시보드의 직원 관리에 허용된 업무만 표시됩니다.',
    menu:'employee.manage', menuLabel:'직원 관리'
  },
  {
    key:'20261222-payroll-adviser', date:'2026-12-22', title:'세무사 검토용 급여대장',
    roles:['operations_manager'], summary:'당월 입사자의 세무 사번과 공제액이 없어도 초안 저장과 엑셀 다운로드가 가능합니다. 회신·확정에서 세무사 회신 엑셀을 대조하면 일치하는 신규 직원의 빈칸을 자동으로 채웁니다. 확인 후 확정하세요.',
    menu:'payroll.manage', menuLabel:'급여 관리'
  },
  {
    key:'20261222-org-primary', date:'2026-12-22', title:'조직도와 인사 주부서 연결',
    roles:['operations_manager'], summary:'조직도에 한 부서만 배치하면 이름이 일치하는 주부서로 연결됩니다. 겸직과 미배치는 직원 관리의 부서 확인에서 점검하세요.',
    menu:'employee.manage', menuLabel:'직원 관리'
  },
  {
    key:'20261222-manager-workflows', date:'2026-12-22', title:'급여 엑셀과 업무 현황', roles:['operations_manager'],
    summary:'급여 초안에서 이전 대장을 바로 선택할 수 있습니다. 직원·근태는 조건별 건수로, 모회사 서류는 회사별 완료 단계로 확인하세요.',
    menu:'payroll.manage', menuLabel:'급여 관리'
  },
  {
    key:'20261222-director-queue', date:'2026-12-22', title:'대시보드 우선 업무', roles:['operations_manager'],
    summary:'상태별 건수를 눌러 업무를 골라 보세요. 경영분석과 업무 보고는 업무 도구에 있습니다.',
    menu:'dashboard', menuLabel:'대시보드'
  },
  {
    key:"20261222-sidebar", date:"2026-12-22", title:"사이드바 접기", roles:updateRoles,
    summary:"PC는 왼쪽 위 « 버튼으로 메뉴를 접고, 모바일은 카테고리만 보기를 누르세요. 원하는 카테고리를 선택하면 하위 메뉴가 펼쳐집니다.",
    menu:"erp.updates", menuLabel:"ERP 업데이트"
  },
  {
    key:'20261221-update-center', date:'2026-12-21', title:'업데이트 센터 사용법',
    roles:updateRoles, summary:'할 일은 처리 후 완료 보고를, 안내는 읽고 확인을 누르세요. 제목을 누르면 세부 내용이 열립니다.',
    menu:'erp.updates', menuLabel:'ERP 업데이트'
  },
  {
    key:'20261221-support-matching', date:'2026-12-21', title:'근로지원인 매칭 등록',
    roles:['promotion_lead'], summary:'근로지원인 한 명당 최대 3명의 장애인 근로자를 연결할 수 있습니다.',
    action:'실제 담당 관계를 확인해 등록하고, 미배정이 발생한 경우 사유를 확인하세요. 매칭 관리 권한이 필요합니다.',
    menu:'employee.support_assignments', menuLabel:'근로지원인 매칭', seat:'office'
  },
  {
    key:'20261221-employee-details', date:'2026-12-21', title:'직원 기본정보 및 인턴 구분 확인',
    roles:['promotion_lead'], summary:'직원 관리의 등록 누락, 부서·직책·인턴 구분과 근로지원인 겸임 여부를 확인합니다.',
    action:'실제 인사자료와 대조하여 누락·불일치를 정리하고 권한 범위에서 수정하세요. 권한이 없는 변경은 운영총괄에 요청하세요.',
    menu:'employee.manage', menuLabel:'직원 관리', seat:'office'
  },
  {
    key:'20261221-briefing-linked', date:'2026-12-21', title:'데일리 브리핑 근로지원인 현황',
    roles:['promotion_lead','operations_manager'], summary:'승인된 연차·반차와 매칭을 대조해 지원 일정 확인이 필요한 경우를 안내합니다. 지원인의 실제 휴무는 따로 확인해야 하며 자동 연차·급여 처리는 하지 않습니다.',
    menu:'daily_briefing.manage', menuLabel:'일일 브리핑'
  },
  {
    key:'20261222-daily-work-controls', date:'2026-12-22', title:'업무일지 저장과 인쇄',
    roles:['department_lead','promotion_lead','operations_manager','ceo'],
    summary:'작성 중에는 일지 저장 또는 저장 후 인쇄를 선택하세요. 저장한 일지를 열면 Word 다운로드와 PDF 저장 / 인쇄를 사용할 수 있습니다.',
    menu:'daily_work.manage', menuLabel:'일일 업무일지'
  }
]);
