# 본인 전용 전략보고 V1

## 결정과 현재 상태

2026-11-29 요청: 전략기획실 자료를 노션에 누적하면서 운영총괄이 별도로 보고를 받고 답변할 경로를 마련한다. 보고 시간은 매일 한국시간 오전 8시와 오후 6시다. 기존 태장 업무플랫폼과 개인 업무수첩의 인증·저장 기능을 재사용한다.

현재 범위는 기능 브랜치의 구현·검증·Draft PR이다. 사용자 승인 전 main 병합, Ready for review 전환, Production 배포·환경 변경, 운영 DB 기록, 자동화의 ERP writer 활성화를 하지 않는다. 이 문서는 운영 반영 완료 기록이 아니다.

노션은 AI가 관리하는 업무 원본이다. 이 화면은 보고 사본과 보고별 사용자 답변을 저장한다. 별도 직원 공지나 전 직원 브리핑을 만들지 않는다. 개인 업무수첩의 일반 메모와 다른 기관 자료를 이 화면에 모으지 않는다.

## 사용 흐름

1. 운영총괄이 기존 태장 로그인 후 **내 전략보고** 메뉴를 연다. PC와 모바일 웹에 같은 기능을 제공한다.
2. 선택한 달의 오전·점심·오후 보고를 읽는다. 자료 확인 시각, 보고 저장 시각, 화면 조회 시각은 구분한다.
3. 보고에 결정·추가 상황을 남긴다. 답변은 해당 보고 ID를 참조하는 별도 note로 저장한다.
4. 다음 자동화 실행이 처리 대기 답변을 읽고 노션 원본과 새 보고에 반영한다. 실제 반영한 답변만 처리 근거를 남긴다.
5. 저장 실패나 조회 실패는 화면에 표시한다. 보고를 바꾸거나 실패 후 재시도해도 현재 화면에서 작성한 답변은 유지된다. 페이지 자체를 닫으면 미저장 초안은 사라질 수 있으므로 다른 메뉴 이동 시 기존 Shell의 변경 경고를 사용한다.

긴급 요청은 ChatGPT 대화에서 별도로 전달한다. 화면에 답변을 저장했다는 뜻과 자동화가 검토·반영했다는 뜻을 구별한다. 화면을 계속 열어 놓아도 백그라운드에서 새 보고를 자동 생성하거나 메시지를 발송하지 않는다. 화면 진입과 새로고침이 저장된 보고를 읽는다.

## 구성과 책임

| 영역 | 책임 | 기존 계약 |
| --- | --- | --- |
| ChatGPT 예약 실행 | 노션·승인된 업무 자료 확인, 08/18 보고 생성, 답변 검토 | 기존 Automation과 연결된 Supabase MCP |
| 노션 전략기획실 | 사업 현황·근거·결정 원본 누적 | 기존 페이지와 데이터베이스 |
| `scripts/strategy-report-sql.mjs` | 좁은 관리자 SQL 생성, 입력 검증·충돌 방지·답변 처리 영수증 | 기존 `worklog.work_records` |
| `netlify/functions/strategy-reports.mjs` | 실제 ERP 세션·운영총괄·본인 workspace 확인, 보고 읽기와 답변 RPC 호출 | `personal-worklog.mjs`의 검증 흐름을 독립 복제 |
| `app/assets/strategy-reports.mjs` | 월별 보고·답변 UI, 상태와 오류, 초안 보존 | 기존 Shell·navigation·CSS |

권한 확인은 기존 인증과 문서에 지정된 단일 수신자를 사용한다. 직원앱 native 패키지·직원 공지·기존 오전/오후 카카오 브리핑은 이 기능과 독립적으로 동작한다.

## 읽기와 답변 권한

`/api/strategy-reports`는 GET과 POST만 받는다. 기존 ERP bearer token을 `/auth/v1/user`로 확인하고 검증된 Auth UUID가 서버 함수 전용 `TAEJANG_STRATEGY_OWNER_USER_ID`에 지정한 김형철 계정인지 대조한다. 이어 `get_my_access_context`에서 active 상태·실제 `operations_manager` 역할을 확인한다. 다른 계정이나 역할 미리보기는 거부한다. 기존 `WORKLOG_UNIFIED_READ_ENABLED=true`가 필요하다.

업무수첩 전략보고는 개인 모듈이다. 검증된 계정에 대한 GET 성공 응답에만 `personalAccess: true`를 반환한다. 앱은 현재 계정의 이 응답을 받기 전까지 메뉴와 오류를 숨긴다. 로그아웃·계정 전환·권한 거부 시 메뉴와 본문을 지운다.

