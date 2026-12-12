import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readlink, rm, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const run = promisify(execFile)
const root = join(import.meta.dirname, '..', '..')

async function configure(provider) {
  const dir = await mkdtemp(join(tmpdir(), 'passist-configure-'))
  try {
    await writeFile(join(dir, 'config.env'), [
      `QWEN_AUDIO_REALTIME_PROVIDER=${provider}`,
      'AGENT_PROTOCOL=opencode',
      '',
    ].join('\n'))
    return await run(process.execPath, ['scripts/configure.mjs'], {
      cwd: root,
      env: { ...process.env, HOME: dir, QWAUDIO_CONFIG_DIR: dir, GLINT_CLI: join(dir, 'missing-glint.js') },
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('speech-to-speech setup does not require a Google API key', async () => {
  const { stdout } = await configure('speech-to-speech')
  assert.doesNotMatch(stdout, /still missing:.*API_KEY/)
})

test('Google Live setup still reports a missing Google API key', async () => {
  const { stdout } = await configure('google-live')
  assert.match(stdout, /still missing:.*QWEN_AUDIO_REALTIME_API_KEY/)
})

test('migrates off the Glint MCP, keeps unrelated MCP config, and links glint-cli', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'passist-configure-'))
  try {
    const glint = join(dir, 'glint.js')
    await writeFile(glint, '#!/usr/bin/env node\n', { mode: 0o755 })
    await writeFile(join(dir, 'config.env'), [
      'AGENT_PROTOCOL=opencode',
      `GLINT_MCP=${join(dir, 'old/mcp/index.js')}`,
      `QWEN_AUDIO_FRONTEND_MCP_CONFIG=${join(root, 'config/frontend-mcp.json')}`,
      '',
    ].join('\n'))
    const env = { ...process.env, HOME: dir, QWAUDIO_CONFIG_DIR: dir, GLINT_CLI: glint }
    const { stdout } = await run(process.execPath, ['scripts/configure.mjs'], { cwd: root, env })
    assert.match(stdout, /linked glint-cli/)
    const text = await readFile(join(dir, 'config.env'), 'utf8')
    assert.doesNotMatch(text, /GLINT_MCP|frontend-mcp/)
    assert.equal(await readlink(join(dir, '.local/bin/glint-cli')), glint)
    assert.match(await readFile(join(dir, 'ASSISTANT.md'), 'utf8'), /Priority rules/)

    await writeFile(join(dir, 'config.env'), `${text}QWEN_AUDIO_FRONTEND_MCP_CONFIG=/my/own/mcp.json\n`)
    await run(process.execPath, ['scripts/configure.mjs'], { cwd: root, env })
    assert.match(await readFile(join(dir, 'config.env'), 'utf8'), /QWEN_AUDIO_FRONTEND_MCP_CONFIG=\/my\/own\/mcp\.json/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
