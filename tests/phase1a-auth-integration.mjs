#!/usr/bin/env node

import assert from 'node:assert/strict';
import { operationsOwnedPromotionChecks } from './operations-owned-promotion-auth.mjs';
import { officialBlogPublicationChecks } from './promotion-official-blog-publication-auth.mjs';
import { operationsPublicTextEditChecks } from './operations-public-text-edit-auth.mjs';
import { promotionEditorialChecks } from './promotion-editorial-auth.mjs';
import { operationsMissingPromotionPhotoChecks } from './operations-missing-promotion-photo-auth.mjs';
import { execFileSync } from 'node:child_process';

const apiUrl = process.env.SUPABASE_URL || process.env.API_URL;
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.ANON_KEY;
const projectId = process.env.SUPABASE_PROJECT_ID || 'taejang-homepage-phase1a';

assert.ok(apiUrl, 'SUPABASE_URL or API_URL is required');
assert.ok(publishableKey, 'SUPABASE_PUBLISHABLE_KEY or ANON_KEY is required');

let assertions = 0;

function check(value, message) {
  assert.ok(value, message);
  assertions += 1;
}

function equal(actual, expected, message) {
  assert.equal(actual, expected, message);
  assertions += 1;
}

async function api(path, { method = 'GET', token, body, headers = {} } = {}) {
  const response = await fetch(`${apiUrl}${path}`, {
    method,
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${token || publishableKey}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { ok: response.ok, status: response.status, data };
}

async function binaryApi(path, { method = 'GET', token, body, headers = {} } = {}) {
  const response = await fetch(`${apiUrl}${path}`, {
    method,
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${token || publishableKey}`,
      ...headers,
    },
    body,
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  return { ok: response.ok, status: response.status, data };
}

async function signUp(email, displayName) {
  const result = await api('/auth/v1/signup', {
    method: 'POST',
    body: {
      email,
      password: 'Phase1A-Test-Only-2026!',
      data: { display_name: displayName },
    },
  });
  check(result.ok, `Auth signup failed for ${email}: ${JSON.stringify(result.data)}`);
  check(result.data?.user?.id, `Auth signup did not return a user for ${email}`);
  check(result.data?.access_token, `Auth signup did not return an access token for ${email}`);
  return { id: result.data.user.id, token: result.data.access_token };
}

function assertUuid(value, label) {
  assert.match(value, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, `${label} is not a UUID`);
}

function databaseContainer() {
  const ids = execFileSync('docker', [
    'ps',
    '--filter',
    `name=supabase_db_${projectId}`,
    '--format',
    '{{.ID}}',
  ], { encoding: 'utf8' }).trim().split(/\s+/).filter(Boolean);
  assert.equal(ids.length, 1, `expected one local Supabase database container for ${projectId}`);
  return ids[0];
}

function sql(statement) {
  return execFileSync('docker', [
    'exec',
    databaseContainer(),
    'psql',
    '-U',
    'postgres',
    '-d',
    'postgres',
    '-v',
    'ON_ERROR_STOP=1',
    '-tA',
    '-c',
    statement,
  ], { encoding: 'utf8' }).trim();
}

async function rpc(name, token, parameters) {
  return api(`/rest/v1/rpc/${name}`, { method: 'POST', token, body: parameters });
}

const anonymousRead = await api('/rest/v1/departments?select=id');
check(!anonymousRead.ok || (Array.isArray(anonymousRead.data) && anonymousRead.data.length === 0), 'anonymous internal read must be blocked');

const admin = await signUp('phase1a-admin@example.test', '테스트 최고관리자');
assertUuid(admin.id, 'bootstrap admin id');

equal(sql(`select account_status::text from public.profiles where id = '${admin.id}'::uuid`), 'pending', 'Auth signup creates a pending profile');
equal(sql(`select count(*) from public.account_status_history where profile_id = '${admin.id}'::uuid and new_status = 'pending'`), '1', 'Auth signup writes status history');
equal(sql(`select count(*) from public.audit_logs where target_id = '${admin.id}' and action = 'account_signed_up'`), '1', 'Auth signup writes an audit log');

const bootstrapCode = sql(`select public.bootstrap_super_admin('${admin.id}'::uuid)->>'code'`);
equal(bootstrapCode, 'SUPER_ADMIN_BOOTSTRAPPED', 'database owner bootstraps the first super admin');

const browserBootstrap = await rpc('bootstrap_super_admin', admin.token, { p_target_auth_user_id: admin.id });
check(!browserBootstrap.ok, 'browser token cannot execute bootstrap RPC');

const authorityRoles = await rpc('set_profile_roles', admin.token, {
  p_target_profile_id: admin.id,
  p_role_codes: ['super_admin', 'operations_manager'],
  p_reason_summary: 'CI 운영총괄 겸 시스템 최고관리자 설정',
});
equal(authorityRoles.data?.code, 'ROLES_CHANGED', 'highest authority keeps operations manager and super admin together');

const worker = await signUp('phase1a-worker@example.test', '테스트 일반직원');
assertUuid(worker.id, 'worker id');

const pendingContext = await rpc('get_my_access_context', worker.token, {});
check(pendingContext.ok, `pending context request failed: ${JSON.stringify(pendingContext.data)}`);
equal(pendingContext.data?.account_status, 'pending', 'pending user sees only pending access context');

const pendingDepartments = await api('/rest/v1/departments?select=id', { token: worker.token });
check(pendingDepartments.ok, `pending departments request should be filtered, not crash: ${JSON.stringify(pendingDepartments.data)}`);
equal(pendingDepartments.data.length, 0, 'pending access token cannot read internal reference data');

const department = await api('/rest/v1/departments?select=id&code=eq.operations', { token: admin.token });
const position = await api('/rest/v1/positions?select=id&code=eq.staff', { token: admin.token });
check(department.ok && department.data?.[0]?.id, 'highest authority can resolve an active department');
check(position.ok && position.data?.[0]?.id, 'highest authority can resolve an active position');

const unassignedEmployee = await rpc('create_employee', admin.token, {
  p_full_name: 'CI 미배정 직원',
  p_hired_on: '2026-09-08',
  p_department_id: null,
  p_position_id: position.data[0].id,
  p_attendance_required: false,
});
equal(unassignedEmployee.data?.code, 'EMPLOYEE_CREATED', 'operations manager can create an unassigned Employee');
assertUuid(unassignedEmployee.data?.employee_uuid, 'unassigned Employee UUID');
check(unassignedEmployee.data?.employee_id, 'server issues an immutable employee_id');
equal(sql(`select department_id is null from public.employees where id = '${unassignedEmployee.data.employee_uuid}'::uuid`), 't', 'unassigned Employee persists with a null department');

const archiveUnassignedEmployee = await rpc('archive_employee', admin.token, {
  p_employee_uuid: unassignedEmployee.data.employee_uuid,
  p_reason: 'CI recoverable archive verification',
});
equal(archiveUnassignedEmployee.data?.code, 'EMPLOYEE_DELETED', 'operations manager can recoverably archive an Employee');
const restoreUnassignedEmployee = await rpc('restore_employee', admin.token, {
  p_employee_uuid: unassignedEmployee.data.employee_uuid,
  p_reason: 'CI recoverable restore verification',
});
equal(restoreUnassignedEmployee.data?.code, 'EMPLOYEE_RESTORED', 'operations manager can restore an archived Employee');
equal(sql(`select department_id is null and archived_at is null from public.employees where id = '${unassignedEmployee.data.employee_uuid}'::uuid`), 't', 'restore preserves the unassigned Employee identity and active state');

const workerEmployee = await rpc('create_employee', admin.token, {
  p_full_name: 'CI 일반직원 계정 연결 Employee',
  p_hired_on: '2026-09-08',
  p_department_id: department.data[0].id,
  p_position_id: position.data[0].id,
  p_attendance_required: false,
});
equal(workerEmployee.data?.code, 'EMPLOYEE_CREATED', 'operations manager creates the Employee linked to the ordinary worker account');
const approval = await rpc('approve_signup_request_with_employee', admin.token, {
  p_target_profile_id: worker.id,
  p_employee_uuid: workerEmployee.data.employee_uuid,
  p_role_code: 'general_worker',
  p_reason_summary: 'CI 일반직원 계정 연결 승인',
});
equal(approval.data?.code, 'EMPLOYEE_ACCOUNT_APPROVED', 'operations manager approves and explicitly links the ordinary worker account');

const promotionDepartment = await api('/rest/v1/departments?select=id&code=eq.promotion', { token: admin.token });
check(promotionDepartment.ok && promotionDepartment.data?.[0]?.id, 'highest authority can resolve the promotion department');
const lead = await signUp('phase1a-promotion-lead@example.test', '테스트 운영팀장');
const leadEmployee = await rpc('create_employee', admin.token, {
  p_full_name: 'CI 운영팀장 계정 연결 직원', p_hired_on: '2026-09-08',
  p_department_id: promotionDepartment.data[0].id, p_position_id: position.data[0].id, p_attendance_required: false,
});
equal(leadEmployee.data?.code, 'EMPLOYEE_CREATED', 'operations manager creates the Employee that will be linked to the promotion lead account');
const approveLead = await rpc('approve_signup_request_with_employee', admin.token, {
  p_target_profile_id: lead.id, p_employee_uuid: leadEmployee.data.employee_uuid,
  p_role_code: 'promotion_lead', p_reason_summary: 'CI 운영팀장 계정 승인',
});
equal(approveLead.data?.code, 'EMPLOYEE_ACCOUNT_APPROVED', 'operations manager approves and explicitly links a promotion-lead account');

const promotionPng = Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,6,0,0,0,31,21,196,137,0,0,0,13,73,68,65,84,8,215,99,248,207,192,240,31,0,5,0,1,255,137,153,61,29,0,0,0,0,73,69,78,68,174,66,96,130]);
const promotionMediaPath = `${lead.id}/ci/promotion-authoring.png`;
const encodedPromotionMediaPath = promotionMediaPath.split('/').map(encodeURIComponent).join('/');
const promotionMediaUpload = await binaryApi(`/storage/v1/object/promotion-media/${encodedPromotionMediaPath}`, {
  method: 'POST',
  token: lead.token,
  headers: { 'Content-Type': 'image/png', 'x-upsert': 'false' },
  body: promotionPng,
});
check(promotionMediaUpload.ok, `promotion lead uploads an actual promotion-media object: ${JSON.stringify(promotionMediaUpload.data)}`);
const promotionMediaRead = await binaryApi(`/storage/v1/object/public/promotion-media/${encodedPromotionMediaPath}`);
check(promotionMediaRead.ok, 'promotion-media upload is publicly readable from the configured public bucket');
const canonicalPromotionMediaUrl = `https://local-storage.example.test/storage/v1/object/public/promotion-media/${encodedPromotionMediaPath}`;

const leadDirectDraft = await rpc('save_promotion_draft', lead.token, {
  p_content_type: 'homepage_article',
  p_slug: 'ci-promotion-lead-direct-publish',
  p_title: 'CI 1호 기업 3차 봉사활동',
  p_summary: '일반 숫자는 상위 검토 사유가 아님',
  p_public_body: '2026년 10월 1호 기업의 3차 봉사활동 기록',
  p_byline_kind: 'company',
  p_hero_image_url: canonicalPromotionMediaUrl,
  p_public_media: [{ url: canonicalPromotionMediaUrl, kind: 'selected', alt: 'CI 홍보 사진' }],
  p_people_photo: 'no',
  p_number_or_amount: 'no',
  p_change_reason: 'CI 운영팀장 일반 글 작성',
});
equal(leadDirectDraft.data?.code, 'PROMOTION_DRAFT_SAVED', 'promotion lead saves a normal homepage article with uploaded media');
const leadDirectSubmit = await rpc('submit_promotion_revision', lead.token, { p_content_id: leadDirectDraft.data.content_id });
equal(leadDirectSubmit.data?.code, 'PROMOTION_SUBMITTED', 'promotion lead submits own homepage article');
equal(leadDirectSubmit.data?.self_review_forbidden, true, 'promotion lead submission explicitly forbids self review');
equal(leadDirectSubmit.data?.required_stage, 'operations', 'promotion-lead-authored homepage article requires operations approval');
equal(leadDirectSubmit.data?.next_stage, 'operations', 'promotion-lead-authored homepage article goes directly to operations');
equal(sql(`select lifecycle::text from public.promotion_contents where id='${leadDirectDraft.data.content_id}'::uuid`), 'review_pending', 'promotion-lead-authored article remains pending until operations approves');
equal(sql(`select count(*) from public.promotion_review_requests where revision_id='${leadDirectDraft.data.revision_id}'::uuid and stage='lead'`), '0', 'promotion lead submission creates no lead self-review row before operations approval');
equal(sql(`select count(*) from public.promotion_review_requests where revision_id='${leadDirectDraft.data.revision_id}'::uuid and stage='operations' and decision='pending'`), '1', 'promotion-lead-authored article creates an operations review');
equal(sql(`select hero_image_url from public.promotion_content_revisions where id='${leadDirectDraft.data.revision_id}'::uuid`), canonicalPromotionMediaUrl, 'uploaded promotion photo remains the persisted hero image');
equal(sql(`select public_media->0->>'url' from public.promotion_content_revisions where id='${leadDirectDraft.data.revision_id}'::uuid`), canonicalPromotionMediaUrl, 'uploaded promotion photo remains in persisted public_media');

const selfApprovalAttempt = await rpc('review_promotion_revision', lead.token, {
  p_content_id: leadDirectDraft.data.content_id,
  p_action: 'approve',
  p_comment: 'CI 자기승인 차단 확인',
  p_revisit_at: null,
});
check(!selfApprovalAttempt.ok && selfApprovalAttempt.status === 403, 'promotion lead cannot approve their own submitted revision');
equal(selfApprovalAttempt.data?.message, 'PROMOTION_SELF_REVIEW_FORBIDDEN', 'self-review denial is explicit at the RPC boundary');

const operationsApproval = await rpc('review_promotion_revision', admin.token, {
  p_content_id: leadDirectDraft.data.content_id,
  p_action: 'approve',
  p_comment: 'CI 운영총괄 승인',
  p_revisit_at: null,
});
check(operationsApproval.ok, `operations approval failed: ${JSON.stringify(operationsApproval.data)}`);
equal(operationsApproval.data?.code, 'PROMOTION_OPERATIONS_FINAL_APPROVED_AND_PUBLISHED', 'operations final approval reports immediate publication');
equal(operationsApproval.data?.published, true, 'operations final approval response marks publication');
equal(sql(`select lifecycle::text from public.promotion_contents where id='${leadDirectDraft.data.content_id}'::uuid`), 'published', 'article publishes immediately after operations final approval');
equal(sql(`select count(*) from public.promotion_review_requests where revision_id='${leadDirectDraft.data.revision_id}'::uuid and stage='operations' and decision='approved' and decided_by_profile_id='${admin.id}'::uuid`), '1', 'operations approval is recorded with operations as decider');
equal(sql(`select count(*) from public.promotion_review_requests where revision_id='${leadDirectDraft.data.revision_id}'::uuid and stage='lead' and decision='approved' and requested_by_profile_id='${lead.id}'::uuid and decided_by_profile_id='${admin.id}'::uuid`), '1', 'compatibility lead approval is recorded only by the operations approver, never by the author');

const publicFeed = await rpc('list_public_promotion_feed', lead.token, {});
check(Array.isArray(publicFeed.data) && publicFeed.data.some(item =>
  item.content_id === leadDirectDraft.data.content_id
  && item.hero_image_url === canonicalPromotionMediaUrl
  && item.public_media?.[0]?.url === canonicalPromotionMediaUrl
), 'published promotion feed keeps the uploaded hero/public media');

const leadUpperDraft = await rpc('save_promotion_draft', lead.token, {
  p_content_type: 'homepage_article',
  p_slug: 'ci-promotion-lead-upper-review',
  p_title: 'CI 중요 금액 검토 글',
  p_summary: '중요 금액은 상위 검토 유지',
  p_public_body: '계약 관련 중요 금액 검토가 필요한 글',
  p_byline_kind: 'company',
  p_hero_image_url: canonicalPromotionMediaUrl,
  p_public_media: [{ url: canonicalPromotionMediaUrl, kind: 'selected' }],
  p_people_photo: 'no',
  p_number_or_amount: 'yes',
  p_change_reason: 'CI 운영팀장 상위 검토 글',
});
equal(leadUpperDraft.data?.code, 'PROMOTION_DRAFT_SAVED', 'promotion lead saves an upper-review article');
const leadUpperSubmit = await rpc('submit_promotion_revision', lead.token, { p_content_id: leadUpperDraft.data.content_id });
equal(leadUpperSubmit.data?.self_review_forbidden, true, 'upper-review lead submission also forbids self review');
equal(leadUpperSubmit.data?.required_stage, 'operations', 'explicit important number retains operations review requirement');
equal(leadUpperSubmit.data?.next_stage, 'operations', 'upper-review lead submission moves directly to operations');
equal(sql(`select lifecycle::text from public.promotion_contents where id='${leadUpperDraft.data.content_id}'::uuid`), 'review_pending', 'upper-review article remains pending');
equal(sql(`select count(*) from public.promotion_review_requests where revision_id='${leadUpperDraft.data.revision_id}'::uuid and stage='lead'`), '0', 'upper-review lead submission has no self-review row');
equal(sql(`select count(*) from public.promotion_review_requests where revision_id='${leadUpperDraft.data.revision_id}'::uuid and stage='operations' and decision='pending'`), '1', 'upper-review lead submission creates the required operations review');

const returnedContentId = leadUpperDraft.data.content_id;
const originalRevisionId = leadUpperDraft.data.revision_id;
const returnForPhotos = async () => {
  const returned = await rpc('request_promotion_changes_via_lead', admin.token, {
    p_content_id: returnedContentId, p_comment: 'CI 사진 추가 및 교체 요청',
  });
  check(returned.ok, `operations returns the article to its lead author: ${JSON.stringify(returned.data)}`);
};
await returnForPhotos();
const nextPhotos = [];
for (const filename of ['replacement.png', 'additional.png']) {
  const imagePath = `${lead.id}/ci/${filename}`;
  const uploaded = await binaryApi(`/storage/v1/object/promotion-media/${imagePath}`, {
    method: 'POST', token: lead.token,
    headers: { 'Content-Type': 'image/png', 'x-upsert': 'false' }, body: promotionPng,
  });
  check(uploaded.ok, `lead can upload revised photo: ${JSON.stringify(uploaded.data)}`);
  nextPhotos.push({ url: `https://local-storage.example.test/storage/v1/object/public/promotion-media/${imagePath}`, kind: 'selected' });
}
const revisedPromotion = {
  p_content_id: returnedContentId, p_expected_revision_id: originalRevisionId,
  p_title: '사진 보충한 글',
  p_public_body: 'TAEJANG_ARTICLE_V1\n' + JSON.stringify({type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'사진을 보충한 본문'}]}]}),
  p_summary: '사진을 보충한 본문', p_external_url: null, p_requested_publish_date: null,
  p_public_media: nextPhotos, p_hero_image_url: nextPhotos[0].url,
};
const deniedPhotoEdit = await rpc('lead_replace_promotion_revision', worker.token, revisedPromotion);
check(!deniedPhotoEdit.ok && deniedPhotoEdit.status === 403, 'ordinary worker cannot save as the lead reviewer');
const invalidCover = await rpc('lead_replace_promotion_revision', lead.token, { ...revisedPromotion, p_hero_image_url: canonicalPromotionMediaUrl });
equal(invalidCover.data?.message, 'PROMOTION_HERO_NOT_IN_MEDIA', 'cover must belong to the new attachment list');
const editedPhotoResult = await rpc('lead_replace_promotion_revision', lead.token, revisedPromotion);
check(editedPhotoResult.ok, `lead saves returned content with revised photos: ${JSON.stringify(editedPhotoResult.data)}`);
equal(editedPhotoResult.data?.next_stage, 'operations', 'edited revision returns to operations before publication');
const editedRevisionId = editedPhotoResult.data.revision_id;
equal(sql(`select hero_image_url from public.promotion_content_revisions where id='${originalRevisionId}'::uuid`), canonicalPromotionMediaUrl, 'original submitted revision keeps its old photo');
equal(sql(`select summary from public.promotion_content_revisions where id='${editedRevisionId}'::uuid`), revisedPromotion.p_summary, 'new revision stores the human-readable summary');
equal(sql(`select public_media->1->>'url' from public.promotion_content_revisions where id='${editedRevisionId}'::uuid`), nextPhotos[1].url, 'new revision stores the additional photo');
equal(sql(`select count(*) from public.promotion_review_requests where revision_id='${editedRevisionId}'::uuid and stage='lead' and decision='pending'`), '0', 'revised post avoids a self-review queue');
const stalePhotoEdit = await rpc('lead_replace_promotion_revision', lead.token, revisedPromotion);
equal(stalePhotoEdit.data?.message, 'PROMOTION_LEAD_EDIT_STALE', 'replayed edit cannot overwrite newer photos');
await returnForPhotos();
const clearedPhotos = await rpc('lead_replace_promotion_revision', lead.token, {
  ...revisedPromotion, p_expected_revision_id: editedRevisionId, p_public_media: [], p_hero_image_url: null,
});
check(clearedPhotos.ok, 'lead can remove all attachments from a returned revision');
equal(sql(`select jsonb_array_length(public_media) || ':' || (hero_image_url is null)::text from public.promotion_content_revisions where id='${clearedPhotos.data.revision_id}'::uuid`), '0:true', 'clearing photos clears the cover as well');

const lowerRoleDraft = await rpc('save_promotion_draft', lead.token, {
  p_content_type: 'homepage_article', p_slug: 'ci-lower-role-draft', p_title: 'CI 운영팀장 초안',
  p_summary: 'CI', p_public_body: 'CI lower-role draft', p_byline_kind: 'company',
  p_public_media: [], p_people_photo: 'unsure', p_number_or_amount: 'unsure', p_change_reason: 'CI 작성',
});
equal(lowerRoleDraft.data?.code, 'PROMOTION_DRAFT_SAVED', 'promotion lead creates an unpublished draft');
const operationsEditLowerRoleDraft = await rpc('save_operations_promotion_draft', admin.token, {
  p_content_id: lowerRoleDraft.data.content_id, p_content_type: 'homepage_article', p_slug: 'ci-lower-role-draft-ops',
  p_title: 'CI 운영총괄 수정 초안', p_summary: 'CI', p_public_body: 'CI operations edit', p_byline_kind: 'company',
  p_public_media: [], p_people_photo: 'unsure', p_number_or_amount: 'unsure', p_change_reason: 'CI 운영총괄 보완',
});
equal(operationsEditLowerRoleDraft.data?.code, 'PROMOTION_DRAFT_SAVED', 'operations manager edits another lower-role unpublished draft');
equal(sql(`select owner_profile_id::text from public.promotion_contents where id = '${lowerRoleDraft.data.content_id}'::uuid`), lead.id, 'operations edit preserves the original lower-role owner');
equal(sql(`select author_profile_id::text from public.promotion_content_revisions where id = '${operationsEditLowerRoleDraft.data.revision_id}'::uuid`), admin.id, 'operations edit records the operations manager as the new revision author');
equal(sql(`select count(*) from public.audit_logs where target_id = '${lowerRoleDraft.data.content_id}' and action = 'operations_promotion_draft_edited_for_owner'`), '1', 'operations edit writes an owner-preserving audit event');
const promotionStaff = await signUp('phase1a-promotion-staff@example.test', '테스트 홍보직원');
const promotionStaffEmployee = await rpc('create_employee', admin.token, {
  p_full_name: 'CI 홍보직원 계정 연결 직원', p_hired_on: '2026-09-08',
  p_department_id: promotionDepartment.data[0].id, p_position_id: position.data[0].id, p_attendance_required: false,
});
equal(promotionStaffEmployee.data?.code, 'EMPLOYEE_CREATED', 'operations manager creates the Employee linked to the promotion-staff account');
const approvePromotionStaff = await rpc('approve_signup_request_with_employee', admin.token, {
  p_target_profile_id: promotionStaff.id, p_employee_uuid: promotionStaffEmployee.data.employee_uuid,
  p_role_code: 'promotion_staff', p_reason_summary: 'CI 홍보직원 계정 승인',
});
equal(approvePromotionStaff.data?.code, 'EMPLOYEE_ACCOUNT_APPROVED', 'operations manager approves and links a promotion-staff account');
await operationsOwnedPromotionChecks({apiUrl,rpc,sql,signUp,admin,lead,staff:promotionStaff,departmentId:promotionDepartment.data[0].id,positionId:position.data[0].id,check,equal});
await officialBlogPublicationChecks({apiUrl,rpc,sql,binaryApi,admin,lead,staff:promotionStaff,check,equal});

if (['localhost', '127.0.0.1', '[::1]'].includes(new URL(apiUrl).hostname)) {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SERVICE_ROLE_KEY;
  check(serviceKey, 'isolated Supabase service role key is required for YouTube publication checks');
  const name = 'publish_official_youtube_link';
  const input = { p_actor_id: lead.id, p_video_id: 'CIyoutube01' };
  const server = body => api('/rest/v1/rpc/' + name, {
    method: 'POST', token: serviceKey, headers: { apikey: serviceKey }, body
  });
  check(!(await rpc(name, undefined, input)).ok, 'anonymous caller cannot invoke the trusted YouTube RPC');
  check(!(await rpc(name, lead.token, input)).ok, 'even a promotion lead cannot bypass server metadata verification');
  for (const user of [admin, promotionStaff]) {
    equal((await server({ ...input, p_actor_id: user.id })).data?.message, 'PROMOTION_YOUTUBE_FORBIDDEN',
      'the trusted server still requires an active promotion lead');
  }
  equal((await server(input)).data?.ok, true, 'the trusted server can check a lead and an unused video without publishing');
  const videoUrl = 'https://www.youtube.com/watch?v=CIyoutube01';
  equal(sql(`select count(*) from public.promotion_content_revisions where external_url='${videoUrl}'`), '0', 'preview authors no revision');
  const details = { ...input, p_title: 'CI 태장 공식 유튜브 영상', p_source_published_on: '2026-10-22' };
  const attempts = await Promise.all([server(details), server(details)]);
  const result = attempts.find(attempt => attempt.ok);
  check(result?.data?.content_id, `one concurrent publish succeeds: ${JSON.stringify(attempts)}`);
  equal(attempts.filter(attempt => attempt.data?.message === 'PROMOTION_YOUTUBE_DUPLICATE').length, 1,
    'the advisory lock rejects a duplicate concurrent publication');
  const id = result.data.content_id;
  assertUuid(id, 'published YouTube content id');
  const feed = await rpc('list_public_promotion_feed', undefined, {});
  const item = Array.isArray(feed.data) && feed.data.find(record => record.content_id === id);
  equal(item?.official_youtube_published_on, '2026-10-22', 'public feed returns the verified original publication day');
  equal(item?.external_url, videoUrl, 'public card opens the canonical YouTube watch link');
  equal(item?.link_source_type, 'taejang_youtube', 'the new card is an official YouTube record');
  equal(sql(`select count(*) from public.audit_logs where target_id='${id}' and actor_profile_id='${lead.id}' and action='promotion_official_youtube_link_published'`),
    '1', 'the publication audit uses the verified promotion lead identity');
}
await promotionEditorialChecks({apiUrl,rpc,sql,admin,lead,staff:promotionStaff,check,equal});
await operationsPublicTextEditChecks({apiUrl,rpc,sql,signUp,admin,lead,staff:promotionStaff,departmentId:promotionDepartment.data[0].id,positionId:position.data[0].id,check,equal});
await operationsMissingPromotionPhotoChecks({apiUrl,rpc,sql,binaryApi,admin,lead,staff:promotionStaff,check,equal});
const lowerRoleCrossDraftEdit = await rpc('save_promotion_draft', promotionStaff.token, {
  p_content_id: lowerRoleDraft.data.content_id, p_content_type: 'homepage_article', p_title: '권한 없는 수정',
  p_byline_kind: 'company', p_public_media: [], p_people_photo: 'unsure', p_number_or_amount: 'unsure', p_change_reason: 'CI 차단',
});
check(!lowerRoleCrossDraftEdit.ok, 'a different lower-role account cannot edit another author draft');

const leadCrossDepartmentEmployee = await rpc('create_employee', lead.token, {
  p_full_name: 'CI 운영팀장 타부서 직원',
  p_hired_on: '2026-09-08',
  p_department_id: department.data[0].id,
  p_position_id: position.data[0].id,
  p_attendance_required: false,
});
equal(leadCrossDepartmentEmployee.data?.code, 'EMPLOYEE_CREATED', 'promotion lead can directly create an Employee outside its own department');
const leadUnassignedEmployee = await rpc('create_employee', lead.token, {
  p_full_name: 'CI 운영팀장 미배정 직원',
  p_hired_on: '2026-09-08',
  p_department_id: null,
  p_position_id: position.data[0].id,
  p_attendance_required: false,
});
equal(leadUnassignedEmployee.data?.code, 'EMPLOYEE_CREATED', 'promotion lead can directly create an unassigned Employee');
const leadArchiveAttempt = await rpc('archive_employee', lead.token, {
  p_employee_uuid: leadUnassignedEmployee.data?.employee_uuid,
  p_reason: 'CI 운영팀장 삭제 차단 확인',
});
check(!leadArchiveAttempt.ok, 'promotion lead cannot perform final Employee archive');

const homepageState = () => sql("select jsonb_build_array((select count(*) from public.homepage_change_requests), (select to_jsonb(o) from public.homepage_live_overrides o where slot_key = 'home.hero.title'))");
const originalHomepage = homepageState();
for (const actor of [worker, lead, admin]) {
  const request = await rpc('create_homepage_slot_change_request', actor.token, {
    p_slot_key: 'home.hero.title', p_current_summary: '기존 제목', p_proposed_text: 'CI 변경 차단', p_reason: 'CI 홈페이지 편집 종료',
  });
  check(!request.ok, 'retired homepage requests are blocked for workers, leads and operations');
}
const homepageApproval = await rpc('review_homepage_change_request', admin.token, {
  p_request_id: '00000000-0000-0000-0000-000000000001', p_action: 'approve', p_comment: 'CI 차단',
});
check(!homepageApproval.ok, 'operations cannot approve retired homepage requests');
const blockedProcedures = sql(`
  select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname in ('get_homepage_content_slots', 'create_homepage_slot_change_request',
      'get_homepage_change_requests', 'review_homepage_change_request', 'save_homepage_slot_override',
      'delete_homepage_slot_override', 'save_homepage_live_override', 'delete_homepage_live_override',
      'get_homepage_live_overrides_admin')
    and not has_function_privilege('authenticated', p.oid, 'EXECUTE')
    and not has_function_privilege('anon', p.oid, 'EXECUTE')`);
equal(blockedProcedures, '9', 'all nine retired editor functions deny client execution');
equal(homepageState(), originalHomepage, 'requests and the published hero remain unchanged');
check((await rpc('get_public_homepage_overrides', null, {})).ok, 'public homepage values remain readable');

const linkedUser = await signUp('phase1a-linked-employee@example.test', '테스트 연결 직원');
const linkedEmployee = await rpc('create_employee', admin.token, {
  p_full_name: 'CI 연결 Employee', p_hired_on: '2026-09-08',
  p_department_id: department.data[0].id, p_position_id: position.data[0].id, p_attendance_required: false,
});
equal(linkedEmployee.data?.code, 'EMPLOYEE_CREATED', 'operations manager creates a dedicated linked Employee for archive verification');
const approveLinkedUser = await rpc('approve_signup_request_with_employee', admin.token, {
  p_target_profile_id: linkedUser.id, p_employee_uuid: linkedEmployee.data.employee_uuid,
  p_role_code: 'general_worker', p_reason_summary: 'CI 연결 Employee 승인',
});
equal(approveLinkedUser.data?.code, 'EMPLOYEE_ACCOUNT_APPROVED', 'operations manager creates a linked Employee account for archive verification');
const linkedEmployeeId = linkedEmployee.data.employee_uuid;
assertUuid(linkedEmployeeId, 'linked Employee UUID');
const archiveLinkedEmployee = await rpc('archive_employee', admin.token, {
  p_employee_uuid: linkedEmployeeId,
  p_reason: 'CI linked Employee recoverable archive',
});
equal(archiveLinkedEmployee.data?.code, 'EMPLOYEE_DELETED', 'operations manager archives a linked Employee without a lint-time ambiguity');
equal(sql(`select account_status::text from public.profiles where id = '${linkedUser.id}'::uuid`), 'deleted', 'linked Employee archive blocks the linked account');
equal(sql(`select count(*) from public.account_person_links where profile_id = '${linkedUser.id}'::uuid and revoked_at is null`), '0', 'linked Employee archive revokes the active account link');

const maturePromotion = await rpc('save_operations_promotion_draft', admin.token, {
  p_content_type: 'homepage_article', p_slug: 'ci-final-deletion', p_title: 'CI 최종 삭제 요청 글',
  p_summary: 'CI', p_public_body: 'CI deletion behavior verification', p_byline_kind: 'company',
  p_public_media: [], p_people_photo: 'unsure', p_number_or_amount: 'unsure', p_change_reason: 'CI 생성',
});
equal(maturePromotion.data?.code, 'PROMOTION_DRAFT_SAVED', 'operations manager creates a promotion item for the post-24-hour public policy verification');
sql(`update public.promotion_contents set lifecycle = 'published', published_at = now() - interval '25 hours' where id = '${maturePromotion.data.content_id}'::uuid`);
const deletionRequest = await rpc('request_promotion_deletion', lead.token, {
  p_content_id: maturePromotion.data.content_id, p_reason: 'CI 운영팀장 삭제 요청',
});
check(!deletionRequest.ok, 'promotion lead cannot request deletion after the 24-hour public window');
equal(deletionRequest.data?.code, '42501', 'retired deletion-request lane is forbidden at the server boundary');
equal(deletionRequest.data?.message, 'PROMOTION_DELETE_REQUEST_POLICY_RETIRED', 'server explains that the legacy deletion-request lane is retired');
const expiredDirectDelete = await rpc('delete_promotion_content', admin.token, {
  p_content_id: maturePromotion.data.content_id, p_confirm_title: 'CI 최종 삭제 요청 글', p_reason: 'CI 운영총괄 삭제 차단 확인',
});
check(!expiredDirectDelete.ok, 'operations manager cannot bypass the 24-hour public deletion limit');
equal(expiredDirectDelete.data?.code, '42501', 'expired direct public deletion is forbidden');
equal(expiredDirectDelete.data?.message, 'PROMOTION_PUBLIC_DELETE_WINDOW_EXPIRED', 'server returns the final post-24-hour deletion policy error');
const matureChangeRequest = await rpc('create_public_content_change_request', lead.token, {
  p_target_kind: 'promotion',
  p_target_key: maturePromotion.data.content_id,
  p_proposed_title: 'CI 24시간 경과 수정 승인 글',
  p_proposed_summary: 'CI 24시간 경과 수정 요청',
  p_reason: 'CI 운영팀장 24시간 경과 수정 상신',
});
check(matureChangeRequest.ok && matureChangeRequest.data?.request_id, 'promotion lead can escalate a modification request after 24 hours');
const matureChangeApproval = await rpc('review_public_content_change_request', admin.token, {
  p_request_id: matureChangeRequest.data.request_id,
  p_action: 'approve',
  p_comment: 'CI 운영총괄 수정 승인',
});
equal(matureChangeApproval.data?.status, 'approved', 'operations manager approves the post-24-hour modification request');
equal(matureChangeApproval.data?.applied, true, 'approved promotion modification is applied to a new immutable revision');
equal(sql(`select revision.title from public.promotion_contents content join public.promotion_content_revisions revision on revision.id = content.current_revision_id where content.id = '${maturePromotion.data.content_id}'::uuid`), 'CI 24시간 경과 수정 승인 글', 'approved post-24-hour modification becomes the current promotion revision');
equal(sql(`select lifecycle::text from public.promotion_contents where id = '${maturePromotion.data.content_id}'::uuid`), 'published', 'post-24-hour modification keeps the already-published content public');

const oldPublishedArchive = await rpc('archive_promotion_content', admin.token, {
  p_content_id: maturePromotion.data.content_id,
  p_confirm_title: 'CI 24시간 경과 수정 승인 글',
  p_reason: 'CI 운영총괄 오래된 게시글 보관',
});
equal(oldPublishedArchive.data?.code, 'PROMOTION_CONTENT_DELETED', 'operations manager can recoverably archive a published post older than 24 hours');
equal(sql(`select lifecycle::text from public.promotion_contents where id = '${maturePromotion.data.content_id}'::uuid`), 'archived', 'old published post moves to archived');
equal(sql(`select archive_snapshot->>'previous_lifecycle' from public.promotion_contents where id = '${maturePromotion.data.content_id}'::uuid`), 'published', 'archive snapshot preserves published lifecycle');
equal(sql(`select archive_snapshot->>'archive_kind' from public.promotion_contents where id = '${maturePromotion.data.content_id}'::uuid`), 'published', 'archive snapshot records public history');
const restoreOldPublished = await rpc('restore_promotion_content', admin.token, {
  p_content_id: maturePromotion.data.content_id,
  p_reason: 'CI 오래된 게시글 복구 검증',
});
equal(restoreOldPublished.data?.code, 'PROMOTION_CONTENT_RESTORED', 'operations manager can restore the archived published post');
equal(restoreOldPublished.data?.lifecycle, 'hidden', 'restored published content returns hidden instead of auto-republishing');
equal(restoreOldPublished.data?.explicit_republish_required, true, 'restored published content requires explicit republish');
equal(sql(`select lifecycle::text from public.promotion_contents where id = '${maturePromotion.data.content_id}'::uuid`), 'hidden', 'published content restores safely as hidden');

const cleanupMediaPath = `${admin.id}/ci/permanent-delete.png`;
const encodedCleanupMediaPath = cleanupMediaPath.split('/').map(encodeURIComponent).join('/');
const cleanupMediaUpload = await binaryApi(`/storage/v1/object/promotion-media/${encodedCleanupMediaPath}`, {
  method: 'POST',
  token: admin.token,
  headers: { 'Content-Type': 'image/png', 'x-upsert': 'false' },
  body: promotionPng,
});
check(cleanupMediaUpload.ok, `operations manager uploads promotion media for permanent-delete verification: ${JSON.stringify(cleanupMediaUpload.data)}`);
const cleanupMediaUrl = `https://local-storage.example.test/storage/v1/object/public/promotion-media/${cleanupMediaPath}`;

const approvedCleanup = await rpc('save_operations_promotion_draft', admin.token, {
  p_content_type: 'homepage_article', p_slug: 'ci-approved-ops-cleanup', p_title: 'CI 승인완료 정리 글',
  p_summary: 'CI', p_public_body: 'CI approved cleanup verification', p_byline_kind: 'company',
  p_hero_image_url: cleanupMediaUrl,
  p_public_media: [{ url: cleanupMediaUrl, kind: 'selected', alt: 'CI 영구삭제 사진' }],
  p_people_photo: 'no', p_number_or_amount: 'no', p_change_reason: 'CI 승인완료 정리 생성',
});
equal(approvedCleanup.data?.code, 'PROMOTION_DRAFT_SAVED', 'operations manager creates an item for approved cleanup verification');
sql(`update public.promotion_contents set lifecycle='approved' where id='${approvedCleanup.data.content_id}'::uuid`);
const archiveApproved = await rpc('archive_promotion_content', admin.token, {
  p_content_id: approvedCleanup.data.content_id,
  p_confirm_title: 'CI 승인완료 정리 글',
  p_reason: 'CI 승인완료 테스트 글 보관',
});
equal(archiveApproved.data?.code, 'PROMOTION_CONTENT_DELETED', 'operations manager can archive an approved unpublished post');
equal(sql(`select lifecycle::text from public.promotion_contents where id='${approvedCleanup.data.content_id}'::uuid`), 'archived', 'approved unpublished post moves to archived');
equal(sql(`select archive_snapshot->>'previous_lifecycle' from public.promotion_contents where id='${approvedCleanup.data.content_id}'::uuid`), 'approved', 'approved lifecycle is preserved for restore');
const restoreApproved = await rpc('restore_promotion_content', admin.token, {
  p_content_id: approvedCleanup.data.content_id,
  p_reason: 'CI 승인완료 글 복구',
});
equal(restoreApproved.data?.lifecycle, 'approved', 'approved unpublished post restores to approved');
const archiveApprovedAgain = await rpc('archive_promotion_content', admin.token, {
  p_content_id: approvedCleanup.data.content_id,
  p_confirm_title: 'CI 승인완료 정리 글',
  p_reason: 'CI 영구삭제 전 재보관',
});
equal(archiveApprovedAgain.data?.code, 'PROMOTION_CONTENT_DELETED', 'approved post can be archived again before permanent deletion');

const leadPermanentDelete = await rpc('permanently_delete_archived_promotion_content', lead.token, {
  p_content_id: approvedCleanup.data.content_id,
  p_confirm_title: 'CI 승인완료 정리 글',
  p_confirmation: '영구삭제',
  p_reason: 'CI 운영팀장 권한 차단',
});
check(!leadPermanentDelete.ok && leadPermanentDelete.status === 403, 'promotion lead cannot permanently delete archived promotion content');

const badPermanentConfirmation = await rpc('permanently_delete_archived_promotion_content', admin.token, {
  p_content_id: approvedCleanup.data.content_id,
  p_confirm_title: 'CI 승인완료 정리 글',
  p_confirmation: '삭제',
  p_reason: 'CI 잘못된 영구삭제 확인문구',
});
check(!badPermanentConfirmation.ok, 'permanent deletion rejects a missing exact confirmation phrase');
equal(badPermanentConfirmation.data?.message, 'PROMOTION_PERMANENT_DELETE_CONFIRMATION_REQUIRED', 'permanent deletion requires exact 영구삭제 confirmation');

const cleanupMediaPaths = await rpc('get_archived_promotion_media_paths', admin.token, {
  p_content_id: approvedCleanup.data.content_id,
});
check(cleanupMediaPaths.ok, `archived promotion media-path lookup failed: ${JSON.stringify(cleanupMediaPaths.data)}`);
check(Array.isArray(cleanupMediaPaths.data) && cleanupMediaPaths.data.length === 1, 'exclusive archived promotion media path is returned exactly once');
equal(cleanupMediaPaths.data[0], cleanupMediaPath, 'exclusive archived promotion media path matches uploaded object');

const cleanupMediaDelete = await binaryApi('/storage/v1/object/promotion-media', {
  method: 'DELETE',
  token: admin.token,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ prefixes: [cleanupMediaPath] }),
});
check(cleanupMediaDelete.ok, `operations manager deletes exclusive promotion-media object: ${JSON.stringify(cleanupMediaDelete.data)}`);
const cleanupMediaReadAfterDelete = await binaryApi(`/storage/v1/object/public/promotion-media/${encodedCleanupMediaPath}`);
check(!cleanupMediaReadAfterDelete.ok, 'deleted promotion-media object is no longer publicly readable');

