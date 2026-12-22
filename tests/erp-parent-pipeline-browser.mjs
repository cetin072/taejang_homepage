// Real Chromium against the app shell and isolated PGlite. Synthetic companies only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { createParentDatabase, OPS, LEAD } from './helpers/erp-parent-pipeline-db.mjs';

const db = await createParentDatabase();
const root = process.cwd();
const shots = path.resolve(process.env.PPL_SHOTS || 'admin-ui-qa-artifacts/erp-parent-pipeline');
await mkdir(shots, { recursive:true });

const ids = Array.from({ length:5 }, randomUUID);
const ago = days => new Date(Date.now() - days * 86400000).toISOString();
const today = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Seoul' });
const names = ['A사', 'B사', 'C사', 'D사', 'E사'];
for (const [i, id] of ids.entries()) await db.rpc('erp_sales_parent_save', { p_id:id, p_revision:0, p_data:{ name:names[i],
  ...(i === 3 ? { status:'hold', status_note:'가상 보류 사유' } : {}) } });
const act = (company, days, data) => db.rpc('erp_sales_parent_record_activity', { p_id:randomUUID(), p_prospect_id:company,
  p_data:{ channel:'visit', occurred_at:ago(days), salesperson:'영업자 가', note:'가상 면담', ...data } });
await act(ids[0], 2, { next_action:'검토 자료 회신 확인', next_action_on:today });
await act(ids[1], 20, { next_action:'담당자 재연락' });
await act(ids[4], 1, {});
const stage = async (id, key, state, note) => {
  const { prospect } = await db.rpc('erp_sales_parent_detail', { p_id:id });
  await db.rpc('erp_sales_parent_save_stage', { p_id:id, p_revision:prospect.revision, p_stage:key, p_state:state,
    p_on:today, p_note:note });
};
await stage(ids[0], 'contact', 'confirmed', '가상 면담');
await stage(ids[0], 'material', 'progress', '보냄, 회신 대기');
for (const key of ['contact','material','review','verbal','contract','payment','register']) await stage(ids[4], key, 'confirmed', '가상 증빙');

const index = await readFile('app/index.html', 'utf8');
// The shell nests sections, so take it up to its matching close tag.
const shellStart = index.indexOf('<section id="desktop-app-shell"');
let depth = 0, shellEnd = shellStart;
for (const tag of index.slice(shellStart).matchAll(/<[/]?section[^>]*>/g)) {
  depth += tag[0].startsWith('</') ? -1 : 1;
  if (!depth) { shellEnd = shellStart + tag.index + tag[0].length; break; }
}
const shell = index.slice(shellStart, shellEnd).replace(' hidden ', ' ');
const styles = [...index.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)]
  .map(m => m[1].startsWith('/') ? m[1] : path.posix.join('/app/', m[1]));
