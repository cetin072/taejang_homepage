// Menu access and navigation belong to dashboard-shell. Keep only task instructions here.
const guides = {
  dashboard: {
    title: '첫 출근에 업무 화면 익히기', keywords: '신입 입사 처음 시작 도움말 로그인 비밀번호',
    steps: ['본인 계정으로 로그인했는지 확인하세요. 넓은 화면에서는 상단에 이름과 역할이 보입니다.', '메뉴 검색에 업무 이름을 입력하세요. 작은 화면에서는 왼쪽 위 ☰를 먼저 누르세요.', '업무 화면에서 이 매뉴얼을 다시 열면 해당 안내가 먼저 나옵니다. 닫기 또는 Esc로 작업에 돌아가세요.'],
    done: '상단 제목이 찾던 업무와 일치합니다.',
    caution: '메뉴가 없으면 검색어를 지우고 담당자에게 역할과 권한을 확인하세요. 비밀번호는 공유하지 마세요.'
  },
  'erp.updates': {
    title: '바뀐 기능과 내 할 일 확인하기', keywords: '패치 노트 변경사항 공지 새 기능',
    steps: ['미처리에서 내게 온 안내를 열고 읽은 뒤 확인을 눌러 읽은 기록을 남기세요.', '할 일이 있으면 관련 메뉴에서 처리하고 돌아와 조치 완료 보고를 누르세요.'],
    done: '미처리에서 사라진 항목은 전체 기록에서 확인 완료 또는 조치 완료 보고 상태를 볼 수 있습니다.',
    caution: '미리보기에서는 확인 기록이 저장되지 않습니다.'
  },
  'daily_work.manage': {
    title: '오늘 한 일 기록하기', keywords: '일지 업무보고 작업기록지 인쇄',
    steps: ['일지 작성에서 작성일과 근무 시간대를 고르세요.', '실제로 한 업무와 보고할 내용을 구분해 적고 일지 저장을 누르세요.'],
    done: '이전 일지에서 작성일과 작성자로 검색해 내용을 다시 볼 수 있습니다.',
    caution: '일정을 가져왔다면 취소되거나 아직 하지 않은 일은 빼세요.'
  },
  'daily_briefing.manage': {
    title: '아침 공유문 준비하기', keywords: '카톡 카카오톡 메시지 브리핑',
    steps: ['브리핑 날짜를 고르고 최신 자료 불러오기로 근무 현황과 일정을 확인하세요.', '오늘 특이사항을 적고 초안을 저장하세요. 메시지 보기로 읽은 뒤 확정하세요.'],
    done: '브리핑 이력에 해당 날짜의 확정본이 보입니다.',
    caution: '공유 요청만으로 전송을 확인할 수 없습니다. 실제 대화방을 확인하세요.'
  },
  'notice.manage': {
    title: '직원앱에 공지 준비하기', keywords: '공지사항 알림 공고 게시',
    steps: ['+ 공지 등록을 누르고 대상과 게시 시각을 확인하세요.', '제목과 본문을 입력해 비공개 저장하세요. 검토가 필요하면 운영총괄에게 상신하세요.'],
    done: '등록된 공지에서 제목과 게시 상태를 확인할 수 있습니다.',
    caution: '비공개 저장만 한 공지는 직원에게 보이지 않습니다.'
  },
  'attendance.view': {
    title: '출퇴근 누락 찾기', keywords: '근태 출석 지각 퇴근 출근 기록 근무시간',
    steps: ['확인할 날짜를 고르고 이름·사번 검색으로 직원을 찾으세요.', '확인 필요만 켜고 출근과 퇴근 중 어느 시각이 비었는지 살펴보세요.'],
    done: '확인할 직원과 날짜, 누락된 시각을 구분할 수 있습니다.',
    caution: '빈칸만 보고 결근으로 판단하지 마세요. 휴가와 근무 대상 여부부터 확인하세요.'
  },
  'attendance.correct': {
    title: '빠진 출퇴근 시간 추가·정정하기', keywords: '근태 수정 오류 누락 보정',
    steps: ['날짜와 직원을 확인하고 출근 또는 퇴근에서 누락 시간 추가나 시간 정정을 고르세요.', '확인한 시각을 입력하세요. 기존 기록 정정 시 변경 사유를 5자 이상 적고 보정 저장을 누르세요.'],
    done: '직원별 시각과 보정 이력에 변경 내용이 표시됩니다.',
    caution: '출근과 퇴근이 모두 빠졌다면 출근부터 등록하세요.'
  },
  'leave.manage': {
    title: '휴가 신청 검토하기', keywords: '월차 연차 반차 잔여 휴가 승인 반려',
    steps: ['연차 신청·승인에서 승인 대기 건을 찾아 직원과 사용일을 확인하세요.', '종일·앞 반차·뒤 반차와 잔여 일수를 대조한 뒤 승인 또는 반려를 선택하고 처리 저장을 누르세요.'],
    done: '전체 내역에서 해당 신청의 처리 상태가 바뀝니다.',
    caution: '연차 대리 등록은 등록과 동시에 승인되므로 기존 신청을 먼저 확인하세요.'
  },
  'payroll.manage': {
    title: '월 급여 초안 점검하기', keywords: '월급 임금 정산 월마감 급여대장 엑셀',
    steps: [
      '급여월을 골라 조회하고 월 마감 누락 점검에서 확인할 항목을 찾으세요.',
      '연도별 기준 대조를 펼쳐 공휴일 차이, 기준 시급과 보험료율을 확인하세요.',
      '고용장려금 점검에서 장려금 조회를 눌러 신청액·결정액·입금액을 대조하세요.',
      '출근부 불러오기 후 대상자와 근무 시간을 대조하세요. 입력 오류를 고친 뒤 초안 저장·엑셀 다운로드를 누르세요.'
    ],
    done: '해당 급여월에 저장 초안이 있고 엑셀에 대상자가 포함됩니다.',
    caution: '초안 저장 뒤에도 세무 회신 대조와 확정이 남아 있습니다.'
  },
  'payslip.issue': {
    title: '확정된 명세서 전달 기록하기', keywords: '월급 임금 급여명세표 교부 발급',
    steps: ['급여월과 직원을 확인하고 명세서 열기로 이름과 지급일을 대조하세요.', '인쇄한 명세서를 본인에게 전달한 뒤 교부 완료 처리를 누르세요.'],
    done: '해당 직원 옆에 교부 완료와 날짜가 표시됩니다.',
    caution: '재정산 중이면 이전 확정본일 수 있습니다. 발행 버전을 확인하세요.'
  },
  'employee.organization': {
    title: '부서와 소속 확인하기', keywords: '직원 조직 팀 담당자 근무지',
    steps: ['조직도에서 찾는 부서를 확인하세요.', '해당 부서의 직원 이름과 소속을 함께 확인하세요.'],
    done: '같은 이름의 직원도 소속으로 구분할 수 있습니다.',
    caution: '조직을 확인할 때는 부서 추가나 배치 변경을 할 필요가 없습니다.'
  },
  'employee.manage': {
    title: '기존 직원 정보 수정하기', keywords: '인사 사원 직원 검색 연락처',
    steps: ['직원 목록에서 이름과 소속을 대조하고 해당 직원을 여세요.', '바뀐 항목만 고치고 직원정보 저장 또는 수정 요청 보내기를 누르세요.'],
    done: '저장한 값이 보이거나 요청 접수 안내가 나옵니다.',
    caution: '수정 요청은 승인 후에 반영됩니다. 같은 요청을 반복하지 마세요.'
  },
  'employee.new': {
    title: '입사자 등록 또는 등록 요청하기', keywords: '신규 사원 신입 인사 채용',
    steps: ['이미 등록된 직원인지 확인하고 이름과 입사일, 소속을 입력하세요.', '직책을 대조하고 표시된 직원 등록 또는 등록 요청 보내기를 누르세요.'],
    done: '직원이 등록되거나 요청 접수 안내가 나옵니다.',
    caution: '등록 요청만 한 경우 승인 여부를 확인하고 중복 등록을 피하세요.'
  },
  'account.approval': {
    title: '가입 계정과 직원 연결하기', keywords: '회원가입 신청 로그인 계정 승인',
    steps: [
      '연결할 기존 직원을 고르고, 직원번호를 확인한 뒤 이름과 입사일을 신청 정보와 대조하세요.',
      '신원이 일치할 때만 확인란에 체크하고 앱 업무 권한을 선택하세요.',
      '기존 직원 연결 후 가입 승인을 누르세요.'
    ],
    done: '처리한 계정이 승인 대기 목록에서 빠집니다.',
    caution: '신규 직원 생성 승인은 운영총괄만 가능합니다. 동명이인을 잘못 연결하지 마세요.'
  },
  'employee.support_assignments': {
    title: '직원별 근로지원인 연결하기', keywords: '지원인 담당자 배정 매칭',
    steps: ['근로지원인 매칭 열기를 누르고 대상 직원과 실제 담당 근로지원인을 대조하세요.', '직원별 담당자를 지정하고 저장하세요.'],
    done: '직원 옆에 맞는 근로지원인이 표시됩니다.',
    caution: '근로지원인 한 명당 최대 3명까지 연결할 수 있습니다.'
  },
  'erp_sales.manage': {
    title: '상품 판매 초안 만들기', keywords: '고객 거래처 영업 매출 등록 기준정보',
    steps: ['상품 판매 등록에서 고객을 확인하고 상품 추가로 판매할 품목을 넣으세요.', '수량과 단가를 대조하고 금액 확인 후 초안 저장을 누르세요.'],
    done: '거래처와 합계 금액이 원본 주문과 일치합니다.',
    caution: '검토 중이라면 판매 등록·확정을 누르지 마세요.'
  },
  'erp_sales.quotation': {
    title: '견적 금액과 출력물 확인하기', keywords: '견적서 PDF 인쇄 부가세',
    steps: [
      '거래처 불러오기에서 고객을 고르세요. 목록에 없으면 거래처 칸에 이름을 직접 입력하고 거래처 상세 정보를 펼쳐 채우세요.',
      '건명과 견적일을 적으세요. 첫 줄에 품명·수량·단가를 입력하고, 품목이 더 있으면 + 품목 추가를 누르세요.',
      '견적서 미리보기에서 금액을 확인하세요. 인쇄 · PDF로 저장을 누른 뒤 프린터 또는 PDF 저장을 선택하세요.'
    ],
    done: '미리보기의 거래처와 최종 견적액이 요청 내용과 일치합니다.',
    caution: '부가세 기준과 유효기간을 확인한 뒤 전달하세요.'
  },
  'erp_sales.contracts': {
    title: '용역 계약과 월 매출 대조하기', keywords: '청구 수금 입금 정산',
    steps: ['대상 회사의 연결 거래처와 계약 기간을 확인하세요.', '월 매출 조회에서 청구할 달을 고르고 계약 금액과 비교하세요.'],
    done: '해당 월의 매출과 청구 대상 회사가 계약 내용과 일치합니다.',
    caution: '조회되지 않으면 계약 기간과 거래처 연결을 먼저 확인하세요.'
  },
  'monthly_client_documents.manage': {
    title: '회사별 용역 서류 준비하기', keywords: '공문 견적서 결과보고서 메일 발송 월간서류',
    steps: ['기준 월과 회사를 고르고 활동 일정과 공급가액을 대조하세요.', '차수에 맞는 공문·견적서 또는 결과보고서를 받아 회사명과 내용을 확인하세요.'],
    done: '받은 파일의 회사명과 기준 월, 금액이 모두 맞습니다.',
    caution: '메일 초안 복사만으로는 발송되지 않습니다. 실제 전송 후 발송 완료로 기록하세요.'
  },
  'logistics.manage': {
    title: '물류 견적 작성하기', keywords: '택배 운임 포장 박스 배송 거래',
    steps: ['새 견적에서 고객과 견적일을 확인하고 입고지와 발송지를 입력하세요.', '재포장 수량과 최종 출고 박스 수를 구분하고 부가서비스와 운임을 확인하세요.'],
    done: '견적에 요청한 작업 항목과 수량, 운임이 반영됩니다.',
    caution: '예상 잔액과 실제 차감 내역을 구분하세요.'
  },
  'logistics.sales': {
    title: '스마트스토어 제안과 다음 연락 남기기', keywords: '바로물류 영업 스토어 판매자 톡톡 가져오기 수신거부',
    steps: ['오늘 연락할 곳을 누르고 스토어의 문의 경로와 제안 포인트를 확인하세요.', '연락한 뒤 활동 기록에 경로와 내용을 적고 다음 연락일을 정하세요.'],
    done: '활동 이력에 기록이 남고 단계와 다음 연락일이 맞습니다.',
    caution: '이 화면은 메시지를 보내지 않습니다. 연락 전에 상대의 사전 동의를 확인하고 수신거부한 스토어에는 연락하지 마세요.'
  },
  'crm.parent_pipeline': {
    title: '영업 연락과 다음 일정 남기기', keywords: 'CRM 고객 상담 전화 모회사 유치 영업일지',
    steps: ['연락한 회사를 찾아 담당자와 연락 방법을 확인하세요.', '대화 결과를 적고 다음 연락을 정한 뒤 기록 저장을 누르세요.'],
    done: '회사 이력에 활동이 남고 다음 연락 날짜가 맞습니다.',
    caution: '다음 연락 확인 필요가 뜨면 활동을 다시 등록하기 전에 일정부터 확인하세요.'
  },
  'strategy.reports': {
    title: '이전 전략보고 찾기', keywords: '경영 보고서 검색 답변',
    steps: ['보고 기준월을 고르고 보고 이력에서 날짜와 시간대를 찾으세요.', '필요하면 보고서 검색에서 핵심 단어를 찾고 보고 내용과 답변을 여세요.'],
    done: '찾던 날짜의 보고와 자료 확인 상태를 볼 수 있습니다.',
    caution: '일부 자료 확인 필요가 있으면 해당 수치의 원본을 먼저 대조하세요.'
  },
  'strategy.sites': {
    title: '자동화 사이트 발행 점검하기', keywords: '블로그 예약 공개 글',
    steps: ['확인 필요만 보기로 범위를 좁히세요.', '해당 사이트의 최근 공개 글과 발행 정보 수신 시각을 확인하세요.'],
    done: '예약을 다시 확인할 곳과 발행 정보가 늦게 온 곳을 구분할 수 있습니다.',
    caution: '정보가 수신되지 않았다면 실제 공개 여부를 따로 확인하세요.'
  },
  'promotion.write': {
    title: '홍보 글 작성해 검토 요청하기', keywords: '홍보글 새글 게시물 사진 상신',
    steps: ['제목과 본문을 작성하고 사용할 수 있는 사진만 첨부하세요.', '본문과 사진을 다시 읽고 검토할 사람에게 글을 보내세요.'],
    done: '보낸 글에 작성한 제목과 진행 상태가 표시됩니다.',
    caution: '검토를 요청해도 홈페이지에 바로 공개되지 않습니다.'
  },
  'promotion.review': {
    title: '홍보 글 승인·보완 판단하기', keywords: '홍보글 검토 결재 반려',
    steps: ['검토할 글을 열어 날짜, 사실관계와 사진 공개 범위를 확인하세요.', '수정할 곳이 있으면 구체적인 이유를 적어 보완을 요청하세요. 문제가 없으면 승인하세요.'],
    done: '처리한 글의 검토 상태가 변경됩니다.',
    caution: '승인 후에도 다음 검토 단계나 발행 절차가 남을 수 있습니다.'
  },
  'promotion.revision': {
    title: '보완 요청에 따라 다시 보내기', keywords: '홍보글 반려 수정 재상신',
    steps: ['보완 사유를 읽고 해당 글을 여세요.', '지적된 내용과 사진을 수정하고 다시 검토를 요청하세요.'],
    done: '해당 글이 보완 대기에서 벗어납니다.',
    caution: '새 글을 만들면 이전 검토 이력이 이어지지 않습니다.'
  },
  'promotion.sent': {
    title: '보낸 홍보 글 진행 상황 확인하기', keywords: '홍보글 검토 승인 이력',
    steps: ['보낸 글에서 작성한 제목을 찾으세요.', '진행 상태와 보완 요청 여부를 확인하세요.'],
    done: '검토를 기다릴 글과 수정할 글을 구분할 수 있습니다.',
    caution: '목록에 이미 있는 글을 중복 제출하지 마세요.'
  },
  'promotion.publication': {
    title: '승인된 홍보 글의 발행 여부 확인하기', keywords: '홍보글 홈페이지 게시 공개 발행 현황',
    steps: ['발행 대상 글의 제목을 찾아 승인본과 대조하세요.', '발행 상태를 확인하고 공개된 경우 홈페이지에서도 본문을 확인하세요.'],
    done: '발행을 기다리는 글과 공개된 글을 구분할 수 있습니다.',
    caution: '발행 현황만 보이는 경우 담당자에게 발행을 요청하세요.'
  },
  'promotion.existing': {
    title: '이미 공개한 글 확인하기', keywords: '홍보글 홈페이지 게시물 보관 복원',
    steps: ['공개 글 목록에서 제목과 날짜로 원문을 찾으세요.', '홈페이지 게시물과 대조하고 수정하거나 보관할 글이 맞는지 확인하세요.'],
    done: '대상 원문과 현재 공개 상태를 확인할 수 있습니다.',
    caution: '보관이나 복원은 홈페이지 공개 범위에 영향을 줍니다.'
  },
  settings: {
    title: '사이드바 메뉴 표시 조정하기', keywords: '역할 권한 설정 숨김',
    steps: ['직책·역할별 사이드바 메뉴에서 적용 대상이 개인인지 역할 전체인지 확인하세요.', '표시할 항목을 고르고 메뉴 설정 저장을 누르세요.'],
    done: '저장 안내가 나오고 대상의 설정을 다시 확인할 수 있습니다.',
    caution: '개인 설정이 공통 설정보다 우선합니다. 표시 설정으로 업무 권한이 부여되지는 않습니다.'
  }
};

