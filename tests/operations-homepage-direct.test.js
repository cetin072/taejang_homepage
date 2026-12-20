const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const appUi = read('app/assets/app-ui.js');
const writer = read('app/assets/operations-promotion-writer.js');
const publicClient = read('assets/js/homepage-live-overrides.js');
const photoSlots = read('assets/js/photo-slots.js');
const publicFunction = read('netlify/functions/public-homepage-overrides.mjs');
const migration = read('supabase/migrations/20260904021000_operations_manager_direct_homepage_overrides.sql');
const authoringMigration = read('supabase/migrations/20260904023000_operations_manager_optional_promotion_authoring.sql');

test('operations optional tools keep one canonical promotion writer without the front page editor', () => {
  assert.doesNotMatch(appUi, /operations-promotion-writer\.js/);
  assert.match(appUi, /phase-c-workspace-v2\.js/);
  assert.doesNotMatch(appUi, /operations-homepage-direct\.js/);
  assert.doesNotThrow(() => new Function(writer));
  assert.doesNotThrow(() => new Function(publicClient));
});

test('all page editors are retired without removing promotion', () => {
  assert.equal(fs.existsSync(path.join(root, 'app/assets/operations-homepage-direct.js')), false);
  assert.equal(fs.existsSync(path.join(root, 'app/assets/homepage-change-requests.js')), false);
  const shell = read('app/assets/dashboard-shell.js');
  assert.doesNotMatch(shell, /openHomepageDirect|TaejangOperationsHomepageDirect|homepage[.]direct/);
  assert.doesNotMatch(shell, /openHomepageManagement/);
  assert.match(shell, /openExistingPromotion/);
  const requests = read('app/assets/issue-146-end-to-end.js');
  assert.doesNotMatch(requests, /openHomepageSlots|create_homepage_slot_change_request/);
  assert.match(requests, /openPromotionArchive/);
  assert.match(requests, /openOperationsSafety/);
});

test('operations can optionally author through the canonical writer and submission still enters lead review', () => {
  const canonicalWriter = read('app/assets/phase-c-workspace-v2.js');
  assert.match(canonicalWriter, /태장 소식 \(홈페이지\)/);
  assert.match(canonicalWriter, /링크에서 제목·썸네일·본문 가져오기/);
  assert.match(canonicalWriter, /사진 추가/);
  assert.match(canonicalWriter, /save_operations_promotion_draft/);
  assert.match(canonicalWriter, /submit_operations_promotion_revision/);
  assert.match(canonicalWriter, /운영팀장 검토 요청/);
  assert.match(authoringMigration, /current_user_has_role\('operations_manager'\)/);
  assert.match(authoringMigration, /insert into public\.promotion_review_requests[\s\S]*values \(revision_row\.id, 'lead', actor_id\)/);
  assert.doesNotMatch(authoringMigration, /set lifecycle = 'published'/);
});

test('operations image upload remains own-folder only and does not grant anon upload', () => {
  const policy = authoringMigration.slice(authoringMigration.indexOf('create policy "promotion media upload"'), authoringMigration.indexOf('create or replace function public.save_operations_promotion_draft'));
  assert.match(policy, /bucket_id = 'promotion-media'/);
  assert.match(policy, /storage\.foldername\(name\)\)\[1\] = \(select auth\.uid\(\)\)::text/);
  assert.match(policy, /or public\.current_user_has_role\('operations_manager'\)/);
  assert.match(policy, /for insert\s+to authenticated/);
  assert.doesNotMatch(policy, /to anon/);
});

test('direct editor is allow-listed, audited and reversible at the database boundary', () => {
  assert.match(migration, /current_user_has_role\('operations_manager'\)/);
  assert.match(migration, /INVALID_HOMEPAGE_DIRECT_SLOT/);
  assert.match(migration, /homepage_live_override_saved/);
  assert.match(migration, /homepage_live_override_deleted/);
  assert.match(migration, /delete_homepage_live_override/);
  for (const slot of [
    'home.hero.title', 'home.hero.primary_link',
    'home.photo.02', 'home.photo.03', 'home.photo.04', 'home.photo.05', 'home.photo.06'
  ]) assert.match(migration, new RegExp(slot.replaceAll('.', '\\.')));
});

