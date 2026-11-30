'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Evaluate the same registry and composer used by the app. Tests should not
// require another hand-maintained menu list in the composer source.
function loadNavigationContract() {
  const root = path.resolve(__dirname, '../..');
  const window = {};
  const document = { readyState: 'loading', addEventListener() {} };
  const context = { window, document };
  for (const file of ['platform-navigation-registry.js', 'role-navigation-priority.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(root, 'app/assets', file), 'utf8'), context, { filename: file });
  }
  const registry = window.TaejangPlatformNavigationRegistry;
  const navigation = window.TaejangRoleNavigationPriority;
  const plain = value => JSON.parse(JSON.stringify(value));
  return {
    registry,
    navigation,
    plain,
    order: plain(navigation.MASTER_ORDER),
    sections: plain(navigation.MASTER_SECTIONS)
  };
}

module.exports = { loadNavigationContract };
