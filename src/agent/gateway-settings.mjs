// Settings backend for the panel's Intelligence Settings page and CLI.
// Preserves every untouched line (including API keys and comments) byte-for-byte,
// enforces 0600 permissions via atomic temp-write + rename, clears stale
// provider-specific keys on provider switches, and never leaks secrets.

import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { qwaudioDir } from '../memory/index.mjs'
import { buildVoiceModelOptions, normalizePermissionMode, PERMISSION_MODES, PROVIDER_META } from './provider-catalog.mjs'

export const DEFAULT_CATALOGS = Object.freeze({
  defaultProvider: 'google',
  agents: [
    { id: 'opencode', label: 'OpenCode' },
    { id: 'codex', label: 'Codex' },
    { id: 'claude', label: 'Claude Code' },
    { id: 'hermes', label: 'Hermes' },
    { id: 'qwen', label: 'Qwen Code' },
    { id: 'pi', label: 'Pi' },
    { id: 'llm', label: 'Ollama LLM' },
  ],
  providers: [
    { id: 'google', label: 'Gemini Live', aliases: ['google-live', 'gemini-live'] },
    { id: 'openai', label: 'OpenAI Realtime', aliases: ['openai-realtime'] },
    { id: 'dashscope', label: 'DashScope', aliases: ['qwen'] },
    { id: 'stepfun', label: 'StepFun' },
    { id: 'volcengine', label: 'Volcengine' },
    { id: 'speech-to-speech', label: 'Speech-to-Speech', aliases: ['s2s', 'local'] },
    { id: 'minicpm-o', label: 'MiniCPM-o' },
  ],
})

export const SETTING_KEYS = Object.freeze({
  agent: 'AGENT_PROTOCOL',
  provider: 'QWEN_AUDIO_REALTIME_PROVIDER',
  realtimeKey: 'QWEN_AUDIO_REALTIME_API_KEY',
  realtimeModel: 'QWEN_AUDIO_REALTIME_MODEL',
  realtimeUrl: 'QWEN_AUDIO_REALTIME_URL',
  realtimeVoice: 'QWEN_AUDIO_REALTIME_VOICE',
  s2sUrl: 'SPEECH_TO_SPEECH_REALTIME_URL',
  s2sModel: 'PASSIST_S2S_MODEL',
  backendModel: 'QWEN_AUDIO_AGENT_BACKEND_MODEL',
  tools: 'PASSIST_TOOLS',
  permissionMode: 'PASSIST_PERMISSION_MODE',
  backendPermissionMode: 'QWEN_AUDIO_AGENT_BACKEND_PERMISSION_MODE',
  voiceHud: 'PASSIST_VOICE_HUD',
  duplex: 'PASSIST_DUPLEX',
})
const NO_AGENT = 'none'

export function defaultConfigPath(env = process.env, home = homedir()) {
  return join(qwaudioDir(env, home), 'config.env')
}

const assignment = key => new RegExp(`^(\\s*${key}\\s*=)([^\\r\\n]*)(\\r?)$`)

