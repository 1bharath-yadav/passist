import test from 'node:test'
import assert from 'node:assert/strict'
import { deepEqual as sameShape } from 'node:assert' // values come from a vm realm: compare shape, not prototype
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'

// VoiceTurns.js is a QML `.pragma library`: plain JS once the pragma line is removed.
const source = readFileSync(join(import.meta.dirname, '../../../omarchy-ui/components/VoiceTurns.js'), 'utf8')
const lib = {}
vm.runInNewContext(`${source.replace('.pragma library', '')}
this.api = { mergeToolCall, turnSignature, parseEvent, eventKey, advance, finish }`, lib)
const { mergeToolCall, turnSignature, parseEvent, eventKey, advance, finish } = lib.api

const base = { id: 'e1', session_id: 's1', text: 'list files' }
const state = (over = {}) => ({ sessionId: 's1', activeEventId: '', pending: null, pendingText: '', ...over })

test('mergeToolCall replaces by id and never mutates its input', () => {
  const calls = [{ id: 'a', status: 'running' }]
  const merged = mergeToolCall(calls, { id: 'a', status: 'completed' })
  assert.equal(merged[0].status, 'completed')
  assert.equal(calls[0].status, 'running')
  assert.equal(mergeToolCall(calls, { id: 'b' }).length, 2)
})

test('parseEvent rejects events missing id, session or status', () => {
  assert.equal(parseEvent('{bad'), null)
  assert.equal(parseEvent(JSON.stringify({ id: 'x', status: 'streaming' })), null)
  assert.equal(parseEvent(JSON.stringify({ ...base, status: 'streaming' })).id, 'e1')
})

test('transcribed opens a pending turn for the open session only', () => {
  const out = advance(state(), { ...base, status: 'transcribed' })
  sameShape(out.patch.pendingTurn, { user: 'list files', assistant: '', tool_calls: [] })
  assert.equal(out.scroll, true)
  assert.equal(advance(state({ sessionId: 'other' }), { ...base, status: 'transcribed' }), null)
})

test('each tool event yields a NEW pendingTurn object so QML sees the change', () => {
  const open = advance(state(), { ...base, status: 'transcribed' }).patch
  const s1 = state({ activeEventId: 'e1', pending: open.pendingTurn })
  const running = advance(s1, { ...base, status: 'tool_running', tool_call: { id: 'c1', name: 'shell', status: 'running' } })
  assert.notEqual(running.patch.pendingTurn, s1.pending)
  assert.equal(running.patch.pendingTurn.tool_calls.length, 1)
  assert.equal(running.patch.busy, true)
  sameShape(s1.pending.tool_calls, [])

  const s2 = state({ activeEventId: 'e1', pending: running.patch.pendingTurn })
  const done = advance(s2, { ...base, status: 'tool_completed', tool_call: { id: 'c1', name: 'shell', status: 'completed' } })
  assert.notEqual(done.patch.pendingTurn, s2.pending)
  assert.equal(done.patch.pendingTurn.tool_calls[0].status, 'completed')
  assert.equal(done.patch.busy, false)
})

test('streaming keeps the tool calls gathered so far and reports the ticker text', () => {
  const pending = { user: 'q', assistant: '', tool_calls: [{ id: 'c1' }] }
  const out = advance(state({ activeEventId: 'e1', pending }), { ...base, status: 'streaming', response: 'Hello' })
  assert.equal(out.patch.pendingTurn.tool_calls.length, 1)
  assert.equal(out.ticker, 'Hello')
  assert.equal(out.patch.streamStatus, '')
})

test('events for a different turn are ignored once one is active', () => {
  assert.equal(advance(state({ activeEventId: 'e1' }), { ...base, id: 'e2', status: 'streaming' }), null)
})

test('eventKey changes when tool progress changes even within the same millisecond', () => {
  const a = eventKey({ ...base, status: 'tool_running', updated_at_ms: 5, tool_calls: [{ id: 'c1', status: 'running' }] })
  const b = eventKey({ ...base, status: 'tool_running', updated_at_ms: 5, tool_calls: [{ id: 'c1', status: 'completed' }] })
  assert.notEqual(a, b)
})

test('finish appends the answer once, carries tool calls, and asks for a history refresh', () => {
  const pending = { user: 'list files', assistant: '', tool_calls: [{ id: 'c1' }] }
  const done = finish(state({ pending }), { ...base, status: 'completed', response: 'Two files.', updated_at_ms: 1000 }, [], false)
  assert.equal(done.turns.length, 1)
  sameShape(done.turns[0].tool_calls, [{ id: 'c1' }])
  assert.equal(done.refresh, true)
  assert.equal(done.patch.pendingTurn, null)
  const dup = finish(state(), { ...base, status: 'completed', response: 'Two files.' }, done.turns, false)
  assert.equal(dup.turns, null, 'a duplicate answer does not append twice')
})

test('finish ignores a terminal event from another turn or session', () => {
  assert.equal(finish(state({ activeEventId: 'e1' }), { ...base, id: 'e2', status: 'completed', response: 'x' }, [], false), null)
  assert.equal(finish(state(), { ...base, session_id: 'other', status: 'completed', response: 'x' }, [], false), null)
})

test('finish reports failures and empty typed answers', () => {
  assert.equal(finish(state(), { ...base, status: 'failed', error: 'boom' }, [], true).patch.noticeText, 'boom')
  assert.match(finish(state(), { ...base, status: 'completed', response: '' }, [], true).patch.noticeText, /empty response/)
})

test('turnSignature is stable for identical history', () => {
  const items = [{ user: 'a', assistant: 'b' }]
  assert.equal(turnSignature(items), turnSignature(items.slice()))
})
