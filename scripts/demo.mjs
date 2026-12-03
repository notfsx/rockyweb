#!/usr/bin/env node
// Records docs/demo.gif for the README: a clean browser profile, a labelled demo page served locally,
// and the real extension UI. Shows a cookie choice being honoured, the choice surviving a reload,
// and an element hidden and brought back. Needs Playwright's Chromium. Not part of the extension.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { EXT_DIR } from './load-shared.mjs';
import { encodeGif } from './gif.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = path.resolve(EXT_DIR, '..');
const OUT = path.join(ROOT, 'docs', 'demo.gif');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (file) => fs.readFileSync(file).toString('base64');

// ---- the demo page: labelled as a demo, a cookie banner whose biggest button accepts, and a box to hide.
const DEMO = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Demo page</title><style>
  body { margin: 0; font: 16px/1.6 Georgia, "Times New Roman", serif; color: #2a2420; background: #fbf8f3; }
  .label { padding: 7px 16px; background: #2a2420; color: #fbf8f3; font: 13px/1.4 "Segoe UI", system-ui, sans-serif; text-align: center; }
  .label b { color: #e0975a; }
  header { padding: 14px 40px 10px; border-bottom: 3px double #2a2420; text-align: center; font-size: 34px; font-weight: 700; }
  main { display: grid; grid-template-columns: 1fr 230px; gap: 40px; max-width: 900px; margin: 0 auto; padding: 22px 40px; }
  h1 { font-size: 28px; line-height: 1.2; margin: 0 0 10px; }
  .saved { font: 13px/1.4 "Segoe UI", system-ui, sans-serif; padding: 8px 12px; border-radius: 6px; background: #efe8dc; color: #4a4038; margin-bottom: 14px; }
  .saved b { color: #2a2420; }
  .promo { padding: 16px; border: 2px dashed #a0522d; border-radius: 6px; background: #fff4e8; font-size: 15px; }
  .promo b { display: block; font-size: 18px; margin-bottom: 4px; }
  .cookie { position: fixed; left: 24px; right: 24px; bottom: 24px; padding: 16px 20px; background: #fff; border: 1px solid #e2d9cc; border-radius: 6px;
    box-shadow: 0 8px 30px rgba(0,0,0,.18); font-size: 14px; display: flex; gap: 10px; align-items: center; }
  .cookie p { flex: 1; margin: 0; }
  .cookie button { padding: 8px 12px; border-radius: 4px; border: 1px solid #cfc5b8; background: #fff; font: 13px Georgia, serif; color: #5d5148; }
  .cookie button.big { padding: 11px 22px; font-size: 16px; background: #2a2420; color: #fff; border-color: #2a2420; }
</style></head><body>
<div class="label"><b>Demo page</b> made for this recording, served from this computer. Not a real website.</div>
<header>The Daily Bark</header>
<main><article>
  <div class="saved" id="saved">This site has <b>no cookie choice saved</b> yet.</div>
  <h1>Spaniel returns tennis ball, only slightly damp</h1>
  ${'<p>Witnesses described the return as prompt and courteous. The ball was dropped at the owner\'s feet and nudged once, for emphasis.</p>'.repeat(3)}
</article>
<aside><div class="promo" id="promo"><b>Join the Bark Club</b>Treats every week. Sign up now, it only takes a minute.</div></aside></main>
<script>
  var KEY = 'demo-consent';
  var WORDS = { all: 'all cookies, including advertising', necessary: 'necessary cookies only' };
  function show(v) { document.getElementById('saved').innerHTML = v ? 'Choice saved by this site: <b>' + WORDS[v] + '</b>.' : 'This site has <b>no cookie choice saved</b> yet.'; }
  function choose(v) { localStorage.setItem(KEY, v); document.getElementById('cookies').remove(); show(v); }
  var saved = localStorage.getItem(KEY);
  show(saved);
  if (!saved) setTimeout(function () {
    document.body.insertAdjacentHTML('beforeend', '<div class="cookie" id="cookies" role="dialog" aria-label="Cookies"><p>We use cookies to personalise content and ads and to analyse our traffic.</p>' +
      '<button onclick="choose(\\'necessary\\')">Reject non-essential cookies</button>' +
      '<button class="big" onclick="choose(\\'all\\')">Accept all cookies</button></div>');
  }, 500);
</script>
</body></html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(DEMO);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const HOST = 'thedailybark.example';
const SITE = `http://${HOST}:${PORT}/`;

// A clean profile, thrown away afterwards.
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rockyweb-demo-'));
const context = await chromium.launchPersistentContext(userDir, {
  headless: true,
  channel: 'chromium',
  args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`, '--host-resolver-rules=MAP * 127.0.0.1', '--no-proxy-server']
});

const W = 880;
const PAGE = { w: 840, h: 430 };
const frames = [];

try {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  const extId = new URL(sw.url()).host;
  for (const p of context.pages()) if (p.url().includes('#welcome')) await p.close();
  const ext = await context.newPage();
  await ext.goto(`chrome-extension://${extId}/options.html`);
  const msg = (action, payload) => ext.evaluate(([a, p]) => chrome.runtime.sendMessage({ action: a, payload: p }), [action, payload]);
  const A = await ext.evaluate(() => window.RockyShared.ACTIONS);
  // The corner note after an answered banner is off for new installs; it makes the answer visible here.
  await msg(A.SET_GLOBAL_CUSTOM_OPTION, { key: 'showToastBadge', value: true }).catch(() => {});

  const web = await context.newPage();
  await web.setViewportSize({ width: PAGE.w, height: PAGE.h });
  const tabId = async () => ext.evaluate((u) => chrome.tabs.query({}).then((ts) => ts.find((t) => (t.url || '').startsWith(u)).id), SITE);
  const popup = async (query, height) => {
    const id = await tabId();
    const p = await context.newPage();
    await p.setViewportSize({ width: 340, height });
    await p.goto(`chrome-extension://${extId}/popup.html?tabId=${id}${query}`);
    await sleep(700);
    const buf = await p.screenshot({ fullPage: true });
    await p.close();
    return buf;
  };

  // 1. Rockyweb switched off for this site: the banner waits, accept first.
  await msg(A.SET_SITE_TIER, { siteKey: HOST, tier: 'off' });
  await web.goto(SITE);
  await web.waitForSelector('#cookies');
  await sleep(300);
  frames.push({ caption: 'A demo page, with Rockyweb switched off for it. The biggest button accepts every cookie.', page: await web.screenshot(), ms: 3200 });

  // 2. Back on: the popup shows the cookie choice (necessary only, the default).
  await msg(A.RESET_SITE_PROFILE, { siteKey: HOST });
  frames.push({ caption: 'Switch Rockyweb on. Your cookie choice, the default: necessary and functional only.', page: await web.screenshot(), popup: await popup('&view=advanced', 330), ms: 3600 });

  // 3. Load the page fresh: Rockyweb answers with that choice.
  await web.evaluate(() => localStorage.clear());
  await web.goto(SITE);
  await web.waitForFunction(() => !document.getElementById('cookies') && /necessary/.test(document.getElementById('saved').textContent), null, { timeout: 15000 });
  await sleep(900);
  frames.push({ caption: 'Fresh visit: Rockyweb pressed "Reject non-essential cookies" for you, never "Accept all".', page: await web.screenshot(), ms: 3600 });

  // 4. Reload: the site remembers the refusal.
  await web.reload();
  await sleep(1500);
  frames.push({ caption: 'Reload: the site kept the refusal. No banner this time, so nothing for Rockyweb to answer.', page: await web.screenshot(), popup: await popup('', 250), ms: 3400 });

  // 5 to 7. Hide the promo box with the element picker, then undo.
  await web.bringToFront();
  await ext.evaluate((t) => chrome.tabs.sendMessage(t, { action: 'startElementPicker', payload: {} }, { frameId: 0 }), await tabId());
  await sleep(300);
  const box = await web.locator('#promo').boundingBox();
  // The box's own padding, so the picker offers the whole box rather than its title.
  const spot = { x: box.x + 6, y: box.y + box.height - 6 };
  await web.mouse.move(spot.x, spot.y, { steps: 4 });
  await sleep(400);
  frames.push({ caption: 'Something in the way? Open the element picker and point at it.', page: await web.screenshot(), ms: 2800 });
  await web.mouse.click(spot.x, spot.y);
  await sleep(600);
  frames.push({ caption: 'Click: hidden on this site, and listed so you can bring it back.', page: await web.screenshot(), ms: 2800 });
  await web.keyboard.press('Control+z');
  await sleep(600);
  frames.push({ caption: 'Ctrl+Z (Cmd+Z on a Mac) undoes it. Esc when you are done.', page: await web.screenshot(), ms: 3000 });
  await web.keyboard.press('Escape');

  // ---- compose each frame (caption bar, a plain browser frame, optional popup) and read its pixels.
  const font = (w) => `@font-face { font-family: L; font-weight: ${w}; src: url(data:font/woff2;base64,${b64(path.join(EXT_DIR, 'ui', 'fonts', `lexend-deca-${w}.woff2`))}); }`;
  const img = (buf) => `data:image/png;base64,${buf.toString('base64')}`;
  const logo = `data:image/png;base64,${b64(path.join(EXT_DIR, 'icons', 'icon-32.png'))}`;
  const CSS = `${font(400)} ${font(500)} * { box-sizing: border-box; } body { margin: 0; width: ${W}px; background: #1f1914; font-family: L, sans-serif; }
    .cap { display: flex; align-items: center; gap: 12px; height: 64px; padding: 0 20px; color: #f3e9dc; font-size: 17px; line-height: 1.3; }
    .cap img { width: 24px; height: 24px; } .n { margin-left: auto; color: rgba(196,173,150,.8); font-size: 13px; }
    .win { position: relative; margin: 0 20px 20px; border-radius: 10px; overflow: hidden; background: #35363a; }
    .bar { height: 34px; display: flex; align-items: center; gap: 10px; padding: 0 12px; color: #e8eaed; font-size: 13px; }
    .omni { flex: 1; height: 24px; display: flex; align-items: center; padding: 0 12px; border-radius: 12px; background: #202124; color: #c4c7c5; }
    .page { display: block; width: ${PAGE.w}px; }
    .popup { position: absolute; top: 38px; right: 10px; width: 300px; border-radius: 8px; box-shadow: 0 10px 30px rgba(0,0,0,.5); }`;
  const composer = await context.newPage();
  const H = 64 + 34 + PAGE.h + 20;
  await composer.setViewportSize({ width: W, height: H });
  const rgbaFrames = [];
  for (const [i, f] of frames.entries()) {
    await composer.setContent(`<!doctype html><html><head><style>${CSS}</style></head><body>
      <div class="cap"><img src="${logo}" alt=""><span>${f.caption}</span><span class="n">${i + 1}/${frames.length}</span></div>
      <div class="win"><div class="bar"><img src="${logo}" alt="" width="16" height="16"><div class="omni">${HOST}</div></div>
      <img class="page" src="${img(f.page)}" alt="">${f.popup ? `<img class="popup" src="${img(f.popup)}" alt="">` : ''}</div></body></html>`);
    await composer.evaluate(() => document.fonts.ready);
    await sleep(100);
    const png = await composer.screenshot({ clip: { x: 0, y: 0, width: W, height: H } });
    // Decode through a canvas to get raw pixels.
    const data = await composer.evaluate(async (src) => {
      const im = new Image();
      im.src = src;
      await im.decode();
      const c = document.createElement('canvas');
      c.width = im.width; c.height = im.height;
      const g = c.getContext('2d');
      g.drawImage(im, 0, 0);
      const px = g.getImageData(0, 0, c.width, c.height).data;
      let s = '';
      for (let k = 0; k < px.length; k += 0x8000) s += String.fromCharCode.apply(null, px.subarray(k, k + 0x8000));
      return btoa(s);
    }, img(png));
    rgbaFrames.push({ rgba: Buffer.from(data, 'base64'), delayMs: f.ms });
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const gif = encodeGif(rgbaFrames, W, H);
  fs.writeFileSync(OUT, gif);
  console.log(`wrote ${path.relative(ROOT, OUT)} (${frames.length} frames, ${W}x${H}, ${(gif.length / 1024).toFixed(0)} KB)`);
} finally {
  await context.close();
  server.close();
  fs.rmSync(userDir, { recursive: true, force: true });
}
