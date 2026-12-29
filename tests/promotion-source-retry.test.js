const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function readFunction(file, signature) {
  const source = fs.readFileSync(path.join(__dirname, '../app/assets', file), 'utf8');
  const start = source.indexOf(signature);
  assert.ok(start >= 0);
  return source.slice(start, source.indexOf('\n  }', start) + 4);
}

for (const operations of [false, true]) {
  const save = operations ? 'save_operations_promotion_draft' : 'save_promotion_draft';
  const next = operations ? 'queue_operations_owned_promotion' : 'submit_promotion_revision';
  test(`${save} retries the same draft and blocks ${next} until source succeeds`, async () => {
    const calls = [];
    const alerts = [];
    let attempts = 0;
    let slugs = 0;
    const api = {
      async rpc(name, args) {
        calls.push([name, args]);
        if (name === save) return { content_id: args.p_content_id || 'draft-1' };
        if (name === 'set_promotion_link_source' && ++attempts === 1) throw new Error('offline');
      }
    };
    const form = {
      title: { value: 'Title', isConnected: true }, body: { value: 'Body' },
      external: { value: 'https://example.org/article' }, type: { value: 'external_content' },
      media: [], numberOrAmount: { value: 'no' }, date: { value: '' },
      syncSaving() {}, canDirectPublish: () => true
    };
    const context = vm.createContext({
      app: () => api, rpcWrapped: false, window: { alert: message => alerts.push(message) },
      activeLinkContext: () => ({ selector: { value: 'external' }, urlInput: form.external }),
      route: () => operations ? 'operations_manager' : 'promotion_staff',
      can: () => operations, directBlogPost: () => null, makeSlug: () => 'slug-' + ++slugs,
      summaryFromBody: body => body, openPromotion() {}, editingContentId: null
    });
    vm.runInContext(readFunction('issue-181-promotion-live-ux.js', 'function installRpcSourcePersistence()')
      + '\ninstallRpcSourcePersistence();\n'
      + readFunction('phase-c-workspace-v2.js', 'async function savePromotion('), context);
    const retry = () => context.savePromotion(form, operations ? 'publish' : true, null);
    await retry();
    assert.deepEqual(calls.map(([name]) => name), [save, 'set_promotion_link_source']);
    assert.equal(form.savedContentId, 'draft-1');
    assert.equal(form.savedSlug, 'slug-1');
    assert.equal(form.saving, false);
    assert.match(alerts[0], /출처/);
    await retry();
    assert.deepEqual(calls.map(([name]) => name), [save, 'set_promotion_link_source', save, 'set_promotion_link_source', next]);
    assert.equal(calls[2][1].p_slug, 'slug-1');
    for (const [, args] of calls.slice(1)) assert.equal(args.p_content_id, 'draft-1');
    assert.equal(calls[3][1].p_link_source_type, 'external');
    assert.equal(alerts.length, 1);
  });
}
