// Declarative capability and model catalog for Passist voice providers,
// local S2S presets, and backend agents (layered on top of QAA's catalogs).

export const PERMISSION_MODES = Object.freeze([
  { id: 'ask', label: 'Ask', description: 'Confirm every tool and backend action' },
  { id: 'ask-higher-risk', label: 'Ask Higher Risk', description: 'Auto-allow reads; confirm writes, shell, and edits' },
  { id: 'yolo', label: 'Yolo', description: 'Auto-allow enabled tools (hard safety blocks stay active)' },
])

export const LOCAL_S2S_MODELS = Object.freeze([
  {
    id: 'gemma4:e2b',
    label: 'Gemma 4 E2B (Local)',
    provider: 'speech-to-speech',
    locality: 'local',
    ramGb: 4.6,
    supportsTools: true,
    description: 'Local Ollama tool-capable voice via whisper-server + ptts',
  },
  {
    id: 'lfm3-omni:latest',
    label: 'LFM3 Omni 1.7B (Local)',
    provider: 'speech-to-speech',
    locality: 'local',
    ramGb: 2.0,
    supportsTools: true,
    description: 'Lightweight local Ollama omni model via passist-s2s',
  },
])

export const CLOUD_VOICE_MODELS = Object.freeze([
  {
    id: 'gemini-3.8-live',
    label: 'Gemini 3.8 Live (Cloud)',
    provider: 'google',
    locality: 'cloud',
    supportsTools: true,
    description: 'Google Gemini Live native full-duplex audio & vision',
  },
  {
    id: 'gpt-realtime-2.1',
    label: 'GPT Realtime 2.1 (Cloud)',
    provider: 'openai',
    locality: 'cloud',
    supportsTools: true,
    description: 'OpenAI GA Realtime full-duplex speech',
  },
  {
    id: 'gpt-live-1',
    label: 'GPT Live 1 (Cloud)',
    provider: 'openai',
    locality: 'cloud',
    supportsTools: true,
    description: 'OpenAI Live session with native delegation',
  },
  {
    id: 'qwen-audio-3.1-realtime-plus',
    label: 'Qwen Audio 3.1 Realtime (Cloud)',
    provider: 'dashscope',
    locality: 'cloud',
    supportsTools: true,
    description: 'DashScope Qwen Realtime speech',
  },
])

export const PROVIDER_META = Object.freeze({
  google: { locality: 'cloud', duplex: 'native_full_duplex', requiresKey: true, defaultModel: 'gemini-3.8-live' },
  openai: { locality: 'cloud', duplex: 'native_full_duplex', requiresKey: true, defaultModel: 'gpt-realtime-2.1' },
  dashscope: { locality: 'cloud', duplex: 'native_full_duplex', requiresKey: true, defaultModel: 'qwen-audio-3.1-realtime-plus' },
  stepfun: { locality: 'cloud', duplex: 'native_full_duplex', requiresKey: true, defaultModel: 'stepaudio-3-realtime-preview' },
  volcengine: { locality: 'cloud', duplex: 'native_full_duplex', requiresKey: true, defaultModel: '1.2.6.1' },
  'speech-to-speech': {
    locality: 'local',
    duplex: 'pipelined_duplex',
    requiresKey: false,
    defaultEndpoint: 'ws://127.0.0.1:8765/v1/realtime',
    defaultModel: 'gemma4:e2b',
  },
  'minicpm-o': {
    locality: 'local',
    duplex: 'native_full_duplex',
    requiresKey: false,
    defaultEndpoint: 'ws://127.0.0.1:8006/v1/realtime?mode=audio',
    defaultModel: 'openbmb/MiniCPM-o-4_5',
  },
})

export const ALWAYS_FULL_PERMISSION_AGENTS = new Set(['pi'])

export function normalizePermissionMode(value) {
  const clean = String(value || '').trim().toLowerCase()
  if (clean === 'ask' || clean === 'native') return 'ask'
  if (clean === 'yolo' || clean === 'full') return 'yolo'
  return 'ask-higher-risk'
}

export function buildVoiceModelOptions({ ollamaModels = [], providers = [] } = {}) {
  const seen = new Set()
  const items = []
  const add = entry => {
    const key = `${entry.provider}:${entry.id}`
    if (seen.has(key)) return
    seen.add(key)
    items.push(entry)
  }

  for (const preset of CLOUD_VOICE_MODELS) add(preset)
  for (const preset of LOCAL_S2S_MODELS) add(preset)

  for (const name of ollamaModels) {
    const clean = String(name || '').trim()
    if (!clean) continue
    add({
      id: clean,
      label: `${clean} (Local)`,
      provider: 'speech-to-speech',
      locality: 'local',
      supportsTools: true,
      description: 'Local Ollama model via passist-s2s',
    })
  }

  for (const p of providers) {
    if (!p?.id || items.some(item => item.provider === p.id)) continue
    const meta = PROVIDER_META[p.id] || {}
    add({
      id: meta.defaultModel || p.id,
      label: `${p.label || p.id}`,
      provider: p.id,
      locality: meta.locality || 'cloud',
      supportsTools: p.id !== 'minicpm-o',
      description: p.label || p.id,
    })
  }

  return items
}