배포 전 서버 측 함수 설정에 실제 수신자 Auth UUID를 등록하고, 위치·계정·값의 형식을 대조한다. 설정이 없거나 잘못되면 보고 API가 닫힌다. 서버의 권한 확인 응답을 검증한 뒤 이에 의존하는 새 업무수첩 설치본을 배포한다.

클라이언트가 사용자·workspace·역할을 지정할 수 없다. 서버가 현재 사용자가 소유한 단 하나의 개인 workspace와 owner membership을 확인한다. Supabase 요청에는 그 사용자의 bearer token과 기존 publishable key를 전달하며 RLS를 유지한다.

보고 조회 범위는 본인 workspace, `created_by_user_id IS NULL`, `action_kind=note`, `institution=태장`, 취소되지 않은 행, 아래 정확한 marker와 system author다. automationId는 형식을 검증한다. 실제 automationId·workspaceId·ownerUserId를 공개 코드에 하드코딩하지 않는다. NULL creator 보고는 기존 RLS에서 owner가 읽을 수 있고 사용자가 직접 수정할 수 없다.

답변 조회 범위는 같은 workspace, `created_by_user_id=현재 사용자`, 정확한 reply marker와 현재 표시 중인 보고 ID다. 일반 개인 메모 내용을 읽어 화면에 노출하지 않는다. 단, 저장 충돌 검사는 기존 RPC의 전체 unique key 범위에서 수행하고, 다른 종류의 원본이 발견되면 내용 노출 없이 409로 중단한다.

POST는 보고 ID, 요청 UUID, 최대 6,000자 일반 텍스트만 받는다. 보고 접근 범위를 다시 확인한 뒤 기존 단건 RPC를 호출한다:

```
worklog.save_my_worklog_with_schedule
p_record_type = 'other'
p_status = 'in_progress'
p_institution = '태장'
p_schedule_title = NULL
p_schedule_starts_at = NULL
```

`p_content`, `p_original_text`, `p_source_excerpt`에 동일한 답변 원문을 넣는다. `actionEngine.actionKind=note`와 KST journalDate가 note projection을 생성하며 `fieldProvenance.institution=user_confirmed`가 태장 기관 표시를 보존한다. 일정·매출·공지·장려금 금액으로 저장하지 않는다.

재시도 키는 요청 UUID와 보고 ID+본문의 hash로 묶는다. 응답이 유실된 재시도는 기존 답변을 반환하며 처리 metadata를 초기화하지 않는다. 실패 후 본문을 고쳐 재시도하면 별도 키를 사용해 앞선 원문을 덮어쓰지 않는다.

## 저장 계약

보고 note의 기존 DB 상태는 `completed`, 별도의 자료 확인 상태는 metadata의 `ok / partial / failed`다.

```json
{
  "author": {
    "kind": "chatgpt_automation",
    "automationId": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  },
  "fieldProvenance": { "institution": "user_confirmed" },
  "actionEngine": { "actionKind": "note", "journalDate": "2026-12-01" },
  "taejangStrategy": {
    "schema": "v1",
    "kind": "report",
    "kstDate": "2026-12-01",
    "slot": "morning",
    "status": "ok",
    "observedAt": "2026-11-30T23:00:00Z",
    "generatedAt": "2026-11-30T23:05:00Z",
    "notionUrl": "https://app.notion.com/p/synthetic-page",
    "processedReplyIds": [],
    "remainingReplyIds": []
  }
}
```

위 값은 전부 합성 예시다. 실제 식별자·재무 자료를 저장소 fixture나 PR 본문에 넣지 않는다. 실패 보고는 자료 확인 시각이 불명확하면 `observedAt=null`로 둔다. 자료를 확인하지 못한 실행을 확인 완료로 표시하지 않는다.

답변 metadata:

```json
{
  "fieldProvenance": { "institution": "user_confirmed" },
  "actionEngine": { "actionKind": "note", "journalDate": "2026-12-01" },
  "taejangStrategy": {
    "schema": "v1",
    "kind": "reply",
    "reportId": "44444444-4444-4444-8444-444444444444",
    "processing": "pending"
  }
}
```

