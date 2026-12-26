# Agent Desktop

A personal, Windows-first Lynxtron desktop workspace for ChatGPT/Dot, Muse, Grok and additional configured agent services. The lightweight local shell organizes the providers; the **provider's own web interface** supplies account sign-in, conversations and AI responses. This is not an official provider client and is not a new AI chat backend.

## Run locally

Requirements: Windows 11 x64, Node.js 24 and npm. The Lynxtron and CEF WebView runtime packages are pinned together at `0.0.35`.

```powershell
npm ci
npm start
```

**Current Windows package blocker:** the official 0.0.35 Windows runtime
reproduces a missing security-fuse wire error. Do not distribute incomplete
installer output or bypass the fuse gate. See the [verified blocker and
supported recovery](docs/native-acceptance.md#windows-package-blocker-lynxtron-0035).
The native dev command and the web preview are distinct from a verified
installed Windows package.

Run the checks and build a private development package:

```powershell
npm test
npm run typecheck
npm run pack
```

The build outputs are under `dist/`. Local packaging never publishes a release. Windows Actions artifacts, when a package gate passes, are development artifacts, not signed production installers. Do not disable operating-system security protections to run them.

On Linux, use the portable unit/type/UI build checks; the native windowed CEF desktop is not supported there. To see the same UI components through Lynx for Web (from a fresh install on Linux):

```sh
npm ci --ignore-scripts
npm run build:web
npm run preview
```

Open the printed local-loopback URL. For real-browser interaction tests and synthetic screenshots:

```sh
npx playwright install chromium
npm run test:browser
```

The browser test denies external requests and writes screenshots under `test-results/browser/`. It exercises mouse-based shell interaction only, openly reports that native WebView is unavailable, and cannot establish native CEF or live account support. The current Lynx for Web preview does not expose reliable Tab focus or semantic controls; native Windows keyboard/screen-reader acceptance remains unverified. See [native acceptance](docs/native-acceptance.md) for installed Windows verification.

## Automatic Preview releases

Every update to the private repository's `main` branch (including PR merges)
runs the existing Windows package and browser verification in parallel. Each
main commit is verified independently. Only after both jobs pass, a separate
job with narrowly scoped write permissions downloads the exact run's inspected
Windows x64 installer, verifies its source commit and SHA-256, and publishes a
[GitHub Preview release](https://github.com/KB01111/agent-desktop/releases).
The tag is `v<package-version>-preview.<run-number>.g<full-commit-sha>`; the
installer retains its package version. Each release includes the installer,
`SHA256SUMS.txt`, and `SOURCE_COMMIT.txt`. A pre-existing tag is never moved or
overwritten; if publication stops after creating a tag, inspect the existing
tag/draft and recover it deliberately before retrying. Feature branches, pull
requests, tags and manual dispatches never publish releases. A failed gate
publishes nothing. Preview releases are not marked Latest or Stable and are
not a signed production distribution or an in-app updater. The Lynxtron fuse
blocker above still prevents publishing until normal packaging succeeds.

## Redesigned UI gallery

See the [before/after gallery](docs/screenshots/README.md) for the refined
workspace, light/dark themes, compact sidebar and structured settings. These
screenshots are from the actual shared ReactLynx UI in Chromium.

## Providers and sign-in

- Use the dedicated provider entries to open each service's real HTTPS UI. An unconfigured or unavailable service is not represented as a connected account. The application cannot assert that an authenticated ChatGPT account has an available Dot, Muse or other agent feature.
- Sign in using the provider's normal first-party UI. The shell should never request your provider password, token or exported browser cookies. Complete MFA or CAPTCHA yourself. Some providers may prohibit embedded CEF sign-in; use the explicit external-browser option in that case. No independent session or chat data is imported from your normal browser.
- The current web origin matters. Verify it against the provider before entering credentials, and do not enter credentials on unexpected pages. CEF navigation events report page transitions, not a pre-request network security barrier. App-local web storage is not proven to be partitioned per provider; same-origin services can share their browser session. Keep application profile data private.
- The optional custom service or Buzz workspace is an explicitly configured destination. Buzz is a separate task-handoff and approval boundary, not a replacement chat transport. No automatic chat-history export, cross-agent messaging, cloud account creation or hidden consumer-account wake is implied by opening a page. See [Buzz](https://github.com/KB01111/buzz) for the separate workspace.

## Verification

The Windows verification workflow runs tests, type checking and native package construction using the lockfile. Package construction and inspection are not proof that the app runs interactively. Provider sign-in, conversation switching, webview security and actual account access must be checked on the installed Windows build using [the acceptance checklist](docs/native-acceptance.md). A failed or skipped gate is not a pass.

Upstream: [Lynxtron](https://lynxjs.org/lynxtron/) · [CEF WebView](https://lynxjs.org/next/lynxtron/api/%40lynx-js/cef-webview/index.html).