const approvedCleanupRevisionId = approvedCleanup.data.revision_id;
const permanentDelete = await rpc('permanently_delete_archived_promotion_content', admin.token, {
  p_content_id: approvedCleanup.data.content_id,
  p_confirm_title: 'CI 승인완료 정리 글',
  p_confirmation: '영구삭제',
  p_reason: 'CI 테스트 콘텐츠 영구삭제',
});
equal(permanentDelete.data?.code, 'PROMOTION_CONTENT_PERMANENTLY_DELETED', 'operations manager permanently deletes an archived promotion item');
equal(permanentDelete.data?.recoverable, false, 'permanent deletion explicitly reports non-recoverable');
equal(sql(`select count(*) from public.promotion_contents where id='${approvedCleanup.data.content_id}'::uuid`), '0', 'permanently deleted promotion content row is removed');
equal(sql(`select count(*) from public.promotion_content_revisions where content_id='${approvedCleanup.data.content_id}'::uuid`), '0', 'permanently deleted promotion revisions are removed');
equal(sql(`select count(*) from public.promotion_review_requests where revision_id='${approvedCleanupRevisionId}'::uuid`), '0', 'permanently deleted promotion review rows are removed');
equal(sql(`select count(*) from public.promotion_publication_queue where revision_id='${approvedCleanupRevisionId}'::uuid`), '0', 'permanently deleted promotion publication queue rows are removed');
equal(sql(`select count(*) from public.audit_logs where target_id='${approvedCleanup.data.content_id}' and action='promotion_content_permanently_deleted'`), '1', 'permanent deletion preserves an audit tombstone');

