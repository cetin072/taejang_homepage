// App shell fixture backed by isolated PGlite. Synthetic users and companies only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { OPS, LEAD } from './erp-parent-pipeline-db.mjs';

const root = process.cwd();
export async function startParentServer(db, { caps = ['erp_sales.read', 'erp_sales.write'], scripts = '', stubs = {},
  people = { ops:[OPS, 'operations_manager'], lead:[LEAD, 'promotion_lead'] }, sellers = false } = {}) {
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
const ops=()=>fixtureActor==='ops';const role=()=>(${JSON.stringify(Object.fromEntries(Object.entries(people).map(([key, [, code]]) => [key, code])))})[fixtureActor];let sellers=false;const caps=${JSON.stringify(caps)};
window.TaejangApp={getSession:()=>({user:{id:fixtureActor}}),hasCapabilityContract:()=>true,can:c=>ops()&&caps.includes(c),getRoute:role,getActualRoute:role,getActualRoles:()=>[role()],getEffectiveRoles:()=>[role()],getAccessContext:()=>({role_simulation:null}),getContext:()=>({display_name:'격리 검수 · 합성 사용자',can_manage_sellers:sellers}),
rpc:async(name,params={})=>{if(!/^(baro_seller_|erp_sales_(parent_|bootstrap|service_month|save_master)|monthly_)|^get_my_menu_authority$/.test(name))return {};const fail=window.fixtureFailNext;if(/_save|_record|_register|_import/.test(name))window.fixtureFailNext=false;const r=await fetch('/fixture-rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,params,actor:fixtureActor,fail:fail&&!name.endsWith('_list')})});const d=await r.json();if(!r.ok)throw new Error(d.message);return d;}};
window.TaejangMenuAuthority={allowed:(k,f)=>f,beforeOpen:async(k,f)=>f,delegated:()=>false,hasDelegatedMenus:()=>false};
</script><script src="/app/assets/platform-navigation-registry.js"></script><script src="/app/assets/dashboard-shell.js"></script><script src="/app/assets/role-navigation-priority.js"></script>${scripts}
<script>(async()=>{${sellers ? "sellers=(await TaejangApp.rpc('baro_seller_access').catch(()=>false))===true;" : ''}document.dispatchEvent(new CustomEvent('taejang-app-ready',{detail:{route:role(),label:'격리 검수'}}));})();</script></body></html>`;

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'POST' && url.pathname === '/fixture-rpc') {
        const parts = []; for await (const part of req) parts.push(part);
        const body = Buffer.concat(parts).toString('utf8');
        const input = JSON.parse(body);
        if (input.fail) { res.writeHead(503, { 'content-type':'application/json' }); res.end('{"message":"synthetic network failure"}'); return; }
        const actor = people[input.actor][0];
        const data = stubs[input.name] ?? (input.name === 'get_my_menu_authority'
          ? (await db.as(actor, 'authenticated', 'select public.get_my_menu_authority() as result'))[0].result
          : await db.rpc(input.name, input.params, { actor }));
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
  const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
  const noOverflow = async (page, label) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no page overflow ' + label);
  return { base:`http://127.0.0.1:${server.address().port}/app/`, executablePath, noOverflow, close:() => server.close() };
}
