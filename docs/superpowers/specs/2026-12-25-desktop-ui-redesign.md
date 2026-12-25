# Agent Desktop refined interface

## Direction
Redesign the existing native ReactLynx UI into a calm, functional agent
workspace rather than a generic empty launcher. Apply Impeccable's Operate
direction: useful hierarchy, quiet details, legible typography, clear action
priority and restrained visual identity. Use the actual shared native/web
components; do not make a secondary mock or mimic provider branding.

## Experience
- A compact, deliberate desktop navigation rail with distinct neutral provider
  marks, recognizable selected state, workspace and settings affordances,
  light/dark controls, and a collapsed mode that preserves context.
- A concise browser toolbar with full visible destination and observed-origin
  distinction. Native load/error, redirects, provider login and fallback remain
  explicit. Native CEF should occupy the entire available content canvas when
  ready; no decorative panels obscure a live page.
- A composed preview launchpad instead of a large empty slab: provider-specific
  purpose, launch URL, practical next step and honest preview/native status.
  Never simulate chats, connected accounts, messages or agent actions.
- A clear, structured settings workspace for built-ins and optional Buzz/custom
  HTTPS destinations, grouped fields, inline validation and purposeful actions.

## Constraints and acceptance
Preserve host-owned provider policy, current native WebView lifecycle and
explicit fallback. No automatic external requests, no fabricated online
presence. Native keyboard/CEF/license/login acceptance remains separate from
actual Lynx for Web Chromium evidence. Verify dark/light, compact layout,
provider switching and configure/edit/remove, invalid addresses, clean output
and zero external preview traffic. Compare real before/after screenshots.
