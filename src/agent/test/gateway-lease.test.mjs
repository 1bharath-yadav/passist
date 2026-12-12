import { strict as assert } from 'node:assert'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { cleanStaleGatewayLease, isGatewayProcess } from '../gateway-lease.mjs'

const SCHEMA = 'qwaudio.gateway-lock/v1'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'passist-lease-test-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('cleanStaleGatewayLease: returns false if lock does not exist', async () => {
  await withTempDir(async dir => {
    const result = await cleanStaleGatewayLease({ stateDirectory: dir })
    assert.deepEqual(result, { cleaned: false, reason: 'no_lock' })
  })
})

test('cleanStaleGatewayLease: removes invalid JSON', async () => {
  await withTempDir(async dir => {
    const lockPath = join(dir, 'gateway.lock')
    await writeFile(lockPath, 'not json')
    const result = await cleanStaleGatewayLease({ stateDirectory: dir })
    assert.equal(result.cleaned, true)
    assert.equal(result.reason, 'invalid_json')
    await assert.rejects(() => readFile(lockPath))
  })
})

test('cleanStaleGatewayLease: removes invalid schema or pid', async () => {
  await withTempDir(async dir => {
    const lockPath = join(dir, 'gateway.lock')
    await writeFile(lockPath, JSON.stringify({ schema: 'wrong', pid: 1234 }))
    let result = await cleanStaleGatewayLease({ stateDirectory: dir })
    assert.equal(result.cleaned, true)
    assert.equal(result.reason, 'invalid_schema')

    await writeFile(lockPath, JSON.stringify({ schema: SCHEMA, pid: -5 }))
    result = await cleanStaleGatewayLease({ stateDirectory: dir })
    assert.equal(result.cleaned, true)
    assert.equal(result.reason, 'invalid_pid')
  })
})

test('cleanStaleGatewayLease: removes dead PID', async () => {
  await withTempDir(async dir => {
    const lockPath = join(dir, 'gateway.lock')
    await writeFile(lockPath, JSON.stringify({ schema: SCHEMA, pid: 999999 }))
    const result = await cleanStaleGatewayLease({
      stateDirectory: dir,
      killImpl: () => {
        const err = new Error('No such process')
        err.code = 'ESRCH'
        throw err
      },
    })
    assert.equal(result.cleaned, true)
    assert.equal(result.reason, 'dead_pid')
    await assert.rejects(() => readFile(lockPath))
  })
})

test('cleanStaleGatewayLease: removes recycled PID (non-node process)', async () => {
  await withTempDir(async dir => {
    const lockPath = join(dir, 'gateway.lock')
    await writeFile(lockPath, JSON.stringify({ schema: SCHEMA, pid: 1615 }))
    const result = await cleanStaleGatewayLease({
      stateDirectory: dir,
      killImpl: () => true, // process exists
      readCmdline: () => '/usr/bin/surreal start --bind 127.0.0.1:4848',
    })
    assert.equal(result.cleaned, true)
    assert.equal(result.reason, 'recycled_pid')
    await assert.rejects(() => readFile(lockPath))
  })
})

test('cleanStaleGatewayLease: removes expired heartbeat with unreachable port', async () => {
  await withTempDir(async dir => {
    const lockPath = join(dir, 'gateway.lock')
    const expiredTime = new Date(Date.now() - 60_000).toISOString()
    await writeFile(lockPath, JSON.stringify({
      schema: SCHEMA,
      pid: 1234,
      heartbeatAt: expiredTime,
      origin: 'http://127.0.0.1:3101',
    }))
    const result = await cleanStaleGatewayLease({
      stateDirectory: dir,
      killImpl: () => true,
      readCmdline: () => 'node vendor/qwen-audio-agent/server/src/index.mjs',
      now: () => Date.now(),
      expiryMs: 30_000,
      fetchImpl: async () => { throw new Error('ECONNREFUSED') },
    })
    assert.equal(result.cleaned, true)
    assert.equal(result.reason, 'heartbeat_expired')
    await assert.rejects(() => readFile(lockPath))
  })
})

test('cleanStaleGatewayLease: preserves running and healthy gateway', async () => {
  await withTempDir(async dir => {
    const lockPath = join(dir, 'gateway.lock')
    const recentTime = new Date(Date.now() - 5_000).toISOString()
    await writeFile(lockPath, JSON.stringify({
      schema: SCHEMA,
      pid: 1234,
      heartbeatAt: recentTime,
      origin: 'http://127.0.0.1:3101',
    }))
    const result = await cleanStaleGatewayLease({
      stateDirectory: dir,
      killImpl: () => true,
      readCmdline: () => 'node vendor/qwen-audio-agent/server/src/index.mjs',
      now: () => Date.now(),
      expiryMs: 30_000,
      fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, gatewayInstanceId: 'inst-1' }) }),
    })
    assert.equal(result.cleaned, false)
    assert.equal(result.reason, 'gateway_running')
    assert.equal(JSON.parse(await readFile(lockPath, 'utf8')).pid, 1234)
  })
})

test('isGatewayProcess detects node gateway signatures', () => {
  assert.equal(isGatewayProcess(1, { readCmdline: () => 'node vendor/qwen-audio-agent/server/src/index.mjs' }), true)
  assert.equal(isGatewayProcess(2, { readCmdline: () => 'node client/passist-client.mjs' }), true)
  assert.equal(isGatewayProcess(3, { readCmdline: () => '/bin/surreal start' }), false)
  assert.equal(isGatewayProcess(4, { readCmdline: () => 'python3 worker.py' }), false)
  assert.equal(isGatewayProcess(5, { readCmdline: () => null }), null)
})
