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
 await db.exec('set role authenticated');await manage('block',uid);
 await db.exec('set role anon');assert.deepEqual(await gateway(read),{status:'blocked'});
 console.log('PASS inquiry, ERP draft, permissions, customer isolation, KST, reversals, quote details, revocation');
} catch(e){console.error(e.message,e.position,e.where);process.exitCode=1;} finally{await db.close();}
