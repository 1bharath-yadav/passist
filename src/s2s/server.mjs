// Loopback OpenAI GA /v1/realtime speech-to-speech bridge for Qwen Audio Agent.
// Connects client PCM16 16 kHz audio -> local VAD + STT -> Ollama tool chat -> 24 kHz streaming TTS.
import { createServer as createHttpServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { WebSocketServer } from '../../vendor/qwen-audio-agent/node_modules/ws/wrapper.mjs'
import { SentenceChunker, sanitizeSpokenText } from './chunker.mjs'
import { gaItemToMessages, makeId, normalizeGaTools, streamOllamaChat } from './protocol.mjs'
import { createSttClient } from './stt.mjs'
import { createTtsClient } from './tts.mjs'
import { createVad } from './vad.mjs'

const AUDIO_CHUNK_BYTES = 4800 // 100 ms @ 24 kHz mono PCM16

function constantTimeTokenMatch(provided, expected) {
  const a = Buffer.from(String(provided || ''), 'utf8')
  const b = Buffer.from(String(expected || ''), 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

function resolveTurnDetection(sessionPayload = {}) {
  return sessionPayload.audio?.input?.turn_detection ?? sessionPayload.turn_detection
}

export function createS2SServer(options = {}) {
  const host = options.host || process.env.PASSIST_S2S_HOST || '127.0.0.1'
  const port = Number(options.port ?? process.env.PASSIST_S2S_PORT ?? 8765)
  const path = options.path || '/v1/realtime'
  const authToken = String(options.authToken ?? process.env.SPEECH_TO_SPEECH_AUTH_TOKEN ?? '')
  const ollamaUrl = options.ollamaUrl || process.env.PASSIST_OLLAMA_URL || 'http://127.0.0.1:11434'
  const model = options.model || process.env.PASSIST_S2S_MODEL || 'gemma4:e2b'
  const sttModel = options.sttModel || process.env.PASSIST_S2S_STT_MODEL || model
  const stt = options.sttClient || createSttClient({ ...options, ollamaUrl, ollamaModel: sttModel })
  const tts = options.ttsClient || createTtsClient(options)
  const chatStreamer = options.streamChat || streamOllamaChat
  const log = options.log || (() => {})

  const httpServer = createHttpServer((req, res) => {
    const url = new URL(req.url || '/', `http://${host}:${port || 80}`)
    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, model, ollamaUrl, connections: wss.clients.size }))
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'Not found' }))
  })

  const wss = new WebSocketServer({ noServer: true })

  httpServer.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '/', `http://${host}:${port || 80}`)
    if (url.pathname !== path) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n')
      socket.destroy()
      return
    }
    if (authToken) {
      const header = String(req.headers.authorization || '')
      const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
      if (!constantTimeTokenMatch(token, authToken)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
        socket.destroy()
        return
      }
    }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req))
  })

  wss.on('connection', ws => handleConnection(ws))

  function handleConnection(ws) {
    const session = {
      id: makeId('sess'),
      model,
      instructions: '',
      tools: [],
      turnDetection: { type: 'server_vad', create_response: false },
      history: [],
    }
    let activeResponse = null
    let currentSpeechItemId = ''
    let manualAudioChunks = []

    const appendHistory = item => {
      session.history.push({ id: item.id, item })
      if (session.history.length > 64) {
        session.history.splice(0, session.history.length - 64)
        while (session.history.length && session.history[0].item?.type === 'function_call_output') {
          session.history.shift()
        }
      }
    }

    const send = event => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(event))
    }

    const emitAudioBuffer = (pcm24k, { responseId, itemId, outputIndex, signal }) => {
      for (let off = 0; off < pcm24k.length; off += AUDIO_CHUNK_BYTES) {
        if (signal.aborted || ws.readyState !== ws.OPEN) return false
        const slice = pcm24k.subarray(off, Math.min(off + AUDIO_CHUNK_BYTES, pcm24k.length))
        send({
          type: 'response.output_audio.delta',
          response_id: responseId,
          item_id: itemId,
          output_index: outputIndex,
          content_index: 0,
          delta: slice.toString('base64'),
        })
      }
      return true
    }

    const cancelActiveResponse = () => {
      if (!activeResponse) return
      activeResponse.cancelled = true
      activeResponse.abort.abort()
    }

    const startResponse = async responseReq => {
      if (activeResponse) {
        send({ type: 'error', error: { code: 'response_in_progress', message: 'Another response is in progress.' } })
        return
      }

      const abort = new AbortController()
      const responseId = makeId('resp')
      const metadata = responseReq?.metadata && typeof responseReq.metadata === 'object' ? responseReq.metadata : undefined
      const modalities = Array.isArray(responseReq?.output_modalities)
        ? responseReq.output_modalities
        : Array.isArray(responseReq?.modalities) ? responseReq.modalities : ['audio', 'text']
      const wantAudio = modalities.includes('audio')
      let resolveDone
      const done = new Promise(resolve => { resolveDone = resolve })
      const state = { responseId, abort, cancelled: false, done }
      activeResponse = state

      send({
        type: 'response.created',
        response: { id: responseId, status: 'in_progress', ...(metadata ? { metadata } : {}) },
      })

      const systemPrompt = String(responseReq?.instructions || session.instructions || '').trim()
      const messages = [
        ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
        ...session.history.flatMap(entry => gaItemToMessages(entry.item)),
      ]

      const msgItemId = makeId('msg')
      let msgItemAdded = false
      let fullText = ''
      let audioEmitted = false
      const toolCalls = new Map()
      const chunker = new SentenceChunker()
      let ttsChain = Promise.resolve()

      const enqueueTts = sentence => {
        if (!wantAudio || !sentence || abort.signal.aborted) return
        ttsChain = ttsChain.then(async () => {
          if (abort.signal.aborted) return
          const pcm = await tts.synthesize(sentence, { signal: abort.signal }).catch(err => {
            if (!abort.signal.aborted) log(`s2s tts error: ${err?.message || err}`)
            return Buffer.alloc(0)
          })
          if (pcm.length && !abort.signal.aborted) {
            audioEmitted = emitAudioBuffer(pcm, { responseId, itemId: msgItemId, outputIndex: 0, signal: abort.signal }) || audioEmitted
          }
        })
      }

      const ensureMsgItem = () => {
        if (msgItemAdded) return
        msgItemAdded = true
        send({
          type: 'response.output_item.added',
          response_id: responseId,
          output_index: 0,
          item: { id: msgItemId, type: 'message', role: 'assistant', status: 'in_progress', content: [] },
        })
      }

      try {
        const stream = chatStreamer({
          ollamaUrl,
          model: session.model,
          messages,
          tools: session.tools,
          toolChoice: responseReq?.tool_choice,
          signal: abort.signal,
        })

        for await (const chunk of stream) {
          if (abort.signal.aborted) break
          if (chunk.type === 'text') {
            ensureMsgItem()
            fullText += chunk.delta
            send({
              type: 'response.output_text.delta',
              response_id: responseId,
              item_id: msgItemId,
              output_index: 0,
              content_index: 0,
              delta: chunk.delta,
            })
            for (const sentence of chunker.push(chunk.delta)) enqueueTts(sentence)
          } else if (chunk.type === 'tool_call') {
            const idx = Number(chunk.toolCall?.index ?? 0)
            const cur = toolCalls.get(idx) || { callId: makeId('call'), name: '', arguments: '' }
            if (chunk.toolCall?.id) cur.callId = String(chunk.toolCall.id)
            if (chunk.toolCall?.function?.name) cur.name += String(chunk.toolCall.function.name)
            if (typeof chunk.toolCall?.function?.arguments === 'string') {
              cur.arguments += chunk.toolCall.function.arguments
            } else if (chunk.toolCall?.function?.arguments && typeof chunk.toolCall.function.arguments === 'object') {
              cur.arguments = JSON.stringify(chunk.toolCall.function.arguments)
            }
            toolCalls.set(idx, cur)
          }
        }

        if (!abort.signal.aborted) {
          for (const tail of chunker.flush()) enqueueTts(tail)
          await ttsChain
        }

        const outputItems = []
        if (msgItemAdded) {
          const spoken = sanitizeSpokenText(fullText)
          const item = {
            id: msgItemId,
            type: 'message',
            role: 'assistant',
            status: state.cancelled ? 'incomplete' : 'completed',
            content: [{ type: 'output_text', text: fullText }],
          }
          if (fullText) {
            send({
              type: 'response.output_text.done',
              response_id: responseId,
              item_id: msgItemId,
              output_index: 0,
              content_index: 0,
              text: fullText,
              ...(spoken ? { spoken_text: spoken } : {}),
            })
          }
          if (audioEmitted) {
            send({
              type: 'response.output_audio.done',
              response_id: responseId,
              item_id: msgItemId,
              output_index: 0,
              content_index: 0,
            })
          }
          send({ type: 'response.output_item.done', response_id: responseId, output_index: 0, item })
          if (!state.cancelled && fullText) appendHistory(item)
          outputItems.push(item)
        }

        if (!state.cancelled) {
          let outIdx = msgItemAdded ? 1 : 0
          for (const tc of [...toolCalls.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1])) {
            if (!tc.name) continue
            const fcItemId = makeId('fc')
            const fcItem = {
              id: fcItemId,
              type: 'function_call',
              status: 'completed',
              call_id: tc.callId,
              name: tc.name,
              arguments: tc.arguments || '{}',
            }
            send({ type: 'response.output_item.added', response_id: responseId, output_index: outIdx, item: fcItem })
            send({
              type: 'response.function_call_arguments.done',
              response_id: responseId,
              item_id: fcItemId,
              output_index: outIdx,
              call_id: tc.callId,
              name: tc.name,
              arguments: fcItem.arguments,
            })
            send({ type: 'response.output_item.done', response_id: responseId, output_index: outIdx, item: fcItem })
            appendHistory(fcItem)
            outputItems.push(fcItem)
            outIdx += 1
          }
        }

        if (activeResponse === state) activeResponse = null
        resolveDone()
        send({
          type: 'response.done',
          response: {
            id: responseId,
            status: state.cancelled ? 'cancelled' : 'completed',
            ...(metadata ? { metadata } : {}),
            output: outputItems,
          },
        })
      } catch (err) {
        if (activeResponse === state) activeResponse = null
        resolveDone()
        if (!state.cancelled) {
          log(`s2s response error: ${err?.message || err}`)
          send({ type: 'error', error: { code: 's2s_backend_error', message: err?.message || String(err) } })
        }
        send({
          type: 'response.done',
          response: { id: responseId, status: state.cancelled ? 'cancelled' : 'failed', ...(metadata ? { metadata } : {}), output: [] },
        })
      }
    }

    const transcribeAndEmitUserTurn = async (pcm, itemId) => {
      try {
        const transcript = await stt.transcribe(pcm, { sampleRate: 16000 })
        if (!transcript || ws.readyState !== ws.OPEN) return
        const item = { id: itemId, type: 'message', role: 'user', content: [{ type: 'input_text', text: transcript }] }
        appendHistory(item)
        send({
          type: 'conversation.item.input_audio_transcription.completed',
          item_id: itemId,
          content_index: 0,
          transcript,
        })
        if (session.turnDetection && session.turnDetection.create_response !== false) {
          if (activeResponse?.cancelled) await activeResponse.done
          if (ws.readyState === ws.OPEN && !activeResponse) void startResponse({})
        }
      } catch (err) {
        log(`s2s stt error: ${err?.message || err}`)
        send({ type: 'conversation.item.input_audio_transcription.failed', item_id: itemId, error: { message: err?.message || String(err) } })
      }
    }

    const vad = createVad({
      sampleRate: 16000,
      ...(options.vad || {}),
      onSpeechStart() {
        currentSpeechItemId = makeId('u')
        cancelActiveResponse()
        send({ type: 'input_audio_buffer.speech_started', item_id: currentSpeechItemId })
      },
      onSpeechEnd({ pcm }) {
        const itemId = currentSpeechItemId || makeId('u')
        currentSpeechItemId = ''
        send({ type: 'input_audio_buffer.speech_stopped', item_id: itemId })
        send({ type: 'input_audio_buffer.committed', item_id: itemId })
        send({
          type: 'conversation.item.added',
          item: { id: itemId, type: 'message', role: 'user', content: [{ type: 'input_audio', transcript: null }] },
        })
        void transcribeAndEmitUserTurn(pcm, itemId)
      },
    })

    send({ type: 'session.created', session: { id: session.id, model: session.model, type: 'realtime' } })

    ws.on('message', raw => {
      let msg
      try {
        msg = JSON.parse(String(raw))
      } catch {
        return
      }

      if (msg.type === 'session.update') {
        const s = msg.session || {}
        if (typeof s.instructions === 'string') session.instructions = s.instructions
        if (typeof s.model === 'string' && s.model && s.model !== 'speech-to-speech') session.model = s.model
        if (Array.isArray(s.tools)) session.tools = normalizeGaTools(s.tools)
        const td = resolveTurnDetection(s)
        if (td !== undefined) session.turnDetection = td
        send({ type: 'session.updated', session: { id: session.id, model: session.model, type: 'realtime' } })
      } else if (msg.type === 'conversation.item.create' && msg.item) {
        const item = { id: msg.item.id || makeId('item'), ...msg.item }
        appendHistory(item)
        send({ type: 'conversation.item.added', item })
      } else if (msg.type === 'conversation.item.delete' && msg.item_id) {
        const idx = session.history.findIndex(entry => entry.id === msg.item_id)
        if (idx >= 0) session.history.splice(idx, 1)
        send({ type: 'conversation.item.deleted', item_id: msg.item_id })
      } else if (msg.type === 'input_audio_buffer.append' && msg.audio) {
        const pcm = Buffer.from(msg.audio, 'base64')
        if (session.turnDetection === null) manualAudioChunks.push(pcm)
        else vad.push(pcm)
      } else if (msg.type === 'input_audio_buffer.clear') {
        manualAudioChunks = []
        vad.reset()
        send({ type: 'input_audio_buffer.cleared' })
      } else if (msg.type === 'input_audio_buffer.commit') {
        if (manualAudioChunks.length) {
          const itemId = makeId('u')
          const pcm = Buffer.concat(manualAudioChunks)
          manualAudioChunks = []
          send({ type: 'input_audio_buffer.committed', item_id: itemId })
          send({
            type: 'conversation.item.added',
            item: { id: itemId, type: 'message', role: 'user', content: [{ type: 'input_audio', transcript: null }] },
          })
          void transcribeAndEmitUserTurn(pcm, itemId)
        } else {
          vad.flush()
        }
      } else if (msg.type === 'response.create') {
        void startResponse(msg.response || {})
      } else if (msg.type === 'response.cancel') {
        cancelActiveResponse()
      }
    })

    ws.on('close', () => {
      cancelActiveResponse()
      vad.reset()
    })
  }

  return {
    async start() {
      await new Promise((resolve, reject) => {
        httpServer.once('error', reject)
        httpServer.listen(port, host, () => {
          httpServer.off('error', reject)
          resolve()
        })
      })
      const addr = httpServer.address()
      return { host, port: typeof addr === 'object' && addr ? addr.port : port, path }
    },
    async stop() {
      for (const client of wss.clients) client.terminate()
      await new Promise(resolve => wss.close(resolve))
      await new Promise(resolve => httpServer.close(resolve))
    },
  }
}
