# Agent Desktop implementation plan

**Scope:** private feature branch, no merge or deployment. Architecture in [design](../specs/2026-12-25-agent-desktop-design.md).

1. Integration: inspect exact official 0.0.35 scaffold, adapt native and web host build configuration, pin matching runtime/CEF/builder and lock dependency graph. Publish small feature branch checkpoints before opening PR.
2. Security: portable shared provider registry; reject unsafe URL/credential fields, keep optional configuration in host memory; approved ID-only fallback. Verify native CEF API and ownership, do not claim a navigation veto or cookie partition.
3. UI: actual ReactLynx desktop components, responsive navigation and toolbar, native `<webview>` for active provider, visible origin/load/error and deliberate fallback. Official web preview reuses components without CEF or real-site calls.
4. Integration/QA: portable tests, typecheck, real Lynx bundle and web preview build, browser interaction and light/dark screenshots. Windows CI package inspection only until interactive native runtime is actually verified.
5. Delivery: exact tested commit tree, feature PR, durable screenshots and run instructions; identify blocked Windows/provider acceptance separately. Do not submit secrets or other private files.
