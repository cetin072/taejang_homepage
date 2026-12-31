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

// 운영 원문 대신 예전 제목·첫인사 안내가 있는 합성 3판을 게시한다.
const pairs = [
  ['어떤 건인가요?', '"이전에 보내 드린 안내 자료가 잘 도착했는지 확인하려고 합니다. 자료를 검토하시는 담당자와 통화할 수 있을까요?"'],
  ['지금 안 계세요', '"언제쯤 다시 전화드리면 담당자와 통화할 수 있을까요?" (통화하실 시간을 알려 주시면) "감사합니다. 그 시간에 대표번호로 다시 연락드리겠습니다."'],
  ['직통 번호는 어렵습니다', '"그럼 다음에 대표번호로 전화드릴 때 어느 부서를 찾으면 되는지 알려 주시겠어요?"'],
  ['제가 맡고 있어요', '(연결된 분의 소속 부서 확인 후) "네, 안내 자료에 대해 잠시 통화 괜찮으실까요?"'],
  ['부서를 모르겠어요', '"우편물을 담당하는 부서로 연결해 주실 수 있을까요?"'],
  ['이메일로 보내세요', '"자료를 받을 부서의 이메일 주소를 알려 주시겠어요?" (주소를 받아 적고 확인한 뒤) "감사합니다. 오늘 중으로 자료를 보내고 다음 주에 확인차 다시 연락드리겠습니다."'],
  ['지금 바빠요', '"알겠습니다. 그럼 내일 오후 통화가 편하실 때 다시 전화드려도 될까요?"'],
  ['연결이 어렵습니다', '"알려 주셔서 감사합니다. 좋은 하루 되세요."']
];
const questions = count => Array.from({ length:count }, (_, i) =>
  `- 가상 질문 ${i + 1}: (자료 확인 후) “가상 답변 ${i + 1}입니다.”`).join('\n');
