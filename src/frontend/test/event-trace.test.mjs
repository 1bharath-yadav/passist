import test from 'node:test'
import assert from 'node:assert/strict'
import { createEventTrace } from '../event-trace.mjs'

function trace() {
  const lines = []
  const t = createEventTrace('/tmp/x', { now: () => 7, write: async (_path, data) => { lines.push(JSON.parse(data)) } })
  return { t, lines }
}

test('a trace without a path does nothing', () => {
  const t = createEventTrace('')
  assert.equal(t.enabled, false)
  t.gateway({ type: 'transcript.delta', content: 'secret' })
  t.ui({ kind: 'voice', event: {} })
})

test('gateway events are traced by type and size, never by text, and audio chunks are skipped', () => {
  const { t, lines } = trace()
  t.gateway({ type: 'transcript.delta', role: 'user', content: 'my password is hunter2', turnId: 'abcdefghijkl' })
  t.gateway({ type: 'audio.delta', data: 'AAAA' })
  assert.equal(lines.length, 1)
  assert.deepEqual(lines[0], { t: 7, from: 'gateway', type: 'transcript.delta', role: 'user', len: 22, turn: 'abcdefgh', task: '' })
  assert.doesNotMatch(JSON.stringify(lines), /hunter2/)
})

test('lines sent to the panel are traced by status and lengths only', () => {
  const { t, lines } = trace()
  t.ui({ kind: 'status', state: 'ready' })
  t.ui({ kind: 'voice', event: { id: 'a1b2c3d4e5', status: 'streaming', session_id: 'passist-xyz-1', text: 'hello', response: 'hi there', tool_calls: [{}] } })
  assert.equal(lines.length, 1)
  assert.deepEqual(lines[0], { t: 7, from: 'ui', status: 'streaming', id: 'a1b2c3d4', session: 'passist-', text: 5, response: 8, tools: 1 })
})
