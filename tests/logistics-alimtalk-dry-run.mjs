// Offline simulation only. No phonebook, transport or production credentials.
import assert from 'node:assert/strict';
const seen=new Set();
function plan(event){
 const {customer,id,source,before,after,verified,approved,enabled}=event;
 if(!verified||!approved||!enabled||!['quote','manual'].includes(source)||after>=before)return [];
 const low=before>20000&&after<=20000;
 const templateCode=low?'BALANCE_LOW':source==='quote'?'QUOTE_CHARGED':null;
 const key=customer+':'+id;
 if(!templateCode||seen.has(key))return [];
 seen.add(key);
 return [{key,body:{senderKey:'DEMO',templateCode,recipientList:[{recipientNo:'TEST_ONLY',
  templateParameter:{date:'2026-12-13'}}]}}];
}
const base={customer:'synthetic-A',id:'1',source:'quote',before:25000,after:20000,verified:true,approved:true,enabled:true};
const run=changes=>plan({...base,...changes});
for(const field of ['verified','approved','enabled'])assert.deepEqual(run({[field]:false}),[]);
for(const source of ['deposit','reversal'])assert.deepEqual(run({source}),[]);
const [first]=run({});
assert.equal(first.body.templateCode,'BALANCE_LOW');
assert.doesNotMatch(JSON.stringify(first.body),/20000|25000|synthetic|password/);
assert.deepEqual(run({}),[]);
assert.equal(run({id:'2',before:20000,after:15000})[0].body.templateCode,'QUOTE_CHARGED');
assert.deepEqual(run({id:'3',source:'manual',before:15000,after:10000}),[]);
assert.equal(run({id:'4',before:50000,after:19999})[0].body.templateCode,'BALANCE_LOW');
assert.equal(run({id:'5',after:20001})[0].body.templateCode,'QUOTE_CHARGED');
assert.equal(run({id:'6',after:0})[0].body.templateCode,'BALANCE_LOW');
console.log('PASS simulated notification rule and NHN payload shape. No network requests.');
