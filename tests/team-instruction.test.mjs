import test from 'node:test';
import assert from 'node:assert/strict';
import {parseInstruction} from '../app/assets/team-instruction.mjs';

const parse=text=>parseInstruction(text,'2026-12-15');

test('spoken instruction becomes an editable proposal with an explicit deliverable',()=>{
 assert.deepEqual(parse('물류팀장에게 이번 주 금요일까지 포장재 재고 확인하고 부족 수량을 표로 보고해 줘. 내가 검토할게'),{
  seat:'shipping',title:'포장재 재고 확인',goal:'부족 수량을 표로 보고해 줘',
  due:'2026-12-18',requires_review:true,warnings:[]
 });
 assert.deepEqual(parse('담당: 현장 지원 팀장\n업무: 작업장 점검\n결과물: 사진 두 장\n기한: 내일'),{
  seat:'field',title:'작업장 점검',goal:'사진 두 장',due:'2026-12-16',requires_review:false,warnings:[]
 });
 assert.equal(parse('운영팀장님, 내일 공단 서류 확인 후 접수증 첨부').goal,'접수증 첨부');
});

test('assignees require a role, not personal details or keywords',()=>{
 for(const [role,seat] of [['운영팀','office'],['홍보팀장님','office'],['운영·홍보팀','office'],
  ['현장지원팀장한테','field'],['물류 팀장에게','shipping'],['전무이사','director']]){
  assert.equal(parse(role+' 오늘 일정 정리').seat,seat,role);
 }
 for(const input of ['물류 재고 정리','운영팀장과 물류팀장','운영팀장이랑 물류팀장에게 내일까지 확인',
  '운영팀장하고 물류팀장한테도 보고','운영팀장·물류팀장에게 발주 요청','홍보팀장 또는 현장지원팀장에게 안내','물류팀장 말고','운영팀 제외','현장지원팀 대신',
  '내일 자료를 물류팀장에게 전달해 줘','다른 사람에게 발송']){
  assert.equal(parse(input).seat,'',input);
 }
});

test('review is opt-in and does not follow merely from reporting or a negative request',()=>{
 for(const clause of ['결과 보고해 줘','전무 확인 없이 완료','검토 필요 없음','전무 검토 불필요','내가 확인 안 해도 돼']){
  assert.equal(parse('물류팀 오늘 재고 확인하고 '+clause).requires_review,false,clause);
 }
 for(const clause of ['전무 검토 필요','전무 확인 후 종결','제가 최종 검토하겠습니다','내가 확인할게']){
  const result=parse('홍보팀 내일 시안 제출. '+clause);
  assert.equal(result.requires_review,true,clause);
  assert.equal(result.seat,'office');
 }
});

test('only unambiguous, non-past dates are proposed with the supplied ERP day',()=>{
 for(const [input,expected] of [['오늘','2026-12-15'],['내일','2026-12-16'],['모레','2026-12-17'],
  ['일요일','2026-12-20'],['다음주 월요일','2026-12-21'],['다음 주 금요일','2026-12-25'],
  ['12월 31일','2026-12-31'],['2027년 1월 2일','2027-01-02'],['2028-02-29','2028-02-29'],['12/19','2026-12-19']]){
  assert.equal(parse(input+'까지 보고해 줘').due,expected,input);
 }
 for(const phrase of ['오늘 말고 내일','이번 주 월요일','다음 주','내일 제외','지난 주 일요일','매주 수요일',
  '2027-02-29','2026-10-01','2026-12-32','13/01','1월 1일','12.5kg 구매','내일부터']){
  assert.equal(parse(phrase).due,'',phrase);
 }
 assert.equal(parseInstruction('모레','2026-12-31').due,'2027-01-02');
 assert.equal(parseInstruction('오늘','2026-02-30').due,'');
});

test('missing values and truncation are visible and HTML input limits are respected',()=>{
 const empty=parse('');
 assert.equal(empty.warnings.length,4);
 assert.equal(empty.goal,'');
 assert.equal(parse('물류팀 내일 확인해 줘').goal,'');
 const long=parse('물류팀 오늘 '+'가'.repeat(159)+'😀하고 '+'나'.repeat(1199)+'😀');
 assert.ok(long.title.length<=160&&long.goal.length<=1200);
 assert.ok(!/[\uD800-\uDBFF]$/.test(long.title+long.goal));
 assert.match(long.warnings.join(' '),/줄였습니다/);
});
