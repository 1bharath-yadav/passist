# Passist architecture

Passist is a thin local integration around the `qwen-audio-agent` Node.js gateway. The gateway binds to `127.0.0.1:3101`; it is not exposed on the network.

## Components

```mermaid
flowchart LR
  Hotkey[Hyprland hotkey] --> Ctl[passist-ctl]
  Bar[Quickshell BarWidget] --> Client[passist-client.mjs]
  Panel[AssistantPanel.qml] --> Client
  Ctl --> Bar
  Client <-->|Gateway Client Protocol v6| Gateway[qwen-audio-agent gateway :3101]
  Gateway <-->|Gemini Live WebSocket| Gemini[Google Live]
  Gateway <-->|ACP stdio JSON-RPC| OpenCode[OpenCode]
  Client -->|client tools: shell, read_file, write_file, screenshot| Local[bash, grim, agent-desktop, glint-cli]
  Client --> Sessions[Local session store]
```

### Gateway

`vendor/qwen-audio-agent/` is the upstream gateway submodule. It owns the realtime WebSocket protocol, audio transport, backend agent lifecycle, task events, and gateway health/settings APIs. Passist starts it with:

```bash
node --import ./extension/register.mjs vendor/qwen-audio-agent/server/src/index.mjs
```

The extension registration layer adds Passist-specific session persistence, turn aggregation, settings, live-feed broadcasting, and schema/import support without modifying the vendor source.

### Client and UI bridge

`client/passist-client.mjs` is the single process started by `BarWidget.qml`. It owns one gateway connection, optional PortAudio input/output, voice state, typed prompts, and panel requests. It emits JSON-lines events to QML and accepts JSON-lines commands from QML.

`client/bridge.mjs` translates microphone, text, interrupt, mute, playback, and gateway events. `client/ui-adapter.mjs` provides session, history, prompt, cancellation, and settings operations over the same connection.

The single client is important: typed panel requests and spoken turns share the same gateway session and cannot steal each other's microphone lifecycle.

### Session and turn persistence

`extension/session-store.mjs` stores session metadata and completed turns under the Passist state directory. `extension/turn-aggregator.mjs` groups transcribed, streaming, tool, completion, failure, and cancellation events into one durable turn. `extension/live-feed.mjs` exposes the current event to the bar and panel and keeps `live-transcript.json` as a recovery fallback.

Session IDs are validated before being used as filesystem paths. Writes are atomic and session-scoped.

### Backend and tools

- **Realtime model:** Gemini Live through the gateway's Google Live provider.
- **Agent backend:** OpenCode through ACP over stdio JSON-RPC.
- **Local tools:** `read_file`, `write_file`, `shell` and `screenshot` are gateway client tools declared by the client (no MCP server). Glint is driven as `glint-cli` through `shell` and stays a separate process.
- **Frontend memory:** local Markdown documents (`USER.md` and `MEMORY.md`) managed by the gateway.

## Request flows

### Voice

1. Super+H invokes `passist-ctl toggle-voice`.
2. Quickshell calls the bar's `toggleVoice` IPC method.
3. The client enables capture and sends audio frames over Gateway Client Protocol v6.
4. Gateway events are mapped to QML voice events and persisted by the turn aggregator.
5. Audio output is played through the existing PortAudio/PTTS path; interruptions clear queued playback.

### Typed prompt

1. The panel sends `send_prompt` to the existing client process.
2. The UI adapter forwards text through the same gateway connection.
3. Streaming text and tool events update the pending panel turn and bar ticker.
4. Completion is persisted once and the panel reconciles against session history.

### OSTT agent dispatch

`bin/passist-dispatch.sh` sends the recognized transcript to the bar through `omarchy-shell passist ask`. This preserves the existing hotkey contract without calling the removed Rust HTTP API.

## HTTP endpoints used by Passist

The gateway's primary health endpoint is `GET /api/health`. The realtime client uses `GET /api/realtime` over WebSocket. The remaining gateway routes are owned by the vendor protocol and should be treated as implementation details; Passist extensions access them through the gateway SDK and extension hooks.

## Operational invariants

- Bind loopback only unless a separate security design explicitly changes this.
- Keep provider credentials in `~/.config/qwaudio/config.env` or provider-owned stores; never in QML preferences.
- Do not add permission-bypass flags to OpenCode or other agents.
- Keep the vendor submodule untouched; add behavior in `extension/`.
- Keep one client process per bar widget and guard asynchronous UI updates by request/session identity.
- Edit `omarchy-ui/`, then deploy with `omarchy-ui/sync.sh`; never edit the deployed plugin directly.
