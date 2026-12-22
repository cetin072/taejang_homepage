import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { applyParentCrm, createParentDatabase, OPS, LEAD } from './helpers/erp-parent-pipeline-db.mjs';

const db = await createParentDatabase();
const id = randomUUID(), other = randomUUID();
const draft = { template:'안내문', year:2026, people:null, share:12.34, fee:300 };
const doc = { id:randomUUID(), direction:'prepared', name:'가상 자료', version:'v1',
  date:'2024-02-29', url:'https://example.org/자료?a=1', notes:'가상 메모', draft };
const read = (p_id = id, options) => db.rpc('erp_sales_parent_materials', { p_id }, options);
const save = (p_revision, p_document = null, p_draft = draft, options, p_id = id) =>
  db.rpc('erp_sales_parent_save_materials', { p_id, p_revision, p_document, p_draft }, options);
const snapshot = () => db.query(`select
  (select jsonb_agg(p order by id) from private.erp_parent_prospects p) prospects,
  (select jsonb_agg(a order by id) from private.erp_parent_activities a) activities`);
const empty = { revision:0, draft:{}, documents:[] };
try {
  await applyParentCrm(db);
  for (const p_id of [id, other]) {
    await db.rpc('erp_sales_parent_save', { p_id, p_revision:0, p_data:{ name:p_id } });
  }
  await db.rpc('erp_sales_parent_record_activity', { p_id:randomUUID(), p_prospect_id:id,
    p_data:{ channel:'phone', salesperson:'A', counterpart:'X', note:'기존 활동', occurred_at:'2025-01-01T00:00:00Z' } });
  const before = await snapshot();
  await db.raw(readFileSync('supabase/migrations/20261222150038_erp_parent_materials.sql', 'utf8'));
  await assert.rejects(save(0, null, { ...draft, fee:188.02 }), /ERP_INVALID_INPUT/);
  await db.raw(readFileSync('supabase/migrations/20261222153024_erp_parent_materials_fee_precision.sql', 'utf8'));
  assert.deepEqual(await read(), empty);
  for (const [options, error] of [[{ actor:LEAD }, /ERP_FORBIDDEN/],
    [{ actor:null, role:'anon' }, /permission denied/]]) {
    await assert.rejects(read(id, options), error);
    await assert.rejects(save(0, doc, draft, options), error);
  }
  await assert.rejects(db.as(OPS,'authenticated','select * from private.erp_parent_materials'), /permission denied/);
  await assert.rejects(read(randomUUID()), /ERP_NOT_FOUND/);
  await assert.rejects(save(0, doc, draft, {}, randomUUID()), /ERP_NOT_FOUND/);
  await assert.rejects(save(1), /ERP_REVISION_CONFLICT/);
  assert.deepEqual(await db.query('select * from private.erp_parent_materials'), []);

  for (const patch of [{ year:'2026' }, { year:2026.1 }, { people:-1 }, { people:0.1 }, { share:100.1 },
    { share:0.001 }, { fee:'188.02' }, { fee:-0.01 }, { fee:188.021 }, { fee:10000000 },
    { template:'a'.repeat(121) }, { extra:1 }]) {
    await assert.rejects(save(0, null, { ...draft, ...patch }), /ERP_INVALID_INPUT/);
    await assert.rejects(save(0, { ...doc, draft:{ ...draft, ...patch } }), /ERP_INVALID_INPUT/);
  }
  for (const patch of [{ direction:'bad' }, { id:'' }, { name:' ' }, { name:'a'.repeat(201) },
    { version:'a'.repeat(61) }, { notes:'a'.repeat(2001) }, { date:'2025-02-29' }, { date:'today' },
    { draft:null }, { draft:undefined }, { url:'http://example.org' }, { url:'javascript:void(0)' },
    { url:'https://user@example.org' }, { url:'https://example.org/a b' }, { url:'https://' }]) {
    await assert.rejects(save(0, { ...doc, ...patch }), /ERP_INVALID_INPUT/);
  }
  assert.deepEqual(await read(), empty);
  const first = await db.rpc('erp_sales_parent_save_materials', { p_id:id, p_revision:0, p_draft:draft });
  assert.deepEqual(first, { revision:1, draft, documents:[] });
  await assert.rejects(save(0, doc), /ERP_REVISION_CONFLICT/);
  assert.deepEqual(await save(1, doc), { revision:2, draft, documents:[doc] });
  await assert.rejects(save(2, { ...doc, name:'변경' }), /ERP_REQUEST_REUSE/);
  const sent = { ...doc, id:randomUUID(), direction:'sent', url:undefined };
  delete sent.url;
  await save(2, sent);
  const received = { ...doc, id:randomUUID(), direction:'received', url:null, draft:{} };
  await save(3, received);
  const latest = await save(4, null, { ...draft, fee:null });
  assert.deepEqual(latest, { revision:5, draft:{ ...draft, fee:null }, documents:[received, sent, doc] });
  assert.deepEqual(await read(), latest);
  const proposal = { ...draft, fee:188.02 };
  const revised = { ...draft, fee:181.30 };
  const prepared = { ...doc, id:randomUUID(), draft:proposal };
  const updated = { ...sent, id:randomUUID(), draft:revised };
  await save(5, prepared, proposal);
  assert.deepEqual(await read(), { revision:6, draft:proposal, documents:[prepared, ...latest.documents] });
  await save(6, updated, revised);
  assert.deepEqual(await read(), { revision:7, draft:revised, documents:[updated, prepared, ...latest.documents] });
  await save(7, null, { ...draft, fee:0 });
  assert.deepEqual(await read(), { revision:8, draft:{ ...draft, fee:0 }, documents:[updated, prepared, ...latest.documents] });
  assert.deepEqual(await read(other), empty);
  assert.deepEqual(await snapshot(), before);
  const history = await db.query("select before_data, after_data from public.erp_sales_history where entity_kind='parent_materials'");
  assert.equal(history.length, 8);
  assert.doesNotMatch(JSON.stringify(history), /가상|example.org|안내문/);
  console.log('ok - 자료함 권한, 입력 검증, 충돌, 추가 전용 이력, 회사 분리, 기존 데이터 보존');
} finally {
  await db.close();
}
