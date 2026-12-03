#!/usr/bin/env node
// Builds the store packages, each with manifest.json at the root of the zip (runs verify first):
//   node scripts/package.mjs                     dist/rockyweb-chrome-<version>.zip from ./extension
//   node scripts/package.mjs --target firefox    dist/rockyweb-firefox-<version>.zip from build/firefox
//   node scripts/package.mjs --target all        both
// Zips are byte-identical between builds of the same files.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { EXT_DIR } from './load-shared.mjs';
import { buildFirefox } from './build-firefox.mjs';

const ROOT = path.resolve(EXT_DIR, '..');
const arg = process.argv.indexOf('--target');
const target = arg > 0 ? process.argv[arg + 1] : 'chrome';
if (!['chrome', 'firefox', 'all'].includes(target)) throw new Error(`unknown target: ${target}`);

execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'verify.mjs')], { stdio: 'inherit' });

const SKIP = new Set(['_metadata', '.DS_Store', 'Thumbs.db', '.git']);

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (SKIP.has(e.name) || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Fixed timestamp (2026-01-01) keeps the zip byte-identical between builds.
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

function zipDir(srcDir, outFile) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const file of walk(srcDir)) {
    const name = Buffer.from(path.relative(srcDir, file).split(path.sep).join('/'));
    const data = fs.readFileSync(file);
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const stored = deflated.length >= data.length;
    const body = stored ? data : deflated;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, body);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0, 8);
    cen.writeUInt16LE(stored ? 0 : 8, 10);
    cen.writeUInt16LE(DOS_TIME, 12);
    cen.writeUInt16LE(DOS_DATE, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(body.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += local.length + name.length + body.length;
  }

  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, Buffer.concat([...locals, centralBuf, end]));
  console.log(`wrote ${path.relative(ROOT, outFile)} (${central.length / 2} files, ${(fs.statSync(outFile).size / 1024).toFixed(0)} KB)`);
}

const outDir = path.join(ROOT, 'dist');
const version = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8')).version;
if (target === 'chrome' || target === 'all') zipDir(EXT_DIR, path.join(outDir, `rockyweb-chrome-${version}.zip`));
if (target === 'firefox' || target === 'all') zipDir(buildFirefox(), path.join(outDir, `rockyweb-firefox-${version}.zip`));
