// Site problem reports. Built in the popup from what it already knows, shown for editing, and never sent
// anywhere by Rockyweb: the user copies the text and opens the public issue form themselves.
(function (root) {
  'use strict';
  const RW = (root.RockyShared = root.RockyShared || {});

  // A plain link: the report is never put in the address.
  const ISSUE_FORM_URL = 'https://github.com/notfsx/rockyweb/issues/new?template=site-problem.yml';

  // form: the matching option in .github/ISSUE_TEMPLATE/site-problem.yml.
  const REPORT_PROBLEMS = [
    { id: 'banner_missed', label: 'a cookie banner was not answered', form: 'The cookie banner was not answered' },
    { id: 'banner_wrong', label: 'a cookie banner was answered the wrong way', form: 'The cookie banner was answered the wrong way' },
    { id: 'page_broken', label: 'the page is broken or will not work', form: 'Part of the page is missing or broken' },
    { id: 'wrongly_hidden', label: 'something was hidden that should show', form: 'Something was hidden that should show' }
  ];

  // Names that only resolve on a home or company network, or that are reserved for testing.
  const LOCAL_SUFFIXES = ['localhost', 'local', 'localdomain', 'internal', 'intranet', 'lan', 'home', 'home.arpa', 'corp', 'private', 'test', 'example', 'invalid'];
  const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

  // The bare hostname of a page, and why it should be left out of a report by default.
  // reason: '' (public), 'not_web' (no website address), 'local' (local or internal name), 'ip' (an address).
  // The URL parser drops the path, query, fragment, port and any user name or password.
  function reportHost(url) {
    let u;
    try { u = new URL(String(url || '')); } catch (_) { return { host: '', reason: 'not_web' }; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { host: '', reason: 'not_web' };
    let host = u.hostname.toLowerCase();
    if (host.endsWith('.')) host = host.slice(0, -1);
    if (!host) return { host: '', reason: 'not_web' };
    if (host.startsWith('[') || host.includes(':') || IPV4_RE.test(host)) return { host, reason: 'ip' };
    if (!host.includes('.')) return { host, reason: 'local' };
    if (LOCAL_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`))) return { host, reason: 'local' };
    return { host, reason: '' };
  }

  // What the report starts with: in a private window, and for local or numeric addresses, the site is left out
  // until the user ticks the box.
  function reportOrigin(url, incognito) {
    const o = reportHost(url);
    const reason = incognito && o.host ? 'private' : o.reason;
    return { host: o.host, reason, includeHost: !reason && !!o.host };
  }

  const BRAND_NAMES = { 'Google Chrome': 'Chrome', 'Microsoft Edge': 'Edge', Brave: 'Brave', Opera: 'Opera', Vivaldi: 'Vivaldi' };
  const majorOf = (v) => { const m = /^(\d{1,4})/.exec(String(v || '')); return m ? m[1] : ''; };

  // { name, major } only when the browser says plainly what it is; otherwise null, and the report asks.
  // info: { firefox: runtime.getBrowserInfo() result, brands: navigator.userAgentData.brands, brave: navigator.brave said yes }
  function detectBrowser(info) {
    const i = info || {};
    if (i.firefox && i.firefox.name && majorOf(i.firefox.version)) return { name: String(i.firefox.name), major: majorOf(i.firefox.version) };
    const brands = Array.isArray(i.brands) ? i.brands.filter((b) => b && typeof b.brand === 'string') : [];
    const real = brands.filter((b) => !/not.?a.?brand/i.test(b.brand) && b.brand !== 'Chromium');
    const chromium = brands.find((b) => b.brand === 'Chromium');
    if (real.length === 1 && majorOf(real[0].version)) return { name: BRAND_NAMES[real[0].brand] || real[0].brand, major: majorOf(real[0].version) };
    if (real.length === 0 && i.brave && chromium && majorOf(chromium.version)) return { name: 'Brave', major: majorOf(chromium.version) };
    return null;
  }

  const TIER_WORD = { off: 'off', consent_only: 'consent', balanced: 'balanced', strict: 'strict', custom: 'custom' };
  function protectionText(tier, sitePicked, light) {
    return `${TIER_WORD[tier] || 'unknown'}${sitePicked ? ' (chosen for this site)' : ' (default)'}${light ? ', Light mode on' : ''}`;
  }

  const oneLine = (s, max) => String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  const NOTES_HEADING = 'What I expected, and anything else:';

  // r: { problem, host, includeHost, version, browser, protection, country, notes }
  function buildReport(r) {
    const p = REPORT_PROBLEMS.find((x) => x.id === r.problem) || REPORT_PROBLEMS[0];
    const browser = r.browser ? `${r.browser.name} ${r.browser.major}` : '(please add your browser and its version)';
    const country = oneLine(r.country, 60);
    return [
      'Rockyweb site problem report',
      `Problem: ${p.form}`,
      `Site: ${r.includeHost && r.host ? r.host : '(left out)'}`,
      `Rockyweb: ${oneLine(r.version, 20) || 'unknown'}`,
      `Browser: ${browser}`,
      `Protection: ${r.protection || 'unknown'}`,
      `Country: ${country || '(optional)'}`,
      '',
      NOTES_HEADING,
      r.notes ? String(r.notes).replace(/^\n+/, '') : ''
    ].join('\n');
  }

  // Keeps what the user typed under the notes heading when the rest of the report is rebuilt.
  function reportNotes(text) {
    const s = String(text || '');
    const i = s.indexOf(NOTES_HEADING);
    return i < 0 ? '' : s.slice(i + NOTES_HEADING.length).replace(/^\n/, '');
  }

  Object.assign(RW, { ISSUE_FORM_URL, REPORT_PROBLEMS, reportHost, reportOrigin, detectBrowser, protectionText, buildReport, reportNotes });
})(typeof globalThis !== 'undefined' ? globalThis : self);
