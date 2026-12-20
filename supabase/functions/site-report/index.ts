import {createRemoteJWKSet,jwtVerify} from 'npm:jose@5.10.0';
import {identify,validate} from './report.mjs';
const issuer='https://token.actions.githubusercontent.com';
const keys=createRemoteJWKSet(new URL(issuer+'/.well-known/jwks'));
Deno.serve(async req=>{
  if(req.method!=='POST')return new Response(null,{status:405});
  const token=req.headers.get('x-workflow-token');
  const size=Number(req.headers.get('content-length'));
  if(!token||token.length>12000)return new Response(null,{status:401});
  if(!size||size>65536)return new Response(null,{status:413});
  const body=await req.text();
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body));
  const audience='taejang-site-v1-'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
  let identity;
  try{
    const {payload}=await jwtVerify(token,keys,{algorithms:['RS256'],issuer,audience,maxTokenAge:'5m',requiredClaims:['exp','iat']});
    identity=identify(payload);
  }catch{return new Response(null,{status:403})}
  let data;
  try{data=validate(identity.source,JSON.parse(body))}catch{return new Response(null,{status:400})}
  const key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const r=await fetch(Deno.env.get('SUPABASE_URL')+'/rest/v1/rpc/site_dashboard_receive',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{apikey:key,authorization:'Bearer '+key,'content-type':'application/json'},
    body:JSON.stringify({p_source:identity.source,p_run:identity.run,p_data:data})});
  return r.ok?Response.json(await r.json()):new Response(null,{status:502});
});