const freshPromotion = await rpc('save_operations_promotion_draft', admin.token, {
  p_content_type: 'homepage_article', p_slug: 'ci-fresh-deletion', p_title: 'CI 신규 공개 글',
  p_summary: 'CI', p_public_body: 'CI deletion eligibility verification', p_byline_kind: 'company',
  p_public_media: [], p_people_photo: 'unsure', p_number_or_amount: 'unsure', p_change_reason: 'CI 생성',
});
equal(freshPromotion.data?.code, 'PROMOTION_DRAFT_SAVED', 'operations manager creates a fresh promotion item for the within-24-hour policy verification');
sql(`update public.promotion_contents set lifecycle = 'published', published_at = now() where id = '${freshPromotion.data.content_id}'::uuid`);
const freshRecentArchive = await rpc('lead_archive_recent_promotion_content', lead.token, {
  p_content_id: freshPromotion.data.content_id,
  p_reason: 'CI 운영팀장 24시간 이내 회수',
});
equal(freshRecentArchive.data?.code, 'PROMOTION_RECENT_PUBLIC_ARCHIVED', 'promotion lead can recoverably archive a public post within 24 hours');
equal(freshRecentArchive.data?.recoverable_archive_preserved, true, 'within-24-hour public archive preserves recovery history');
equal(sql(`select lifecycle::text from public.promotion_contents where id = '${freshPromotion.data.content_id}'::uuid`), 'archived', 'within-24-hour promotion lead archive persists as recoverable archived state');

