import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
try {
  const page = await browser.newPage({ timezoneId: 'UTC' });
  await page.setContent('<main id="dashboard-main"></main>');
  await page.addStyleTag({ path: 'app/assets/dashboard-shell.css' });
  await page.addScriptTag({ path: 'app/assets/dashboard-shell.js' });
  async function render(time, role = 'operations_manager', simulated = false) {
    await page.clock.setFixedTime(new Date(time));
    return page.evaluate(async ({ role, simulated }) => {
      window.TaejangApp = {
        getRoute: () => role,
        rpc: async () => ({ review_items: [] }),
        getAccessContext: () => ({ role_simulation: { active: simulated } })
      };
      await window.TaejangDashboard.render();
      const cards = document.querySelectorAll('[aria-label="세무 일정"]');
      if (cards.length > 1) throw Error('Duplicate reminder');
      return cards[0]?.innerText || '';
    }, { role, simulated });
  }
  assert.equal(await render('2026-12-14T14:59Z'), '');
  assert.match(await render('2026-12-14T15:00Z'), /연말정산 준비/);
  assert.match(await render('2027-01-04'), /부가세 확정신고/);
  assert.match(await render('2027-01-22'), /D-3 · 부가세/);
  assert.match(await render('2027-01-25'), /오늘 확인 · 부가세/);
  assert.doesNotMatch(await render('2027-01-26'), /부가세/);
  assert.match(await render('2027-02-05'), /환급·추가납부/);
  assert.match(await render('2027-03-01'), /지급명세서.*법인세/s);
  assert.match(await render('2027-04-26'), /오늘 확인 · 부가세 예정신고.*법인지방소득세/s);
  assert.equal(await render('2027-05-10'), '');
  assert.match(await render('2027-08-31'), /중간예납/);
  assert.match(await render('2028-10-25'), /예정신고/);
  for (const role of ['promotion_lead', 'department_lead', 'ceo']) {
    assert.equal(await render('2027-01-25', role), '');
  }
  assert.equal(await render('2027-01-25', 'operations_manager', true), '');
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await render('2027-04-23');
    assert.ok(await page.locator('[aria-label="세무 일정"]').evaluate(el =>
      el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
  }
} finally {
  await browser.close();
}
