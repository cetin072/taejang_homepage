import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('Repeated stop warns once, preserves last slot, resets after collection', t=>{
  const dir=mkdtempSync(join(tmpdir(),'archive-status-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(dir,'gh'),"#!/bin/sh\necho '[{\"number\":625,\"headRefName\":\"automation/official-archive-a\"}]'\n",{mode:0o755});
  const env={PATH:dir,ARCHIVE_STATE:join(dir,'state'),ARCHIVE_REPORT:join(dir,'report'),
    GITHUB_EVENT_NAME:'schedule',GITHUB_STEP_SUMMARY:join(dir,'summary')};
  writeFileSync(env.ARCHIVE_STATE,'{"lastCompletedSlot":12}');
  const run=reason=>execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/official-archive-status.mjs',import.meta.url))],
    {env:{...env,ARCHIVE_STOP:reason},encoding:'utf8'});
  const read=()=>JSON.parse(readFileSync(env.ARCHIVE_STATE));
  const reason='PENDING_REVIEW: AUTHOR';
  assert.equal(run(reason),'');
  assert.equal(read().status,'WAITING_APPROVAL');
  assert.match(run(reason),/::warning::/);
  assert.equal(run(reason),'');
  assert.equal(read().lastCompletedSlot,12);
  assert.equal(run('PREPARE_FAILED'),'');
  assert.equal(read().stop.attempts,1);
  assert.equal(read().status,'FAILED');
  writeFileSync(env.ARCHIVE_REPORT,'{"collectedAt":"2026-12-20","status":"OK"}');
  run('');
  assert.equal(read().stop,undefined);
  assert.equal(read().lastCompletedSlot,12);
});
