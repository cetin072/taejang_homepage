'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const v2Path = path.join(root, 'app/assets/phase-c-workspace-v2.js');
const issue146Path = path.join(root, 'app/assets/issue-146-end-to-end.js');
const roleLabelsPath = path.join(root, 'app/assets/phase-c-role-labels.js');
const accountApprovalPath = path.join(root, 'app/assets/phase-c-account-approval.js');
const roleSimulationPath = path.join(root, 'app/assets/phase-c-role-simulation.js');
const appUiPath = path.join(root, 'app/assets/app-ui.js');
const routingPath = path.join(root, 'staff/assets/auth-routing.js');
const signupHtmlPath = path.join(root, 'staff/index.html');
const dashboardPath = path.join(root, 'app/assets/dashboard-shell.js');
const storagePath = path.join(root, 'supabase/migrations/20260903190000_phase_c_promotion_media_storage.sql');
const renamePath = path.join(root, 'supabase/migrations/20260903201500_rename_promotion_lead_display_name.sql');
const signupApprovalSqlPath = path.join(root, 'supabase/migrations/20260903210000_phase_c_signup_approval_chain.sql');
const mobileOnboardingSqlPath = path.join(root, 'supabase/migrations/20260919235000_issue_274_mobile_onboarding_holiday.sql');
const roleSimulationSqlPath = path.join(root, 'supabase/migrations/20260903233000_phase_c_role_simulation_mode.sql');
const configPath = path.join(root, 'supabase/config.toml');

function syntax(file) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('Phase C workspace V2 compiles and is the only loaded Phase C workspace overlay', () => {
  syntax(v2Path);
  syntax(issue146Path);
  syntax(roleLabelsPath);
  syntax(accountApprovalPath);
  syntax(roleSimulationPath);
  syntax(appUiPath);
  const appUi = fs.readFileSync(appUiPath, 'utf8');
  assert.match(appUi, /phase-c-workspace-v2\.js/);
  assert.match(appUi, /issue-146-end-to-end\.js/);
  assert.match(appUi, /phase-c-role-labels\.js/);
  assert.match(appUi, /phase-c-account-approval\.js/);
  assert.match(appUi, /phase-c-role-simulation\.js/);
  for (const legacy of ['pilot-ux-fixes.js', 'homepage-change-requests.js', 'phase-c-ui-refinements.js', 'phase-c-workflow-navigation.js', 'phase-c-ux-simplification.js']) {
    assert.doesNotMatch(appUi, new RegExp(legacy.replaceAll('.', '\\.')));
  }
});

test('board-style promotion composer hides technical fields and keeps user-facing writing tools', () => {
  const source = fs.readFileSync(v2Path, 'utf8');
  for (const marker of [
    '태장 소식 (홈페이지)', '외부 기사·콘텐츠', '보도자료',
    '링크에서 제목·썸네일·본문 가져오기', '사진 추가',
    '제목과 본문을 작성한 뒤 저장하거나 승인 요청하세요.',
    "openPromotion('revision')", "openPromotion('edit')"
  ]) assert.ok(source.includes(marker), `missing V2 marker: ${marker}`);
  for (const technicalLabel of ['게시 주소(영문·숫자·하이픈)', '자료 확인 링크(내부)', '대표 이미지 링크']) {
    assert.ok(!source.includes(technicalLabel), `technical field leaked into V2: ${technicalLabel}`);
  }
});

test('promotion review hold is immediate, listed separately, and resumable', () => {
  const source = fs.readFileSync(v2Path, 'utf8');
  assert.match(source, /workspace\.held_items/);
  assert.match(source, /검토 보류/);
  assert.match(source, /resume_promotion_review/);
  assert.doesNotMatch(source, /다시 확인할 날짜를 YYYY-MM-DD로 적어주세요/);
  assert.doesNotMatch(source, /날짜 형식을 확인해 주세요/);
});

test('operations final approval clearly communicates immediate publication', () => {
  const source = fs.readFileSync(v2Path, 'utf8');
  assert.match(source, /최종 승인·홈페이지 즉시 공개/);
  assert.match(source, /승인·대표이사 검토/);
});

