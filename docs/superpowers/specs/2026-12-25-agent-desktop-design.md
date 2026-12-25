# Agent Desktop design

## Goal
A private desktop workspace for ChatGPT Dot, Muse, Grok and deliberate optional HTTPS destinations, using ReactLynx rendered by Lynxtron and the official CEF WebView. The native shell is a launcher and browser surface, not a replacement model, consumer API, agent orchestrator or login broker.

## Product
- One native shell, a compact sidebar of real provider destinations, a toolbar showing selected and observed origin, load/error state, reload and explicit browser fallback. Neutral light/dark palette and a restrained desktop layout inspired by Impeccable's Operate design principle.
- Built-in launch destinations: ChatGPT Dot (https://chatgpt.com/dots), Muse (https://muse.ai/) and Grok (https://grok.com/). Optional Buzz and custom provider endpoints are operator-entered trusted HTTPS URLs and exist only for the current host session.
- Use one active native WebView; switching may reload. Do not claim provider sessions are isolated or that work/history is synchronized.
- The official Lynx for Web host shares the same native UI components for browser review. Mark its viewport as a preview: it cannot run CEF, does not embed provider sites or simulate their login/messages, and does not issue provider calls. No fake live status.

## Trust boundaries
The main process owns configured provider URLs and validates explicit fallback by identifier, never arbitrary remote-supplied shell URLs. Web content is untrusted. Do not expose host APIs to the CEF page, inject JavaScript, process page messages, extract cookies, automate login, bypass provider restrictions, auto-open popup URLs, or trust location events as pre-navigation veto. CEF's location event is observation only; show the observed origin and an off-provider warning. Normal provider-managed login may redirect; compatibility and popup behavior must be individually verified. CEF maintains its own app profile; no per-provider isolation claim.

Development assets use the scaffold's native build path. Production packages use the official matching Lynxtron/CEF 0.0.35 runtime and autolink builder. No paid services, deployment or provider calls are required for local verification.

## Acceptance
1. Portable provider/host contract tests verify canonical HTTPS URLs, explicit configured destinations, no arbitrary external launch path.
2. Strict TypeScript, shared native UI bundle, official web-host preview and screenshot interactions pass.
3. Windows CI performs locked install/build/package checks. A human must still launch the actual Windows app, verify CEF load/error/current-origin behavior, and use their own provider-managed sign-in where supported. No successful provider login or real native runtime claim without that evidence.
