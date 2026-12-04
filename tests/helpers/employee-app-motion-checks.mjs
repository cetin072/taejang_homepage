import assert from 'node:assert/strict';
import path from 'node:path';

async function checkFeedback(page) {
  const list = page.getByRole('list').filter({ has: page.locator('#note-attendance') });
  const items = list.getByRole('listitem');
  assert.equal(await items.count(), 2);
  assert.deepEqual(await items.locator('time').allTextContents(), ['2026.10', '2026.09']);
  assert.equal(await list.getByRole('button').count(), 0);
  assert.equal(await list.locator('[data-comparison], .is-flipping').count(), 0);
  for (const item of await items.all()) {
    assert.equal(await item.isVisible(), true);
    assert.equal(await item.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  }
  return items.allInnerTexts();
}

export async function exerciseScrollTriggeredCards(page) {
  const notes = await checkFeedback(page);
  await page.locator('#note-notice').scrollIntoViewIfNeeded();
  assert.deepEqual(await checkFeedback(page), notes);
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  assert.deepEqual(await checkFeedback(page), notes);
}

export async function exerciseMotion(page, output, assertLayout) {
  const notes = await checkFeedback(page);
  for (const media of [
    { media: 'screen', reducedMotion: 'reduce' },
    { media: 'print', reducedMotion: 'no-preference' },
    { media: 'screen', reducedMotion: 'no-preference' }
  ]) {
    await page.emulateMedia(media);
    assert.deepEqual(await checkFeedback(page), notes);
    await assertLayout(page, 'feedback-' + media.media + '-' + media.reducedMotion);
  }
  await page.screenshot({ path: path.join(output, 'employee-app-feedback.png'), fullPage: true });
}
