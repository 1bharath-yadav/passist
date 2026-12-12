import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultConfigPath, readSettings, writeSettings } from '../gateway-settings.mjs'

const catalogs = {
  agents: [{ id: 'opencode', label: 'OpenCode' }, { id: 'claude', label: 'Claude Code' }],
  providers: [
    { id: 'google-live', label: 'Google Live', aliases: ['google', 'gemini-live'] },
    { id: 'speech-to-speech', label: 'Speech-to-Speech', aliases: ['s2s'] },
  ],
  defaultProvider: 'google-live',
}

const SAMPLE = [
  '# user config',
  'GOOGLE_API_KEY=AIza-fake-test-key',
  '# AGENT_PROTOCOL=codex',
  'QWEN_AUDIO_REALTIME_PROVIDER=google-live',
  'AGENT_PROTOCOL=opencode',
  '# trailing comment',
  '',
].join('\n')

async function withConfig(text, run) {
  const dir = await mkdtemp(join(tmpdir(), 'passist-settings-'))
  const configPath = join(dir, 'config.env')
  if (text !== null) await writeFile(configPath, text, { mode: 0o600 })
  try { await run(configPath) } finally { await rm(dir, { recursive: true, force: true }) }
}

test('defaultConfigPath follows QAA: QWAUDIO_CONFIG_DIR, then XDG_CONFIG_HOME, then ~/.config', () => {
  assert.equal(defaultConfigPath({ QWAUDIO_CONFIG_DIR: '/x/cfg' }, '/home/u'), '/x/cfg/config.env')
  assert.equal(defaultConfigPath({ XDG_CONFIG_HOME: '/x/xdg' }, '/home/u'), '/x/xdg/qwaudio/config.env')
  assert.equal(defaultConfigPath({}, '/home/u'), '/home/u/.config/qwaudio/config.env')
})

test('reads the active agent and provider, ignoring commented lines', async () => {
  await withConfig(SAMPLE, async configPath => {
    const settings = await readSettings({ configPath, catalogs })
    assert.equal(settings.agent, 'opencode')
    assert.equal(settings.provider, 'google-live')
    assert.deepEqual(settings.agents.map(a => a.id), ['opencode', 'claude', 'none'])
    assert.deepEqual(settings.providers.map(p => p.id), ['google-live', 'speech-to-speech'])
  })
})

test('the result never contains anything from the rest of the file', async () => {
  await withConfig(SAMPLE, async configPath => {
    const json = JSON.stringify(await readSettings({ configPath, catalogs }))
    assert.equal(json.includes('AIza'), false)
    assert.equal(json.includes('GOOGLE_API_KEY'), false)
  })
})

test('provider aliases resolve to the canonical id; an empty agent means voice only', async () => {
  await withConfig('QWEN_AUDIO_REALTIME_PROVIDER=s2s\nAGENT_PROTOCOL=\n', async configPath => {
    const settings = await readSettings({ configPath, catalogs })
    assert.equal(settings.provider, 'speech-to-speech')
    assert.equal(settings.agent, 'none')
  })
})

test('a missing file reads as defaults; writing to it is refused rather than inventing a config', async () => {
  await withConfig(null, async configPath => {
    const settings = await readSettings({ configPath, catalogs })
    assert.equal(settings.agent, 'none')
    assert.equal(settings.provider, 'google-live')
    await assert.rejects(() => writeSettings({ configPath, changes: { agent: 'claude' }, catalogs }), /not found/)
  })
})

test('writing replaces only the active assignment and preserves every other line byte-for-byte', async () => {
  await withConfig(SAMPLE, async configPath => {
    const result = await writeSettings({ configPath, changes: { agent: 'claude' }, catalogs })
    assert.deepEqual(result, { agent: 'claude', provider: 'google-live', changed: true })
    const after = await readFile(configPath, 'utf8')
    assert.equal(after, SAMPLE.replace('\nAGENT_PROTOCOL=opencode\n', '\nAGENT_PROTOCOL=claude\n'))
  })
})

test('changing both keys at once works and keeps the file private (0600)', async () => {
  await withConfig(SAMPLE, async configPath => {
    await writeSettings({ configPath, changes: { agent: 'none', provider: 'speech-to-speech' }, catalogs })
    const settings = await readSettings({ configPath, catalogs })
    assert.equal(settings.agent, 'none')
    assert.equal(settings.provider, 'speech-to-speech')
    assert.equal((await stat(configPath)).mode & 0o777, 0o600)
  })
})

test('a key that is not set yet is appended, not lost', async () => {
  await withConfig('GOOGLE_API_KEY=abc', async configPath => {
    await writeSettings({ configPath, changes: { agent: 'opencode' }, catalogs })
    assert.equal(await readFile(configPath, 'utf8'), 'GOOGLE_API_KEY=abc\nAGENT_PROTOCOL=opencode\n')
  })
})

test('setting the current value is a no-op and does not touch the file', async () => {
  await withConfig(SAMPLE, async configPath => {
    const result = await writeSettings({ configPath, changes: { agent: 'opencode' }, catalogs })
    assert.equal(result.changed, false)
    assert.equal(await readFile(configPath, 'utf8'), SAMPLE)
  })
})

test('values outside the catalogs are rejected, including injection attempts', async () => {
  await withConfig(SAMPLE, async configPath => {
    await assert.rejects(() => writeSettings({ configPath, changes: { agent: 'rm -rf' }, catalogs }), /unknown agent/)
    await assert.rejects(() => writeSettings({ configPath, changes: { agent: 'claude\nGOOGLE_API_KEY=evil' }, catalogs }), /unknown agent/)
    await assert.rejects(() => writeSettings({ configPath, changes: { provider: 'nope' }, catalogs }), /unknown voice provider/)
    assert.equal(await readFile(configPath, 'utf8'), SAMPLE)
  })
})

test('CRLF files keep their line endings', async () => {
  await withConfig('AGENT_PROTOCOL=opencode\r\nQWEN_AUDIO_REALTIME_PROVIDER=google-live\r\n', async configPath => {
    await writeSettings({ configPath, changes: { agent: 'claude' }, catalogs })
    assert.equal(await readFile(configPath, 'utf8'), 'AGENT_PROTOCOL=claude\r\nQWEN_AUDIO_REALTIME_PROVIDER=google-live\r\n')
  })
})
