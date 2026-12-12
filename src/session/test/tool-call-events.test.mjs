import test from 'node:test'
import assert from 'node:assert/strict'
import { createTurnAggregator } from '../turn-aggregator.mjs'

const open = () => {
  const agg = createTurnAggregator({ model: 'm', now: () => 1000 })
  agg.beginTextTurn({ sessionId: 's', text: 'list my files' })
  agg.handle({ type: 'turn.started', turnId: 't1' })
  return agg
}

test('a voice-model tool call shows up live, then settles, without waiting for the answer', () => {
  const agg = open()
  const running = agg.handle({ type: 'tool.call', turnId: 't1', callId: 'c1', name: 'shell', status: 'received', arguments: { command: 'ls' } })
  assert.equal(running.status, 'tool_running')
  assert.deepEqual(running.tool_call, { id: 'c1', name: 'shell', status: 'running', args: { task: '{"command":"ls"}' }, duration_ms: 0 })

  const done = agg.handle({ type: 'tool.call', turnId: 't1', callId: 'c1', name: 'shell', status: 'completed', arguments: { command: 'ls' } })
  assert.equal(done.status, 'tool_completed')
  assert.equal(done.tool_calls.length, 1)
  assert.equal(done.tool_calls[0].status, 'completed')
})

test('a failed tool call is reported as failed; long arguments are truncated', () => {
  const agg = open()
  const snap = agg.handle({ type: 'tool.call', turnId: 't1', callId: 'c2', name: 'write_file', status: 'failed', arguments: { content: 'x'.repeat(500) } })
  assert.equal(snap.tool_call.status, 'failed')
  assert.ok(snap.tool_call.args.task.length <= 160)
})

test('text after a tool call still streams to the panel', () => {
  const agg = open()
  agg.handle({ type: 'tool.call', turnId: 't1', callId: 'c1', name: 'shell', status: 'completed', arguments: {} })
  const snap = agg.handle({ type: 'transcript.delta', role: 'assistant', origin: 'model', turnId: 't1', content: 'Done.' })
  assert.equal(snap.status, 'streaming')
  assert.equal(snap.tool_calls.length, 1, 'tool calls survive into the streamed snapshot')
})

test('tool calls for another turn or with no open turn are ignored', () => {
  const agg = open()
  assert.equal(agg.handle({ type: 'tool.call', turnId: 'other', callId: 'c9', name: 'shell', status: 'received' }), null)
  const idle = createTurnAggregator()
  assert.equal(idle.handle({ type: 'tool.call', callId: 'c1', name: 'shell', status: 'received' }), null)
})
