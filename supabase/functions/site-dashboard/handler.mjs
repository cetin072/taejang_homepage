const repo='https://api.github.com/repos/cetin072/site-ops/';
const origins=['https://taejang.co.kr','https://qa-preview--taejang-homepage.netlify.app'];
export function handler(env, request=fetch) {
  return async req=>{
    const origin=req.headers.get('origin');
    if(!origins.includes(origin) && !/^https:\/\/deploy-preview-\d+--taejang-homepage\.netlify\.app$/.test(origin||''))
      return new Response(null,{status:403});
    const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, apikey, content-type',
      'Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'private, no-store','Vary':'Origin'};
    const reply=(status,data=null)=>Response.json(data,{status,headers});
    if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(req.method!=='POST')return reply(405);
    const authorization=req.headers.get('authorization');
    if(!authorization?.startsWith('Bearer '))return reply(401);
    const input=await req.json().catch(()=>null);
    if(!['read','history','refresh'].includes(input?.action))return reply(400);
    const call=(url,options)=>request(url,{...options,redirect:'error',signal:AbortSignal.timeout(7000)});
    try{
      const rpc=async action=>{
        const r=await call(env('SUPABASE_URL')+'/rest/v1/rpc/site_dashboard_access',{
          method:'POST',headers:{authorization,apikey:env('SUPABASE_ANON_KEY'),'Content-Type':'application/json'},
          body:JSON.stringify({p_action:action})});
        if(!r.ok)throw new Error(r.status===401||r.status===403?'denied':'db');
        return r.json();
      };
      const scope=await rpc('read');
      if(!scope || !Array.isArray(scope.sites))return reply(403);
      const refresh=input.action==='refresh';
      if(refresh && scope.owner!==true)return reply(403);
      const token=env(refresh?'SITE_OPS_DISPATCH_TOKEN':'SITE_OPS_READ_TOKEN');
      if(!token)return reply(503,{code:'unconfigured'});
      const github=async(path,post=false)=>{
        const r=await call(repo+path,{method:post?'POST':'GET',
          headers:{Authorization:'Bearer '+token,'User-Agent':'Taejang-dashboard',
            Accept:path.startsWith('contents/')?'application/vnd.github.raw+json':'application/vnd.github+json',
            'Content-Type':'application/json'},
          body:post?JSON.stringify({ref:'main'}):undefined});
        if(!r.ok)throw new Error('github');
        return post?null:r.json();
      };
      if(refresh){
        if(await rpc('refresh')!==true)return reply(429);
        await github('actions/workflows/dashboard.yml/dispatches',true);
        return reply(202,{queued:true});
      }
      const snapshot=async ref=>{
        const data=await github('contents/latest.json?ref='+ref);
        if(!Number.isFinite(Date.parse(data.checkedAt))||!Array.isArray(data.sites)||!data.sites.length)throw Error('format');
        return {checkedAt:data.checkedAt,sites:data.sites.filter(s=>scope.owner===true||scope.sites.includes(s.id))};
      };
      if(input.action==='history'){
        const commits=await github('commits?sha=dashboard-results&path=latest.json&per_page=6');
        const refs=commits.slice(1,6).map(c=>c.sha).filter(s=>/^[a-f0-9]{40}$/.test(s));
        const results=await Promise.allSettled(refs.map(snapshot));
        return reply(200,{history:results.filter(r=>r.status==='fulfilled').map(r=>r.value),
          partial:results.some(r=>r.status==='rejected')});
      }
      return reply(200,{...await snapshot('dashboard-results'),owner:scope.owner===true,
        reviews:scope.reviews,requestedAt:scope.requestedAt,canRefresh:scope.owner===true&&!!env('SITE_OPS_DISPATCH_TOKEN')});
    }catch(e){return reply(e.message==='denied'?403:502)}
  };
}