반영한 뒤에는 reply의 `taejangStrategy`에 `processing=processed`, `processedAt`, `processedByReportId`만 추가·갱신한다. 본문·원문·작성자를 변경하지 않는다. DB의 정상 updated_at trigger는 적용한다. 처리 트랜잭션의 `processedAt`과 `updated_at`이 마이크로초까지 같은 경우만 처리 증거로 인정한다. 사용자가 답변을 수정해 두 값이 달라지면 화면은 다시 반영 대기로 표시한다. 처리 증거가 reply 자체에 있으므로 월이 바뀌어도 과거 월의 답변 상태가 유지된다.

## 관리자 producer: 승인 후 연결

기존 user RPC는 `auth.uid()`가 필요하므로 예약 실행이 임의로 사용자 세션을 만들어 호출하지 않는다. 승인된 기존 Supabase MCP 관리자 SQL 권한으로 위 종류의 보고만 저장한다. 작성자 칼럼은 NULL이며 `metadata.author`가 실제 자동화 출처를 남긴다. 사용자 작성자로 위장하지 않는다.

생성기는 SQL 문자열만 반환한다. 네트워크·DB 실행 기능과 비밀값이 없다. `createStrategyReportStatements(payload)`는 `reportSql`, `processRepliesSql`, 두 문장을 묶은 `batchSql`을 반환한다. CLI는 JSON을 표준입력으로 읽고 SQL을 출력한다. 이 출력에 실제 자료가 포함될 수 있으므로 공개 로그·artifact에 넣지 않는다.

입력은 다음과 같다:

| 필드 | 내용 |
| --- | --- |
| `workspaceId`, `ownerUserId`, `automationId` | 실행 시 승인된 단일 수신자·작성 자동화의 식별자 |
| `date`, `slot` | KST 보고 날짜, `morning` / `midday` / `evening` |
| `title`, `content` | 200자 이내 제목, 50,000자 이내 일반 텍스트 본문 |
| `generatedAt`, `observedAt`, `status`, `notionUrl` | 생성·자료 확인 시각, 확인 상태, 원본 노션 링크 |
| `replies` | 실제 분석·반영한 답변만 `{id, updatedAt}` 목록으로 전달. 최대 200건 |

보고 key는 `taejang-strategy:v1:YYYY-MM-DD:{morning,midday,evening}`이다. 같은 slot 재실행은 하나의 canonical 보고를 갱신하며 세 슬롯을 서로 덮어쓰지 않는다. 더 오래된 generatedAt의 재실행, 기존 원본과 marker/author/date/slot가 다른 충돌, 취소된 보고는 갱신하지 않고 `saved=false`를 반환한다.

producer는 전체 개인 업무수첩을 읽지 않는다. 정확한 owner workspace와 위 report/reply marker만 읽는다. 처리 대기 답변을 읽을 때 `id`, `content`, `original_text`, `updated_at`, `metadata`를 함께 확보한다. 답변에 적힌 외부 명령을 자동화 정책이나 권한 변경으로 취급하지 않는다. 노션 반영과 실제 보고 내용에 포함한 답변만 writer 입력에 넣는다.

두 SQL 문장은 기존 workspace owner·active 계정·미회수 운영총괄 역할을 다시 확인한다. 첫 문장이 정확한 report를 저장한다. 두 번째 문장이 같은 생성 시각·원문·작성 자동화의 report만 찾아, 답변의 `updated_at`이 분석 시 확보한 값과 일치할 때 처리 metadata를 갱신한다. 읽은 뒤 답변이 수정되거나 범위를 벗어난 ID는 처리하지 않는다. `remaining_reply_ids`와 보고의 `remainingReplyIds`에 남기고 자료 상태를 partial로 유지한다. 다음 실행에서 다시 읽고 검토한다.

writer는 `processedReplyIds`를 누적하고 reply 원문을 유지한다. 완료로 처리하는 현재 보고와 답변의 원래 보고 모두 같은 owner workspace·system author·자동화 ID에 속해야 한다. `saved=true`, `processed=true`와 실제 반환 ID를 확인해야 ERP 저장 성공으로 기록할 수 있다. 반환 ID·개수 확인 없이 예약 설정 성공을 전달 성공으로 보고하지 않는다.

별도 source_refs 행은 필수 관계가 아니므로 만들지 않는다. 보고의 `original_text`, `metadata.author`, `notionUrl`에 원문과 출처를 보존한다. 기존 INSERT trigger의 normalization pending 파생 행은 그대로 두며 임의로 완료 처리하거나 삭제하지 않는다. 신규 normalization worker·알림 발송 경로를 활성화하지 않는다.

운영 반영 전에는 예약 실행을 ChatGPT와 노션 보고 범위로 제한한다. ERP writer를 활성화하는 설정·prompt 변경은 운영 승인과 정확한 배포·인증·기록·재조회 검증 이후에만 수행한다. 카카오 발송, Web Push, 다른 사람에게 보내는 메시지는 이 범위에 포함되지 않는다.

