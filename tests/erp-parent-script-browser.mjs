// 통화 스크립트 창을 실제 Chromium과 격리 PGlite로 검사한다. 합성 자료만 쓴다.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID as uuid } from 'node:crypto';
import { chromium } from 'playwright';
import { createCompensationDatabase, LEAD } from './helpers/erp-parent-compensation-db.mjs';
import { startParentServer } from './helpers/erp-parent-browser-server.mjs';
import { parseScript, readLine, removePart, replacePart } from '../app/assets/erp-parent-script.mjs';

const TEXT = `# 가상 기본 전화
통화 전에 이름을 채웁니다.

## 1. 첫마디
"안녕하세요, 가상 담당자입니다. [회사명] 담당 부서와 통화할 수 있을까요?"
- 무슨 일이냐고 물으면: "가상 안내입니다."
- 자리에 없으면: "편한 시간을 알려주시겠어요?" → 다시 전화

## 2. 약속
"언제가 편하세요?"

# 상대가 이렇게 말하면
## 자주 듣는 말
${['공문 못 받았는데요','지금 바빠요','비용이 얼마예요?','관심 없어요','자료만 보내주세요'].map((said, i) => `- ${said}: (소개가 없으면) "가상 답변 ${i + 1}입니다."`).join('\n')}

# 지킬 것
- 확답하지 않습니다: 계산해 보고 답합니다.`;

// 한 항목만 바꿔도 나머지 글은 그대로다.
const tabs = parseScript(TEXT);
assert.deepEqual(tabs.map(tab => [tab.title, tab.parts.length]), [['가상 기본 전화',3],['상대가 이렇게 말하면',1],['지킬 것',1]]);
for (const part of tabs.flatMap(tab => tab.parts)) {
  assert.equal(replacePart(TEXT, part, [...(part.title ? ['## ' + part.title] : []), ...part.lines].join('\n')), TEXT);
}
assert.doesNotMatch(removePart(TEXT, tabs[0].parts[2]), /2\. 약속|언제가/);
// 탭의 마지막 항목을 지우면 빈 탭을 남기지 않는다.
assert.deepEqual(parseScript(removePart(TEXT, tabs[1].parts[0])).map(tab => tab.title), ['가상 기본 전화','지킬 것']);
assert.equal(readLine('- 확답하지 않습니다: 계산해 보고 답합니다.').kind, 'rule');
assert.deepEqual(parseScript('제목 없는 글').map(t => t.title), ['기본']);

const db = await createCompensationDatabase();
const shots = path.resolve(process.env.PPL_SHOTS || 'admin-ui-qa-artifacts/erp-parent-script');
await mkdir(shots, { recursive:true });
await db.raw(`create table public.positions(id uuid primary key default gen_random_uuid(),name text);
  alter table public.profiles add column position_id uuid references public.positions(id);`);
for (let i = 1; i <= 12; i++) await db.rpc('erp_sales_parent_save', { p_id:uuid(), p_revision:0, p_data:{ name:'가상 미회신사 ' + String(i).padStart(2,'0'),
  phone:'(055) 0000-' + (1000 + i), employee_count:100 + i, info_source:'경남경총 회원사 명단', memo:'[1차 등기우편 발송 완료]' } });
await db.rpc('erp_sales_parent_set_access', { p_profile_id:LEAD, p_level:'view', p_expected:null });

