import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readIntelligenceSettings, writeIntelligenceSettings } from '../gateway-settings.mjs'
import { runModels } from '../../../scripts/lib/cli-ops.mjs'

const root = join(import.meta.dirname, '..', '..', '..')

function parseIni(text) {
  const sections = {}
  let cur = ''
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith(';')) continue
    if (line.startsWith('[') && line.endsWith(']')) {
      cur = line.slice(1, -1)
      sections[cur] = sections[cur] || {}
      continue
    }
    const eq = line.indexOf('=')
    if (eq > 0 && cur) {
      const k = line.slice(0, eq).trim()
      const v = line.slice(eq + 1).trim()
      sections[cur][k] = sections[cur][k] ? [].concat(sections[cur][k], v) : v
    }
  }
  return sections
}

test('writeIntelligenceSettings and readIntelligenceSettings manage local S2S and cloud presets', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'passist-s2s-cfg-'))
  const configPath = join(dir, 'config.env')
  try {
    const s2sSaved = await writeIntelligenceSettings({
      configPath,
      changes: { geminiLive: false, voiceModel: 'lfm3-omni:latest' },
      createIfMissing: true,
    })
    assert.equal(s2sSaved.provider, 'speech-to-speech')
    assert.equal(s2sSaved.geminiLive, false)
    assert.equal(s2sSaved.voiceModel, 'lfm3-omni:latest')
    assert.equal(s2sSaved.s2sUrl, 'ws://127.0.0.1:8765/v1/realtime')

    const reloaded = await readIntelligenceSettings({ configPath, ollamaModels: ['qwen3:8b'] })
    assert.ok(reloaded.voiceModels.some(m => m.id === 'gemma4:e2b' && m.provider === 'speech-to-speech'))
    assert.ok(reloaded.voiceModels.some(m => m.id === 'qwen3:8b' && m.provider === 'speech-to-speech'))
    assert.ok(reloaded.voiceModels.some(m => m.id === 'gemini-3.8-live' && m.provider === 'google'))

    const cloudSaved = await writeIntelligenceSettings({
      configPath,
      changes: { geminiLive: true, voiceModel: 'gemini-3.8-live' },
    })
    assert.equal(cloudSaved.provider, 'google')
    assert.equal(cloudSaved.geminiLive, true)
    assert.equal(cloudSaved.voiceModel, 'gemini-3.8-live')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('cli-ops models use routes cloud presets to their own provider instead of hardcoding google', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'passist-models-use-'))
  const prevDir = process.env.QWAUDIO_CONFIG_DIR
  process.env.QWAUDIO_CONFIG_DIR = dir
  try {
    const openai = await runModels({ action: 'use', target: 'gpt-realtime-2.1' })
    assert.equal(openai.provider, 'openai')
    assert.equal(openai.geminiLive, false)
    assert.equal(openai.voiceModel, 'gpt-realtime-2.1')

    const dash = await runModels({ action: 'use', target: 'qwen-audio-3.1-realtime-plus' })
    assert.equal(dash.provider, 'dashscope')
    assert.equal(dash.geminiLive, false)

    const google = await runModels({ action: 'use', target: 'gemini-3.8-live' })
    assert.equal(google.provider, 'google')
    assert.equal(google.geminiLive, true)

    const local = await runModels({ action: 'use', target: 'gemma4:e2b' })
    assert.equal(local.provider, 'speech-to-speech')
    assert.equal(local.geminiLive, false)
  } finally {
    if (prevDir === undefined) delete process.env.QWAUDIO_CONFIG_DIR
    else process.env.QWAUDIO_CONFIG_DIR = prevDir
    await rm(dir, { recursive: true, force: true })
  }
})

test('passist-s2s systemd unit binds loopback S2S service to src/s2s/index.mjs', async () => {
  const unit = parseIni(await readFile(join(root, 'packaging/systemd/passist-s2s.service'), 'utf8'))
  assert.equal(unit.Service?.ExecStart, '/usr/bin/env node src/s2s/index.mjs')
  const envs = [].concat(unit.Service?.Environment || [])
  assert.ok(envs.includes('PASSIST_S2S_HOST=127.0.0.1'))
  assert.ok(envs.includes('PASSIST_S2S_PORT=8765'))
  assert.ok(envs.some(e => e.startsWith('PATH=') && e.includes('%h/.local/share/mise/shims')))
})
