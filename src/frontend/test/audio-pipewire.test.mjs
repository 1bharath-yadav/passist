import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createSupervisedAudio, startPipeWireVoiceIO } from '../index.mjs'

function makeFakeChild() {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.stdin = new EventEmitter()
  child.stdin.writable = true
  child.stdin.destroyed = false
  child.stdin.writes = []
  child.stdin.write = chunk => { child.stdin.writes.push(String(chunk)); return true }
  child.killed = false
  child.kill = () => { child.killed = true }
  return child
}

test('startPipeWireVoiceIO streams capture audio, playback, barge-in, and rejects wrong playback rates', async () => {
  const child = makeFakeChild()
  const receivedAudio = []
  const errors = []
  let bargeInCount = 0

  const promise = startPipeWireVoiceIO({
    captureSampleRate: 16000,
    onAudio: buf => receivedAudio.push(buf),
    onBargeIn: () => { bargeInCount += 1 },
    onError: err => errors.push(err),
    spawnImpl: () => child,
  })

  child.stdout.emit('data', Buffer.from('{"type":"ready","aec":true}\n'))
  const io = await promise

  io.setCaptureEnabled(true)
  io.write(Buffer.from('abcd'), 24000, 'resp-1')
  assert.equal(io.write(Buffer.from('abcd'), 16000, 'resp-1'), false)
  assert.match(errors[0], /24000 Hz/)

  child.stdout.emit('data', Buffer.from(`{"type":"audio","audio":"${Buffer.from('hi').toString('base64')}"}\n{"type":"barge_in"}\n`))
  assert.equal(receivedAudio[0].toString(), 'hi')
  assert.equal(bargeInCount, 1)

  io.close()
  assert.ok(child.stdin.writes.some(line => line.includes('"type":"capture","enabled":true')))
  assert.ok(child.stdin.writes.some(line => line.includes('"type":"close"')))
})

test('createSupervisedAudio bounds crash restarts after exceeding maxRestarts in window', async () => {
  const statuses = []
  const errors = []
  let starts = 0
  let fakeNow = 1000
  const workers = []

  const sup = await createSupervisedAudio({
    maxRestarts: 2,
    windowMs: 10_000,
    now: () => fakeNow,
    onStatus: s => statuses.push(s),
    onError: e => errors.push(e),
    startWorker: async opts => {
      starts += 1
      const w = { opts, setCaptureEnabled() {}, configure() {}, write() { return true }, done() { return true }, clear() {}, close() {} }
      workers.push(w)
      return w
    },
  })

  assert.equal(starts, 1)
  workers[0].opts.onExit({ code: 1 })
  await new Promise(r => setTimeout(r, 360))
  assert.equal(starts, 2)

  workers[1].opts.onExit({ code: 1 })
  await new Promise(r => setTimeout(r, 650))
  assert.equal(starts, 3)

  // Third crash exceeds maxRestarts: no 4th start, emits bounded stop error
  workers[2].opts.onExit({ code: 1 })
  await new Promise(r => setTimeout(r, 100))
  assert.equal(starts, 3)
  assert.ok(errors.some(e => /stopped after 2 restarts/i.test(e)))
  sup.close()
})