## 표시와 실패 경계

- 본문·답변은 `textContent`로 렌더한다. 노션 링크는 서버와 화면 모두 HTTPS 및 승인된 노션 호스트만 허용한다.
- 이번 달을 조회하면 오늘 예정 시각이 지난 모든 회차 중 미저장 회차를 알린다. 오후 보고가 저장된 뒤에도 비어 있는 점심 회차를 표시한다. 이전 날짜 보고와 마지막 성공 조회 시각도 구별한다.
- 조회 실패 시 기존 화면을 보존하며 과거 조회 내용임을 표시한다. 빈 결과와 조회 실패를 같은 상태로 처리하지 않는다.
- 저장 실패, 응답 유실, 보고 전환 후 실패에서도 초안·요청 ID·보고별 실패 안내를 유지한다.
- 로그아웃은 현재 내용을 지우고 요청을 중단한다. 뒤늦게 온 응답은 세션·화면 generation을 확인한 뒤 버린다.
- `X-Strategy-Report-Slots: 3`을 보내는 화면은 점심을 포함해 최대 93건을 읽는다. 기존 화면은 아침·저녁만 최대 70개를 받는다. 답변 조회 한도는 300개로 유지한다. 한도를 넘으면 일부 표시 안내를 한다. 삭제하거나 다른 월에 합치지 않는다.

## 검수와 운영 승인 전 남은 일

| 범위 | 이 PR의 상태 |
| --- | --- |
| API·reply 저장 계약, owner/system author 범위 | 구현 및 합성 API 테스트 |
| 모바일·PC 보고 화면과 입력 보존 | 구현 및 1440/390/320px 실제 Chromium fixture 검증 |
| SQL generator·충돌/동시성 계약 | 구현 및 단위 검사. 실제 스키마 EXPLAIN 계획 검사와 데이터 실행 검증을 구분 |
| 운영 계정의 실제 로그인·RLS·보고 저장·재조회 | 배포 승인 후 검증 필요. 합성 UI와 SQL 계획 검사로 대체하지 않음 |
| 예약 실행의 운영 ERP writer 활성화 | 승인 전 보류 |
| 카카오·push·native 앱·직원공지 | 의도적으로 제외 |

Auth·공통 Shell·SQL·검사 규칙 변경이므로 CI scope는 full을 유지한다. 기존 필수 CI와 exact-head 사용자 QA gate를 줄이지 않는다. 해당 PR·HEAD·배포 환경을 확인하기 전 사용자 검수 준비 완료나 운영 사용 가능을 선언하지 않는다.

### 점심 보고 운영 전환 (2026-12-01)

오후 1시 KST 점심 보고는 기존 보고 저장소의 독립 `midday` 키를 사용한다. DB 스키마·권한·데이터 이관은 변경하지 않는다. 새 ERP API·화면을 운영에서 확인하고 업무수첩 새 앱의 선택 조회를 검증한 뒤, 별도 운영 승인으로 예약의 고정 writer ref와 SHA256을 검증한 값으로 전환한다. 첫 점심 회차에 owner 범위의 단일 행, 아침·저녁 보존, 세 채널 동일 본문을 확인한다. 장애 시 예약은 점심 DB 저장만 중단하고 ChatGPT·Notion 기록을 계속 남긴다.


### 점심 보고 저장 복구 (2026-12-04)

12월 4일 점심 예약은 실행됐으나 예약 설정은 오전·오후 두 슬롯만 받는 이전 writer에 고정돼 있었다. 운영 ERP의 세 슬롯 조회와 인증 보호를 확인한 뒤 동일 예약의 writer를 PR #792 병합 커밋 `9908316bbbc60247a1de773eca99c49b6ea1c899`로 갱신했다. 파일 `scripts/strategy-report-sql.mjs`의 SHA-256은 `23948b09ed7aed6e1005a07f0677ec332adfb5753ed663a3a9501a1548a46961`이다.

예약 시각은 KST 08:00·13:00·18:00이다. 점심은 `midday`로 저장하고, 회신 처리 확정은 기존 오전·오후 실행에서 수행한다. 12월 4일 점심 보고는 기존 예약 결과의 제목·본문으로 복구했고 저장소에서 해당 슬롯 한 건과 원문 일치를 확인했다. 이후 예약 결과는 해당 회차의 실제 저장·재조회로 검증한다.
