// Fast parallel readiness probes for local AI, audio, ACP CLIs, and endpoints.
// Never reads or leaks secret key values; exposes boolean presence flags only.
import { accessSync, constants, existsSync } from 'node:fs'
import { createConnection } from 'node:net'
import { delimiter, join } from 'node:path'

function parseUrlTarget(rawUrl) {
  try {
    const url = new URL(String(rawUrl || '').trim())
    const port = Number(url.port) || (url.protocol === 'wss:' || url.protocol === 'https:' ? 443 : 80)
    return { host: url.hostname, port }
  } catch {
    return null
  }
}

export function probeTcp(rawUrl, timeoutMs = 350) {
  const target = parseUrlTarget(rawUrl)
  if (!target) return Promise.resolve({ reachable: false, error: 'invalid_url' })
  return new Promise(resolve => {
    const socket = createConnection({ host: target.host, port: target.port })
    const done = result => { socket.destroy(); resolve(result) }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => done({ reachable: true, host: target.host, port: target.port }))
    socket.once('timeout', () => done({ reachable: false, error: 'timeout' }))
    socket.once('error', error => done({ reachable: false, error: error.code || error.message }))
  })
}

export function findExecutable(name, env = process.env) {
  const dirs = String(env.PATH || '').split(delimiter).filter(Boolean)
  for (const dir of dirs) {
    const candidate = join(dir, name)
    try {
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {}
  }
  return null
}

async function fetchJson(url, { fetchImpl = fetch, timeoutMs = 450 } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()
  try {
    const response = await fetchImpl(url, { signal: controller.signal })
    if (!response.ok) return null
    return await response.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export async function probeEnvironment({
  env = process.env,
  fetchImpl = fetch,
  gatewayUrl = 'http://127.0.0.1:3101',
  ollamaUrl = env.PASSIST_OLLAMA_URL || 'http://127.0.0.1:11434',
  s2sUrl = env.SPEECH_TO_SPEECH_REALTIME_URL || env.QWEN_AUDIO_REALTIME_URL || 'ws://127.0.0.1:8765/v1/realtime',
  agentIds = ['opencode', 'pi', 'claude', 'codex'],
} = {}) {
  const [gatewayHealth, ollamaTags, s2sTcp] = await Promise.all([
    fetchJson(`${gatewayUrl.replace(/\/+$/, '')}/api/health`, { fetchImpl }),
    fetchJson(`${ollamaUrl.replace(/\/+$/, '')}/api/tags`, { fetchImpl }),
    probeTcp(s2sUrl),
  ])

  const ollamaModels = Array.isArray(ollamaTags?.models)
    ? ollamaTags.models.map(m => String(m?.name || m?.model || '').trim()).filter(Boolean)
    : []

  const binaries = {
    ollama: findExecutable('ollama', env),
    whisperServer: findExecutable('whisper-server', env),
    whisperCli: findExecutable('whisper-cli', env),
    ptts: findExecutable('ptts', env),
    pwRecord: findExecutable('pw-record', env),
    pwPlay: findExecutable('pw-play', env),
    pactl: findExecutable('pactl', env),
    glintCli: findExecutable('glint-cli', env),
  }

  const agents = Object.fromEntries(agentIds.map(id => {
    if (id === 'llm') return [id, { installed: ollamaModels.length > 0 || Boolean(binaries.ollama), source: 'ollama' }]
    if (id === 'none') return [id, { installed: true, source: 'builtin' }]
    const bin = findExecutable(id, env)
    return [id, { installed: Boolean(bin), path: bin }]
  }))

  const pipewireAec = existsSync('/usr/lib/pipewire-0.3/libpipewire-module-echo-cancel.so')
    && existsSync('/usr/lib/spa-0.2/aec/libspa-aec-webrtc.so')

  return {
    gateway: {
      reachable: Boolean(gatewayHealth?.ok),
      provider: gatewayHealth?.realtimeProvider || null,
      model: gatewayHealth?.realtimeModel || null,
      backend: gatewayHealth?.backend?.kind || null,
      backendOk: gatewayHealth?.backend?.ok === true,
      voiceConfigured: gatewayHealth?.voiceConfigured === true,
      voiceInput: gatewayHealth?.voiceInput || null,
    },
    ollama: {
      reachable: Array.isArray(ollamaTags?.models),
      url: ollamaUrl,
      models: ollamaModels,
    },
    s2s: {
      url: s2sUrl,
      reachable: s2sTcp.reachable,
      error: s2sTcp.error || null,
    },
    audio: {
      pipewire: Boolean(binaries.pwRecord && binaries.pwPlay),
      aecSupported: pipewireAec,
      pactl: Boolean(binaries.pactl),
    },
    speech: {
      ptts: Boolean(binaries.ptts),
      whisperServer: Boolean(binaries.whisperServer),
      whisperCli: Boolean(binaries.whisperCli),
    },
    binaries,
    agents,
  }
}
