import test from 'node:test'
import assert from 'node:assert/strict'
import { createTurnAggregator } from '../index.mjs'

test('untagged voice.state:idle fails an open empty turn instead of losing it silently', () => {
  const agg = createTurnAggregator()
  agg.beginTextTurn({ sessionId: 'sess-1', text: 'hello world' })
  agg.handle({ type: 'turn.started', turnId: 'gw-turn-1' })

  const out = agg.handle({ type: 'voice.state', state: 'idle' })
  assert.equal(out.status, 'failed')
  assert.match(out.error, /voice connection ended/i)
  assert.equal(out.text, 'hello world')
})

test('voice.connection unavailable fails open non-delegated turns explicitly', () => {
  const agg = createTurnAggregator()
  agg.beginTextTurn({ sessionId: 'sess-1', text: 'explain aec' })
  const out = agg.handle({ type: 'voice.connection', state: 'unavailable', message: 'Circuit open' })
  assert.equal(out.status, 'failed')
  assert.equal(out.error, 'Circuit open')
})

test('matched turnId completes cleanly on model idle signal while ignoring unrelated turns', () => {
  const agg = createTurnAggregator()
  agg.beginTextTurn({ sessionId: 'sess-1', text: 'say hi' })
  agg.handle({ type: 'turn.started', turnId: 'turn-A' })
  agg.handle({ type: 'transcript.final', role: 'assistant', origin: 'model', turnId: 'turn-A', content: 'Hi there!' })

  // Unrelated late turn delta should not alter bound turn
  assert.equal(agg.handle({ type: 'response.delta', origin: 'model', turnId: 'turn-OLD', delta: 'noise' }), null)

  const done = agg.handle({ type: 'voice.state', state: 'idle', origin: 'model', turnId: 'turn-A' })
  assert.equal(done.status, 'completed')
  assert.equal(done.response, 'Hi there!')
})
