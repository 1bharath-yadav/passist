# Passist -- local-first desktop & voice assistant

Passist is a Node.js + PipeWire + Omarchy desktop assistant built cleanly around
the untouched `vendor/qwen-audio-agent` submodule.

## Highlights

- **Local or cloud voice (`speech-to-speech` / Gemini Live)**: Built-in loopback
  `src/s2s/` bridge (`ws://127.0.0.1:8765/v1/realtime`) connects VAD + local STT +
  Ollama tool-capable models (`gemma4:e2b`, `lfm3-omni:latest`, or any pulled model)
  + streaming TTS (`ptts` or HTTP TTS), alongside cloud providers such as Gemini Live.
- **Full-duplex PipeWire audio**: `src/frontend/pipewire-audio.py` uses PipeWire
  WebRTC echo cancellation (`libpipewire-module-echo-cancel`), media ducking,
  barge-in detection, and bounded supervisor crash recovery (`audio-pipewire.mjs`).
- **Reliable state & offline isolation**: Circuit breaker and English error
  normalization across realtime sockets, per-session ACP isolation (`ownerId::sessionId`),
  supervisor isolation for ACP crashes, and direct text fallback when voice is offline.
- **Minimal Omarchy UI & `/slash` palette**: Icon-only `BarWidget`, optional click-through
  corner `VoiceHud`, compact `420x240` panel, inline `PermissionBanner` (`Ask`,
  `Ask Higher Risk`, `Yolo`), fuzzy `/slash` commands, and single-page **Intelligence**
  settings with **`Apply & Restart`**.

## Install

Requirements: Node.js `>= 22.22.2`, Python 3 (`pipewire`, `pw-record`, `pw-play`),
and optional local AI stack (`ollama`, `ptts`, `whisper-server` / `whisper-cli`,
`opencode` / `codex` / `claude`).

```bash
git clone --recurse-submodules https://github.com/1bharath-yadav/passist.git
cd passist
./install.sh
```

`install.sh` installs submodule dependencies cleanly, deploys `bin/passist-ctl`
and `bin/passist-dispatch.sh`, installs `passist.service` and `passist-s2s.service`
under `~/.config/systemd/user/`, syncs `omarchy-ui/`, and checks `/api/health`.

## Quick start (local S2S or Gemini Live)

```bash
# Configure local speech-to-speech with Ollama gemma4:e2b
passist-ctl setup --provider speech-to-speech --voice-model gemma4:e2b --agent opencode --mode ask-higher-risk --pull

# Or switch models / inspect health at any time
passist-ctl models list
passist-ctl models use lfm3-omni:latest
passist-ctl doctor
passist-ctl restart
```

## Keybindings and CLI (`passist-ctl`)

- `passist-ctl toggle-voice` (`Super+H`): toggle voice listening / mute
- `passist-ctl ptt [start|stop|toggle]` (`Super+Alt+H`): push-to-talk
- `passist-ctl panel [open|close|toggle|state]`: toggle the assistant panel
- `passist-ctl ask "prompt"`: send a typed prompt to the active session
- `passist-ctl setup | models | doctor [--json] | restart`

## Architecture

- `extension/` — Passist-owned gateway boot (`server.mjs`, `bootstrap.mjs`, `register.mjs`)
- `src/s2s/` — Loopback OpenAI GA `/v1/realtime` server (`VAD + STT + Ollama + TTS`)
- `src/agent/` — Provider/model catalog, circuit breaker, error normalizer, ACP session scoping, probes, `config.env` writer
- `src/session/` — Turn aggregator and durable per-session JSON files (`index.json`)
- `src/frontend/` — PipeWire AEC audio supervisor, JSON-lines bridge, Ollama fallback, UI adapter
- `src/tools/` — Unified `ask | ask-higher-risk | yolo` policy & client tools (`read_file`, `write_file`, `shell`, `screenshot`)
- `client/` — Persistent `passist-client.mjs` bridge spawned once per bar widget
- `omarchy-ui/` — Source-of-truth Quickshell QML widget, HUD, `/slash` palette, and settings

## Validation

```bash
npm test
python3 -m unittest discover -s src/frontend -p "test_*.py" -v
npm run check:size
bash -n install.sh bin/passist-ctl bin/passist-dispatch.sh omarchy-ui/sync.sh
git diff --exit-code vendor/qwen-audio-agent
```

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Providers and local S2S](docs/PROVIDERS.md)
- [Omarchy UI and `/slash` commands](docs/OMARCHY-UI.md)
- [Efficiency policy](docs/EFFICIENCY.md)

## License

Apache-2.0
