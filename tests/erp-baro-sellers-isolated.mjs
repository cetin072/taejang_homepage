// 바로물류 영업 RPC in isolated PostgreSQL (PGlite). Synthetic stores only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createBaroDatabase, seller, CEO, LEAD, OPS, OTHER_LEAD, SHIPPING, STAFF } from './helpers/erp-baro-sellers-db.mjs';

const db = await createBaroDatabase();
const add = (id, data, revision = 0, who) => db.rpc('baro_seller_save', { p_id:id, p_revision:revision, p_data:data }, who);
const activity = (id, sellerId, revision, data, who) => db.rpc('baro_seller_record_activity', { p_id:id, p_seller_id:sellerId, p_revision:revision,
  p_data:{ occurred_on:'2026-01-02', channel:'talktalk', direction:'out', content:'가상 안내', result:'', next_on:null, ...data } }, who);
const stage = (id, revision, key, status = 'active', reason = '', who) => db.rpc('baro_seller_save_stage',
  { p_id:id, p_revision:revision, p_stage:key, p_status:status, p_reason:reason }, who);
const load = (rows, commit, who) => db.rpc('baro_seller_import', { p_rows:rows, p_commit:commit }, who);
const total = async () => (await db.query('select count(*)::int as n from private.baro_sellers'))[0].n;
const plain = rows => JSON.parse(JSON.stringify(rows));

// Roles: the owner who sees the parent pipeline, and only the lead holding the logistics seat.
const first = randomUUID();
assert.equal((await add(first, seller('가상 상점 하나', 'fake-one'))).revision, 1);
const second = randomUUID();
assert.equal((await add(second, seller('가상 상점 둘', 'fake-two'), 0, { actor:SHIPPING })).stage, 'candidate');
for (const actor of [OPS, SHIPPING]) {
  assert.equal(await db.rpc('baro_seller_access', {}, { actor }), true);
  assert.equal((await db.rpc('baro_seller_list', {}, { actor })).items.length, 2);
}
const calls = who => [
  () => db.rpc('baro_seller_list', {}, who), () => db.rpc('baro_seller_detail', { p_id:first }, who),
  () => add(randomUUID(), seller('거부 상점', 'fake-denied'), 0, who), () => stage(first, 1, 'checked', 'active', '', who),
  () => activity(randomUUID(), first, 1, {}, who), () => load([seller('거부 상점', 'fake-denied')], false, who),
  () => load([seller('거부 상점', 'fake-denied')], true, who)
];
const denied = async who => {
  assert.equal(await db.rpc('baro_seller_access', {}, who), false);
  for (const call of calls(who)) await assert.rejects(call(), /ERP_FORBIDDEN/);
};
for (const actor of [OTHER_LEAD, LEAD, STAFF, CEO, randomUUID(), null]) await denied({ actor });
for (const call of [() => db.rpc('baro_seller_access', {}, { actor:null, role:'anon' }), ...calls({ actor:null, role:'anon' })]) {
  await assert.rejects(call(), /permission denied/);
}
for (const [actor, role] of [[OPS, 'authenticated'], [SHIPPING, 'authenticated'], [null, 'anon']]) {
  for (const table of ['baro_sellers', 'baro_seller_activities']) {
    for (const sql of [`select * from private.${table}`, `delete from private.${table}`]) await assert.rejects(db.as(actor, role, sql), /permission denied/);
  }
  await assert.rejects(db.as(actor, role, 'select private.baro_seller_can()'), /permission denied/);
}
assert.ok((await db.query("select bool_and(relrowsecurity) as rls from pg_class where relname in ('baro_sellers','baro_seller_activities')"))[0].rls);
// The logistics lead gains nothing else, and loses access with the seat, role, employment or during role simulation.
await assert.rejects(db.rpc('erp_sales_parent_list', {}, { actor:SHIPPING }), /ERP_FORBIDDEN/);
for (const [off, on] of [
  ["update team_desk.seats set account=null where seat='shipping'", `update team_desk.seats set account='${SHIPPING}' where seat='shipping'`],
  [`update public.profile_roles set revoked_at=now() where profile_id='${SHIPPING}'`, `update public.profile_roles set revoked_at=null where profile_id='${SHIPPING}'`],
  [`update public.employees set employment_status='departed' where person_id='${SHIPPING}'`, `update public.employees set employment_status='active' where person_id='${SHIPPING}'`],
  [`update public.profiles set account_status='suspended' where id='${SHIPPING}'`, `update public.profiles set account_status='active' where id='${SHIPPING}'`],
  [`insert into public.role_simulation_modes(profile_id,role_code,expires_at) values('${SHIPPING}','department_lead',now()+interval '1 hour')`, 'delete from public.role_simulation_modes']
]) {
  await db.raw(off);
  await denied({ actor:SHIPPING });
  await db.raw(on);
  assert.equal(await db.rpc('baro_seller_access', {}, { actor:SHIPPING }), true);
}
// Someone allowed to view or record in the parent pipeline is still not allowed here.
await db.raw(`insert into private.erp_parent_access(profile_id,level,granted_by) values('${OTHER_LEAD}','record','${OPS}')`);
assert.ok(await db.rpc('erp_sales_parent_list', {}, { actor:OTHER_LEAD }));
await denied({ actor:OTHER_LEAD });
await db.raw(`insert into public.role_simulation_modes(profile_id,role_code,expires_at) values('${OPS}','operations_manager',now()+interval '1 hour')`);
await denied({ actor:OPS });
await db.raw('delete from public.role_simulation_modes');

