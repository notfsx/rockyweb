// Drives a real Firefox through WebDriver BiDi, with no dependencies (Node 22+ has WebSocket).
// Firefox gets a throwaway profile; the extension is installed as a temporary add-on, as web-ext run does.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function firefoxPath() {
  if (process.env.ROCKYWEB_FIREFOX) return process.env.ROCKYWEB_FIREFOX;
  if (process.platform === 'win32') return 'C:/Program Files/Mozilla Firefox/firefox.exe';
  if (process.platform === 'darwin') return '/Applications/Firefox.app/Contents/MacOS/firefox';
  return 'firefox';
}

const pref = (k, v) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`;

// prefs: extra about:config values for the profile (written once, before the first start).
export function writeProfile(dir, prefs) {
  fs.mkdirSync(dir, { recursive: true });
  const base = {
    'browser.shell.checkDefaultBrowser': false,
    'browser.aboutwelcome.enabled': false,
    'datareporting.policy.dataSubmissionEnabled': false,
    'toolkit.telemetry.reportingpolicy.firstRun': false,
    'app.update.auto': false,
    'browser.startup.homepage_override.mstone': 'ignore',
    // Plain http fixtures: no HTTPS upgrade attempts.
    'dom.security.https_first': false,
    'dom.security.https_only_mode': false
  };
  fs.writeFileSync(path.join(dir, 'user.js'), Object.entries({ ...base, ...prefs }).map(([k, v]) => pref(k, v)).join('\n') + '\n');
}

export async function launch({ profile, headless = !process.env.FIREFOX_HEADED }) {
  const args = ['--remote-allow-system-access', '-profile', profile, '-no-remote', '--remote-debugging-port', '0'];
  if (headless) args.push('-headless');
  // System access lets BiDi evaluate script in moz-extension pages, which are privileged in Firefox.
  const ff = spawn(firefoxPath(), [...args, 'about:blank'], { env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' }, stdio: ['ignore', 'ignore', 'pipe'] });
  const url = await new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error(`Firefox did not start BiDi: ${buf.slice(-400)}`)), 60000);
    ff.stderr.on('data', (d) => {
      buf += d;
      const m = buf.match(/WebDriver BiDi listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(t); resolve(m[1]); }
    });
    ff.on('exit', (code) => { clearTimeout(t); reject(new Error(`Firefox exited (${code}) before BiDi: ${buf.slice(-400)}`)); });
  });
  const ws = new WebSocket(`${url}/session`);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let n = 0;
  const waiting = new Map();
  const listeners = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } else for (const l of listeners) l(m);
  };
  const send = (method, params = {}, timeout = 30000) => new Promise((resolve, reject) => {
    const id = ++n;
    const t = setTimeout(() => { waiting.delete(id); reject(new Error(`${method} timed out`)); }, timeout);
    waiting.set(id, (m) => { clearTimeout(t); m.type === 'error' ? reject(new Error(`${method}: ${m.error}: ${m.message}`)) : resolve(m.result); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const caps = (await send('session.new', { capabilities: {} })).capabilities;

  const api = {
    version: caps.browserVersion,
    send,
    on: (fn) => listeners.push(fn),
    async install(dir) { return (await send('webExtension.install', { extensionData: { type: 'path', path: dir } })).extension; },
    async contexts() { return (await send('browsingContext.getTree', { maxDepth: 0 })).contexts; },
    async newTab(url) {
      const { context } = await send('browsingContext.create', { type: 'tab', background: false });
      if (url) await api.goto(context, url);
      return context;
    },
    // Opens a page in a new tab from Firefox's own window (needs system access), which works for
    // moz-extension: pages that browsingContext.navigate refuses. Resolves to the new tab's context.
    async openTrusted(url) {
      const before = new Set((await api.contexts()).map((c) => c.context));
      const win = (await send('browsingContext.getTree', { maxDepth: 0, 'moz:scope': 'chrome' })).contexts[0].context;
      const r = await send('script.evaluate', { expression: `gBrowser.selectedTab = gBrowser.addTrustedTab(${JSON.stringify(url)}), true`, target: { context: win }, awaitPromise: false });
      if (r.type === 'exception') throw new Error(`this Firefox (${api.version}) cannot open tabs from its own window over BiDi`);
      for (let i = 0; i < 60; i++) {
        const c = (await api.contexts()).find((x) => !before.has(x.context) && x.url === url);
        if (c) return c.context;
        await sleep(250);
      }
      throw new Error(`could not open ${url}`);
    },
    async goto(context, url) { await send('browsingContext.navigate', { context, url, wait: 'complete' }, 60000); },
    async reload(context) { await send('browsingContext.reload', { context, wait: 'complete' }, 60000); },
    async close(context) { await send('browsingContext.close', { context }).catch(() => {}); },
    async activate(context) { await send('browsingContext.activate', { context }).catch(() => {}); },
    // Evaluates an expression (awaited) in a tab and returns its JSON value.
    async evaluate(context, expression) {
      const r = await send('script.evaluate', { expression: `(async () => JSON.stringify(await (${expression})))()`, target: { context }, awaitPromise: true, userActivation: true }, 60000);
      if (r.type === 'exception') throw new Error(`in page: ${r.exceptionDetails.text}`);
      const v = r.result.value;
      return v === undefined ? undefined : JSON.parse(v);
    },
    async click(context, x, y) {
      await send('input.performActions', { context, actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [
        { type: 'pointerMove', x: Math.round(x), y: Math.round(y), origin: 'viewport' }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
      await send('input.releaseActions', { context });
    },
    async hover(context, x, y) {
      await send('input.performActions', { context, actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [
        { type: 'pointerMove', x: Math.round(x), y: Math.round(y), origin: 'viewport' }] }] });
    },
    // keys: e.g. ['Control', 'z'] pressed together, or ['Escape'].
    async keys(context, keys) {
      const MAP = { Control: '\uE009', Escape: '\uE00C', Enter: '\uE007', Tab: '\uE004', Space: ' ', ArrowDown: '\uE015', Shift: '\uE008' };
      const v = keys.map((k) => MAP[k] || k);
      await send('input.performActions', { context, actions: [{ type: 'key', id: 'kb', actions: [...v.map((value) => ({ type: 'keyDown', value })), ...v.reverse().map((value) => ({ type: 'keyUp', value }))] }] });
    },
    async screenshot(context, file) {
      const r = await send('browsingContext.captureScreenshot', { context });
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    },
    async quit() {
      await send('browser.close', {}, 15000).catch(() => {});
      ws.close();
      await new Promise((r) => { if (ff.exitCode !== null) r(); else { ff.once('exit', r); setTimeout(() => { ff.kill(); r(); }, 10000); } });
    }
  };
  return api;
}
