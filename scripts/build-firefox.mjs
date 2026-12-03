#!/usr/bin/env node
// Builds build/firefox/ from ./extension: the same files, with a Firefox manifest. The Chrome extension
// in ./extension is never changed, so its install, package, settings and upgrade path stay as they are.
//
// What differs for Firefox, and why:
// - background: Firefox has no extension service workers; it runs the same files as an event page
//   ("scripts"), listed in the order background.js would load them with importScripts().
// - browser_specific_settings.gecko: the add-on ID (permanent once published on addons.mozilla.org),
//   the minimum version, and data_collection_permissions "none" (required by AMO for new add-ons).
// - optional "background" permission: Chrome only (starting the browser at sign-in for on-device AI,
//   which Firefox does not have), so it is left out.
// - name: shorter, for the 45-character limit on addons.mozilla.org.
// - minimum_chrome_version: Chrome only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXT_DIR } from './load-shared.mjs';

const ROOT = path.resolve(EXT_DIR, '..');
export const FIREFOX_DIR = path.join(ROOT, 'build', 'firefox');
export const GECKO_ID = 'rockyweb@notfsx';
// 128 brought scripting world "MAIN", 140 data_collection_permissions on desktop and 142 on Android
// (web-ext lint checks against both). Firefox 140 ESR is past its end of life.
export const MIN_FIREFOX = '142.0';
// addons.mozilla.org allows 45 characters; the Chrome name is longer.
export const FIREFOX_NAME = 'Rockyweb: Cookie Banners, Ads and Trackers';
const SKIP = new Set(['_metadata', '.DS_Store', 'Thumbs.db']);

// The files background.js imports, in order, read from its importScripts() call.
export function backgroundScripts(src = fs.readFileSync(path.join(EXT_DIR, 'background.js'), 'utf8')) {
  const call = /importScripts\(([\s\S]*?)\);/.exec(src);
  if (!call) throw new Error('background.js: no importScripts() call found');
  const files = [...call[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  for (const f of files) if (!fs.existsSync(path.join(EXT_DIR, f))) throw new Error(`background.js imports a missing file: ${f}`);
  return files;
}

export function firefoxManifest(chrome) {
  const m = JSON.parse(JSON.stringify(chrome));
  m.name = FIREFOX_NAME;
  delete m.minimum_chrome_version;
  m.background = { scripts: [...backgroundScripts(), 'background.js'] };
  const optional = (m.optional_permissions || []).filter((p) => p !== 'background');
  if (optional.length) m.optional_permissions = optional;
  else delete m.optional_permissions;
  m.browser_specific_settings = {
    gecko: { id: GECKO_ID, strict_min_version: MIN_FIREFOX, data_collection_permissions: { required: ['none'] } }
  };
  return m;
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (SKIP.has(e.name) || e.name.startsWith('.')) continue;
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b);
    else fs.copyFileSync(a, b);
  }
}

export function buildFirefox(outDir = FIREFOX_DIR) {
  fs.rmSync(outDir, { recursive: true, force: true });
  copyDir(EXT_DIR, outDir);
  const chrome = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(firefoxManifest(chrome), null, 2)}\n`);
  return outDir;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = buildFirefox(process.argv[2] ? path.resolve(process.argv[2]) : FIREFOX_DIR);
  console.log(`built ${path.relative(ROOT, dir) || dir} for Firefox ${MIN_FIREFOX}+ (${GECKO_ID})`);
}