// Store identity: mobile, brand, query, trailing slash, letter case and product paths.
const key = async url => (await db.query('select private.baro_store_key($1) as k', [url]))[0].k;
for (const url of ['https://smartstore.naver.com/fake-one', 'http://m.smartstore.naver.com/Fake-One/', 'https://smartstore.naver.com/fake-one?NaPm=x#top',
  'https://smartstore.naver.com/fake-one/products/123?a=b', 'HTTPS://M.SMARTSTORE.NAVER.COM:443/fake-one/category/ALL']) {
  assert.equal(await key(url), 'smartstore.naver.com/fake-one', url);
  await assert.rejects(add(randomUUID(), seller('다른 이름', '', { store_url:url })), /ERP_BARO_DUPLICATE/, url);
}
assert.equal(await key('https://m.brand.naver.com/fake/products/1'), 'brand.naver.com/fake');
assert.equal(await key('https://www.example.com/products/1'), 'example.com');
assert.equal(await key('https://example.com/Shop/a/?x=1'), 'example.com/Shop/a');
assert.equal(await key('https://link.example.com/link/abc'), 'link.example.com/link/abc');
for (const url of ['https://smartstore.naver.com/', 'https://smartstore.naver.com/main/products/1', 'https://smartstore.naver.com/inflow/outlink/url?url=x']) {
  await assert.rejects(add(randomUUID(), seller('구분 불가', '', { store_url:url })), /ERP_BARO_STORE_UNKNOWN/, url);
}
const bad = ['javascript:alert(1)', 'ftp://example.com/a', 'data:text/html,x', '//example.com', 'https://user@example.com', 'https://', 'https://localhost',
  'https://example.com/a b', 'https://example.com/"><script>', 'mailto:a@example.com', 'https://example.com\\@evil.example', 'x\nhttps://example.com'];
for (const url of bad) for (const change of [{ store_url:url }, { inquiry_url:url }, { evidence_urls:[url] }]) {
  await assert.rejects(add(randomUUID(), seller('주소 오류', 'fake-bad', change)), /ERP_BARO_URL_INVALID/, JSON.stringify(change));
}
// Without an address the name decides, in both directions.
const nameless = randomUUID();
await add(nameless, seller('주소 없는 상점', ''));
await assert.rejects(add(randomUUID(), seller('주소없는 상점', '')), /ERP_BARO_DUPLICATE/);
await assert.rejects(add(randomUUID(), seller('주소 없는 상점', 'fake-later')), /ERP_BARO_DUPLICATE/);
await assert.rejects(add(randomUUID(), seller('가상 상점 하나', '')), /ERP_BARO_DUPLICATE/);
assert.equal((await add(nameless, seller('주소 없는 상점', 'fake-later'), 1)).revision, 2, 'an address can be added to the same store');
const sameName = randomUUID();
await add(sameName, seller('가상 상점 하나', 'fake-one-more'));
await assert.rejects(add(sameName, seller('가상 상점 하나', 'fake-one'), 1), /ERP_BARO_DUPLICATE/);

