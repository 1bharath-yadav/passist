// Direct loopback Ollama chat-completions fallback for typed prompts when the
// realtime voice endpoint is offline/circuit-open and no ACP backend is active.
import { randomUUID } from 'node:crypto'

export async function runDirectOllamaTurn({
  text,
  model = 'gemma4:e2b',
  baseUrl = 'http://127.0.0.1:11434',
  onEvent,
  fetchImpl = fetch,
  timeoutMs = 60_000,
} = {}) {
  const turnId = `local_${randomUUID().slice(0, 12)}`
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/v1/chat/completions`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()

  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: text }],
        stream: false,
      }),
      signal: controller.signal,
    })
    if (!res.ok) {
      throw new Error(`Local model request failed (HTTP ${res.status})`)
    }
    const data = await res.json()
    const reply = String(data?.choices?.[0]?.message?.content || '').trim()
    if (!reply) throw new Error('Local model returned an empty response.')
    onEvent({ type: 'turn.started', turnId })
    onEvent({ type: 'transcript.final', role: 'assistant', origin: 'model', turnId, content: reply })
    onEvent({ type: 'voice.state', state: 'idle', turnId, origin: 'model' })
    return { ok: true, turnId, model }
  } finally {
    clearTimeout(timer)
  }
}
