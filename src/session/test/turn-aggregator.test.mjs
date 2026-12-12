import test from 'node:test'
import assert from 'node:assert/strict'
import { createTurnAggregator } from '../turn-aggregator.mjs'

function clock(start = 1000) {
  let t = start
  return { now: () => t, advance: ms => { t += ms } }
}

test('direct text turn with no delegation completes on voice.state idle', () => {
  const { now } = clock()
  const agg = createTurnAggregator({ model: 'opencode', now })
  const first = agg.beginTextTurn({ sessionId: 's1', text: 'what is 9 times 7' })
  assert.equal(first.status, 'transcribed')
  assert.equal(first.session_id, 's1')
  assert.equal(first.route, 'direct')

  assert.equal(agg.handle({ type: 'turn.started', turnId: 'text_1' }), null)
  const streaming = agg.handle({ type: 'transcript.delta', role: 'assistant', origin: 'model', turnId: 'text_1', content: 'Nine times seven ' })
  assert.equal(streaming.status, 'streaming')
  agg.handle({ type: 'transcript.delta', role: 'assistant', origin: 'model', turnId: 'text_1', content: 'is sixty-three.' })

  const done = agg.handle({ type: 'voice.state', state: 'idle', turnId: 'text_1', origin: 'model' })
  assert.equal(done.status, 'completed')
  assert.equal(done.response, 'Nine times seven is sixty-three.')
  assert.equal(agg.isOpen(), false)
})

test('a voice-originated turn opens on transcript.final, tagged with the host-supplied session', () => {
  const agg = createTurnAggregator({ model: 'opencode' })
  assert.equal(agg.handle({ type: 'turn.started', turnId: 'v1' }), null) // nothing open yet, ignored
  const opened = agg.handle(
    { type: 'transcript.final', role: 'user', content: 'how are you', turnId: 'v1' },
    { sessionId: 'voice-default' },
  )
  assert.equal(opened.status, 'transcribed')
  assert.equal(opened.text, 'how are you')
  assert.equal(opened.session_id, 'voice-default')

  agg.handle({ type: 'transcript.delta', role: 'assistant', origin: 'model', turnId: 'v1', content: 'Doing well.' })
  const done = agg.handle({ type: 'voice.state', state: 'idle', turnId: 'v1', origin: 'model' })
  assert.equal(done.status, 'completed')
})

test('Google Live voice: user transcript delta opens turn, assistant delta/final accumulates, and idle completes', () => {
  const agg = createTurnAggregator({ model: 'opencode' })
  // Google Live sends transcript.delta for user (not transcript.final), often with empty turnId
  const opened = agg.handle(
    { type: 'transcript.delta', role: 'user', content: 'hello assistant', turnId: '' },
    { sessionId: 'voice-default' },
  )
  assert.ok(opened, 'user delta must open or update a turn')
  assert.equal(opened.status, 'transcribed')
  assert.equal(opened.text, 'hello assistant')

  const streaming1 = agg.handle({
    type: 'transcript.delta', role: 'assistant', origin: 'model',
    content: 'Hello there! ', turnId: '', responseId: 'r1',
  })
  assert.ok(streaming1, 'assistant delta must stream')
  assert.equal(streaming1.status, 'streaming')
  assert.equal(streaming1.response, 'Hello there! ')

  const streaming2 = agg.handle({
    type: 'transcript.final', role: 'assistant', origin: 'model',
    content: 'Hello there! How can I help you?', turnId: '', responseId: 'r1',
  })
  assert.ok(streaming2, 'assistant final transcript must accumulate')
  assert.equal(streaming2.status, 'streaming')
  assert.equal(streaming2.response, 'Hello there! How can I help you?')

  const done = agg.handle({ type: 'voice.state', state: 'idle', turnId: '', origin: 'model' })
  assert.ok(done, 'voice idle must complete the turn')
  assert.equal(done.status, 'completed')
  assert.equal(done.text, 'hello assistant')
  assert.equal(done.response, 'Hello there! How can I help you?')
})

