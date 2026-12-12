// Pure client logic: Gateway events <-> speaker/mic gating <-> JSON-line output.
// No sockets or devices here, so it is unit-testable with fakes.
import { GatewayClientProtocolEvent } from '../../vendor/qwen-audio-agent/shared/protocol/gateway-client-protocol.mjs'
import { GatewayClientEvent, GatewayServerEvent } from '../../vendor/qwen-audio-agent/shared/protocol/realtime-events.mjs'

const OUTPUT_RATE = 24000

/**
 * @param {object} io
 * @param {(event: object) => boolean} io.send        send a client event to the Gateway
 * @param {(request: string, payload?: object) => Promise<object>} io.request
 * @param {(line: object) => void} io.emit            one JSON line for the UI
 * @param {object} io.playback                        tui createPlayback() instance
 * @param {(enabled: boolean) => void} io.setCapture  mic device on/off
 * @param {'half'|'full'} [io.duplex]                 half: mic off while speaking (no echo)
 * @param {boolean} [io.startMuted]                   keep the mic closed until the user unmutes (an explicit opt-in to listening)
 */
export function createBridge({ send, request, emit, playback, setCapture, duplex = 'half', startMuted = false }) {
  let muted = startMuted
  let captureEnabled = false
  let voiceReady = false
  const queued = [] // user text sent before the voice session is ready is held, not lost
  const MAX_QUEUED = 20
  const flush = () => { while (voiceReady && queued.length) send(queued.shift()) }
  const half = duplex !== 'full'
  const discarded = new Set() // responses whose audio is being dropped while voice is off

  const capture = enabled => {
    const next = enabled && !muted
    if (next === captureEnabled) return
    captureEnabled = next
    setCapture(next)
  }

  // Voice off drops the audio but not the words. The gateway holds a response's transcript until
  // playback starts and throws it away on a cancel, so a cancel here left typed turns with an empty
  // answer. Instead report a silent playback: started on the first dropped chunk, ended on audio.done.
  const discard = responseId => {
    if (discarded.has(responseId)) return
    discarded.add(responseId)
    send({ type: GatewayClientEvent.PLAYBACK_STARTED, responseId })
  }

  /** Voice off means silent: stop the mic, the speaker and the response in progress. Tasks keep running. */
  const setVoice = off => {
    muted = off
    if (off) {
      captureEnabled = false
      setCapture(false)
      playback.clear('voice_off')
      send({ type: GatewayClientEvent.INTERRUPT })
      send({ type: GatewayClientEvent.INPUT_MUTE })
    } else {
      discarded.clear()
      send({ type: GatewayClientEvent.INPUT_UNMUTE })
      capture(true)
    }
    emit({ kind: 'status', state: off ? 'muted' : 'unmuted' })
  }

  return {
    onEvent(event) {
      switch (event.type) {
        case GatewayServerEvent.VOICE_READY:
          voiceReady = true
          flush()
          capture(true)
          break
        case GatewayServerEvent.PLAYBACK_CLEAR:
          playback.clear(event.reason || '')
          if (half) capture(true)
          break
        case GatewayServerEvent.AUDIO_DELTA:
          if (muted) { discard(event.responseId); return } // voice off = silent
          if (half) capture(false)
          playback.write(event.audio, Number(event.sampleRate) || OUTPUT_RATE, event.responseId)
          return // audio is never forwarded to the UI
        case GatewayServerEvent.AUDIO_DONE:
          if (discarded.delete(event.responseId)) send({ type: GatewayClientEvent.PLAYBACK_ENDED, responseId: event.responseId })
          else playback.done(event.responseId)
          return
        default:
      }
      emit({ kind: 'event', event })
    },

    onMicAudio(chunk) {
      if (muted || !captureEnabled) return
      send({ type: GatewayClientProtocolEvent.INPUT_AUDIO_APPEND, audio: chunk.toString('base64') })
    },

    onPlaybackIdle() {
      if (half) capture(true)
    },

    status(state, detail = {}) {
      if (state !== 'ready' && state !== 'connected') { voiceReady = false; capture(false) }
      emit({ kind: 'status', state, ...detail })
    },

    /** One UI command (parsed JSON line). Returns false for unknown commands. */
    async command(cmd) {
      switch (cmd?.cmd) {
        case 'text': {
          const text = String(cmd.text || '').trim()
          if (!text) return true
          const event = { type: GatewayClientEvent.INPUT_MESSAGE, parts: [{ type: 'text', text }] }
          if (voiceReady) return send(event)
          if (queued.length >= MAX_QUEUED) queued.shift()
          queued.push(event)
          emit({ kind: 'status', state: 'queued', pending: queued.length })
          return true
        }
        case 'mute':
          setVoice(cmd.on === 'toggle' ? !muted : cmd.on !== false)
          return true
        case 'interrupt':
          playback.clear('user_interruption')
          return send({ type: GatewayClientEvent.INTERRUPT })
        case 'send':
          return send(cmd.event)
        case 'request': {
          try {
            const result = await request(cmd.type, cmd.payload)
            emit({ kind: 'result', id: cmd.id ?? null, result })
          } catch (error) {
            emit({ kind: 'result', id: cmd.id ?? null, error: String(error?.message || error) })
          }
          return true
        }
        default:
          return false
      }
    },
  }
}
