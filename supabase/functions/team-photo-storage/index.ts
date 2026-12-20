// Called only from the private DB transport. No client JWT is a storage grant.
import {createClient} from 'npm:@supabase/supabase-js@2.116.0';
import jpeg from 'npm:jpeg-js@0.4.4';
import {Buffer} from 'node:buffer';

const client=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  {auth:{persistSession:false,autoRefreshToken:false}});
const bucket='team-field-photos';
const store=client.storage.from(bucket);
const reply=(status:number,text='')=>new Response(text,{status,headers:{'Cache-Control':'no-store','Content-Type':'text/plain'}});

export function compact(input:Buffer){
  if(input.length<32||input.length>650000)throw Error('SIZE');
  if(input.length<=200000)return input;
  const {data,width,height}=jpeg.decode(input,{maxResolutionInMP:3,maxMemoryUsageInMB:96,tolerantDecoding:false});
  for(const [edge,quality] of [[1024,72],[720,60],[480,48],[320,40]]){
    const ratio=Math.min(1,edge/Math.max(width,height));
    const w=Math.max(1,Math.round(width*ratio)),h=Math.max(1,Math.round(height*ratio));
    const rgba=Buffer.alloc(w*h*4);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=(Math.floor(y*height/h)*width+Math.floor(x*width/w))*4;
      rgba.writeUInt32LE(data.readUInt32LE(i),(y*w+x)*4);
    }
    const encoded=jpeg.encode({width:w,height:h,data:rgba},quality).data;
    if(encoded.length<=200000)return Buffer.from(encoded);
  }
  throw Error('SIZE');
}

Deno.serve(async req=>{
  if(req.method!=='POST')return reply(405);
  const key=req.headers.get('x-team-photo-key');
  if(!key||!/^[a-f0-9]{64}$/.test(key))return reply(403);
  try{
    const {data:ok,error}=await client.rpc('private_photo_authorize',{candidate:key});
    if(error||ok!==true)return reply(403);
    const {op,id,image}=await req.json();
    if(op==='init'){
      let result=await client.storage.getBucket(bucket);
      if(!result.data){
        const created=await client.storage.createBucket(bucket,{public:false,fileSizeLimit:200000,allowedMimeTypes:['image/jpeg']});
        if(created.error)return reply(503);
        result=await client.storage.getBucket(bucket);
      }
      return result.data?.public===false&&Number(result.data.file_size_limit)===200000
        &&result.data.allowed_mime_types?.join(',')==='image/jpeg'?reply(200,'OK'):reply(409);
    }
    if(typeof id!=='string'||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))return reply(400);
    const path=id+'.jpg';
    if(op==='remove'){
      const {error}=await store.remove([path]);
      return error?reply(503):reply(200,'OK');
    }
    if(op!=='read'&&op!=='store')return reply(400);
    let expected:Buffer|undefined;
    if(op==='store'){
      if(typeof image!=='string'||image.length>866668)return reply(400);
      expected=compact(Buffer.from(image,'base64'));
      const {error}=await store.upload(path,expected,{contentType:'image/jpeg',cacheControl:'0',upsert:true});
      if(error)return reply(503);
    }
    const result=await store.download(path);
    if(result.error||!result.data||result.data.size>200000)return reply(503);
    const bytes=Buffer.from(await result.data.arrayBuffer());
    if(expected&&!expected.equals(bytes))return reply(503);
    return reply(200,bytes.toString('base64'));
  }catch{return reply(503)}
});
