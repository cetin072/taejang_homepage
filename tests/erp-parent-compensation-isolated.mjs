import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { createCompensationDatabase, LEAD, WORKER, EXTERNAL } from './helpers/erp-parent-compensation-db.mjs';

const db = await createCompensationDatabase();
const { agreement, settle, rpc, read, terms, company, sale, collect, today } = db;
const decide = (draft,action='approve') => agreement({action,previous_id:draft.id,reason:'가상 결정 근거'});
const approve = async data => decide(await agreement(data));
const lines = async c => (await read(c)).lines;
const only = async c => {
  const rows = await lines(c);
  assert.equal(rows.length,1);
  return rows[0];
};
const pay = (l,amount=l.available,direction='pay') => ({action:'approve',agreement_id:l.agreement_id,
  sale_id:l.sale_id,agent_id:l.agent_id,amount,direction,tax_category:'사업소득',evidence:'가상 지급 승인'});
const paid = amount => ({action:'paid',amount,on:today,evidence:'가상 이체 증빙'});
const blocked = promise => assert.rejects(promise,/ERP_/);
const month = n => new Date(Date.UTC(2026,n-1,1)).toISOString().slice(0,10);
async function legacySale(c) {
  await rpc('erp_sales_assign_agent',{p_party_id:c.party.id,p_agent_id:db.agents[0].id,p_relationship:'management',
    p_starts_on:month(1),p_reason:'가상 영업 배정'});
  const draft = await rpc('erp_sales_generate_month',{p_contract_id:c.contract.id,p_month:month(1)});
  const row = await rpc('erp_sales_save',{p_id:draft.id,p_revision:draft.revision,
    p_data:{...draft,commission:{kind:'rate',value:5,settlement_rule:'proportional'}}});
  return rpc('erp_sales_confirm',{p_id:row.id,p_revision:row.revision});
}

