// OpenAI GA /v1/realtime <-> Ollama /v1/chat/completions translation and SSE streaming.
import { randomBytes } from 'node:crypto'

export function makeId(prefix = 'id') {
  const clean = String(prefix || 'id').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'id'
  return `${clean}_${randomBytes(6).toString('hex')}`
}

export function normalizeGaTools(tools = []) {
  if (!Array.isArray(tools)) return []
  return tools
    .map(tool => {
      if (!tool || typeof tool !== 'object') return null
      const fn = tool.type === 'function' && tool.function ? tool.function : tool
      if (!fn?.name) return null
      return {
        type: 'function',
        function: {
          name: String(fn.name),
          ...(fn.description ? { description: String(fn.description) } : {}),
          ...(fn.parameters ? { parameters: fn.parameters } : {}),
        },
      }
    })
    .filter(Boolean)
}

export function gaItemToMessages(item) {
  if (!item || typeof item !== 'object') return []
  if (item.type === 'function_call') {
    const callId = String(item.call_id || item.id || makeId('call'))
    return [{
      role: 'assistant',
      content: null,
      tool_calls: [{
        id: callId,
        type: 'function',
        function: {
          name: String(item.name || ''),
          arguments: typeof item.arguments === 'string'
            ? item.arguments
            : JSON.stringify(item.arguments || {}),
        },
      }],
    }]
  }
  if (item.type === 'function_call_output') {
    return [{
      role: 'tool',
      tool_call_id: String(item.call_id || ''),
      content: typeof item.output === 'string' ? item.output : JSON.stringify(item.output ?? ''),
    }]
  }

  const role = item.role === 'assistant' ? 'assistant' : 'user'
  const parts = Array.isArray(item.content) ? item.content : []
  const texts = []
  const multimodal = []
  let hasImages = false

  for (const part of parts) {
    if (!part || typeof part !== 'object') continue
    if (part.type === 'input_text' || part.type === 'output_text' || part.type === 'text') {
      if (part.text) {
        texts.push(part.text)
        multimodal.push({ type: 'text', text: String(part.text) })
      }
    } else if (part.type === 'input_audio' && part.transcript) {
      texts.push(part.transcript)
      multimodal.push({ type: 'text', text: String(part.transcript) })
    } else if (part.type === 'input_image' && (part.image_url || part.url)) {
      hasImages = true
      const url = typeof part.image_url === 'string' ? part.image_url : (part.image_url?.url || part.url)
      if (url) multimodal.push({ type: 'image_url', image_url: { url } })
    }
  }

  if (!texts.length && typeof item.content === 'string' && item.content.trim()) {
    return [{ role, content: item.content }]
  }
  if (!multimodal.length) return []
  return [{ role, content: hasImages ? multimodal : texts.join('\n') }]
}

export async function* streamOllamaChat({
  ollamaUrl = 'http://127.0.0.1:11434',
  model = 'gemma4:e2b',
  messages = [],
  tools = [],
  toolChoice,
  think = false,
  fetchImpl = fetch,
  signal,
} = {}) {
  const endpoint = `${ollamaUrl.replace(/\/+$/, '')}/v1/chat/completions`
  const payload = {
    model,
    stream: true,
    messages,
    ...(think === false ? { think: false } : {}),
    ...(tools.length ? { tools } : {}),
    ...(tools.length && toolChoice ? { tool_choice: toolChoice } : {}),
  }

  const res = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Ollama HTTP ${res.status}${body ? `: ${body.slice(0, 200)}` : ''}`)
  }
  if (!res.body) throw new Error('Ollama response had no stream body')

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      const lines = buf.split('\n')
      buf = lines.pop() ?? ''

      for (const raw of lines) {
        const line = raw.trim()
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (!data || data === '[DONE]') continue
        let parsed
        try {
          parsed = JSON.parse(data)
        } catch {
          continue
        }
        const delta = parsed?.choices?.[0]?.delta
        if (!delta) continue
        if (typeof delta.content === 'string' && delta.content.length) {
          yield { type: 'text', delta: delta.content }
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) yield { type: 'tool_call', toolCall: tc }
        }
      }
    }
  } finally {
    reader.releaseLock?.()
  }
}