const linkableUser = await signUp('phase1a-linkable-employee@example.test', '테스트 명시적 계정 연결');
const linkWorker = await rpc('link_employee_account', admin.token, {
  p_employee_uuid: unassignedEmployee.data.employee_uuid,
  p_profile_id: linkableUser.id,
  p_reason: 'CI explicit employee-account link',
});
equal(linkWorker.data?.code, 'EMPLOYEE_ACCOUNT_LINKED', 'operations manager can explicitly link Auth and Employee records');
const unlinkWorker = await rpc('unlink_employee_account', admin.token, {
  p_employee_uuid: unassignedEmployee.data.employee_uuid,
  p_reason: 'CI explicit employee-account unlink',
});
equal(unlinkWorker.data?.code, 'EMPLOYEE_ACCOUNT_UNLINKED', 'operations manager can explicitly unlink Auth and Employee records');
const relinkWorker = await rpc('link_employee_account', admin.token, {
  p_employee_uuid: unassignedEmployee.data.employee_uuid,
  p_profile_id: linkableUser.id,
  p_reason: 'CI explicit employee-account relink',
});
equal(relinkWorker.data?.code, 'EMPLOYEE_ACCOUNT_LINKED', 'operations manager can safely relink Auth and Employee records');

const activeDepartments = await api('/rest/v1/departments?select=id', { token: worker.token });
check(activeDepartments.ok && activeDepartments.data.length > 0, 'active user can read allowed internal reference data');