const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>격리 검수</title>
${styles.map(href => `<link rel="stylesheet" href="${href}">`).join('')}</head>
<body class="desktop-app-mode"><button id="logout-button" hidden></button><main class="staff-shell"><section id="general-worker-board" hidden></section>${shell}</main>
<script>
window.fixtureActor=new URLSearchParams(location.search).get('actor')||'ops';window.fixtureErrors=[];window.addEventListener('error',e=>fixtureErrors.push(e.message));
const ops=()=>fixtureActor==='ops';const role=()=>ops()?'operations_manager':'promotion_lead';const caps=['erp_sales.read','erp_sales.write'];
window.TaejangApp={getSession:()=>({user:{id:fixtureActor}}),hasCapabilityContract:()=>true,can:c=>ops()&&caps.includes(c),getRoute:role,getActualRoute:role,getActualRoles:()=>[role()],getEffectiveRoles:()=>[role()],getAccessContext:()=>({role_simulation:null}),getContext:()=>({display_name:'격리 검수 · 합성 사용자'}),
rpc:async(name,params={})=>{if(!name.startsWith('erp_sales_parent_'))return {};const fail=window.fixtureFailNext;if(name.includes('_save')||name.includes('_record'))window.fixtureFailNext=false;const r=await fetch('/fixture-rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,params,actor:fixtureActor,fail:fail&&!name.endsWith('_list')})});const d=await r.json();if(!r.ok)throw new Error(d.message);return d;}};
window.TaejangMenuAuthority={allowed:(k,f)=>f,beforeOpen:async(k,f)=>f,delegated:()=>false,hasDelegatedMenus:()=>false};
</script><script src="/app/assets/platform-navigation-registry.js"></script><script src="/app/assets/dashboard-shell.js"></script><script src="/app/assets/role-navigation-priority.js"></script>
<script>document.dispatchEvent(new CustomEvent('taejang-app-ready',{detail:{route:role(),label:'격리 검수'}}));</script></body></html>`;

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'POST' && url.pathname === '/fixture-rpc') {
      let body = ''; for await (const part of req) body += part;
      const input = JSON.parse(body);
      if (input.fail) { res.writeHead(503, { 'content-type':'application/json' }); res.end('{"message":"synthetic network failure"}'); return; }
      const data = await db.rpc(input.name, input.params, { actor:input.actor === 'ops' ? OPS : LEAD });
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(data)); return;
    }
    if (url.pathname === '/app/') { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(html); return; }
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!['app/assets','staff/assets','assets'].some(base => file.startsWith(path.join(root, base) + path.sep))) throw new Error('not found');
    res.setHeader('content-type', ({ '.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.png':'image/png', '.woff2':'font/woff2' })[path.extname(file)] || 'application/octet-stream');
    res.end(await readFile(file));
  } catch (error) { res.writeHead(400, { 'content-type':'application/json' }); res.end(JSON.stringify({ message:String(error.message) })); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/app/`;
const windowsChrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ executablePath:process.env.CHROME_PATH || (process.platform === 'win32' ? windowsChrome : undefined) });
try {
  const page = await browser.newPage({ viewport:{ width:1440, height:900 }, locale:'ko-KR', timezoneId:'Asia/Seoul' });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + '?view=crm.parent_pipeline');
  const rows = page.locator('.ppl-item');
  const order = () => rows.evaluateAll(list => list.map(n => n.getAttribute('aria-label')));
  await rows.first().waitFor();
  const noOverflow = async label => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no page overflow ' + label);
  assert.deepEqual(await order(), ['C사', 'B사', 'A사'], 'never contacted, then 20 days, then healthy');
  assert.match(await page.locator('[data-company="' + ids[1] + '"]').innerText(), /20일 접촉 없음/);
  assert.equal(await page.locator('[data-company="' + ids[0] + '"] .is-warn').count(), 0);
  await noOverflow(1440);
  assert.match(await page.locator('#app-nav').innerText(), /고객·영업관리/);
  await page.screenshot({ path:path.join(shots, 'list-1440.png'), fullPage:true });
  await page.getByRole('button', { name:/^완료 1/ }).click();
  assert.deepEqual(await order(), ['E사']);
  await page.getByRole('button', { name:/^보류·종료 1/ }).click();
  assert.deepEqual(await order(), ['D사']);
  assert.equal(await page.locator('.ppl-item .is-warn').count(), 0);
  await page.getByRole('button', { name:/^진행 중 3/ }).click();

  // Failed save keeps the input, and the retry stores exactly one record.
  await page.getByRole('button', { name:'C사 활동 기록' }).click();
  const dialog = page.locator('dialog.ppl-dialog');
  await dialog.getByLabel('영업자 이름').fill('영업자 나');
  await dialog.getByLabel('한 줄 메모').fill('가상 전화 메모');
  await dialog.getByLabel('다음 행동').fill('안내 자료 발송');
  await dialog.getByRole('button', { name:'1주 뒤' }).click();
  await page.screenshot({ path:path.join(shots, 'activity-form-1440.png') });
  await page.evaluate(() => { window.fixtureFailNext = true; });
  await dialog.getByRole('button', { name:'기록 저장' }).click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await dialog.getByLabel('한 줄 메모').inputValue(), '가상 전화 메모');
  assert.equal(await page.evaluate(() => window.TaejangParentPipeline.hasUnsavedChanges()), true);
  await dialog.getByRole('button', { name:'기록 저장' }).click();
  await dialog.waitFor({ state:'detached' });
  assert.equal(await page.evaluate(() => window.TaejangParentPipeline.hasUnsavedChanges()), false);
  await page.locator('[data-company="' + ids[2] + '"]').getByText('접촉 1회', { exact:false }).waitFor();

  await page.locator('[data-company="' + ids[2] + '"] [data-stage=payment]').click();
  await dialog.getByLabel('상태').selectOption('confirmed');
  await dialog.getByRole('button', { name:'저장', exact:true }).click();
  assert.equal(await dialog.count(), 1, 'evidence note is required');
  await dialog.getByLabel('근거 메모').fill('가상 입금 확인');
  await dialog.getByRole('button', { name:'저장', exact:true }).click();
  await dialog.waitFor({ state:'detached' });
  await page.locator('[data-company="' + ids[2] + '"] [data-stage=payment].is-confirmed').waitFor();

  await page.getByRole('button', { name:'회사 추가' }).click();
  await dialog.getByLabel('회사 이름').fill('F사');
  await dialog.getByRole('button', { name:'저장', exact:true }).click();
  await dialog.waitFor({ state:'detached' });
  assert.equal((await order())[0], 'F사');

  await page.getByRole('button', { name:'A사', exact:true }).click();
  await dialog.getByRole('heading', { name:'활동 기록 1건' }).waitFor();
  await dialog.getByRole('button', { name:'닫기' }).click();

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height:844 });
    await noOverflow(width);
    assert.ok(await page.locator('.ppl-item').first().evaluate(n => n.getBoundingClientRect().right <= innerWidth), 'card fits ' + width);
    assert.ok(await page.locator('.ppl-stage-name').first().isVisible());
    await page.screenshot({ path:path.join(shots, `list-${width}.png`), fullPage:true });
    await page.getByRole('button', { name:'A사 활동 기록' }).click();
    assert.ok(await dialog.evaluate(n => n.scrollWidth <= n.clientWidth), 'form fits ' + width);
    await page.screenshot({ path:path.join(shots, `activity-form-${width}.png`) });
    await dialog.getByRole('button', { name:'닫기' }).click();
  }

  const denied = await browser.newPage();
  await denied.goto(base + '?view=crm.parent_pipeline&actor=lead');
  await denied.getByText('이 화면에 접근할 권한이 없습니다.').waitFor();
  assert.equal(await denied.locator('[data-menu-key="crm.parent_pipeline"]:visible').count(), 0);
  assert.deepEqual(errors, []);
  console.log('parent pipeline browser checks passed; screenshots in ' + shots);
} finally { await browser.close(); server.close(); await db.close(); }
