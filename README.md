# 태장 홈페이지

농업회사법인 태장 주식회사의 공식 정적 홈페이지입니다.

## 기술 구조

- HTML: 페이지 구조와 문구
- CSS: `assets/css/styles.css`
- JavaScript: `assets/js/`
- 이미지: `images/`
- 배포 설정: `netlify.toml`

프레임워크나 별도 빌드 과정 없이 브라우저에서 HTML 파일을 열어 확인할 수 있는 순수 HTML/CSS/JavaScript 사이트입니다.

## 주요 페이지

- `index.html`: 메인 홈페이지
- `workplace.html`: 우리의 일터 목록·상세
- `activities.html`: 태장의 활동 목록·상세
- `partnership.html`: 기업 협력 분야·상담 준비 정보·FAQ
- `resources.html`: 공식 자료의 공개 상태 안내
- `privacy.html`, `terms.html`, `404.html`: 안내·정책 페이지

## 로컬 확인

정적 파일이므로 간단한 웹 서버에서 열어 확인합니다.

```bash
python3 -m http.server 8000
```

브라우저에서 `http://localhost:8000`을 엽니다. 이미지, 메뉴, 활동·일터 목록, 모바일 화면을 함께 확인합니다.

## 공동 개발 방식

1. `main`은 운영 기준 브랜치이며 직접 수정하지 않습니다.
2. 모든 작업은 기능 브랜치에서 진행합니다.
3. 변경 내용과 확인 결과를 정리해 PR 검토를 요청합니다.
4. 검토와 사용자 승인 후에만 `main`에 반영합니다.
5. Netlify 운영 배포는 사용자 승인 후에만 진행합니다.

세부 기준은 [AGENTS.md](AGENTS.md)와 `docs/` 문서를 따릅니다.

현재 현황·콘텐츠 운영·B2B 기획·관리자 시스템 설계 문서는 [docs 문서 색인](docs/README.md)에서 확인합니다.

## 운영 기준

- [자산 관리 기준](docs/operations/ASSET_POLICY.md)
- [Codex 작업 흐름](docs/operations/CODEX_WORKFLOW.md)
- [반복 명령 템플릿](docs/operations/COMMAND_LIBRARY.md)
- [성능 원칙](docs/operations/PERFORMANCE_POLICY.md)
- [프로젝트 폴더 구조](docs/operations/PROJECT_STRUCTURE.md)

## 콘텐츠 주의 사항

공개 저장소에는 민감정보, 주주명부, 주민등록번호, 비공개 계약 자료, 초상권 확인 전 사진을 올리지 않습니다. 태장 공식 정보와 대외 표현은 별도 기준 문서를 기준으로 검토합니다.

### 공개 검색 설정과 IndexNow

공개 HTML 원본을 편집한 뒤 `npm run build:netlify`로 실제 게시 폴더 `dist`를 생성합니다. 빌드는 승인된 글을 생성한 후 메뉴·본문·공유 주소와 구조화 데이터를 정식 경로로 변환하고, 명시적 Netlify 규칙과 사이트맵을 작성합니다. 내부 직원 화면은 공개 사이트맵에서 제외됩니다.

`site-config.json`에는 공개 인증 메타 값과 공식 채널, 공개 대표전화만 입력합니다. `DAUM_PIN`에는 다음이 발급한 공개용 `#DaumWebMasterTool:…:…` 전체 줄을 입력합니다. 개인 로그인 PIN은 입력하지 않습니다. 비어 있는 인증값·전화·채널은 출력하지 않습니다.

홍보 사이트맵에는 승인된 현재 리비전의 변경 시각이 필요합니다. 운영 반영 시 `20261202013000_public_promotion_sitemap.sql`을 먼저 적용한 뒤 웹을 배포합니다. 이 RPC는 공개 피드의 승인 범위에서 글 ID와 수정 시각만 반환합니다. 이전 스키마에 연결된 동안에는 공개 글 주소만 제공하며, 발행일을 수정일로 표시하지 않습니다.

IndexNow를 사용할 때는 공개 키(영문자·숫자·하이픈 8~128자)를 `INDEXNOW_KEY`에 입력합니다. 운영 배포 직전 기존 사이트맵 두 개를 파일로 보관하고, 배포가 성공한 뒤 아래 명령을 실행합니다. 이전 사이트맵도 lastmod를 제공하는 버전이어야 하므로 최초 도입 배포 직후의 사이트맵을 다음 배포의 기준으로 보관합니다.

```sh
curl --fail https://taejang.co.kr/sitemap.xml -o /tmp/taejang-before.xml
curl --fail https://taejang.co.kr/sitemap-promotions.xml -o /tmp/taejang-promotions-before.xml
# 운영 배포 성공 후
node tools/indexnow.mjs /tmp/taejang-before.xml /tmp/taejang-promotions-before.xml
```

빈 키는 네트워크 요청 없이 종료합니다. 키가 있으면 운영 사이트가 제공하는 소유 확인 파일을 확인하고, 추가·수정·삭제된 정식 URL만 제출합니다.
