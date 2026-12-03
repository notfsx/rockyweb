# Contributing to Rockyweb

Thank you for helping. Bug reports, site breakage reports, cookie banner rules and fixes are all welcome.

## Reporting a site that breaks, or a banner Rockyweb misses

The quickest way is from the page itself: open the Rockyweb toolbar popup, choose **report a site problem**, then **copy report** and **open GitHub issue form**, and paste. The report holds the site name, your Rockyweb and browser versions and the protection mode, and you can edit it before you submit. Or use the [site problem form](https://github.com/notfsx/rockyweb/issues/new?template=site-problem.yml) directly.

Please leave out anything personal: no cookies, account pages or screenshots showing your details. Issues are public. Results depend on where you are, so say which country you browsed from.

## Worked example: from a report to a pull request

A report pasted from the popup looks like this:

```text
Rockyweb site problem report
Problem: The cookie banner was not answered
Site: www.example-shop.co.uk
Rockyweb: 1.2.0
Browser: Chrome 158
Protection: balanced (default)
Country: United Kingdom

What I expected, and anything else:
The banner has "Accept all cookies" and "Reject non-essential". Nothing was pressed.
```

**1. Reproduce it without the real site.** Open the page with the same mode and, if you can, from the same country. Copy only the shape of the banner into a fixture: its container, its wording and its buttons, never the site's own scripts, images or text beyond the banner. Here the two button labels are what matter. Check the label against the wording rules in `extension/engines/consent-rules.js` (`REJECT_PATTERNS`): "reject non-essential cookies" is recognised, "reject non-essential" on its own is not, so the banner is skipped.

**2. Write a failing unit test first.** The wording rules are pure functions, so a few lines in `tests/cosmetic.test.mjs` show the gap:

```js
const reject = (t) => RW.CONSENT_REJECT_PATTERNS.some((re) => re.test(t));
assert.ok(reject('reject non-essential'));
assert.ok(!reject('reject non-essential and subscribe')); // must stay unanswered
```

Run `npm test` and see it fail.

**3. Add a browser fixture with a trap.** Every consent change needs a page where the wrong answer is also on offer. In `tests/e2e/run-e2e.mjs`, add a route next to `/fake-no-thanks`: a fixed banner whose biggest button accepts and records `accept`, and whose "Reject non-essential" button records `reject` and closes it. Then a check that loads it and asserts that `window.__clicks` is exactly `['reject']`. It should fail before the fix.

**4. Make the smallest fix.** Widen the pattern so the word "cookies" is optional after "non-essential" (and "non-necessary"), without matching longer labels. Run `npm run check` and `npm run test:e2e`; both new tests now pass and nothing else changes.

**5. Open the pull request.** Link the issue, say which country you tested from, list the new unit test and fixture, and tick the house rules in the template. Leave out the real site's address if the issue did not include it.

## Setting up

```bash
npm install
```

```bash
npx playwright install chromium
```

No build step is needed to run the extension: load the `extension` folder from `chrome://extensions` with developer mode on.

## Before you open a pull request

```bash
npm run check          # static checks and unit tests
```

```bash
npm run test:e2e       # both browser suites
```

Add a test with every fix: a unit test in `tests/*.test.mjs` for pure logic, or a fixture page and a check in `tests/e2e/` for behaviour in the browser. A fixture should fail without the fix.

## House rules

- **Writing:** British English in all user-facing text. No em or en dashes anywhere (`npm run verify` checks shipped files). Keep comments short and about why, not what.
- **Privacy:** no network requests of our own, no analytics, no remote code, no new permissions without a strong reason written in `store/LISTING.md`.
- **Cookie consent:** Rockyweb must never accept on the user's behalf. A new rule or wording change needs a fixture where the wrong button is also present.
- **On-device AI:** the model only ever chooses from fixed outcomes. It never writes code, CSS, selectors or URLs, and every answer is validated again. Page-derived text sent to it is treated as untrusted data. New AI behaviour needs a fixture that tries to steer it (see the "injected" banner and the page edit checks).
- **Page changes:** every change must be listed in the popup and reversible. Never hide the main content, the page itself, or a form in use. Never touch paywalls, anti-adblock notices, sign-in or payment.

## Layout

See the "Layout" section of [README.md](README.md).