const server = await startParentServer(db, { scripts:'<script src="/app/assets/menu-authority.js"></script>' });
const browser = await chromium.launch({ headless:true, executablePath:server.executablePath });
const errors = [];
const press = (scope, name) => scope.getByRole('button', { name, exact:true }).click();
async function open(actor, viewport = { width:1258, height:700 }) {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.base + `?view=crm.parent_pipeline&actor=${actor}`);
  await page.locator('.ppl-groups').waitFor();
  await page.locator('[data-group=mail]').click();
  await page.locator('.ppl-pick').filter({ hasText:'가상 미회신사 01' }).click();
  return page;
}
try {
  const ops = await open('ops');
  const box = ops.locator('.psc');
  const panel = ops.locator('.ppl-panel');
  await press(panel, '스크립트 보기');
  // 처음에는 붙여 넣어 게시한다. 빈 내용은 게시하지 않는다.
  await press(box, '스크립트 쓰기');
  await press(box, '게시');
  await box.getByRole('alert').filter({ hasText:'스크립트 내용을 입력해 주세요.' }).waitFor();
  await box.getByLabel('스크립트 내용').fill(TEXT);
  await press(box, '게시');
  await box.getByText('1판을 게시했습니다.').waitFor();
  await box.locator('.psc-say').filter({ hasText:'담당 부서와 통화할 수' }).waitFor();
  await ops.screenshot({ path:path.join(shots, '01-basic.png') });

  // 창이 회사 화면을 가리지 않고, 띄운 채 메모·저장·다음 회사까지 된다.
  const [a, b] = [await box.boundingBox(), await panel.boundingBox()];
  assert.ok(a.x + a.width <= b.x + 1, '오른쪽 회사 화면을 가리지 않는다');
  // 버튼을 더해도 번호와 한 줄이고 통화 결과 버튼이 700 높이 안에 남는다.
  const boxes = await panel.locator('.ppl-reach-number > *').evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return [r.top, r.bottom]; }));
  assert.ok(Math.max(...boxes.map(r => r[0])) < Math.min(...boxes.map(r => r[1])), '번호와 버튼이 한 줄이다');
  const last = await panel.getByRole('button', { name:'번호 오류', exact:true }).boundingBox();
  assert.ok(last.y + last.height <= 700, '번호 오류');
  await press(box, '상대가 이렇게 말하면');
  assert.equal(await box.locator('.psc-reply.is-open').count(), 5);
  await box.getByText('"가상 답변 3입니다."').waitFor();
  await ops.screenshot({ path:path.join(shots, '02-replies.png') });
  await panel.locator('.ppl-now').getByLabel('메모', { exact:true }).fill('비용을 물어봄');
  const email = panel.getByLabel('담당자 이메일');
  await email.fill('call@example.org');
  await press(panel, '건너뛰기');
  await box.locator('.psc-say').filter({ hasText:'가상 미회신사 02' }).waitFor();
  assert.equal(await email.inputValue(), '');
  await press(panel, '이전 회사');
  await box.locator('.psc-say').filter({ hasText:'가상 미회신사 01' }).waitFor();
  assert.equal(await email.inputValue(), 'call@example.org');
  assert.equal(await panel.locator('[name=quick-note]').inputValue(), '비용을 물어봄');
  await press(panel, '전화 완료');
  await panel.getByText(/✓ 전화 완료 저장됨/).waitFor();
  await press(panel, '다음 회사 →');
  await panel.getByRole('heading', { name:'가상 미회신사 02' }).waitFor();
  await box.locator('.psc-say').filter({ hasText:'가상 미회신사 02' }).waitFor();
  await press(panel, '이전 회사');
  assert.equal(await email.inputValue(), 'call@example.org');
  await press(panel, '건너뛰기');
  await press(panel, '완료 후 다음 회사');
  await box.locator('.psc-say').filter({ hasText:'가상 미회신사 03' }).waitFor();

  // 한 항목만 고쳐 게시하면 보던 탭에 머문다. 저장 실패 때 입력이 남는다.
  await press(box, '가상 기본 전화');
  await press(box, '2. 약속 고치기');
  const area = box.getByLabel('스크립트 내용');
  assert.equal(await area.inputValue(), '## 2. 약속\n"언제가 편하세요?"');
  await area.fill('## 2. 약속\n"오전과 오후 중 언제가 편하세요?"');
  await box.getByLabel('바꾼 이유').fill('가상 통화 반영');
  assert.equal(await ops.evaluate(async () => (await import('/app/assets/erp-parent-pipeline.mjs')).hasUnsavedChanges()), true);
  await ops.screenshot({ path:path.join(shots, '03-edit.png') });
  ops.once('dialog', dialog => dialog.dismiss());
  await press(box, '닫기');
  assert.equal(await area.inputValue(), '## 2. 약속\n"오전과 오후 중 언제가 편하세요?"');
  await ops.route('**/fixture-rpc', route => route.abort());
  await press(box, '게시');
  await box.getByRole('alert').filter({ hasText:'게시하지 못했습니다.' }).waitFor();
  await ops.unroute('**/fixture-rpc');
  await press(box, '게시');
  await box.getByText('2판을 게시했습니다.').waitFor();
  await box.locator('.psc-say').filter({ hasText:'오전과 오후 중' }).waitFor();
  assert.equal((await db.rpc('erp_sales_parent_script')).body, TEXT.replace('"언제가', '"오전과 오후 중 언제가'));

  // 다른 사람이 먼저 게시했으면 덮지 않고 입력을 남긴다.
  await press(box, '1. 첫마디 고치기');
  await area.fill('## 1. 첫마디\n"늦은 수정"');
  await db.rpc('erp_sales_parent_publish_script', { p_expected:2, p_body:TEXT + '\n- 먼저 게시한 줄', p_note:'' });
  await press(box, '게시');
  await box.getByRole('alert').filter({ hasText:'다른 사람이 새 판을 게시했습니다' }).waitFor();
  assert.equal(await area.inputValue(), '## 1. 첫마디\n"늦은 수정"');
  ops.once('dialog', dialog => dialog.accept());
  await press(box, '새 판 열기');
  await box.getByText(/^3판 ·/).waitFor();

  // 지난 판을 보고 새 판으로 되돌린다.
  await press(box, '지난 판');
  await box.getByText('가상 통화 반영').waitFor();
  await ops.screenshot({ path:path.join(shots, '04-versions.png') });
  await press(box, '2판 보기');
  await box.getByText(/^2판 ·/).waitFor();
  assert.equal(await box.getByRole('button', { name:/고치기$/ }).count(), 0);
  ops.once('dialog', dialog => dialog.accept());
  await press(box, '이 판으로 되돌리기');
  await box.getByText('4판을 게시했습니다.').waitFor();
  await ops.keyboard.press('Escape');
  await box.waitFor({ state:'detached' });
  assert.equal(await panel.getByRole('button', { name:'스크립트 보기', exact:true }).evaluate(node => node === document.activeElement), true);

  // 제목 줄을 지운 글은 앞 항목에 붙으므로 막고, 바뀐 것이 없으면 게시하지 않는다. 빈 줄은 그대로 둔다.
  const now = () => db.rpc('erp_sales_parent_script');
  const other = async (body, note = '') => db.rpc('erp_sales_parent_publish_script', { p_expected:(await now()).version, p_body:body, p_note:note });
  const DOUBLE = '# 가\n## 하나\n"첫 문단"\n\n"둘째 문단"\n\n## 둘\n"둘"\n\n# 기타\n## 셋\n"셋"\n\n# 기타\n## 넷\n"넷"';
  await other(DOUBLE);
  await press(panel, '스크립트 보기');
  await press(box, '둘 고치기');
  await press(box, '게시');
  await box.getByRole('alert').filter({ hasText:'바뀐 내용이 없습니다.' }).waitFor();
  for (const text of ['"제목 지움"', '## \n"제목 글자만 지움"']) {
    await area.fill(text);
    await press(box, '게시');
    await box.getByRole('alert').filter({ hasText:'첫 줄은 ‘## 제목’이어야 합니다.' }).waitFor();
  }
  assert.equal((await now()).body, DOUBLE);
  // 비우면 묻고, 거절하면 그대로다.
  await area.fill('');
  let asked = '';
  ops.once('dialog', dialog => { asked = dialog.message(); void dialog.dismiss(); });
  await press(box, '게시');
  assert.match(asked, /‘둘’ 항목을 지울까요/);
  assert.equal((await now()).body, DOUBLE);
  ops.once('dialog', dialog => dialog.accept());
  await press(box, '취소');
  // 이름이 같은 탭도 연 쪽을 고치고, 하나뿐인 항목을 지우면 탭도 없어진다.
  await box.locator('.psc-tab').nth(2).click();
  await press(box, '넷 고치기');
  assert.equal(await area.inputValue(), '## 넷\n"넷"');
  await area.fill('');
  ops.once('dialog', dialog => { asked = dialog.message(); void dialog.accept(); });
  await press(box, '게시');
  await box.getByText(/판을 게시했습니다/).waitFor();
  assert.match(asked, /‘기타’ 탭의 마지막 내용입니다/);
  assert.equal((await now()).body, DOUBLE.replace('\n\n# 기타\n## 넷\n"넷"', ''));

  // 띄워 둔 창은 다음 회사로 넘어갈 때 새 판을 받는다. 고치는 중에는 바꾸지 않는다.
  const pick = name => ops.locator('.ppl-pick').filter({ hasText:name }).evaluate(node => node.click());
  await other('# 가\n## 하나\n"바뀐 말"');
  await pick('가상 미회신사 05');
  await box.locator('.psc-say').filter({ hasText:'바뀐 말' }).waitFor();
  await press(box, '하나 고치기');
  await area.fill('## 하나\n"쓰던 말"');
  await other('# 가\n## 하나\n"또 바뀐 말"');
  await pick('가상 미회신사 06');
  await panel.getByRole('heading', { name:'가상 미회신사 06' }).waitFor();
  assert.equal(await area.inputValue(), '## 하나\n"쓰던 말"');
  ops.once('dialog', dialog => dialog.accept());
  await press(box, '지난 판');
  const top = (await now()).version;
  await box.getByText(`${top}판 · 지금 게시 중`).waitFor();

  // 늦게 온 지난 판이 그 사이 쓰던 글을 덮지 않는다.
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const hold = async route => { if (/"p_version":\d/.test(route.request().postData())) await held; await route.continue(); };
  await ops.route('**/fixture-rpc', hold);
  await press(box, '1판 보기');
  await press(box, '지금 판 보기');
  await press(box, '하나 고치기');
  await area.fill('## 하나\n"느린 망에서 쓰던 말"');
  const late = ops.waitForResponse(res => /"p_version":1/.test(res.request().postData() || ''));
  release();
  await (await late).finished();
  await ops.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));
  assert.equal(await area.inputValue(), '## 하나\n"느린 망에서 쓰던 말"');
  await ops.unroute('**/fixture-rpc', hold);

  // 게시가 끝나도 회사 메모에 쓰던 초점을 빼앗지 않는다.
  let finish;
  const sending = new Promise(resolve => { finish = resolve; });
  const slow = async route => { if (/publish_script/.test(route.request().postData())) await sending; await route.continue(); };
  await ops.route('**/fixture-rpc', slow);
  await press(box, '게시');
  const memo = panel.locator('.ppl-now').getByLabel('메모', { exact:true });
  await memo.click();
  await ops.keyboard.type('memo-');
  finish();
  await box.getByText(/판을 게시했습니다/).waitFor();
  await ops.keyboard.type('continues');
  assert.equal(await memo.inputValue(), 'memo-continues');
  await memo.fill('');
  await ops.unroute('**/fixture-rpc', slow);

  // 되돌리기가 겹치면 덮지 않고 새 판을 불러온다. 본문을 눌러도 Esc로 닫힌다.
  await press(box, '지난 판');
  await press(box, '1판 보기');
  await box.getByText(/^1판 ·/).waitFor();
  await other('# 가\n## 하나\n"먼저 게시한 말"');
  ops.once('dialog', dialog => dialog.accept());
  await press(box, '이 판으로 되돌리기');
  await box.locator('.psc-status.is-bad').filter({ hasText:'되돌리지 못했습니다.' }).waitFor();
  await box.locator('.psc-say').filter({ hasText:'먼저 게시한 말' }).click();
  await ops.keyboard.press('Escape');
  await box.waitFor({ state:'detached' });
  await other(TEXT);

  // 보기만은 읽기만 하고, 기록까지는 직접 고쳐 게시한다.
  const viewer = await open('lead');
  await press(viewer.locator('.ppl-panel'), '스크립트 보기');
  await viewer.locator('.psc-say').first().waitFor();
  assert.equal(await viewer.locator('.psc').getByRole('button', { name:/고치기$|지난 판|스크립트 쓰기/ }).count(), 0);
  await db.rpc('erp_sales_parent_set_access', { p_profile_id:LEAD, p_level:'record', p_expected:(await db.rpc('erp_sales_parent_access')).grants[0].id });
  const recorder = await open('lead');
  await press(recorder.locator('.ppl-panel'), '스크립트 보기');
  await press(recorder.locator('.psc'), '2. 약속 고치기');
  await recorder.getByLabel('스크립트 내용').fill('## 2. 약속\n"직원이 고친 말"');
  const mine = (await now()).version + 1;
  await press(recorder.locator('.psc'), '게시');
  await recorder.locator('.psc').getByText(`${mine}판을 게시했습니다.`).waitFor();
  assert.equal((await db.rpc('erp_sales_parent_script')).published_by, 'Synthetic Lead');

  const phone = await open('ops', { width:390, height:760 });
  await press(phone.locator('.ppl-panel'), '스크립트 보기');
  await phone.locator('.psc.is-sheet .psc-say').first().waitFor();
  await server.noOverflow(phone, '390 스크립트');
  assert.equal(await phone.locator('.psc').evaluate(node => node.scrollWidth <= node.clientWidth), true);
  await phone.screenshot({ path:path.join(shots, '05-390.png') });
  // 휴대폰에서도 띄운 채 메모와 결과를 남기고, 목록으로 가면 창이 닫힌다.
  const mobile = phone.locator('.ppl-panel');
  await mobile.locator('.ppl-now').getByLabel('메모', { exact:true }).fill('휴대폰 메모');
  await press(mobile, '전화 완료');
  await mobile.getByText(/✓ 전화 완료 저장됨/).waitFor();
  await mobile.locator('.ppl-memo-history .ppl-recent').nth(1).waitFor();
  // 저장 뒤 화면을 밀지 않아도 다음 회사 버튼이 창 위에 보인다.
  const clear = async locator => { const [one, sheet] = [await locator.boundingBox(), await phone.locator('.psc').boundingBox()]; return one.y >= 0 && one.y + one.height <= sheet.y; };
  assert.ok(await clear(mobile.getByRole('button', { name:'다음 회사 →', exact:true })), '다음 회사');
  await phone.screenshot({ path:path.join(shots, '06-390-saved.png') });
  await press(mobile, '다음 회사 →');
  await mobile.locator('.ppl-now').getByRole('button', { name:'관심 있음', exact:true }).click();
  await mobile.locator('.ppl-saved').waitFor();
  assert.ok(await clear(mobile.locator('.ppl-saved')), '저장 안내');
  assert.ok(await clear(mobile.getByRole('button', { name:'다음 회사 →', exact:true })), '관심 있음 뒤 다음 회사');
  await press(phone.locator('.psc'), '1. 첫마디 고치기');
  await phone.screenshot({ path:path.join(shots, '07-390-edit.png') });
  const [writing, scroller] = [await phone.getByLabel('스크립트 내용').boundingBox(), await phone.locator('.psc-body').boundingBox()];
  assert.ok(writing.y >= scroller.y - 1, '글칸의 첫 줄');
  await press(phone.locator('.psc'), '취소');
  await press(mobile, '목록으로');
  await phone.locator('.psc').waitFor({ state:'detached' });
  assert.deepEqual(errors, []);
  console.log('ok - 통화 스크립트 보기·항목 고치기·게시·충돌·되돌리기, 띄운 채 통화 기록, 390 화면');
} finally { await browser.close(); server.close(); await db.close(); }
