import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { createCompensationDatabase, OPS, WORKER } from './helpers/erp-parent-compensation-db.mjs';
import { startParentServer } from './helpers/erp-parent-browser-server.mjs';

const db = await createCompensationDatabase();
const list = () => db.rpc('erp_sales_parent_mail_list');
const record = (rows, date, options) => db.rpc('erp_sales_parent_mail_record',{p_rows:rows,p_sent_on:date},options);
let browser, server;
try {
  await db.raw(`create table public.positions(id uuid primary key default gen_random_uuid(),name text);
    alter table public.profiles add column position_id uuid references public.positions(id);`);
  await db.rpc('erp_sales_parent_save',{p_id:randomUUID(),p_revision:0,p_data:{name:'가상기발송',info_source:'경남경총 회원사',memo:'[1차 등기우편 발송 완료]'}});
  await db.raw(`insert into private.erp_parent_leads(name,region,disposition_note,address,updated_by)
    select '가상회사'||i,case when i<=2 then '경남' else '서울' end,
      case when i<=249 then '[2차 등기 발송 예정]' else '' end,'가상로 '||i,'${OPS}' from generate_series(1,250) i;`);
  await db.raw(await readFile('supabase/migrations/20261228073000_erp_parent_registered_mail.sql','utf8'));
  const {items,today} = await list();
  assert.equal(items.length,249);
  const [a,b,c] = items;
  await assert.rejects(record([a],today,{actor:WORKER}),/FORBIDDEN/);
  await assert.rejects(record([a],'2999-12-31'),/INVALID/);
  await assert.rejects(record([],today),/INVALID/);
  await assert.rejects(record([a,a],today),/CHANGED/);
  await assert.rejects(record([a,{...b,id:randomUUID()}],today),/CHANGED/);
  assert.equal(await record([a,b],today),2);
  await assert.rejects(record([a,c],today),/CHANGED/);
  assert.equal((await list()).items.filter(x=>x.sent_on).length,2);
  console.log('DB OK');
  server = await startParentServer(db,{caps:['erp_sales.read','erp_sales.write','erp_sales.confirm','monthly_client_documents.manage'],
    scripts:['menu-authority','capability-ui-gates'].map(name => '<script src="/app/assets/'+name+'.js"></script>').join('')});
  browser = await chromium.launch({headless:true,executablePath:server.executablePath});
  const page = await browser.newPage({viewport:{width:1280,height:900}});
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>console.error('page error',e.message));
  await page.goto(server.base+'?view=crm.parent_pipeline&actor=ops');
  await page.locator('[data-view=leads]').click();
  const press = name=>page.getByRole('button',{name,exact:true}).click();
  await press('등기 발송 관리');
  await press('1차 등기 발송 완료 1곳');
  await page.getByText('가상기발송',{exact:true}).last().waitFor();
  await press('2차 등기 발송 예정 247곳');
  await page.getByLabel('등기 지역').selectOption('서울');
  const search=page.getByLabel('등기 검색');
  await search.pressSequentially('245');
  assert.equal(await page.locator('.mail-row').count(),1);
  await page.locator('.mail-row input').check();
  await search.fill('246');
  await page.locator('.mail-row input').check();
  await page.locator('[name=mail-date]').fill(today);
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.locator('dialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  await press('2곳 선택 확인');
  assert.equal(await page.locator('.mail-row').count(),2);
  await press('선택 수정');
  await press('2곳 선택 확인');
  await press('발송 완료 기록');
  await press('등기 목록 다시 보기');
  await press('2차 등기 발송 완료 4곳');
  assert.equal(await page.locator('.mail-row').count(),4);
  assert.equal((await list()).items.filter(x=>!x.sent_on).length,245);
  console.log('Browser OK');
} finally { await browser?.close(); server?.close(); await db.close(); }
