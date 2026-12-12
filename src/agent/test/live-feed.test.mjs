import test from 'node:test'
import assert from 'node:assert/strict'
import { createLiveFeed, describeActivity } from '../live-feed.mjs'

function harness() {
  const offers = []
  const calls = []
  let listener
  const taskManager = { subscribe: fn => { listener = fn; return () => { calls.push('unsub'); listener = null } } }
  const createDefault = options => {
    calls.push(['interval', options.progressOptions.intervalMs])
    return {
      results: { marker: 'results' },
      progress: {
        offer: a => offers.push(a),
        remove: id => calls.push(['remove', id]),
        clear: () => calls.push('clear'),
        flush: () => {},
        close: () => calls.push('close'),
      },
    }
  }
  const factory = createLiveFeed({ getTaskManager: () => taskManager, createDefault, intervalMs: 3000, speak: true })
  const runtime = factory({ progressOptions: { isTaskActive: () => true } })
  const emit = (activity, type = 'task.progress') =>
    listener?.({ type, task: { id: 't1', startedAt: 1, activity: [activity] } })
  return { runtime, offers, calls, emit }
}

test('describeActivity maps tool states and skips noise', () => {
  assert.equal(describeActivity({ kind: 'tool', tool: 'bash', label: 'list files', status: 'running' }), 'working on: list files')
  assert.equal(describeActivity({ kind: 'tool', tool: 'bash', status: 'completed', detail: 'df -h' }), 'finished: df -h')
  assert.equal(describeActivity({ kind: 'tool', tool: 'bash', status: 'failed' }), 'failed: bash')
  assert.equal(describeActivity({ kind: 'thinking' }), null)
  assert.equal(describeActivity(null), null)
})

test('describeActivity redacts secrets and bounds length', () => {
  const out = describeActivity({ kind: 'tool', tool: 'curl', detail: `curl -H "Authorization: Bearer abc123" ${'x'.repeat(400)}`, status: 'running' })
  assert.ok(!out.includes('abc123'))
  assert.ok(out.length <= 'working on: '.length + 160)
})

test('forwards tool activity to the progress announcer with configured interval', () => {
  const { offers, calls, emit } = harness()
  assert.deepEqual(calls[0], ['interval', 3000])
  emit({ id: 'c1', kind: 'tool', tool: 'bash', label: 'check disk', status: 'running' })
  assert.deepEqual(offers, [{ taskId: 't1', startedAt: 1, message: 'working on: check disk' }])
})

test('ignores other events and duplicates, forwards changes', () => {
  const { offers, emit } = harness()
  const a = { id: 'c1', kind: 'tool', tool: 'bash', label: 'check disk', status: 'running' }
  emit(a, 'task.updated')
  emit(a)
  emit(a)
  emit({ ...a, status: 'completed' })
  assert.equal(offers.length, 2)
  assert.equal(offers[1].message, 'finished: check disk')
})

test('remove resets dedupe; close unsubscribes and closes announcer', () => {
  const { runtime, offers, calls, emit } = harness()
  const a = { id: 'c1', kind: 'tool', tool: 'bash', label: 'x', status: 'running' }
  emit(a)
  runtime.progress.remove('t1')
  emit(a)
  assert.equal(offers.length, 2)
  runtime.progress.close()
  assert.ok(calls.includes('unsub') && calls.includes('close'))
  assert.equal(runtime.results.marker, 'results')
})

test('subscribe failure is reported, not thrown', () => {
  const errors = []
  const factory = createLiveFeed({
    getTaskManager: () => { throw new Error('boom') },
    speak: true,
    createDefault: () => ({ results: {}, progress: { close() {} } }),
  })
  assert.doesNotThrow(() => factory({ progressOptions: { onError: e => errors.push(e.message) } }))
  assert.deepEqual(errors, ['boom'])
})

test('spoken progress is off by default: the default announcer is returned untouched', () => {
  let subscribed = false
  const base = { results: {}, progress: { offer() {}, close() {} } }
  const factory = createLiveFeed({
    getTaskManager: () => ({ subscribe: () => { subscribed = true; return () => {} } }),
    createDefault: () => base,
  })
  assert.equal(factory({ progressOptions: {} }), base)
  assert.equal(subscribed, false)
})
