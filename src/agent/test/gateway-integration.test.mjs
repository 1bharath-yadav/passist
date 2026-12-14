import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..', '..', '..')

async function getFreePort() {
  const srv = createServer()
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve))
  const { port } = srv.address()
  await new Promise(resolve => srv.close(resolve))
  return port
}

test('extension/server boots unconfigured in isolated sandbox and exposes /api/health', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'passist-gw-'))
  const cfgDir = join(sandbox, 'qwaudio')
  const stateDir = join(sandbox, 'state')
  const port = await getFreePort()

  await writeFile(join(sandbox, '.keep'), '')
  const env = {
    ...process.env,
    HOME: sandbox,
    QWAUDIO_CONFIG_DIR: cfgDir,
    XDG_STATE_HOME: stateDir,
    HOST: '127.0.0.1',
    PORT: String(port),
    QWEN_AUDIO_ALLOW_UNCONFIGURED: '1',
    AGENT_PROTOCOL: 'none',
    QWEN_AUDIO_REALTIME_PROVIDER: 'speech-to-speech',
    SPEECH_TO_SPEECH_REALTIME_URL: 'ws://127.0.0.1:1/v1/realtime',
  }

  const child = spawn(
    process.execPath,
    ['--import', './extension/register.mjs', 'extension/server.mjs'],
    { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] },
  )

  let stderr = ''
  child.stderr.on('data', d => { stderr += d.toString() })

  try {
    let health = null
    for (let i = 0; i < 40; i += 1) {
      if (child.exitCode !== null) break
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`)
        if (res.ok) {
          health = await res.json()
          break
        }
      } catch {}
      await new Promise(r => setTimeout(r, 100))
    }
    assert.ok(health?.ok, `expected /api/health ok=true; stderr:\n${stderr}`)
  } finally {
    child.kill('SIGTERM')
    await new Promise(resolve => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve() }, 1500)
      child.once('exit', () => { clearTimeout(timer); resolve() })
    })
    await rm(sandbox, { recursive: true, force: true })
  }
})
