const sources={
  'site-ops':['1483133079','ops','dashboard'],
  barogyesan:['1480831285','barogyesan'],
  'survival-interactive-series':['1347441272','barodaebi'],
  baromulryu:['1494525937','baromulryu'],
  boothfig:['1494333347','boothfig']
};
const homes={barogyesan:'barogyesan.pages.dev',barodaebi:'barodaebi.pages.dev',baromulryu:'baromulryu.pages.dev',boothfig:'boothfig.pages.dev',tistory:'chocoff.tistory.com'};
export function identify(c){
  const repo=c.repository?.split('/')[1];
  if(!Object.hasOwn(sources,repo))throw Error();
  const [id,source,file='erp-report']=sources[repo];
  if(c.repository!=='cetin072/'+repo || String(c.repository_id)!==id ||
    String(c.repository_owner_id)!=='306200768' || c.ref!=='refs/heads/main' ||
    !['workflow_dispatch','schedule','push'].includes(c.event_name) ||
    c.workflow_ref!==c.repository+'/.github/workflows/'+file+'.yml@refs/heads/main' ||
    (c.job_workflow_ref && c.job_workflow_ref!==c.workflow_ref) ||
    !/^\d+$/.test(c.run_id) || !/^\d+$/.test(c.run_attempt))throw Error();
  return {source,run:c.run_id+'-'+c.run_attempt};
}
function validateArticle(s,id){
  if(s.latest!=null && (new URL(s.latest.url).origin!=='https://'+homes[id] ||
    typeof s.latest.title!=='string' || !Number.isFinite(Date.parse(s.latest.at))))throw Error();
  if(s.run?.url && !s.run.url.startsWith('https://github.com/cetin072/'))throw Error();
  if(typeof s.run?.status!=='string'||typeof s.publication?.status!=='string' ||
    (s.stock!=null && (!Number.isSafeInteger(s.stock)||s.stock<0)) ||
    (s.next!=null && !Number.isFinite(Date.parse(s.next.at))))throw Error();
}
export function validate(source,data){
  if(source==='ops'){
    if(!Number.isFinite(Date.parse(data.checkedAt))||!Array.isArray(data.sites)||
      data.sites.length!==Object.keys(homes).length||new Set(data.sites.map(s=>s.id)).size!==data.sites.length)throw Error();
    for(const s of data.sites){
      if(!Object.hasOwn(homes,s.id)||s.home!=='https://'+homes[s.id]+'/'||
        !s.health?.status||!s.ads||!s.sitemap?.status)throw Error();
      validateArticle(s,s.id);
    }
    return data;
  }
  validateArticle(data,source);
  const {run,latest,next,stock,publication}=data;
  return {run,latest,next,stock,publication};
}
