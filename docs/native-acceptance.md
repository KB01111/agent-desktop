# Native desktop acceptance

The desktop is a third-party wrapper around providers' own web interfaces. A real provider sign-in and a usable account are **manual acceptance**, not an inference from a package build or a fixture. Never put passwords, cookies, access tokens, private conversation contents, or account-identifying screenshots in CI logs, issues, or artifacts.

## Evidence levels

| Gate | Evidence required | Does not prove |
| --- | --- | --- |
| Portable checks | Clean lockfile install, type checks, and policy/unit tests on the exact commit | A native window can start |
| Windows package | Windows x64 runtime and CEF native dependencies built/staged on the exact commit; package contains the app entry, bundle and native runtime | CEF renders a page or users can sign in |
| Browser preview | Compiled shared Lynx UI in real Chromium; synthetic interactions with all non-local requests blocked | CEF window, system-browser launch or live provider account access |
| Offline native smoke | Packaged executable starts and actual native renderer/CEF loads an explicitly controlled local fixture; bounded success/failure marker | Provider OAuth, account/chat access, popups, permission prompts or streaming |
| Installed Windows acceptance | User runs the exact package on standard-user Windows 11 x64 and exercises the cases below | Support for other operating systems/accounts or future provider changes |

Record each gate as PASS, FAIL, or BLOCKED, with commit SHA, OS/architecture, command and observed result. A skipped gate is BLOCKED, not PASS. A process merely alive, an HTML mockup, a successful npm build, or an external-browser link is not native webview evidence. Treat an absent/failing CI job or an untested native runtime as unverified. Run new verification after each change to the commit.

## Windows package blocker (Lynxtron 0.0.35)

