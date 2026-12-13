// Run with @electric-sql/pglite installed locally. No hosted connections.
import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {randomUUID,createHash} from 'node:crypto';
import {fromInquiry} from '../app/assets/logistics-site.mjs';
const C=createRequire(import.meta.url)('../app/assets/logistics-core.js');
const db=new PGlite();
const staff=randomUUID(),a=randomUUID(),b=randomUUID(),ref=randomUUID();
const secret=randomUUID()+randomUUID(),hash=s=>createHash('sha256').update(s).digest('hex');
const uid=randomUUID();
const sql=async(s,args=[])=> (await db.query(s,args)).rows[0]?.value;
const request={mode:'export',qty:2,box:'basic',ship:0,repack:true,height:true,label:true};
const submit={action:'submit',id:ref,request};
const gateway=(p,token=secret)=>sql('select public.logistics_site_gateway($1,$2,$3) as value',[token,hash('fixture'),JSON.stringify(p)]);
const manage=(action,item=null,proof=null)=>sql('select public.logistics_site_staff($1,$2,$3) as value',[action,item,proof]);
try{
 await db.exec(`create role anon; create role authenticated; create schema auth;
 create table public.profiles(id uuid primary key,display_name text);
 insert into public.profiles values('${staff}','test');
 create table public.role_simulation_modes(profile_id uuid,expires_at timestamptz);
 create function auth.uid() returns uuid language sql as $$select '${staff}'::uuid$$;
 create function public.current_profile_is_active() returns boolean language sql as $$select true$$;
 create function public.private_actual_role_codes() returns text[] language sql as $$select array['operations_manager']$$;
 create function public.private_effective_role_codes() returns text[] language sql as $$select array['operations_manager']$$;`);
 for(const name of ['20261114120219_logistics_workspace','20261213000100_logistics_site'])
  await db.exec(readFileSync('supabase/migrations/'+name+'.sql','utf8'));
 await db.exec(`insert into logistics_web.config values(true,false,decode('${hash(secret)}','hex'),'https://fixture.test');
 insert into logistics_private.customers(id,name,created_by,updated_by) values ('${a}','A','${staff}','${staff}'),('${b}','B','${staff}','${staff}');
 insert into logistics_private.entries(id,customer_id,type,source,amount,memo,created_by,created_at) values
 (gen_random_uuid(),'${a}','deposit','deposit',50000,'internal','${staff}','2026-11-30 14:59Z'),
 (gen_random_uuid(),'${b}','deposit','deposit',90000,'other','${staff}','2026-12-02'),
 ('${ref}','${a}','debit','manual',1000,'internal','${staff}','2026-12-01');
 insert into logistics_private.entries values(gen_random_uuid(),'${a}','deposit','reversal',1000,'internal',null,'${ref}','${staff}','2026-12-02');
 `);
 await db.exec(readFileSync('supabase/migrations/20261213000200_logistics_minimum_deposit.sql','utf8'));
 await db.exec(readFileSync('supabase/migrations/20261213000300_logistics_topups.sql','utf8'));
 await db.exec(readFileSync('supabase/migrations/20261214000100_logistics_approve_new.sql','utf8'));
 const deposit=amount=>db.query("insert into logistics_private.entries(id,customer_id,type,source,amount,memo,created_by) values(gen_random_uuid(),$1,'deposit','deposit',$2,'test',$3)",[b,amount,staff]);
 await assert.rejects(deposit(99999),/logistics_minimum_deposit/);
 await deposit(100000);
 await db.exec('set role anon');
 await assert.rejects(manage('list'));
 await assert.rejects(gateway(submit,'wrong'));
 await assert.rejects(db.query('select * from logistics_web.access'));
 assert.equal(await gateway({...submit,request:{...request,price:1}}),null);
 assert.equal((await gateway(submit)).id,ref);
 assert.equal((await gateway(submit)).id,ref);
 await db.exec('set role authenticated');
 const list=await manage('list');assert.equal(list.length,1);
 const draft=fromInquiry(C,C.DEFAULTS,list[0].request);
 assert.equal(C.calculate(draft).total,10800);
 assert.equal(draft.customerId,'');
 await manage('close',ref);assert.deepEqual(await manage('list'),[]);
 await db.exec('reset role;update logistics_web.config set statement_enabled=true');
 const q=randomUUID();
 await db.query('insert into logistics_private.quotes(id,number,customer_id,snapshot,total,created_by) values($1,$2,$3,$4,10800,$5)',[q,'Q1',a,JSON.stringify({...draft,lines:C.calculate(draft).lines,customerName:'A'}),staff]);
 await db.exec(`insert into logistics_private.entries values(gen_random_uuid(),'${a}','debit','quote',10800,'internal','${q}',null,'${staff}','2026-12-03');set role anon`);
 const read={action:'statement',issuer:'https://fixture.test',uid,email:'a@example.test',company:'A',month:'2026-12',customerId:b};
 assert.deepEqual(await gateway(read),{status:'pending'});
 await db.exec('set role authenticated');
 assert.equal((await manage('members')).length,1);
 await manage('approve',uid,a);
 await assert.rejects(manage('approve',uid,b));
 await db.exec('set role anon');
 assert.deepEqual(await gateway({...read,uid:randomUUID()}),{status:'pending'});
 assert.deepEqual(await gateway({...read,email:'b@example.test'}),{status:'blocked'});
 const home=await gateway({...read,month:'latest'});
 assert.equal(home.balance,39200);assert.deepEqual(home.entries,[]);
 assert.deepEqual(home.quotes.map(q=>q.number),['Q1']);
 const result=await gateway(read);
 assert.equal(result.quotes[0].state,'charged');assert.equal(result.quotes[0].total,10800);
 assert.equal(result.balance,39200);assert.equal(result.used,10800);assert.equal(result.entries.length,3);
 assert.equal(result.entries[0].number,'Q1');assert.ok(result.entries[0].lines.length);
 assert.doesNotMatch(JSON.stringify(result),/internal|other|90000/);
 const web=(cmd,params={})=>gateway({...read,month:'topup',operation:{cmd,...params}});
 assert.equal((await web('list')).enabled,false);
 await db.exec('set role authenticated');
 const bank=process.env.LOGISTICS_TEST_BANK?JSON.parse(process.env.LOGISTICS_TEST_BANK):{bank:'Test',holder:'Example',account:'12345678'};
 const checkBank=(actual,expected)=>assert.ok(actual?.bank===expected.bank&&actual?.holder===expected.holder&&actual?.account===expected.account,'bank details mismatch');
 await assert.rejects(manage('topup.bank',null,JSON.stringify({...bank,holder:''})),/INVALID/);
 await manage('topup.bank',null,JSON.stringify(bank));
 checkBank((await manage('topups')).bank,bank);
 await db.exec('set role anon');
 assert.deepEqual((await web('list')).requests,[]);
 await assert.rejects(db.query('select * from logistics_web.bank'),/permission denied/);
 await assert.rejects(manage('topup.bank',null,JSON.stringify(bank)));
 const create=amount=>web('create',{amount,payer:'A',id:randomUUID(),bonus:900000});
 assert.equal(await create(110000),null);
 const other=randomUUID();
 const otherAccount={...read,uid:other,email:'other@example.test',month:'topup'};
 assert.deepEqual(await gateway({...otherAccount,operation:{cmd:'list'}}),{status:'pending'});
 await db.exec('set role authenticated');await manage('approve',other,b);await db.exec('set role anon');
 const cancel=(await create(100000)).requests[0];
 checkBank(cancel.bank,bank);
 await db.exec('set role authenticated');
 await manage('topup.bank',null,JSON.stringify({bank:'Changed',holder:'Example',account:'98765432'}));
 await db.exec('set role anon');
 checkBank((await web('list')).requests[0].bank,bank);
 for(const cmd of ['list','report','cancel']){
  const attempt=await gateway({...otherAccount,operation:{cmd,id:cancel.id,customerId:a}});
  assert.deepEqual(attempt.requests,[]);
 }
 assert.equal((await web('list')).requests[0].status,'waiting');
 assert.equal((await web('cancel',{id:cancel.id})).requests[0].status,'cancelled');
 await db.exec('set role authenticated');
 await manage('topup.bank',null,JSON.stringify(bank));
 await assert.rejects(manage('topup.approve',cancel.id,'100000'),/STALE/);
 await db.exec('set role anon');
 let balance=39200;
 for(const [amount,bonus] of [[100000,1000],[200000,3000],[500000,10000]]){
  const req=(await create(amount)).requests[0];
  checkBank(req.bank,bank);
  assert.equal(req.bonus,bonus);
  assert.equal((await create(amount)).requests[0].id,req.id);
  assert.equal((await web('report',{id:req.id})).balance,balance);
  assert.equal((await web('cancel',{id:req.id})).requests[0].status,'reported');
  await assert.rejects(manage('topup.approve',req.id,String(amount)));
  await db.exec('set role authenticated');
  assert.equal((await manage('topups')).rows[0].id,req.id);
  await assert.rejects(manage('topup.approve',req.id,'1'),/AMOUNT_MISMATCH/);
  await assert.rejects(sql("select public.mutate_logistics_workspace($1,'wallet.deposit',$2) as value",[randomUUID(),JSON.stringify({customerId:a,amount,memo:'dup'})]),/TOPUP_PENDING/);
  await manage('topup.approve',req.id,String(amount));
  await manage('topup.approve',req.id,String(amount));
  await db.exec('set role anon');
  balance+=amount+bonus;
  assert.equal((await web('list')).requests[0].bank,null);
  assert.equal((await web('list')).balance,balance);
  assert.equal((await gateway(read)).balance,balance);
 }
 const latest=(await web('list')).requests[0];
 const month=(new Date(Date.parse(latest.created)+9*3600000)).toISOString().slice(0,7);
 const credited=await gateway({...read,month});
 assert.ok(credited.entries.some(e=>e.delta===510000&&e.bonus===10000));
 await db.exec('set role authenticated');
 await sql("select public.mutate_logistics_workspace($1,'wallet.reverse',$2) as value",[randomUUID(),JSON.stringify({entryId:latest.id,reason:'test'})]);
 await db.exec('set role anon');
 const corrected=await web('list');
 assert.equal(corrected.balance,balance-510000);assert.equal(corrected.requests[0].status,'reversed');
 await db.exec('set role authenticated');await manage('block',uid);
 await db.exec('set role anon');assert.deepEqual(await gateway(read),{status:'blocked'});
 assert.deepEqual(await web('list'),{status:'blocked'});

 const fresh={...read,uid:randomUUID(),email:'new@example.test',company:'Shop',month:'latest'};
 assert.deepEqual(await gateway(fresh),{status:'pending'});
 await assert.rejects(manage('approve_new',fresh.uid,'Shop'),/permission denied/);
 await db.exec(`reset role; insert into public.role_simulation_modes values ('${staff}',now()+interval '1 hour');set role authenticated`);
 await assert.rejects(manage('approve_new',fresh.uid,'Shop'),/LOGISTICS_FORBIDDEN/);
 await db.exec('reset role;delete from public.role_simulation_modes;set role authenticated');
 await assert.rejects(manage('approve_new',uid,'Blocked'),/STALE/);
 await assert.rejects(manage('approve_new',fresh.uid,' a '),/LOGISTICS_DUPLICATE_CUSTOMER/);
 for(const invalid of [null,'   ','x'.repeat(61)])
  await assert.rejects(manage('approve_new',fresh.uid,invalid),/LOGISTICS_INVALID/);
 // Force the decision write to fail after customer.save and verify full rollback.
 await db.exec(`reset role;alter table logistics_web.decisions add constraint reject_new
  check (uid <> '${fresh.uid}');set role authenticated`);
 await assert.rejects(manage('approve_new',fresh.uid,'Shop'),/reject_new/);
 await db.exec('reset role;alter table logistics_web.decisions drop constraint reject_new');
 assert.equal(await sql('select count(*)::int as value from logistics_private.customers'),2);
 assert.equal(await sql("select count(*)::int as value from logistics_private.audit where action='customer.save'"),0);
 await db.exec('set role anon');
 assert.deepEqual(await gateway(fresh),{status:'pending'});
 await db.exec('set role authenticated');
 const created=await manage('approve_new',fresh.uid,' Shop ');
 assert.equal(created.ok,true);assert.equal(created.customer.name,'Shop');
 await assert.rejects(manage('approve_new',fresh.uid,'Second'),/STALE/);
 await assert.rejects(manage('approve',fresh.uid,a),/STALE/);
 await db.exec('reset role');
 assert.equal(await sql('select count(*)::int as value from logistics_private.customers'),3);
 assert.equal(await sql(`select count(*)::int as value from logistics_web.decisions d
  join logistics_private.audit a on a.request_id=d.customer_id and a.actor_id=d.actor
  where d.uid=$1 and d.customer_id=$2 and d.action='approve' and d.actor=$3 and a.action='customer.save'`,
  [fresh.uid,created.customer.id,staff]),1);
 await db.exec('set role anon');
 const empty=await gateway(fresh);
 assert.equal(empty.status,'approved');assert.equal(empty.balance,0);
 assert.deepEqual(empty.quotes,[]);assert.deepEqual(empty.entries,[]);
 console.log('PASS atomic new customer approval, staff access, rollback, duplicates, audit, zero balance');
 console.log('PASS bank: controlled setup, snapshot, pending-only disclosure, redaction');
 console.log('PASS topups: tenant isolation, cancellation, three bonuses, reuse, reversal');
 console.log('PASS inquiry, ERP draft, permissions, customer isolation, KST, reversals, quote details, revocation');
} catch(e){console.error(e.message,e.position,e.where);process.exitCode=1;} finally{await db.close();}
