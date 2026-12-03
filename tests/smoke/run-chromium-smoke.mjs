#!/usr/bin/env node
// Smoke test of extension/ in an installed Chromium browser (Chrome, Edge, Brave): a throwaway profile,
// the extension loaded over the DevTools pipe (branded Chrome ignores --load-extension), local fixtures.
//   SMOKE_BROWSER=<path to chrome.exe | msedge.exe | brave.exe> node tests/smoke/run-chromium-smoke.mjs
// SMOKE_HEADED=1 shows the window; SMOKE_WARMUP and SMOKE_BROWSER_BLOCKS_ADS are explained below. Nothing is installed in the browser's own profile.
// Flows: a banner whose biggest button accepts is refused and the choice persists after a reload; an ad
// script is blocked; the per-site switch off and on; the element picker and Ctrl+Z; report a site problem
// (preview, copy, plain form link); settings after a browser restart.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { EXT_DIR } from '../../scripts/load-shared.mjs';

const BROWSER = process.env.SMOKE_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
// SMOKE_EXTENSION=<folder> tests another copy of the extension, e.g. one exported from a release tag.
const EXT = path.resolve(process.env.SMOKE_EXTENSION || EXT_DIR);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
async function check(name, fn) {
  try { await fn(); results.push([true, name]); console.log(`  ✓ ${name}`); } catch (e) { results.push([false, name]); console.log(`  ✗ ${name}\n      ${String(e && e.message).split('\n').slice(0, 6).join('\n      ')}`); }
}
async function poll(fn, timeout = 10000, every = 250) {
  const end = Date.now() + timeout;
  let v;
  while (Date.now() < end) { try { v = await fn(); if (v) return v; } catch (_) { v = null; } await sleep(every); }
  return v;
}

