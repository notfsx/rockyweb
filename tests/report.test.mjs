import test from 'node:test';
import assert from 'node:assert/strict';
import { loadShared } from '../scripts/load-shared.mjs';

const RW = loadShared();

test('reportHost keeps only the hostname: no path, query, fragment, port or credentials', () => {
  const r = RW.reportHost('https://alice:s3cret@Shop.Example.co.uk:8443/basket/42?session=abc&email=a%40b.com#pay');
  assert.deepEqual(r, { host: 'shop.example.co.uk', reason: '' });
  assert.equal(RW.reportHost('http://news.example.com./story?id=7').host, 'news.example.com');
  for (const secret of ['alice', 's3cret', 'basket', 'session', 'email', 'pay', '8443']) {
    assert.ok(!JSON.stringify(r).includes(secret), `${secret} leaked`);
  }
});

test('reportHost marks local, internal and numeric addresses so they are left out by default', () => {
  assert.equal(RW.reportHost('http://localhost:3000/').reason, 'local');
  assert.equal(RW.reportHost('http://intranet/home').reason, 'local');
  assert.equal(RW.reportHost('https://wiki.corp/page').reason, 'local');
  assert.equal(RW.reportHost('https://nas.local/').reason, 'local');
  assert.equal(RW.reportHost('https://printer.home.arpa/').reason, 'local');
  assert.equal(RW.reportHost('https://app.internal/').reason, 'local');
  assert.equal(RW.reportHost('http://site.test:8080/').reason, 'local');
  assert.equal(RW.reportHost('http://192.168.1.20/admin').reason, 'ip');
  assert.equal(RW.reportHost('http://[::1]:8080/').reason, 'ip');
  assert.equal(RW.reportHost('http://8.8.8.8/').reason, 'ip');
  assert.equal(RW.reportHost('https://www.bbc.co.uk/news').reason, '');
});

test('reportHost gives nothing for pages that are not websites', () => {
  for (const url of ['chrome://extensions', 'about:addons', 'file:///C:/Users/me/report.pdf', 'moz-extension://x/popup.html', '', 'not a url', null]) {
    assert.deepEqual(RW.reportHost(url), { host: '', reason: 'not_web' }, String(url));
  }
});

test('reportOrigin leaves the site out in a private window and on local pages, until the user ticks it', () => {
  assert.deepEqual(RW.reportOrigin('https://www.example.com/a?b=c', false), { host: 'www.example.com', reason: '', includeHost: true });
  assert.deepEqual(RW.reportOrigin('https://www.example.com/a?b=c', true), { host: 'www.example.com', reason: 'private', includeHost: false });
  assert.deepEqual(RW.reportOrigin('http://localhost:8080/admin', false), { host: 'localhost', reason: 'local', includeHost: false });
  assert.deepEqual(RW.reportOrigin('http://10.0.0.7/', true), { host: '10.0.0.7', reason: 'private', includeHost: false });
  assert.deepEqual(RW.reportOrigin('chrome://settings', true), { host: '', reason: 'not_web', includeHost: false });
});

test('detectBrowser names a browser only when it says plainly what it is', () => {
  const grease = { brand: 'Not.A/Brand', version: '99' };
  assert.deepEqual(RW.detectBrowser({ brands: [grease, { brand: 'Chromium', version: '158' }, { brand: 'Google Chrome', version: '158' }] }), { name: 'Chrome', major: '158' });
  assert.deepEqual(RW.detectBrowser({ brands: [{ brand: 'Microsoft Edge', version: '158' }, grease, { brand: 'Chromium', version: '158' }] }), { name: 'Edge', major: '158' });
  assert.deepEqual(RW.detectBrowser({ brands: [{ brand: 'Brave', version: '158' }, { brand: 'Chromium', version: '158' }, grease] }), { name: 'Brave', major: '158' });
  assert.deepEqual(RW.detectBrowser({ brands: [{ brand: 'Chromium', version: '158' }, grease], brave: true }), { name: 'Brave', major: '158' });
  assert.deepEqual(RW.detectBrowser({ firefox: { name: 'Firefox', vendor: 'Mozilla', version: '161.0.1' } }), { name: 'Firefox', major: '161' });
  // Ambiguous or missing: the report asks the user instead of guessing.
  assert.equal(RW.detectBrowser({ brands: [{ brand: 'Chromium', version: '158' }, grease] }), null);
  assert.equal(RW.detectBrowser({ brands: [{ brand: 'Google Chrome', version: '158' }, { brand: 'Opera', version: '120' }] }), null);
  assert.equal(RW.detectBrowser({ brands: [] }), null);
  assert.equal(RW.detectBrowser({}), null);
  assert.equal(RW.detectBrowser(undefined), null);
});

test('buildReport has the fields the issue form asks for, with editable fallbacks', () => {
  const text = RW.buildReport({
    problem: 'banner_wrong', host: 'news.example.com', includeHost: true, version: '1.2.0',
    browser: { name: 'Firefox', major: '161' }, protection: RW.protectionText('balanced', false, true), country: '  United\nKingdom ', notes: ''
  });
  assert.match(text, /^Rockyweb site problem report$/m);
  assert.match(text, /^Problem: The cookie banner was answered the wrong way$/m);
  assert.match(text, /^Site: news\.example\.com$/m);
  assert.match(text, /^Rockyweb: 1\.2\.0$/m);
  assert.match(text, /^Browser: Firefox 161$/m);
  assert.match(text, /^Protection: balanced \(default\), Light mode on$/m);
  assert.match(text, /^Country: United Kingdom$/m);

  const bare = RW.buildReport({ problem: 'wrongly_hidden', host: 'intranet', includeHost: false, version: '1.2.0', browser: null, protection: RW.protectionText('strict', true, false) });
  assert.match(bare, /^Site: \(left out\)$/m);
  assert.ok(!bare.includes('intranet'));
  assert.match(bare, /^Browser: \(please add your browser and its version\)$/m);
  assert.match(bare, /^Protection: strict \(chosen for this site\)$/m);
  assert.match(bare, /^Country: \(optional\)$/m);
});

test('every report problem maps to an option in the GitHub issue form', async () => {
  const fs = await import('node:fs');
  const form = fs.readFileSync(new URL('../.github/ISSUE_TEMPLATE/site-problem.yml', import.meta.url), 'utf8');
  for (const p of RW.REPORT_PROBLEMS) assert.ok(form.includes(`- ${p.form}`), `${p.form} missing from site-problem.yml`);
  assert.equal(RW.ISSUE_FORM_URL, 'https://github.com/notfsx/rockyweb/issues/new?template=site-problem.yml');
});

test('notes typed under the last heading survive a rebuild', () => {
  const first = RW.buildReport({ problem: 'page_broken', host: 'a.example', includeHost: true, version: '1', protection: 'off (default)' });
  const typed = `${first}The video player stays black.\nIt works with Rockyweb off.`;
  const notes = RW.reportNotes(typed);
  assert.equal(notes, 'The video player stays black.\nIt works with Rockyweb off.');
  const rebuilt = RW.buildReport({ problem: 'wrongly_hidden', host: 'a.example', includeHost: false, version: '1', protection: 'off (default)', notes });
  assert.match(rebuilt, /^Site: \(left out\)$/m);
  assert.ok(rebuilt.endsWith('The video player stays black.\nIt works with Rockyweb off.'));
});