// Lost responses and concurrent edits.
assert.equal((await add(first, seller('가상 상점 하나', 'fake-one'))).revision, 1, 'an identical retry returns the stored row');
await assert.rejects(add(first, seller('바뀐 이름', 'fake-one')), /ERP_REQUEST_REUSE/);
const edited = await add(first, seller('가상 상점 하나', 'fake-one', { memo:'첫 수정' }), 1);
assert.equal(edited.revision, 2);
await assert.rejects(add(first, seller('가상 상점 하나', 'fake-one', { memo:'늦은 수정' }), 1, { actor:SHIPPING }), /ERP_REVISION_CONFLICT/);
await assert.rejects(stage(first, 1, 'checked'), /ERP_REVISION_CONFLICT/);
await assert.rejects(activity(randomUUID(), first, 1, {}), /ERP_REVISION_CONFLICT/);
await assert.rejects(stage(first, null, 'checked'), /ERP_REVISION_CONFLICT/);
assert.equal((await db.rpc('baro_seller_detail', { p_id:first })).seller.memo, '첫 수정');
for (const call of [add(randomUUID(), seller('없음', 'fake-none'), 3), stage(randomUUID(), 1, 'checked'), activity(randomUUID(), randomUUID(), 1, {}),
  db.rpc('baro_seller_detail', { p_id:randomUUID() })]) await assert.rejects(call, /ERP_NOT_FOUND/);

// Stage and separate end states.
let row = await stage(first, 2, 'checked');
assert.deepEqual([row.stage, row.status, row.memo], ['checked', 'active', '첫 수정']);
for (const status of ['hold', 'excluded']) await assert.rejects(stage(first, 3, 'checked', status, ' '), /ERP_BARO_REASON_REQUIRED/);
row = await stage(first, 3, 'checked', 'hold', '가상 사유');
assert.deepEqual([row.stage, row.status, row.status_note], ['checked', 'hold', '가상 사유']);
row = await add(first, seller('가상 상점 하나', 'fake-one'), row.revision);
assert.deepEqual([row.stage, row.status], ['checked', 'hold'], 'editing details keeps the stage and status');
row = await stage(first, row.revision, 'checked');
assert.deepEqual([row.status, row.status_note], ['active', '']);
for (const args of [['unknown'], ['checked', 'closed', 'x'], [null], ['checked', null]]) await assert.rejects(stage(first, row.revision, ...args), /ERP_INVALID_INPUT/);

// Activities raise the stage, never lower it, and can record a refusal.
const sent = randomUUID();
row = await activity(sent, first, row.revision, { next_on:'2026-01-09', result:'전달됨' }, { actor:SHIPPING });
assert.deepEqual([row.stage, row.next_on], ['contact', '2026-01-09']);
assert.equal((await activity(sent, first, 1, { result:'전달됨' })).revision, row.revision, 'a lost response can be retried');
await assert.rejects(activity(sent, first, row.revision, { content:'다른 내용' }), /ERP_REQUEST_REUSE/);
row = await activity(randomUUID(), first, row.revision, { direction:'in', channel:'kakao' });
assert.deepEqual([row.stage, row.next_on], ['reply', null]);
row = await stage(first, row.revision, 'quote');
row = await activity(randomUUID(), first, row.revision, { direction:'in' });
assert.equal(row.stage, 'quote');
row = await activity(randomUUID(), first, row.revision, { direction:'in', opt_out:true });
assert.equal(row.opt_out, true);
row = await activity(randomUUID(), first, row.revision, {});
assert.equal(row.opt_out, true, 'a later record does not clear the refusal');
const detail = await db.rpc('baro_seller_detail', { p_id:first });
assert.equal(detail.activities.length, 5);
assert.equal(detail.activities.at(-1).recorded_by, '가상 물류팀장');
for (const data of [{ channel:'sms' }, { direction:'both' }, { content:' ' }, { occurred_on:'' }, { occurred_on:'2026-02-30' }, { occurred_on:'infinity' },
  { next_on:'infinity' }, { result:'가'.repeat(501) }, { opt_out:'maybe' }]) {
  await assert.rejects(activity(randomUUID(), first, row.revision, data), /ERP_INVALID_INPUT/, JSON.stringify(data));
}
for (const data of [{ name:' ' }, { kind:'x' }, { priority:'D' }, { evidence_urls:'https://example.com' }, { verified:'maybe' }, { verified_on:'2026-13-01' },
  { next_on:'infinity' }, { evidence_urls:Array(21).fill('https://example.com') }]) {
  await assert.rejects(add(randomUUID(), seller('값 오류', 'fake-invalid', data)), /ERP_INVALID_INPUT/, JSON.stringify(data));
}
const history = await db.query("select action,count(*)::int as n from public.erp_sales_history where entity_kind='baro_seller' and entity_id=$1 group by action", [first]);
assert.equal(history.find(entry => entry.action === 'activity').n, 5);
assert.ok(history.some(entry => entry.action === 'stage:quote'));

