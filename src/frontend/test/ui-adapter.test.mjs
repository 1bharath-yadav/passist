import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createUiAdapter } from '../ui-adapter.mjs'
import { runDirectOllamaTurn } from '../ollama-fallback.mjs'
import { appendTurn, isValidSessionId } from '../../session/index.mjs'

const catalogs = {
  agents: [{ id: 'opencode', label: 'OpenCode' }, { id: 'claude', label: 'Claude Code' }],
  providers: [{ id: 'google-live', label: 'Google Live' }],
  defaultProvider: 'google-live',
}

async function setup({ sendOk = true, initialSessionId, now } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'passist-adapter-'))
  const configPath = join(dir, 'config.env')
  await writeFile(configPath, 'AGENT_PROTOCOL=opencode\nQWEN_AUDIO_REALTIME_PROVIDER=google-live\n', { mode: 0o600 })
  const lines = [], sent = [], interrupts = [], cancelled = [], changes = []
  const adapter = createUiAdapter({
    emit: l => lines.push(l),
    sendText: async text => { sent.push(text); return sendOk },
    interrupt: () => interrupts.push(true),
    cancelTask: async id => { cancelled.push(id) },
    model: 'opencode', stateDir: join(dir, 'sessions'), initialSessionId, now,
    onSessionChange: id => changes.push(id),
    settings: { configPath, catalogs },
  })
  const voice = () => lines.filter(l => l.kind === 'voice').map(l => l.event)
  const result = id => lines.find(l => l.kind === 'result' && l.id === id)
  const call = async cmd => { await adapter.command(cmd); await adapter.idle(); return result(cmd.id) }
  const feed = async (...events) => { for (const e of events) adapter.onGatewayEvent(e); await adapter.idle() }
  return { adapter, lines, sent, interrupts, cancelled, changes, voice, result, call, feed, dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

test('a typed prompt shows instantly, streams, completes, and is saved before the UI hears it finished', async () => {
  const t = await setup()
  try {
    const sendResult = await t.call({ cmd: 'send_prompt', id: 'c1', text: 'what is 9 times 7', session_id: 's1' })
    assert.deepEqual(sendResult.result, { ok: true })
    assert.deepEqual(t.sent, ['what is 9 times 7'])
    assert.equal(t.voice()[0].status, 'transcribed')
    assert.equal(t.voice()[0].session_id, 's1')

    await t.feed(
      { type: 'turn.started', turnId: 'g1' },
      { type: 'transcript.final', role: 'user', content: 'what is 9 times 7', turnId: 'g1' },
      { type: 'transcript.delta', role: 'assistant', origin: 'model', turnId: 'g1', content: 'Sixty-three.' },
    )
    assert.equal(t.voice().at(-1).status, 'streaming')
    assert.equal(t.voice().filter(e => e.status === 'transcribed').length, 1, 'the echoed message must not open a second bubble')
    assert.equal(new Set(t.voice().map(e => e.id)).size, 1, 'every event belongs to one turn')

    // History has no turn yet; once the completion is emitted it already does.
    assert.deepEqual((await t.call({ cmd: 'history', id: 'h0', session_id: 's1' })).result.items, [])
    await t.feed({ type: 'voice.state', state: 'idle', turnId: 'g1', origin: 'model' })
    assert.equal(t.voice().at(-1).status, 'completed')

    const history = (await t.call({ cmd: 'history', id: 'h1', session_id: 's1' })).result
    assert.equal(history.items.length, 1)
    assert.equal(history.items[0].user, 'what is 9 times 7')
    assert.equal(history.items[0].assistant, 'Sixty-three.')
    assert.equal(history.items[0].model, 'opencode')

    const sessions = (await t.call({ cmd: 'sessions', id: 's', limit: 10 })).result
    assert.equal(sessions.items[0].session_id, 's1')
    assert.equal(sessions.items[0].title, 'what is 9 times 7')
  } finally { await t.cleanup() }
})

test('a spoken turn is saved under the active session, which set_session changes', async () => {
  const t = await setup({ initialSessionId: 'voice-default' })
  try {
    await t.feed(
      { type: 'transcript.final', role: 'user', content: 'hello there', turnId: 'v1' },
      { type: 'transcript.delta', role: 'assistant', origin: 'model', turnId: 'v1', content: 'Hi!' },
      { type: 'voice.state', state: 'idle', turnId: 'v1', origin: 'model' },
    )
    assert.equal(t.voice()[0].session_id, 'voice-default')
    assert.equal((await t.call({ cmd: 'history', id: 'a', session_id: 'voice-default' })).result.items.length, 1)

    assert.deepEqual((await t.call({ cmd: 'set_session', id: 'ss', session_id: 'passist-abc-1' })).result, { session_id: 'passist-abc-1' })
    await t.feed(
      { type: 'transcript.final', role: 'user', content: 'second', turnId: 'v2' },
      { type: 'transcript.delta', role: 'assistant', origin: 'model', turnId: 'v2', content: 'Ok.' },
      { type: 'voice.state', state: 'idle', turnId: 'v2', origin: 'model' },
    )
    assert.equal((await t.call({ cmd: 'history', id: 'b', session_id: 'passist-abc-1' })).result.items[0].user, 'second')
    assert.equal((await t.call({ cmd: 'history', id: 'c', session_id: 'voice-default' })).result.items.length, 1)
  } finally { await t.cleanup() }
})

test('Google Live voice stream with user delta and assistant final is persisted and emitted to UI', async () => {
  const t = await setup({ initialSessionId: 'voice-default' })
  try {
    await t.feed(
      { type: 'transcript.delta', role: 'user', content: 'what is the capital of France', turnId: '' },
      { type: 'transcript.delta', role: 'assistant', origin: 'model', content: 'The capital of France ', turnId: '' },
      { type: 'transcript.final', role: 'assistant', origin: 'model', content: 'The capital of France is Paris.', turnId: '' },
      { type: 'voice.state', state: 'idle', turnId: '', origin: 'model' },
    )
    const voiceEvents = t.voice()
    assert.equal(voiceEvents[0].status, 'transcribed')
    assert.equal(voiceEvents[0].text, 'what is the capital of France')
    assert.equal(voiceEvents.at(-1).status, 'completed')
    assert.equal(voiceEvents.at(-1).response, 'The capital of France is Paris.')

    const history = (await t.call({ cmd: 'history', id: 'h_fr', session_id: 'voice-default' })).result
    assert.equal(history.items.length, 1)
    assert.equal(history.items[0].user, 'what is the capital of France')
    assert.equal(history.items[0].assistant, 'The capital of France is Paris.')
  } finally { await t.cleanup() }
})

test('set_session rejects an unsafe id', async () => {
  const t = await setup()
  try {
    const r = await t.call({ cmd: 'set_session', id: 'x', session_id: '../../etc' })
    assert.match(r.error, /invalid session id/)
  } finally { await t.cleanup() }
})

test('a second prompt while one is open is refused', async () => {
  const t = await setup()
  try {
    await t.call({ cmd: 'send_prompt', id: 'a', text: 'one', session_id: 's1' })
    const r = await t.call({ cmd: 'send_prompt', id: 'b', text: 'two', session_id: 's1' })
    assert.match(r.error, /still answering/)
    assert.deepEqual(t.sent, ['one'])
  } finally { await t.cleanup() }
})

test('an empty prompt is refused without opening a turn', async () => {
  const t = await setup()
  try {
    assert.match((await t.call({ cmd: 'send_prompt', id: 'a', text: '   ', session_id: 's1' })).error, /empty/)
    assert.equal(t.voice().length, 0)
  } finally { await t.cleanup() }
})

test('if the text cannot be sent, the turn is closed and the UI gets an error', async () => {
  const t = await setup({ sendOk: false })
  try {
    const r = await t.call({ cmd: 'send_prompt', id: 'a', text: 'hi', session_id: 's1' })
    assert.match(r.error, /Not connected/)
    // the turn was abandoned, so the next prompt is accepted
    t.sent.length = 0
    const again = await t.call({ cmd: 'send_prompt', id: 'b', text: 'hi again', session_id: 's1' })
    assert.match(again.error, /Not connected/)
    assert.deepEqual(t.sent, ['hi again'])
  } finally { await t.cleanup() }
})

test('cancel interrupts, cancels the delegated task, and silences the rest of that turn', async () => {
  const t = await setup()
  try {
    await t.call({ cmd: 'send_prompt', id: 'a', text: 'run something long', session_id: 's1' })
    await t.feed(
      { type: 'turn.started', turnId: 'g1' },
      { type: 'task.running', task: { id: 'task_5', turnId: 'g1', activity: [] } },
    )
    const before = t.voice().length
    const r = await t.call({ cmd: 'cancel', id: 'x' })
    assert.deepEqual(r.result, { ok: true, task_id: 'task_5' })
    assert.equal(t.interrupts.length, 1)
    assert.deepEqual(t.cancelled, ['task_5'])

    await t.feed({ type: 'task.completed', task: { id: 'task_5', message: 'late result' } })
    assert.equal(t.voice().length, before, 'nothing more is emitted for the cancelled turn')
    assert.deepEqual((await t.call({ cmd: 'history', id: 'h', session_id: 's1' })).result.items, [], 'and it is not saved')
  } finally { await t.cleanup() }
})

test('a failed turn reaches the UI with its error and is not saved', async () => {
  const t = await setup()
  try {
    await t.call({ cmd: 'send_prompt', id: 'a', text: 'break it', session_id: 's1' })
    await t.feed(
      { type: 'turn.started', turnId: 'g1' },
      { type: 'task.running', task: { id: 'task_1', turnId: 'g1', activity: [] } },
      { type: 'task.failed', task: { id: 'task_1', error: 'command not found' } },
    )
    assert.equal(t.voice().at(-1).status, 'failed')
    assert.equal(t.voice().at(-1).error, 'command not found')
    assert.deepEqual((await t.call({ cmd: 'history', id: 'h', session_id: 's1' })).result.items, [])
  } finally { await t.cleanup() }
})

test('a delegated turn that finishes after the user spoke again is still saved', async () => {
  const t = await setup()
  try {
    await t.call({ cmd: 'send_prompt', id: 'a', text: 'long job', session_id: 's1' })
    await t.feed(
      { type: 'turn.started', turnId: 'g1' },
      { type: 'task.running', task: { id: 'task_1', turnId: 'g1', activity: [] } },
      { type: 'transcript.final', role: 'user', content: 'what time is it', turnId: 'g2' },
      { type: 'task.completed', task: { id: 'task_1', message: 'job done' } },
    )
    const items = (await t.call({ cmd: 'history', id: 'h', session_id: 's1' })).result.items
    assert.deepEqual(items.map(i => [i.user, i.assistant]), [['long job', 'job done']])
  } finally { await t.cleanup() }
})

test('settings: read, change, and report that a restart is needed', async () => {
  const t = await setup()
  try {
    const first = (await t.call({ cmd: 'get_settings', id: 'g' })).result
    assert.equal(first.agent, 'opencode')
    assert.deepEqual(first.agents.map(a => a.id), ['opencode', 'claude', 'none'])

    const changed = (await t.call({ cmd: 'set_settings', id: 's', agent: 'claude' })).result
    assert.equal(changed.agent, 'claude')
    assert.equal(changed.restart_required, true)

    const same = (await t.call({ cmd: 'set_settings', id: 's2', agent: 'claude' })).result
    assert.equal(same.restart_required, false)

    assert.match((await t.call({ cmd: 'set_settings', id: 's3', agent: 'nope' })).error, /unknown agent/)
  } finally { await t.cleanup() }
})

test('commands that are not the adapter\'s are left for the bridge', async () => {
  const t = await setup()
  try {
    assert.equal(await t.adapter.command({ cmd: 'mute' }), false)
    assert.equal(await t.adapter.command(null), false)
  } finally { await t.cleanup() }
})

const MIN = 60_000
const seed = (t, sessionId) => appendTurn({
  sessionId, stateDir: join(t.dir, 'sessions'),
  turn: { user: 'show me the double slit', assistant: 'done', timestamp: '2026-01-01T00:00:00.000Z' },
})

test('open_session resumes a session used within the idle window', async () => {
  const t = await setup({ initialSessionId: 'old', now: () => Date.parse('2026-01-01T00:05:00.000Z') })
  try {
    await seed(t, 'old')
    const out = await t.call({ cmd: 'open_session', id: 'o1', max_idle_ms: 10 * MIN })
    assert.deepEqual(out.result, { session_id: 'old', fresh: false })
    assert.deepEqual(t.changes, [])
    assert.equal(t.adapter.activeSessionId(), 'old')
  } finally { await t.cleanup() }
})

test('open_session starts a clean session once the idle window has passed', async () => {
  const t = await setup({ initialSessionId: 'old', now: () => Date.parse('2026-01-01T00:30:00.000Z') })
  try {
    await seed(t, 'old')
    const out = await t.call({ cmd: 'open_session', id: 'o2', max_idle_ms: 10 * MIN })
    assert.equal(out.result.fresh, true)
    assert.notEqual(out.result.session_id, 'old')
    assert.ok(isValidSessionId(out.result.session_id))
    assert.deepEqual(t.changes, [out.result.session_id], 'the voice connection is told to follow')
    assert.equal(t.adapter.activeSessionId(), out.result.session_id)
  } finally { await t.cleanup() }
})

test('open_session keeps a session that has no turns, however long ago it was made', async () => {
  const t = await setup({ initialSessionId: 'blank', now: () => Date.parse('2030-01-01T00:00:00.000Z') })
  try {
    const out = await t.call({ cmd: 'open_session', id: 'o3', max_idle_ms: 1 })
    assert.deepEqual(out.result, { session_id: 'blank', fresh: false })
  } finally { await t.cleanup() }
})

test('open_session adopts the panel session first, and only changed sessions notify', async () => {
  const t = await setup({ initialSessionId: 'a' })
  try {
    await t.call({ cmd: 'set_session', id: 's1', session_id: 'a' })
    assert.deepEqual(t.changes, [], 'same session: nothing to reconnect')
    await t.call({ cmd: 'set_session', id: 's2', session_id: 'b' })
    assert.deepEqual(t.changes, ['b'])
    const out = await t.call({ cmd: 'open_session', id: 'o4', session_id: 'c', max_idle_ms: 10 * MIN })
    assert.equal(out.result.session_id, 'c')
    assert.deepEqual(t.changes, ['b', 'c'])
  } finally { await t.cleanup() }
})

test('setModel updates model attribution on subsequent turns', async () => {
  const t = await setup()
  try {
    t.adapter.setModel('lfm3-omni:latest')
    await t.call({ cmd: 'send_prompt', id: 'm1', text: 'hi', session_id: 's1' })
    assert.equal(t.voice().at(-1).model, 'lfm3-omni:latest')
  } finally { await t.cleanup() }
})

test('runDirectOllamaTurn aborts on signal and emits no stale events', async () => {
  const ac = new AbortController()
  const events = []
  let abortedDuringFetch = false
  const pending = runDirectOllamaTurn({
    text: 'old prompt',
    signal: ac.signal,
    onEvent: ev => events.push(ev),
    fetchImpl: async (_url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        abortedDuringFetch = true
        reject(new DOMException('Aborted', 'AbortError'))
      }, { once: true })
    }),
  })
  ac.abort()
  await assert.rejects(pending, /Aborted/)
  assert.equal(abortedDuringFetch, true)
  assert.deepEqual(events, [])
})
