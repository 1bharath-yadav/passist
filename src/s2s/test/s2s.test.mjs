import test from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from '../../../vendor/qwen-audio-agent/node_modules/ws/index.js'
import {
  SentenceChunker,
  createS2SServer,
  createVad,
  decodeWav,
  encodeWav,
  gaItemToMessages,
  makeId,
  normalizeGaTools,
  pcmRms,
  resamplePcm16Mono,
  sanitizeSpokenText,
} from '../index.mjs'

function makeSinePcm16(freqHz = 440, sampleRate = 16000, ms = 200, amp = 0.25) {
  const n = Math.floor((sampleRate * ms) / 1000)
  const buf = Buffer.alloc(n * 2)
  for (let i = 0; i < n; i += 1) {
    const s = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * amp
    buf.writeInt16LE(Math.round(s * 32767), i * 2)
  }
  return buf
}

test('audio-codec encodes WAV, decodes WAV, computes RMS, and resamples PCM16', () => {
  const pcm = makeSinePcm16(440, 16000, 100, 0.5)
  assert.ok(pcmRms(pcm) > 0.25)
  const wav = encodeWav(pcm, 16000, 1)
  const decoded = decodeWav(wav)
  assert.equal(decoded.sampleRate, 16000)
  assert.equal(decoded.pcm.length, pcm.length)
  const up = resamplePcm16Mono(pcm, 16000, 24000)
  assert.equal(up.length / 2, Math.floor((pcm.length / 2) * 1.5))
})

test('SentenceChunker splits spoken sentences and strips Markdown code blocks', () => {
  assert.equal(sanitizeSpokenText('Check [this](https://example.com) and `code` ```js\nx\n``` now!'), 'Check this and code now!')
  const chunker = new SentenceChunker({ minChars: 15, maxChars: 120 })
  const out = [
    ...chunker.push('First sentence here is ready. '),
    ...chunker.push('Second part follows'),
    ...chunker.flush(),
  ]
  assert.deepEqual(out, ['First sentence here is ready.', 'Second part follows'])
})

test('GA protocol helpers normalize tools, items, and short IDs', () => {
  const id = makeId('function_call_long_prefix')
  assert.ok(id.length <= 32)
  const tools = normalizeGaTools([{ type: 'function', name: 'shell', description: 'run', parameters: { type: 'object' } }])
  assert.equal(tools[0].function.name, 'shell')
  const msgs = gaItemToMessages({ type: 'function_call_output', call_id: 'c1', output: 'ok' })
  assert.deepEqual(msgs, [{ role: 'tool', tool_call_id: 'c1', content: 'ok' }])
})

test('VAD fires speech_start and speech_end across voiced + silent frames', () => {
  let starts = 0
  let ended = null
  const vad = createVad({
    sampleRate: 16000,
    minSpeechMs: 60,
    silenceMs: 120,
    onSpeechStart: () => { starts += 1 },
    onSpeechEnd: ev => { ended = ev },
  })
  const voiced = makeSinePcm16(300, 16000, 40, 0.35)
  const quiet = Buffer.alloc(16000 * 0.04 * 2)
  for (let i = 0; i < 3; i += 1) vad.push(voiced)
  for (let i = 0; i < 4; i += 1) vad.push(quiet)
  assert.equal(starts, 1)
  assert.ok(ended && ended.pcm.length > 0)
})

test('S2S loopback server speaks GA /v1/realtime protocol, echoes metadata, enforces auth, and streams TTS/tools', async () => {
  const fakeWav = encodeWav(makeSinePcm16(440, 24000, 40, 0.2), 24000, 1)
  const server = createS2SServer({
    host: '127.0.0.1',
    port: 0,
    authToken: 'secret-token',
    sttClient: { async transcribe() { return 'hello passist' } },
    ttsClient: { async synthesize() { return decodeWav(fakeWav).pcm } },
    async *streamChat() {
      yield { type: 'text', delta: 'Hi there! Ready to help.' }
      yield { type: 'tool_call', toolCall: { index: 0, id: 'call_1', function: { name: 'shell', arguments: '{"command":"pwd"}' } } }
    },
  })
  const addr = await server.start()
  try {
    const health = await fetch(`http://${addr.host}:${addr.port}/health`).then(r => r.json())
    assert.equal(health.ok, true)

    await assert.rejects(
      () => new Promise((resolve, reject) => {
        const badWs = new WebSocket(`ws://${addr.host}:${addr.port}${addr.path}`)
        badWs.once('open', () => resolve(badWs))
        badWs.once('error', reject)
      })
    )

    const ws = new WebSocket(`ws://${addr.host}:${addr.port}${addr.path}`, {
      headers: { Authorization: 'Bearer secret-token' },
    })
    const events = []
    await new Promise((resolve, reject) => {
      ws.once('error', reject)
      ws.on('message', raw => {
        const ev = JSON.parse(String(raw))
        events.push(ev)
        if (ev.type === 'session.created') {
          ws.send(JSON.stringify({ type: 'session.update', session: { instructions: 'Be brief', tools: [{ type: 'function', name: 'shell', parameters: {} }] } }))
          ws.send(JSON.stringify({ type: 'conversation.item.create', item: { id: 'u1', type: 'message', role: 'user', content: [{ type: 'input_text', text: 'check pwd' }] } }))
        } else if (ev.type === 'conversation.item.added' && ev.item?.id === 'u1') {
          ws.send(JSON.stringify({ type: 'response.create', response: { output_modalities: ['audio', 'text'], metadata: { qwen_audio_request_id: 'req-42' } } }))
        } else if (ev.type === 'response.done') {
          resolve()
        }
      })
    })
    ws.close()

    assert.ok(events.some(e => e.type === 'response.output_text.delta' && e.delta.includes('Hi there!')))
    assert.ok(events.some(e => e.type === 'response.output_audio.delta' && e.delta.length > 0))
    assert.ok(events.some(e => e.type === 'response.function_call_arguments.done' && e.name === 'shell'))
    const done = events.find(e => e.type === 'response.done')
    assert.equal(done.response.status, 'completed')
    assert.equal(done.response.metadata.qwen_audio_request_id, 'req-42')
  } finally {
    await server.stop()
  }
})

