import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..', '..', '..')

test('Passist exposes the Ollama-backed speech-to-speech connection contract', async () => {
  const [settingsView, envExample, providers, s2sUnit] = await Promise.all([
    readFile(join(root, 'omarchy-ui/components/SettingsView.qml'), 'utf8'),
    readFile(join(root, 'config/passist.env.example'), 'utf8'),
    readFile(join(root, 'docs/PROVIDERS.md'), 'utf8'),
    readFile(join(root, 'packaging/systemd/passist-s2s.service'), 'utf8'),
  ])

  assert.match(settingsView, /provider:\s*root\.draftGeminiLive \? "google" : "speech-to-speech"/)
  assert.match(settingsView, /gemma4:e2b/)
  assert.match(envExample, /QWEN_AUDIO_REALTIME_PROVIDER=speech-to-speech/)
  assert.match(envExample, /SPEECH_TO_SPEECH_REALTIME_URL=ws:\/\/127\.0\.0\.1:8765\/v1\/realtime/)
  assert.match(envExample, /SPEECH_TO_SPEECH_AUTH_TOKEN=/)
  assert.doesNotMatch(envExample, /^OLLAMA_(?:MODEL|BASE_URL|API_KEY)=/m)

  assert.match(providers, /SPEECH_TO_SPEECH_REALTIME_URL=ws:\/\/127\.0\.0\.1:8765\/v1\/realtime/)
  assert.match(providers, /PASSIST_S2S_MODEL=gemma4:e2b/)
  assert.match(s2sUnit, /src\/s2s\/index\.mjs/)
})