const ordinaryRoleChange = await rpc('set_profile_roles', worker.token, {
  p_target_profile_id: admin.id,
  p_role_codes: [],
  p_reason_summary: 'CI 권한 없는 역할 변경',
});
equal(ordinaryRoleChange.data?.code, 'FORBIDDEN', 'ordinary user cannot change roles');

const ordinaryStatusChange = await rpc('change_account_status', worker.token, {
  p_target_profile_id: admin.id,
  p_new_status: 'suspended',
  p_reason_summary: 'CI 권한 없는 상태 변경',
});
equal(ordinaryStatusChange.data?.code, 'FORBIDDEN', 'ordinary user cannot change account status');

for (const [method, path, body] of [
  ['POST', '/rest/v1/audit_logs', { action: 'forged', target_type: 'profile', outcome: 'success' }],
  ['PATCH', '/rest/v1/audit_logs?id=gt.0', { outcome: 'failed' }],
  ['DELETE', '/rest/v1/audit_logs?id=gt.0', undefined],
]) {
  const attempt = await api(path, { method, token: worker.token, body });
  check(!attempt.ok, `ordinary user must not ${method} audit logs`);
}

const directProfileUpdate = await api(`/rest/v1/profiles?id=eq.${worker.id}`, {
  method: 'PATCH',
  token: worker.token,
  body: { account_status: 'suspended' },
});
check(!directProfileUpdate.ok, 'ordinary user cannot directly update profile status');

