# Agent Desktop

A Windows-first chat workspace for Helios PiHarness, hosted coding agents, ChatGPT Dot and Meta Muse. The native app owns the composer and history. Connect Gmail to exchange email with your personal agents.

## Run locally

Requirements: Windows 11 x64, Node.js 24 and npm. The Lynxtron and CEF WebView runtime packages are pinned together at `0.0.32`.

```powershell
npm ci
npm run dev
```

**Development installers only.** The matched 0.0.32 packages predate Lynxtron's
security fuse checks. Public preview publishing stays blocked until a compatible
runtime passes [fuse verification](docs/native-acceptance.md#windows-package-blocker-lynxtron-0035).
Do not distribute this installer or use it for sensitive accounts.

### Quick Question on Windows

Helios opens as a compact translucent panel with a sunrise mark, charcoal
background and blue actions. Choose the model or task in the lower left.
Open `companion\QuickQuestion.exe` directly to run it with Node.js 24
without loading Lynxtron or CEF. From source,
run `npm ci` and `npm run build:companion`, then open
`dist\companion\QuickQuestion.exe`. Keep the sibling `pi` directory and the
companion files together. Press Esc to hide, Alt + Space to bring it back,
and × to quit. Click the Helios tray icon or launch the executable again to
reopen the same window and draft, even when both shortcuts are taken.
The standalone app stores its own encrypted profile under
`%LOCALAPPDATA%\AgentDesktop\QuickQuestion`. Run only one launcher at a time
to avoid registering competing shortcuts.

For the integrated version, start Agent Desktop and press **Alt + Space** from any app. If another launcher
owns that shortcut, try **Ctrl + Alt + Space** or select **Quick Question** in
the sidebar. The header shows the available shortcut. The desktop can stay
minimized. Closing the desktop also exits the companion.

- **Pin** keeps the panel open across app switches. By default an idle panel
  hides when you switch away. Hiding keeps the conversation and draft, clears
  attachments, and returns you to the previous app when you dismiss it.
- **This PC** (Ctrl + K) searches Start Menu shortcuts and filenames directly
  on Desktop and in Documents. It reads names locally and keeps your chat draft
  separate. Use ↑ or ↓ and Enter to open an app or show a file in Explorer.
  Esc returns to chat. Ctrl + N starts a new conversation.
- **Gemini** uses the Google account signed into [Antigravity CLI](https://antigravity.google/docs/cli/).
  Install the Windows CLI, run `agy login` and check `agy models` and `agy usage`.
  Google retired [consumer Gemini CLI sign-in](https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals).
  Account access and quota are managed by Google. Quick Question starts a fresh
  ACP session with no Pi tools and declines tool requests. It never switches to
  paid API keys on failure. Replies appear as they arrive. Stop discards the
  partial answer and keeps your question. Use **Copy answer** after completion.
- Choose **Share screen → Auto-attach window on open** to include the previously
  focused window when you summon Quick Question in Gemini or API key mode.
  This also captures the current target when you enable it. The preference
  persists across restarts. Hover over the thumbnail to check the image,
  or click it to remove it. Only Send shares the image with the displayed
  destination. Follow-ups use the conversation without resending the image.
  Hide and reopen to refresh, or choose **Auto window → Turn off auto-attach**.
  If a window cannot be captured, the companion never substitutes the display.
- **Share screen** takes a single image of the previously focused window,
  its display, or a rectangle you drag. The camera shortcut selects a rectangle.
  Hover over the thumbnail to review it or click to remove it. Protected windows
  can appear blank. Capture happens only when you choose it. Send shares the
  selected image once with Gemini or your selected API provider.
  The paperclip also accepts an image file. Ctrl + V attaches a clipboard
  image when the clipboard has no text.
- **Paperclip → Windows MCP** reads window titles and UI text when you send, including
  potentially private information. Install [uv](https://docs.astral.sh/uv/)
  first. The first request uses uvx to download Windows MCP 0.8.5. Only Snapshot
  is enabled, without vision. Pi agent mode can request the same tool after
  confirmation.
- **Search** sends the query to English Wikipedia, or Tavily if configured,
  then asks Gemini for an OpenUI answer. Native cards link to retrieved sources.
  If Gemini is unavailable, you still get the source excerpts.
- **API key** lets you ask about images or Windows context directly with your
  own model, without Pi tools. Select this mode explicitly to use a paid API.
  Gemini subscription requests never switch providers automatically.
- Open the gear and choose **Chat profile → New profile** to add OpenAI,
  Anthropic, Gemini API, OpenRouter or an OpenAI-compatible endpoint. Enter the
  model ID and key, then choose **Save provider**. For a local vision server,
  use its OpenAI-compatible base URL (for example `http://localhost:11434/v1`).
  Only loopback endpoints allow HTTP and a blank key. Pi sends a placeholder
  bearer token for keyless local profiles.
- To switch, select a saved chat profile and save. **Freefall** follows chat
  by default. Choose a saved vision profile in the Freefall menu and save to
  use it for **Preview**, **Live** and Pi desktop tasks independently of chat.
  Pi receives the task result. Check the screenshot destination before approving.
  A model must understand screenshots and Freefall actions to control the desktop.
- Windows DPAPI encrypts profiles for your Windows account. Saving a different
  model or endpoint adds a profile. A blank key reuses the selected profile's key
  only for the same provider and URL. Saving clears conversation history.
  **Forget profile** removes the selected entry immediately. Removing a pinned
  Freefall profile returns Freefall to the chat selection.
- **Pi** runs the native harness with your selected API key and a tool-capable
  model. It can ask to use Freefall. After you allow a desktop task or Windows
  snapshot, the panel hides and returns focus to the previous app. It comes
  back with the answer. **Preview** and **Live** directly start
  the Freefall Windows CLI installed below. Both send screenshots to the
  selected vision model and may incur charges. Preview sends no input. Live
  requires approval for each task and can move the mouse and type. Press
  **Esc twice** to stop Freefall. Use `AGENT_FREEFALL_PYTHON` for another
  trusted Freefall virtual environment. Each companion run uses temporary
  task and log directories and disables shared Freefall app notes.
  The existing HTTP bridge is optional.

Enter sends, Shift + Enter inserts a line, and Esc stops a pending question
or hides the panel. The pencil starts over and × clears and closes. Gemini,
API key and Pi include up to four previous text exchanges in memory. Search and Freefall
handle each request independently. Google, your
API provider and external tools can retain their own records.

The Windows build uses the .NET Framework 4.x compiler and WPF included on
Windows 11 x64. After building, run `./scripts/check-companion.ps1` and
`./scripts/check-standalone.ps1` from an interactive Windows session to test
capture, settings, the embedded panel and the standalone chat. These checks use
synthetic data and a loopback provider. `node scripts/check-standalone.mjs`
also checks that Pi respects a declined Freefall request in an isolated folder.
Run `./scripts/check-desktop-companion.ps1` after `npm run build` with the app
closed to verify desktop startup, hotkey handling, focus, draft retention and
shutdown. Use `-Packaged` after `npm run pack` for the unpacked Windows build.
Add `-Keyboard` in an interactive session to test the registered global shortcut,
Ctrl + K and Escape using keyboard input while the test windows have focus.
Use `-Standalone path\to\QuickQuestion.exe` to check a standalone copy.
The optional `-LiveGemini` switch sends two arithmetic prompts to your signed-in
Google account and checks the follow-up answer.

### Freefall in Helios Pi

Freefall is optional. For Quick Question, stop after the `uv pip install` line.
On Windows, install the tested [Freefall source](https://github.com/walidboulanouar/freefall/tree/9c899c04a16f013cac4e5ec325580dcf4c4253e4)
in an isolated Python 3.12 environment. After `npm ci`, run the following in PowerShell.

```powershell
$venv = "$env:LOCALAPPDATA\AgentDesktop\Freefall-0.3.1"
uv venv --python 3.12 $venv
uv pip install --python "$venv\Scripts\python.exe" "https://github.com/walidboulanouar/freefall/archive/9c899c04a16f013cac4e5ec325580dcf4c4253e4.zip"
node scripts/check-freefall-providers.mjs
npm run build:harness
.\scripts\start-freefall.ps1 -CheckOnly
.\scripts\start-freefall.ps1
```

The main app's MCP server uses separate settings from Quick Question. Pass
`-Provider 'openai-compatible:vision:7b'` to select the local MCP session's model.
Set `FREEFALL_OPENAI_COMPATIBLE_BASE_URL` to your server's API base URL first.
For a hosted model, use a Freefall vendor and model ID and configure its key in
Freefall. A connected Freefall app uses its own provider settings.

The launcher creates a temporary token, starts Freefall on loopback and stops the server on exit.
The check reads the task list without printing it. Select Helios Pi and enable Agent mode.
Try “List my Freefall tasks”. Each list, status, start or stop request requires Allow once.
Freefall controls provider selection, costs, capture and input permissions. Configure them in
Freefall before requesting real actions. Windows support is in preview. Without a connected
app, Freefall can run in dry-run mode. Cancelling Pi does not stop a task already accepted
by Freefall. Use Freefall's stop control for immediate cancellation.

For an existing local HTTP server, launch the desktop with `HELIOS_FREEFALL=1`,
the same `FREEFALL_MCP_TOKEN` and optional `FREEFALL_MCP_PORT` (default 8766).
Keep secrets out of chat and source control. Normal chat has no tools.

### Development checks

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

## Legacy web preview gallery

See the [before/after gallery](docs/screenshots/README.md) for the refined
workspace, light/dark themes, compact sidebar and structured settings. These
screenshots are from the separate web preview in Chromium.

## Writing desk

- Switch between Helios, Dot and Muse beside the composer. Each destination retains its own draft. New chat starts a separate entry. Search and pin saved entries in the history column.
- Accounts & settings checks the current Windows user's registered ChatGPT, ChatGPT Classic and Meta Muse packages and running desktop processes. A running app does not establish an account identity, subscription or messaging channel. No session tokens or browser data are read.
- In Accounts & settings enter the email on your ChatGPT account and/or the external sender you verified with Muse. Set up [Dot email](https://help.openai.com/en/articles/20001732-set-up-and-use-your-dots-email) and [Muse email](https://www.meta.com/help/superintelligence/1149305437517250/). Copy each full agent address from the official app. Use a dedicated [Google app password](https://support.google.com/mail/answer/185833) if your account permits it. The app verifies Gmail SMTP and read-only IMAP access. The password stays in memory during the session. Disconnect or quit to clear it. Revoke the password at Google to invalidate it.
- Send creates an email with the current message, optional attachment and a request to reply by email. Each turn has its own subject tag. Follow-ups reference the preceding reply if available. The app checks Gmail Inbox every 30 seconds for the first matching text reply up to 1.5 MB. Messages filtered out of Inbox or missing both the original subject tag and reply header cannot be matched. Use Check now to refresh. Reconnect after restart to resume pending checks. No previous app chats are imported. Gmail and the destination provider process sent material. Mailbox authentication alone does not confirm agent availability.
- If Ollama is running, its separate local conversations are available from settings. Set AGENT_OLLAMA_PORT for a loopback port other than 11434. Switching to a local conversation never copies a personal draft.
- History and attachments are stored in plain text in native-chats.json under the app user data directory. Copying a draft puts its text on the Windows clipboard.
- The legacy web preview remains separate and cannot verify the native message bridge.

## Verification

The Windows verification workflow runs tests, type checking and native package construction using the lockfile. Package construction and inspection are not proof that the app runs interactively. Verify presence detection, draft isolation, history restoration and local chat on the installed Windows build. The [legacy checklist](docs/native-acceptance.md) covers the previous webview architecture. A failed or skipped gate is not a pass.

Upstream: [Lynxtron](https://lynxjs.org/lynxtron/) · [CEF WebView](https://lynxjs.org/next/lynxtron/api/%40lynx-js/cef-webview/index.html).

## Knowledge base

Open Knowledge base in the sidebar. Notes and reusable prompts are stored as plain text in the local app data file `library.json`. Import copies a text file of up to 64 KB into the editor for review. The bookmark on a completed reply opens the same editor. Choose Save to keep the item.

Attach copies a note to the current draft as a text file. Insert appends a prompt to the draft. Review the draft before sending. Edits and deletions in the library leave existing draft and conversation copies intact. Automatic retrieval is opt-in and limited to local chats.

## Helios and local retrieval

Helios starts in the most recent PiHarness conversation. The dev and build scripts compile the pinned Helios PiHarness sidecar. Keep Node on PATH. Use **Local models** in the sidebar or **Accounts & settings → Models** to configure your local servers. All connections use 127.0.0.1. Choose **Configure** to save a different port, then **Refresh** after starting a server.

| Runtime | Default chat port | Initial port override | How to connect |
| --- | --- | --- | --- |
| Ollama | 11434 | `AGENT_OLLAMA_PORT` | Start Ollama and refresh. |
| FastFlowLM | 52625 | `FLM_SERVE_PORT` | Start a server or select **Start server** next to an installed model. The app closes the server it starts when you exit. |
| Lemonade | 13305 | `LEMONADE_PORT` | Start Lemonade Server. Both /v1 and legacy /api/v1 are supported. |

**Hugging Face** offers one-click downloads to the selected runtime’s model store. For Ollama and Lemonade, start the server first and choose a public GGUF from the list or enter `owner/repository:Q4_K_M`. For FastFlowLM, install the `flm` CLI on PATH to browse and download compatible builds. Downloads contact Hugging Face through the runtime. Only one request runs at a time. Stop cancels the app’s request, but a server may continue its own download.

Click the active agent in the composer to reveal Helios, Dot and Muse. Switching keeps each agent’s draft. The chat actions menu lets you rename, copy or delete a conversation locally. Copy chat excludes attachments and unsent drafts.

Select **Use model** to change Helios, or pick an installed model under the composer. **Direct chat** opens a separate conversation for that model. Automatic uses `AGENT_PI_MODEL` for Ollama when set and otherwise picks the first available chat model for the selected runtime. A missing saved model must be replaced explicitly. **Preferences** contains custom instructions and an animations switch. Model settings and instructions are stored in plain text in `pi-settings.json`.

Helios retains recent complete turns within a 16,000-character history budget including the latest question. The current question is passed in full within the sidecar limit. The desktop passes text and conversation history to a separate sidecar for each turn. Ordinary chat runs without tools. Subagents stay disabled in both modes.

### Agent mode and chat history

- In a Helios chat, select **Agent off** beside the model picker and confirm **Enable**. Use a local model that supports tool calls. Helios can plan work and search saved knowledge notes by keyword. For example, ask it to find a project in your notes and turn the next steps into a checklist. Each search supplies up to four excerpts of 1,200 characters each. Reusable prompts are excluded. This works independently of the optional retrieval index.
- Tool names and matching note titles appear with the reply. Select **Agent on** to disable tools for future turns. The choice is saved with the chat. Earlier answers may still include note content. Agent mode passes recent complete turns as JSON context in the current request.
- Ask Helios to list or read files, or create a report. Select a folder when prompted. Access lasts for one turn and covers regular top-level TXT, Markdown, CSV and JSON files with simple filenames. Reads are limited to 64,000 bytes. Review the destination and content before approving each new file (up to 4,000 characters). Existing files cannot be overwritten or deleted. File contents go to the selected local model. Created files remain on disk even if you stop a reply.
- Ask Helios to search online. Confirm the exact query before it leaves the PC. Set `TAVILY_API_KEY` in the host environment before starting the app for general web search (provider usage may incur charges). Without a key, the app searches English Wikipedia only. Sources show titles and copyable URLs. Search excerpts and file content are untrusted input. Review proposed actions, particularly queries containing private information.
- On Windows, **Dictate** listens for one phrase through the default microphone and adds recognized text to the draft for review. **Read aloud** plays a completed reply using the local Windows voice. **Stop voice** cancels either operation. The app uses Windows PowerShell and System.Speech with an installed desktop speech language. It does not send audio to a transcription service.
- In local chats, **Branch** continues from a completed answer. **Edit in branch** opens a previous prompt and its attachment as a draft with the earlier exchanges. Both leave the original intact and start with agent tools off. Cloud workspaces and email threads manage their own external history.
- Use **Chat actions** to archive a chat. Find it under **Archived chats**, search there, then choose **Restore** to resume writing. Archive retains drafts, pins and attachments on disk.

In Knowledge base, enable Local retrieval to include up to three relevant excerpts in local answers. Build index precomputes the vectors. FastFlowLM must be installed with embed-gemma2:740m available. Desktop connects to or starts the loopback embedding service on port 51851 (AGENT_FLM_PORT). LanceDB stores vectors and passage positions under the app data directory. Note changes rebuild the index on next use. Older vector versions may remain on disk. Cloud and email requests only include text and attachments you supply explicitly.

## Helios Agent Cloud

In Agent Cloud, enter the HTTPS origin of a running hub and a bearer token issued by that hub. HTTP is allowed for loopback development only. Tokens are held in memory. Use the hub's configured sandbox provider to start a Codex, Claude Code or OpenCode workspace. Hosting can incur costs. Pause workspaces after use. Disconnecting does not destroy or pause them.

A hosted turn sends the current message and any attached text to the selected workspace. The hub controls sandbox permissions and conversation state. The desktop cancels approval-gated turns instead of granting tool permission. PiHarness runs locally, separate from the hub’s coding agents.
