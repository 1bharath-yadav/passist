# AGENTS.md — Passist repository guide

## Goal and working style

Passist is a cross-platform Node.js assistant built around the vendored
qwen-audio-agent gateway. Keep the gateway submodule unmodified; Passist
behavior belongs in `extension/`, `client/`, `omarchy-ui/`, `bin/`, or
`packaging/`. Make the smallest correct change, preserve existing protocol
contracts, and report tested versus manually unverified behavior.

## Repository map

- `vendor/qwen-audio-agent/`: pinned upstream gateway submodule.
- `src/<layer>/`: one directory per layer. Read only the layer you edit; other
  layers are reached through their `index.mjs`, never by deep import.
  - `session/`: durable sessions/turns, active session, event -> turn projection.
  - `agent/`: backend agent and realtime-provider settings, progress feed.
  - `tools/`: tools the voice model can call.
  - `frontend/`: JSON-lines bridge, audio gating, panel data adapter.
  - `memory/`: instructions, `USER.md`/`MEMORY.md` paths.
- `extension/`: gateway-process composition root only (`register.mjs`, `bootstrap.mjs`).
- `client/passist-client.mjs`: client composition root used by QML.
- `omarchy-ui/`: source-of-truth Quickshell bar/panel QML and local assets.
- `bin/passist-ctl`: Quickshell IPC control for voice and typed prompts.
- `bin/passist-dispatch.sh`: OSTT agent-dispatch bridge to Quickshell IPC.
- `config/`: assistant prompt, frontend MCP declaration, and env template.
- `packaging/systemd/`: Linux user service for the gateway.
- `scripts/`: setup, legacy-history import, `check-file-size.mjs` (hard limit).
- `.githooks/`, `.github/`: pre-commit size check, CI, Dependabot (watches the vendor submodule).
- `docs/`: architecture, provider, UI, migration, and efficiency documentation.

Never edit `~/.config/omarchy/plugins/omarchy-ai/` directly. Edit
`omarchy-ui/`, then run `omarchy-ui/sync.sh`.

## File size

Break files down into single-responsibility modules. Keep all files strictly
under 500 lines of code.

Hard enforcement: `.githooks/pre-commit` and CI run `scripts/check-file-size.mjs`
and reject any code file over 550 lines. Files already over the limit are listed
in `scripts/file-size-allowlist.json` with a ceiling; they may only shrink. Run
`npm run setup` once per clone to enable the hook.

## Upstream updates

Dependabot opens a weekly PR bumping `vendor/qwen-audio-agent`. Merge only when CI
is green. The contract surface to re-check is the vendor imports in
`client/passist-client.mjs` and `src/frontend/bridge.mjs`, plus the event names
`src/session/turn-aggregator.mjs` consumes.

## Architecture invariants

1. The gateway binds to `127.0.0.1:3101`; do not expose it remotely without a
   separate security review.
2. Use one `passist-client.mjs` process per bar widget. Voice and typed panel
   requests share its one Gateway Client Protocol connection.
3. Preserve session identity through client commands, gateway events, and
   session-store writes. Reject unsafe session IDs and ignore late results from
   an older request/session.
4. Keep confirmation and permission policy in the gateway/backend. Never add a
   permission-bypass flag automatically.
5. Provider credentials belong in `~/.config/qwaudio/config.env` or the
   provider's own credential store. Never log or commit secrets.
6. Keep OpenCode, Ollama, and Glint independently managed. Do not rewrite their
   credentials, services, models, or global configuration as a side effect.
7. Persist completed turns once in the extension session store. QML is a view,
   not a second durable history database.
8. Voice-model tools (read, write, shell) are given directly as Gateway
   client-owned tools declared by `client/passist-client.mjs` (`tools` option,
   `client.tool.*` actions), not through an MCP server. The tool layer validates
   arguments, bounds output, and times out every call.
9. Use Omarchy theme tokens (`Color.popups.*`, `Style.space`, `Style.radius`)
   and local SVG assets. Do not hardcode UI colors or use emojis.

## Streaming, cancellation, and voice

- Gateway events are forwarded through JSON lines; do not simulate streaming
  by revealing a completed response character by character.
- The aggregator owns turn correlation across transcript, streaming, tool,
  completed, failed, and cancelled events.
- The panel must clear pending/busy/stop state on success, failure, timeout,
  cancellation, and client exit.
- `passist-dispatch.sh` uses `omarchy-shell passist ask`; it must not call the
  removed Rust `/v1/*` API.
- Super+H toggles voice: off closes the mic, stops playback, interrupts the
  response and drops later audio (tasks keep running). F9 remains external OSTT dictation.
  Super+Alt+H is the external OSTT agent-dispatch flow.
- Audio capture, AEC, ducking, and playback run through `src/frontend/audio-pipewire.mjs`
  (`pipewire-audio.py`) with `src/s2s/` streaming 24 kHz TTS for local S2S mode.

## QML rules

- `BarWidget.qml` owns the persistent widget, client process, ticker, and IPC.
- `AssistantPanel.qml` owns window geometry, sessions, history, prompts, and
  settings. Reusable components must not duplicate transport calls.
- Keep Markdown cleanup centralized in `components/Markdown.js`.
- Guard asynchronous callbacks by current request and session identity.
- Preserve the compact 420×240 panel, Ctrl+O layout cycle, Escape behavior,
  session-based history, and lazy panel creation.

## Config and state

- Gateway config: `~/.config/qwaudio/config.env`.
- Passist state/session data: `~/.local/state/passist/`.
- Active session recovery file: `active-session.json` under that state directory.
- Omarchy preferences: `~/.config/omarchy/ai/config.json`.

## Validation

```bash
npm test
npm run check:size
bash -n install.sh bin/passist-ctl bin/passist-dispatch.sh omarchy-ui/sync.sh
node --check client/passist-client.mjs
./omarchy-ui/sync.sh
omarchy plugin validate ~/.config/omarchy/plugins/omarchy-ai
systemctl --user is-active passist.service
curl -fsS http://127.0.0.1:3101/api/health
```

For UI changes, also inspect `hyprctl configerrors` and the Quickshell logs.
Native Windows/macOS paths require native platform verification before making
cross-platform release claims.
