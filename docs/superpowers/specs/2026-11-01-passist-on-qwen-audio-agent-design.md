# Passist on qwen-audio-agent: Design

Date: 2026-11-01. Status: implemented. **Supersedes** `2026-11-01-passist-thin-realtime-core-design.md` and `2026-11-01-glint-mcp-gemini-rs-integration.md` (both deleted in the cutover).

## 1. Purpose
Passist is a realtime desktop assistant for Omarchy. It owns almost no runtime code: it composes open-source parts and adds the one thing they lack, **live visibility of backend tool calls to the voice model**.

Decisions (user-approved):
- Voice frontend and orchestration = `QwenAudio/qwen-audio-agent` (QAA), git submodule `vendor/qwen-audio-agent`, pinned at v2.0.1.
- Backend agent = any agent QAA supports natively (OpenCode, Codex, Claude Code, Hermes, ...), chosen with `AGENT_PROTOCOL`. No extra bridge or adapter. Default: `opencode`.
- Voice models are QAA Realtime Providers: Gemini Live now; HF speech-to-speech, Ollama-backed or others later. Google is one plugin.
- Tools: Glint via plain MCP config, like any agent. No Glint bridge. Agents use Glint skills natively.
- UI: keep Omarchy QML; rewrite its data layer for the QAA Gateway protocol.
- Privacy gate, classifier API, gemini-rs, Rust runtime: **removed** (not needed).

## 2. Non-goals
No fork of QAA (extend only through its public seams). No new wire protocol. No memory/agent logic in Passist (the backend agent and QAA own them). No custom audio DSP.

## 3. Architecture
```
mic/speaker <-> passist-client (Node, PortAudio helper) <-GCP ws://127.0.0.1:3101/api/realtime-> QAA Gateway
                     | JSON lines                                                   |-- Realtime Provider (google-live | s2s | ...)
                 Omarchy QML (Quickshell)                                           |-- frontend MCP (Glint, others)
                                                                                    |-- live-feed extension (Passist)  <== backend tool events
                                                                                    `-- BackendPort (AGENT_PROTOCOL) -> OpenCode / Codex / Claude Code / ...
```

## 4. Components
### 4.1 `extension/` (the only Passist server code)
- `register.mjs` redirects QAA's bootstrap import to `bootstrap.mjs` without modifying the submodule.
- `bootstrap.mjs` creates the gateway application and installs the Passist live activity feed.
- `live-feed.mjs`: replaces QAA's default progress announcer. QAA today projects ACP `session/update` tool events to UI only and never tells the voice model. This module forwards a bounded, coalesced feed (tool name, short detail, running/done/failed) to the realtime model as live context so it can narrate and answer "what are you doing?" mid-task.
- Rules: rate-limited (max 1 message per 1.5 s, coalesce bursts), secrets redacted, never interrupts the user speaking, dropped when the task ends. Injection path chosen by Phase 0 spike (see 9).

### 4.2 `client/passist-client.mjs` (about 150 lines)
QAA's Linux clients are browser/Electron/TUI; none gives a headless audio client. This process owns the Gateway Client Protocol handshake, PortAudio mic capture and playback through QAA's Python helper, reconnect with backoff, and mute. It prints normalized JSON lines to stdout (state, transcript, task, tool events) and reads commands from stdin.

### 4.3 `omarchy-ui/` (QML kept)
Replace the four `XMLHttpRequest` call sites in `AssistantPanel.qml` with a Quickshell `Process` + `SplitParser` reading the client's JSON lines. Components (`ToolCallCard`, `ConversationView`, `RobotFace`, ...) stay and bind to the new model. No WebSocket in QML.

### 4.4 `config/`
`passist.env.example` (provider, `AGENT_PROTOCOL=opencode`), `ASSISTANT.md` persona, and `frontend-mcp.json` (Glint). The live gateway reads the resulting values from `~/.config/qwaudio/config.env`.

## 5. Data flow (tool visibility)
User speaks -> Gemini Live answers or delegates -> QAA creates a Task -> backend agent runs tools -> backend activity event -> live-feed -> realtime model context -> speech ("checking the disk now") -> final result delivered by QAA -> speech. UI receives the same events through `task.*` independently.

## 6. Error handling
Gateway down: client retries with backoff, UI shows offline. Provider drop: QAA reconnect logic applies. Backend agent not installed or not logged in: `qwenaudio doctor` reports it. Live-feed failure never blocks the Task (feed is best-effort).

## 7. Testing
Unit: live-feed coalescing, rate limit, redaction (fake backend events). Integration: Gateway with a fake Realtime Provider and fake backend agent asserts the feed reaches the provider. Client: PCM framing and reconnect with a fake Gateway. QAA's own suite is not duplicated. Manual: one real Gemini Live + ZeroClaw run.

## 8. Cleanup (explicit deletions, checked against references first)
- `runtime/` entire Rust crate, incl. `runtime/target` (38 GB), `classifier.rs`, `router.rs`, `api.rs`, `providers/`, `live/`, `memory/`.
- `temp/` and `omarchy-ui/docs/*pre-modularization` were removed. `.gitnexus/`
  and `.backups/` are local ignored working data and are not release inputs.
- `docs/plans/2026-10-30-*`, `docs/EFFICIENCY.md`, `docs/PROVIDERS.md`, `docs/MIGRATION.md` (only if the legacy voice-router service is gone), the two superseded specs.
- Rewrite `README.md`, `AGENTS.md`, `docs/ARCHITECTURE.md`, `install.sh`, `packaging/systemd/passist.service` for Node.

## 9. Phases (each leaves the repo usable)
0. **Spike** (blocks everything): Gateway + Gemini Live + OpenCode backend run end to end. Decide injection path: (a) QAA `delivery/gateway-system-event.mjs`, or (b) Gemini Live non-blocking tool response with scheduling. Confirm Gemini Live treats injected text as context, not as a user turn.
1. `config/` + `extension/register.mjs`/`bootstrap.mjs` + systemd unit; QAA web UI works as a fallback.
2. `live-feed.mjs` with tests.
3. `client/passist-client.mjs` with tests.
4. QML data-layer rewrite.
5. Delete old code and docs, rewrite docs. **Complete.**

## 10. Risks
- **Live feed injection** may not behave on Gemini Live (spike gates the design).
- **OpenCode backend** not yet run end to end with the live feed. Its managed setup (`AGENT_PROTOCOL=opencode`) may write OpenCode config; review before first run.
- **Quickshell `Process`/`SplitParser`** suitability for streaming JSON lines is assumed, not verified (spike in Phase 4 start).
- **QAA churn**: pinned submodule; upgrades are deliberate and run the extension tests. Node >= 22.22.2 is a new runtime dependency (present via mise).