const third = `# 대표번호
## 첫인사
"안녕하세요. 가상 안내팀입니다. [회사명]에서 우편 안내 자료를 검토하시는 분과 통화할 수 있을까요?"
연결되면 ‘담당자’ 탭을 누르세요.

## 상대방의 말을 누르세요
${pairs.map(([said, answer]) => `- ${said}: ${answer}`).join('\n')}
발송 기록이 있는 경우에만 덧붙입니다.
"지난주에 보낸 가상 안내 자료에 관한 연락입니다."

# 담당자
## 추가 질문
${questions(6)}

# 약속
## 일시
"언제가 좋으세요?"
# 문답
## 질문
${questions(13)}
# 조합
## 안내
- 자세히 알려 주세요: (자료 확인 후) “${'가상의 긴 답변입니다. '.repeat(70)}” → 자료 전달
- 번호가 긴 경우: "${'1234567890'.repeat(15)}"`;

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
  assert.equal(await box.locator('.psc-reply').count(), 5);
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
  await db.rpc('erp_sales_parent_publish_script', { p_expected:2, p_body:third, p_note:'' });
  await press(box, '게시');
  await box.getByRole('alert').filter({ hasText:'다른 사람이 새 판을 게시했습니다' }).waitFor();
  assert.equal(await area.inputValue(), '## 1. 첫마디\n"늦은 수정"');
  ops.once('dialog', dialog => dialog.accept());
  await press(box, '새 판 열기');
  await box.getByText(/^3판 ·/).waitFor();

  // 대표번호 첫 화면에 여덟 쌍이 보인다. 조작 안내만 읽기 화면에서 바꾸고 편집 원문은 보존한다.
  const body = box.getByRole('region', { name:'스크립트 본문' });
  const replies = body.locator('.psc-reply');
  await ops.setViewportSize({ width:1500, height:808 });
  await box.getByRole('heading', { name:'상황별 답변' }).waitFor();
  await ops.evaluate(() => document.fonts.ready);
  assert.doesNotMatch(await body.innerText(), /누르세요/);
  assert.equal(await body.locator('details,summary,[aria-label*="누르세요"]').count(), 0);
  assert.deepEqual(await replies.locator('dt').allTextContents(), pairs.map(pair => pair[0]));
  const answers = await replies.locator('dd').evaluateAll(rows => rows.map(row => [...row.children].map(span => span.textContent).join(' ')));
  assert.deepEqual(answers, pairs.map(pair => pair[1]));
  assert.deepEqual(answers.map(text => text.length), [64,83,46,48,30,95,41,26]);
  assert.equal(await replies.locator('.psc-cue').count(), 3);
  const layout = scope => scope.locator('.psc-reply').evaluateAll(rows => {
    const view = rows[0].closest('.psc-body').getBoundingClientRect();
    return rows.map(row => {
      const [q, a] = [...row.children].map(child => child.getBoundingClientRect());
      return { side:q.right <= a.left, stacked:q.bottom <= a.top, visible:q.top >= view.top && a.bottom <= view.bottom };
    });
  });
  await ops.screenshot({ path:path.join(shots, '08-eight-1500.png') });
  assert.ok((await layout(body)).every(row => row.side && row.visible), '1500 화면에서 8개 모두 좌우로 읽는다');
  const scriptRect = await box.boundingBox();
  assert.ok(scriptRect.x + scriptRect.width <= (await panel.boundingBox()).x + 1);
  await press(box, '상황별 답변 고치기');
  assert.equal(await area.inputValue(), third.slice(third.indexOf('## 상대방'), third.indexOf('\n\n# 담당자')));
  await press(box, '취소');
  await press(box, '전체 고치기');
  assert.equal(await area.inputValue(), third);
  await press(box, '취소');
  for (const [tab, count] of [['담당자',6],['문답',13]]) {
    await press(box, tab);
    assert.equal(await replies.locator('.psc-quote:visible').count(), count);
    assert.equal(await replies.locator('.psc-cue:visible').count(), count);
    assert.equal(await body.locator('details,summary').count(), 0);
    await ops.screenshot({ path:path.join(shots, `12-tab-${count}.png`) });
  }
  await press(box, '조합');
  const topOfPage = await ops.evaluate(() => scrollY);
  await ops.keyboard.press('PageDown');
  assert.ok(await body.evaluate(node => node.scrollTop > 0));
  assert.equal(await ops.evaluate(() => scrollY), topOfPage);
  await ops.keyboard.press('PageUp');
  assert.equal(await body.evaluate(node => node.scrollTop), 0);
  await press(box, '대표번호');
  await ops.setViewportSize({ width:1258, height:700 });
  await ops.screenshot({ path:path.join(shots, '09-eight-1258.png') });
  const narrow = await open('ops', { width:390, height:760 });
  await press(narrow.locator('.ppl-panel'), '스크립트 보기');
  const sheet = narrow.locator('.psc.is-sheet');
  await sheet.getByText(/^3판 ·/).waitFor();
  assert.equal(await sheet.locator('.psc-reply').count(), 8);
  assert.ok((await layout(sheet)).every(row => row.stacked), '390 화면에서 말 바로 밑에 답이 온다');
  await narrow.screenshot({ path:path.join(shots, '09-eight-390.png') });
  await sheet.locator('.psc-reply').first().evaluate(row => row.scrollIntoView({ block:'start' }));
  await narrow.screenshot({ path:path.join(shots, '10-eight-390.png') });
  await press(sheet, '조합');
  await narrow.setViewportSize({ width:320, height:568 });
  assert.ok(await sheet.locator('.psc-body').evaluate(node => node.scrollWidth <= node.clientWidth), '긴 답변은 줄바꿈');
  await narrow.screenshot({ path:path.join(shots, '11-long-320.png') });
  await narrow.close();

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

  // 같은 판이라도 실제로 받은 권한을 따른다. 연결 실패로는 보던 대본을 지우지 않는다.
  const access = async p_level => db.rpc('erp_sales_parent_set_access', { p_profile_id:LEAD, p_level,
    p_expected:(await db.rpc('erp_sales_parent_access')).grants[0].id });
  const shared = recorder.locator('.psc');
  const reload = () => press(recorder.locator('.ppl-panel'), '스크립트 보기');
  const editing = shared.getByRole('button', { name:/고치기$|지난 판|게시$|되돌리기/ });
  await recorder.route('**/fixture-rpc', route => route.abort());
  await press(shared, '지난 판');
  await shared.getByText(/지난 판 목록을 불러오지 못했습니다/).waitFor();
  await shared.getByText(/직원이 고친 말/).waitFor();
  await recorder.unroute('**/fixture-rpc');
  await access('view');
  await reload();
  await editing.first().waitFor({ state:'detached' });
  await shared.getByText(/직원이 고친 말/).waitFor();
  const draft = '## 2. 약속\n"아직 게시하지 않은 [회사명] 안내"';
  for (const action of [reload, () => press(shared, '게시')]) {
    await access('record');
    await reload();
    await press(shared, '2. 약속 고치기');
    await shared.getByLabel('스크립트 내용').fill(draft);
    await shared.getByLabel('바꾼 이유').fill('초안 확인');
    await access('view');
    await action();
    await shared.getByText(/복사해 두세요/).waitFor();
    assert.equal(await shared.locator('textarea[readonly]').inputValue(), draft);
    assert.equal(await shared.locator('input[readonly]').inputValue(), '초안 확인');
    assert.equal(await editing.count(), 0);
    recorder.once('dialog', dialog => dialog.accept());
    await press(shared, '지금 판 보기');
    await shared.getByText(/직원이 고친 말/).waitFor();
  }
  await access('record');
  await reload();
  await press(shared, '지난 판');
  await press(shared, '1판 보기');
  await shared.getByText(/^1판 ·/).waitFor();
  await recorder.route('**/fixture-rpc', route => route.abort());
  await press(shared, '지금 판 보기');
  await shared.getByText(/지금 판을 불러오지 못했습니다/).waitFor();
  await shared.getByText(/^1판 ·/).waitFor();
  await recorder.unroute('**/fixture-rpc');
  // 실제 격리 DB 응답을 탭 전환 뒤에 전달한다. 회수보다 늦은 허용 응답도 재생한다.
  async function holdRead(key) {
    await recorder.evaluate(key => {
      const app = window.TaejangApp, read = app.rpc;
      app.rpc = async (name, params) => {
        if (name !== 'erp_sales_parent_script') return read(name, params);
        app.rpc = read;
        try { return await read(name, params); }
        finally { await new Promise(resolve => { (window.heldReads ||= {})[key] = resolve; }); }
      };
    }, key);
    await reload();
    await recorder.waitForFunction(key => window.heldReads?.[key], key);
    return () => recorder.evaluate(async key => {
      window.heldReads[key]();
      delete window.heldReads[key];
      await new Promise(requestAnimationFrame);
    }, key);
  }
  for (const level of ['view', null]) {
    const allow = await holdRead('allow');
    await access(level);
    const revoke = await holdRead('revoke');
    await press(shared, '상대가 이렇게 말하면');
    await revoke();
    await allow();
    assert.equal(await editing.count(), 0);
    if (!level) break;
    await shared.getByText(new RegExp('^' + mine + '판 ·')).waitFor();
    await access('record');
    await reload();
    await press(shared, '지난 판');
    await press(shared, '1판 보기');
    await shared.getByText(/^1판 ·/).waitFor();
    await press(shared, '가상 기본 전화');
  }
  await shared.getByRole('alert').filter({ hasText:'권한이 없습니다' }).waitFor();
  assert.equal(await shared.locator('.psc-part, .psc-versions, .psc-tab, .psc-tools button').count(), 0);
  assert.equal(await shared.locator('.psc-stamp').textContent(), '');

  // 열람 권한까지 잃으면 복사용 초안과 변경 사유도 지운다.
  await db.rpc('erp_sales_parent_set_access', { p_profile_id:LEAD, p_level:'record', p_expected:null });
  await press(shared, '다시 시도');
  await press(shared, '전체 고치기');
  await shared.getByLabel('스크립트 내용').fill(draft);
  await shared.getByLabel('바꾼 이유').fill('초안 확인');
  await access('view');
  await reload();
  await shared.getByText(/복사해 두세요/).waitFor();
  await access(null);
  await reload();
  await shared.getByRole('alert').filter({ hasText:'권한이 없습니다' }).waitFor();
  assert.equal(await shared.locator('textarea, input, .psc-editor, .psc-part, .psc-tools button').count(), 0);

  // 지난 판과 편집 중인 두 번째 탭에서도 읽는 부분만 현재 회사에 맞춘다.
  await ops.setViewportSize({ width:1500, height:800 });
  await other('# 첫 탭\n"첫 통화 [회사명]"\n# 둘째 탭\n## 응답\n- 문의: "[회사명] 안내입니다."\n## 약속\n"미정"');
  await press(panel, '스크립트 보기');
  await press(box, '지난 판');
  await press(box, '1판 보기');
  await box.getByText(/^1판 ·/).waitFor();
  await pick('가상 미회신사 07');
  await box.locator('.psc-say').filter({ hasText:'가상 미회신사 07' }).waitFor();
  assert.equal((await db.rpc('erp_sales_parent_script', { p_version:1 })).body, TEXT);
  await press(box, '지금 판 보기');
  await press(box, '둘째 탭');
  await press(box, '약속 고치기');
  await area.fill(draft);
  await area.evaluate(node => node.setSelectionRange(3, 6));
  await pick('가상 미회신사 08');
  const answer = box.locator('.psc-reply');
  await answer.filter({ hasText:'가상 미회신사 08' }).waitFor();
  const search = ops.locator('.ppl-search [name=search]');
  await search.fill('검색에 없는 회사');
  await answer.filter({ hasText:'[회사명]' }).waitFor();
  await ops.setViewportSize({ width:390, height:760 });
  await ops.locator('.psc.is-sheet').waitFor();
  const closeBox = await box.getByRole('button', { name:'닫기', exact:true }).boundingBox();
  assert.ok(closeBox.x >= 0 && closeBox.x + closeBox.width <= 390, '검색 0건도 닫기 버튼이 화면 안에 있다');
  ops.once('dialog', dialog => dialog.dismiss());
  await press(box, '닫기');
  assert.equal(await area.inputValue(), draft);
  await ops.setViewportSize({ width:1500, height:800 });
  await ops.locator('.psc:not(.is-sheet)').waitFor();
  const renamed = (await db.rpc('erp_sales_parent_list')).items.find(row => row.name === '가상 미회신사 08');
  await db.rpc('erp_sales_parent_save', { p_id:renamed.id, p_revision:renamed.revision, p_data:{ ...renamed, name:'가상 변경사 08' } });
  await search.fill('가상 미회신사 08');
  await panel.getByRole('heading', { name:'가상 변경사 08' }).waitFor();
  await answer.filter({ hasText:'가상 변경사 08' }).waitFor();
  assert.deepEqual(await area.evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), [draft,3,6]);
  ops.once('dialog', dialog => dialog.accept());
  await press(box, '응답 고치기');
  assert.equal(await area.inputValue(), '## 응답\n- 문의: "[회사명] 안내입니다."');

  // 화면을 줄여도 상세와 대본이 함께 보이며 목록으로 돌아갈 때 초안 폐기를 확인한다.
  await area.fill(draft);
  await ops.setViewportSize({ width:390, height:760 });
  await ops.locator('.psc.is-sheet').waitFor();
  await panel.getByRole('heading', { name:'가상 변경사 08' }).waitFor();
  ops.once('dialog', dialog => dialog.dismiss());
  await press(panel, '목록으로');
  assert.equal(await area.inputValue(), draft);
  ops.once('dialog', dialog => dialog.accept());
  await press(panel, '목록으로');
  await box.waitFor({ state:'detached' });
  await ops.locator('.ppl-left').waitFor();
  assert.deepEqual(errors, []);
  console.log('ok - 통화 스크립트 보기·항목 고치기·게시·충돌·되돌리기, 띄운 채 통화 기록, 390 화면');
} finally { await browser.close(); server.close(); await db.close(); }
