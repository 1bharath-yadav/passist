import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import vm from 'node:vm'
import { DEFAULT_CATALOGS, readIntelligenceSettings } from '../../src/agent/gateway-settings.mjs'
import { createUiAdapter } from '../../src/frontend/ui-adapter.mjs'

const run = promisify(execFile)
const root = join(import.meta.dirname, '..', '..')
const uiDir = join(root, 'omarchy-ui')

async function loadQmlLibrary(relPath, exportNames) {
  const raw = (await readFile(join(uiDir, relPath), 'utf8')).replace(/^\s*\.pragma\s+library\s*/m, '')
  const ctx = vm.createContext({ Object, String, Array, Math, Number, Date, JSON })
  vm.runInContext(`${raw}\nthis.__exports = { ${exportNames.join(', ')} };`, ctx)
  return ctx.__exports
}

test('ui-adapter voice snapshots and session/history responses match VoiceTurns.js contracts', async () => {
  const VoiceTurns = await loadQmlLibrary('components/VoiceTurns.js', [
    'parseEvent',
    'eventKey',
    'advance',
    'finish',
    'turnSignature',
  ])
  const dir = await mkdtemp(join(tmpdir(), 'passist-ui-contract-'))
  const lines = []
  const adapter = createUiAdapter({
    emit: line => lines.push(line),
    sendText: async () => true,
    interrupt: () => {},
    cancelTask: async () => {},
    model: 'opencode',
    stateDir: join(dir, 'sessions'),
    settings: { configPath: join(dir, 'config.env'), catalogs: DEFAULT_CATALOGS, intelligence: true },
  })

  try {
    await adapter.command({ cmd: 'send_prompt', id: 'p1', text: 'check repo', session_id: 's1' })
    await adapter.idle()
    await adapter.onGatewayEvent({ type: 'turn.started', turnId: 'gt-1' })
    await adapter.onGatewayEvent({
      type: 'task.running',
      task: { id: 't1', turnId: 'gt-1', activity: [{ id: 'a1', kind: 'tool', tool: 'shell', detail: 'git status', status: 'in_progress' }] },
    })
    await adapter.onGatewayEvent({ type: 'task.completed', task: { id: 't1', message: 'Clean tree.' } })
    await adapter.idle()

    let state = { sessionId: 's1', activeEventId: '', pending: null, pendingText: '' }
    let turns = []
    let lastKey = ''
    for (const line of lines.filter(l => l.kind === 'voice')) {
      const event = VoiceTurns.parseEvent(JSON.stringify(line.event))
      assert.ok(event)
      const key = VoiceTurns.eventKey(event)
      assert.notEqual(key, lastKey)
      lastKey = key
      if (event.status === 'completed' || event.status === 'failed') {
        const out = VoiceTurns.finish(state, event, turns, true)
        assert.ok(out)
        state = { sessionId: 's1', activeEventId: out.patch.activeVoiceEventId, pending: out.patch.pendingTurn, pendingText: out.patch.voicePendingText }
        if (out.turns) turns = out.turns
      } else {
        const step = VoiceTurns.advance(state, event)
        assert.ok(step)
        state = {
          sessionId: 's1',
          activeEventId: step.patch.activeVoiceEventId ?? state.activeEventId,
          pending: step.patch.pendingTurn ?? state.pending,
          pendingText: step.patch.voicePendingText ?? state.pendingText,
        }
        if (event.status === 'tool_running') {
          assert.equal(state.pending.tool_calls[0].args.task, 'git status')
        }
      }
    }

    assert.equal(turns.length, 1)
    assert.equal(turns[0].assistant, 'Clean tree.')

    await adapter.command({ cmd: 'sessions', id: 'sess1', limit: 10 })
    await adapter.command({ cmd: 'history', id: 'hist1', session_id: 's1', limit: 10 })
    await adapter.idle()

    const sessRes = lines.find(l => l.kind === 'result' && l.id === 'sess1').result
    const histRes = lines.find(l => l.kind === 'result' && l.id === 'hist1').result
    assert.equal(sessRes.items.length, 1)
    assert.equal(sessRes.items[0].message_count, 1)
    assert.equal(histRes.session_id, 's1')
    assert.equal(histRes.items.length, 1)
    assert.equal(typeof VoiceTurns.turnSignature(histRes.items), 'string')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('ui-adapter creates missing config.env on set_settings/apply_and_restart and feeds SlashModel canonical catalogs', async () => {
  const SlashModel = await loadQmlLibrary('components/SlashModel.js', ['querySlash', 'buildOptionPatch'])
  const dir = await mkdtemp(join(tmpdir(), 'passist-ui-settings-'))
  const configPath = join(dir, 'nested', 'config.env')
  const lines = []
  let restarted = 0
  const adapter = createUiAdapter({
    emit: line => lines.push(line),
    sendText: async () => true,
    interrupt: () => {},
    cancelTask: async () => {},
    stateDir: join(dir, 'sessions'),
    settings: { configPath, catalogs: DEFAULT_CATALOGS, intelligence: true },
    getOllamaModels: () => ['qwen3:8b'],
    onRestartGateway: async () => { restarted += 1; return { restarted: true } },
  })

  try {
    await adapter.command({ cmd: 'get_settings', id: 'g1', extended: true })
    await adapter.idle()
    const settings = lines.find(l => l.kind === 'result' && l.id === 'g1').result

    const modelStage = SlashModel.querySlash('/model qwe', 'model', settings, { ollama: { models: ['qwen3:8b'] } })
    assert.equal(modelStage.stage, 2)
    assert.equal(modelStage.items[0].id, 'qwen3:8b')

    const geminiStage = SlashModel.querySlash('/model 3.8', 'model', settings, {})
    assert.equal(geminiStage.items[0].id, 'gemini-3.8-live')

    const modePatch = JSON.parse(JSON.stringify(SlashModel.buildOptionPatch('mode', { id: 'yolo' })))
    await adapter.command({ cmd: 'apply_and_restart', id: 'a1', changes: modePatch.changes })
    await adapter.command({ cmd: 'set_settings', id: 's1', voiceHud: true })
    await adapter.idle()

    assert.equal(restarted, 1)
    assert.equal((await stat(configPath)).mode & 0o777, 0o600)
    const persisted = await readIntelligenceSettings({ configPath, catalogs: DEFAULT_CATALOGS })
    assert.equal(persisted.permissionMode, 'yolo')
    assert.equal(persisted.voiceHud, true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('omarchy-ui/sync.sh installs BarWidget import targets at ui/ and ui/components/', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'passist-ui-deploy-'))
  try {
    await cp(join(root, 'manifest.json'), join(sandbox, 'manifest.json'))
    let hasOmarchy = false
    try { await run('which', ['omarchy']); hasOmarchy = true } catch {}
    await run('bash', [join(uiDir, 'sync.sh')], {
      cwd: root,
      env: {
        ...process.env,
        PASSIST_PLUGIN_DIR: sandbox,
        PASSIST_SKIP_SHELL_RELOAD: '1',
        PASSIST_SKIP_VALIDATE: hasOmarchy ? '0' : '1',
        XDG_STATE_HOME: join(sandbox, 'state'),
      },
    })
    await stat(join(sandbox, 'BarWidget.qml'))
    await stat(join(sandbox, 'ui', 'AssistantPanel.qml'))
    await stat(join(sandbox, 'ui', 'components', 'VoiceHud.qml'))
    await stat(join(sandbox, 'ui', 'components', 'SlashModel.js'))
  } finally {
    await rm(sandbox, { recursive: true, force: true })
  }
})