test('direct write functions are not callable anonymously while public read exposes only safe fields', () => {
  assert.match(migration, /revoke all on function public\.save_homepage_live_override[\s\S]*from public, anon, authenticated/);
  assert.match(migration, /grant execute on function public\.save_homepage_live_override[\s\S]*to authenticated/);
  assert.doesNotMatch(migration, /grant execute on function public\.save_homepage_live_override[^;]*to anon/);
  assert.match(migration, /grant execute on function public\.get_public_homepage_overrides\(\) to anon, authenticated/);
  const publicRpc = migration.slice(migration.indexOf('create or replace function public.get_public_homepage_overrides'));
  assert.doesNotMatch(publicRpc.split('$$;')[0], /updated_by_profile_id|display_name|email/);
});

test('operations authoring RPCs are authenticated-only and internally authorize operations role', () => {
  assert.match(authoringMigration, /revoke all on function public\.save_operations_promotion_draft[\s\S]*from public, anon, authenticated/);
  assert.match(authoringMigration, /grant execute on function public\.save_operations_promotion_draft[\s\S]*to authenticated/);
  assert.doesNotMatch(authoringMigration, /grant execute on function public\.save_operations_promotion_draft[^;]*to anon/);
  assert.match(authoringMigration, /OPERATIONS_PROMOTION_DRAFT_FORBIDDEN/);
  assert.match(authoringMigration, /OPERATIONS_PROMOTION_SUBMIT_FORBIDDEN/);
});

test('public homepage applies overrides without arbitrary HTML injection', () => {
  assert.match(publicClient, /\.netlify\/functions\/public-homepage-overrides/);
  assert.match(publicClient, /document\.createTextNode/);
  for (const n of ['02', '03', '04', '05', '06']) {
    assert.ok(read('index.html').includes(`data-erp-slot="home.photo.${n}"`));
  }
  assert.doesNotMatch(publicClient, /innerHTML|insertAdjacentHTML|outerHTML/);
});

test('live override loader runs after static photo-slot setup and keeps static fallback', () => {
  assert.match(read('index.html'), /photo-slots\.js[\s\S]*?src="assets\/js\/site\.js"/);
  assert.doesNotMatch(photoSlots, /homepage-live-overrides/);
  assert.match(read('assets/js/site.js'), /if \(!document\.querySelector\('\[data-erp-slot\]'\)\) return;[\s\S]*?script\.src = 'assets\/js\/homepage-live-overrides\.js'/);
  assert.match(publicClient, /Static homepage remains the fallback/);
});

test('public override Netlify function uses only publishable Supabase credentials', () => {
  assert.match(publicFunction, /SUPABASE_PUBLISHABLE_KEY/);
  assert.match(publicFunction, /get_public_homepage_overrides/);
  assert.doesNotMatch(publicFunction, /SERVICE_ROLE|SUPABASE_SECRET|service_role/);
  assert.match(publicFunction, /'Cache-Control': 'no-store, max-age=0'/);
});

test('retirement closes only the nine page editor RPCs and preserves public data', () => {
  const retired = read('supabase/migrations/20261220113000_retire_erp_homepage_editing.sql');
  assert.match(retired, /status = 'pending'[\s\S]*raise exception/);
  assert.match(retired, /revoke execute on function[\s\S]*from public, anon, authenticated/);
  const names = Array.from(retired.matchAll(/public[.](\w+)\(/g), match => match[1]);
  assert.deepEqual(names.sort(), [
    'get_homepage_content_slots', 'create_homepage_slot_change_request',
    'get_homepage_change_requests', 'review_homepage_change_request',
    'save_homepage_slot_override', 'delete_homepage_slot_override',
    'save_homepage_live_override', 'delete_homepage_live_override',
    'get_homepage_live_overrides_admin'
  ].sort());
  assert.doesNotMatch(retired, /delete from|drop table|update public|truncate|public[.]get_public_homepage_overrides/i);
});