test('Google Live voice: multiple user deltas refine spoken text before assistant speaks', () => {
  const agg = createTurnAggregator({ model: 'opencode' })
  const chunk1 = agg.handle(
    { type: 'transcript.delta', role: 'user', content: 'hello', turnId: 'v1' },
    { sessionId: 's1' },
  )
  assert.equal(chunk1.text, 'hello')

  const chunk2 = agg.handle(
    { type: 'transcript.delta', role: 'user', content: 'hello assistant', turnId: 'v1' },
    { sessionId: 's1' },
  )
  assert.equal(chunk2.text, 'hello assistant')

  const final = agg.handle(
    { type: 'transcript.final', role: 'user', content: 'hello assistant what time is it', turnId: 'v1' },
    { sessionId: 's1' },
  )
  assert.equal(final.text, 'hello assistant what time is it')

  agg.handle({ type: 'transcript.delta', role: 'assistant', origin: 'model', turnId: 'v1', content: 'It is noon.' })
  const done = agg.handle({ type: 'voice.state', state: 'idle', turnId: 'v1', origin: 'model' })
  assert.equal(done.status, 'completed')
  assert.equal(done.text, 'hello assistant what time is it')
  assert.equal(done.response, 'It is noon.')
})

test('a delegated turn: ack completes nothing, task.completed supplies the real answer', () => {
  // Fixture mirrors the real captured event order for a background shell task.
  const { now } = clock()
  const agg = createTurnAggregator({ model: 'opencode', now })
  agg.beginTextTurn({ sessionId: 's1', text: 'run a background command' })
  agg.handle({ type: 'turn.started', turnId: 'text_1' })

  const running = agg.handle({
    type: 'task.running',
    task: { id: 'task_16', turnId: 'text_1', activity: [] },
  })
  assert.equal(running.route, 'agent')

  agg.handle({ type: 'transcript.delta', role: 'assistant', origin: 'model', turnId: 'text_1', content: "I've started that task for you." })

  // The ack's own turn goes idle — must NOT finalize, a task is in flight.
  const afterAck = agg.handle({ type: 'voice.state', state: 'idle', turnId: 'text_1', origin: 'model' })
  assert.equal(afterAck, null)
  assert.equal(agg.isOpen(), true)

  const running2 = agg.handle({
    type: 'task.progress',
    task: { id: 'task_16', turnId: 'text_1', activity: [{ id: 'call_1', kind: 'tool', tool: 'shell', status: 'in_progress', label: 'sleep 3; echo hi', detail: 'sleep 3; echo hi' }] },
  })
  assert.equal(running2.status, 'tool_running')
  assert.equal(running2.tool_calls[0].status, 'running')
  assert.equal(running2.tool_calls[0].args.task, 'sleep 3; echo hi')

  now && undefined
  const progressEvents = agg.handle({
    type: 'task.progress',
    task: { id: 'task_16', turnId: 'text_1', activity: [{ id: 'call_1', kind: 'tool', tool: 'shell', status: 'completed', label: 'sleep 3; echo hi', detail: 'sleep 3; echo hi' }] },
  })
  assert.equal(progressEvents.status, 'tool_completed')
  assert.equal(progressEvents.tool_calls[0].status, 'completed')

  // Unrelated progress/announcement narration turns must not disturb state.
  assert.equal(agg.handle({ type: 'response.started', turnId: 'gateway_x', origin: 'progress', taskId: 'task_16' }), null)
  assert.equal(agg.handle({ type: 'transcript.delta', role: 'assistant', origin: 'progress', turnId: 'gateway_x', content: 'still running' }), null)
  assert.equal(agg.handle({ type: 'voice.state', state: 'idle', turnId: 'gateway_x', origin: 'progress' }), null)

  const done = agg.handle({
    type: 'task.completed',
    task: { id: 'task_16', message: 'The command output is "hi".', result: 'The command output is "hi".' },
  })
  assert.equal(done.status, 'completed')
  assert.equal(done.response, 'The command output is "hi".')
  assert.equal(agg.isOpen(), false)
})

test('task.failed surfaces the error and ends the turn', () => {
  const agg = createTurnAggregator({ model: 'opencode' })
  agg.beginTextTurn({ sessionId: 's1', text: 'break something' })
  agg.handle({ type: 'turn.started', turnId: 'text_1' })
  agg.handle({ type: 'task.running', task: { id: 'task_9', turnId: 'text_1', activity: [] } })
  const failed = agg.handle({ type: 'task.failed', task: { id: 'task_9', error: 'command not found' } })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error, 'command not found')
})

test('tool call duration is measured from first "running" to completion', () => {
  const { now, advance } = clock(1000)
  const agg = createTurnAggregator({ model: 'opencode', now })
  agg.beginTextTurn({ sessionId: 's1', text: 'x' })
  agg.handle({ type: 'turn.started', turnId: 'text_1' })
  agg.handle({ type: 'task.running', task: { id: 't1', turnId: 'text_1', activity: [{ id: 'c1', kind: 'tool', tool: 'shell', status: 'in_progress', label: 'x' }] } })
  advance(2500)
  const result = agg.handle({ type: 'task.progress', task: { id: 't1', turnId: 'text_1', activity: [{ id: 'c1', kind: 'tool', tool: 'shell', status: 'completed', label: 'x' }] } })
  assert.equal(result.tool_calls[0].duration_ms, 2500)
})