const normalize = value => value.toLowerCase().replace(/[\s·.,/]+/g, '');

export function manualTopics(menus, activeView, query = '') {
  const byKey = new Map(menus.map(menu => [menu.key, menu]));
  const term = normalize(query);
  const topics = [];
  for (const [key, guide] of Object.entries(guides)) {
    const menu = byKey.get(key);
    if (!menu) continue;
    const fields = [menu.label, guide.title, guide.keywords, ...guide.steps, guide.done, guide.caution];
    if (term && !fields.some(field => normalize(field).includes(term))) continue;
    const topic = { ...menu, ...guide };
    if (key === activeView) topics.unshift(topic);
    else topics.push(topic);
  }
  return topics;
}

function element(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

export function showManual(dialog, menus, activeView, navigate) {
  const search = dialog.querySelector('#erp-manual-search');
  const results = dialog.querySelector('#erp-manual-results');
  const status = dialog.querySelector('#erp-manual-status');
  function render() {
    const topics = manualTopics(menus, activeView, search.value);
    status.textContent = topics.length ? '내가 열 수 있는 업무 ' + topics.length + '개' :
      '일치하는 업무가 없습니다. 검색어를 줄이거나 담당자에게 메뉴 권한을 확인하세요.';
    results.replaceChildren();
    results.scrollTop = 0;
    for (const topic of topics) {
      const current = topic.key === activeView;
      const item = document.createElement('details');
      item.dataset.manualKey = topic.key;
      item.open = topic === topics[0];
      const summary = document.createElement('summary');
      summary.append(element('span', (current ? '현재 화면 · ' : '') + topic.label), element('strong', topic.title));
      const steps = document.createElement('ol');
      for (const step of topic.steps) steps.append(element('li', step));
      item.append(summary, steps);
      for (const [label, value] of [['완료 확인', topic.done], ['주의', topic.caution]]) {
        const line = document.createElement('p');
        line.append(element('b', label), value);
        item.append(line);
      }
      if (!current) {
        const go = element('button', topic.label + ' 바로가기');
        go.type = 'button';
        go.className = 'button button-quiet';
        go.dataset.manualGo = topic.key;
        go.onclick = () => {
          dialog.close();
          navigate(topic.key);
        };
        item.append(go);
      }
      results.append(item);
    }
  }
  search.oninput = render;
  render();
}
