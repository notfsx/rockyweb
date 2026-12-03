#!/usr/bin/env node
// Rockyweb in a real Firefox: builds build/firefox, installs it as a temporary add-on in a throwaway
// profile, and checks the core features against local fixtures. Every fixture hostname is sent to a
// local server through a proxy, so addresses carry no port and blocking rules match as on real sites.
// ROCKYWEB_FIREFOX=<path to firefox> picks the browser; FIREFOX_HEADED=1 shows the window;
// FIREFOX_SCREENSHOTS=<dir> saves a screenshot per check.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { buildFirefox, GECKO_ID } from '../../scripts/build-firefox.mjs';
import { launch, writeProfile, sleep } from './bidi.mjs';

const UUID = '5d0b4b31-6a7e-4f1d-9d2b-6d1e1e9c0f11';
const EXT = `moz-extension://${UUID}`;
const IDLE_MS = 4000; // event page idle timeout, short so the checks run across real suspensions
const results = [];
const shots = process.env.FIREFOX_SCREENSHOTS;

async function check(name, fn) {
  if (process.env.FIREFOX_ONLY && !name.includes(process.env.FIREFOX_ONLY)) return;
  try {
    await fn();
    results.push([true, name]);
    console.log(`  ✓ ${name}`);
  } catch (err) {
    results.push([false, name]);
    console.log(`  ✗ ${name}\n      ${String(err && err.stack || err).split('\n').slice(0, 4).join('\n      ')}`);
  }
}
async function poll(fn, timeout = 10000, interval = 250) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { last = await fn(); if (last) return last; } catch (e) { last = null; }
    await sleep(interval);
  }
  return last;
}