test('promotion lead keeps its stable permission code while displaying as 운영팀장', () => {
  const labels = fs.readFileSync(roleLabelsPath, 'utf8');
  const routing = fs.readFileSync(routingPath, 'utf8');
  const dashboard = fs.readFileSync(dashboardPath, 'utf8');
  const workspace = fs.readFileSync(v2Path, 'utf8');
  const rename = fs.readFileSync(renamePath, 'utf8');

  assert.match(labels, /const LEGACY = '홍보팀장'/);
  assert.match(labels, /const CURRENT = '운영팀장'/);
  assert.match(workspace, /const STAGE_LABELS = \{ lead: '운영팀장', operations: '운영총괄', ceo: '대표이사' \}/);
  assert.match(routing, /\['promotion_lead', 'promotion', '운영팀장'\]/);
  assert.match(routing, /\['promotion_staff', 'promotion', '홍보직원'\]/);
  assert.match(dashboard, /promotion_lead: \['대시보드'/);
  assert.match(dashboard, /promotion_lead: '운영팀장'/);
  assert.match(dashboard, /새로 올라온 글이 있습니다/);
  assert.match(rename, /where code = 'promotion_lead'/);
  assert.match(rename, /name = '운영팀장'/);
  assert.doesNotMatch(rename, /code\s*=\s*'operations_manager'/);
});

test('signup applicants choose no role and onboarding approvers assign only server-allowed roles', () => {
  const html = fs.readFileSync(signupHtmlPath, 'utf8');
  const ui = fs.readFileSync(accountApprovalPath, 'utf8');
  const legacySql = fs.readFileSync(signupApprovalSqlPath, 'utf8');
  const onboardingSql = fs.readFileSync(mobileOnboardingSqlPath, 'utf8');

  assert.doesNotMatch(html, /requested_role_code/);
  assert.match(ui, /employee\.onboard/);
  assert.match(ui, /approve_employee_signup_request/);
  assert.match(ui, /직원 생성 후 가입 승인/);
  assert.doesNotMatch(ui, /get_signup_employee_options|연결할 직원 선택/);

  assert.match(onboardingSql, /'employee\.onboard'/);
  assert.match(onboardingSql, /role\.code = 'promotion_lead'/);
  assert.match(onboardingSql, /normalized_role not in \('general_worker', 'promotion_staff', 'promotion_lead'\)/);
  assert.match(onboardingSql, /ROLE_NOT_ASSIGNABLE/);
  assert.match(onboardingSql, /private_insert_employee/);
  assert.doesNotMatch(onboardingSql, /where .*full_name.*target\.display_name/i);
  assert.doesNotMatch(legacySql, /requested_role_code/);
});

test('highest-authority role preset remains server-enforced inside employee screen experience', () => {
  const ui = fs.readFileSync(roleSimulationPath, 'utf8');
  const sql = fs.readFileSync(roleSimulationSqlPath, 'utf8');

  assert.match(ui, /const PRESET_ROLES = \['promotion_staff', 'promotion_lead'\]/);
  assert.match(ui, /직원 화면 체험/);
  assert.match(ui, /역할 미리보기/);
  assert.match(ui, /현재 로그인 계정에서 직책만 바꿔 미리봅니다/);
  assert.match(ui, /set_role_simulation_mode/);
  assert.match(ui, /window\.location\.reload\(\)/);
  assert.doesNotMatch(ui, /set_profile_roles/);
  assert.doesNotMatch(ui, /홍보직원 보기|운영팀장 보기|운영총괄 복귀/);

  assert.match(sql, /create table if not exists public\.role_simulation_modes/);
  assert.match(sql, /role_code in \('promotion_staff', 'promotion_lead'\)/);
  assert.match(sql, /role\.code in \('operations_manager', 'super_admin'\)/);
  assert.match(sql, /create or replace function public\.current_user_has_role/);
  assert.match(sql, /simulation\.role_code = p_role_code/);
  assert.match(sql, /create or replace function public\.current_user_is_promotion_member/);
  assert.match(sql, /create or replace function public\.current_user_department_id/);
  assert.match(sql, /'role_simulation'/);
  assert.match(sql, /expires_at > now\(\)/);
  assert.match(sql, /interval '2 hours'/);
  assert.doesNotMatch(sql, /update public\.profile_roles/);
});

test('promotion and homepage image uploads use declarative restricted promotion-media storage', () => {
  const source = fs.readFileSync(v2Path, 'utf8');
  const homepage = fs.readFileSync(issue146Path, 'utf8');
  assert.match(source, /storage\/v1\/object\/promotion-media/);
  assert.match(source, /storage\/v1\/object\/public\/promotion-media/);
  assert.match(source, /await optimizer\.optimizeForUpload\(file\)/);
  assert.doesNotMatch(source, /openHomepageManagement|HOMEPAGE_PAGES/);
  assert.match(homepage, /openHomepageSlots/);
  assert.match(homepage, /storage\/v1\/object\/promotion-media/);
  assert.match(homepage, /storage\/v1\/object\/public\/promotion-media/);
  assert.match(homepage, /await optimizer\.optimizeForUpload\(file\)/);
  assert.match(homepage, /file\.accept = 'image\/jpeg,image\/png,image\/webp,image\/gif'/);
  assert.match(homepage, /create_homepage_slot_change_request/);

  const config = fs.readFileSync(configPath, 'utf8');
  assert.match(config, /\[storage\]\s+enabled = true/s);
  assert.match(config, /\[storage\.buckets\.promotion-media\]/);
  assert.match(config, /public = true/);
  assert.match(config, /file_size_limit = "8MiB"/);
  assert.match(config, /image\/jpeg/);
  assert.match(config, /image\/webp/);

  const sql = fs.readFileSync(storagePath, 'utf8');
  assert.match(sql, /bucket_id = 'promotion-media'/);
  assert.match(sql, /for insert\s+to authenticated/i);
  assert.match(sql, /storage\.foldername\(name\)/);
  assert.match(sql, /current_user_has_role\('promotion_staff'\)/);
  assert.match(sql, /current_user_has_role\('promotion_lead'\)/);
  assert.doesNotMatch(sql, /insert into storage\.buckets/i);
});