test('events for a different turn or task are ignored once a turn is open', () => {
  const agg = createTurnAggregator({ model: 'opencode' })
  agg.beginTextTurn({ sessionId: 's1', text: 'x' })
  agg.handle({ type: 'turn.started', turnId: 'text_1' })
  assert.equal(agg.handle({ type: 'transcript.delta', role: 'assistant', origin: 'model', turnId: 'other_turn', content: 'nope' }), null)
  assert.equal(agg.handle({ type: 'voice.state', state: 'idle', turnId: 'other_turn', origin: 'model' }), null)
  assert.equal(agg.isOpen(), true)
})

test('a bare error fails the turn before delegation, but not after', () => {
  const agg = createTurnAggregator({ model: 'opencode' })
  agg.beginTextTurn({ sessionId: 's1', text: 'x' })
  agg.handle({ type: 'turn.started', turnId: 'text_1' })
  const failed = agg.handle({ type: 'error', message: 'socket closed' })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error, 'socket closed')

  const agg2 = createTurnAggregator({ model: 'opencode' })
  agg2.beginTextTurn({ sessionId: 's1', text: 'x' })
  agg2.handle({ type: 'turn.started', turnId: 'text_1' })
  agg2.handle({ type: 'task.running', task: { id: 't1', turnId: 'text_1', activity: [] } })
  assert.equal(agg2.handle({ type: 'error', message: 'transient' }), null)
  assert.equal(agg2.isOpen(), true)
})

test('nothing is open before the first turn begins', () => {
  const agg = createTurnAggregator()
  assert.equal(agg.isOpen(), false)
  assert.equal(agg.snapshot(), null)
  assert.equal(agg.handle({ type: 'transcript.delta', role: 'assistant', origin: 'model', turnId: 'x', content: 'y' }), null)
})

test('a delegated turn keeps resolving after the user speaks again', () => {
  const agg = createTurnAggregator({ model: 'opencode' })
  const first = agg.beginTextTurn({ sessionId: 's1', text: 'run the long job' })
  agg.handle({ type: 'turn.started', turnId: 't1' })
  agg.handle({ type: 'task.running', task: { id: 'task_1', turnId: 't1', activity: [] } })

  // User speaks again while task_1 is still running.
  const second = agg.handle({ type: 'transcript.final', role: 'user', content: 'and what time is it', turnId: 't2' }, { sessionId: 's1' })
  assert.notEqual(second.id, first.id)

  const done = agg.handle({ type: 'task.completed', task: { id: 'task_1', message: 'job finished' } })
  assert.equal(done.id, first.id, 'the parked turn is resolved under its own id')
  assert.equal(done.status, 'completed')
  assert.equal(done.response, 'job finished')
  assert.equal(done.text, 'run the long job')

  // The newer turn is untouched and still open.
  assert.equal(agg.isOpen(), true)
  assert.equal(agg.snapshot().id, second.id)
})

test('a task failure resolves a parked turn too', () => {
  const agg = createTurnAggregator({ model: 'opencode' })
  agg.beginTextTurn({ sessionId: 's1', text: 'x' })
  agg.handle({ type: 'turn.started', turnId: 't1' })
  agg.handle({ type: 'task.running', task: { id: 'task_1', turnId: 't1', activity: [] } })
  agg.handle({ type: 'transcript.final', role: 'user', content: 'y', turnId: 't2' }, { sessionId: 's1' })
  const failed = agg.handle({ type: 'task.failed', task: { id: 'task_1', error: 'boom' } })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error, 'boom')
  assert.equal(agg.handle({ type: 'task.completed', task: { id: 'task_1', message: 'late' } }), null, 'resolved turns are forgotten')
})

test('a direct (non-delegated) turn is replaced, not parked, by a new one', () => {
  const agg = createTurnAggregator({ model: 'opencode' })
  agg.beginTextTurn({ sessionId: 's1', text: 'first' })
  agg.handle({ type: 'turn.started', turnId: 't1' })
  agg.handle({ type: 'transcript.final', role: 'user', content: 'second', turnId: 't2' }, { sessionId: 's1' })
  assert.equal(agg.handle({ type: 'voice.state', state: 'idle', turnId: 't1', origin: 'model' }), null)
})

