'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { loadNavigationContract } = require('./helpers/navigation-contract');

const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const employee = read('app/assets/employee-management.js');
const workspace = read('app/assets/phase-c-workspace-v2.js');
const homepage = read('app/assets/issue-146-end-to-end.js');
const publication = read('app/assets/phase-c-publication-admin.js');
const nav = read('app/assets/role-navigation-priority.js');
const migration = read('supabase/migrations/20260904174500_team_lead_position_guard.sql');

for (const file of [
  'app/assets/employee-management.js',
  'app/assets/phase-c-workspace-v2.js',
  'app/assets/issue-146-end-to-end.js',
  'app/assets/phase-c-publication-admin.js',
  'app/assets/role-navigation-priority.js'
]) {
  test(`${file} parses as JavaScript`, () => {
    execFileSync(process.execPath, ['--check', path.join(ROOT, file)], { stdio: 'pipe' });
  });
}

test('employee management separates existing staff from new registration requests', () => {
  assert.match(employee, /직원 목록/);
  assert.match(employee, /\+ 직원 등록/);
  assert.match(employee, /신규 직원 등록 요청/);
  assert.match(employee, /activeEmployeeView/);
  assert.match(employee, /context\.new_employee_positions/);
  assert.match(employee, /본인과 같거나 높은 직책은 선택할 수 없습니다/);
});

test('team lead new employee requests are server-limited to strictly subordinate positions', () => {
  assert.match(migration, /target_position\.sort_order > actor_position\.sort_order/);
  assert.match(migration, /'new_employee_positions'/);
  assert.match(migration, /TEAM_LEAD_POSITION_OUT_OF_SCOPE/);
  const newEmployeeBlock = migration.match(/if p_request_type='new_employee'[\s\S]*?elsif p_request_type in \('employee_update','id_photo_update'\)/)?.[0] || '';
  assert.match(newEmployeeBlock, /private_team_lead_can_assign_position/);
  const updateBlock = migration.match(/elsif p_request_type in \('employee_update','id_photo_update'\)[\s\S]*?else\n    raise exception using errcode='22023', message='INVALID_EMPLOYEE_REQUEST_TYPE'/)?.[0] || '';
  assert.doesNotMatch(updateBlock, /private_team_lead_can_assign_position/);
});

test('ERP page editing is retired and shared archive and account tools remain', () => {
  assert.doesNotMatch(homepage, /openHomepageSlots|uploadHomepageImage|create_homepage_slot_change_request|review_homepage_change_request/);
  assert.match(homepage, /openPromotionArchive/);
  assert.match(homepage, /openOperationsSafety/);
  const { registry } = loadNavigationContract();
  for (const key of ['homepage.content', 'homepage.direct']) assert.ok(!registry.byKey(key));
  for (const key of ['promotion.write', 'promotion.review', 'promotion.revision', 'promotion.sent', 'promotion.publication', 'promotion.existing', 'public.homepage']) {
    assert.ok(registry.byKey(key), key);
  }
  assert.doesNotMatch(workspace, /openHomepageManagement|HOMEPAGE_PAGES/);
});

test('publication admin explains the lightweight existing-content scope and escalation path', () => {
  assert.match(publication, /공개 홍보글 관리/);
  assert.match(publication, /플랫폼에서 작성된 공개글/);
  assert.match(publication, /정적·ChatGPT·블로그·유튜브/);
  assert.match(publication, /전체 소식·기록 열기/);
  assert.match(publication, /기타 공개글 수정 요청/);
  assert.match(publication, /24시간 경과 · 삭제 불가/);
  assert.doesNotMatch(publication, /초안·검토 중인 글은 `홍보 작성`과 `홍보 검토`/);
});

test('promotion staff and lead share canonical categories with capability-filtered promotion and notice slots', () => {
  const { registry, navigation, plain } = loadNavigationContract();
  assert.deepEqual(plain(navigation.ROLE_ORDER.promotion_staff), plain(navigation.ROLE_ORDER.promotion_lead));
  assert.equal(registry.sectionForItem(registry.byKey('promotion.write')).label, '홍보·홈페이지');
  assert.equal(registry.sectionForItem(registry.byKey('notice.manage')).label, '업무·일정관리');
  assert.doesNotMatch(nav, /promotion_staff:\s*\[/);
  assert.doesNotMatch(nav, /promotion_lead:\s*\[/);
});

test('operations master sidebar preserves functional grouping and official channels', () => {
  const { registry, sections, plain } = loadNavigationContract();
  const group = key => plain(registry.items()).filter(item => registry.sectionForItem(item)?.key === key).map(item => item.key);
  assert.deepEqual(group('people-attendance').slice(0, 5), ['employee.manage', 'employee.support_assignments', 'employee.organization', 'employee.new', 'account.approval']);
  assert.deepEqual(group('official_channels'), ['public.homepage', 'public.blog', 'public.youtube', 'public.baromulryu']);
  assert.equal(sections.at(-1).key, 'official_channels');
  assert.doesNotMatch(nav, /작업 매뉴얼/);
  assert.match(nav, /return 10000/);
});