try {
  for (const name of ['erp_sales_phase2_ready','erp_sales_phase3_ready']) {
    assert.equal(await rpc(name),true);
    for (const actor of [LEAD,WORKER,EXTERNAL]) assert.equal(await rpc(name,{},{actor}),false);
    await assert.rejects(rpc(name,{},{actor:null,role:'anon'}),/permission denied/);
  }
  console.log('ok - 실제 ERP 지급·매입 준비 RPC와 역할별 접근');
  const c = await company('분할 수금');
  const data = terms(c);
  const id = randomUUID();
  const draft = await agreement(data,id);
  assert.deepEqual(await agreement(data,id),draft);
  await assert.rejects(agreement({...data,value:6},id),/ERP_REQUEST_REUSE/);
  assert.equal((await read(c)).agreements.find(a => a.id===id).legal_evidence,data.legal_evidence);
  const decision = {action:'approve',previous_id:id,reason:'가상 결정 근거'};
  const approved = await agreement(decision);
  assert.deepEqual(await agreement(decision,approved.id),approved);
  await assert.rejects(agreement({...decision,reason:'변조'},approved.id),/ERP_REQUEST_REUSE/);
  assert.equal(approved.status,'approved');
  assert.equal(approved.version,2);
  assert.deepEqual(await lines(c),[]); // 주식대금 증빙만으로 용역 매출을 만들지 않는다.
  const s = await legacySale(c);
  assert.equal(s.total_amount,1994300);
  assert.equal((await only(c)).available,0);
  await collect(s,997150,'2026-04-30');
  const first = await only(c);
  assert.deepEqual([first.supply_amount,first.total_amount-first.supply_amount,first.net_received,first.basis_amount,
    first.amount,first.available],[1813000,181300,997150,906500,45325,45325]);
  assert.equal(first.due_on,'2026-02-15');
  const request = pay(first);
  await blocked(settle({...request,amount:45326}));
  await blocked(settle({...request,evidence:''}));
  const pending = await settle(request);
  assert.deepEqual(await settle(request,pending.id),pending);
  await assert.rejects(settle({...request,amount:10},pending.id),/ERP_REQUEST_REUSE/);
  assert.equal((await rpc('erp_sales_get_payouts',{p_sale_id:s.id})).parent_compensation,true);
  assert.equal((await rpc('erp_sales_list_pending_payouts',{})).total,0);
  await blocked(settle(request));
  await blocked(decide(approved,'cancel'));
  assert.equal((await only(c)).pending,45325);
  const cancel = {action:'cancel',on:today,evidence:'가상 취소'};
  const cancelled = await settle(cancel,pending.id);
  assert.deepEqual(await settle(cancel,pending.id),cancelled);
  await assert.rejects(settle({...cancel,evidence:'변조'},pending.id),/ERP_PAYOUT_ALREADY_FINISHED/);
  assert.equal((await only(c)).available,45325);
  const p = await settle(request);
  await blocked(settle(paid(45324),p.id));
  await blocked(rpc('erp_sales_finish_payout',{p_sale_id:s.id,p_payout_id:p.id,p_outcome:'paid',p_on:today,p_evidence:'구 경로'}));
  const done = await settle(paid(45325),p.id);
  await blocked(settle(request));
  await collect(s,997150,'2026-05-15');
  const second = await only(c);
  assert.deepEqual([second.amount,second.paid,second.available],[90650,45325,45325]);
  await assert.rejects(rpc('erp_sales_approve_payout',{p_sale_id:s.id,p_request_id:randomUUID(),p_kind:'commission',
    p_amount:90650,p_basis_amount:90650,p_evidence:'구 경로'}),/ERP_PARENT_MANAGED_COMMISSION/);
  const p2 = await settle(pay(second));
  await settle(paid(45325),p2.id);
  assert.equal((await only(c)).available,0);
  assert.equal((await read(c)).payouts.filter(x => x.outcome==='paid').length,2);
  console.log('ok - 주식대금 제외, VAT, 지연·분할 수금, 복수 역할, 취소·재전송·이중 지급 및 기존 RPC 차단');

  for (const actor of [LEAD,WORKER,EXTERNAL,null]) {
    const options = {actor,role:actor?'authenticated':'anon'};
    for (const [name,params] of [
      ['compensation',{p_prospect_id:c.id}],['compensation',{}],
      ['agreement',{p_id:randomUUID(),p_data:data}],['settle',{p_id:randomUUID(),p_data:request}],
      ['detail',{p_id:c.id}],
    ]) await assert.rejects(rpc('erp_sales_parent_'+name,params,options),/ERP_FORBIDDEN|permission denied/);
    for (const table of ['private.erp_parent_agreements','public.erp_sales_payouts']) {
      const rows = await db.as(actor,options.role,'select * from '+table).catch(error => {
        assert.match(error.message,/permission denied/);
        return [];
      });
      assert.deepEqual(rows,[]);
    }
  }
  console.log('ok - 팀장·직원·외부·익명 금액 및 증빙 접근 차단');

  await test('용역 감액 승인, 초과수금 범위 내 실제 환불과 과지급 환수',async () => {
    const adjustment = await db.adjust(s,997150,997150);
    assert.equal((await only(c)).overpaid,45325);
    await blocked(db.refund(s,adjustment,997151));
    await assert.rejects(db.refund(s,adjustment,997150,randomUUID(),{actor:WORKER}),/ERP_FORBIDDEN/);
    const refundId = randomUUID();
    await db.refund(s,adjustment,997150,refundId);
    await db.refund(s,adjustment,997150,refundId);
    await blocked(db.refund(s,adjustment,1));
    const receipts = await rpc('erp_sales_get_receipts',{p_sale_id:s.id});
    assert.deepEqual([receipts.refunded,receipts.net_received,receipts.overpaid],[997150,997150,0]);
    const reduced = await only(c);
    assert.deepEqual([reduced.net_received,reduced.amount,reduced.overpaid],[997150,45325,45325]);
    const recovery = await settle(pay(reduced,reduced.overpaid,'recover'));
    await settle(paid(reduced.overpaid),recovery.id);
    assert.equal((await only(c)).overpaid,0);
  });

  for (const change of ['매출 증액','입금 취소']) {
    await test('환불 직전 초과입금 한도 재검증 - '+change,async () => {
      const target = await company('환불 '+change);
      await approve(terms(target));
      const service = await sale(target);
      await collect(service,1494300);
      const receipt = randomUUID();
      await rpc('erp_sales_record_receipt',{p_sale_id:service.id,p_request_id:receipt,p_recorded_on:today,p_amount:500000});
      await assert.rejects(db.adjust(service,997150,997151),/ERP_ADJUSTMENT_REFUND_LIMIT/);
      const approval = await db.adjust(service,997150,997150);
      if (change==='매출 증액') await db.adjust(service,1497150);
      else await rpc('erp_sales_record_receipt',{p_sale_id:service.id,p_request_id:randomUUID(),
        p_recorded_on:today,p_reverses_id:receipt,p_note:'가상 입금 취소'});
      const position = () => rpc('erp_sales_get_receipts',{p_sale_id:service.id});
      assert.equal((await position()).overpaid,497150);
      await assert.rejects(db.refund(service,approval,497151),/ERP_ADJUSTMENT_REFUND_LIMIT/);
      assert.equal((await position()).refunded,0);
      await db.refund(service,approval,497150);
      assert.equal((await position()).overpaid,0);
      await assert.rejects(db.refund(service,approval,1),/ERP_ADJUSTMENT_REFUND_LIMIT/);
      assert.equal((await position()).refunded,497150);
    });
  }

  for (const n of [3,6,12]) {
    const target = await company(n+'개월');
    await approve({...terms(target),end_month:month(n),settlement_day:31});
    for (const m of [1,n,n+1]) await sale(target,month(m));
    const rows = await lines(target);
    assert.deepEqual(rows.map(l=>l.sales_month).sort(),[month(1),month(n)]);
    assert.equal(rows.find(l=>l.sales_month===month(1)).due_on,'2026-02-28');
  }
  const multi = await company('배분 한도');
  const base = terms(multi);
  const [a] = base.participants;
  const b = {...a,agent_id:db.agents[1].id,roles:['support']};
  await blocked(approve({...base,participants:[{...a,share:60},{...a,share:40}]}));
  await blocked(approve({...base,participants:[a,b]}));
  await approve({...base,cap:100000,participants:[{...a,share:60},{...b,share:40}]});
  await blocked(approve({...base,group_type:'internal'}));
  for (const m of [1,2,3]) await collect(await sale(multi,month(m)),1994300,'2026-04-30');
  const allocations = await lines(multi);
  const sum = rows => rows.reduce((total,l)=>total+l.amount,0);
  assert.equal(sum(allocations),100000);
  assert.equal(sum(allocations.filter(l=>l.agent_id===a.agent_id)),60000);
  assert.equal(sum(allocations.filter(l=>l.sales_month===month(1))),90650);
  console.log('ok - 3·6·12개월 경계, 월말 보정, 2인 배분, 누적 상한, 중복 신규 차단');

  const noStages = await company('증빙 미완료',{stages:false});
  await blocked(approve(terms(noStages)));
  const review = await company('검토 조건');
  const reviewData = terms(review);
  for (const patch of [{legal_evidence:''},{tax_evidence:''},{service_start_on:null},{contract_id:null},
    {participants:[{...a,restricted:true}]},{participants:[{...a,restricted:undefined}]}]) {
    await blocked(approve({...reviewData,...patch}));
  }
  const active = await approve(reviewData);
  assert.equal((await decide(active,'cancel')).status,'cancelled');
  await sale(review);
  assert.deepEqual(await lines(review),[]);
  for (const purpose of ['expansion','renewal']) {
    const existing = await company('기존사 '+purpose,{existing:true});
    const old = terms(existing);
    await blocked(approve(old));
    await blocked(approve({...old,purpose}));
    const participant = {...a,roles:[purpose==='renewal'?'renewal':'sales']};
    await blocked(approve({...old,purpose,participants:[{...participant,contribution:''}]}));
    if (purpose==='expansion') await sale({contract:existing.prior},'2025-12-01');
    await approve({...old,purpose,participants:[participant],method:'fixed',value:50000});
    const service = await sale(existing);
    await collect(service,997150);
    assert.equal((await only(existing)).available,0);
    await collect(service,997150);
    assert.equal((await only(existing)).available,50000);
  }
  console.log('ok - 증빙·법무·세무·제한대상, 약정 취소, 기존사 소급 금지, 증원·갱신 정액');
  const lump = await company('일괄 내부 성과급');
  const initial = {...terms(lump),group_type:'internal',cycle:'lump',end_month:month(3),
    renewal_check_on:'2026-03-20',participants:[{...a,roles:['management']}]};
  const initialVersion = await approve(initial);
  const revision = await agreement({...initial,value:2.5,previous_id:initialVersion.id});
  for (const n of [1,2]) await collect(await sale(lump,month(n)),1994300,'2026-04-30');
  assert.equal(sum(await lines(lump)),0);
  const last = await sale(lump,month(3));
  await collect(last,997150,'2026-04-30');
  assert.equal(sum(await lines(lump)),0);
  await collect(last,997150,'2026-05-30');
  assert.equal(sum(await lines(lump)),271950);
  assert.equal(sum(await lines(lump)),271950);
  const revised = await decide(revision);
  assert.equal(revised.version,4);
  const state = await read(lump);
  assert.equal(state.agreements.length,4);
  assert.equal(state.agreements.find(x=>x.id===revised.id).renewal_check_on,'2026-03-20');
  assert.equal(sum(state.lines),135975);
  assert.equal(state.lines.find(x=>x.sale_id===last.id).available,135975);
  const lateRevision = await agreement({...initial,value:8,previous_id:revised.id});
  await assert.rejects(decide(lateRevision),/ERP_PARENT_CUSTOMER_INELIGIBLE/);
  assert.equal(sum(await lines(lump)),135975);
  console.log('ok - 내부 일괄 정산, 변경 승인 전 기존 약정 유지, 변경 이력 보존');

  assert.deepEqual(await agreement(data,id),draft);
  assert.deepEqual(await settle(paid(45325),p.id),done);
  await assert.rejects(settle(paid(45324),p.id),/ERP_PAYOUT_ALREADY_FINISHED/);
  assert.equal((await read(c)).payouts.filter(x=>x.direction==='pay').length,3);
  for (const [key,actions] of [[id,['parent_draft']],[approved.id,['parent_approve']],
    [pending.id,['parent_payout_approve','parent_payout_cancel']],[p.id,['parent_payout_approve','parent_payout_paid']]]) {
    const history = await db.query('select action from public.erp_sales_history where entity_id=$1 order by id',[key]);
    const audit = await db.query('select action from public.audit_logs where target_id=$1 order by id',[key]);
    assert.deepEqual(history.map(x=>x.action),actions);
    assert.deepEqual(audit.map(x=>x.action),actions.map(x=>'erp_sales.'+x));
  }
  console.log('ok - 동일 ID 재전송, 변조 거부, 지급·이력·감사 중복 없음');

  for (const purpose of ['renewal','expansion','new']) {
    await test(purpose+' 수금 후 약정 신설·초안 보완으로 소급 불가',async () => {
      const target = await company('사후 약정 '+purpose,{existing:purpose!=='new'});
      const data = terms(target);
      data.purpose = purpose;
      if (target.prior) {
        data.participants[0].roles = [purpose==='renewal'?'renewal':'management'];
        await collect(await sale({contract:target.prior},'2025-12-01'),1994300);
      }
      const placeholder = await agreement({...data,contract_id:null,legal_evidence:'',value:1});
      await collect(await sale(target),purpose==='renewal'?1994300:997150);
      await assert.rejects(approve(data),/ERP_PARENT_CUSTOMER_INELIGIBLE/);
      await assert.rejects(approve({...data,previous_id:placeholder.id}),/ERP_PARENT_CUSTOMER_INELIGIBLE/);
      assert.deepEqual(await lines(target),[]);
      assert.deepEqual((await read(target)).payouts,[]);
      if (target.prior) {
        const future = await agreement({...data,start_month:month(2),end_month:month(2)});
        await collect(await sale(target,month(2)),1994300);
        await decide(future);
        const line = await only(target);
        assert.equal(line.available,90650);
        const pending = await settle(pay(line));
        await settle(paid(90650),pending.id);
        assert.equal((await only(target)).paid,90650);
      }
    });
  }

  await test('최종 초안 이전 수금은 신규 약정 대상에서 제외',async () => {
    const late = await company('사후 신규 약정');
    await collect(await sale(late),997150);
    await assert.rejects(approve(terms(late)),/ERP_PARENT_(CUSTOMER|NEW)_INELIGIBLE/);
    assert.deepEqual(await lines(late),[]);
    // Eligibility compares ledger creation time to the submitted draft, not the backdated receipt date.
    const early = await company('수금 전 초안');
    const before = await agreement(terms(early));
    await collect(await sale(early),997150);
    await decide(before);
    assert.equal((await only(early)).available,45325);
  });

  for (const key of ['과거 계약','기존 등록']) {
    await test('지급 직전 재검증 - '+key,async () => {
      const target = await company('사후 '+key);
      await approve(terms(target));
      await collect(await sale(target),1994300);
      const reservation = await settle(pay(await only(target)));
      if (key==='과거 계약') await target.addPriorContract();
      else await db.query("update public.erp_sales_parties set document_company_id='samhyeon' where id=$1",[target.party.id]);
      assert.ok((await only(target)).blocked);
      await blocked(settle(paid(90650),reservation.id));
      await settle(cancel,reservation.id);
      assert.equal((await only(target)).available,0);
    });
  }

  await test('기여 증빙, 과거 거래, 동일 계약 중복 산출 차단',async () => {
    const target = await company('신규 중복');
    const fresh = terms(target);
    await blocked(approve({...fresh,participants:[{...a,share:60},{...b,share:40,contribution:' '}]}));
    await approve(fresh);
    const other = {...fresh,group_type:'internal',participants:[b]};
    for (const purpose of ['renewal','expansion']) {
      await assert.rejects(approve({...other,purpose}),/ERP_PARENT_CUSTOMER_INELIGIBLE/);
    }
    const prior = await target.addPriorContract();
    await assert.rejects(approve({...other,purpose:'expansion'}),/ERP_PARENT_CUSTOMER_INELIGIBLE/);
    await sale({contract:prior},'2025-12-01');
    for (const purpose of ['renewal','expansion']) {
      await assert.rejects(approve({...other,purpose}),/ERP_PARENT_DUPLICATE_POOL/);
    }
  });

  await test('1월 지연수금으로 2월 승인액이 한도를 넘으면 취소 전까지 약정 전체 승인 차단',async () => {
    const target = await company('지연 수금 한도');
    await approve({...terms(target),cap:90650});
    const jan = await sale(target,month(1));
    const feb = await sale(target,month(2));
    await collect(feb,1994300,'2026-03-10');
    const reservation = await settle(pay((await lines(target)).find(l=>l.sale_id===feb.id)));
    await collect(jan,1994300,'2026-04-10');
    const rows = await lines(target);
    assert.equal(rows.reduce((total,l)=>total+l.pending,0),90650);
    assert.ok(rows.every(l=>l.available===0 && l.blocked));
    await blocked(settle(pay(rows.find(l=>l.sale_id===jan.id),90650)));
    await blocked(settle(paid(90650),reservation.id));
    await settle(cancel,reservation.id);
    const replacement = await settle(pay((await lines(target)).find(l=>l.sale_id===jan.id)));
    await settle(paid(90650),replacement.id);
    assert.equal((await lines(target)).reduce((total,l)=>total+l.paid+l.available+l.pending,0),90650);
  });

  await test('한도 적용액이 같아도 감액으로 산정 근거가 달라지면 재승인 필수',async () => {
    const target = await company('동액 감액');
    await approve({...terms(target),cap:10000});
    const service = await sale(target);
    await collect(service,1994300);
    const original = await only(target);
    const reservation = await settle(pay(original));
    await db.adjust(service,997150);
    const changed = await only(target);
    assert.equal(original.amount,10000);
    assert.equal(changed.amount,10000);
    assert.deepEqual([original.basis_amount,changed.basis_amount],[1813000,906500]);
    await blocked(settle(paid(10000),reservation.id));
    await settle(cancel,reservation.id);
    const replacement = await settle(pay(await only(target)));
    await settle(paid(10000),replacement.id);
    assert.equal((await only(target)).paid,10000);
  });
} finally {
  await db.close();
}