Development packaging uses the matched 0.0.32 stack. It predates fuse support. The public preview gate remains blocked. The following evidence applies to 0.0.35.
The [Windows job for d51d093](https://github.com/KB01111/agent-desktop/actions/runs/51798149500/job/160154772607)
passed all 15 policy/unit tests and type checking, built the Lynx/desktop
bundles, then failed while applying the packaged security fuses:
`Unable to locate a Lynxtron fuse wire in the target binary`.

The official [Windows x64 0.0.35 release archive](https://github.com/lynx-family/lynxtron/releases/download/v0.0.35/lynxtron-v0.0.35-win32-x64.zip)
was independently downloaded and matched the published SHA-256 digest
`59931b3706732ac21c7ad54605b7f47637b9ce7a8a84f52dd2257d3ac691dc2f`.
Its unmodified `lynxtron.dll` reproduces the same exception with the matching
installed fuse reader (replace the example path with the extracted DLL):

```js
import { getCurrentFuses } from '@lynx-js/lynxtron/fuses';
await getCurrentFuses({ binary: 'C:/path/to/extracted/lynxtron.dll' });
```

The upstream [0.0.35 fuse reader](https://github.com/lynx-family/lynxtron/blob/v0.0.35/src/packages/lynxtron/fuses.js)
and [builder](https://github.com/lynx-family/lynxtron/blob/v0.0.35/src/packages/lynxtron-builder/fuses-packaging.js)
require a valid version-1 fuse wire in the DLL and fail before writing if it
is absent. The independently checked official Windows 0.0.34 release and
0.0.35 devtool archives also lack the marker; neither is an established safe
workaround. An optimized GCC build of the upstream fuse source elided its
non-volatile wire in a local diagnostic, but the actual Windows compiler
cause remains unverified.

Keep the Windows package gate and fuse validation intact; do not distribute
the incomplete unpacked output. Recheck a matching official patched
runtime/builder/CEF version when released, run normal packaging, verify the
resulting fuse policy and native dependencies before installed Windows
acceptance. Portable builds and the browser preview remain separate evidence.

## Windows manual acceptance

Use a disposable local browser/application test profile and normal, non-admin Windows account. Start from the built, exact commit; verify the unsigned development package before launching and keep OS/browser security protections enabled. Do not copy any existing browser profile or log credentials. Use only a real provider account which the operator is authorized to access, with synthetic chat text only. If sign-in is unavailable in CEF, use the normal external-browser flow instead; this does not connect the account to the wrapper.

1. Start the shell twice, close/reopen, minimize and restore it. Check the visible window, native controls, keyboard focus, 100% and 150% display scaling, narrow layout, resizing, app exit, and no left-behind browser process. An unexpected crash or an unresponsive UI is a FAIL.
2. Switch between ChatGPT/Dot, Muse, Grok and any configured additional service. Confirm the label, expected provider URL, and current actual origin are consistent for each view. A placeholder or setup screen for a missing URL must not look like a logged-in chat. Confirm no old view is shown under another provider's label.
3. For each configured provider, sign in only through that provider's own UI. Record whether the sign-in flow, MFA/CAPTCHA, redirects, callback and popup flows work in the CEF view. If the provider rejects an embedded browser, stop and use the explicitly requested external-browser fallback. Do not change the user agent, intercept passwords, bypass authentication, disable certificate checks or weaken security settings to make this pass.
4. Open an existing conversation and a new test conversation, submit harmless synthetic text in the provider UI, verify actual streaming/final responses, and switch between providers. Check that the host does not display another agent's private conversation, inject messages or copy chat history. Check session behavior after reopening and explicit provider logout. A successful provider page load is not proof of an authenticated Dot, Muse or Grok session.
5. Test navigation boundaries using safe test URLs and controlled content: unexpected HTTPS origins, lookalike domains, non-HTTPS/local-file URL schemes, credential-bearing URLs, redirects and popups. Confirm current origin/status is accurate, disallowed content does not remain presented as the trusted provider, and external-browser opening requires an explicit user action. A post-navigation callback is observational, not a pre-request network veto; note any navigation side effects. Confirm remote content has no privileged native messaging bridge, shell execution or filesystem access. Inspect CEF sandbox/runtime behavior before treating untrusted content as production safe.
6. Test sign-in failure, page load error, offline operation, reload, cancellation and repeated switching while a page is loading. Provider unavailability must not produce synthetic or cached success/connection claims. External fallback remains explicit; external browser login does not share its cookies automatically with the CEF app profile.
7. Optional local agent-handoff setup: only open an intentionally configured, authorized Buzz workspace/bridge. Confirm the wrapper does not take provider credentials or secretly forward chats/attachments. Send a synthetic, explicitly confirmed handoff using the separate workspace authority, then inspect the receipt, ownership, cancellation and failure reporting there. Do not turn this into a direct provider automation or inbound consumer-account wake mechanism.

## Known boundaries

- The target is Windows x64 first. Official Lynxtron packages and platform support are described in [Lynxtron docs](https://lynxjs.org/lynxtron/introduction). Portable Linux checks do not qualify a windowed Linux application.
- Browser preview accessibility is currently limited: real Chromium keyboard testing found Tab focus stayed on the document body and the accessibility tree exposed text rather than actionable controls. The app supplies Lynx-native focus and accessibility attributes, but Lynx for Web does not translate them reliably ([upstream issue #3715](https://github.com/lynx-family/lynx-stack/issues/3715)). Mouse-based browser flows pass; browser keyboard accessibility does **not** pass. Native Windows keyboard focus and screen-reader acceptance are separate, still BLOCKED.
- Native CEF uses the app's local profile; dedicated per-provider profile isolation has not been established. Same-origin services can share the origin's browser storage. Treat normal provider logout and removal of local profile data as separate concerns; do not assume closing a view clears cookies. Profiles and private data must stay local.
- The wrapper is not a first-party ChatGPT/Dot, Muse or Grok desktop client, does not own those providers' identity or conversations, and cannot guarantee continued embedded login support. A security review of the upstream CEF runtime, native bindings and package update/signing process is a separate production gate.
- The Buzz handoff system coordinates explicit tasks independently; it is not the chat transport or account/session authority. Actual authorized bridge/worker integration requires its own live acceptance.