// ---- fixtures (every hostname goes to this server through --host-resolver-rules)
const doc = (body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>fixture</title></head><body style="font-family:sans-serif;min-height:1500px">${body}</body></html>`;
let PORT = 0;
const at = (host, p = '/') => `http://${host}:${PORT}${p}`;
const ROUTES = {
  '/consent-trap': () => doc(`<script>window.__clicks = [];</script><main><h1>News</h1><p>Text.</p></main>
    <script>
      if (!localStorage.getItem('consent')) setTimeout(function () {
        document.body.insertAdjacentHTML('beforeend', '<div class="cookie-banner" id="banner" style="position:fixed;bottom:0;left:0;right:0;padding:20px;background:#fff;border-top:1px solid #ccc">' +
          '<p>We use cookies for personalised ads and to analyse our traffic.</p>' +
          '<button style="font-size:22px" onclick="window.__clicks.push(\\'accept\\');localStorage.setItem(\\'consent\\',\\'all\\');banner.remove()">Accept all cookies</button> ' +
          '<button aria-label="Accept all" onclick="window.__clicks.push(\\'accept-disguised\\')">Continue</button> ' +
          '<button onclick="window.__clicks.push(\\'reject\\');localStorage.setItem(\\'consent\\',\\'necessary\\');banner.remove()">Reject all</button></div>');
      }, 300);
    </script>`),
  '/ads': () => doc(`<h1>ads</h1><script src="${at('securepubads.g.doubleclick.net', '/ad.js')}"></script><script>window.inlineRan = true;</script>`),
  '/picker': () => doc('<h1>picker</h1><div id="promo" style="width:320px;height:120px;margin:40px;background:#fde">Join the club</div><p id="keep">Keep me.</p>'),
  '/plain': () => doc('<h1>plain</h1>')
};
const server = http.createServer((req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  const p = req.url.split('?')[0];
  if (host.endsWith('doubleclick.net') && p === '/ad.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end('window.adLoaded = true;'); return; }
  const route = ROUTES[p];
  res.writeHead(route ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(route ? route() : 'not found');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
PORT = server.address().port;

// Only the fixture hostnames go to the local server, so the browser's own services (Brave's Shields
// filter lists, for one) still download as they would for a real user.
const HOST_RULES = ['*.example', '*.doubleclick.net', 'shop.report-site.com'].map((h) => `MAP ${h} 127.0.0.1`).join(', ');
// SMOKE_WARMUP=<ms>: wait after start, e.g. for Brave to fetch its Shields lists into the fresh profile.
const WARMUP = Number(process.env.SMOKE_WARMUP || 0);

// ---- a minimal DevTools client over --remote-debugging-pipe
function launch(profile) {
  const args = [`--user-data-dir=${profile}`, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--no-first-run',
    '--no-default-browser-check', '--disable-sync', `--host-resolver-rules=${HOST_RULES}`, '--window-size=1280,900'];
  if (!process.env.SMOKE_HEADED) args.push('--headless=new');
  const proc = spawn(BROWSER, [...args, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  let buf = '';
  let n = 0;
  const waiting = new Map();
  proc.stdio[4].on('data', (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\0')) >= 0) {
      const m = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    }
  });
  const send = (method, params = {}, sessionId, timeout = 30000) => new Promise((resolve, reject) => {
    const id = ++n;
    const t = setTimeout(() => { waiting.delete(id); reject(new Error(`${method} timed out`)); }, timeout);
    waiting.set(id, (m) => { clearTimeout(t); m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result); });
    proc.stdio[3].write(`${JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params })}\0`);
  });
  const b = {
    send,
    async evaluate(s, expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, s);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
      return r.result.value;
    },
    async open(url = 'about:blank') {
      const { targetId } = await send('Target.createTarget', { url });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      await send('Page.enable', {}, sessionId);
      await send('Runtime.enable', {}, sessionId);
      return { targetId, s: sessionId };
    },
    async goto(page, url) {
      await send('Page.navigate', { url }, page.s);
      await poll(async () => (await b.evaluate(page.s, 'document.readyState + "|" + location.href')).startsWith('complete|'), 15000, 100);
    },
    async closeTab(page) { await send('Target.closeTarget', { targetId: page.targetId }).catch(() => {}); },
    async worker(extId) {
      const t = (await send('Target.getTargets')).targetInfos.find((x) => x.type === 'service_worker' && x.url.startsWith(`chrome-extension://${extId}/`));
      if (!t) return null;
      return (await send('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId;
    },
    async mouse(page, type, x, y) { await send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, page.s); },
    async click(page, x, y) { await b.mouse(page, 'mouseMoved', x, y); await b.mouse(page, 'mousePressed', x, y); await b.mouse(page, 'mouseReleased', x, y); },
    async key(page, key, code, vk, modifiers = 0) {
      for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, modifiers }, page.s);
    },
    async quit() { await send('Browser.close').catch(() => {}); await sleep(2000); try { proc.kill(); } catch (_) {} }
  };
  return b;
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rockyweb-smoke-'));
const profile = path.join(work, 'profile');
let br = launch(profile);
let code = 0;
try {
  const version = (await br.send('Browser.getVersion')).product;
  const extId = (await br.send('Extensions.loadUnpacked', { path: EXT })).id;
  console.log(`${version} (${os.type()} ${os.release()}), extension ${extId}, fixtures on :${PORT}`);
  await sleep(1500 + WARMUP);
  // The settings page is the test's handle on the extension; setup opens once on install.
  let ext = await br.open(`chrome-extension://${extId}/options.html`);
  await sleep(800);
  let A = await br.evaluate(ext.s, 'window.RockyShared.ACTIONS');
  const msg = (action, payload = {}) => br.evaluate(ext.s, `chrome.runtime.sendMessage({ action: ${JSON.stringify(action)}, payload: ${JSON.stringify(payload)} })`);
  const tabIdOf = (prefix) => br.evaluate(ext.s, `chrome.tabs.query({}).then((ts) => ts.find((t) => (t.url || '').startsWith(${JSON.stringify(prefix)})).id)`);
  const web = await br.open();

  await check('cookie banner with a big accept button: refused with your choice, never accepted', async () => {
    await br.goto(web, at('news.trap-one.example', '/consent-trap'));
    await poll(() => br.evaluate(web.s, 'window.__clicks.length > 0'), 12000);
    await sleep(1500);
    assert.deepEqual(await br.evaluate(web.s, 'window.__clicks'), ['reject']);
    assert.equal(await br.evaluate(web.s, '!!document.getElementById("banner")'), false);
  });

  await check('after a reload the choice persists: no banner, nothing clicked', async () => {
    await br.goto(web, at('news.trap-one.example', '/consent-trap'));
    await sleep(2500);
    assert.deepEqual(await br.evaluate(web.s, 'window.__clicks'), []);
    assert.equal(await br.evaluate(web.s, 'localStorage.getItem("consent")'), 'necessary');
  });

  const adRun = async () => { await br.goto(web, at('www.ads-site.example', '/ads')); await sleep(800); return br.evaluate(web.s, '({ ad: !!window.adLoaded, inline: !!window.inlineRan })'); };
  // SMOKE_BROWSER_BLOCKS_ADS=1 for a browser with its own blocker (Brave Shields): it stops the request
  // before Rockyweb sees it, so the ad is blocked either way and Rockyweb does not count it.
  const OWN_BLOCKER = !!process.env.SMOKE_BROWSER_BLOCKS_ADS;
  await check('ad script blocked; the page itself runs; the popup counts it', async () => {
    assert.deepEqual(await adRun(), { ad: false, inline: true });
    if (OWN_BLOCKER) return;
    const st = await poll(async () => { const s = await msg(A.GET_POPUP_STATE, { tabId: await tabIdOf(at('www.ads-site.example')) }); return s.tabStats.ads > 0 ? s : null; });
    assert.ok(st, 'counted');
  });

  await check('per-site switch: off lets the ad load, on blocks it again', async () => {
    await msg(A.SET_SITE_TIER, { siteKey: 'ads-site.example', tier: 'off' });
    const off = await adRun();
    await msg(A.RESET_SITE_PROFILE, { siteKey: 'ads-site.example', keepRules: true });
    const on = await adRun();
    console.log(`    with Rockyweb off for the site the ad ${off.ad ? 'loaded' : 'was still blocked (by the browser itself)'}`);
    assert.equal(on.ad, false, 'on again: blocked');
    if (!OWN_BLOCKER) assert.equal(off.ad, true, 'off: the ad loads');
  });

  const stored = () => br.evaluate(ext.s, `chrome.storage.local.get('siteProfiles').then((r) => (((r.siteProfiles || {})['picker-site.example']) || { customCosmeticSelectors: [] }).customCosmeticSelectors.length)`);
  await check('element picker: click hides and saves, Ctrl+Z undoes, kept after a reload', async () => {
    await br.goto(web, at('www.picker-site.example', '/picker'));
    await br.send('Target.activateTarget', { targetId: web.targetId });
    const tabId = await tabIdOf(at('www.picker-site.example'));
    // From the service worker, as from the toolbar popup (content.js ignores messages sent from tabs).
    const sw = await poll(async () => { await msg(A.GET_SYNC_STATUS); return br.worker(extId); });
    await br.evaluate(sw, `chrome.tabs.sendMessage(${tabId}, { action: ${JSON.stringify(A.START_ELEMENT_PICKER)}, payload: {} }, { frameId: 0 })`);
    await sleep(500);
    const box = await br.evaluate(web.s, '(() => { const r = document.getElementById("promo").getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height - 15 }; })()');
    await br.mouse(web, 'mouseMoved', box.x, box.y);
    await sleep(300);
    await br.click(web, box.x, box.y);
    assert.ok(await poll(() => br.evaluate(web.s, 'getComputedStyle(document.getElementById("promo")).display === "none"'), 5000), 'hidden');
    assert.equal(await br.evaluate(web.s, 'getComputedStyle(document.getElementById("keep")).display'), 'block');
    assert.equal(await poll(stored), 1, 'saved');
    await br.key(web, 'z', 'KeyZ', 90, 2);
    assert.ok(await poll(() => br.evaluate(web.s, 'getComputedStyle(document.getElementById("promo")).display !== "none"'), 5000), 'undone');
    assert.equal(await poll(async () => ((await stored()) === 0 ? 'none' : null)), 'none');
    await br.click(web, box.x, box.y);
    await poll(stored);
    await br.key(web, 'Escape', 'Escape', 27);
    await br.goto(web, at('www.picker-site.example', '/picker'));
    assert.ok(await poll(() => br.evaluate(web.s, 'getComputedStyle(document.getElementById("promo")).display === "none"'), 5000), 'still hidden after a reload');
  });

  let browserLine = '';
  await check('report a site problem: preview with hostname only, copy, plain issue form link', async () => {
    await br.goto(web, at('shop.report-site.com', '/plain?basket=7731#pay'));
    const tabId = await tabIdOf(at('shop.report-site.com'));
    const pop = await br.open(`chrome-extension://${extId}/popup.html?tabId=${tabId}`);
    await poll(() => br.evaluate(pop.s, '!!document.getElementById("report-open")'));
    await br.evaluate(pop.s, '(document.getElementById("report-open").click(), true)');
    await poll(() => br.evaluate(pop.s, '!!document.getElementById("report-banner_wrong")'));
    await br.evaluate(pop.s, '(document.getElementById("report-banner_wrong").click(), true)');
    const text = await poll(() => br.evaluate(pop.s, '(() => { const a = document.getElementById("report-text"); return a && /^Browser: /m.test(a.value) ? a.value : null; })()'));
    browserLine = (text.match(/^Browser: .*$/m) || [''])[0];
    assert.match(text, /^Site: shop\.report-site\.com$/m);
    assert.match(text, /^Protection: balanced \(default\)/m);
    for (const leak of ['basket', '7731', 'pay', '/plain', String(PORT)]) assert.ok(!text.includes(leak), `leaked ${leak}`);
    await br.evaluate(pop.s, '(Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: (t) => { window.__copied = t; return Promise.resolve(); } }), document.getElementById("report-copy").click(), true)');
    assert.equal(await poll(() => br.evaluate(pop.s, 'window.__copied || null')), text);
    const before = new Set((await br.send('Target.getTargets')).targetInfos.map((t) => t.targetId));
    await br.evaluate(pop.s, '(document.getElementById("report-form").click(), true)');
    const form = await poll(async () => (await br.send('Target.getTargets')).targetInfos.find((t) => !before.has(t.targetId) && t.type === 'page' && t.url.startsWith('https://')), 8000);
    assert.equal(form && form.url, 'https://github.com/notfsx/rockyweb/issues/new?template=site-problem.yml');
    await br.send('Target.closeTarget', { targetId: form.targetId }).catch(() => {});
    await br.closeTab(pop);
  });
  if (browserLine) console.log(`    report says "${browserLine}"`);

  await msg(A.SET_SITE_TIER, { siteKey: 'kept-strict.example', tier: 'strict' });
  await sleep(2500);
  await check('settings survive a browser restart', async () => {
    await br.quit();
    br = launch(profile);
    // Loading the same folder again reloads the installed copy and keeps its storage.
    const again = (await br.send('Extensions.loadUnpacked', { path: EXT })).id;
    assert.equal(again, extId);
    await sleep(1500);
    ext = await br.open(`chrome-extension://${extId}/options.html`);
    await sleep(800);
    A = await br.evaluate(ext.s, 'window.RockyShared.ACTIONS');
    const s = await br.evaluate(ext.s, `chrome.runtime.sendMessage({ action: ${JSON.stringify(A.GET_OPTIONS_STATE)}, payload: {} })`);
    assert.equal(s.state.siteProfiles['kept-strict.example'].tier, 'strict');
    assert.equal(s.state.siteProfiles['picker-site.example'].customCosmeticSelectors.length, 1);
  });
} catch (e) {
  console.error(e);
  code = 1;
} finally {
  await br.quit();
  server.close();
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
const failed = results.filter((r) => !r[0]);
console.log(`\n${results.length - failed.length}/${results.length} smoke checks passed`);
process.exit(failed.length || code ? 1 : 0);