const suspend = await rpc('change_account_status', admin.token, {
  p_target_profile_id: worker.id,
  p_new_status: 'suspended',
  p_reason_summary: 'CI 테스트 정지',
});
equal(suspend.data?.code, 'STATUS_CHANGED', 'super admin suspends the account');

const suspendedOldToken = await api('/rest/v1/departments?select=id', { token: worker.token });
check(suspendedOldToken.ok, 'suspended old access token receives an RLS-filtered response');
equal(suspendedOldToken.data.length, 0, 'suspended user old access token is blocked immediately');

const reactivate = await rpc('change_account_status', admin.token, {
  p_target_profile_id: worker.id,
  p_new_status: 'active',
  p_reason_summary: 'CI 테스트 재활성화',
});
equal(reactivate.data?.code, 'STATUS_CHANGED', 'super admin reactivates the account');

const departed = await rpc('change_account_status', admin.token, {
  p_target_profile_id: worker.id,
  p_new_status: 'departed',
  p_reason_summary: 'CI 테스트 퇴사',
});
equal(departed.data?.code, 'STATUS_CHANGED', 'super admin marks the account departed');

const departedOldToken = await api('/rest/v1/departments?select=id', { token: worker.token });
check(departedOldToken.ok, 'departed old access token receives an RLS-filtered response');
equal(departedOldToken.data.length, 0, 'departed user old access token is blocked immediately');

