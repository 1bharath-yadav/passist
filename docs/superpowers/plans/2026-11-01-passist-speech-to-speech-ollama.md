# Passist Speech-to-Speech Ollama Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Passist expose and document the existing QAA Hugging Face speech-to-speech provider with an Ollama-backed LLM, without owning or launching the speech service.

**Architecture:** Passist selects `speech-to-speech` and stores only the QAA Realtime WebSocket endpoint and optional proxy token. The separately managed Hugging Face service connects to Ollama through Ollama's OpenAI-compatible Chat Completions endpoint; Passist never passes model or Ollama credentials through the gateway.

**Tech Stack:** Node.js, QML/Quickshell, qwen-audio-agent provider catalog, dotenv-style QAA config.

**Spec:** `docs/superpowers/specs/2026-11-01-passist-on-qwen-audio-agent-design.md`

## Global Constraints

- Keep the gateway on `127.0.0.1:3101`.
- Keep `vendor/qwen-audio-agent/` unmodified.
- Do not add a speech-to-speech launcher, supervisor, or service unit.
- Keep Ollama and the speech-to-speech service independently managed.
- Never commit populated credentials or tokens.

## Review Focus

- Selecting `speech-to-speech` must persist the canonical QAA provider id.
- A fully local Ollama setup must not require `GOOGLE_API_KEY`.
- Passist must connect to the speech service's WebSocket endpoint, not Ollama's HTTP endpoint.
- The documented service command must use Ollama's Chat Completions-compatible `/v1` endpoint and an explicit model.
- Existing Google Live configuration and unrelated config lines must remain unchanged.

---

### Task 1: Provider presentation and config example

**Files:**
- Modify: `omarchy-ui/components/SettingsView.qml`
- Modify: `config/passist.env.example`
- Test: `client/test/speech-to-speech-integration.test.mjs`

**Interfaces:**
- Consumes the existing QAA provider catalog generated in `client/passist-client.mjs`.
- Produces a visible speech-to-speech provider choice and an exact Passist config example.

- [ ] **Step 1: Write a failing integration-surface test** that asserts the settings view uses the existing Ollama icon for `speech-to-speech` and the example contains the QAA endpoint/auth keys while keeping Ollama service settings out of Passist's managed keys.
- [ ] **Step 2: Run the focused test and verify it fails** because the icon mapping and example block are missing.
- [ ] **Step 3: Map `speech-to-speech` to the existing local Ollama provider icon** in `SettingsView.qml`; do not add a new dependency or network asset.
- [ ] **Step 4: Add a commented speech-to-speech block** to `config/passist.env.example` with `QWEN_AUDIO_REALTIME_PROVIDER`, `SPEECH_TO_SPEECH_REALTIME_URL`, and optional `SPEECH_TO_SPEECH_AUTH_TOKEN`; state that Ollama model settings belong to the separately managed speech service.
- [ ] **Step 5: Run the focused provider tests** and verify they pass.

### Task 2: Documentation and setup diagnostics

**Files:**
- Modify: `docs/PROVIDERS.md`
- Modify: `README.md`
- Modify: `scripts/configure.mjs`
- Test: `extension/test/configure.test.mjs`

**Interfaces:**
- Consumes the QAA speech-to-speech endpoint contract from `vendor/qwen-audio-agent/docs/voice-frontends/speech-to-speech.md`.
- Produces user instructions that keep Passist, the speech service, and Ollama as separate processes/configuration owners.

- [ ] **Step 1: Write a failing setup test** proving a selected `speech-to-speech` configuration does not report `GOOGLE_API_KEY` as required, while Google Live still does.
- [ ] **Step 2: Run the focused test and verify the expected failure.**
- [ ] **Step 3: Make `scripts/configure.mjs` select required cloud credentials from `QWEN_AUDIO_REALTIME_PROVIDER`**, leaving `AGENT_PROTOCOL` required and leaving all managed-block behavior unchanged.
- [ ] **Step 4: Document the manual Ollama-backed speech service command** using `--llm_backend chat-completions`, `--model_name`, `--responses_api_base_url http://127.0.0.1:11434/v1`, and the non-secret Ollama API-key placeholder; explicitly say Passist does not run this command.
- [ ] **Step 5: Update the README configuration and architecture summaries** to mention the selectable local speech-to-speech/Ollama route without replacing the existing Google Live default.
- [ ] **Step 6: Run the focused setup test and the complete test suite.**

### Task 3: Final verification

**Files:**
- No additional production files.

- [ ] **Step 1: Run `npm test` and the repository validation commands** required by `AGENTS.md`.
- [ ] **Step 2: Inspect the final diff** to confirm only requested files changed and the vendor submodule is clean.
- [ ] **Step 3: Record manual verification limits:** a real Ollama-backed speech-to-speech service is not launched by Passist and must be checked by the user when that service is available.
