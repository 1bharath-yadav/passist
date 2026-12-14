# Passist architecture

Passist layers local AI routing, PipeWire full-duplex audio, session/permission reliability,
and an Omarchy UI cleanly around the unmodified `vendor/qwen-audio-agent` submodule.

## Components

### Gateway (`extension/`)

- `extension/server.mjs`: Passist gateway entrypoint (`127.0.0.1:3101`). Defaults
  `QWEN_AUDIO_ALLOW_UNCONFIGURED=1`, supplies an in-memory `'ollama'` placeholder key
  when `AGENT_PROTOCOL=llm` points to loopback, and supervises ACP backend exits
  with bounded restarts so a coding agent crash never brings down the voice gateway.
- `extension/bootstrap.mjs` + `extension/register.mjs`: Registers Passist's extension
  surfaces (turn persistence, client tools, live activity feed, `passist.voice.reset`),
  wraps realtime providers with English error normalization and a 3-strike circuit
  breaker, and isolates ACP backend tasks by `${ownerId}::${sessionId}`.

### Local S2S bridge (`src/s2s/`)

- `src/s2s/server.mjs` + `src/s2s/index.mjs`: Standalone loopback WebSocket server
  (`ws://127.0.0.1:8765/v1/realtime`, managed via `passist-s2s.service`) implementing
  QAA's OpenAI GA `/v1/realtime` wire contract (`session.created`, `conversation.item.added`,
  `response.output_text.*`, 24 kHz `response.output_audio.delta`, flat `tools`, and
  `response.metadata.qwen_audio_request_id` preservation).
- Pipeline: `vad.mjs` -> `stt.mjs` (`whisper-server` / `whisper-cli` / Ollama audio)
  -> `protocol.mjs` (streaming Ollama `/v1/chat/completions`) -> `chunker.mjs` ->
  `tts.mjs` (`ptts` or HTTP `/v1/audio/speech`).

### Client, audio, and UI bridge (`client/`, `src/frontend/`, `src/session/`, `src/tools/`)

- `client/passist-client.mjs`: Single persistent Gateway Client Protocol connection
  per bar widget. Starts muted (`inputEnabled: false, outputEnabled: false` on
  `--start-muted`), keeps active session continuity across view switches without
  `takeover: true` thrashing, falls back directly to `task.create` or Ollama chat
  when the voice websocket is offline or circuit-open, and drives PipeWire audio.
- `src/frontend/audio-pipewire.mjs` + `src/frontend/pipewire-audio.py`: Persistent
  PipeWire capture/playback with WebRTC AEC monitor suppression, `AudioDucker` media
  ducking, barge-in detection, and bounded worker auto-restart (`5` restarts / `30s`).
- `src/session/turn-aggregator.mjs` + `src/session/session-store.mjs`: Aggregates
  gateway events strictly by bound `turnId`, fails open turns on untagged disconnects
  rather than losing empty turns, and persists each completed turn once.
- `src/tools/risk.mjs` + `src/tools/policy.mjs` + `src/tools/toolbox.mjs`: Enforces
  `ask | ask-higher-risk | yolo` across both client tools (`read_file`, `write_file`,
  `shell`, `screenshot`) and QAA backend permission prompts.

## Operational invariants

1. `vendor/qwen-audio-agent` stays byte-for-byte unmodified (`git diff --exit-code`).
2. `127.0.0.1:3101` (gateway) and `127.0.0.1:8765` (S2S) bind strictly to loopback.
3. `~/.config/qwaudio/config.env` is updated atomically with mode `0600`, stripping stale
   model/URL/voice overrides when switching providers.
4. `~/.local/state/passist/active-session.json` tracks active session state without
   requiring a separate `live-transcript.json` mirror, and `events.trace` rotates at `2 MB`.