/** Last active (uncommented) assignment wins, like node's parseEnv. */
function readKey(text, key) {
  const pattern = assignment(key)
  let value = null
  for (const line of text.split('\n')) {
    const match = pattern.exec(line)
    if (match) value = match[2].trim().replace(/^(['"])(.*)\1$/, '$2')
  }
  return value
}

/** Replaces the last active assignment in place, or appends one. Other lines are untouched. */
function setKey(text, key, value) {
  const pattern = assignment(key)
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split('\n')
  let index = -1
  lines.forEach((line, i) => { if (pattern.test(line)) index = i })
  if (index >= 0) {
    lines[index] = lines[index].replace(pattern, (_, head, _old, cr) => `${head}${value}${cr}`)
    return lines.join('\n')
  }
  const withNewline = text.endsWith('\n') || text === '' ? text : `${text}${eol}`
  return `${withNewline}${key}=${value}${eol}`
}

/** Removes any active assignments of `key`, preserving surrounding lines and comments. */
function deleteKey(text, key) {
  const pattern = assignment(key)
  const lines = text.split('\n')
  const filtered = lines.filter(line => !pattern.test(line))
  if (filtered.length === lines.length) return text
  return filtered.join('\n')
}

function canonicalProvider(catalogs, value) {
  const wanted = String(value ?? '').trim().toLowerCase()
  if (!wanted) return catalogs.defaultProvider ?? ''
  const match = catalogs.providers.find(p => p.id === wanted || p.aliases?.includes(wanted))
  return match ? match.id : wanted
}

function describe(text, catalogs) {
  return {
    agent: readKey(text, SETTING_KEYS.agent)?.toLowerCase() || NO_AGENT,
    provider: canonicalProvider(catalogs, readKey(text, SETTING_KEYS.provider)),
  }
}

function describeIntelligence(text, catalogs, ollamaModels = []) {
  const base = describe(text, catalogs)
  const s2s = base.provider === 'speech-to-speech'
  const rawModel = s2s
    ? (readKey(text, SETTING_KEYS.s2sModel) || 'gemma4:e2b')
    : (readKey(text, SETTING_KEYS.realtimeModel) || PROVIDER_META[base.provider]?.defaultModel || '')
  const toolsRaw = readKey(text, SETTING_KEYS.tools)
  const permRaw = readKey(text, SETTING_KEYS.permissionMode)
    || (readKey(text, SETTING_KEYS.backendPermissionMode) === 'full' ? 'yolo' : 'ask-higher-risk')
  const hudRaw = readKey(text, SETTING_KEYS.voiceHud)
  const duplexRaw = readKey(text, SETTING_KEYS.duplex)
  const s2sUrl = readKey(text, SETTING_KEYS.s2sUrl)
    || (s2s ? readKey(text, SETTING_KEYS.realtimeUrl) : null)
    || 'ws://127.0.0.1:8765/v1/realtime'

  const hasKey = key => Boolean(String(readKey(text, key) || '').trim())
  const hasGoogleKey = hasKey('GOOGLE_API_KEY') || hasKey('GEMINI_API_KEY')
    || (base.provider === 'google' && hasKey('QWEN_AUDIO_REALTIME_API_KEY'))
  const hasOpenAiKey = hasKey('OPENAI_API_KEY')
    || (base.provider === 'openai' && hasKey('QWEN_AUDIO_REALTIME_API_KEY'))
  const hasDashScopeKey = hasKey('DASHSCOPE_API_KEY')
    || (base.provider === 'dashscope' && hasKey('QWEN_AUDIO_REALTIME_API_KEY'))

  return {
    ...base,
    geminiLive: base.provider === 'google',
    voiceModel: rawModel,
    s2sUrl,
    backendModel: readKey(text, SETTING_KEYS.backendModel) || '',
    toolsEnabled: String(toolsRaw || '').trim().toLowerCase() !== 'none',
    tools: toolsRaw ?? '',
    permissionMode: normalizePermissionMode(permRaw),
    voiceHud: String(hudRaw ?? '0').trim() === '1',
    duplex: String(duplexRaw || 'full').trim().toLowerCase() === 'half' ? 'half' : 'full',
    credentials: {
      google: hasGoogleKey,
      openai: hasOpenAiKey,
      dashscope: hasDashScopeKey,
    },
    permissionModes: PERMISSION_MODES,
    voiceModels: buildVoiceModelOptions({ ollamaModels, providers: catalogs.providers }),
  }
}

async function readConfig(configPath) {
  try {
    return await readFile(configPath, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

async function writeAtomicPrivate(configPath, content) {
  const tmp = `${configPath}.tmp-${randomUUID()}`
  await writeFile(tmp, content, { encoding: 'utf8', mode: 0o600 })
  try {
    await rename(tmp, configPath)
  } catch (error) {
    await unlink(tmp).catch(() => {})
    throw error
  }
}

/** @returns {Promise<{agent: string, provider: string, agents: object[], providers: object[]}>} */
export async function readSettings({ configPath = defaultConfigPath(), catalogs = DEFAULT_CATALOGS } = {}) {
  const text = await readConfig(configPath)
  const current = text === null ? { agent: NO_AGENT, provider: catalogs.defaultProvider ?? '' } : describe(text, catalogs)
  return {
    ...current,
    agents: [...catalogs.agents.map(({ id, label }) => ({ id, label })), { id: NO_AGENT, label: 'Voice only' }],
    providers: catalogs.providers.map(({ id, label }) => ({ id, label })),
  }
}

/** Extended settings reader for Passist Intelligence UI and `/slash` commands (no secrets). */
export async function readIntelligenceSettings({ configPath = defaultConfigPath(), catalogs = DEFAULT_CATALOGS, ollamaModels = [] } = {}) {
  const text = await readConfig(configPath) ?? ''
  const intel = describeIntelligence(text, catalogs, ollamaModels)
  return {
    ...intel,
    agents: [...catalogs.agents.map(({ id, label }) => ({ id, label })), { id: NO_AGENT, label: 'Voice only' }],
    providers: catalogs.providers.map(({ id, label }) => ({ id, label })),
  }
}

function validateSafeEnvValue(value, label) {
  const str = String(value ?? '')
  if (/[\r\n\0]/.test(str)) throw new Error(`invalid ${label}: control characters not allowed`)
  return str.trim()
}

/**
 * Validates against the catalogs, then edits only the changed keys.
 * Clears stale realtime model/URL/voice keys when switching providers.
 * @returns {Promise<{agent: string, provider: string, changed: boolean}>}
 */
export async function writeSettings({ configPath = defaultConfigPath(), changes = {}, catalogs = DEFAULT_CATALOGS } = {}) {
  const agentIds = new Set([...catalogs.agents.map(a => a.id), NO_AGENT])
  const providerIds = new Set(catalogs.providers.map(p => p.id))
  if (changes.agent !== undefined && !agentIds.has(changes.agent)) throw new Error(`unknown agent: ${JSON.stringify(changes.agent)}`)
  if (changes.provider !== undefined && !providerIds.has(changes.provider)) throw new Error(`unknown voice provider: ${JSON.stringify(changes.provider)}`)

  const before = await readConfig(configPath)
  if (before === null) throw new Error(`QAA config not found at ${configPath}; start Passist once so it is created`)

  const prev = describe(before, catalogs)
  let after = before
  if (changes.agent !== undefined) after = setKey(after, SETTING_KEYS.agent, changes.agent)
  if (changes.provider !== undefined) {
    after = setKey(after, SETTING_KEYS.provider, changes.provider)
    if (changes.provider !== prev.provider) {
      after = deleteKey(after, SETTING_KEYS.realtimeModel)
      after = deleteKey(after, SETTING_KEYS.realtimeUrl)
      after = deleteKey(after, SETTING_KEYS.realtimeVoice)
    }
  }

  const current = describe(after, catalogs)
  if (after === before) return { ...current, changed: false }
  await writeAtomicPrivate(configPath, after)
  return { ...current, changed: true }
}

/** Multi-key Intelligence settings writer with stale-key cleanup and 0600 atomic writes. */
export async function writeIntelligenceSettings({ configPath = defaultConfigPath(), changes = {}, catalogs = DEFAULT_CATALOGS, ollamaModels = [], createIfMissing = false } = {}) {
  let before = await readConfig(configPath)
  if (before === null) {
    if (!createIfMissing) throw new Error(`QAA config not found at ${configPath}; run passist-ctl setup first`)
    await mkdir(dirname(configPath), { recursive: true, mode: 0o700 })
    before = ''
  }

  const normalizedChanges = {
    ...changes,
    ...(changes.provider === undefined && changes.realtimeProvider !== undefined ? { provider: changes.realtimeProvider } : {}),
    ...(changes.agent === undefined && changes.agentBackend !== undefined ? { agent: changes.agentBackend } : {}),
    ...(changes.toolsEnabled === undefined && changes.desktopToolsEnabled !== undefined ? { toolsEnabled: changes.desktopToolsEnabled } : {}),
    ...(changes.voiceHud === undefined && changes.voiceHudEnabled !== undefined ? { voiceHud: changes.voiceHudEnabled } : {}),
  }

  const agentIds = new Set([...catalogs.agents.map(a => a.id), NO_AGENT])
  const providerIds = new Set(catalogs.providers.map(p => p.id))
  const prev = describeIntelligence(before, catalogs, ollamaModels)

  let nextProvider = normalizedChanges.provider
  if (normalizedChanges.geminiLive !== undefined && nextProvider === undefined) {
    nextProvider = normalizedChanges.geminiLive ? 'google' : 'speech-to-speech'
  }
  if (nextProvider !== undefined) {
    nextProvider = canonicalProvider(catalogs, validateSafeEnvValue(nextProvider, 'provider'))
    if (!providerIds.has(nextProvider)) throw new Error(`unknown voice provider: ${JSON.stringify(nextProvider)}`)
  }

  if (normalizedChanges.agent !== undefined) {
    const cleanAgent = validateSafeEnvValue(normalizedChanges.agent, 'agent').toLowerCase()
    if (!agentIds.has(cleanAgent)) throw new Error(`unknown agent: ${JSON.stringify(normalizedChanges.agent)}`)
  }

  let after = before
  if (normalizedChanges.agent !== undefined) {
    after = setKey(after, SETTING_KEYS.agent, validateSafeEnvValue(normalizedChanges.agent, 'agent').toLowerCase())
  }

  const activeProvider = nextProvider ?? prev.provider
  if (nextProvider !== undefined) {
    after = setKey(after, SETTING_KEYS.provider, nextProvider)
    if (nextProvider !== prev.provider) {
      after = deleteKey(after, SETTING_KEYS.realtimeModel)
      after = deleteKey(after, SETTING_KEYS.realtimeUrl)
      after = deleteKey(after, SETTING_KEYS.realtimeVoice)
    }
    if (nextProvider === 'speech-to-speech' && !readKey(after, SETTING_KEYS.s2sUrl)) {
      after = setKey(after, SETTING_KEYS.s2sUrl, 'ws://127.0.0.1:8765/v1/realtime')
    }
  }

  if (normalizedChanges.apiKey !== undefined) {
    const keyVal = validateSafeEnvValue(normalizedChanges.apiKey, 'apiKey')
    after = keyVal ? setKey(after, SETTING_KEYS.realtimeKey, keyVal) : deleteKey(after, SETTING_KEYS.realtimeKey)
  }

  if (normalizedChanges.voiceModel !== undefined) {
    const model = validateSafeEnvValue(normalizedChanges.voiceModel, 'voiceModel')
    if (activeProvider === 'speech-to-speech') {
      after = model ? setKey(after, SETTING_KEYS.s2sModel, model) : deleteKey(after, SETTING_KEYS.s2sModel)
      after = deleteKey(after, SETTING_KEYS.realtimeModel)
    } else if (model) {
      after = setKey(after, SETTING_KEYS.realtimeModel, model)
    }
  }

  if (normalizedChanges.s2sUrl !== undefined) {
    const url = validateSafeEnvValue(normalizedChanges.s2sUrl, 's2sUrl')
    after = url ? setKey(after, SETTING_KEYS.s2sUrl, url) : deleteKey(after, SETTING_KEYS.s2sUrl)
  }

  if (normalizedChanges.backendModel !== undefined) {
    const bModel = validateSafeEnvValue(normalizedChanges.backendModel, 'backendModel')
    after = bModel ? setKey(after, SETTING_KEYS.backendModel, bModel) : deleteKey(after, SETTING_KEYS.backendModel)
  }

  if (normalizedChanges.toolsEnabled !== undefined || normalizedChanges.tools !== undefined) {
    if (normalizedChanges.toolsEnabled === false) {
      after = setKey(after, SETTING_KEYS.tools, 'none')
    } else if (normalizedChanges.tools !== undefined) {
      const tVal = validateSafeEnvValue(normalizedChanges.tools, 'tools')
      after = tVal ? setKey(after, SETTING_KEYS.tools, tVal) : deleteKey(after, SETTING_KEYS.tools)
    } else if (normalizedChanges.toolsEnabled === true) {
      after = deleteKey(after, SETTING_KEYS.tools)
    }
  }

  if (normalizedChanges.permissionMode !== undefined) {
    const mode = normalizePermissionMode(validateSafeEnvValue(normalizedChanges.permissionMode, 'permissionMode'))
    after = setKey(after, SETTING_KEYS.permissionMode, mode)
    after = setKey(after, SETTING_KEYS.backendPermissionMode, mode === 'yolo' ? 'full' : 'native')
  }

  if (normalizedChanges.voiceHud !== undefined) {
    after = setKey(after, SETTING_KEYS.voiceHud, normalizedChanges.voiceHud ? '1' : '0')
  }

  if (normalizedChanges.duplex !== undefined) {
    const dVal = validateSafeEnvValue(normalizedChanges.duplex, 'duplex').toLowerCase() === 'half' ? 'half' : 'full'
    after = setKey(after, SETTING_KEYS.duplex, dVal)
  }

  const current = describeIntelligence(after, catalogs, ollamaModels)
  const changed = after !== before || !await readConfig(configPath).then(v => v !== null)
  if (changed) await writeAtomicPrivate(configPath, after)
  return {
    ...current,
    agents: [...catalogs.agents.map(({ id, label }) => ({ id, label })), { id: NO_AGENT, label: 'Voice only' }],
    providers: catalogs.providers.map(({ id, label }) => ({ id, label })),
    changed,
  }
}
