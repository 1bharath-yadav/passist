import test from 'node:test'
import assert from 'node:assert/strict'
import { createBridge } from '../bridge.mjs'

function setup(duplex = 'half') {
  const sent = [], lines = [], capture = [], played = [], requests = []
  const playback = {
    write: (...a) => { played.push(['write', ...a]); return true },
    done: id => played.push(['done', id]),
    clear: reason => played.push(['clear', reason]),
  }
  const bridge = createBridge({
    send: e => { sent.push(e); return true },
    request: async (type, payload) => { requests.push([type, payload]); if (type === 'bad') throw new Error('nope'); return { ok: true } },
    emit: l => lines.push(l),
    playback, duplex,
    setCapture: on => capture.push(on),
  })
  return { bridge, sent, lines, capture, played, requests }
}

test('voice.ready enables capture; mic audio is forwarded as base64 append', () => {
  const { bridge, sent, capture } = setup()
  bridge.onMicAudio(Buffer.from([1, 2])) // before ready: dropped
  bridge.onEvent({ type: 'voice.ready' })
  bridge.onMicAudio(Buffer.from([1, 2]))
  assert.deepEqual(capture, [true])
  assert.equal(sent.length, 1)
  assert.equal(sent[0].type, 'input_audio_buffer.append')
  assert.equal(sent[0].audio, Buffer.from([1, 2]).toString('base64'))
})

test('half duplex: speaking pauses mic, idle and clear resume it', () => {
  const { bridge, capture, played, lines } = setup('half')
  bridge.onEvent({ type: 'voice.ready' })
  bridge.onEvent({ type: 'audio.delta', audio: 'AAA=', sampleRate: 24000, responseId: 'r1' })
  assert.deepEqual(capture, [true, false])
  assert.deepEqual(played[0], ['write', 'AAA=', 24000, 'r1'])
  bridge.onPlaybackIdle()
  bridge.onEvent({ type: 'audio.delta', audio: 'AAA=', responseId: 'r2' })
  bridge.onEvent({ type: 'playback.clear', reason: 'barge' })
  assert.deepEqual(capture, [true, false, true, false, true])
  assert.ok(played.some(p => p[0] === 'clear' && p[1] === 'barge'))
  assert.equal(lines.filter(l => l.event?.type === 'audio.delta').length, 0, 'audio never reaches the UI')
})

test('full duplex never toggles the mic on playback', () => {
  const { bridge, capture } = setup('full')
  bridge.onEvent({ type: 'voice.ready' })
  bridge.onEvent({ type: 'audio.delta', audio: 'AAA=', responseId: 'r1' })
  bridge.onPlaybackIdle()
  assert.deepEqual(capture, [true])
})

test('other events are forwarded to the UI', () => {
  const { bridge, lines } = setup()
  const event = { type: 'task.progress', task: { id: 't1' } }
  bridge.onEvent(event)
  assert.deepEqual(lines, [{ kind: 'event', event }])
})

test('mute stops mic and survives playback idle; unmute resumes', async () => {
  const { bridge, sent, capture } = setup()
  bridge.onEvent({ type: 'voice.ready' })
  await bridge.command({ cmd: 'mute', on: true })
  bridge.onPlaybackIdle()
  bridge.onMicAudio(Buffer.from([9]))
  assert.equal(sent.filter(e => e.type === 'input_audio_buffer.append').length, 0)
  await bridge.command({ cmd: 'mute', on: false })
  assert.equal(capture.at(-1), true)
})

test('text, interrupt, raw send, request and unknown commands', async () => {
  const { bridge, sent, lines, played, requests } = setup()
  bridge.onEvent({ type: 'voice.ready' })
  await bridge.command({ cmd: 'text', text: '  hello ' })
  assert.deepEqual(sent[0].parts, [{ type: 'text', text: 'hello' }])
  assert.equal(await bridge.command({ cmd: 'text', text: '   ' }), true)
  assert.equal(sent.length, 1)
  await bridge.command({ cmd: 'interrupt' })
  assert.equal(sent[1].type, 'interrupt')
  assert.ok(played.some(p => p[0] === 'clear'))
  await bridge.command({ cmd: 'request', type: 'tasks.list', id: 7 })
  await bridge.command({ cmd: 'request', type: 'bad', id: 8 })
  assert.deepEqual(requests[0], ['tasks.list', undefined])
  assert.deepEqual(lines.at(-2), { kind: 'result', id: 7, result: { ok: true } })
  assert.deepEqual(lines.at(-1), { kind: 'result', id: 8, error: 'nope' })
  assert.equal(await bridge.command({ cmd: 'wat' }), false)
})

