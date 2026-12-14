import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const root = join(import.meta.dirname, '..', '..')

test('passist-ctl setup, models --json, and doctor --json run deterministically in isolated temp dirs', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'passist-ctl-'))
  const cfgDir = join(sandbox, 'qwaudio')
  const xdgConfig = join(sandbox, 'config')
  const xdgState = join(sandbox, 'state')
  const env = {
    ...process.env,
    HOME: sandbox,
    QWAUDIO_CONFIG_DIR: cfgDir,
    XDG_CONFIG_HOME: xdgConfig,
    XDG_STATE_HOME: xdgState,
    PASSIST_ROOT: root,
    GLINT_CLI: join(sandbox, 'missing-glint.js'),
  }

  try {
    const setupOut = await run(join(root, 'bin', 'passist-ctl'), [
      'setup',
      '--non-interactive',
      '--provider', 'speech-to-speech',
      '--voice-model', 'lfm3-omni:latest',
      '--agent', 'llm',
      '--mode', 'yolo',
      '--tools', 'false',
      '--hud', 'true',
    ], { cwd: root, env })
    assert.match(setupOut.stdout, /Saved settings: provider=speech-to-speech model=lfm3-omni:latest agent=llm mode=yolo/)

    const cfgPath = join(cfgDir, 'config.env')
    const cfgRaw = await readFile(cfgPath, 'utf8')
    assert.match(cfgRaw, /QWEN_AUDIO_REALTIME_PROVIDER=speech-to-speech/)
    assert.match(cfgRaw, /PASSIST_S2S_MODEL=lfm3-omni:latest/)
    assert.match(cfgRaw, /PASSIST_PERMISSION_MODE=yolo/)
    assert.match(cfgRaw, /PASSIST_TOOLS=none/)
    assert.match(cfgRaw, /PASSIST_VOICE_HUD=1/)
    assert.equal((await stat(cfgPath)).mode & 0o777, 0o600)

    const doctorOut = await run(join(root, 'bin', 'passist-ctl'), ['doctor', '--json'], { cwd: root, env })
    const doc = JSON.parse(doctorOut.stdout)
    assert.equal(doc.settings.voiceModel, 'lfm3-omni:latest')
    assert.equal(doc.settings.permissionMode, 'yolo')
    assert.equal(Array.isArray(doc.checks), true)

    const modelsOut = await run(join(root, 'bin', 'passist-ctl'), ['models', 'list', '--json'], { cwd: root, env })
    const modJson = JSON.parse(modelsOut.stdout)
    assert.equal(modJson.current.provider, 'speech-to-speech')
    assert.equal(modJson.current.model, 'lfm3-omni:latest')
  } finally {
    await rm(sandbox, { recursive: true, force: true })
  }
})

test('omarchy-ui/sync.sh deploys a valid symlink-free plugin into an isolated plugin directory', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'passist-sync-'))
  try {
    await cp(join(root, 'manifest.json'), join(sandbox, 'manifest.json'))
    const { execFileSync } = await import('node:child_process')
    let hasOmarchy = false
    try { execFileSync('which', ['omarchy'], { stdio: 'ignore' }); hasOmarchy = true } catch {}
    const env = {
      ...process.env,
      PASSIST_PLUGIN_DIR: sandbox,
      PASSIST_SKIP_SHELL_RELOAD: '1',
      PASSIST_SKIP_VALIDATE: hasOmarchy ? '0' : '1',
      XDG_STATE_HOME: join(sandbox, 'state'),
    }
    const { stdout } = await run('bash', [join(root, 'omarchy-ui', 'sync.sh')], { cwd: root, env })
    assert.match(stdout, /Synced Passist UI/)
    const savedRoot = (await readFile(join(sandbox, 'passist-root.txt'), 'utf8')).trim()
    assert.equal(savedRoot, root)
  } finally {
    await rm(sandbox, { recursive: true, force: true })
  }
})