// Import: preview writes nothing, duplicates are skipped untouched, and any error or failure stores nothing.
const before = await total();
const untouched = await db.query('select * from private.baro_sellers order by id');
const batch = [seller('새 상점', 'fake-new'), seller('덮어쓰기 시도', 'FAKE-ONE/products/9', { memo:'덮어쓰면 안 됨' }),
  seller('새 상점 모바일', '', { store_url:'https://m.smartstore.naver.com/fake-new/' }), seller('이름만', ''), seller('이름 만', ''),
  seller('단계 있는 상점', 'fake-stage', { stage:'reply' })];
const expected = ['new', 'duplicate', 'duplicate', 'new', 'duplicate', 'new'];
const preview = await load(batch, false);
assert.deepEqual([preview.committed, preview.created, preview.duplicates, preview.errors], [false, 3, 3, 0]);
assert.deepEqual(preview.rows.map(entry => entry.status), expected);
assert.equal(await total(), before);
const broken = [...batch, seller('잘못된 주소', 'fake-x', { inquiry_url:'javascript:alert(1)' }), seller('', 'fake-y')];
const failing = await load(broken, false);
assert.deepEqual([failing.created, failing.errors], [3, 2]);
assert.deepEqual(failing.rows.slice(-2).map(entry => entry.error), ['ERP_BARO_URL_INVALID', 'ERP_INVALID_INPUT']);
await assert.rejects(load(broken, true), /ERP_BARO_IMPORT_INVALID/);
assert.equal(await total(), before);
// A failure after some rows were already inserted must undo them all.
await db.raw(`create function public.fail_last() returns trigger language plpgsql as $$ begin
  if new.after_data->>'name'='단계 있는 상점' then raise exception 'SYNTHETIC_FAILURE'; end if; return new; end $$;
  create trigger fail_last before insert on public.erp_sales_history for each row execute function public.fail_last();`);
await assert.rejects(load(batch, true), /SYNTHETIC_FAILURE/);
assert.equal(await total(), before);
await db.raw('drop trigger fail_last on public.erp_sales_history');
const saved = await load(batch, true, { actor:SHIPPING });
assert.deepEqual([saved.committed, saved.created, saved.duplicates], [true, 3, 3]);
assert.equal(await total(), before + 3);
const after = await db.query('select * from private.baro_sellers order by id');
assert.deepEqual(plain(after.filter(item => untouched.some(old => old.id === item.id))), plain(untouched), 'existing stores keep every value');
assert.equal(after.find(item => item.store_key === 'smartstore.naver.com/fake-stage').stage, 'reply');
const again = await load(batch, true);
assert.deepEqual([again.created, again.duplicates], [0, 6], 'a repeated import creates nothing');
for (const rows of [[], {}, Array(201).fill(batch[0])]) await assert.rejects(load(rows, false), /ERP_INVALID_INPUT/);
assert.equal((await load([null, 'text', 3], false)).errors, 3);
await db.close();

// Korean dates: at 15:30 UTC on Jan 1 it is already Jan 2 in Seoul.
for (const [clock, today, tomorrow] of [['2027-01-01T14:59:59Z', '2027-01-01', '2027-01-02'], ['2027-01-01T15:00:00Z', '2027-01-02', '2027-01-03']]) {
  const dated = await createBaroDatabase({ clock });
  const id = randomUUID();
  await dated.rpc('baro_seller_save', { p_id:id, p_revision:0, p_data:seller('날짜 상점', 'fake-date', { verified_on:today }) });
  assert.equal((await dated.rpc('baro_seller_list')).today, today);
  await assert.rejects(dated.rpc('baro_seller_save', { p_id:randomUUID(), p_revision:0, p_data:seller('내일', 'fake-tomorrow', { verified_on:tomorrow }) }), /ERP_INVALID_INPUT/);
  const record = on => dated.rpc('baro_seller_record_activity', { p_id:randomUUID(), p_seller_id:id, p_revision:1,
    p_data:{ occurred_on:on, channel:'phone', direction:'out', content:'가상' } });
  await assert.rejects(record(tomorrow), /ERP_INVALID_INPUT/);
  assert.equal((await record(today)).stage, 'contact');
  await dated.close();
}
console.log('baro seller isolated checks passed');
