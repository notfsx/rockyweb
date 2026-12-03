# Rockyweb

Rockyweb answers cookie banners with the choice you set once, blocks ads and trackers, and lets you hide anything on a page with a click. Every site gets a simple on/off switch, so a page that misbehaves is one click from working again. It never accepts cookies on your behalf, has no accounts or servers, and keeps everything in your browser. Named after Rocky, a British cocker spaniel.

**[Install Rockyweb from the Chrome Web Store](https://chromewebstore.google.com/detail/rockyweb-cookie-consent-a/dlodnnanapkhbjihdhhkjdeofbmgmkmf)** (free, Chrome 116 or newer).

The same package also runs in Microsoft Edge and Brave: cookie banners, blocking, the site switch, the element picker, reports and settings after a restart were checked in Edge 158 and Brave 1.100 on Windows 11 on 2 December 2026 (loaded unpacked; installing from the store in those browsers was not tried).

Firefox: in testing, not on addons.mozilla.org yet. [How to try it](#firefox-desktop-in-testing).

![Demo: a cookie banner on a labelled demo page is refused with the user's choice, the refusal survives a reload, and a box is hidden with the element picker and brought back with Ctrl+Z](docs/demo.gif)

*Recorded with the real extension in a clean browser profile, on a demo page served from the recording computer. Re-record with `npm run demo`.*

## Something wrong on a website?

Open the Rockyweb toolbar popup on that page, choose **report a site problem**, pick what went wrong, then **copy report** and **open GitHub issue form**, and paste it in. The report holds only the site name (never the full address), your Rockyweb and browser versions, and the protection mode; in a private window or on a local address the site name is left out unless you tick it. You read and edit it before anything leaves your computer, and Rockyweb sends nothing itself. Issues on GitHub are public.

No popup to hand? Use the [site problem form](https://github.com/notfsx/rockyweb/issues/new?template=site-problem.yml) directly.

Want to help? [CONTRIBUTING.md](CONTRIBUTING.md) walks through turning a report into a fixture, a test and a pull request.

## What it does

- **Cookie banners:** answered with your choices through the consent platform's own controls where it can, and by finding the right button on dozens of others, in 14 languages. Pages left unscrollable are fixed.
- **Ads and trackers:** known ad networks, analytics, session recorders and advertising pixels are blocked with the browser's built-in request blocking; trackers that follow you across three or more sites lose their cookies.
- **One switch per site:** off, consent only, balanced (the default), strict, or your own mix.
- **Hide anything:** point and click, remembered per site, undone with one key.
- **Optional, experimental on-device AI** (off by default, for powerful computers): see [On-device AI](#on-device-ai-off-by-default-heavy-on-purpose).

## Using it

- **Popup:** the site, an on/off switch, "report a site problem", the protection mode (off, consent, balanced, strict) and live numbers.
- **Gear icon in the popup:** per-engine switches, cookie categories, an allow / cookies / block choice for every third-party domain, the element picker and a link to settings.
- **Element picker:** click to hide, arrow keys to widen or narrow, Ctrl+Z (Cmd+Z on Mac) to undo, Esc when done. Hidden elements are remembered per site.
- **Changes on this site (popup):** every page change you described and every page fix, each with on, off and delete.
- **Settings page:** default mode, cookie choices, custom mode, websites, learned trackers, page changes, and data (stats, export, import, reset).

## On-device AI: off by default, heavy on purpose

Everything in Rockyweb works without AI. On-device AI is a separate, experimental switch under settings, AI, and it is not meant for low-powered computers or for light browsing:

- **Turning it on is deliberate.** The switch opens a short explanation of the cost and a box to tick ("I understand it keeps a lot of memory busy and uses more battery") before "turn on" (or "download and turn on") works. First-run setup offers the same switch, with the same confirm, at the bottom of its general settings. "Describe a change" in the popup points to this page until AI is on.
- **Kept loaded (default while on).** From the moment Chrome starts, the service worker loads Gemini Nano and holds one session open, asks it a one-word question every 4 minutes so Chrome does not unload it, and keeps itself running with an extension call every 20 s (Chrome stops an idle worker after 30 s). A one-minute `chrome.alarms` alarm starts all of this again if Chrome stopped the worker anyway. Google's own guidance is to keep one empty session alive so the model stays ready. Switch "keep the model loaded" off to go back to loading on first use and letting go 10 minutes later.
- **Start Chrome at sign-in (recommended while on).** An optional `background` permission, requested only from that switch, makes Chrome start in the background when you sign in to your computer and keep running after its last window closes, so the model can be loaded before you open a window. It depends on Chrome's "Continue running background apps when Google Chrome is closed" setting. Turning AI off removes the permission.
- Light mode pauses all of it. Turning AI off cancels every request and lets the model go.

Measured on one Windows laptop with Chrome 158 (see [tests/nano/results.md](tests/nano/results.md)): with nothing open, the model was ready 9 to 13 s after AI was turned on and 16 to 19 s after Chrome started; it stayed loaded through 5, 15 and 30 minutes idle (about 5.2 GB in Chrome's model process) and answered an article overlay in about 2 s after each gap; a stopped service worker came back by itself within seconds; turning AI off let the model go within a minute. Not verified yet (this design is provisional): hours rather than half an hour, battery use, slower computers, and Chrome actually starting at sign-in with the `background` permission on each platform.

### Automatic optimisation

Off by default, and only available with on-device AI on. Turn on "automatically optimise protection for each site" under settings, AI, and Rockyweb quietly makes small, reversible, page-scoped adjustments where the right answer depends on context. Two are shipped:

- **Newsletter overlays:** hiding an unsolicited newsletter overlay on an article, while leaving the same kind of form alone on account, login and checkout pages, when you opened it yourself, or while you are typing in it.
- **Cookie banners no rule recognises:** only after the consent platform APIs, the button rules and the wording rules have all given up on a banner that still looks like consent, and only when your cookie choices refuse something. Rockyweb removes every button that accepts, opens settings, saves, subscribes, pays, signs in, postpones or leaves the page (in 14 languages, by label and by attributes), and the model may pick one of what is left as the refusal, or leave the banner. Rockyweb rechecks the page, clicks once, and verifies: the banner went away, the page did not navigate, and readable consent storage changed. A failed check is recorded and never retried on that site. A verified answer is remembered for the site by its button labels. Top frame only; never on a banner you opened yourself, in Light mode or in Incognito; per site, "don't answer cookie banners for me on this site" turns it off. A click cannot be undone, so the toolbar lists it and points to the site's own cookie settings link.

- **Model:** Chrome's built-in Gemini Nano through the `LanguageModel` API, run from the extension service worker (exposed there from Chrome 138, confirmed on Chrome 153). No cloud, accounts, keys or telemetry.
- **Only when needed:** cheap local rules first. The model is asked only about an overlay on an article that passed every rule and is still ambiguous; an ordinary page makes zero model calls.
- **Bounded authority:**
  - The model picks `hide_overlay` or `leave_unchanged` for one candidate ID, through a fixed JSON schema.
  - It never supplies selectors, code, URLs or network rules.
  - Low confidence, extra fields or anything stale are discarded.
  - The page is rechecked before anything is applied.
- **What the model sees:** compact signals (page type, position, field count, interaction state, a short heading treated as untrusted data). Never form values, passwords, cookies, URL query strings or history.
- **Memory:** a decision is remembered for that site and page type for 7 days, and an undo for 30 days. Both are invalidated when relevant settings change.
- **Undo:** the toolbar popup shows "automatic adjustments" with "undo" and "don't do this on this site" (for a cookie banner answer, which cannot be unclicked: "don't answer cookie banners for me on this site"). There are no on-page notifications.
- **Code switch:** `RW.AI_CONSENT_ENABLED` in `extension/shared/constants.js` turns the cookie banner part off entirely.
- **Never** runs in Incognito or in Light mode, and never overrides your explicit choices (cookie categories, saved consent, site and domain choices, "newsletter prompts" set to hide or leave alone).
- **Describe a change** (popup, gear) is separate and on request only: see [Page changes](#page-changes-describe-a-change-and-page-fixes).

On a computer that cannot run Nano everything else works as before; the AI controls are greyed out with an explanation. In a browser with no built-in model at all (Firefox, or Chrome before 138) they are not shown.

## Page changes: describe a change, and page fixes

Beyond the switches in the popup, Rockyweb can change how a page looks, and remembers it for that website.

- **Describe a change** (popup, gear): type what you want, for example "hide the app banner and make the text bigger". Rockyweb builds an outline of the page (up to 30 notable elements, each with a number and a short label) and asks Gemini Nano on your device. The model answers with settings and with changes from a fixed list: hide, keep in place (stop following the page), text size, width, line spacing, colours (dark, grey, stronger, warm), font, stop animations, let the page scroll, and stop videos playing by themselves. The change is shown on the page straight away; nothing is saved until you press apply.
- **Saved per website:** an applied change is stored for that site and applied again on every visit. Asking for the same thing again on the same site finds the saved change instead of asking the model.
- **Reversible:** "changes on this site" in the popup, and "page changes" in settings, list every change with on, off and delete. Switching one off removes its styles at once and puts back any setting it changed, unless you have changed that setting since.
- **Page fixes:** local rules notice a bar asking you to install an app, a video player floating over the text, a header taking a large part of the screen as you scroll, a promotional bar fixed to the screen, or a page that will not scroll for no visible reason. Settings, protection, page fixes: off, suggest (default: listed in the popup, nothing changes until you apply) or automatic (the obvious ones are applied and listed; with automatic optimisation on, the model is asked about the rest). A fix you switch off or dismiss is not suggested again on that site for 30 days. Per site: "don't suggest page fixes on this site".
- **Safety:**
  - The model never writes CSS, selectors, scripts or URLs. It picks an operation and an element number; Rockyweb generates the selector and builds the CSS from fixed templates, with numbers clamped to fixed ranges.
  - Every stored change is validated again by the service worker (and on import). Selectors are single, end in a tag, id or class, and can never be the page itself.
  - On every visit the page is checked before a change stays: a change that would hide the main content, the page itself or a form you are using, or that matches more than 10 elements, is taken off that page and the popup says why.
  - Styles are added with `chrome.scripting.insertCSS` at user origin, so page styles cannot override them, and removed exactly.
  - Page fixes never touch cookie notices, sign-in, payment, paywalls, age checks or anti-adblock messages, and never run in Incognito or Light mode.
- **Turn it off:** settings, protection, "let AI change pages, not only settings" (describe a change then changes settings only), and page fixes off.

## Light mode

A global operating choice, separate from the per-site modes. Precedence (in `runtimeCapabilities()`): your explicit choices, then the site's mode, then Light, then automatic optimisation.

- **Kept:** declarative blocking, link cleaning, element hiding, your site settings, and explicit newsletter choices.
- **Paused:**
  - on-device AI (describe a change, automatic optimisation, keeping the model loaded) and page fixes; their switches are greyed out in settings (or not shown, in a browser with no model at all);
  - tracker learning and request header observation (only top-level navigations are observed);
  - the third-party domain list;
  - deep page scanning and retries.
- **Cookie popups:** answered only for the consent platforms Rockyweb recognises, with one API attempt and three checks per page; unknown banners are left alone.
- Switching on stops pending work in open tabs; switching off restores everything.

## Protection modes

| Mode | Cookie popups | Ads and known trackers | Learned trackers | Hide ads | Clean links |
|---|---|---|---|---|---|
| off | no | no | no | no | no |
| consent | your choices | no | no | no | no |
| balanced (default) | your choices | blocked | cookies stripped | yes | yes |
| strict | reject all | blocked, plus a stricter list | blocked | yes, plus annoyances | yes |
| custom | your mix | your mix | your mix | your mix | your mix |

Changing any single switch on a site makes that site custom, starting from what its mode had on.

## How it works

- **Settings:** `shared/config.js` holds `getEffectiveConfig(state, hostname)`, the one place that decides what runs on a site. Sites are keyed by registrable domain, so `shop.example.com` uses the `example.com` profile.
- **Network blocking:**
  - Static `declarativeNetRequest` rulesets (`rules/*.json`, built from `shared/filter-lists.js`).
  - Dynamic rules compiled from your settings by `shared/rules-compiler.js`. The priority ladder is at the top of that file.
  - Blocked analytics and ad scripts are swapped for harmless stand-ins (`surrogates/`) so pages that call them keep working.
- **Tracker learning:** the service worker watches third-party requests (observe only). A domain that sets or sends an identifying cookie on 3 or more sites is learned. Payment, login and captcha providers are never restricted; shared CDNs are at most cookie-stripped.
- **Cookie popups:** three layers, tried in order:
  1. The consent platform's own API, injected briefly into the page and retried from the service worker so page loads are never delayed.
  2. Button rules for about 35 platforms (`engines/consent-rules.js`).
  3. Wording-based detection in 14 languages for unknown banners.

  Pages left unscrollable afterwards are fixed. The engine never overrides a choice you already made on a site.
- **Element hiding:** CSS injected with `chrome.scripting.insertCSS` at user origin, so pages can't override it.

## Privacy

Everything stays in the browser (`chrome.storage.local` and `chrome.storage.session`). No servers, analytics or remote code. Optional sync (off by default) copies settings, per-site modes and saved page changes through `chrome.storage.sync`, within its quota, and never trackers, statistics or Incognito changes. See [PRIVACY.md](PRIVACY.md).

How much tracking it stops, measured on 43 real websites and two public tests with Rockyweb off, Balanced and Strict: [tests/sites/privacy.md](tests/sites/privacy.md). In short (measured 2026-11-20): tracker requests per page from a median of 13 to 5 in Balanced and 2 in Strict, third-party tracker cookies from 660 to 21 and 17 across the pages, and adblock-tester.com from 41 to 58 and 61.

## Install for development (load unpacked)

The loadable extension is the **`extension/`** folder. Everything else is tooling and is not shipped.

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick the `extension` folder.
3. Pin Rockyweb to the toolbar.

Chrome 116 or newer. No build step is needed.

A fresh install opens a two-step setup (`options.html#welcome`). Protection already runs with the defaults before it, and closing the tab half way changes nothing.

1. A short intro to what Rockyweb does, with a next button.
2. The general settings for every website: default mode, the answer to cookie popups, and how hard Rockyweb works, already set to the defaults, so done with nothing changed keeps them. Choices are saved on done. Only when Chrome reports that this computer can run its on-device model, the on-device AI switch sits at the bottom: off, and turned on through the same explanation and confirm as under settings, AI. Opening setup never downloads the model; only "download and turn on" does.

After done, the settings page opens. Changes for a single website live on the toolbar icon. Updates never open setup.

## Firefox (desktop, in testing)

Rockyweb runs in Firefox 142 or newer from the same code. It is not on addons.mozilla.org yet, so there is no public install link; to try it, build it and load it as a temporary add-on:

```bash
npm run build:firefox
```

Then open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and pick `build/firefox/manifest.json`. Firefox removes a temporary add-on when it closes. `npm run start:firefox` does the same in a fresh profile with web-ext.

`scripts/build-firefox.mjs` copies `extension/` to `build/firefox/` and writes a Firefox manifest: the background files run as an event page (Firefox has no extension service workers), the add-on ID is `rockyweb@notfsx`, the minimum version is 142.0, data collection is declared as none, and the name is shortened to the 45 characters addons.mozilla.org allows. The `extension/` folder and the Chrome package are not changed by it.

What works in Firefox, checked by `npm run test:firefox` in Firefox 142.0 and 161.0.1: cookie banners refused with your choice (including a banner whose biggest button accepts), the choice kept after a reload, consent platform APIs called in the page, ad blocking and its count, the analytics stand-in, tracking parameter removal, tracker learning, the per-site switch, the element picker with Ctrl+Z, Light mode, "report a site problem" (it reads the Firefox version), sync writing only settings to Firefox's sync storage, the event page waking again after Firefox suspends it, settings kept after a restart, and the notice when access to websites is withdrawn. Sync between two real computers through a Firefox account was not tested.

What is different: the on-device AI features need Chrome's built-in model, so Firefox does not show them. Optional sync goes through Firefox Sync (with add-ons ticked in Firefox's sync settings).

Not done yet: Firefox for Android (not declared in the manifest; the element picker relies on a mouse and keyboard, and nothing was tested on a phone) and Safari.

## Development

```bash
npm test               # unit tests (node:test, no dependencies)
```

```bash
npm run verify         # static checks: referenced files, message actions, rule validity, code hygiene
```

```bash
npm run test:e2e       # end-to-end tests in Chromium (needs Playwright)
```

```bash
npm run test:upgrade   # install 1.0.0 with real choices, update in place to this version, check nothing was lost
```

```bash
npm run test:a11y      # axe-core on the popup and settings pages, plus a keyboard-only pass
```

```bash
npm run test:soak      # about 200 navigations with service worker restarts; looks for accepts, drift and leaks
```

```bash
npm run test:sites     # real UK and EU websites, browse only; writes tests/sites/results.md
```

`npm run test:sites` visits each site in `tests/sites/corpus.json` once per configuration plus one reload, one site at a time, and clicks nothing itself. Screenshots and raw results stay in `tests/sites/.out` (git-ignored). Results depend on where the machine is: the committed baseline was run from the United States.

To check a browser with no built-in AI at all, point `ROCKYWEB_CHROME` at an older Chrome (for example Chrome for Testing 116) and run `node tests/e2e/run-ai-absent.mjs`. The core suite runs the same way: `ROCKYWEB_CHROME=<path> node tests/e2e/run-e2e.mjs`.

```bash
npm run build          # regenerate rules/*.json and the icons (icons need Playwright)
```

```bash
npm run package        # verify, then build dist/rockyweb-chrome-<version>.zip for the Chrome Web Store
```

```bash
npm run package:all    # verify, lint the Firefox build, then build both dist/rockyweb-chrome-<version>.zip and dist/rockyweb-firefox-<version>.zip
```

```bash
npm run inspect:package -- dist/rockyweb-chrome-1.3.0.zip dist/rockyweb-firefox-1.3.0.zip   # open the zips and check what a reviewer will see
```

```bash
npm run lint:firefox   # build build/firefox and run Mozilla's web-ext lint on it
```

```bash
npm run test:firefox   # real Firefox, headless, through WebDriver BiDi; ROCKYWEB_FIREFOX=<path> picks the browser
```

```bash
npm run perf           # compare Light, Full with AI off and Full with automatic optimisation
```

```bash
npm run test:nano      # real Gemini Nano on your own machine (see tests/nano/run-real-nano.mjs)
```

```bash
npm run store:assets   # regenerate the store screenshots and promo tiles (needs Playwright)
```

```bash
npm run demo           # re-record docs/demo.gif in a clean profile on a labelled demo page (needs Playwright)
```

```bash
npm run test:smoke     # core flows in an installed Chrome, Edge or Brave (SMOKE_BROWSER=<path>), loaded over the DevTools pipe
```

Playwright and axe-core are dev dependencies: run `npm install`, then `npx playwright install chromium`.

`npm run test:nano` loads `extension/` into your own Chrome through the debugging pipe, so no "Load unpacked" click is needed. Set `NANO_PROFILE` to keep its profile (and the multi-GB model) out of a synced folder such as OneDrive, and `NANO_DOWNLOAD=yes` to start the model download without asking.

Store submission text, permission justifications and image list: [store/LISTING.md](store/LISTING.md) for Chrome, [store/FIREFOX.md](store/FIREFOX.md) for Firefox.

## Layout

```
extension/      the extension (manifest, background, content script, popup, options)
  shared/       settings, filter lists, rule compiler, element hiding lists
  engines/      cookie popup rules and the consent platform API engine
  surrogates/   stand-ins for blocked analytics and ad scripts
  rules/        static blocking rules (generated)
  ui/           theme, fonts and UI helpers
  icons/        icons (generated from assets/rocky-logo.webp)
assets/         logo source artwork (not shipped)
docs/           the README demo and the two-minute test for UK and EU testers (not shipped)
scripts/        build, verify, package and store image scripts; build-firefox.mjs writes the Firefox build
store/          Chrome Web Store and Firefox Add-ons listing text and images
tests/          unit tests, the Chromium end-to-end suites, and tests/firefox/ for real Firefox
build/          generated Firefox build (git-ignored)
dist/           built store zips (git-ignored)
```

## Known limitations

- The registrable domain uses a built-in list of common multi-part suffixes, not the full Public Suffix List.
- When a banner offers only reject or accept, "necessary and functional only" is answered with reject.
- Learned-tracker rules are scoped by the requesting frame, so a cross-site iframe follows its own site's settings.
- The stand-in scripts are web accessible, which lets a page detect that the extension is installed.
- The browser suites (`npm run test:e2e`) and `npm run perf` use a deterministic model double in place of `LanguageModel`. Real inference is covered by `npm run test:nano` (see below).
- After every Chrome start, Chrome loads Gemini Nano the first time something asks for it: 285 to 352 s on the test laptop in the latest runs (measured, three Chrome starts; 167 to 937 s in earlier rounds, and it depends on the hardware). "Describe a change" waits for it, says so, and the load goes on if you close the popup. Automatic optimisation leaves overlays alone until the model is ready (each request gives up after 20 s, later ones are answered at once while the load goes on).
- Chrome unloads the model about a minute and a half after the last session closes (measured once: 94 s), and drops it about 5 minutes after its last answer even with a session open (measured twice). Loading it again took 176 to 292 s. Rockyweb keeps a session for 10 minutes after each "describe a change" and asks it a tiny question every 4 minutes meanwhile: a request 5 and 9 minutes later answered in 5.1 and 3.7 s (measured once). After the 10 minutes, the next request waits for a reload. This relies on Chrome behaviour that is not documented. With "keep the model loaded" on (the default once on-device AI is on), Rockyweb loads the model when Chrome starts and keeps it, as described under [On-device AI](#on-device-ai-off-by-default-heavy-on-purpose).
- While the model is loaded, Chrome's own model process holds about 5 GB of memory and 3 GB of video memory, and during the 10 minute keep Rockyweb's service worker stays running.
- In Brave with Shields on (the default), Shields blocks known ad scripts before Rockyweb sees them, so Rockyweb's ad count leaves those out; the ads are still blocked. Cookie banners, the site switch and the element picker work as in Chrome.
- Sync was checked with unit tests and a browser check that plays the part of a second computer by writing Chrome's sync storage directly. Two real computers signed in to one Google account were not tested, nor Chrome's own sync timing between them.

## Real Gemini Nano: what was verified

Checked on 2026-11-15 (third round up to 2026-11-19, loading as a user meets it on 2026-11-20) on Windows 11, Chrome 157, RTX 3080 Laptop GPU, 47 GB RAM. Details and numbers: [tests/nano/results.md](tests/nano/results.md); raw report: `tests/nano/nano-report.json`.

- **Real Nano, measured:**
  - "Describe a change" right after a Chrome start, as a user meets it (`tests/nano/user-flow.mjs`): first answer in 316.5 s on the first try, against 1430 s and 14 tries in the committed 1.1.0; the same request 5 and 9 minutes later in 5.1 and 3.7 s.
  - The service worker path with every Rockyweb page closed (`npm run test:nano` passes): article overlay hidden with exactly one model call, ordinary page zero calls, session released when idle, cold model times out cleanly and the next request within a minute is answered at once.
  - The same without a debugger on the worker: Chrome stopped the idle worker after 31 s three times, each next decision still hid the overlay (2.7 to 3.2 s from navigation), and memory stayed flat.
  - The cold start in a plain Chrome launch: 492 s for the first prompt, against 504 s with debugging, so the delay is Chrome loading the model, not the test setup.
  - "Describe a change" on 11 requests: 11 right in the final run, including "turn off ad blocking but keep blocking trackers" (only the ad blocking switch changes).
  - "Describe a change" on a wider set of 20 harder phrasings: 16 right; the 4 misses were no change or a near miss, each a preview to confirm.
  - Cookie banners no rule recognises, 21 fixtures: recall 10 of 10, precision 10 of 11 ("Skip for now" was clicked, not an accept; now filtered), 0 accept clicks, 0 navigations.
  - A 200-navigation soak: every page kind 40 of 40, 0 accepts, settle median 3.4 s, extension memory 32 to 49 MB.
  - 46 real UK and EU websites with the model warm: the banner AI never needed to act (0 attempts), 0 accepts.
  - From navigation to hidden: 2.7 to 3.2 s, down from 4.3 to 5.7 s.
  - The paired fixtures, latency and memory (first round).
- **Real Incognito window, measured:** allowed in Incognito, a private window makes no AI requests, learns no trackers, leaves no tab record in `chrome.storage.session` and nothing in the export; a normal window in the same run does all of those.
- **Model double:** the 47 automatic optimisation, Light and consent browser checks, the settings download and availability states, and `npm run perf`.
- **No model at all:** the 37 core browser checks and the greyed-out AI controls in Chromium where `LanguageModel` reports `unavailable`, and 5 checks in Chrome for Testing 116, which has no `LanguageModel` at all (the AI page is left out there; this check was updated for 1.3.0 and is also covered in real Firefox by `npm run test:firefox`).
- Choices you make yourself in an Incognito window (for example a site's mode) are saved like any other choice, but never synced. Rockyweb never learns from or records private browsing on its own.