const departedContext = await rpc('get_my_access_context', worker.token, {});
equal(departedContext.data?.account_status, 'departed', 'departed user can read only the access-block reason state');
equal(departedContext.data?.display_name, null, 'departed access context omits display name');
equal(departedContext.data?.roles?.length, 0, 'departed access context omits roles');

const protectStatus = await rpc('change_account_status', admin.token, {
  p_target_profile_id: admin.id,
  p_new_status: 'suspended',
  p_reason_summary: 'CI 마지막 최고관리자 정지 시도',
});
equal(protectStatus.data?.code, 'SELF_LOCKOUT_PROTECTED', 'self-lockout protection blocks a super admin from suspending itself');

const protectRole = await rpc('set_profile_super_admin_status', admin.token, {
  p_target_profile_id: admin.id,
  p_enabled: false,
  p_reason_summary: 'CI 마지막 최고관리자 역할 회수 시도',
});
equal(protectRole.data?.code, 'SELF_TECHNICAL_ROLE_REMOVAL_PROTECTED', 'self-lockout protection blocks a super admin from removing its own technical role');

const reactivateForSecondAdmin = await rpc('change_account_status', admin.token, {
  p_target_profile_id: worker.id,
  p_new_status: 'active',
  p_reason_summary: 'CI 두 번째 최고관리자 준비',
});
equal(reactivateForSecondAdmin.data?.code, 'STATUS_CHANGED', 'worker is reactivated for two-admin test');

