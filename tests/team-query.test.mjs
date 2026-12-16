import assert from 'node:assert/strict';
import test from 'node:test';
import {searchTasks,directorSummary} from '../app/assets/team-query.mjs';

const today='2026-12-15';
const sample=(id,stage,due,at,seat='shipping')=>({
 id,stage,due,seat,title:id,goal:'공유 금지',last_event:{at,note:'비공개 기록'}
});
const board={seat:'director',today,tasks:[
 sample('자료 정리','doing',today,'2026-12-15T08:00:00+09:00','office'),
 sample('포장재 발주','decision','2026-12-14','2026-12-13T14:59:59Z'),
 sample('재고 확인','new','2026-12-20','2026-12-13T15:00:00Z'),
 sample('재고 확인 2차','new','2026-12-21','2026-12-14T00:00:00Z'),
 sample('출고 지연','issue','2026-12-08','2026-12-08T10:00:00Z'),
 sample('계획 검토','review','2026-12-09','2026-12-14T00:00:00Z','field'),
 sample('정산','closed','2026-12-01','2026-12-14T15:00:00Z'),
 sample('마감 작업','closed',today,'2026-12-14T14:59:59Z'),
 sample('작업대 개선','idea','2026-11-11','2026-12-14T15:00:00Z'),
 sample('보류 제안','declined','2026-12-01','2026-12-14T15:00:00Z'),
]};
const ids=q=>searchTasks(board,q).items.map(t=>t.id);

test('director filters use board date, Monday through Sunday, and exact status',()=>{
 const original=structuredClone(board);
 assert.deepEqual(ids('물류팀 이번 주 마감'),['포장재 발주','재고 확인']);
 assert.deepEqual(ids('물류 이번주 마감 알려 줘'),['포장재 발주','재고 확인']);
 assert.deepEqual(ids('다음 주 마감'),['재고 확인 2차']);
 assert.deepEqual(ids('내가 결정할 일'),['포장재 발주']);
 assert.deepEqual(ids('아직 인수 안 한 업무'),['재고 확인','재고 확인 2차']);
 assert.deepEqual(ids('운영팀 진행 중'),['자료 정리']);
 assert.deepEqual(ids('홍보팀 오늘 마감'),['자료 정리']);
 assert.deepEqual(ids('현장지원팀 결과 검토'),['계획 검토']);
 assert.deepEqual(ids('개선 제안'),['작업대 개선']);
 assert.deepEqual(ids(''),['출고 지연','포장재 발주','계획 검토','자료 정리','재고 확인','재고 확인 2차']);
 assert.deepEqual(board,original);
});
test('age uses KST event dates for waiting and completion, due dates for delay',()=>{
 assert.deepEqual(ids('7일 이상 지연'),['출고 지연']);
 assert.deepEqual(ids('6일 이상 기한 초과'),['출고 지연','계획 검토']);
 assert.deepEqual(ids('2일 이상 대기'),['출고 지연','포장재 발주']);
 assert.deepEqual(ids('오늘 완료'),['정산']);
 assert.deepEqual(ids('어제 완료된 업무 보여줘'),['마감 작업']);
 assert.deepEqual(ids('이번 주 완료'),['정산','마감 작업']);
 assert.deepEqual(ids('오늘 미완료'),['자료 정리']);
 assert.deepEqual(ids('오늘까지 마감'),['출고 지연','포장재 발주','계획 검토','자료 정리']);
});
test('unknown words remain AND constraints on the title only',()=>{
 assert.deepEqual(ids('포장재'),['포장재 발주']);
 assert.deepEqual(ids('물류팀 재고 확인 2차'),['재고 확인 2차']);
 for(const q of ['물류팀 마감 없는제품','출고 포장재','비공개 기록','공유 금지','운영팀 물류팀','오늘 완료 미완료','[a-z]']){
  assert.deepEqual(ids(q),[]);
 }
});
test('restricted, concise summary follows the same priorities and does not include free-text details',()=>{
 for(const seat of ['shipping','office','field',undefined]){
  const b={...board,seat};
  assert.deepEqual(searchTasks(b,'').items,[]);
  assert.equal(directorSummary(b),'');
 }
 const report=directorSummary(board);
 assert.match(report,/오늘 완료 1건 · 미완료 6건/);
 assert.match(report,/문제 보고 3건 · 기한 초과 3건 \(7일 이상 1건\)/);
 assert.match(report,/출고 지연.*\n.*포장재 발주.*\n.*계획 검토/);
 assert.doesNotMatch(report,/공유 금지|비공개 기록|자료 정리|보류 제안|작업대 개선/);
 assert.doesNotMatch(directorSummary({...board,tasks:[]}),/먼저 확인/);
});
