# Accessibility Checker

A free, local, open-source checker from DorkDev. Find actionable accessibility problems in websites before they become barriers.

This is a standalone adaptation of our original accessibility scanner. It uses **axe-core** in real Chromium, at desktop, phone and narrow-phone widths, and generates an offline HTML report (printable to PDF) and structured JSON. No account, AI, paid API, or telemetry from the checker itself.

## Quick start

Install Node.js 20 or newer and Google Chrome (or Chromium). Run:

```sh
git clone https://github.com/DorkDev/accessibility-checker.git
cd accessibility-checker
npm ci
npm run scan -- https://example.com
```

Scan only sites you own or have permission to test. For a small sample of linked public pages:

```sh
npm run scan -- https://example.com --pages 4
npm run scan -- http://localhost:3000 --out reports/local-test
```

Open the reported `report.html` in your browser; use Print → Save as PDF to share a copy after reviewing it. The default output is under `reports/` (ignored by Git); files are never overwritten. `--pages` defaults to 1 and allows 1–12; additional same-origin header/navigation/footer URLs are selected from the first scan. `--chrome /path/to/chrome` specifies the browser executable if Chrome isn't found. Only full HTTP(S) addresses without credentials or query parameters are accepted. Cross-origin document navigation (including embedded frames) is blocked where interception permits; scans that end on another origin are rejected. Same-origin frames are injected with axe when possible, and frame coverage may be incomplete. The report records same-origin injections and skipped frames. Use the site's canonical URL.

## What it checks

- WCAG 2.0, 2.1 and 2.2 level A/AA automated rules supported by axe-core.
- Each sampled page at 1280, 375 and 320 CSS pixels.
- Rule severity, criteria references, counts and sample element selectors, existing axe guidance and unresolved/manual-review rules.
- Failed or partial scans are explicitly distinguished from a completed scan with no detected failures.
- Chromium accessibility-tree diagnostics at each viewport: exposed headings, landmarks, controls and computed names (including unnamed controls to review). The detailed lists are bounded to 150 items. The tree covers the main frame only; location clues are included for up to 20 unnamed controls.
- Desktop-only keyboard sample: up to 40 Tab presses, stop order with Chromium-computed names, possible hidden/offscreen, clipped, tiny, or obscured focus evidence, and potential repeat/trap hints. No clicks, activation or input. A viewport has a 60-second overall deadline. It stops at an iframe boundary, navigation, or wrap/repeat. Mobile screen-reader gestures are not simulated.

Examples of automated checks: some text contrast failures, missing image alt attributes, buttons and links without accessible names, missing form labels, page language, ARIA properties, and certain target-size or zoom issues when applicable. The report never assigns a percentage of compliance.

## What it cannot establish

A clean automated result is **not a WCAG conformance finding, ADA compliance determination, legal advice, or guarantee of accessibility**. It covers only the rendered page states at the time of the scan. The tree and Tab diagnostics support human review, not actual VoiceOver/NVDA/Orca speech. They can reveal possible barriers but cannot prove accessibility; iframe coverage may be incomplete. Many issues require manual judgment or assistive technology testing: keyboard traps and focus, meaningful alt text, reading order, accessible form flows, captions, reflow and PDFs, for example. Test with people with disabilities whenever possible.

Useful references: [WCAG 2.2](https://www.w3.org/TR/WCAG22/), [W3C accessibility evaluation](https://www.w3.org/WAI/test-evaluate/), [axe-core](https://github.com/dequelabs/axe-core).

## Data and safety

This is an **operator-run local CLI**, not a public scanning service. The browser fetches the target and read-only page resources (including third-party resources). The checker itself does not send results to a remote service. Target websites can receive ordinary network requests, including the browser user agent and your IP address. A fresh browser context is used for every viewport; no browser profile, login, or saved cookies. The tool blocks non-GET/HEAD requests, downloads, service workers and WebSockets, and rejects cross-origin page results. Browser redirects and resource fetching can still make network requests to other origins. Page scripts and GET requests can still have side effects; do not scan untrusted sites or sensitive, authenticated, or administrative URLs. Do not run this CLI as an internet-facing service without an isolated browser/network and independent security review. Keep reports private before sharing: URLs, element selectors, computed accessible names, and descriptions may identify private page content. The scanner does not read field values as part of the keyboard diagnostics.

`npm run scan` returns 0 for a completed scan without automated failures, 1 for detected automated failures, 2 for any incomplete/failed viewport scan, incomplete diagnostic capture or CLI error. Skipped embedded frames are disclosed separately and require manual testing. Run `npm test` with Chrome installed to test synthetic local-only fixtures; no external website is needed.

## License

Original project code: MIT. Dependencies remain under their respective licenses; axe-core is MPL-2.0 and playwright-core is Apache-2.0. Neither dependency is vendored here. Contributions and accessibility-focused improvements welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