const grantSecondAdminOperations = await rpc('set_profile_roles', admin.token, {
  p_target_profile_id: worker.id,
  p_role_codes: ['operations_manager'],
  p_reason_summary: 'CI 두 번째 최고관리자 운영 역할 준비',
});
equal(grantSecondAdminOperations.data?.code, 'ROLES_CHANGED', 'the second highest-authority account keeps a separate operations-manager role');

const grantSecondAdmin = await rpc('set_profile_super_admin_status', admin.token, {
  p_target_profile_id: worker.id,
  p_enabled: true,
  p_reason_summary: 'CI 두 번째 운영총괄 겸 최고관리자 지정',
});
equal(grantSecondAdmin.data?.code, 'TECHNICAL_ROLE_GRANTED', 'a second active super admin can be granted through the separate technical endpoint');

const revokeFirstAdmin = await rpc('set_profile_super_admin_status', worker.token, {
  p_target_profile_id: admin.id,
  p_enabled: false,
  p_reason_summary: 'CI 최고관리자 2명 상태 역할 회수',
});
equal(revokeFirstAdmin.data?.code, 'TECHNICAL_ROLE_REVOKED', 'one super admin role can be revoked when two are active through the separate technical endpoint');
equal(sql("select count(distinct profile.id) from public.profiles profile join public.profile_roles assignment on assignment.profile_id = profile.id and assignment.revoked_at is null join public.roles role on role.id = assignment.role_id and role.code = 'super_admin' where profile.account_status = 'active'"), '1', 'one active super admin remains');

const opsOnlySimulation = await rpc('set_role_simulation_mode', admin.token, {
  p_role_code: 'promotion_lead',
});
equal(opsOnlySimulation.data?.code, 'ROLE_SIMULATION_SET', 'operations manager alone can start lower-role simulation');
const simulatedContext = await rpc('get_my_access_context', admin.token, {});
equal(simulatedContext.data?.role_simulation?.role_code, 'promotion_lead', 'simulation exposes only the selected lower-role context');
const clearOpsOnlySimulation = await rpc('set_role_simulation_mode', admin.token, {
  p_role_code: null,
});
equal(clearOpsOnlySimulation.data?.code, 'ROLE_SIMULATION_CLEARED', 'operations manager alone can end lower-role simulation');
const restoredContext = await rpc('get_my_access_context', admin.token, {});
equal(restoredContext.data?.role_simulation?.active, false, 'ending simulation restores the actual operations-manager context');

console.log(`Phase 1A Auth integration passed: ${assertions} assertions`);
