#!/usr/bin/env node
// Opens built store zips and checks what a reviewer will see: manifest.json at the root, the expected
// version, every file the manifest and the pages refer to, the permissions, and no development files.
//   node scripts/inspect-package.mjs dist/rockyweb-chrome-1.3.0.zip dist/rockyweb-firefox-1.3.0.zip
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Reads a zip's central directory and inflates each entry (stored or deflated only).
export function readZip(file) {
  const buf = fs.readFileSync(file);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error(`${file}: not a zip`);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error(`${file}: bad central directory`);
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const lNameLen = buf.readUInt16LE(local + 26);
    const lExtraLen = buf.readUInt16LE(local + 28);
    const start = local + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + size);
    entries.set(name, method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

const DEV_FILE = /(^|\/)(tests?|docs|scripts|store|assets|node_modules|build|dist|_metadata|\.github)\/|\.(md|map|ts|mjs|zip|pem|crx|log)$|(^|\/)(package(-lock)?\.json|\.DS_Store|Thumbs\.db)$/i;

export function inspect(file, { version } = {}) {
  const files = readZip(file);
  const problems = [];
  const names = [...files.keys()];
  if (!files.has('manifest.json')) return { file, problems: ['no manifest.json at the root of the zip'], names };
  const m = JSON.parse(files.get('manifest.json').toString('utf8'));
  if (version && m.version !== version) problems.push(`version ${m.version}, expected ${version}`);
  const want = new Set();
  const add = (f, from) => { if (f) want.add(JSON.stringify([f.replace(/^\//, ''), from])); };
  for (const f of Object.values(m.icons || {})) add(f, 'icons');
  for (const f of Object.values((m.action && m.action.default_icon) || {})) add(f, 'action.default_icon');
  add(m.action && m.action.default_popup, 'action.default_popup');
  add(m.options_ui && m.options_ui.page, 'options_ui.page');
  add(m.background && m.background.service_worker, 'background.service_worker');
  for (const f of (m.background && m.background.scripts) || []) add(f, 'background.scripts');
  for (const cs of m.content_scripts || []) for (const f of [...(cs.js || []), ...(cs.css || [])]) add(f, 'content_scripts');
  for (const r of (m.declarative_net_request && m.declarative_net_request.rule_resources) || []) add(r.path, 'declarative_net_request');
  for (const w of m.web_accessible_resources || []) for (const f of w.resources || []) add(f, 'web_accessible_resources');
  // Pages: their scripts, styles and images; service worker: importScripts.
  for (const [name, data] of files) {
    const text = /\.(html|js|css)$/.test(name) ? data.toString('utf8') : '';
    const dir = path.posix.dirname(name);
    const rel = (f) => path.posix.normalize(path.posix.join(dir === '.' ? '' : dir, f));
    if (name.endsWith('.html')) for (const x of text.matchAll(/(?:src|href)="([^":#?]+)"/g)) add(rel(x[1]), name);
    if (name === (m.background && m.background.service_worker)) {
      const call = /importScripts\(([\s\S]*?)\);/.exec(text);
      if (call) for (const x of call[1].matchAll(/'([^']+)'/g)) add(x[1], `${name} importScripts`);
    }
    if (name.endsWith('.css')) for (const x of text.matchAll(/url\(([^)'"]+|'[^']+'|"[^"]+")\)/g)) { const u = x[1].replace(/['"]/g, ''); if (!/^(data:|https?:|#)/.test(u)) add(rel(u), name); }
  }
  for (const s of want) { const [f, from] = JSON.parse(s); if (!files.has(f)) problems.push(`missing ${f} (from ${from})`); }
  for (const n of names) if (DEV_FILE.test(n)) problems.push(`development or test file shipped: ${n}`);
  if (names.some((n) => n.includes('\\'))) problems.push('backslashes in entry names');
  return {
    file,
    name: m.name,
    version: m.version,
    manifestVersion: m.manifest_version,
    background: m.background,
    permissions: m.permissions || [],
    optionalPermissions: m.optional_permissions || [],
    hostPermissions: m.host_permissions || [],
    gecko: m.browser_specific_settings && m.browser_specific_settings.gecko,
    files: names.length,
    bytes: fs.statSync(file).size,
    referenced: new Set([...want].map((s) => JSON.parse(s)[0])).size,
    problems
  };
}

if (process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join('scripts', 'inspect-package.mjs'))) {
  const zips = process.argv.slice(2);
  if (!zips.length) { console.error('usage: node scripts/inspect-package.mjs <zip> [...]'); process.exit(2); }
  const expected = JSON.parse(fs.readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8')).version;
  let bad = 0;
  for (const z of zips) {
    const r = inspect(z, { version: expected });
    console.log(`${r.problems.length ? '✗' : '✓'} ${path.basename(z)}: ${r.name || '?'} ${r.version || '?'} (MV${r.manifestVersion}), ${r.files} files, ${(r.bytes / 1024).toFixed(0)} KB, ${r.referenced} referenced files present`);
    if (r.version) {
      console.log(`    background: ${JSON.stringify(r.background)}`);
      console.log(`    permissions: ${r.permissions.join(', ')}; optional: ${r.optionalPermissions.join(', ') || 'none'}; hosts: ${r.hostPermissions.join(', ')}`);
      if (r.gecko) console.log(`    gecko: ${JSON.stringify(r.gecko)}`);
    }
    for (const p of r.problems) console.log(`    ${p}`);
    if (r.problems.length) bad++;
  }
  process.exit(bad ? 1 : 0);
}