test('text sent before voice.ready is queued, then flushed in order', async () => {
  const { bridge, sent, lines } = setup()
  await bridge.command({ cmd: 'text', text: 'one' })
  await bridge.command({ cmd: 'text', text: 'two' })
  assert.equal(sent.length, 0)
  assert.deepEqual(lines.at(-1), { kind: 'status', state: 'queued', pending: 2 })
  bridge.onEvent({ type: 'voice.ready' })
  assert.deepEqual(sent.map(e => e.parts[0].text), ['one', 'two'])
})

test('a dropped connection stops flushing until voice is ready again', async () => {
  const { bridge, sent } = setup()
  bridge.onEvent({ type: 'voice.ready' })
  bridge.status('disconnected')
  await bridge.command({ cmd: 'text', text: 'later' })
  assert.equal(sent.length, 0)
  bridge.onEvent({ type: 'voice.ready' })
  assert.equal(sent.length, 1)
})

test('startMuted keeps the mic closed after voice.ready until unmuted', async () => {
  const { sent, capture, lines } = setup()
  const muted = createBridge({
    send: e => { sent.push(e); return true }, request: async () => ({}), emit: l => lines.push(l),
    playback: { write() {}, done() {}, clear() {} }, setCapture: on => capture.push(on), startMuted: true,
  })
  muted.onEvent({ type: 'voice.ready' })
  muted.onMicAudio(Buffer.from([1]))
  assert.deepEqual(capture, [], 'mic never opened')
  assert.equal(sent.length, 0)
  await muted.command({ cmd: 'mute', on: false })
  assert.deepEqual(capture, [true])
  muted.onMicAudio(Buffer.from([1]))
  assert.equal(sent.filter(e => e.type === 'input_audio_buffer.append').length, 1)
})

test('mute on:"toggle" flips the state and reports it', async () => {
  const { bridge, lines, capture } = setup()
  bridge.onEvent({ type: 'voice.ready' })
  await bridge.command({ cmd: 'mute', on: 'toggle' })
  await bridge.command({ cmd: 'mute', on: 'toggle' })
  assert.deepEqual(lines.filter(l => l.kind === 'status').map(l => l.state), ['muted', 'unmuted'])
  assert.deepEqual(capture, [true, false, true])
})


test('voice off silences output: stops playback, interrupts the model, drops later audio', async () => {
  const { bridge, sent, played, capture } = setup()
  bridge.onEvent({ type: 'voice.ready' })
  bridge.onEvent({ type: 'audio.delta', audio: 'AAA=', responseId: 'r1' })
  await bridge.command({ cmd: 'mute', on: true })
  assert.deepEqual(played.at(-1), ['clear', 'voice_off'])
  assert.deepEqual(sent.map(e => e.type), ['interrupt', 'input.mute'])
  const writes = played.length
  bridge.onEvent({ type: 'audio.delta', audio: 'BBB=', responseId: 'r2' })
  bridge.onEvent({ type: 'audio.delta', audio: 'CCC=', responseId: 'r2' })
  bridge.onEvent({ type: 'audio.done', responseId: 'r2' })
  assert.equal(played.length, writes, 'nothing is played or finished while voice is off')
  // A cancel would make the gateway discard the transcript; a silent started/ended pair keeps the text.
  assert.deepEqual(sent.slice(2), [
    { type: 'playback.started', responseId: 'r2' },
    { type: 'playback.ended', responseId: 'r2' },
  ], 'one silent started/ended receipt per dropped response, never a cancel')
  assert.equal(capture.at(-1), false)
})

test('voice on resumes the mic and playback', async () => {
  const { bridge, sent, played, capture } = setup()
  bridge.onEvent({ type: 'voice.ready' })
  await bridge.command({ cmd: 'mute', on: true })
  await bridge.command({ cmd: 'mute', on: false })
  assert.equal(sent.at(-1).type, 'input.unmute')
  assert.equal(capture.at(-1), true)
  bridge.onEvent({ type: 'audio.delta', audio: 'AAA=', sampleRate: 24000, responseId: 'r3' })
  assert.deepEqual(played.at(-1), ['write', 'AAA=', 24000, 'r3'])
})

