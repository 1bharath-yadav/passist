import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..', '..', '..')

test('Passist exposes the Ollama-backed speech-to-speech connection contract', async () => {
  const [settingsView, envExample] = await Promise.all([
    readFile(join(root, 'omarchy-ui/components/SettingsView.qml'), 'utf8'),
    readFile(join(root, 'config/passist.env.example'), 'utf8'),
  ])

  assert.match(settingsView, /id === "speech-to-speech"\) return Qt\.resolvedUrl\("\.\.\/\.\.\/assets\/providers\/ollama\.svg"\)/)
  assert.match(envExample, /QWEN_AUDIO_REALTIME_PROVIDER=speech-to-speech/)
  assert.match(envExample, /SPEECH_TO_SPEECH_REALTIME_URL=ws:\/\/127\.0\.0\.1:8765\/v1\/realtime/)
  assert.match(envExample, /SPEECH_TO_SPEECH_AUTH_TOKEN=/)
  assert.doesNotMatch(envExample, /^OLLAMA_(?:MODEL|BASE_URL|API_KEY)=/m)

  const providers = await readFile(join(root, 'docs/PROVIDERS.md'), 'utf8')
  assert.match(providers, /--llm_backend chat-completions[\s\S]*--responses_api_base_url http:\/\/127\.0\.0\.1:11434\/v1[\s\S]*--responses_api_stream/)
  assert.match(providers, /Passist does not launch or configure that service/)
})
