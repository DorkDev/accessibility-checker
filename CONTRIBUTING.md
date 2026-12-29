# Contributing

Thank you for helping make websites usable by more people.

- Open an issue to describe a reproducible barrier, coverage gap or improvement. Use synthetic fixtures rather than client websites or private reports.
- Keep changes small, with tests. Run `npm ci` and `npm test` using Node.js 20+ and Chrome/Chromium.
- Confirm findings against the relevant WCAG criterion and the underlying engine. Browser-computed tree and keyboard evidence are diagnostics, not conformance verdicts.
- Keep the scanner local, bounded, and free of credentials, telemetry, paid services and automatic form submissions. Avoid new dependencies unless justified.
- Keep HTML output escaped, printable and accessible. Preserve clear status for failed or incomplete work, and document new limits.
- Include a synthetic regression test for a bug fix. Never publish someone else's scan data or personal information.

Real screen-reader and disabled-user testing are essential complements to automated results.