test('unmuting when voice is not ready does not open mic capture before voice.ready', async () => {
  const sent = []
  const capture = []
  const lines = []
  const bridge = createBridge({
    send: e => { sent.push(e); return true },
    request: async () => ({}),
    emit: l => lines.push(l),
    playback: { write() {}, done() {}, clear() {} },
    setCapture: on => capture.push(on),
    startMuted: true,
  })
  bridge.status('ready')
  await bridge.command({ cmd: 'mute', on: false })
  assert.deepEqual(capture, [], 'mic stays closed until voice.ready arrives')
  bridge.onEvent({ type: 'voice.ready' })
  assert.deepEqual(capture, [true])
})

test('ptt release stops mic capture without dropping incoming reply audio', async () => {
  const sent = []
  const capture = []
  const played = []
  const lines = []
  const bridge = createBridge({
    send: e => { sent.push(e); return true },
    request: async () => ({}),
    emit: l => lines.push(l),
    playback: {
      write: (...a) => { played.push(['write', ...a]); return true },
      done: id => played.push(['done', id]),
      clear: reason => played.push(['clear', reason]),
    },
    setCapture: on => capture.push(on),
    duplex: 'half',
    startMuted: true,
  })

  bridge.status('ready')
  bridge.onEvent({ type: 'voice.ready' })
  await bridge.command({ cmd: 'ptt', active: true })
  assert.equal(capture.at(-1), true)

  await bridge.command({ cmd: 'ptt', active: false })
  assert.equal(capture.at(-1), false)
  assert.equal(sent.at(-1).type, 'input.mute')
  assert.equal(played.length, 0, 'ptt release does not clear playback')

  bridge.onEvent({ type: 'audio.delta', audio: 'AAA=', sampleRate: 24000, responseId: 'r-ptt' })
  bridge.onEvent({ type: 'audio.done', responseId: 'r-ptt' })
  bridge.onPlaybackIdle()
  assert.deepEqual(played, [
    ['write', 'AAA=', 24000, 'r-ptt'],
    ['done', 'r-ptt'],
  ])
  assert.equal(capture.at(-1), false, 'mic stays closed after reply finishes')

  await bridge.command({ cmd: 'mute', on: true })
  bridge.onEvent({ type: 'audio.delta', audio: 'BBB=', sampleRate: 24000, responseId: 'r-muted' })
  assert.equal(played.filter(p => p[0] === 'write').length, 1, 'explicit mute still drops reply audio')
})

test('status connecting and disconnected clear stale circuit_open voiceState and voiceError', () => {
  const lines = []
  const bridge = createBridge({
    send: () => true,
    request: async () => ({}),
    emit: l => lines.push(l),
    playback: { write() {}, done() {}, clear() {} },
    setCapture: () => {},
  })
  const lastVoiceStatus = () => lines.findLast(l => l.kind === 'voice_status')

  bridge.onEvent({ type: 'voice.connection', state: 'unavailable', message: 'Circuit open: Upstream failed' })
  assert.equal(lastVoiceStatus().voiceState, 'circuit_open')
  assert.equal(lastVoiceStatus().voiceError, 'Circuit open: Upstream failed')
  assert.equal(bridge.state().voiceState, 'circuit_open')

  bridge.status('connecting')
  assert.equal(lastVoiceStatus().voiceState, 'idle')
  assert.equal(lastVoiceStatus().voiceError, '')
  assert.equal(bridge.state().voiceState, 'idle')
  assert.equal(bridge.state().voiceError, '')

  bridge.onEvent({ type: 'voice.connection', state: 'unavailable', message: 'Circuit open: Upstream failed again' })
  assert.equal(lastVoiceStatus().voiceState, 'circuit_open')
  bridge.status('disconnected')
  assert.equal(lastVoiceStatus().voiceState, 'idle')
  assert.equal(lastVoiceStatus().voiceError, '')
  assert.equal(bridge.state().voiceState, 'idle')
  assert.equal(bridge.state().voiceError, '')
})
