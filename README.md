# Passist -- realtime voice assistant

Passist is a Node.js voice assistant built on the
[qwen-audio-agent](vendor/qwen-audio-agent/) gateway. It connects a
full-duplex Google Live or user-managed speech-to-speech voice frontend to a backend agent (OpenCode, Pi,
Claude, ...) over ACP (Agent Client Protocol), with an Omarchy Quickshell desktop panel as the
primary UI. The gateway listens on loopback only (`127.0.0.1:3101`).

## Install

```bash
./install.sh
```

Requires Node.js >= 22.22.2. The installer pulls the gateway submodule,
installs CLI tools (`passist-ctl`, `passist-dispatch.sh`) to
`~/.local/bin`, registers a systemd user service, and deploys the Quickshell
plugin when Omarchy is present. The gateway creates and owns
`~/.config/qwaudio/config.env`.

Windows setup uses `install.ps1` from PowerShell. It initializes the same
Node.js gateway and registers a scheduled task; Windows and macOS paths still
need native smoke testing before release claims.

## Quick start

```bash
npm start                         # start the gateway
passist-ctl toggle-voice          # Super+H: start/stop voice
passist-ctl ask "summarize this"  # text query from the terminal
```

Click the bar robot icon to open the assistant panel.

## Configuration

Gateway settings are managed through the QML Settings panel or
`~/.config/qwaudio/config.env` via `src/agent/gateway-settings.mjs`.
`config/passist.env.example` is a reference template; copy its values into
the gateway config rather than putting secrets in this repository. Key
variables:

| Variable | Purpose |
|----------|---------|
| `QWEN_AUDIO_REALTIME_PROVIDER` | Voice frontend (`google` or `speech-to-speech`) |
| `QWEN_AUDIO_REALTIME_API_KEY` | Gemini Live API key (`GOOGLE_API_KEY` also works) |
| `SPEECH_TO_SPEECH_REALTIME_URL` | User-managed speech-to-speech WebSocket endpoint |
| `SPEECH_TO_SPEECH_AUTH_TOKEN` | Optional Bearer token for a proxy in front of that endpoint |
| `AGENT_PROTOCOL` | Backend agent (`opencode`, `codex`, `claude`, ...) |
| `GLINT_CLI` | Path to Glint's `cli/glint.js` (installer links it as `glint-cli`) |
| `PASSIST_FEED_INTERVAL_MS` | Min ms between spoken progress updates |

State (history, sessions, live transcript) is stored under
`~/.local/state/passist/`.

## Architecture

```
microphone
  |  PortAudio 16 kHz capture (src/frontend/audio-python.mjs)
  v
passist-client.mjs  <-- JSON-lines bridge --> Quickshell QML panel
  |
  v
qwen-audio-agent gateway (port 3101)
  |  Gateway Client Protocol v6, WebSocket
  v
Google Live or HF speech-to-speech (full-duplex voice)
  |
  +-- client tools: read_file, write_file, shell, screenshot (bash CLIs: agent-desktop, glint-cli, grim, slurp)
  +-- ACP backend: OpenCode over stdio JSON-RPC
```

- **extension/** -- composition root that hooks into the upstream gateway.
- **src/** -- `agent/`, `session/`, `tools/`, `frontend/`, `memory/` layers.
- **client/** -- `passist-client.mjs` (voice + UI bridge).
- **omarchy-ui/** -- Quickshell QML plugin: `BarWidget.qml` (status bar
  widget with 3-state animated SVGs), `AssistantPanel.qml` (floating
  panel), shared components, Markdown renderer, `ToolCallCard.qml`.
  Deploy changes with `omarchy-ui/sync.sh`.
- **bin/** -- `passist-ctl` (Quickshell IPC control),
  `passist-dispatch.sh` (OSTT agent dispatch for Super+Alt+H).
- **config/** -- `ASSISTANT.md` (system prompt), `passist.env.example`.
- **vendor/qwen-audio-agent/** -- upstream gateway (git submodule).
- **packaging/systemd/** -- `passist.service` unit file.
- **scripts/** -- `configure.mjs`, `import-legacy-history.mjs`.

Frontend memory uses local Markdown files (`USER.md` + `MEMORY.md`) as
hot prompt context.

## API

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/health` | Health check |

The gateway exposes the full qwen-audio-agent HTTP and WebSocket surface
on port 3101. All endpoints are loopback-only.

## Development

```bash
npm test    # node:test suites under src/ and scripts/
npm start   # start the gateway locally
```

## Desktop integration

- **Super+H** -- toggle the Passist microphone through Quickshell IPC.
- **Super+Alt+H** -- OSTT records until key release, dispatches the transcript
  via `passist-dispatch.sh`, streams the response, and speaks it with PTTS.
- **Panel** -- click the bar robot or run `passist-ctl ask "..."`.
  Ctrl+O cycles panel sizes. Escape closes the composer, then the panel.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Providers and agents](docs/PROVIDERS.md)
- [Omarchy UI and voice integration](docs/OMARCHY-UI.md)
- [Gateway cutover and migration notes](docs/MIGRATION.md)
- [Efficiency notes](docs/EFFICIENCY.md)

## License

[Apache-2.0](LICENSE). The vendored qwen-audio-agent gateway is also Apache-2.0.
