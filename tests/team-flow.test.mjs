import test from 'node:test';
import assert from 'node:assert/strict';
import {teamFlow} from '../app/assets/team-flow.mjs';

const today='2027-01-03',now=Date.parse(today+'T12:00:00+09:00');
const flow=(...tasks)=>teamFlow({seat:'director',today,tasks},now);
const event=(stage,at,extra)=>({stage,at,...extra});
const job=(id,due,...events)=>({id,due,stage:events.at(-1).stage,last_event:events.at(-1),events});
const ids=rows=>rows.map(t=>t.id);

test('director only, empty baselines and no access to text fields',()=>{
 for(const seat of ['office','field','shipping',null])assert.equal(teamFlow({seat,get tasks(){throw Error()}}),null);
 assert.equal(flow().since,'2026-12-28');
 assert.equal(flow().waitHours,null);
 const t=job(1,today,event('decision','2027-01-03T03:00:00Z'));
 for(const [obj,key] of [[t,'title'],[t,'goal'],[t.last_event,'note']])Object.defineProperty(obj,key,{get(){throw Error()}});
 assert.equal(flow(t).waitHours,0);
 assert.equal(flow(t).decisions[0],t);
});

test('assignment resets at handoff, KST day cutoff and oldest active queues, decision hours exclude bad clocks',()=>{
 const old=event('new','2026-12-01T00:00:00Z');
 const early=job(1,'2027-01-01',old,event('new','2027-01-01T14:59:59Z',{from_seat:'office'}));
 const recent=job(2,today,old,event('new','2027-01-01T15:00:00Z',{from_seat:'office'}));
 const open=Object.freeze([recent,early,job(3,'2026-12-30',event('issue','2027-01-01T12:00:00Z')),
  job(4,today,event('decision','2027-01-03T02:00:00Z')),
  job(5,today,event('decision','2027-01-02T10:00:00+09:00')),
  job(6,today,event('decision','bad')),job(7,today,event('decision','2027-01-04T10:00:00Z'))]);
 const f=flow(...open);
 assert.deepEqual(ids(f.open),[3,1,2,5,4,7,6]);
 assert.deepEqual(ids(f.late),[3,1]);
 assert.deepEqual(ids(f.unaccepted),[1]);
 assert.deepEqual(ids(f.issues),[3]);
 assert.deepEqual(ids(f.decisions),[5,4,7,6]);
 assert.equal(f.waitHours,13.5);
});

test('completion and repeat cohorts use separate dates, final submission survives an undo',()=>{
 const first=event('review','2026-12-28T14:59:59Z');
 const close=event('closed','2026-12-28T15:00:02Z');
 const undo=event('review','2026-12-28T15:00:06Z',{undo:true});
 const due='2026-12-28';
 const repeat=t=>({...t,rule_id:'a'});
 const held=repeat({...job(1,due,first,close,undo),requires_review:true});
 const confirmed=repeat({...job(2,due,first,close,undo,close),requires_review:true});
 const corrected={...job(3,due,first,event('doing',close.at),event('review',close.at),close),requires_review:true};
 const f=flow(held,confirmed,corrected,job(4,due,event('closed','2026-12-27T14:59:59Z')),
  job(5,due,event('closed','2026-12-27T15:00:00Z')),repeat(job(6,today,event('closed','2027-01-03T00:00:00Z'))),
  repeat(job(7,'2026-12-27',event('doing',close.at))));
 assert.deepEqual(ids(f.completed),[2,3,5,6]);
 assert.deepEqual(ids(f.onTime),[2,5,6]);
 assert.deepEqual(ids(f.reviews),[1]);
 assert.deepEqual(ids(f.reviewed),[2,3]);
 assert.deepEqual(ids(f.returned),[3]);
 assert.deepEqual(ids(f.repeatDue),[1,2]);
 assert.deepEqual(ids(f.repeatDone),[2]);
});

test('rework is per job and persists through checklist updates and other director decisions',()=>{
 const at='2026-12-31T20:00:00Z';
 const pair=[event('review',at),event('doing',at)];
 const f=flow(job(1,today,...pair,...pair,event('doing',at,{checks:[0]})),
  job(2,today,...pair,event('decision',at),event('doing',at)),
  job(3,today,...pair,event('review',at)),
  job(4,today,event('decision',at),event('doing',at)),
  job(5,today,event('review','2026-12-21T12:00:00Z'),event('doing','2026-12-22T12:00:00Z')));
 assert.deepEqual(ids(f.rework),[5,1,2]);
 assert.deepEqual(ids(f.reviewed),[1,2,3]);
 assert.deepEqual(ids(f.returned),[1,2,3]);
});

test('improvement adoption and implementation are separate and pending ideas are not overdue jobs',()=>{
 const at='2027-01-01T02:00:00Z',idea=event('idea','2026-12-10T12:00:00Z');
 const f=flow(job(1,'2026-12-15',idea),job(2,today,idea,event('declined',at)),
  job(3,today,idea,event('new',at),event('new',at)),
  job(4,today,idea,event('new','2026-12-21T02:00:00Z'),event('doing',at),event('closed',at)));
 assert.deepEqual(ids(f.ideas),[1]);
 assert.deepEqual(ids(f.open),[3]);
 assert.deepEqual(f.late,[]);
 assert.deepEqual(ids(f.adopted),[3]);
 assert.deepEqual(ids(f.implemented),[4]);
});
