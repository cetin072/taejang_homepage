const origins=['https://taejang.co.kr','https://qa-preview--taejang-homepage.netlify.app'];
// No request or stored report may supply a destination for a server-side fetch.
const homes={
  barogyesan:'https://barogyesan.pages.dev/',
  barodaebi:'https://barodaebi.pages.dev/',
  baromulryu:'https://baromulryu.pages.dev/',
  boothfig:'https://boothfig.pages.dev/',
  tistory:'https://chocoff.tistory.com/'
};

async function health(url,request){
  const start=Date.now();
  try{
    const r=await request(url,{redirect:'error',signal:AbortSignal.timeout(10000)});
    if(r.status!==200){
      await r.body?.cancel();
      return {status:'실패',detail:'HTTP '+r.status,ms:Date.now()-start};
    }
    let bytes=0,html='';
    const decoder=new TextDecoder();
    for await(const chunk of r.body??[]){
      bytes+=chunk.length;
      if(bytes>4*1024*1024)throw Error('size');
      html+=decoder.decode(chunk,{stream:true});
    }
    if(!/<title\b[^>]*>\s*[^<\s]/i.test(html))throw Error('html');
    const ms=Date.now()-start;
    return {ms,status:ms>5000?'지연':'정상',detail:'HTTP 200'};
  }catch{
    return {ms:Date.now()-start,status:'실패',detail:'연결 또는 HTML 확인 실패'};
  }
}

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
    try{
      const rpc=async(name,args)=>{
        const save=name==='site_dashboard_health';
        const apikey=env(save?'SUPABASE_SERVICE_ROLE_KEY':'SUPABASE_ANON_KEY');
        if(!apikey)throw Error('db');
        const r=await request(env('SUPABASE_URL')+'/rest/v1/rpc/'+name,{
          method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
          headers:{authorization:save?'Bearer '+apikey:authorization,apikey,'Content-Type':'application/json'},
          body:JSON.stringify(args)});
        if(!r.ok)throw Error(!save && [401,403].includes(r.status)?'denied':'db');
        return r.status===204?null:r.json();
      };
      if(input.action!=='refresh'){
        // The authenticated RPC restricts both reports and history to assigned sites.
        const data=await rpc('site_dashboard_snapshot',{p_history:input.action==='history'});
        if(!data)return reply(403);
        if(input.action==='read'&&!data.checkedAt)return reply(503,{code:'pending'});
        return reply(200,data);
      }
      const scope=await rpc('site_dashboard_access',{p_action:'read'});
      if(scope?.owner!==true)return reply(403);
      if(await rpc('site_dashboard_access',{p_action:'refresh'})!==true)return reply(429);
      const pairs=await Promise.all(Object.entries(homes).map(async([id,url])=>[id,await health(url,request)]));
      if(await rpc('site_dashboard_health',{p_health:Object.fromEntries(pairs)})===false)return reply(502);
      return reply(200,{saved:true});
    }catch(e){return reply(e.message==='denied'?403:502)}
  };
}