test('abandon closes the open turn and reports the delegated task to cancel', () => {
  const agg = createTurnAggregator({ model: 'opencode' })
  agg.beginTextTurn({ sessionId: 's1', text: 'x' })
  agg.handle({ type: 'turn.started', turnId: 't1' })
  agg.handle({ type: 'task.running', task: { id: 'task_7', turnId: 't1', activity: [] } })
  assert.deepEqual(agg.abandon(), { taskId: 'task_7' })
  assert.equal(agg.isOpen(), false)
  assert.equal(agg.handle({ type: 'task.completed', task: { id: 'task_7', message: 'too late' } }), null)
})

test('abandon with nothing open is a no-op', () => {
  const agg = createTurnAggregator()
  assert.deepEqual(agg.abandon(), { taskId: null })
  agg.beginTextTurn({ sessionId: 's1', text: 'x' })
  agg.handle({ type: 'turn.started', turnId: 't1' })
  agg.handle({ type: 'voice.state', state: 'idle', turnId: 't1', origin: 'model' })
  assert.deepEqual(agg.abandon(), { taskId: null }, 'a finished turn has nothing left to cancel')
})

test('the gateway echo of a cancelled typed turn does not reopen it as a voice turn', () => {
  const agg = createTurnAggregator({ model: 'opencode' })
  agg.beginTextTurn({ sessionId: 's1', text: 'never mind' })
  agg.abandon() // cancelled before the gateway echoed the text
  assert.equal(agg.handle({ type: 'transcript.final', role: 'user', content: 'never mind', turnId: 't1' }, { sessionId: 's1' }), null)
  // ...but a genuinely new utterance still opens a turn.
  const next = agg.handle({ type: 'transcript.final', role: 'user', content: 'hello', turnId: 't2' }, { sessionId: 's1' })
  assert.equal(next.text, 'hello')
})

test('regression: the gateway echoing a typed message after turn.started does not open a second turn', () => {
  // Captured from a live run: turn.started binds the turn id, then transcript.final echoes the text.
  const agg = createTurnAggregator({ model: 'opencode' })
  const first = agg.beginTextTurn({ sessionId: 's1', text: 'what is 9 times 7' })
  assert.equal(agg.handle({ type: 'turn.started', turnId: 't1' }), null)
  assert.equal(agg.handle({ type: 'transcript.final', role: 'user', content: 'what is 9 times 7', turnId: 't1' }, { sessionId: 's1' }), null)
  assert.equal(agg.snapshot().id, first.id, 'still the same turn')
  const streaming = agg.handle({ type: 'transcript.delta', role: 'assistant', origin: 'model', turnId: 't1', content: 'Sixty-three.' })
  assert.equal(streaming.id, first.id)
})

test('regression: a cancelled typed turn stays closed even if its echo arrives after turn.started', () => {
  const agg = createTurnAggregator({ model: 'opencode' })
  agg.beginTextTurn({ sessionId: 's1', text: 'never mind' })
  agg.handle({ type: 'turn.started', turnId: 't1' })
  agg.abandon()
  assert.equal(agg.handle({ type: 'transcript.final', role: 'user', content: 'never mind', turnId: 't1' }, { sessionId: 's1' }), null)
  assert.equal(agg.isOpen(), false)
})

test('a spoken turn whose text matches an earlier cancelled one is still accepted once the echo is consumed', () => {
  const agg = createTurnAggregator({ model: 'opencode' })
  agg.beginTextTurn({ sessionId: 's1', text: 'again' })
  agg.abandon()
  assert.equal(agg.handle({ type: 'transcript.final', role: 'user', content: 'again', turnId: 't1' }, { sessionId: 's1' }), null)
  const spoken = agg.handle({ type: 'transcript.final', role: 'user', content: 'again', turnId: 't2' }, { sessionId: 's1' })
  assert.equal(spoken.status, 'transcribed')
})

test('repeated delta chunks are kept, the final replaces them, and responses are spaced', () => {
  const agg = createTurnAggregator()
  agg.beginTextTurn({ sessionId: 's1', text: 'count' })
  const say = (type, content, responseId) => agg.handle({ type, role: 'assistant', origin: 'model', turnId: '', content, responseId })
  say('transcript.delta', 'ha ', 'r1')
  assert.equal(say('transcript.delta', 'ha ', 'r1').response, 'ha ha ')
  assert.equal(say('transcript.final', 'ha ha ha', 'r1').response, 'ha ha ha')
  assert.equal(say('transcript.final', 'Done.', 'r2').response, 'ha ha ha Done.')
})
