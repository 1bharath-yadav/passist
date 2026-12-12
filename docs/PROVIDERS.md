# Provider and agent integrations

Passist delegates provider and agent lifecycle to the qwen-audio-agent gateway. The QML panel stores selection preferences; credentials remain in provider-owned stores or the gateway's `~/.config/qwaudio/config.env`.

## Realtime provider

The default realtime provider is Google Live (Gemini Live). The gateway opens the realtime WebSocket and exposes the negotiated model, sample rate, turn detection, and capabilities through `/api/health` and its client protocol. Passist also exposes the user-managed Hugging Face `speech-to-speech` provider.

Audio input is captured at the gateway's advertised rate (currently 16 kHz). Playback and interruption are handled by the client audio sink. No provider key is copied into the UI or committed to the repository.

## Hugging Face speech-to-speech with Ollama

The Hugging Face service owns VAD, STT, the LLM, TTS, and voice settings. Passist does not launch or configure that service; it only connects QAA to the service's OpenAI Realtime WebSocket.

Start Ollama separately and pull a model that supports the tool-calling behavior you need:

```bash
OLLAMA_MODEL=your-tool-capable-model
ollama pull "$OLLAMA_MODEL"
ollama serve
```

Then start the separately managed speech-to-speech service with Ollama's OpenAI-compatible Chat Completions endpoint:

```bash
speech-to-speech serve \
  --llm_backend chat-completions \
  --model_name "$OLLAMA_MODEL" \
  --responses_api_base_url http://127.0.0.1:11434/v1 \
  --responses_api_api_key ollama \
  --responses_api_stream
```

Configure Passist to connect to the service, not directly to Ollama:

```dotenv
QWEN_AUDIO_REALTIME_PROVIDER=speech-to-speech
SPEECH_TO_SPEECH_REALTIME_URL=ws://127.0.0.1:8765/v1/realtime
```

The optional `SPEECH_TO_SPEECH_AUTH_TOKEN` is only for a Bearer-authenticated proxy in front of the speech service. It is not the Ollama API key. After changing the provider or endpoint, restart the Passist gateway. See the pinned upstream guide at `vendor/qwen-audio-agent/docs/voice-frontends/speech-to-speech.md` for the Realtime contract.

## Agent backend

OpenCode is the default backend agent. The gateway runs it through the Agent Client Protocol over stdio JSON-RPC. OpenCode authentication and model configuration remain owned by OpenCode; Passist does not rewrite its credential files.

## MCP tools

Passist declares no MCP servers. The voice model's local tools (`read_file`, `write_file`, `shell`, `screenshot`) are gateway client tools. Glint's overlay is a separate CLI (`glint-cli`) that the model runs through `shell`; `scripts/configure.mjs` links it into `~/.local/bin`. Set `PASSIST_TOOLS=none` or a comma list to restrict the local tools.

## Configuration

Use the Settings view in the QML panel to select the available agent and realtime provider. The settings extension persists only non-secret choices. For credentials, use:

```text
~/.config/qwaudio/config.env
```

Keep this file private (`0600`) and never commit it. Ollama, OpenCode, and Glint continue to manage their own services and credentials independently.