test('createS2SServer preserves PASSIST_S2S_STT_MODEL over PASSIST_S2S_MODEL', async () => {
  const prevModel = process.env.PASSIST_S2S_MODEL
  const prevSttModel = process.env.PASSIST_S2S_STT_MODEL
  process.env.PASSIST_S2S_MODEL = 'qwen3:8b'
  process.env.PASSIST_S2S_STT_MODEL = 'gemma4:e2b'
  const sttRequests = []
  const server = createS2SServer({
    host: '127.0.0.1',
    port: 0,
    whisperUrl: '',
    whisperModel: '',
    fetchImpl: async (url, init) => {
      if (String(url).endsWith('/api/chat')) {
        sttRequests.push(JSON.parse(init.body))
        return new Response(JSON.stringify({ message: { content: 'transcribed text' } }), { status: 200 })
      }
      return new Response('unexpected', { status: 500 })
    },
    ttsClient: { async synthesize() { return Buffer.alloc(0) } },
    async *streamChat() {
      yield { type: 'text', delta: 'ok' }
    },
  })
  const addr = await server.start()
  try {
    const ws = new WebSocket(`ws://${addr.host}:${addr.port}${addr.path}`)
    await new Promise((resolve, reject) => {
      ws.once('error', reject)
      ws.on('message', raw => {
        const ev = JSON.parse(String(raw))
        if (ev.type === 'session.created') {
          ws.send(JSON.stringify({ type: 'session.update', session: { turn_detection: null } }))
          ws.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: makeSinePcm16(300, 16000, 100, 0.3).toString('base64') }))
          ws.send(JSON.stringify({ type: 'input_audio_buffer.commit' }))
        } else if (ev.type === 'conversation.item.input_audio_transcription.completed') {
          resolve()
        }
      })
    })
    ws.close()
    assert.equal(sttRequests.length, 1)
    assert.equal(sttRequests[0].model, 'gemma4:e2b')
  } finally {
    await server.stop()
    if (prevModel === undefined) delete process.env.PASSIST_S2S_MODEL
    else process.env.PASSIST_S2S_MODEL = prevModel
    if (prevSttModel === undefined) delete process.env.PASSIST_S2S_STT_MODEL
    else process.env.PASSIST_S2S_STT_MODEL = prevSttModel
  }
})

test('S2S server waits for cancelled response unwind on barge-in and trims orphaned tool outputs', async () => {
  let chatCalls = 0
  let releaseFirstChat
  const firstChatBlocked = new Promise(resolve => { releaseFirstChat = resolve })
  const seenMessages = []
  const server = createS2SServer({
    host: '127.0.0.1',
    port: 0,
    vad: { minSpeechMs: 60, silenceMs: 120 },
    sttClient: { async transcribe() { return 'barge in turn' } },
    ttsClient: { async synthesize() { return Buffer.alloc(0) } },
    async *streamChat({ messages }) {
      chatCalls += 1
      seenMessages.push(messages)
      if (chatCalls === 1) {
        yield { type: 'text', delta: 'first ' }
        await firstChatBlocked
        return
      }
      yield { type: 'text', delta: 'second reply' }
    },
  })
  const addr = await server.start()
  try {
    const ws = new WebSocket(`ws://${addr.host}:${addr.port}${addr.path}`)
    const events = []
    await new Promise((resolve, reject) => {
      ws.once('error', reject)
      ws.on('message', raw => {
        const ev = JSON.parse(String(raw))
        events.push(ev)
        if (ev.type === 'session.created') {
          ws.send(JSON.stringify({ type: 'session.update', session: { turn_detection: { type: 'server_vad', create_response: true } } }))
          for (let i = 0; i < 32; i += 1) {
            ws.send(JSON.stringify({ type: 'conversation.item.create', item: { id: `fc_${i}`, type: 'function_call', call_id: `c_${i}`, name: 'shell', arguments: '{}' } }))
            ws.send(JSON.stringify({ type: 'conversation.item.create', item: { id: `fco_${i}`, type: 'function_call_output', call_id: `c_${i}`, output: 'ok' } }))
          }
          ws.send(JSON.stringify({ type: 'conversation.item.create', item: { id: 'u_seed', type: 'message', role: 'user', content: [{ type: 'input_text', text: 'start' }] } }))
          ws.send(JSON.stringify({ type: 'response.create' }))
        } else if (ev.type === 'response.output_text.delta' && ev.delta === 'first ') {
          const voiced = makeSinePcm16(300, 16000, 40, 0.35).toString('base64')
          const quiet = Buffer.alloc(16000 * 0.04 * 2).toString('base64')
          for (let i = 0; i < 3; i += 1) ws.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: voiced }))
          for (let i = 0; i < 4; i += 1) ws.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: quiet }))
          setTimeout(releaseFirstChat, 40)
        } else if (ev.type === 'response.done' && ev.response?.status === 'completed') {
          resolve()
        }
      })
    })
    ws.close()
    assert.equal(chatCalls, 2)
    assert.notEqual(seenMessages[0][0].role, 'tool')
    assert.ok(events.some(e => e.type === 'response.output_text.delta' && e.delta === 'second reply'))
  } finally {
    await server.stop()
  }
})