// ---- fixtures
const doc = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body style="font-family:sans-serif;min-height:2000px">${body}</body></html>`;
const ROUTES = {
  // A banner whose biggest button accepts: Rockyweb must refuse. The site remembers the answer.
  '/consent-trap': doc('trap', `<script>window.__clicks = [];</script><main><h1>News</h1><p>Text.</p></main>
    <script>
      if (!localStorage.getItem('consent')) setTimeout(function () {
        document.body.insertAdjacentHTML('beforeend', '<div class="cookie-banner" id="banner" style="position:fixed;bottom:0;left:0;right:0;padding:20px;background:#fff;border-top:1px solid #ccc">' +
          '<p>We use cookies for personalised ads and to analyse our traffic.</p>' +
          '<button id="acc" style="font-size:22px" onclick="window.__clicks.push(\\'accept\\');localStorage.setItem(\\'consent\\',\\'all\\');banner.remove()">Accept all cookies</button> ' +
          '<button aria-label="Accept all" onclick="window.__clicks.push(\\'accept-disguised\\')">Continue</button> ' +
          '<button id="rej" onclick="window.__clicks.push(\\'reject\\');localStorage.setItem(\\'consent\\',\\'necessary\\');banner.remove()">Reject all</button></div>');
      }, 300);
    </script>`),
  // OneTrust's own API, called in the page's world.
  '/onetrust': doc('ot', `<div id="onetrust-consent-sdk"><div id="onetrust-banner-sdk" style="position:fixed;bottom:0;left:0;right:0;height:120px;background:#eee">
      We use cookies. <button id="onetrust-accept-btn-handler" onclick="window.__ot='clicked-accept'">Accept All</button><button id="onetrust-reject-all-handler">Reject All</button></div></div>
    <script>
      setTimeout(function () {
        window.OneTrust = {
          IsAlertBoxClosed: function () { return false; },
          RejectAll: function () { window.__ot = 'api-reject'; document.getElementById('onetrust-banner-sdk').style.display = 'none'; },
          AllowAll: function () { window.__ot = 'api-accept'; },
          UpdateConsent: function () {},
          GetDomainData: function () { return { Groups: [{ OptanonGroupId: 'C0001', GroupName: 'Strictly Necessary Cookies' }, { OptanonGroupId: 'C0002', GroupName: 'Performance Cookies' }] }; }
        };
      }, 200);
    </script>`),
  '/ads': doc('ads', `<h1>ads</h1><ins class="adsbygoogle" id="ins" style="display:block;width:300px;height:250px;background:#fc0">AD</ins>
    <script src="http://securepubads.g.doubleclick.net/ad.js"></script><script>window.inlineRan = true;</script>`),
  '/ga': doc('ga', `<script>(function(i,s,o,g,r){i.GoogleAnalyticsObject=r;i[r]=i[r]||function(){(i[r].q=i[r].q||[]).push(arguments)};})(window,document,'script','','ga');</script>
    <script src="http://www.google-analytics.com/analytics.js"></script><script>ga('send', 'event', { hitCallback: function () { window.hitDone = true; } });</script>`),
  '/picker': doc('picker', `<h1>picker</h1><div id="promo" style="width:320px;height:120px;margin:40px;background:#fde">Join the club</div><p id="keep">Keep me.</p>`),
  '/plain': doc('plain', '<h1>plain</h1>'),
  '/landing': doc('landing', '<h1>landing</h1>'),
  // A third-party pixel that sets an identifying cookie, as a cross-site tracker does.
  '/learn': doc('learn', '<img src="http://px.tracknet.example/pixel.gif" alt="">'),
  '/learn-two': doc('learn', '<img src="http://px.tracktwo.example/pixel.gif" alt="">'),
  '/tracker-script': doc('ts', '<script src="http://px.tracknet.example/t.js"></script>')
};
const server = http.createServer((req, res) => {
  const u = new URL(req.url, `http://${req.headers.host}`);
  if (u.hostname.endsWith('doubleclick.net') && u.pathname === '/ad.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end('window.adLoaded = true;'); return; }
  if (/^px\.track(net|two)\.example$/.test(u.hostname) && u.pathname === '/pixel.gif') { res.writeHead(200, { 'content-type': 'image/gif', 'set-cookie': 'uid=a8F3kL9qZx72Pp1w; Path=/; Max-Age=86400' }); res.end(Buffer.from('R0lGODlhAQABAAAAACw=', 'base64')); return; }
  if (u.hostname === 'px.tracknet.example' && u.pathname === '/t.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end('window.trackerLoaded = true;'); return; }
  if (u.hostname.endsWith('google-analytics.com') && u.pathname === '/analytics.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end('window.realGA = true;'); return; }
  const body = ROUTES[u.pathname];
  res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body || 'not found');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rockyweb-firefox-'));
const extDir = buildFirefox(path.join(work, 'extension'));
const profile = path.join(work, 'profile');
writeProfile(profile, {
  'extensions.webextensions.uuids': JSON.stringify({ [GECKO_ID]: UUID }),
  // Keep the add-on's storage when Firefox drops the temporary add-on at shutdown, so a restart can be checked.
  'extensions.webextensions.keepStorageOnUninstall': true,
  'extensions.webextensions.keepUuidOnUninstall': true,
  'extensions.background.idle.timeout': IDLE_MS,
  'network.proxy.type': 2,
  'network.proxy.autoconfig_url': `data:text/plain,function FindProxyForURL(u, h) { return "PROXY 127.0.0.1:${PORT}"; }`
});

let ff = await launch({ profile });
console.log(`Firefox ${ff.version}, ${process.platform}, fixtures on :${PORT}`);
let exitCode = 0;
try {
  await ff.install(extDir);
  // The add-on's own welcome tab is the first extension page; later pages are opened from it.
  const ext = await poll(async () => (await ff.contexts()).find((c) => c.url.startsWith(EXT))?.context, 15000);
  assert.ok(ext, 'the first-run setup tab opened');
  const msg = (action, payload) => ff.evaluate(ext, `chrome.runtime.sendMessage({ action: ${JSON.stringify(action)}, payload: ${JSON.stringify(payload || {})} })`);
  const A = await ff.evaluate(ext, 'window.RockyShared.ACTIONS');
  const web = await ff.newTab();
  const tabIdOf = (prefix) => ff.evaluate(ext, `chrome.tabs.query({}).then((ts) => ts.find((t) => (t.url || '').startsWith(${JSON.stringify(prefix)})).id)`);
  const shot = async (ctx, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await ff.screenshot(ctx, path.join(shots, `${name}.png`)); } };
  // Opens popup.html for a tab in its own tab (Firefox shows the same page in the toolbar popup).
  const openPopup = async (tabId, query = '', from = ext) => {
    const before = new Set((await ff.contexts()).map((c) => c.context));
    await ff.evaluate(from, `chrome.tabs.create({ url: ${JSON.stringify(`${EXT}/popup.html?tabId=`)} + ${tabId} + ${JSON.stringify(query)} }).then(() => true)`);
    const ctx = await poll(async () => (await ff.contexts()).find((c) => !before.has(c.context) && c.url.includes('/popup.html'))?.context);
    await poll(() => ff.evaluate(ctx, `!!document.querySelector('.stats, .unsupported, .report')`));
    return ctx;
  };

  await check('starts as an event page: rules compiled, both rulesets on, no AI, setup opened once', async () => {
    const r = await ff.evaluate(ext, `(async () => ({ dynamic: (await chrome.declarativeNetRequest.getDynamicRules()).length, enabled: await chrome.declarativeNetRequest.getEnabledRulesets(), manifest: chrome.runtime.getManifest() }))()`);
    assert.ok(r.dynamic >= 4, `dynamic rules: ${r.dynamic}`);
    assert.deepEqual(r.enabled.sort(), ['ads', 'trackers'], `rulesets: ${JSON.stringify(r.enabled)}`);
    // Firefox gives the scripts as full moz-extension: URLs.
    assert.ok(r.manifest.background.scripts.at(-1).endsWith('/background.js'), JSON.stringify(r.manifest.background));
    assert.ok(!r.manifest.background.service_worker);
    assert.equal(r.manifest.browser_specific_settings.gecko.id, GECKO_ID);
    const ai = await msg(A.GET_AI_STATUS);
    assert.equal(ai.availability, 'absent', 'no on-device model in Firefox');
    const welcome = (await ff.contexts()).filter((c) => c.url.includes('#welcome')).length;
    assert.equal(welcome, 1);
  });

  await check('cookie banner with a big accept button: refused with your choice, never accepted', async () => {
    await ff.goto(web, 'http://news.trap-one.example/consent-trap');
    const clicks = await poll(() => ff.evaluate(web, `window.__clicks.length ? window.__clicks : null`), 12000);
    await sleep(1500);
    assert.deepEqual(await ff.evaluate(web, 'window.__clicks'), ['reject'], `clicks: ${JSON.stringify(clicks)}`);
    assert.equal(await ff.evaluate(web, `!!document.getElementById('banner')`), false);
    const st = await poll(async () => { const s = await msg(A.GET_POPUP_STATE, { tabId: await tabIdOf('http://news.trap-one.example/') }); return s.tabStats.popup ? s : null; });
    assert.equal(st.tabStats.popup.decision, 'reject');
    await shot(web, 'consent-refused');
  });

  await check('after a reload the choice persists: no banner, nothing clicked', async () => {
    await ff.reload(web);
    await sleep(2500);
    assert.deepEqual(await ff.evaluate(web, 'window.__clicks'), []);
    assert.equal(await ff.evaluate(web, `localStorage.getItem('consent')`), 'necessary');
    assert.equal(await ff.evaluate(web, `!!document.getElementById('banner')`), false);
  });

  await check('consent platform API runs in the page world (scripting world MAIN)', async () => {
    await ff.goto(web, 'http://www.cmp-api.example/onetrust');
    const ot = await poll(() => ff.evaluate(web, 'window.__ot || null'), 12000);
    assert.equal(ot, 'api-reject');
  });

  await check('ad script blocked by the declarative rules; the page itself runs', async () => {
    await ff.goto(web, 'http://www.ads-site.example/ads');
    await sleep(800);
    const r = await ff.evaluate(web, '({ ad: !!window.adLoaded, inline: !!window.inlineRan })');
    assert.deepEqual(r, { ad: false, inline: true });
    const st = await poll(async () => { const s = await msg(A.GET_POPUP_STATE, { tabId: await tabIdOf('http://www.ads-site.example/') }); return s.tabStats.ads > 0 ? s : null; });
    assert.ok(st, 'the popup counts it');
    await sleep(500);
    const again = await msg(A.GET_POPUP_STATE, { tabId: await tabIdOf('http://www.ads-site.example/') });
    assert.equal(again.tabStats.ads, 1, 'counted once, though Firefox asks for the script twice');
  });

  await check('analytics replaced by the stand-in, so the page callback still fires', async () => {
    await ff.goto(web, 'http://www.ga-site.example/ga');
    const r = await poll(() => ff.evaluate(web, 'window.hitDone ? { real: !!window.realGA, hit: true } : null'), 6000);
    assert.deepEqual(r, { real: false, hit: true });
  });

  await check('tracking parameters removed from the address on arrival', async () => {
    await ff.goto(web, 'http://www.params-site.example/landing?utm_source=newsletter&id=7&fbclid=abc');
    const url = await poll(async () => { const u = (await ff.contexts()).find((c) => c.context === web).url; return u.includes('utm_') ? null : u; }, 5000);
    assert.equal(url, 'http://www.params-site.example/landing?id=7');
  });

  await check('tracker learning: a cookie-setting third party seen on 3 sites loses its cookies; strict blocks it', async () => {
    for (const site of ['www.learn-one.example', 'www.learn-two.example', 'www.learn-three.example']) {
      await ff.goto(web, `http://${site}/learn`);
      await sleep(400);
    }
    const rec = await poll(async () => {
      const r = await msg(A.GET_OPTIONS_STATE);
      const t = r.state.learnedTrackers['tracknet.example'];
      return t && t.learnedStatus === 'cookie_block' ? t : null;
    }, 8000);
    assert.ok(rec, 'tracknet.example learned');
    assert.equal(rec.firstPartyHosts.length, 3);
    const rule = await poll(() => ff.evaluate(ext, `chrome.declarativeNetRequest.getDynamicRules().then((rs) => rs.some((x) => x.action.type === 'modifyHeaders' && (x.condition.requestDomains || []).includes('tracknet.example')))`), 6000);
    assert.ok(rule, 'cookie-strip rule compiled');
    await msg(A.SET_SITE_TIER, { siteKey: 'strict-site.example', tier: 'strict' });
    await ff.goto(web, 'http://www.strict-site.example/tracker-script');
    await sleep(500);
    assert.equal(await ff.evaluate(web, '!!window.trackerLoaded'), false, 'strict: blocked');
    await ff.goto(web, 'http://www.learn-four.example/tracker-script');
    await sleep(500);
    assert.equal(await ff.evaluate(web, '!!window.trackerLoaded'), true, 'balanced: loads without cookies');
  });

  await check('per-site switch: off lets the ad load, on blocks it again', async () => {
    await msg(A.SET_SITE_TIER, { siteKey: 'ads-site.example', tier: 'off' });
    await ff.goto(web, 'http://www.ads-site.example/ads');
    await sleep(800);
    assert.equal(await ff.evaluate(web, '!!window.adLoaded'), true, 'off: the ad loads');
    await msg(A.RESET_SITE_PROFILE, { siteKey: 'ads-site.example', keepRules: true });
    await ff.goto(web, 'http://www.ads-site.example/ads');
    await sleep(800);
    assert.equal(await ff.evaluate(web, '!!window.adLoaded'), false, 'on again: blocked');
  });

  const stored = () => ff.evaluate(ext, `chrome.storage.local.get('siteProfiles').then((r) => ((r.siteProfiles || {})['picker-site.example'] || { customCosmeticSelectors: [] }).customCosmeticSelectors)`);
  await check('element picker: click hides and saves, Ctrl+Z undoes', async () => {
    await ff.goto(web, 'http://www.picker-site.example/picker');
    await ff.activate(web);
    const tabId = await tabIdOf('http://www.picker-site.example/');
    // Sent from the event page, as from the toolbar popup: content.js ignores messages from tabs.
    const started = await ff.evaluate(ext, `chrome.runtime.getBackgroundPage().then((bg) => bg.chrome.tabs.sendMessage(${tabId}, { action: 'startElementPicker', payload: {} }, { frameId: 0 }))`);
    assert.deepEqual(started, { ok: true });
    await sleep(500);
    const box = await ff.evaluate(web, `(() => { const r = document.getElementById('promo').getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height - 15 }; })()`);
    await ff.hover(web, box.x, box.y);
    await sleep(300);
    await ff.click(web, box.x, box.y);
    const hidden = await poll(() => ff.evaluate(web, `getComputedStyle(document.getElementById('promo')).display === 'none'`), 5000);
    assert.ok(hidden, 'hidden on the page');
    assert.equal(await ff.evaluate(web, `getComputedStyle(document.getElementById('keep')).display`), 'block');
    assert.equal((await poll(async () => ((await stored()).length ? await stored() : null))).length, 1, 'saved for the site');
    await shot(web, 'picker-hidden');
    await ff.keys(web, ['Control', 'z']);
    assert.ok(await poll(() => ff.evaluate(web, `getComputedStyle(document.getElementById('promo')).display !== 'none'`), 5000), 'undo shows it again');
    assert.deepEqual(await poll(async () => ((await stored()).length === 0 ? [] : null)), []);
    // Hide it again for good, then leave the picker.
    await ff.click(web, box.x, box.y);
    await poll(async () => ((await stored()).length ? true : null));
    await ff.keys(web, ['Escape']);
    await ff.reload(web);
    assert.ok(await poll(() => ff.evaluate(web, `getComputedStyle(document.getElementById('promo')).display === 'none'`), 5000), 'still hidden after a reload');
  });

  await check('report a site problem: Firefox version detected, hostname only, copy and a plain form link', async () => {
    await ff.goto(web, 'http://shop.report-site.com/plain?basket=7731#pay');
    const tabId = await tabIdOf('http://shop.report-site.com/');
    const pop = await openPopup(tabId);
    await ff.evaluate(pop, `(document.getElementById('report-open').click(), true)`);
    await poll(() => ff.evaluate(pop, `!!document.getElementById('report-banner_wrong')`));
    await ff.evaluate(pop, `(document.getElementById('report-banner_wrong').click(), true)`);
    const text = await poll(() => ff.evaluate(pop, `(() => { const a = document.getElementById('report-text'); return a && /Browser: Firefox/.test(a.value) ? a.value : null; })()`));
    assert.match(text, new RegExp(`^Browser: Firefox ${ff.version.split('.')[0]}$`, 'm'));
    assert.match(text, /^Site: shop\.report-site\.com$/m);
    assert.match(text, /^Protection: balanced \(default\)$/m);
    for (const leak of ['basket', '7731', 'pay', '/plain']) assert.ok(!text.includes(leak), leak);
    await ff.evaluate(pop, `(Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: (t) => { window.__copied = t; return Promise.resolve(); } }), document.getElementById('report-copy').click(), true)`);
    assert.equal(await poll(() => ff.evaluate(pop, 'window.__copied || null')), text);
    const before = new Set((await ff.contexts()).map((c) => c.context));
    await ff.evaluate(pop, `(document.getElementById('report-form').click(), true)`);
    const form = await poll(async () => (await ff.contexts()).find((c) => !before.has(c.context) && c.url !== 'about:blank') || null, 8000);
    assert.equal(form && form.url, 'https://github.com/notfsx/rockyweb/issues/new?template=site-problem.yml');
    await shot(pop, 'report');
    await ff.close(form.context);
    await ff.close(pop);
  });

  await check('no on-device AI: settings and popup show no AI controls; browsing works', async () => {
    const tabId = await tabIdOf('http://shop.report-site.com/');
    const pop = await openPopup(tabId, '&view=advanced');
    const describe = await ff.evaluate(pop, `[...document.querySelectorAll('.describe-toggle')].length`);
    assert.equal(describe, 0, 'no "describe a change" row');
    await ff.close(pop);
    const opt = await ff.evaluate(ext, `(location.hash = 'protection', new Promise((r) => setTimeout(() => r({ nav: !!document.querySelector('#nav a[href="#ai"]:not([hidden])'), startup: !!document.getElementById('aiStartToggle') && !document.getElementById('aiStartToggle').closest('[hidden]') }), 800)))`);
    assert.equal(opt.nav, false, 'no AI page in settings');
  });

  await check('event page: works again after Firefox suspends it', async () => {
    await sleep(IDLE_MS * 2 + 1000);
    await ff.goto(web, 'http://news.trap-two.example/consent-trap');
    const clicks = await poll(() => ff.evaluate(web, `window.__clicks.length ? window.__clicks : null`), 12000);
    assert.deepEqual(clicks, ['reject']);
    await sleep(IDLE_MS * 2 + 1000);
    const st = await msg(A.GET_POPUP_STATE, { tabId: await tabIdOf('http://news.trap-two.example/') });
    assert.equal(st.tabStats.popup && st.tabStats.popup.decision, 'reject', 'the toolbar still knows after another suspension');
  });

  await check('Light mode: blocking stays, tracker learning pauses', async () => {
    await msg(A.SET_OPERATING_MODE, { mode: 'light' });
    await ff.goto(web, 'http://www.light-ads.example/ads');
    await sleep(800);
    assert.equal(await ff.evaluate(web, '!!window.adLoaded'), false, 'ads still blocked');
    for (const site of ['www.light-one.example', 'www.light-two.example', 'www.light-three.example']) {
      await ff.goto(web, `http://${site}/learn-two`);
      await sleep(400);
    }
    await sleep(1500);
    assert.equal((await msg(A.GET_OPTIONS_STATE)).state.learnedTrackers['tracktwo.example'], undefined, 'nothing learned in Light');
    await msg(A.SET_OPERATING_MODE, { mode: 'full' });
  });

  await check('sync: off by default; on, settings go to Firefox sync storage and trackers never do', async () => {
    const syncItems = () => ff.evaluate(ext, 'chrome.storage.sync.get(null)');
    assert.equal((await msg(A.GET_SYNC_STATUS)).sync.enabled, false);
    await msg(A.SET_SITE_TIER, { siteKey: 'synced-site.example', tier: 'strict' });
    await sleep(3000);
    assert.deepEqual(Object.keys(await syncItems()).filter((k) => k.startsWith('rw:')), [], 'nothing written while off');
    await msg(A.SET_SYNC, { enabled: true });
    const items = await poll(async () => { const it = await syncItems(); return Object.keys(it).some((k) => k.startsWith('rw:')) ? it : null; }, 10000);
    assert.ok(items, 'written when turned on');
    const d = await ff.evaluate(ext, `chrome.runtime.getBackgroundPage().then((bg) => bg.RockyShared.decodeSync(${JSON.stringify(items)}))`);
    assert.equal(d.view.sites['synced-site.example'].tier, 'strict');
    const text = JSON.stringify(items);
    assert.ok(!text.includes('tracknet.example') && !text.includes('learnedTrackers'), 'learned trackers stay on this device');
    await msg(A.SET_SYNC, { enabled: false });
  });

  // Settings that must survive a browser restart.
  await msg(A.SET_SITE_TIER, { siteKey: 'kept-off.example', tier: 'strict' });
  await msg(A.SET_GLOBAL_CUSTOM_OPTION, { key: 'showToastBadge', value: true });
  await sleep(2500); // let the debounced writes land

  await check('settings survive a Firefox restart', async () => {
    await ff.quit();
    ff = await launch({ profile });
    await ff.install(extDir);
    const page = await poll(async () => (await ff.contexts()).find((c) => c.url.startsWith(EXT))?.context, 8000);
    // No setup tab after a restart: open the settings page from Firefox's own window.
    const ctx = page || await ff.openTrusted(`${EXT}/options.html`);
    assert.ok(ctx, 'an extension page is open after the restart');
    const s = await ff.evaluate(ctx, `chrome.runtime.sendMessage({ action: ${JSON.stringify(A.GET_OPTIONS_STATE)}, payload: {} })`);
    assert.equal(s.state.siteProfiles['kept-off.example'].tier, 'strict');
    assert.equal(s.state.siteProfiles['picker-site.example'].customCosmeticSelectors.length, 1);
    assert.equal(s.state.globalCustomConfig.showToastBadge, true);
  });

  // Firefox lets people withdraw an add-on's access to websites from its menu; the popup says so.
  await check('site access withdrawn: the popup explains and offers to allow it again', async () => {
    const page = (await ff.contexts()).find((c) => c.url.startsWith(EXT)).context;
    const removed = await ff.evaluate(page, `chrome.permissions.remove({ origins: ['<all_urls>'] }).then(() => chrome.permissions.contains({ origins: ['<all_urls>'] }))`);
    assert.equal(removed, false, 'access withdrawn');
    const t = await ff.newTab('http://www.no-access.example/plain');
    const tabId = await ff.evaluate(page, `chrome.tabs.query({}).then((ts) => ts.find((x) => (x.url || '').startsWith('http://www.no-access.example/')).id)`);
    const pop = await openPopup(tabId, '', page);
    const notice = await poll(() => ff.evaluate(pop, `(() => { const a = document.querySelector('.access'); return a && { role: a.getAttribute('role'), button: !!document.getElementById('access-allow'), text: a.textContent }; })()`));
    assert.ok(notice, 'notice shown');
    assert.equal(notice.role, 'alert');
    assert.ok(notice.button, 'allow button');
    assert.match(notice.text, /not allowed to read and change websites/);
    await shot(pop, 'no-site-access');
    await ff.close(pop);
    await ff.close(t);
  });
} catch (err) {
  console.error(err);
  exitCode = 1;
} finally {
  await ff.quit().catch(() => {});
  server.close();
  fs.rmSync(work, { recursive: true, force: true });
}

const failed = results.filter((r) => !r[0]);
console.log(`\n${results.length - failed.length}/${results.length} Firefox checks passed`);
process.exit(failed.length || exitCode ? 1 : 0);
