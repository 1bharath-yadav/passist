import test from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyErrorCode,
  createRealtimeCircuitBreaker,
  createSessionScopedBackend,
  isLoopbackUrl,
  normalizeErrorMessage,
  scopedOwnerId,
} from '../index.mjs'

test('normalizes Mandarin QAA and local WS errors into English messages and codes', () => {
  assert.equal(classifyErrorCode('connect ECONNREFUSED 127.0.0.1:8765'), 'endpoint_unreachable')
  assert.equal(classifyErrorCode('unexpected server response: 401'), 'auth_rejected')
  const msg = normalizeErrorMessage('connect ECONNREFUSED 127.0.0.1:8765', { providerLabel: 'speech-to-speech' })
  assert.match(msg, /Cannot reach speech-to-speech at 127\.0\.0\.1:8765/)
  const translated = normalizeErrorMessage('连接 live-model 超时')
  assert.doesNotMatch(translated, /[\u4e00-\u9fff]/)
  assert.match(translated, /Timed out connecting/i)
})

test('circuit breaker trips after 3 transient failures and trips immediately on forceFatal auth errors', () => {
  let now = 1000
  const cb = createRealtimeCircuitBreaker({ maxFailures: 3, windowMs: 60_000, now: () => now })

  assert.equal(cb.recordFailure('s2s', 'connect ECONNREFUSED 127.0.0.1:8765').tripped, false)
  now += 500
  assert.equal(cb.recordFailure('s2s', 'connect ECONNREFUSED 127.0.0.1:8765').tripped, false)
  now += 500
  const third = cb.recordFailure('s2s', 'connect ECONNREFUSED 127.0.0.1:8765')
  assert.equal(third.tripped, true)
  assert.equal(cb.isTripped('s2s'), true)
  assert.equal(cb.snapshot().s2s.circuitOpen, true)

  cb.reset('s2s')
  assert.equal(cb.isTripped('s2s'), false)

  const authFail = cb.recordFailure('google', 'unexpected server response: 401', { forceFatal: true })
  assert.equal(authFail.tripped, true)
  assert.equal(cb.isTripped('google'), true)
})

test('session-scoped backend isolates coordinator ownerId by Passist sessionId', async () => {
  const seenOwners = []
  const fakeAgent = {
    enabled: true,
    protocol: 'opencode',
    label: 'OpenCode',
    describe: () => ({}),
    health: () => ({ ok: true }),
    start: async () => ({}),
    submit: async () => ({}),
    status: (_id, opts) => { seenOwners.push(`status:${opts.ownerId}`); return { ok: true } },
    cancel: async (_id, opts) => { seenOwners.push(`cancel:${opts.ownerId}`); return { cancelled: true } },
    update: async () => ({}),
    respondAuthorization: async () => ({}),
    respondInput: async () => ({}),
    subscribe: () => () => {},
    canRecoverDelegatedWork: () => false,
    recoverDelegatedWork: async () => ({}),
    uiUrl: opts => opts.ownerId,
    close: async () => {},
  }

  const { backendRuntime, setActiveSession } = createSessionScopedBackend({
    agent: fakeAgent,
    createWorkRuntime: scopedAgent => ({
      run: async (_input, opts) => { seenOwners.push(opts.ownerId); return { ownerId: opts.ownerId, ok: true } },
      runIsolated: async () => ({}),
      cancel: (id, opts) => scopedAgent.cancel(id, opts),
      canUpdate: () => false,
      update: async () => ({}),
      status: (id, opts) => scopedAgent.status(id, opts),
      respondInput: async () => ({}),
    }),
  })

  assert.equal(scopedOwnerId('voice', 's-alpha'), 'voice::s-alpha')
  assert.equal(isLoopbackUrl('http://127.0.0.1:11434/v1'), true)
  assert.equal(isLoopbackUrl('https://api.openai.com/v1'), false)

  await backendRuntime.run('hello', { ownerId: 'voice', sessionId: 's-alpha', taskId: 't-1' })
  await backendRuntime.run('world', { ownerId: 'voice', sessionId: 's-beta', taskId: 't-2' })
  setActiveSession('s-gamma', { ownerId: 'voice', fromSessionId: 's-alpha' })
  setActiveSession('s-ignored')
  await backendRuntime.run('switched', { ownerId: 'voice', sessionId: 's-alpha', taskId: 't-3' })
  await backendRuntime.run('other-session', { ownerId: 'voice', sessionId: 's-beta', taskId: 't-4' })
  await backendRuntime.run('other-owner', { ownerId: 'cli', sessionId: 's-alpha', taskId: 't-5' })
  await backendRuntime.cancel('t-1', { ownerId: 'voice' })
  backendRuntime.status('t-2', { ownerId: 'voice' })

  assert.deepEqual(seenOwners, [
    'voice::s-alpha',
    'voice::s-beta',
    'voice::s-gamma',
    'voice::s-beta',
    'cli::s-alpha',
    'cancel:voice::s-alpha',
    'status:voice::s-beta',
  ])
})
