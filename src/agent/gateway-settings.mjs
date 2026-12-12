// Settings backend for the panel's Settings page.
//
// The Gateway reads its configuration from QAA's own user config file
// (~/.config/qwaudio/config.env). Passist's only user-facing choices are the
// two keys below, so this module edits exactly those and nothing else:
// every other line (API keys included) is preserved byte-for-byte, is never
// parsed into a result, and never leaves this module.
//
// Pure I/O: the allowed values come in as `catalogs` so the panel always
// offers what the pinned QAA version actually supports.
//   catalogs = { agents: [{id, label}], providers: [{id, label, aliases?}], defaultProvider?: string }

import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { qwaudioDir } from '../memory/index.mjs'

export const SETTING_KEYS = Object.freeze({ agent: 'AGENT_PROTOCOL', provider: 'QWEN_AUDIO_REALTIME_PROVIDER' })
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
  const lines = text.split('\n')
  let index = -1
  lines.forEach((line, i) => { if (pattern.test(line)) index = i })
  if (index >= 0) {
    lines[index] = lines[index].replace(pattern, (_, head, _old, cr) => `${head}${value}${cr}`)
    return lines.join('\n')
  }
  const withNewline = text.endsWith('\n') || text === '' ? text : `${text}\n`
  return `${withNewline}${key}=${value}\n`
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

async function readConfig(configPath) {
  try {
    return await readFile(configPath, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

/** @returns {Promise<{agent: string, provider: string, agents: object[], providers: object[]}>} */
export async function readSettings({ configPath = defaultConfigPath(), catalogs } = {}) {
  const text = await readConfig(configPath)
  const current = text === null ? { agent: NO_AGENT, provider: catalogs.defaultProvider ?? '' } : describe(text, catalogs)
  return {
    ...current,
    agents: [...catalogs.agents.map(({ id, label }) => ({ id, label })), { id: NO_AGENT, label: 'Voice only' }],
    providers: catalogs.providers.map(({ id, label }) => ({ id, label })),
  }
}

/**
 * Validates against the catalogs, then edits only the changed keys.
 * @returns {Promise<{agent: string, provider: string, changed: boolean}>}
 */
export async function writeSettings({ configPath = defaultConfigPath(), changes = {}, catalogs } = {}) {
  const agentIds = new Set([...catalogs.agents.map(a => a.id), NO_AGENT])
  const providerIds = new Set(catalogs.providers.map(p => p.id))
  if (changes.agent !== undefined && !agentIds.has(changes.agent)) throw new Error(`unknown agent: ${JSON.stringify(changes.agent)}`)
  if (changes.provider !== undefined && !providerIds.has(changes.provider)) throw new Error(`unknown voice provider: ${JSON.stringify(changes.provider)}`)

  const before = await readConfig(configPath)
  if (before === null) throw new Error(`QAA config not found at ${configPath}; start Passist once so it is created`)

  let after = before
  if (changes.agent !== undefined) after = setKey(after, SETTING_KEYS.agent, changes.agent)
  if (changes.provider !== undefined) after = setKey(after, SETTING_KEYS.provider, changes.provider)

  const current = describe(after, catalogs)
  if (after === before) return { ...current, changed: false }

  const tmp = `${configPath}.tmp-${randomUUID()}`
  await writeFile(tmp, after, { encoding: 'utf8', mode: 0o600 })
  try {
    await rename(tmp, configPath)
  } catch (error) {
    await unlink(tmp).catch(() => {})
    throw error
  }
  return { ...current, changed: true }
}
