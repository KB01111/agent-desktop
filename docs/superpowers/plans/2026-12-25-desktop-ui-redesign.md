# Agent Desktop UI redesign plan

1. Base this separate stacked feature branch on exact baseline `503b6e0`
   (first native workspace PR). Preserve baseline and no main/merge operations.
2. Use independent Impeccable design critique and UX architecture review;
   refactor visual presentation in the real shared ReactLynx shell, preserving
   native WebView/host-owned registry and honest preview boundaries.
3. Rebuild native and official web targets, typecheck, run all portable
   contracts and real Chromium interactions. Independently review final visual
   hierarchy, compact widths, keyboard/AX caveats and provider privacy.
4. Save the exact baseline screenshots and new actual browser screenshots as
   visible evidence, commit tested changes and open a stacked PR targeting
   `feat/lynxtron-agent-desktop`. Report native installed/CEF acceptance as
   unavailable until a Windows test proves it.
