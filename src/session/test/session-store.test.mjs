import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendTurn, getHistory, isValidSessionId, listSessions } from '../session-store.mjs'

async function withTempDir(run) {
  const dir = await mkdtemp(join(tmpdir(), 'passist-session-store-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('rejects session ids that are not a safe filename', () => {
  assert.equal(isValidSessionId('voice-default'), true)
  assert.equal(isValidSessionId('passist-abc123-xy9z1'), true)
  assert.equal(isValidSessionId('../../etc/passwd'), false)
  assert.equal(isValidSessionId(''), false)
  assert.equal(isValidSessionId('has space'), false)
})

test('an unknown session has empty history and does not appear in the list', async () => {
  await withTempDir(async stateDir => {
    const history = await getHistory({ sessionId: 'voice-default', stateDir })
    assert.deepEqual(history, { session_id: 'voice-default', items: [] })
    assert.deepEqual(await listSessions({ stateDir }), { items: [] })
  })
})

test('appendTurn persists the turn and updates the index entry', async () => {
  await withTempDir(async stateDir => {
    await appendTurn({
      sessionId: 's1',
      turn: { user: 'how much disk space do I have', assistant: '42 GB free on /', route: 'agent', model: 'opencode' },
      stateDir,
    })
    const history = await getHistory({ sessionId: 's1', stateDir })
    assert.equal(history.items.length, 1)
    assert.equal(history.items[0].user, 'how much disk space do I have')
    assert.ok(history.items[0].timestamp, 'append stamps a timestamp when the caller omits one')

    const { items } = await listSessions({ stateDir })
    assert.equal(items.length, 1)
    assert.equal(items[0].session_id, 's1')
    assert.equal(items[0].title, 'how much disk space do I have')
    assert.equal(items[0].preview, '42 GB free on /')
    assert.equal(items[0].message_count, 1)
  })
})

test('a caller-supplied timestamp is kept, not overwritten', async () => {
  await withTempDir(async stateDir => {
    await appendTurn({ sessionId: 's1', turn: { user: 'a', assistant: 'b', timestamp: '2020-01-01T00:00:00.000Z' }, stateDir })
    const { items } = await getHistory({ sessionId: 's1', stateDir })
    assert.equal(items[0].timestamp, '2020-01-01T00:00:00.000Z')
  })
})

test('history respects limit and returns the most recent turns, oldest first', async () => {
  await withTempDir(async stateDir => {
    for (let i = 0; i < 5; i++) {
      await appendTurn({ sessionId: 's1', turn: { user: `q${i}`, assistant: `a${i}` }, stateDir })
    }
    const { items } = await getHistory({ sessionId: 's1', limit: 2, stateDir })
    assert.deepEqual(items.map(t => t.user), ['q3', 'q4'])
  })
})

test('listSessions sorts newest-first and respects limit', async () => {
  await withTempDir(async stateDir => {
    await appendTurn({ sessionId: 'old', turn: { user: 'a', assistant: 'b', timestamp: '2020-01-01T00:00:00.000Z' }, stateDir })
    await appendTurn({ sessionId: 'new', turn: { user: 'a', assistant: 'b', timestamp: '2026-01-01T00:00:00.000Z' }, stateDir })
    const { items } = await listSessions({ stateDir, limit: 1 })
    assert.deepEqual(items.map(s => s.session_id), ['new'])
  })
})

test('appendTurn rejects a malicious session id instead of writing outside stateDir', async () => {
  await withTempDir(async stateDir => {
    await assert.rejects(
      () => appendTurn({ sessionId: '../../escaped', turn: { user: 'x', assistant: 'y' }, stateDir }),
      /invalid session id/,
    )
  })
})

test('two sessions do not see each other\'s turns', async () => {
  await withTempDir(async stateDir => {
    await appendTurn({ sessionId: 'a', turn: { user: 'in a', assistant: '.' }, stateDir })
    await appendTurn({ sessionId: 'b', turn: { user: 'in b', assistant: '.' }, stateDir })
    assert.equal((await getHistory({ sessionId: 'a', stateDir })).items[0].user, 'in a')
    assert.equal((await getHistory({ sessionId: 'b', stateDir })).items[0].user, 'in b')
  })
})

test('session files and the store directory are private to the user', async () => {
  const { stat } = await import('node:fs/promises')
  await withTempDir(async base => {
    const stateDir = join(base, 'sessions')
    await appendTurn({ sessionId: 's1', turn: { user: 'secret question', assistant: 'a' }, stateDir })
    assert.equal((await stat(join(stateDir, 's1.json'))).mode & 0o777, 0o600)
    assert.equal((await stat(join(stateDir, 'index.json'))).mode & 0o777, 0o600)
    assert.equal((await stat(stateDir)).mode & 0o777, 0o700)
  })
})
