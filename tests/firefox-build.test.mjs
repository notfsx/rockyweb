// The Firefox build layer: the manifest it writes and the background script order.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EXT_DIR } from '../scripts/load-shared.mjs';
import { backgroundScripts, firefoxManifest, buildFirefox, GECKO_ID, MIN_FIREFOX, FIREFOX_NAME } from '../scripts/build-firefox.mjs';

const chrome = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));

test('background scripts: the importScripts() list, in order, then background.js', () => {
  const list = backgroundScripts();
  assert.ok(list.length >= 5);
  assert.equal(list[0], 'shared/constants.js', 'constants first: every other file reads them');
  const m = firefoxManifest(chrome);
  assert.deepEqual(m.background, { scripts: [...list, 'background.js'] });
  assert.equal(new Set(m.background.scripts).size, m.background.scripts.length, 'no duplicates');
});

test('background scripts: a missing file or no importScripts() call stops the build', () => {
  assert.throws(() => backgroundScripts("importScripts('shared/constants.js', 'shared/not-there.js');"), /missing file: shared\/not-there\.js/);
  assert.throws(() => backgroundScripts('self.x = 1;'), /no importScripts/);
});

test('Firefox manifest: gecko settings, name limit, Chrome-only keys removed', () => {
  const m = firefoxManifest(chrome);
  assert.deepEqual(m.browser_specific_settings, {
    gecko: { id: GECKO_ID, strict_min_version: MIN_FIREFOX, data_collection_permissions: { required: ['none'] } }
  });
  assert.equal(GECKO_ID, 'rockyweb@notfsx', 'the add-on ID never changes once listed');
  assert.equal(m.name, FIREFOX_NAME);
  assert.ok(m.name.length <= 45, `addons.mozilla.org allows 45 characters: ${m.name.length}`);
  assert.equal(m.minimum_chrome_version, undefined);
  assert.equal(m.background.service_worker, undefined);
  assert.ok(!(m.optional_permissions || []).includes('background'));
});

test('Firefox manifest: everything else is the Chrome manifest, unchanged', () => {
  const m = firefoxManifest(chrome);
  for (const key of ['manifest_version', 'version', 'description', 'permissions', 'host_permissions', 'content_scripts', 'declarative_net_request', 'web_accessible_resources', 'action', 'options_ui', 'icons', 'commands']) {
    assert.deepEqual(m[key], chrome[key], key);
  }
  assert.equal(chrome.background.service_worker, 'background.js', 'the Chrome manifest itself is not touched');
  assert.equal(chrome.name.startsWith('Rockyweb'), true);
});

test('buildFirefox: copies the extension and writes only the manifest differently', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-ffbuild-'));
  try {
    buildFirefox(out);
    const written = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
    assert.deepEqual(written, firefoxManifest(chrome));
    for (const f of ['background.js', 'content.js', 'popup.html', 'shared/report.js', 'rules/ads.json']) {
      assert.deepEqual(fs.readFileSync(path.join(out, f)), fs.readFileSync(path.join(EXT_DIR, f)), f);
    }
    assert.equal(fs.existsSync(path.join(out, '_metadata')), false);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
