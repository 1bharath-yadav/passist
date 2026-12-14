# Provider and agent integrations

Passist supports both full local speech-to-speech models and cloud realtime voice
providers configured in `~/.config/qwaudio/config.env` via `passist-ctl setup` or the
**Intelligence** page in Settings.

## Local speech-to-speech (`speech-to-speech`)

When `QWEN_AUDIO_REALTIME_PROVIDER=speech-to-speech`, Passist connects QAA's
`speech-to-speech` provider directly to the local bridge at:

- `SPEECH_TO_SPEECH_REALTIME_URL=ws://127.0.0.1:8765/v1/realtime`
- `PASSIST_S2S_MODEL=gemma4:e2b` (or `lfm3-omni:latest`, or any local Ollama model)
- `SPEECH_TO_SPEECH_AUTH_TOKEN=` (optional Bearer secret shared between S2S & gateway)

Passist runs `src/s2s/index.mjs` via `passist-s2s.service` (or you can point
`SPEECH_TO_SPEECH_REALTIME_URL` at any compatible GA `/v1/realtime` endpoint). No cloud
API key is required for local mode; audio transcription uses `PASSIST_WHISPER_URL`
(`whisper-server`), `PASSIST_WHISPER_MODEL` (`whisper-cli`), or multimodal Ollama audio,
and speech synthesis uses `PASSIST_TTS_URL` or local `ptts`.

## Cloud realtime (`google` Gemini Live, `openai`, `dashscope`)

- **Google Gemini Live** (`QWEN_AUDIO_REALTIME_PROVIDER=google`): requires
  `QWEN_AUDIO_REALTIME_API_KEY`, `GOOGLE_API_KEY`, or `GEMINI_API_KEY`.
  Defaults to `gemini-3.8-live` (configurable under **Voice model** in Settings).
- Stale provider keys (`QWEN_AUDIO_REALTIME_MODEL`, `QWEN_AUDIO_REALTIME_URL`,
  `QWEN_AUDIO_REALTIME_VOICE`) are automatically cleaned whenever switching between
  local `speech-to-speech` and cloud providers.

## Backend agents (`AGENT_PROTOCOL`)

Passist forwards coding and multi-step tool tasks to any QAA backend (`opencode`,
`codex`, `claude`, `hermes`, `qwen`), direct loopback Ollama (`llm`, keyless when
`QWEN_AUDIO_AGENT_LLM_BASE_URL` points to loopback), or `none` (voice/direct chat only).
Each Passist conversation isolates its backend state via `${ownerId}::${sessionId}`.

## Permission modes (`PASSIST_PERMISSION_MODE`)

- `ask` — prompt in inline `PermissionBanner` for every client tool and backend permission request.
- `ask-higher-risk` *(default)* — auto-allow read-only inspection (`read_file`, `screenshot`, read-only `shell`, backend `read`/`search`/`fetch`/`list`); gate writes, mutating shell commands, and higher-risk backend edits cleanly inline.
- `yolo` — auto-approve enabled non-blocked tools while preserving hard safety refusals (`.ssh`, `config.env`, credentials, destructive shell patterns).
