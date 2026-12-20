# 2026-11-29 전략보고 단독 운영 연결

사용자는 전략보고·회신 기능의 main 반영, 이번 기능만 실서비스 적용, 본인 계정 시범 확인과 08/18 보고 누적을 승인했다. 기능 PR #767은 `378e7008969900d26f0622803dcb45e220a3c092`에 정상 병합했다. 이전 main의 다른 미배포 제품 변경을 이번 발행에 포함하지 않는다.

## 두 커밋의 책임

- `deployment/strategy-release-20261129.json`의 candidate SHA: 실제 Production `3a986656e3f8cfe29035449cb5948fc0addac650`에서 이번 전략보고 변경과 제한된 배포 guard/검사만 추가한 Git 소스다. 검증용 candidate PR의 Merge 버튼을 사용하지 않는다.
- Controller main SHA: 최신 main의 제품 코드를 보존하고 이번 일회성 controller/guard/검사/문서만 추가한다. Controller head는 최신 main과 candidate를 부모로 가진 merge commit이다. **Controller PR도 merge commit으로 병합한다. squash/rebase 금지.** 이후 candidate가 main의 ancestor여야 기존 정규 배포의 ancestry 검사가 유지된다.

Production 기반 후보는 현재 main과 충돌하므로 검증용 PR #768의 `pull_request` workflow는 시작되지 않는다. 후보에 다른 main 제품 변경을 섞지 않는다. 정확 candidate CI는 전용 release branch의 **push SHA를 직접 checkout**한다. 기존 플랫폼/공개 웹/급여/Staging 안전/빌드와 합성 전략보고·기존 sidebar 브라우저 검사를 재사용한다. 또한 기존 **Phase 1A Supabase Integration**을 같은 전용 branch에서 `workflow_dispatch`로 실행하여 그 후보의 로컬 Supabase/Auth/RLS/Data API 통합을 검사한다. Controller는 두 workflow의 정확 candidate SHA·branch·event와 성공을 모두 확인해야 POST할 수 있다. 기능 PR #767의 8개 성공 결과를 보존하고 main 기반 controller PR에도 기존 필수 게이트를 모두 유지한다. 후보 검사는 합성 자료 및 로컬 격리 DB를 사용하며 운영 DB에 쓰지 않는다.

| 기존 검증 영역 | 이번 근거 |
| --- | --- |
| 플랫폼·보고 API·SQL·공통 권한 source | 후보의 `test:platform-static`, 기능 PR #767, controller PR의 기존 전체 CI |
| 공개 웹·정규 release | 후보의 `test:public`, 기존/일회성 guard 검사, controller PR 공개 웹·브라우저 CI |
| 급여·Staging 안전 | 후보의 `test:payroll`, `test:staging-safety`; 변경 없음 |
| 실제 후보 빌드·전략보고 1440/390/320·기존 sidebar | 후보 push SHA의 `build:netlify`, `strategy-reports-browser`, `admin-authoring-browser` |
| DB/Auth/RLS/Data API 통합 | 정확 candidate SHA의 기존 Phase1A `workflow_dispatch`; `supabase start/db reset` 로컬 격리 환경 |
| UAR·기타 기존 흐름 | 기능 PR #767 및 main controller PR의 기존 필수 CI; 후보는 DB·권한·기타 제품 코드를 변경하지 않음 |

## 실행 순서 — root 한 명이 수행

1. Controller의 정확한 main SHA, candidate branch/SHA, 두 PR의 검증 결과 및 `git merge-base --is-ancestor candidate main`을 확인한다.
2. `Strategy report one-off release`를 **main**, `action=dry-run`, `expected_main_sha=검수된 main SHA`로 실행한다. 이 실행에는 hook secret을 주지 않으며 POST·설정·DB 변경이 없다.
3. Netlify UI에서 실제 published ID가 `6b09c040e2f6ad17ca1cf3da`, commit이 `3a986656e3f8cfe29035449cb5948fc0addac650`이고 다른 Production build가 진행 중이지 않은지 확인한다. 기존 Production branch와 branch/preview 범위 설정을 기록한다.
4. Production branch만 `release/strategy-reports-20261129`로 잠시 바꾼다. 다른 배포 설정·환경변수·Git 강제 배포 정책·비밀값은 유지한다.
5. 같은 정확 main SHA로 `action=deploy-once`를 한 번 실행한다. 기존 `NETLIFY_PRODUCTION_BUILD_HOOK`에 공식 `trigger_branch` query를 붙여 한 번만 POST한다. 다른 정규 배포와 동일 concurrency group을 잡고, 현재 main/candidate ref/실제 publication을 요청 직전에 다시 확인한다.
6. 해당 candidate SHA/전용 branch가 실제 **production**으로 발행되었는지 controller 결과와 Netlify에서 확인한다. main 설정을 원래 값으로 복구한다. 성공·실패와 관계없이 root가 복구 확인을 맡는다. 실패한 build는 이전 Production을 교체하지 않는다.
7. 실제 ERP 소유자 세션에서 조회·회신·재조회를 확인한 뒤 기존 08/18 자동화의 ERP writer를 연결한다. 이 workflow는 DB·사용자 기록·카카오를 변경하지 않는다.

## 중단·실패 경계

- 고정 site/repo/전용 branch/이전 published ID·SHA, main checkpoint, candidate SHA·PR 및 09:00 UTC 만료가 맞아야 한다. Hook payload는 30분 이내여야 한다.
- Controller는 이전 live dispatch가 이미 있으면 실패·취소 여부와 관계없이 두 번째 요청을 거부한다. dry-run은 이 횟수에 포함하지 않는다. POST 응답이 유실되어도 재요청하지 않고 최대 약 10분 읽기 관찰만 한다.
- 실제 Production branch 설정은 공개 Netlify API에서 숨겨져 있다. 이를 읽었다고 주장하지 않는다. root UI 확인과 빌드 시 Netlify의 실제 `CONTEXT=production`, 정확 `BRANCH`, `SITE_ID`, `COMMIT_REF`가 안전 경계다. 일회성 payload가 branch-deploy/Preview에서 실행되면 즉시 실패한다.
- 빌드는 현재 main의 고정 manifest에서 candidate SHA를 읽고, 실제 workflow run/main ref/candidate ref/이전 published 버전을 다시 확인한다. 예상 밖 소스·main·publication·DB 변경이나 불완전한 CI 조회는 차단한다.
- 기존 정규 배포의 일정·일반 guard는 그대로다. 임시 branch 설정은 반드시 main으로 복구한다. 운영 장애가 실제로 발생하면 새로 검수한 수정/revert 커밋을 Git 경로로 발행한다. 과거 deploy 복원·Preview 승격·직접 업로드는 사용하지 않는다.
