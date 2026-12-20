import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
import ts from '../mobile/node_modules/typescript/lib/typescript.js';
const source=fs.readFileSync(new URL('../supabase/functions/attendance-reminders/index.ts',import.meta.url),'utf8');
function runtime({teamEnabled=false,enabled=true,monthlyEnabled=true,valid=true,networkError=false}={}){
 let handler;const calls=[],sends=[];const env={TEAM_PUSH_ENABLED:String(teamEnabled),SUPABASE_URL:'http://127.0.0.1:54321',SUPABASE_SERVICE_ROLE_KEY:'synthetic',NOTIFICATION_DISPATCH_KEY:'synthetic-key',...(monthlyEnabled?{ATTENDANCE_REMINDERS_ENABLED:'true'}:{})};
 const item={delivery_id:'delivery',expo_push_token:'ExpoPushToken[synthetic]',title:'태장 출근 안내',body:'출근 버튼을 눌러주세요.',data:{target:'attendance'}};
 const client={rpc:async(name,args)=>{calls.push({name,args});
 if(name==='private_claim_team_push')return {data:[{delivery_id:'only'}]};
 if(name==='private_validate_team_push')return {data:valid?{
   kind:'assigned',event_id:'opaque',expo_push_token:'ExpoPushToken[testonly]',body:'secret',item:'private'
 }:null};
 if(name==='private_claim_team_receipts')return {data:[{delivery_id:'only',ticket_id:'ticket'}]};
 return{data:name==='private_claim_attendance_reminders'?(enabled?[item]:[]):name==='private_validate_attendance_reminder'?valid:{ok:true}};}};
 const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 vm.runInNewContext(code,{exports:{},require:()=>({createClient:()=>client}),Deno:{env:{get:key=>env[key]},serve:fn=>{handler=fn;}},crypto,Response,Request,AbortSignal,fetch:async(url,options)=>{sends.push({url,body:JSON.parse(options.body)});if(networkError)throw Error('uncertain');return new Response(JSON.stringify({data:[{status:'ok',id:'ticket'}]}),{status:200,headers:{'content-type':'application/json'}});}});
 return{calls,sends,run:(mode='dispatch',key='synthetic-key')=>handler(new Request('http://localhost/attendance-reminders',{method:'POST',headers:{'content-type':'application/json','x-taejang-notification-key':key},body:JSON.stringify({mode})}))};
}
test('reminder dispatch requires the internal key and honors the disabled database policy', async () => {
 const r = runtime({ enabled: false, monthlyEnabled: false });
 assert.equal((await r.run('dispatch', 'wrong')).status, 401);
 assert.equal(r.calls.length, 0);
 const result = await r.run();
 assert.equal(result.status, 200);
 assert.deepEqual(await result.json(), { claimed: 0, accepted: 0 });
 assert.equal(r.sends.length, 0);
 assert.equal((await r.run('monthly')).status, 503);
 assert.deepEqual(r.calls.map(c => c.name), ['private_claim_attendance_reminders']);
});
test('dispatch revalidates and uses existing ticket completion RPC',async()=>{const r=runtime();assert.equal((await r.run()).status,200);assert.equal(r.sends.length,1);assert.equal(r.sends[0].body[0].data.target,'attendance');assert.equal(r.calls[1].name,'private_validate_attendance_reminder');const saved=r.calls.find(c=>c.name==='private_complete_notification_push_ticket');assert.equal(saved.args.p_outcome,'accepted');assert.equal(saved.args.p_ticket_id,'ticket');});
test('clock-in after claim suppresses provider request',async()=>{const r=runtime({valid:false});await r.run();assert.equal(r.sends.length,0);});
test('unknown network send outcome is failed without automatic resend',async()=>{const r=runtime({networkError:true});await r.run();assert.equal(r.sends.length,1);assert.equal(r.calls.find(c=>c.name==='private_complete_notification_push_ticket').args.p_outcome,'failed');});
test('monthly mode never sends a push',async()=>{const r=runtime();await r.run('monthly');assert.equal(r.calls[0].name,'private_reconcile_leave_monthly');assert.equal(r.sends.length,0);});

test('team dispatch is opt-in, separate from attendance and sends only an opaque reference',async()=>{
 const off=runtime();
 assert.equal((await off.run('team-dispatch')).status,503);
 assert.equal(off.calls.length,0);
 const enabled=runtime({teamEnabled:true});
 assert.equal((await enabled.run('team-dispatch','wrong')).status,401);
 assert.equal(enabled.calls.length,0);
 assert.deepEqual(await (await enabled.run('team-dispatch')).json(),{claimed:1,accepted:1});
 const msg=enabled.sends[0].body[0];
 assert.deepEqual(msg.data,{target:'team',eventId:'opaque'});
 assert.equal(msg.body,'새 업무가 배정되었습니다.');
 assert.doesNotMatch(JSON.stringify(msg),/secret|private/);
 assert.deepEqual(enabled.calls.map(c=>c.name),['private_claim_team_push','private_validate_team_push','private_complete_notification_push_ticket']);
 await enabled.run('team-receipts');
 assert.match(enabled.sends[1].url,/getReceipts$/);
 assert.equal(enabled.calls.at(-1).name,'private_complete_notification_push_receipt');
});
test('team updates suppress stale recipients and never repeat uncertain sends',async()=>{
 const stale=runtime({teamEnabled:true,valid:false});
 await stale.run('team-dispatch');
 assert.equal(stale.sends.length,0);
 const unknown=runtime({teamEnabled:true,networkError:true});
 await unknown.run('team-dispatch');
 assert.equal(unknown.sends.length,1);
 assert.equal(unknown.calls.at(-1).args.p_outcome,'failed');
});
