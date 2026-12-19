# 자동화 사이트 현황 · 2026-12-18 1차

[확정 기획과 후속 범위](https://app.notion.com/p/43abd4185ef081808740df9ffa9089e4) · [점검기 변경](https://github.com/cetin072/site-ops/pull/6)

## 운영 경계

전략·경영관리에서 로그인한 사용자의 접근 허용 여부를 확인한다. 계정 전체에 자동 권한을 부여하지 않는다. 운영총괄 역할과 확인된 소유자 UUID가 일치할 때만 전체 조회, 수동 확인 기록과 점검 요청이 가능하다. 별도 허가한 관리자는 지정된 ID만 읽는다. 메뉴 위임만으로 원본을 읽을 수 없다. 외부 사이트 설정, 발행, 고객 데이터와 심사 신청은 다루지 않는다.

## 운영 연결

- 2026-12-19 · 사이트별 요약에 원고 작성과 발행을 담당하는 도구를 구분해 표시한다. 확인한 도구 이름은 `app/assets/site-dashboard.mjs`에 기록하고, 근거가 없는 항목은 ‘확인 필요’로 표시한다. 실행 결과나 점검 작업으로 원고 작성 도구를 추정하지 않는다.

- site-ops의 dashboard.yml이 공개 5곳을 점검한다. 각 발행 저장소는 erp-report.yml에서 자기 저장소만 읽는다. 두 종류 모두 main에서 GitHub OIDC로 site-report에 전송한다. 개인 액세스 토큰은 쓰지 않는다.
- site-report는 발급자, 서명, 본문 해시를 포함하는 대상, 만료, 소유자 및 저장소 ID, 워크플로와 브랜치를 확인한다. 서비스 키는 서버 내부에서만 사용한다. source와 실행 번호·시도 번호가 같으면 한 번만 저장한다.
- site_dashboard_reports 마이그레이션을 먼저 적용하고 site-report와 site-dashboard를 게시한다. site-dashboard는 사용자 JWT를 DB에 전달하고 site_dashboard_access로 제한한 범위에서만 최신 점검과 이전 5회 이력을 읽는다. SITE_DASHBOARD_ENABLED는 운영 함수에서만 사용한다.
- 지금 점검은 소유자에게만 허용하며 5분 간격으로 공개 홈만 확인한다. 예약·발행 상태는 저장소별 수신 시각을 따로 본다. 접근 중단은 access 회수로 처리하며 이력은 보존한다.
- 테스트는 node --test tests/site-dashboard.test.mjs tests/app-role-navigation.test.js 및 node tests/site-dashboard-browser.mjs로 실행한다.
